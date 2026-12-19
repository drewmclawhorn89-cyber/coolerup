-- Restore paid app tiers without changing any existing grants or renewal settings.
DROP FUNCTION IF EXISTS public.claim_free_subscription(text);

ALTER TABLE public.user_subscriptions
  ADD COLUMN IF NOT EXISTS billing_interval text NOT NULL DEFAULT 'monthly'
  CHECK (billing_interval IN ('monthly','yearly'));

CREATE OR REPLACE FUNCTION public.fulfill_approved_venmo_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_plan text; v_coins integer; v_billing text; v_price integer; v_duration interval;
BEGIN
 IF NEW.status <> 'approved' OR NEW.metadata->>'method' IS DISTINCT FROM 'venmo' OR OLD.metadata->>'fulfilledAt' IS NOT NULL THEN RETURN NEW; END IF;
 IF NEW.item_type IN ('plus','pro','vip') THEN
  v_plan:=NEW.item_type;
  v_billing:=COALESCE(NEW.metadata->>'billing','monthly');
  IF v_billing NOT IN ('monthly','yearly') THEN RAISE EXCEPTION 'Invalid billing period'; END IF;
  v_price:=(CASE v_plan WHEN 'plus' THEN 200 WHEN 'pro' THEN 400 WHEN 'vip' THEN 600 END) * (CASE WHEN v_billing='yearly' THEN 12 ELSE 1 END);
  v_duration:=CASE WHEN v_billing='yearly' THEN interval '365 days' ELSE interval '30 days' END;
  IF NEW.item_id <> (CASE WHEN v_billing='yearly' THEN v_plan || ':yearly' ELSE v_plan END) OR NEW.amount_cents <> v_price THEN RAISE EXCEPTION 'Order price mismatch'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.user_id::text));
  UPDATE public.user_subscriptions SET status='cancelled',auto_renew=false,updated_at=now() WHERE user_id=NEW.user_id AND plan_id IN ('plus','pro','vip') AND plan_id<>v_plan;
  INSERT INTO public.user_subscriptions(user_id,plan_id,plan_name,status,started_at,expires_at,auto_renew,source,updated_at,billing_interval)
  VALUES(NEW.user_id,v_plan,initcap(v_plan),'active',now(),now()+v_duration,false,'venmo',now(),v_billing)
  ON CONFLICT(user_id,plan_id) DO UPDATE SET plan_name=excluded.plan_name,status='active',started_at=excluded.started_at,expires_at=excluded.expires_at,auto_renew=false,source='venmo',updated_at=now(),billing_interval=excluded.billing_interval;
 ELSIF NEW.item_type='coins' THEN
  v_coins:=(NEW.metadata->>'coins')::integer;
  IF v_coins IS NULL OR v_coins<=0 THEN RAISE EXCEPTION 'Invalid coin order'; END IF;
  INSERT INTO public.user_coins(user_id,balance,updated_at) VALUES(NEW.user_id,v_coins,now())
  ON CONFLICT(user_id) DO UPDATE SET balance=public.user_coins.balance+excluded.balance,updated_at=now();
 ELSE RAISE EXCEPTION 'Unsupported Venmo purchase'; END IF;
 NEW.metadata := NEW.metadata || jsonb_build_object('fulfilledAt',now());
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fulfill_approved_venmo_order() FROM PUBLIC,anon,authenticated;
