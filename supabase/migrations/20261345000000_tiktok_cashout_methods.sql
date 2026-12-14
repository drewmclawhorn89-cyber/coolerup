-- TikTok-style creator payouts: multiple cashout methods (Bank/Debit via Stripe
-- Connect, PayPal, Venmo), custom withdrawal amounts, daily limits, taxpayer
-- confirmation, Diamond-to-Coin exchange, and atomic admin reject + refund.

-- ---------------------------------------------------------------------------
-- 1. Creator payout & tax fields on profiles
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists paypal_email text;

alter table public.profiles
  add column if not exists stripe_connect_account_id text;

alter table public.profiles
  add column if not exists stripe_payouts_enabled boolean not null default false;

alter table public.profiles
  add column if not exists default_payout_method text not null default 'venmo';

alter table public.profiles
  add column if not exists tax_info_submitted boolean not null default false;

alter table public.profiles
  add column if not exists tax_legal_name text;

do $$
begin
  alter table public.profiles drop constraint if exists profiles_default_payout_method_check;
  alter table public.profiles
    add constraint profiles_default_payout_method_check
    check (default_payout_method in ('venmo', 'paypal', 'stripe'));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Expand payouts table for multi-method & Stripe Connect transfers
-- ---------------------------------------------------------------------------
alter table public.payouts
  add column if not exists stripe_transfer_id text;

alter table public.payouts
  add column if not exists fee_amount numeric(10, 2) not null default 0.00;

alter table public.payouts
  add column if not exists net_amount numeric(10, 2);

alter table public.payouts
  add column if not exists refunded_at timestamptz;

update public.payouts
   set net_amount = amount
 where net_amount is null;

do $$
begin
  alter table public.payouts drop constraint if exists payouts_method_check;
  alter table public.payouts
    add constraint payouts_method_check
    check (method in ('venmo', 'paypal', 'stripe', 'bank'));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Diamond-to-Coin exchange ledger (1 diamond = 2 coins, matching 50:100)
-- ---------------------------------------------------------------------------
create table if not exists public.diamond_exchanges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  diamonds integer not null check (diamonds > 0),
  coins integer not null check (coins > 0),
  created_at timestamptz not null default now()
);

create index if not exists diamond_exchanges_user_idx
  on public.diamond_exchanges (user_id, created_at desc);

alter table public.diamond_exchanges enable row level security;

drop policy if exists "read own diamond exchanges" on public.diamond_exchanges;
create policy "read own diamond exchanges"
  on public.diamond_exchanges for select
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 4. Save payout method (Venmo, PayPal, or default Stripe Connect) & tax info
-- ---------------------------------------------------------------------------
create or replace function public.set_my_payout_method(
  p_method text,
  p_destination text default null,
  p_make_default boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_method text := lower(coalesce(nullif(trim(both from p_method), ''), 'venmo'));
  v_dest text := nullif(trim(both from coalesce(p_destination, '')), '');
  v_stripe_ready boolean := false;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  if v_method not in ('venmo', 'paypal', 'stripe') then
    return jsonb_build_object('ok', false, 'error', 'invalid_method');
  end if;

  if v_method = 'venmo' then
    if v_dest is null then
      update public.profiles set venmo_handle = null where id = v_uid;
      return jsonb_build_object('ok', true, 'method', 'venmo', 'destination', null);
    end if;
    v_dest := regexp_replace(v_dest, '^@+', '');
    if v_dest !~ '^[A-Za-z0-9_-]{3,30}$' then
      return jsonb_build_object('ok', false, 'error', 'invalid_venmo_handle');
    end if;
    update public.profiles
       set venmo_handle = v_dest,
           default_payout_method = case when coalesce(p_make_default, true) then 'venmo' else default_payout_method end
     where id = v_uid;
    return jsonb_build_object('ok', true, 'method', 'venmo', 'destination', v_dest);
  end if;

  if v_method = 'paypal' then
    if v_dest is null then
      update public.profiles set paypal_email = null where id = v_uid;
      return jsonb_build_object('ok', true, 'method', 'paypal', 'destination', null);
    end if;
    v_dest := lower(v_dest);
    if v_dest !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_dest) > 254 then
      return jsonb_build_object('ok', false, 'error', 'invalid_paypal_email');
    end if;
    update public.profiles
       set paypal_email = v_dest,
           default_payout_method = case when coalesce(p_make_default, true) then 'paypal' else default_payout_method end
     where id = v_uid;
    return jsonb_build_object('ok', true, 'method', 'paypal', 'destination', v_dest);
  end if;

  select (stripe_connect_account_id is not null and stripe_payouts_enabled)
    into v_stripe_ready
    from public.profiles
   where id = v_uid;

  if not coalesce(v_stripe_ready, false) then
    return jsonb_build_object('ok', false, 'error', 'stripe_account_required');
  end if;

  update public.profiles
     set default_payout_method = 'stripe'
   where id = v_uid;

  return jsonb_build_object('ok', true, 'method', 'stripe');
end;
$$;

revoke all on function public.set_my_payout_method(text, text, boolean) from public;
grant execute on function public.set_my_payout_method(text, text, boolean) to authenticated;

create or replace function public.set_my_tax_info(
  p_legal_name text,
  p_confirmed boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := nullif(trim(both from coalesce(p_legal_name, '')), '');
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  if not coalesce(p_confirmed, false) or v_name is null or length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'error', 'invalid_tax_info');
  end if;

  update public.profiles
     set tax_legal_name = left(v_name, 120),
         tax_info_submitted = true
   where id = v_uid;

  return jsonb_build_object('ok', true, 'taxInfoSubmitted', true, 'taxLegalName', left(v_name, 120));
end;
$$;

revoke all on function public.set_my_tax_info(text, boolean) from public;
grant execute on function public.set_my_tax_info(text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. my_wallet: return full TikTok-style Balance & payout configuration state
-- ---------------------------------------------------------------------------
create or replace function public.my_wallet()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_diamonds integer := 0;
  v_real numeric(10, 2) := 0;
  v_earned numeric(10, 2) := 0;
  v_coins integer := 0;
  v_venmo text;
  v_paypal text;
  v_stripe_acct text;
  v_stripe_enabled boolean := false;
  v_default_method text := 'venmo';
  v_tax_submitted boolean := false;
  v_today_withdrawn numeric(10, 2) := 0;
  v_pending_payouts numeric(10, 2) := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  select coalesce(ub.diamonds, 0), coalesce(ub.real_balance, 0), coalesce(ub.total_earned, 0)
    into v_diamonds, v_real, v_earned
    from public.user_balance ub
   where ub.user_id = v_uid;

  select coalesce(uc.balance, 0) into v_coins
    from public.user_coins uc
   where uc.user_id = v_uid;

  select p.venmo_handle,
         p.paypal_email,
         p.stripe_connect_account_id,
         coalesce(p.stripe_payouts_enabled, false),
         coalesce(p.default_payout_method, 'venmo'),
         coalesce(p.tax_info_submitted, false)
    into v_venmo, v_paypal, v_stripe_acct, v_stripe_enabled, v_default_method, v_tax_submitted
    from public.profiles p
   where p.id = v_uid;

  select coalesce(sum(po.amount), 0)
    into v_today_withdrawn
    from public.payouts po
   where po.user_id = v_uid
     and po.status <> 'rejected'
     and po.requested_at > now() - interval '24 hours';

  select coalesce(sum(po.amount), 0)
    into v_pending_payouts
    from public.payouts po
   where po.user_id = v_uid
     and po.status = 'pending';

  return jsonb_build_object(
    'ok', true,
    'diamonds', v_diamonds,
    'realBalance', v_real,
    'totalEarned', v_earned,
    'coins', v_coins,
    'cashable', round(v_real + v_diamonds * 0.01, 2),
    'venmoHandle', v_venmo,
    'paypalEmail', v_paypal,
    'stripeConnectAccountId', v_stripe_acct,
    'stripePayoutsEnabled', v_stripe_enabled,
    'defaultPayoutMethod', v_default_method,
    'taxInfoSubmitted', v_tax_submitted,
    'todayWithdrawn', v_today_withdrawn,
    'pendingPayouts', v_pending_payouts,
    'dailyLimit', 1000.00
  );
end;
$$;

revoke all on function public.my_wallet() from public;
grant execute on function public.my_wallet() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. request_payout: multi-method, custom amount, daily limit, atomic deduction
-- ---------------------------------------------------------------------------
create or replace function public.request_payout(
  p_amount numeric default null,
  p_method text default null,
  p_destination text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_method text;
  v_destination text;
  v_venmo text;
  v_paypal text;
  v_stripe_acct text;
  v_stripe_enabled boolean := false;
  v_default_method text := 'venmo';
  v_diamonds integer := 0;
  v_real numeric(10, 2) := 0;
  v_cashable numeric(10, 2) := 0;
  v_amount numeric(10, 2);
  v_today_withdrawn numeric(10, 2) := 0;
  v_from_diamonds integer := 0;
  v_from_real numeric(10, 2) := 0;
  v_payout_id uuid;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  select p.venmo_handle,
         p.paypal_email,
         p.stripe_connect_account_id,
         coalesce(p.stripe_payouts_enabled, false),
         coalesce(p.default_payout_method, 'venmo')
    into v_venmo, v_paypal, v_stripe_acct, v_stripe_enabled, v_default_method
    from public.profiles p
   where p.id = v_uid;

  v_method := lower(coalesce(nullif(trim(both from p_method), ''), v_default_method, 'venmo'));
  if v_method = 'bank' then
    v_method := 'stripe';
  end if;

  if v_method not in ('venmo', 'paypal', 'stripe') then
    return jsonb_build_object('ok', false, 'error', 'invalid_method');
  end if;

  -- Lock the wallet so concurrent taps cannot overdraw it.
  select coalesce(ub.diamonds, 0), coalesce(ub.real_balance, 0)
    into v_diamonds, v_real
    from public.user_balance ub
   where ub.user_id = v_uid
     for update;

  v_cashable := round(v_real + v_diamonds * 0.01, 2);
  v_amount := round(coalesce(p_amount, v_cashable), 2);

  if v_amount < 10.00 then
    return jsonb_build_object('ok', false, 'error', 'below_minimum', 'minimum', 10.00);
  end if;

  if v_amount > v_cashable then
    return jsonb_build_object('ok', false, 'error', 'insufficient_balance', 'cashable', v_cashable);
  end if;

  select coalesce(sum(po.amount), 0)
    into v_today_withdrawn
    from public.payouts po
   where po.user_id = v_uid
     and po.status <> 'rejected'
     and po.requested_at > now() - interval '24 hours';

  if v_today_withdrawn + v_amount > 1000.00 then
    return jsonb_build_object('ok', false, 'error', 'daily_limit_exceeded', 'dailyLimit', 1000.00);
  end if;

  v_destination := nullif(trim(both from coalesce(p_destination, '')), '');

  if v_method = 'venmo' then
    if v_destination is null then
      v_destination := v_venmo;
    end if;
    if v_destination is null then
      return jsonb_build_object('ok', false, 'error', 'venmo_handle_required');
    end if;
    v_destination := regexp_replace(v_destination, '^@+', '');
  elsif v_method = 'paypal' then
    if v_destination is null then
      v_destination := v_paypal;
    end if;
    if v_destination is null then
      return jsonb_build_object('ok', false, 'error', 'paypal_email_required');
    end if;
    v_destination := lower(v_destination);
    if v_destination !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      return jsonb_build_object('ok', false, 'error', 'invalid_paypal_email');
    end if;
  elsif v_method = 'stripe' then
    if v_destination is null then
      v_destination := v_stripe_acct;
    end if;
    if v_destination is null or (v_destination = v_stripe_acct and not v_stripe_enabled) then
      return jsonb_build_object('ok', false, 'error', 'stripe_account_required');
    end if;
  end if;

  -- Spend diamonds first ($0.01 each), then cash rewards balance.
  v_from_diamonds := least(v_diamonds, floor(v_amount / 0.01)::integer);
  v_from_real := round(v_amount - v_from_diamonds * 0.01, 2);

  if v_from_real > v_real then
    v_from_diamonds := least(v_diamonds, v_from_diamonds + 1);
    v_from_real := greatest(round(v_amount - v_from_diamonds * 0.01, 2), 0);
  end if;

  update public.user_balance
     set diamonds = diamonds - v_from_diamonds,
         real_balance = greatest(real_balance - v_from_real, 0),
         updated_at = now()
   where user_id = v_uid;

  insert into public.payouts (
    user_id, username, diamonds, amount, fee_amount, net_amount, method, destination, status
  )
  select v_uid, p.handle, v_from_diamonds, v_amount, 0.00, v_amount, v_method, v_destination, 'pending'
    from public.profiles p
   where p.id = v_uid
  returning id into v_payout_id;

  return jsonb_build_object(
    'ok', true,
    'payoutId', v_payout_id,
    'amount', v_amount,
    'diamonds', v_from_diamonds,
    'method', v_method,
    'destination', v_destination
  );
end;
$$;

revoke all on function public.request_payout(numeric, text, text) from public;
grant execute on function public.request_payout(numeric, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Exchange Diamonds for Coins (1 diamond = 2 coins, TikTok rate)
-- ---------------------------------------------------------------------------
create or replace function public.exchange_diamonds_for_coins(p_diamonds integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_diamonds integer := coalesce(p_diamonds, 0);
  v_available integer := 0;
  v_coins_added integer := 0;
  v_remaining_diamonds integer := 0;
  v_coin_balance integer := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  if v_diamonds < 1 or v_diamonds > 100000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_amount');
  end if;

  select coalesce(ub.diamonds, 0)
    into v_available
    from public.user_balance ub
   where ub.user_id = v_uid
     for update;

  if v_available < v_diamonds then
    return jsonb_build_object('ok', false, 'error', 'insufficient_diamonds', 'diamonds', v_available);
  end if;

  v_coins_added := v_diamonds * 2;

  update public.user_balance
     set diamonds = diamonds - v_diamonds,
         updated_at = now()
   where user_id = v_uid
  returning diamonds into v_remaining_diamonds;

  insert into public.user_coins as uc (user_id, balance, diamonds, total_recharged)
  values (v_uid, 100 + v_coins_added, 0, v_coins_added)
  on conflict (user_id) do update
    set balance = uc.balance + v_coins_added,
        total_recharged = uc.total_recharged + v_coins_added,
        diamonds = greatest(uc.diamonds - v_diamonds, 0),
        updated_at = now()
  returning uc.balance into v_coin_balance;

  insert into public.diamond_exchanges (user_id, diamonds, coins)
  values (v_uid, v_diamonds, v_coins_added);

  return jsonb_build_object(
    'ok', true,
    'diamonds', v_diamonds,
    'coins', v_coins_added,
    'remainingDiamonds', v_remaining_diamonds,
    'coinBalance', v_coin_balance
  );
end;
$$;

revoke all on function public.exchange_diamonds_for_coins(integer) from public;
grant execute on function public.exchange_diamonds_for_coins(integer) to authenticated;

create or replace function public.my_diamond_exchanges(p_limit integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_rows jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at desc), '[]'::jsonb)
    into v_rows
    from (
      select de.id, de.diamonds, de.coins, de.created_at
        from public.diamond_exchanges de
       where de.user_id = v_uid
       order by de.created_at desc
       limit v_limit
    ) t;

  return jsonb_build_object('ok', true, 'exchanges', v_rows);
end;
$$;

revoke all on function public.my_diamond_exchanges(integer) from public;
grant execute on function public.my_diamond_exchanges(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Admin payout queue updates + atomic reject & refund
-- ---------------------------------------------------------------------------
create or replace function public.admin_payouts(p_limit integer default 200)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_rows jsonb;
begin
  if not public.coin_admin_ok() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(row_to_json(t) order by t.requested_at desc), '[]'::jsonb)
    into v_rows
    from (
      select po.id,
             po.user_id,
             coalesce(po.username, p.handle) as username,
             p.display_name,
             p.avatar_url,
             po.diamonds,
             po.amount,
             po.method,
             coalesce(
               nullif(po.destination, ''),
               case
                 when po.method = 'paypal' then p.paypal_email
                 when po.method = 'stripe' then p.stripe_connect_account_id
                 else p.venmo_handle
               end
             ) as destination,
             p.venmo_handle,
             p.paypal_email,
             p.stripe_connect_account_id,
             coalesce(p.stripe_payouts_enabled, false) as stripe_payouts_enabled,
             coalesce(p.tax_info_submitted, false) as tax_info_submitted,
             po.stripe_transfer_id,
             po.status,
             po.requested_at,
             po.paid_at,
             po.refunded_at,
             po.note,
             coalesce(ub.diamonds, 0) as current_diamonds,
             coalesce(ub.real_balance, 0) as current_real_balance,
             coalesce(ub.total_earned, 0) as total_earned,
             coalesce((
               select sum(vv.views)
                 from public.video_views vv
                where vv.user_id = po.user_id
                  and vv.viewer_id is not null
             ), 0)::integer as total_views
        from public.payouts po
        left join public.profiles p on p.id = po.user_id
        left join public.user_balance ub on ub.user_id = po.user_id
       order by po.requested_at desc
       limit v_limit
    ) t;

  return jsonb_build_object('ok', true, 'payouts', v_rows);
end;
$$;

revoke all on function public.admin_payouts(integer) from public;
grant execute on function public.admin_payouts(integer) to authenticated;

create or replace function public.admin_reject_creator_payout(
  p_payout_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_payout record;
  v_refund_real numeric(10, 2) := 0;
  v_reason text := nullif(trim(both from coalesce(p_reason, '')), '');
begin
  if not public.coin_admin_ok() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  if p_payout_id is null then
    return jsonb_build_object('ok', false, 'error', 'Missing payout');
  end if;

  select id, user_id, diamonds, amount, status
    into v_payout
    from public.payouts
   where id = p_payout_id
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Payout not found');
  end if;

  if v_payout.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'Only pending payouts can be rejected');
  end if;

  v_refund_real := greatest(round(v_payout.amount - v_payout.diamonds * 0.01, 2), 0);

  update public.user_balance
     set diamonds = diamonds + v_payout.diamonds,
         real_balance = real_balance + v_refund_real,
         updated_at = now()
   where user_id = v_payout.user_id;

  update public.payouts
     set status = 'rejected',
         refunded_at = now(),
         paid_by = v_uid,
         note = coalesce(left(v_reason, 300), 'Rejected and refunded to wallet balance')
   where id = p_payout_id;

  return jsonb_build_object(
    'ok', true,
    'refundedDiamonds', v_payout.diamonds,
    'refundedRealBalance', v_refund_real
  );
end;
$$;

revoke all on function public.admin_reject_creator_payout(uuid, text) from public;
grant execute on function public.admin_reject_creator_payout(uuid, text) to authenticated;
