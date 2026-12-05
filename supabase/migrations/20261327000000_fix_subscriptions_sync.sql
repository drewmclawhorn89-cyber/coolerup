-- ---------------------------------------------------------------------------
-- Fix subscriptions persistence & cross-device sync
--
-- 1. Add optional server-managed Stripe tracking columns to user_subscriptions
--    so app subscription renewals and cancellations stay in sync with Stripe.
-- 2. Update redeem_subscription_code() (SECURITY DEFINER) to upsert the
--    caller's active plan into public.user_subscriptions inside the same
--    transaction, since direct client INSERT/UPDATE of status='active' is
--    blocked by RLS (migration 0023).
-- 3. Backfill any active redeemed_codes into public.user_subscriptions so
--    "Restore Subscription" works across devices.
-- ---------------------------------------------------------------------------

alter table public.user_subscriptions
  add column if not exists source text,
  add column if not exists stripe_subscription_id text,
  add column if not exists stripe_customer_id text;

create index if not exists user_subscriptions_stripe_sub_idx
  on public.user_subscriptions (stripe_subscription_id)
  where stripe_subscription_id is not null;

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
  v_app_plan_id text;
  v_existing_end timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if v_code = '' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  -- Lock the code row so the last use can only be claimed once.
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

  v_app_plan_id := case v_row.plan
    when 'premium' then 'vip'
    when 'pro' then 'pro'
    else 'plus'
  end;

  -- Stack months if the user already has an active code grant on this plan.
  select expires_at into v_existing_end
  from public.user_subscriptions
  where user_id = v_uid
    and plan_id = v_app_plan_id
    and status = 'active'
    and auto_renew = false
    and expires_at is not null
    and expires_at > now()
  limit 1;

  if v_existing_end is not null then
    v_ends_at := v_existing_end + (v_row.months || ' months')::interval;
  else
    v_ends_at := now() + (v_row.months || ' months')::interval;
  end if;

  insert into public.user_subscriptions (
    user_id, plan_id, plan_name, status, started_at, expires_at, auto_renew, source, updated_at
  )
  values (
    v_uid,
    v_app_plan_id,
    'Code: ' || v_code,
    'active',
    now(),
    v_ends_at,
    false,
    'code',
    now()
  )
  on conflict (user_id, plan_id) do update set
    plan_name = excluded.plan_name,
    status = 'active',
    started_at = case
      when public.user_subscriptions.status = 'active' then public.user_subscriptions.started_at
      else now()
    end,
    expires_at = v_ends_at,
    auto_renew = false,
    source = 'code',
    updated_at = now();

  update public.user_subscriptions
    set status = 'cancelled',
        auto_renew = false,
        updated_at = now()
    where user_id = v_uid
      and plan_id <> v_app_plan_id
      and status in ('active', 'pending', 'trialing');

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

-- Backfill any still-active redeemed code grants missing from user_subscriptions.
insert into public.user_subscriptions (
  user_id, plan_id, plan_name, status, started_at, expires_at, auto_renew, source, updated_at
)
select distinct on (r.user_id, case c.plan when 'premium' then 'vip' when 'pro' then 'pro' else 'plus' end)
  r.user_id,
  case c.plan when 'premium' then 'vip' when 'pro' then 'pro' else 'plus' end as plan_id,
  'Code: ' || r.code as plan_name,
  'active' as status,
  r.redeemed_at as started_at,
  r.redeemed_at + (c.months || ' months')::interval as expires_at,
  false as auto_renew,
  'code' as source,
  now() as updated_at
from public.redeemed_codes r
join public.subscription_codes c on c.code = r.code
where r.redeemed_at + (c.months || ' months')::interval > now()
order by
  r.user_id,
  case c.plan when 'premium' then 'vip' when 'pro' then 'pro' else 'plus' end,
  r.redeemed_at desc
on conflict (user_id, plan_id) do nothing;

notify pgrst, 'reload schema';
