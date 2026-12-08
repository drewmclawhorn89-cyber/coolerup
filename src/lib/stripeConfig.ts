/**
 * Public Stripe configuration.
 *
 * Only the *publishable* key ever reaches the browser. It is safe to ship in
 * the bundle by design: it can create PaymentIntents but cannot read or move
 * money without the secret key, which lives only in the server environment.
 *
 * Required (public):
 *   VITE_STRIPE_PUBLISHABLE_KEY   - pk_live_... or pk_test_...
 *
 * When it is missing the card form is never rendered, so the app fails closed
 * instead of showing a checkout that cannot charge.
 */

type ViteEnv = Record<string, unknown>;

const ENV: ViteEnv = ((import.meta as { env?: ViteEnv }).env ?? {}) as ViteEnv;

function readEnv(name: string): string {
  // Vite inlines `import.meta.env` in the browser build; tests and the server
  // can supply the same value through `process.env`.
  const fromProcess = typeof process !== "undefined" && process.env ? process.env[name] : undefined;
  const raw = typeof fromProcess === "string" ? fromProcess : ENV[name];
  return typeof raw === "string" ? raw.trim() : "";
}

/** Publishable key. Empty until Stripe is configured for this deployment. */
export const STRIPE_PUBLISHABLE_KEY = readEnv("VITE_STRIPE_PUBLISHABLE_KEY");

/**
 * True only for a real Stripe publishable key. `pk_` is required so a stray
 * value (or an old placeholder) can never be mistaken for a working key.
 */
export function stripeConfigured(): boolean {
  return /^pk_(test|live)_[A-Za-z0-9]+$/.test(STRIPE_PUBLISHABLE_KEY);
}

/** True when the key is a live key, i.e. real money will move. */
export function stripeLiveMode(): boolean {
  return STRIPE_PUBLISHABLE_KEY.startsWith("pk_live_");
}

/** What is missing, for diagnostics and setup docs. */
export function missingStripeConfig(): string[] {
  const missing: string[] = [];
  if (!STRIPE_PUBLISHABLE_KEY) missing.push("VITE_STRIPE_PUBLISHABLE_KEY");
  else if (!stripeConfigured())
    missing.push("VITE_STRIPE_PUBLISHABLE_KEY (not a pk_test_/pk_live_ key)");
  return missing;
}
