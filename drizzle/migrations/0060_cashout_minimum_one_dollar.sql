-- Lower creator cashout minimum from $10.00 to $1.00 (100 diamonds).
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

  if v_amount < 1.00 then
    return jsonb_build_object('ok', false, 'error', 'below_minimum', 'minimum', 1.00);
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
