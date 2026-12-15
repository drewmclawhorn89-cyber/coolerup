-- 20261348000000 · 99-CENT SUBSCRIPTIONS
--
-- Every Coolerup plan (Plus, Pro and VIP) now costs 99 cents, monthly or
-- yearly, so the manual Venmo fulfilment trigger must accept those amounts
-- instead of the old $2 / $4 / $6 (and $24 / $48 / $72 yearly) prices.
--
-- Keep these numbers in step with `PLANS[].price` in src/lib/plans.ts and
-- `YEARLY_PRICES_CENTS` in src/lib/subscriptionBilling.ts — the server never
-- trusts a price sent by the client, it recomputes it here.
CREATE OR REPLACE FUNCTION public.fulfill_approved_venmo_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_plan text; v_coins integer; v_billing text; v_price integer; v_duration interval;
BEGIN
 IF NEW.status <> 'approved' OR NEW.metadata->>'method' IS DISTINCT FROM 'venmo' OR OLD.metadata->>'fulfilledAt' IS NOT NULL THEN RETURN NEW; END IF;
 IF NEW.item_type IN ('plus','pro','vip') THEN
  v_plan:=NEW.item_type;
  v_billing:=COALESCE(NEW.metadata->>'billing','monthly');
  IF v_billing NOT IN ('monthly','yearly') THEN RAISE EXCEPTION 'Invalid billing period'; END IF;
  -- 99 cents on every plan, monthly or yearly.
  v_price:=99;
  v_duration:=CASE WHEN v_billing='yearly' THEN interval '365 days' ELSE interval '30 days' END;
  IF NEW.item_id <> (CASE WHEN v_billing='yearly' THEN v_plan || ':yearly' ELSE v_plan END) OR NEW.amount_cents <> v_price THEN RAISE EXCEPTION 'Order price mismatch'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.user_id::text));
  UPDATE public.user_subscriptions SET status='cancelled',auto_renew=false,updated_at=now() WHERE user_id=NEW.user_id AND plan_id<>v_plan;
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
