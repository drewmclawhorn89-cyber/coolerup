CREATE OR REPLACE FUNCTION public.fulfill_approved_venmo_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_plan text; v_coins integer;
BEGIN
 IF NEW.status <> 'approved' OR NEW.metadata->>'method' IS DISTINCT FROM 'venmo' OR OLD.metadata->>'fulfilledAt' IS NOT NULL THEN RETURN NEW; END IF;
 IF NEW.item_type IN ('plus','pro','vip') THEN
  v_plan:=NEW.item_type;
  IF NEW.item_id <> v_plan OR NEW.amount_cents <> (CASE v_plan WHEN 'plus' THEN 200 WHEN 'pro' THEN 400 WHEN 'vip' THEN 600 END) THEN RAISE EXCEPTION 'Order price mismatch'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.user_id::text));
  UPDATE public.user_subscriptions SET status='cancelled',auto_renew=false,updated_at=now() WHERE user_id=NEW.user_id AND plan_id<>v_plan;
  INSERT INTO public.user_subscriptions(user_id,plan_id,plan_name,status,started_at,expires_at,auto_renew,source,updated_at)
  VALUES(NEW.user_id,v_plan,initcap(v_plan),'active',now(),now()+interval '30 days',false,'venmo',now())
  ON CONFLICT(user_id,plan_id) DO UPDATE SET plan_name=excluded.plan_name,status='active',started_at=excluded.started_at,expires_at=excluded.expires_at,auto_renew=false,source='venmo',updated_at=now();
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
CREATE TRIGGER fulfill_approved_venmo_order BEFORE UPDATE ON public.pending_purchases FOR EACH ROW EXECUTE FUNCTION public.fulfill_approved_venmo_order();
CREATE OR REPLACE FUNCTION public.review_manual_venmo_purchase(p_order_id uuid,p_approve boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o public.pending_purchases;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'Admins only'; END IF;
 SELECT * INTO o FROM public.pending_purchases WHERE id=p_order_id FOR UPDATE;
 IF o.id IS NULL OR o.metadata->>'method' IS DISTINCT FROM 'venmo' THEN RAISE EXCEPTION 'Order not found'; END IF;
 IF o.status<>'pending' THEN RETURN jsonb_build_object('ok',true,'status',o.status); END IF;
 IF p_approve IS NULL THEN RAISE EXCEPTION 'Choose approve or decline'; END IF;
 UPDATE public.pending_purchases SET status=CASE WHEN p_approve THEN 'approved' ELSE 'declined' END,reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now() WHERE id=o.id;
 RETURN jsonb_build_object('ok',true,'status',CASE WHEN p_approve THEN 'approved' ELSE 'declined' END);
END;
$$;