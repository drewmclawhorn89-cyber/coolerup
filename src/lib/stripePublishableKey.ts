/**
 * Single source of truth for the browser Stripe publishable key.
 *
 * A publishable key (`pk_live_...` / `pk_test_...`) is public by design: it is
 * inlined into the client bundle and is only good for tokenizing card details
 * in the browser. It cannot read customer data, create charges, or move money —
 * that all requires the server-only `STRIPE_SECRET_KEY`, which must never
 * appear here or anywhere else in the client bundle.
 *
 * Resolution order:
 *   1. `VITE_PAYMENTS_CLIENT_TOKEN`
 *   2. `VITE_STRIPE_PUBLISHABLE_KEY`
 *   3. `VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY`
 *   4. `DEFAULT_STRIPE_PUBLISHABLE_KEY` (build-time fallback below)
 *
 * The env vars win so a sandbox build can point at `pk_test_...` without
 * editing source. The fallback exists so a build on a host that has no
 * environment variables configured (Lovable, a fresh CI runner) still ships a
 * working checkout instead of silently falling back to the non-charging
 * Google Pay test gateway.
 */

/**
 * Build-time fallback used when no `VITE_*` Stripe key is present in the
 * environment. This is the live publishable key for the Coolerup Stripe
 * account. Rotate it in the Stripe dashboard and update this constant if the
 * account is ever compromised.
 */
export const DEFAULT_STRIPE_PUBLISHABLE_KEY =
  "pk_live_51Uib1tI47yIY0EoCKJVb0ZrhYrNUQXA7oNLGVxQ3dXd8C852XLZRTM7sfKkrF2E5LivLdI96BLhXz9ZgcYzsZ2m800HFk96VOT";

function fromEnv(): string[] {
  const env = (import.meta as { env?: Record<string, unknown> }).env;
  if (!env) return [];
  return [
    env["VITE_PAYMENTS_CLIENT_TOKEN"],
    env["VITE_STRIPE_PUBLISHABLE_KEY"],
    env["VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY"],
  ].filter((value): value is string => typeof value === "string");
}

/**
 * Returns the publishable key to use in the browser, or `""` if nothing
 * usable is configured. Only values starting with `pk_` are accepted so a
 * secret key (`sk_...`) can never be picked up by accident.
 */
export function resolveStripePublishableKey(): string {
  for (const raw of [...fromEnv(), DEFAULT_STRIPE_PUBLISHABLE_KEY]) {
    const value = raw.trim();
    if (value.startsWith("pk_")) return value;
  }
  return "";
}
