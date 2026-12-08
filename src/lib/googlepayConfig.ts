/**
 * Public Google Pay configuration.
 *
 * Google Pay only shows real cards when the merchant is registered in the
 * Google Pay Business Console and the tokenization request names a real
 * payment gateway. The values below are therefore read from the environment
 * instead of being hard-coded, and nothing here is a secret: `VITE_*` values
 * are inlined into the browser bundle by Vite.
 *
 * Required (all public):
 *   VITE_GOOGLE_PAY_MERCHANT_ID            - "merchant:..." id from the Google Pay
 *                                            Business Console (production only).
 *   VITE_GOOGLE_PAY_GATEWAY                - processor name, e.g. "square" or "adyen".
 *   VITE_GOOGLE_PAY_GATEWAY_MERCHANT_ID    - the processor-side identifier Google Pay
 *                                            must tokenize for (Square location id,
 *                                            Adyen merchant account, ...).
 *
 * When any of them is missing the integration is *not configured*: the sheet is
 * never opened with placeholder values, so a user can never be shown a fake
 * "example" gateway or a test-environment card list that does not exist.
 */

type ViteEnv = Record<string, unknown>;

const ENV: ViteEnv = ((import.meta as { env?: ViteEnv }).env ?? {}) as ViteEnv;

function readEnv(name: string): string {
  // `import.meta.env` is inlined by Vite for the browser build. During tests
  // (and on the server) the value can also arrive through `process.env`, which
  // is what `vi.stubEnv` writes to, so check that first when it exists.
  const fromProcess = typeof process !== "undefined" && process.env ? process.env[name] : undefined;
  const raw = typeof fromProcess === "string" ? fromProcess : ENV[name];
  return typeof raw === "string" ? raw.trim() : "";
}

/** Merchant id registered with Google (empty until production onboarding). */
export const GOOGLE_PAY_MERCHANT_ID = readEnv("VITE_GOOGLE_PAY_MERCHANT_ID");

/** Payment gateway Google Pay should tokenize for. */
export const GOOGLE_PAY_GATEWAY = (readEnv("VITE_GOOGLE_PAY_GATEWAY") || "square").toLowerCase();

/** Gateway-side merchant identifier (Square location id, Adyen merchant account, ...). */
export const GOOGLE_PAY_GATEWAY_MERCHANT_ID = readEnv("VITE_GOOGLE_PAY_GATEWAY_MERCHANT_ID");

/**
 * Gateways Google Pay can tokenize for. Kept as an allow-list so a typo in the
 * environment can never silently fall back to a placeholder gateway.
 */
export const GOOGLE_PAY_GATEWAYS = [
  "square",
  "adyen",
  "braintree",
  "checkout.com",
  "worldpay",
  "firstdata",
  "stripe",
] as const;

export type GooglePayGateway = (typeof GOOGLE_PAY_GATEWAYS)[number];

export function isKnownGateway(gateway: string): gateway is GooglePayGateway {
  return (GOOGLE_PAY_GATEWAYS as readonly string[]).includes(gateway);
}

/**
 * True only when every value needed to open a *real* Google Pay sheet is
 * present. `example` is rejected explicitly: that was the placeholder gateway
 * that made the old build look like it worked while charging nothing.
 */
export function googlePayConfigured(): boolean {
  if (!GOOGLE_PAY_MERCHANT_ID) return false;
  if (!GOOGLE_PAY_GATEWAY || GOOGLE_PAY_GATEWAY === "example") return false;
  if (!isKnownGateway(GOOGLE_PAY_GATEWAY)) return false;
  return Boolean(GOOGLE_PAY_GATEWAY_MERCHANT_ID);
}

/** Google Pay environment: PRODUCTION only once the merchant is configured. */
export const GOOGLE_PAY_ENV: "TEST" | "PRODUCTION" = googlePayConfigured() ? "PRODUCTION" : "TEST";

/** Human-readable list of what is missing, for diagnostics and setup docs. */
export function missingGooglePayConfig(): string[] {
  const missing: string[] = [];
  if (!GOOGLE_PAY_MERCHANT_ID) missing.push("VITE_GOOGLE_PAY_MERCHANT_ID");
  if (!GOOGLE_PAY_GATEWAY || GOOGLE_PAY_GATEWAY === "example") {
    missing.push("VITE_GOOGLE_PAY_GATEWAY");
  } else if (!isKnownGateway(GOOGLE_PAY_GATEWAY)) {
    missing.push(`VITE_GOOGLE_PAY_GATEWAY (unsupported: ${GOOGLE_PAY_GATEWAY})`);
  }
  if (!GOOGLE_PAY_GATEWAY_MERCHANT_ID) missing.push("VITE_GOOGLE_PAY_GATEWAY_MERCHANT_ID");
  return missing;
}
