CREATE OR REPLACE FUNCTION public.fulfill_approved_venmo_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_plan text; v_coins integer; v_billing text; v_price integer; v_duration interval; v_code text; v_result jsonb; v_video_price integer;
BEGIN
 IF NEW.status <> 'approved' OR NEW.metadata->>'method' IS DISTINCT FROM 'venmo' OR OLD.metadata->>'fulfilledAt' IS NOT NULL THEN RETURN NEW; END IF;
 IF NEW.item_type IN ('plus','pro','vip','4k','8k') THEN
  v_plan:=NEW.item_type;
  v_billing:=COALESCE(NEW.metadata->>'billing','monthly');
  IF v_billing NOT IN ('monthly','yearly') THEN RAISE EXCEPTION 'Invalid billing period'; END IF;
  v_price:=(CASE v_plan WHEN 'plus' THEN 500 WHEN 'pro' THEN 1000 WHEN 'vip' THEN 1500 WHEN '4k' THEN 199 WHEN '8k' THEN 299 END) * (CASE WHEN v_billing='yearly' THEN 12 ELSE 1 END);
  IF v_plan IN ('4k','8k') AND v_billing <> 'monthly' THEN RAISE EXCEPTION 'Invalid UHD billing period'; END IF;
  IF (NEW.metadata->>'weekendSale') = 'true' THEN
   v_price:=ROUND(v_price * 0.30)::integer;
  END IF;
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
    OR NEW.amount_cents <> (CASE v_plan WHEN 'plus' THEN 500 WHEN 'pro' THEN 1000 WHEN 'vip' THEN 1500 END)*(NEW.metadata->>'months')::integer THEN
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
