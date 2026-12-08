/**
 * Public Stripe configuration.
 *
 * Only the *publishable* key ever reaches the browser. It is safe to ship in
 * the bundle by design: it can tokenize card details but cannot read or move
 * money without the secret key, which lives only in the server environment.
 *
 * Resolution order:
 *   1. VITE_STRIPE_PUBLISHABLE_KEY
 *   2. VITE_PAYMENTS_CLIENT_TOKEN
 *   3. VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY
 *   4. DEFAULT_STRIPE_PUBLISHABLE_KEY (build-time fallback)
 *
 * The fallback exists so a host with no environment variables configured still
 * ships a working card form instead of showing "Payments are unavailable right
 * now". A `pk_` value is public either way, so shipping it is not a leak.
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

/**
 * Build-time fallback: the live publishable key for the Coolerup Stripe
 * account. Public by design. Rotate it in the Stripe dashboard and update this
 * constant if the account is ever compromised.
 */
export const DEFAULT_STRIPE_PUBLISHABLE_KEY =
  "pk_live_51Uib1tI47yIY0EoCKJVb0ZrhYrNUQXA7oNLGVxQ3dXd8C852XLZRTM7sfKkrF2E5LivLdI96BLhXz9ZgcYzsZ2m800HFk96VOT";

/** Publishable key, preferring a configured env var over the fallback. */
export function resolveStripePublishableKey(): string {
  const candidates = [
    readEnv("VITE_STRIPE_PUBLISHABLE_KEY"),
    readEnv("VITE_PAYMENTS_CLIENT_TOKEN"),
    readEnv("VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY"),
    DEFAULT_STRIPE_PUBLISHABLE_KEY,
  ];
  for (const raw of candidates) {
    const value = raw.trim();
    if (/^pk_(test|live)_[A-Za-z0-9]+$/.test(value)) return value;
  }
  return "";
}

/** Publishable key in use. Never empty unless the fallback was removed. */
export const STRIPE_PUBLISHABLE_KEY = resolveStripePublishableKey();

/**
 * True when a usable publishable key is available. The card form is only
 * rendered when this is true, so checkout fails closed instead of showing a
 * form that cannot charge.
 */
export function stripeConfigured(): boolean {
  return /^pk_(test|live)_[A-Za-z0-9]+$/.test(resolveStripePublishableKey());
}

/** True when the key is a live key, i.e. real money will move. */
export function stripeLiveMode(): boolean {
  return resolveStripePublishableKey().startsWith("pk_live_");
}

/** What is missing, for diagnostics and setup docs. */
export function missingStripeConfig(): string[] {
  const key = resolveStripePublishableKey();
  if (!key) return ["VITE_STRIPE_PUBLISHABLE_KEY"];
  return [];
}
