-- Retain card history and existing coin spending; label new Venmo sales accurately.
ALTER TABLE public.video_purchases DROP CONSTRAINT IF EXISTS video_purchases_paid_with_check;
ALTER TABLE public.video_purchases ADD CONSTRAINT video_purchases_paid_with_check CHECK (paid_with IN ('coins','card','venmo'));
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

  -- `videos.user_id` is nullable (legacy rows), and a sale has to have someone
  -- to pay. Refuse rather than fail on the user_coins primary key.
  if v_creator is null then
    return jsonb_build_object('ok', false, 'error', 'video_not_found');
  end if;

  if v_creator = v_buyer then
    return jsonb_build_object('ok', false, 'error', 'cannot_buy_own_video');
  end if;

  -- Already owned? Hand back the existing row instead of charging again.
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
    -- 1 coin = half a cent, so a $0.99 video costs 198 coins.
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

  -- Lost a race with another tab: the other insert won, so undo nothing and
  -- report the purchase that already exists.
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

  -- Pay the creator their 80%. Diamonds are the creator-side currency, and the
  -- existing wallet already shows diamonds as cash at $0.01 each.
  if v_split.creator_cents > 0 then
    insert into public.user_coins (user_id, balance, diamonds, total_earned)
    values (v_buyer, 0, 0, 0)
    on conflict (user_id) do nothing;

    insert into public.user_coins (user_id, balance, diamonds, total_earned)
    values (v_creator, 0, v_split.creator_cents, v_split.creator_cents)
    on conflict (user_id) do update
      set diamonds = public.user_coins.diamonds + excluded.diamonds,
          total_earned = public.user_coins.total_earned + excluded.total_earned,
          updated_at = now();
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
REVOKE ALL ON FUNCTION public._record_paid_video_purchase(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
-- Browser writes must not be able to forge a server-priced manual order.
REVOKE INSERT, UPDATE, DELETE ON public.pending_purchases FROM anon, authenticated;
-- Existing select policies and the admin-only review RPC are retained.
CREATE OR REPLACE FUNCTION public.fulfill_approved_venmo_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_plan text; v_coins integer; v_billing text; v_price integer; v_duration interval; v_code text; v_result jsonb; v_video_price integer;
BEGIN
 IF NEW.status <> 'approved' OR NEW.metadata->>'method' IS DISTINCT FROM 'venmo' OR OLD.metadata->>'fulfilledAt' IS NOT NULL THEN RETURN NEW; END IF;
 IF NEW.item_type IN ('plus','pro','vip','4k','8k') THEN
  v_plan:=NEW.item_type;
  v_billing:=COALESCE(NEW.metadata->>'billing','monthly');
  IF v_billing NOT IN ('monthly','yearly') THEN RAISE EXCEPTION 'Invalid billing period'; END IF;
  v_price:=(CASE v_plan WHEN 'plus' THEN 200 WHEN 'pro' THEN 400 WHEN 'vip' THEN 600 WHEN '4k' THEN 199 WHEN '8k' THEN 299 END) * (CASE WHEN v_billing='yearly' THEN 12 ELSE 1 END);
  IF v_plan IN ('4k','8k') AND v_billing <> 'monthly' THEN RAISE EXCEPTION 'Invalid UHD billing period'; END IF;
  v_duration:=CASE WHEN v_billing='yearly' THEN interval '365 days' ELSE interval '30 days' END;
  IF NEW.item_id <> (CASE WHEN v_billing='yearly' THEN v_plan || ':yearly' ELSE v_plan END) OR NEW.amount_cents <> v_price THEN RAISE EXCEPTION 'Order price mismatch'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.user_id::text));
  UPDATE public.user_subscriptions SET status='cancelled',auto_renew=false,updated_at=now() WHERE user_id=NEW.user_id AND ((v_plan IN ('plus','pro','vip') AND plan_id IN ('plus','pro','vip')) OR (v_plan IN ('4k','8k') AND plan_id IN ('4k','8k'))) AND plan_id<>v_plan;
  INSERT INTO public.user_subscriptions(user_id,plan_id,plan_name,status,started_at,expires_at,auto_renew,source,updated_at,billing_interval)
  VALUES(NEW.user_id,v_plan,initcap(v_plan),'active',now(),now()+v_duration,false,'venmo',now(),v_billing)
  ON CONFLICT(user_id,plan_id) DO UPDATE SET plan_name=excluded.plan_name,status='active',started_at=excluded.started_at,expires_at=excluded.expires_at,auto_renew=false,source='venmo',updated_at=now(),billing_interval=excluded.billing_interval;
 ELSIF NEW.item_type='coins' THEN
  v_coins:=(NEW.metadata->>'coins')::integer;
  IF v_coins IS NULL OR v_coins<=0 THEN RAISE EXCEPTION 'Invalid coin order'; END IF;
  INSERT INTO public.user_coins(user_id,balance,updated_at) VALUES(NEW.user_id,v_coins,now())
  ON CONFLICT(user_id) DO UPDATE SET balance=public.user_coins.balance+excluded.balance,updated_at=now();

 ELSIF NEW.item_type IN ('giftcard','subscription_gift') THEN
  IF COALESCE(NEW.metadata->>'recipientEmail','') = '' OR COALESCE(NEW.metadata->>'cardId','') = '' OR NEW.amount_cents <= 0 THEN
   RAISE EXCEPTION 'Invalid gift order';
  END IF;
  IF NEW.item_type='subscription_gift' THEN
   v_plan:=NEW.metadata->>'planId';
   IF v_plan NOT IN ('plus','pro','vip') OR (NEW.metadata->>'months')::integer NOT IN (1,3,12)
    OR NEW.amount_cents <> (CASE v_plan WHEN 'plus' THEN 200 WHEN 'pro' THEN 400 WHEN 'vip' THEN 600 END)*(NEW.metadata->>'months')::integer THEN
    RAISE EXCEPTION 'Order price mismatch';
   END IF;
   v_code:='COOL-' || upper(v_plan) || '-' || upper(replace(gen_random_uuid()::text,'-',''));
   INSERT INTO public.subscription_codes(code,plan,months,max_uses,created_by,active)
    VALUES(v_code,CASE v_plan WHEN 'plus' THEN 'basic' WHEN 'vip' THEN 'premium' ELSE 'pro' END,(NEW.metadata->>'months')::integer,1,'venmo:'||NEW.id::text,true);
  END IF;
  INSERT INTO public.gift_card_orders(user_id,card_id,card_name,amount_cents,recipient_email,status,code,payment_intent_id)
   VALUES(NEW.user_id,NEW.metadata->>'cardId',NEW.metadata->>'cardName',NEW.amount_cents,NEW.metadata->>'recipientEmail',
    CASE WHEN NEW.item_type='subscription_gift' THEN 'delivered' ELSE 'pending' END,v_code,'venmo:'||NEW.id::text);
 ELSIF NEW.item_type='video' THEN
  IF NEW.metadata->>'kind' = 'short' THEN
   SELECT price_cents INTO v_video_price FROM public.videos WHERE id=(NEW.metadata->>'videoId')::uuid AND is_paid FOR UPDATE;
  ELSIF NEW.metadata->>'kind' = 'full' THEN
   SELECT price_cents INTO v_video_price FROM public.full_videos WHERE id=(NEW.metadata->>'videoId')::uuid AND is_paid FOR UPDATE;
  ELSE RAISE EXCEPTION 'Invalid video kind'; END IF;
  IF v_video_price IS NULL OR v_video_price <> NEW.amount_cents THEN RAISE EXCEPTION 'Order price mismatch'; END IF;
  v_result:=public._record_paid_video_purchase(NEW.user_id,(NEW.metadata->>'videoId')::uuid,NEW.metadata->>'kind','venmo');
  IF (v_result->>'ok')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Could not grant video purchase'; END IF;
 ELSE RAISE EXCEPTION 'Unsupported Venmo purchase'; END IF;
 NEW.metadata := NEW.metadata || jsonb_build_object('fulfilledAt',now());
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fulfill_approved_venmo_order() FROM PUBLIC,anon,authenticated;
