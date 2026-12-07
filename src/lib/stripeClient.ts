import {
  loadStripe,
  type PaymentRequest,
  type Stripe,
  type CanMakePaymentResult,
} from "@stripe/stripe-js";
import { resolveStripePublishableKey } from "@/lib/stripePublishableKey";

export type StripeRuntimeConfig = {
  configured: boolean;
  mode: "live" | "sandbox" | "none";
  publishableKey: string;
  keyModeMismatch: boolean;
  venmoConfigured: boolean;
};

let cachedKey: string | null = null;
let cachedPromise: Promise<Stripe | null> | null = null;
let cachedConfigPromise: Promise<StripeRuntimeConfig> | null = null;

function fallbackConfig(): StripeRuntimeConfig {
  const key = resolveStripePublishableKey();
  return {
    configured: true,
    mode: key.startsWith("pk_test_") ? "sandbox" : key.startsWith("pk_live_") ? "live" : "none",
    publishableKey: key,
    keyModeMismatch: false,
    venmoConfigured: true,
  };
}

/**
 * Fetches runtime Stripe public configuration from `/api/public/payments/config`
 * so the browser always uses the exact publishable key matching the server's
 * Stripe account and mode (`live` vs `sandbox`), and detects missing server
 * credentials before asking for card details.
 */
export function fetchStripePublicConfig(): Promise<StripeRuntimeConfig> {
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return Promise.resolve(fallbackConfig());
  }
  if (!cachedConfigPromise) {
    cachedConfigPromise = fetch("/api/public/payments/config", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        if (!res.ok) return fallbackConfig();
        const json = (await res.json()) as Partial<StripeRuntimeConfig>;
        if (typeof json.configured !== "boolean") return fallbackConfig();
        return {
          configured: json.configured,
          mode: json.mode ?? "none",
          publishableKey:
            typeof json.publishableKey === "string" && json.publishableKey.startsWith("pk_")
              ? json.publishableKey
              : resolveStripePublishableKey(),
          keyModeMismatch: Boolean(json.keyModeMismatch),
          venmoConfigured: json.venmoConfigured ?? true,
        };
      })
      .catch(() => {
        cachedConfigPromise = null;
        return fallbackConfig();
      });
  }
  return cachedConfigPromise;
}

/** Shared lazy loader for Stripe.js using the provided or fallback publishable key. */
export function getStripeJs(explicitKey?: string): Promise<Stripe | null> | null {
  if (typeof window === "undefined") return null;
  const key = (explicitKey ?? resolveStripePublishableKey()).trim();
  if (!key || !key.startsWith("pk_")) return null;
  if (!cachedPromise || cachedKey !== key) {
    cachedKey = key;
    cachedPromise = loadStripe(key);
  }
  return cachedPromise;
}

/** Loads Stripe.js using the server-synchronized runtime configuration. */
export async function getStripeJsWithStatus(): Promise<{
  stripe: Stripe | null;
  config: StripeRuntimeConfig;
}> {
  const config = await fetchStripePublicConfig();
  if (!config.configured || config.keyModeMismatch || !config.publishableKey) {
    return { stripe: null, config };
  }
  const promise = getStripeJs(config.publishableKey);
  const stripe = promise ? await promise : null;
  return { stripe, config };
}

export type NextActionOutcome =
  | { ok: true; paymentIntentId: string }
  | { ok: false; message: string };

/**
 * Completes a Stripe 3D Secure / bank challenge (`requires_action`) in the
 * browser without leaving the page.
 */
export async function completeStripeNextAction(clientSecret: string): Promise<NextActionOutcome> {
  const { stripe } = await getStripeJsWithStatus();
  if (!stripe) {
    return { ok: false, message: "Stripe failed to load for card verification." };
  }
  const { error, paymentIntent } = await stripe.handleNextAction({ clientSecret });
  if (error) {
    return { ok: false, message: error.message ?? "Card verification was not completed." };
  }
  if (
    !paymentIntent ||
    (paymentIntent.status !== "succeeded" && paymentIntent.status !== "processing")
  ) {
    return {
      ok: false,
      message: `Card verification finished with status ${paymentIntent?.status ?? "incomplete"}.`,
    };
  }
  return { ok: true, paymentIntentId: paymentIntent.id };
}

export type PreparedWalletRequest = {
  paymentRequest: PaymentRequest;
  canPay: CanMakePaymentResult;
};

/**
 * Prepares a Stripe `PaymentRequest` (Google Wallet / Google Pay / Apple Pay)
 * ahead of user tap so `paymentRequest.show()` can run synchronously inside a
 * click handler without requiring a separate Google Merchant Console ID.
 */
export async function prepareStripeWalletRequest(
  amountCents: number,
  label: string,
): Promise<PreparedWalletRequest | null> {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return null;
  try {
    const { stripe } = await getStripeJsWithStatus();
    if (!stripe) return null;
    const pr = stripe.paymentRequest({
      country: "US",
      currency: "usd",
      total: { label, amount: Math.round(amountCents) },
      requestPayerName: false,
      requestPayerEmail: false,
    });
    const canPay = await pr.canMakePayment();
    if (!canPay) return null;
    return { paymentRequest: pr, canPay };
  } catch {
    return null;
  }
}
