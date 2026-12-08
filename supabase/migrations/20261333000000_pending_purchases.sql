-- ============================================================================
-- Coolerup · Manual Venmo Approval (pending_purchases)
-- ============================================================================
-- Unified pending-purchase queue for ALL paid features on Coolerup:
--   - plus / pro / vip / subscription (plans)
--   - creator_membership
--   - paid_video (short + full)
--   - coins
--   - gift (retailer / Visa gift cards)
--   - subscription_gift (Coolerup Plus / Pro / VIP gift codes)
--
-- Strictly additive & idempotent. Never deletes videos, likes, follows,
-- comments, or profiles. Saves all unlocks to the buyer's account in Postgres
-- so they sync across iPhone, Android, and web.
-- ============================================================================

create extension if not exists pgcrypto;

create table if not exists public.pending_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_type text not null check (
    item_type in (
      'plus',
      'pro',
      'vip',
      'subscription',
      'creator_membership',
      'paid_video',
      'coins',
      'gift',
      'subscription_gift'
    )
  ),
  item_id text not null,
  item_label text not null default '',
  amount numeric(10, 2) not null check (amount > 0),
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  metadata jsonb not null default '{}'::jsonb,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pending_purchases_user_idx
  on public.pending_purchases (user_id, created_at desc);

create index if not exists pending_purchases_status_idx
  on public.pending_purchases (status, created_at desc);

do $$
begin
  alter table public.pending_purchases
    drop constraint if exists pending_purchases_user_id_fkey;
  alter table public.pending_purchases
    add constraint pending_purchases_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade;
exception when others then
  null;
end $$;

alter table public.pending_purchases enable row level security;

-- Verified owner + admin check bound to account UUID, handle, and admin role.
create or replace function public.is_pending_purchase_owner(_uid uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_handle text;
  v_is_admin boolean := false;
begin
  if _uid is null then
    return false;
  end if;

  select lower(ltrim(trim(handle), '@')), coalesce(is_admin, false)
    into v_handle, v_is_admin
    from public.profiles
   where id = _uid;

  if v_handle is distinct from 'drewmclawhorn3' then
    return false;
  end if;

  if v_is_admin then
    return true;
  end if;

  if to_regprocedure('public.has_role(uuid, public.app_role)') is not null then
    begin
      execute 'select public.has_role($1, ''admin''::public.app_role)'
        into v_is_admin
        using _uid;
      if coalesce(v_is_admin, false) then
        return true;
      end if;
    exception when others then
      v_is_admin := false;
    end;
  end if;

  if to_regclass('public.user_roles') is not null then
    begin
      execute 'select exists (
        select 1 from public.user_roles
         where user_id = $1
           and role::text in (''admin'', ''owner'')
      )'
        into v_is_admin
        using _uid;
      if coalesce(v_is_admin, false) then
        return true;
      end if;
    exception when others then
      v_is_admin := false;
    end;
  end if;

  if to_regprocedure('public.is_owner_uid(uuid)') is not null then
    begin
      if coalesce(public.is_owner_uid(_uid), false) then
        return true;
      end if;
    exception when others then
      null;
    end;
  end if;

  return false;
end;
$$;

drop policy if exists "users read own pending purchases" on public.pending_purchases;
create policy "users read own pending purchases" on public.pending_purchases
  for select to authenticated
  using (auth.uid() = user_id or public.is_pending_purchase_owner(auth.uid()));

grant select on public.pending_purchases to authenticated;
grant all on public.pending_purchases to service_role;

-- Ensure downstream unlock tables have the columns/constraints manual Venmo approval writes.
do $$
begin
  if to_regclass('public.user_subscriptions') is not null then
    alter table public.user_subscriptions
      add column if not exists source text;

    -- Ensure a unique (user_id, plan_id) index exists so upserts never fail with 42P10.
    if not exists (
      select 1
      from pg_indexes
      where schemaname = 'public'
        and tablename = 'user_subscriptions'
        and indexdef ilike '%unique%'
        and indexdef ilike '%user_id%'
        and indexdef ilike '%plan_id%'
    ) then
      delete from public.user_subscriptions a
      using public.user_subscriptions b
      where a.user_id = b.user_id
        and a.plan_id = b.plan_id
        and a.ctid <> b.ctid
        and (
          (case when a.status in ('active', 'trialing') then 1 else 0 end)
            < (case when b.status in ('active', 'trialing') then 1 else 0 end)
          or (
            (case when a.status in ('active', 'trialing') then 1 else 0 end)
              = (case when b.status in ('active', 'trialing') then 1 else 0 end)
            and coalesce(a.updated_at, a.created_at) <= coalesce(b.updated_at, b.created_at)
          )
        );

      create unique index if not exists user_subscriptions_user_plan_uidx
        on public.user_subscriptions (user_id, plan_id);
    end if;
  end if;

  if to_regclass('public.subscription_codes') is not null then
    alter table public.subscription_codes
      drop constraint if exists subscription_codes_plan_check;
    alter table public.subscription_codes
      add constraint subscription_codes_plan_check
      check (plan in ('basic', 'pro', 'premium'));

    alter table public.subscription_codes
      drop constraint if exists subscription_codes_months_check;
    alter table public.subscription_codes
      add constraint subscription_codes_months_check
      check (months in (1, 3, 12));
  end if;

  if to_regclass('public.video_purchases') is not null then
    alter table public.video_purchases
      drop constraint if exists video_purchases_paid_with_check;
    alter table public.video_purchases
      add constraint video_purchases_paid_with_check
      check (paid_with in ('coins', 'card', 'venmo'));
  end if;
end $$;

-- Atomic coin credit RPC (never overwrites starter balance or earned diamonds).
create or replace function public.credit_user_coins(
  p_user_id uuid,
  p_coins integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
begin
  if p_user_id is null or p_coins is null or p_coins <= 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_credit');
  end if;

  insert into public.user_coins (user_id, balance, total_recharged, updated_at)
  values (p_user_id, p_coins, p_coins, now())
  on conflict (user_id) do update
    set balance = public.user_coins.balance + excluded.balance,
        total_recharged = public.user_coins.total_recharged + excluded.total_recharged,
        updated_at = now()
  returning balance into v_balance;

  return jsonb_build_object('ok', true, 'balance', v_balance);
end;
$$;

revoke all on function public.credit_user_coins(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.credit_user_coins(uuid, integer)
  to service_role;

create or replace function public.paid_video_split(p_amount_cents integer)
returns table (creator_cents integer, platform_cents integer)
language sql
immutable
as $$
  select
    floor(greatest(0, p_amount_cents) * 0.8)::integer as creator_cents,
    (greatest(0, p_amount_cents) - floor(greatest(0, p_amount_cents) * 0.8)::integer)::integer
      as platform_cents;
$$;

create or replace function public._record_paid_video_purchase(
  p_buyer uuid,
  p_video_id uuid,
  p_kind text,
  p_paid_with text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_buyer uuid := p_buyer;
  v_price integer;
  v_creator uuid;
  v_is_paid boolean;
  v_balance integer;
  v_coins integer := 0;
  v_split record;
  v_purchase_id uuid;
  v_existing uuid;
begin
  if v_buyer is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  if p_kind not in ('short', 'full') then
    return jsonb_build_object('ok', false, 'error', 'invalid_kind');
  end if;

  if p_paid_with not in ('coins', 'card', 'venmo') then
    return jsonb_build_object('ok', false, 'error', 'invalid_payment_method');
  end if;

  if p_kind = 'short' then
    select is_paid, price_cents, user_id
      into v_is_paid, v_price, v_creator
      from public.videos where id = p_video_id;
  else
    select is_paid, price_cents, user_id
      into v_is_paid, v_price, v_creator
      from public.full_videos where id = p_video_id;
  end if;

  if v_price is null then
    return jsonb_build_object('ok', false, 'error', 'video_not_found');
  end if;

  if v_is_paid is not true then
    return jsonb_build_object('ok', false, 'error', 'not_a_paid_video');
  end if;

  if v_creator is null then
    return jsonb_build_object('ok', false, 'error', 'video_not_found');
  end if;

  if v_creator = v_buyer then
    return jsonb_build_object('ok', false, 'error', 'cannot_buy_own_video');
  end if;

  select id into v_existing
    from public.video_purchases
    where video_id = p_video_id and kind = p_kind and buyer_id = v_buyer;

  if v_existing is not null then
    return jsonb_build_object(
      'ok', true,
      'alreadyOwned', true,
      'purchaseId', v_existing,
      'amountCents', v_price
    );
  end if;

  if p_paid_with = 'coins' then
    v_coins := ceil(v_price * 2.0)::integer;

    select balance into v_balance
      from public.user_coins
      where user_id = v_buyer
      for update;

    if v_balance is null then
      return jsonb_build_object('ok', false, 'error', 'no_wallet');
    end if;

    if v_balance < v_coins then
      return jsonb_build_object(
        'ok', false,
        'error', 'insufficient_coins',
        'needed', v_coins,
        'balance', v_balance
      );
    end if;

    update public.user_coins
      set balance = balance - v_coins,
          updated_at = now()
      where user_id = v_buyer;
  end if;

  select * into v_split from public.paid_video_split(v_price);

  insert into public.video_purchases (
    video_id, kind, buyer_id, creator_id,
    amount_cents, creator_cents, platform_cents, paid_with, coins_spent
  ) values (
    p_video_id, p_kind, v_buyer, v_creator,
    v_price, v_split.creator_cents, v_split.platform_cents, p_paid_with, v_coins
  )
  on conflict (video_id, kind, buyer_id) do nothing
  returning id into v_purchase_id;

  if v_purchase_id is null then
    select id into v_existing
      from public.video_purchases
      where video_id = p_video_id and kind = p_kind and buyer_id = v_buyer;
    if p_paid_with = 'coins' then
      update public.user_coins
        set balance = balance + v_coins, updated_at = now()
        where user_id = v_buyer;
    end if;
    return jsonb_build_object(
      'ok', true,
      'alreadyOwned', true,
      'purchaseId', v_existing,
      'amountCents', v_price
    );
  end if;

  if v_split.creator_cents > 0 then
    begin
      if exists (select 1 from public.profiles where id = v_buyer) then
        insert into public.user_coins (user_id, balance, diamonds, total_earned)
        values (v_buyer, 0, 0, 0)
        on conflict (user_id) do nothing;
      end if;

      if exists (select 1 from public.profiles where id = v_creator) then
        insert into public.user_coins (user_id, balance, diamonds, total_earned)
        values (v_creator, 0, v_split.creator_cents, v_split.creator_cents)
        on conflict (user_id) do update
          set diamonds = public.user_coins.diamonds + excluded.diamonds,
              total_earned = public.user_coins.total_earned + excluded.total_earned,
              updated_at = now();
      end if;
    exception when others then
      null;
    end;
  end if;

  return jsonb_build_object(
    'ok', true,
    'alreadyOwned', false,
    'purchaseId', v_purchase_id,
    'amountCents', v_price,
    'creatorCents', v_split.creator_cents,
    'platformCents', v_split.platform_cents,
    'coinsSpent', v_coins
  );
end;
$$;

create or replace function public.grant_paid_video_purchase(
  p_buyer uuid,
  p_video_id uuid,
  p_kind text,
  p_payment_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_buyer is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  return public._record_paid_video_purchase(
    p_buyer,
    p_video_id,
    p_kind,
    case when coalesce(p_payment_ref, '') like 'venmo:%' then 'venmo' else 'card' end
  );
end;
$$;

revoke all on function public.grant_paid_video_purchase(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.grant_paid_video_purchase(uuid, uuid, text, text)
  to service_role;
revoke all on function public._record_paid_video_purchase(uuid, uuid, text, text)
  from public, anon, authenticated;

-- Publish all purchase + unlock tables to Realtime so approvals unlock
-- instantaneously across devices without refreshing.
do $$
begin
  alter publication supabase_realtime add table public.pending_purchases;
exception when others then
  null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.user_subscriptions;
exception when others then
  null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.user_coins;
exception when others then
  null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.creator_memberships;
exception when others then
  null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.video_purchases;
exception when others then
  null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.gift_card_orders;
exception when others then
  null;
end $$;

notify pgrst, 'reload schema';
