ALTER TABLE public.user_subscriptions
  ADD COLUMN IF NOT EXISTS source TEXT,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT,
  ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS user_subscriptions_stripe_subscription_idx
  ON public.user_subscriptions (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

COMMENT ON COLUMN public.user_subscriptions.source IS 'Activation source such as payment; recorded for auditing and cancellation.';
COMMENT ON COLUMN public.user_subscriptions.stripe_subscription_id IS 'Provider subscription reference used to synchronize verified payment and cancellation events.';
COMMENT ON COLUMN public.user_subscriptions.stripe_customer_id IS 'Provider customer reference used for verified payment synchronization.';