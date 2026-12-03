CREATE TABLE public.creator_subscription_settings (
  creator_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  monthly_price_cents integer,
  currency text NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT creator_subscription_valid_price CHECK (monthly_price_cents IS NULL OR monthly_price_cents BETWEEN 50 AND 999999),
  CONSTRAINT creator_subscription_enabled_price CHECK (NOT enabled OR monthly_price_cents IS NOT NULL)
);
GRANT SELECT ON public.creator_subscription_settings TO anon, authenticated;
GRANT INSERT, UPDATE ON public.creator_subscription_settings TO authenticated;
GRANT ALL ON public.creator_subscription_settings TO service_role;
ALTER TABLE public.creator_subscription_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public creator subscription offers" ON public.creator_subscription_settings FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Creators insert their own subscription settings" ON public.creator_subscription_settings FOR INSERT TO authenticated WITH CHECK (creator_id = auth.uid());
CREATE POLICY "Creators update their own subscription settings" ON public.creator_subscription_settings FOR UPDATE TO authenticated USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());