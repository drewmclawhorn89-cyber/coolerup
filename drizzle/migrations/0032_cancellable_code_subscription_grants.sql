ALTER TABLE public.redeemed_codes
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

COMMENT ON COLUMN public.redeemed_codes.cancelled_at IS 'When set, this redemption no longer grants an app plan; redemption history is preserved.';

CREATE INDEX IF NOT EXISTS redeemed_codes_user_active_grant_idx
  ON public.redeemed_codes (user_id, code)
  WHERE cancelled_at IS NULL;

CREATE OR REPLACE FUNCTION public.my_code_subscriptions()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
declare
  v_rows jsonb;
begin
  if auth.uid() is null then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(entry order by entry->>'redeemed_at' desc), '[]'::jsonb)
  into v_rows
  from (
    select jsonb_build_object(
      'code', r.code,
      'plan', c.plan,
      'months', c.months,
      'redeemed_at', r.redeemed_at,
      'ends_at', r.redeemed_at + (c.months || ' months')::interval
    ) as entry
    from public.redeemed_codes r
    join public.subscription_codes c on c.code = r.code
    where r.user_id = auth.uid()
      and r.cancelled_at is null
      and r.redeemed_at + (c.months || ' months')::interval > now()
  ) rows;

  return v_rows;
end;
$function$;

REVOKE ALL ON FUNCTION public.my_code_subscriptions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_code_subscriptions() TO authenticated, service_role;