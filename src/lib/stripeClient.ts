import {
  loadStripe,
  type PaymentRequest,
  type Stripe,
  type CanMakePaymentResult,
} from "@stripe/stripe-js";
import { resolveStripePublishableKey } from "@/lib/stripePublishableKey";

let cachedKey: string | null = null;
let cachedPromise: Promise<Stripe | null> | null = null;

/** Shared lazy loader for Stripe.js using the resolved publishable key. */
export function getStripeJs(): Promise<Stripe | null> | null {
  if (typeof window === "undefined") return null;
  const key = resolveStripePublishableKey();
  if (!key) return null;
  if (!cachedPromise || cachedKey !== key) {
    cachedKey = key;
    cachedPromise = loadStripe(key);
  }
  return cachedPromise;
}

export type NextActionOutcome =
  | { ok: true; paymentIntentId: string }
  | { ok: false; message: string };

/**
 * Completes a Stripe 3D Secure / bank challenge (`requires_action`) in the
 * browser without leaving the page.
 */
export async function completeStripeNextAction(clientSecret: string): Promise<NextActionOutcome> {
  const promise = getStripeJs();
  const stripe = promise ? await promise : null;
  if (!stripe) {
    return { ok: false, message: "Stripe failed to load for card verification." };
  }
  const { error, paymentIntent } = await stripe.handleNextAction({ clientSecret });
  if (error) {
    return { ok: false, message: error.message ?? "Card verification was not completed." };
  }
  if (!paymentIntent || paymentIntent.status !== "succeeded") {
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
    const promise = getStripeJs();
    const stripe = promise ? await promise : null;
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
