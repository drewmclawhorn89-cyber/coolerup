CREATE OR REPLACE FUNCTION public.review_manual_venmo_purchase(p_order_id uuid, p_approve boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.pending_purchases; v_plan text; v_coins integer;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Admins only'; END IF;
 SELECT * INTO o FROM public.pending_purchases WHERE id = p_order_id FOR UPDATE;
 IF o.id IS NULL OR o.metadata->>'method' IS DISTINCT FROM 'venmo' THEN RAISE EXCEPTION 'Order not found'; END IF;
 IF o.status <> 'pending' THEN RETURN jsonb_build_object('ok', true, 'status', o.status); END IF;
 IF p_approve IS NULL THEN RAISE EXCEPTION 'Choose approve or decline'; END IF;
 IF NOT p_approve THEN
  UPDATE public.pending_purchases SET status='declined', reviewed_by=auth.uid(), reviewed_at=now(), updated_at=now() WHERE id=o.id;
  RETURN jsonb_build_object('ok',true,'status','declined');
 END IF;
 IF o.item_type IN ('plus','pro','vip') THEN
  v_plan := o.item_type;
  IF o.item_id <> v_plan OR o.amount_cents <> (CASE v_plan WHEN 'plus' THEN 200 WHEN 'pro' THEN 400 WHEN 'vip' THEN 600 END) THEN RAISE EXCEPTION 'Order price mismatch'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(o.user_id::text));
  UPDATE public.user_subscriptions SET status='cancelled',auto_renew=false,updated_at=now() WHERE user_id=o.user_id AND plan_id<>v_plan;
  INSERT INTO public.user_subscriptions(user_id,plan_id,plan_name,status,started_at,expires_at,auto_renew,source,updated_at)
  VALUES(o.user_id,v_plan,initcap(v_plan),'active',now(),now()+interval '30 days',false,'venmo',now())
  ON CONFLICT(user_id,plan_id) DO UPDATE SET plan_name=excluded.plan_name,status=excluded.status,started_at=excluded.started_at,expires_at=excluded.expires_at,auto_renew=false,source='venmo',updated_at=now();
 ELSIF o.item_type='coins' THEN
  v_coins := (o.metadata->>'coins')::integer;
  IF v_coins IS NULL OR v_coins <= 0 THEN RAISE EXCEPTION 'Invalid coin order'; END IF;
  INSERT INTO public.user_coins(user_id,balance,updated_at) VALUES(o.user_id,v_coins,now())
  ON CONFLICT(user_id) DO UPDATE SET balance=public.user_coins.balance+excluded.balance,updated_at=now();
 ELSE RAISE EXCEPTION 'Unsupported Venmo purchase'; END IF;
 UPDATE public.pending_purchases SET status='approved',reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now() WHERE id=o.id;
 RETURN jsonb_build_object('ok',true,'status','approved');
END;
$$;
REVOKE ALL ON FUNCTION public.review_manual_venmo_purchase(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_manual_venmo_purchase(uuid,boolean) TO authenticated,service_role;