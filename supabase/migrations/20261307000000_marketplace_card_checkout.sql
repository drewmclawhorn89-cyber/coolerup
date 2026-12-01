-- ============================================================================
-- Coolerup · Marketplace Card Checkout
-- ============================================================================
-- Lets buyers purchase Marketplace listings (`price > 0`) using a credit or
-- debit card through Stripe, marks sold listings atomically so an item cannot
-- be bought twice, and credits the seller's cashable wallet (`user_balance`).
--
-- Security invariants:
--   - Clients never supply prices; the server reads `marketplace_items.price`.
--   - Clients cannot insert or update `marketplace_orders` directly.
--   - Only `service_role` (after verifying Stripe payment succeeded) can call
--     `complete_marketplace_order()`.
-- ============================================================================

alter table public.marketplace_items
  add column if not exists is_sold boolean not null default false,
  add column if not exists sold_at timestamptz,
  add column if not exists buyer_id uuid references auth.users (id) on delete set null;

create index if not exists marketplace_items_available_idx
  on public.marketplace_items (is_sold, created_at desc);

create table if not exists public.marketplace_orders (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.marketplace_items (id) on delete cascade,
  buyer_id uuid not null references auth.users (id) on delete cascade,
  seller_id uuid not null references auth.users (id) on delete cascade,
  item_title text not null,
  amount_cents integer not null check (amount_cents > 0),
  seller_cents integer not null check (seller_cents >= 0),
  platform_cents integer not null check (platform_cents >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'canceled', 'refunded')),
  stripe_session_id text unique,
  payment_intent_id text unique,
  card_brand text,
  card_last4 text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists marketplace_orders_buyer_idx
  on public.marketplace_orders (buyer_id, created_at desc);

create index if not exists marketplace_orders_seller_idx
  on public.marketplace_orders (seller_id, created_at desc);

create index if not exists marketplace_orders_item_idx
  on public.marketplace_orders (item_id, created_at desc);

alter table public.marketplace_orders enable row level security;

drop policy if exists "buyers read own marketplace orders" on public.marketplace_orders;
create policy "buyers read own marketplace orders"
  on public.marketplace_orders
  for select
  to authenticated
  using (auth.uid() = buyer_id);

drop policy if exists "sellers read own marketplace sales" on public.marketplace_orders;
create policy "sellers read own marketplace sales"
  on public.marketplace_orders
  for select
  to authenticated
  using (auth.uid() = seller_id);

drop policy if exists "admins read all marketplace orders" on public.marketplace_orders;
create policy "admins read all marketplace orders"
  on public.marketplace_orders
  for select
  to authenticated
  using (public.has_role(auth.uid(), 'admin'));

revoke insert, update, delete on public.marketplace_orders from public, anon, authenticated;
grant select on public.marketplace_orders to authenticated;
grant all on public.marketplace_orders to service_role;

-- ---------------------------------------------------------------------------
-- Complete a verified Marketplace order (service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.complete_marketplace_order(
  p_order_id uuid,
  p_buyer uuid,
  p_payment_ref text,
  p_card_brand text default null,
  p_card_last4 text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.marketplace_orders;
  v_item public.marketplace_items;
  v_existing public.marketplace_orders;
  v_seller_usd numeric(10, 2);
begin
  if p_buyer is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;

  if p_order_id is null then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  select *
    into v_order
    from public.marketplace_orders
   where id = p_order_id
     for update;

  if v_order.id is null then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  if v_order.buyer_id <> p_buyer then
    return jsonb_build_object('ok', false, 'error', 'not_order_owner');
  end if;

  -- Idempotent return if this order was already completed (e.g. page reload).
  if v_order.status = 'paid' then
    return jsonb_build_object(
      'ok', true,
      'alreadyPaid', true,
      'orderId', v_order.id,
      'itemId', v_order.item_id,
      'amountCents', v_order.amount_cents
    );
  end if;

  -- Idempotent check if the same payment reference already settled another row.
  if p_payment_ref is not null then
    select *
      into v_existing
      from public.marketplace_orders
     where payment_intent_id = p_payment_ref
       and status = 'paid'
     limit 1;
    if v_existing.id is not null then
      return jsonb_build_object(
        'ok', true,
        'alreadyPaid', true,
        'orderId', v_existing.id,
        'itemId', v_existing.item_id,
        'amountCents', v_existing.amount_cents
      );
    end if;
  end if;

  select *
    into v_item
    from public.marketplace_items
   where id = v_order.item_id
     for update;

  if v_item.id is null then
    update public.marketplace_orders
       set status = 'failed'
     where id = v_order.id;
    return jsonb_build_object('ok', false, 'error', 'item_not_found');
  end if;

  if coalesce(v_item.is_sold, false) = true and v_item.buyer_id is distinct from p_buyer then
    update public.marketplace_orders
       set status = 'failed'
     where id = v_order.id;
    return jsonb_build_object('ok', false, 'error', 'already_sold');
  end if;

  update public.marketplace_items
     set is_sold = true,
         sold_at = coalesce(sold_at, now()),
         buyer_id = p_buyer
   where id = v_item.id;

  update public.marketplace_orders
     set status = 'paid',
         paid_at = now(),
         payment_intent_id = coalesce(p_payment_ref, payment_intent_id),
         card_brand = coalesce(nullif(btrim(p_card_brand), ''), card_brand),
         card_last4 = coalesce(nullif(btrim(p_card_last4), ''), card_last4)
   where id = v_order.id;

  -- Credit the seller's cashable wallet balance in USD.
  v_seller_usd := round((v_order.seller_cents::numeric / 100.0), 2);
  if v_seller_usd > 0 then
    insert into public.user_balance (user_id, real_balance, total_earned, updated_at)
    values (v_order.seller_id, v_seller_usd, v_seller_usd, now())
    on conflict (user_id) do update
      set real_balance = public.user_balance.real_balance + excluded.real_balance,
          total_earned = public.user_balance.total_earned + excluded.total_earned,
          updated_at = now();
  end if;

  return jsonb_build_object(
    'ok', true,
    'alreadyPaid', false,
    'orderId', v_order.id,
    'itemId', v_order.item_id,
    'amountCents', v_order.amount_cents
  );
end;
$$;

revoke all on function public.complete_marketplace_order(uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.complete_marketplace_order(uuid, uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- Viewer's Marketplace purchases & sales
-- ---------------------------------------------------------------------------
create or replace function public.my_marketplace_orders(p_limit integer default 50)
returns table (
  id uuid,
  item_id uuid,
  item_title text,
  amount_cents integer,
  seller_cents integer,
  status text,
  card_brand text,
  card_last4 text,
  role text,
  created_at timestamptz,
  paid_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
  select mo.id,
         mo.item_id,
         mo.item_title,
         mo.amount_cents,
         mo.seller_cents,
         mo.status,
         mo.card_brand,
         mo.card_last4,
         case when mo.buyer_id = auth.uid() then 'buyer' else 'seller' end as role,
         mo.created_at,
         mo.paid_at
    from public.marketplace_orders mo
   where mo.status = 'paid'
     and (mo.buyer_id = auth.uid() or mo.seller_id = auth.uid())
   order by coalesce(mo.paid_at, mo.created_at) desc
   limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

revoke all on function public.my_marketplace_orders(integer) from public, anon;
grant execute on function public.my_marketplace_orders(integer) to authenticated;
