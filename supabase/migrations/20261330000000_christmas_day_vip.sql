-- ---------------------------------------------------------------------------
-- Christmas Day VIP drop — everyone gets one month of VIP on Dec 25.
--
-- Nobody types a code. Two paths hand the month out:
--
--   claim_christmas_vip()      called by the app on load for the signed-in
--                              user, so anyone who opens Coolerup on the 25th
--                              (or the 26th) is upgraded instantly.
--   grant_christmas_vip_all()  service-role only, loops every account. Wire it
--                              to the managed schedule so people who never open
--                              the app that day still have VIP waiting.
--
-- Both write through `redeemed_codes`, the same table gift codes use, which is
-- what makes this safe:
--
--   * `unique (user_id, code)` makes it idempotent — a second call, a second
--     device, or a re-run of the cron job can never stack a second month.
--   * It never touches `user_subscriptions`, so a paying VIP's own row keeps
--     its real `expires_at`. The free month sits alongside it and the app's
--     existing "best active row" pick simply uses whichever runs longer.
--
-- The grant is a normal 1-month Premium code (`premium` is the app's VIP tier)
-- with a start gate, so the whole thing reuses the redemption logic that is
-- already tested rather than inventing a parallel entitlement path.
--
-- Window: Dec 25 00:00 UTC -> Dec 27 00:00 UTC. Two days rather than one so the
-- 25th is covered in every timezone; the month itself runs from the moment the
-- account actually claims it.
--
-- Safe to re-run: the column add is IF NOT EXISTS and the seed is an upsert that
-- leaves `uses_count` alone.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Start gate on codes
--
-- Until now a code only had an *end* (`expires_at`), so a Christmas-only code
-- could be redeemed in November and the month would run out before the
-- holiday. `starts_at` is nullable, so every existing code behaves exactly as
-- before.
-- ---------------------------------------------------------------------------

alter table public.subscription_codes
  add column if not exists starts_at timestamptz;

comment on column public.subscription_codes.starts_at is
  'When the code opens. Null = already open. Enforced by redeem_subscription_code.';

-- ---------------------------------------------------------------------------
-- 2. Redemption honours starts_at
-- ---------------------------------------------------------------------------

create or replace function public.redeem_subscription_code(_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(_code, '')));
  v_row public.subscription_codes;
  v_ends_at timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if v_code = '' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  -- Lock the row so the last use can only be claimed once.
  select * into v_row
  from public.subscription_codes
  where code = v_code
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if not v_row.active then
    return jsonb_build_object('ok', false, 'error', 'inactive');
  end if;
  -- Timed drops are not redeemable early.
  if v_row.starts_at is not null and v_row.starts_at > now() then
    return jsonb_build_object('ok', false, 'error', 'not_started');
  end if;
  if v_row.expires_at is not null and v_row.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  if v_row.uses_count >= v_row.max_uses then
    return jsonb_build_object('ok', false, 'error', 'used_up');
  end if;
  if exists (
    select 1 from public.redeemed_codes
    where user_id = v_uid and code = v_code
  ) then
    return jsonb_build_object('ok', false, 'error', 'already_used');
  end if;

  insert into public.redeemed_codes (user_id, code) values (v_uid, v_code);
  update public.subscription_codes
    set uses_count = uses_count + 1
    where code = v_code;

  v_ends_at := now() + (v_row.months || ' months')::interval;

  return jsonb_build_object(
    'ok', true,
    'code', v_code,
    'plan', v_row.plan,
    'months', v_row.months,
    'ends_at', v_ends_at
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'already_used');
end;
$$;

revoke all on function public.redeem_subscription_code(text) from public, anon;
grant execute on function public.redeem_subscription_code(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The Christmas Day grant
--
-- `max_uses` is a large number rather than a special "unlimited" case: the
-- per-account unique constraint is what really limits it to one month each, and
-- keeping the counter real means /admin/codes still shows a truthful figure.
-- ---------------------------------------------------------------------------

insert into public.subscription_codes
  (code, plan, months, max_uses, starts_at, expires_at, created_by, active)
values
  (
    'CHRISTMAS-VIP-2026',
    'premium',
    1,
    10000000,
    '2026-12-25 00:00:00+00',
    '2026-12-27 00:00:00+00',
    '@drewmclawhorn3',
    true
  )
on conflict (code) do update
  set plan = excluded.plan,
      months = excluded.months,
      max_uses = excluded.max_uses,
      starts_at = excluded.starts_at,
      expires_at = excluded.expires_at,
      active = true;

-- ---------------------------------------------------------------------------
-- 4. Shared grant helper
--
-- One place that does the actual write, used by both the per-user claim and the
-- all-accounts sweep. Returns jsonb so callers can pass it straight through.
-- ---------------------------------------------------------------------------

create or replace function public.grant_christmas_vip(_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code constant text := 'CHRISTMAS-VIP-2026';
  v_row public.subscription_codes;
  v_ends_at timestamptz;
begin
  if _user_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  select * into v_row from public.subscription_codes where code = v_code;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_seeded');
  end if;

  -- Already claimed: succeed quietly so retries and second devices are no-ops.
  if exists (
    select 1 from public.redeemed_codes where user_id = _user_id and code = v_code
  ) then
    select r.redeemed_at + (v_row.months || ' months')::interval
      into v_ends_at
      from public.redeemed_codes r
      where r.user_id = _user_id and r.code = v_code;

    return jsonb_build_object(
      'ok', true,
      'already_claimed', true,
      'code', v_code,
      'plan', v_row.plan,
      'months', v_row.months,
      'ends_at', v_ends_at
    );
  end if;

  insert into public.redeemed_codes (user_id, code) values (_user_id, v_code);
  update public.subscription_codes
    set uses_count = uses_count + 1
    where code = v_code;

  v_ends_at := now() + (v_row.months || ' months')::interval;

  return jsonb_build_object(
    'ok', true,
    'already_claimed', false,
    'code', v_code,
    'plan', v_row.plan,
    'months', v_row.months,
    'ends_at', v_ends_at
  );
exception
  when unique_violation then
    -- Lost a race with another device; the grant still exists.
    return jsonb_build_object('ok', true, 'already_claimed', true, 'code', v_code);
end;
$$;

revoke all on function public.grant_christmas_vip(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Per-user claim — what the app calls on load
-- ---------------------------------------------------------------------------

create or replace function public.claim_christmas_vip()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.subscription_codes;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  select * into v_row
  from public.subscription_codes
  where code = 'CHRISTMAS-VIP-2026';

  if not found or not v_row.active then
    return jsonb_build_object('ok', false, 'error', 'not_open');
  end if;
  if v_row.starts_at is not null and v_row.starts_at > now() then
    return jsonb_build_object('ok', false, 'error', 'not_open');
  end if;
  if v_row.expires_at is not null and v_row.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;

  return public.grant_christmas_vip(v_uid);
end;
$$;

revoke all on function public.claim_christmas_vip() from public, anon;
grant execute on function public.claim_christmas_vip() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. All-accounts sweep — service role only, for the managed schedule
--
-- Covers accounts that do not open the app during the window. Idempotent, so it
-- is safe to run repeatedly (and safe to run on the 26th to catch late signups).
-- ---------------------------------------------------------------------------

create or replace function public.grant_christmas_vip_all()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.subscription_codes;
  v_granted integer := 0;
  v_skipped integer := 0;
  v_result jsonb;
  v_profile record;
begin
  select * into v_row
  from public.subscription_codes
  where code = 'CHRISTMAS-VIP-2026';

  if not found or not v_row.active then
    return jsonb_build_object('ok', false, 'error', 'not_open');
  end if;
  if v_row.starts_at is not null and v_row.starts_at > now() then
    return jsonb_build_object('ok', false, 'error', 'not_open');
  end if;
  if v_row.expires_at is not null and v_row.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;

  for v_profile in select id from public.profiles loop
    v_result := public.grant_christmas_vip(v_profile.id);
    if (v_result->>'ok')::boolean is not true then
      v_skipped := v_skipped + 1;
    elsif (v_result->>'already_claimed')::boolean is true then
      v_skipped := v_skipped + 1;
    else
      v_granted := v_granted + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'granted', v_granted,
    'skipped', v_skipped,
    'code', 'CHRISTMAS-VIP-2026'
  );
end;
$$;

revoke all on function public.grant_christmas_vip_all() from public, anon, authenticated;
grant execute on function public.grant_christmas_vip_all() to service_role;
