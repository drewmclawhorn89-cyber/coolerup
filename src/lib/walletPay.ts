import type { PaymentMethod as StripeJsPaymentMethod } from "@stripe/stripe-js";
import { requestGooglePay } from "@/lib/googlepay";
import {
  completeStripeNextAction,
  fetchStripePublicConfig,
  type PreparedWalletRequest,
} from "@/lib/stripeClient";
import type { CardBrand, PaymentMethod } from "@/lib/subscriptions";

export type RequiresActionResponse = {
  ok: false;
  requiresAction?: boolean;
  clientSecret?: string;
  paymentIntentId?: string;
  message: string;
};

function normalizeBrand(raw: string | undefined): CardBrand {
  const b = (raw ?? "").toLowerCase();
  if (b === "visa" || b === "mastercard" || b === "amex" || b === "discover") return b;
  return "card";
}

function stripePmToLocal(pm: StripeJsPaymentMethod): PaymentMethod {
  return {
    provider: "googlepay",
    brand: normalizeBrand(pm.card?.brand),
    last4: pm.card?.last4 ?? "0000",
    expMonth: pm.card?.exp_month ?? 0,
    expYear: pm.card?.exp_year ?? 0,
    holder: "Google Wallet",
    addedAt: new Date().toISOString(),
  };
}

/**
 * Runs a server charge call, transparently handling Stripe 3D Secure
 * (`requires_action`) in the browser and re-confirming `paymentIntentId` on the
 * server once the buyer finishes bank verification.
 */
export async function runWithThreeDSecure<T extends { ok: boolean; message?: string }>(
  attempt: (args: { paymentToken?: string; paymentIntentId?: string }) => Promise<
    T | (T & RequiresActionResponse)
  >,
  paymentToken: string,
): Promise<T> {
  const first = await attempt({ paymentToken });
  if (first.ok) return first;

  const challenge = first as RequiresActionResponse;
  if (challenge.requiresAction && challenge.clientSecret && challenge.paymentIntentId) {
    const nextAction = await completeStripeNextAction(challenge.clientSecret);
    if (!nextAction.ok) {
      return { ...first, ok: false, message: nextAction.message } as T;
    }
    return attempt({ paymentIntentId: nextAction.paymentIntentId });
  }

  return first;
}

export type WalletFlowOutcome<T> =
  | { kind: "done"; result: T; paymentMethod: PaymentMethod }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

/**
 * Triggers Google Wallet using Stripe's `PaymentRequest` when prepared (works in
 * live production without requiring a separate Google Merchant Console ID),
 * falling back to Google Pay `pay.js` when `PaymentRequest` is unavailable.
 */
export async function payWithGoogleWalletFlow<
  T extends { ok: boolean; message?: string },
>(opts: {
  amountUsd: number;
  label: string;
  preparedWallet: PreparedWalletRequest | null;
  execute: (args: { paymentToken?: string; paymentIntentId?: string }) => Promise<T>;
}): Promise<WalletFlowOutcome<T>> {
  const { amountUsd, label, preparedWallet, execute } = opts;

  if (preparedWallet && amountUsd > 0) {
    return new Promise<WalletFlowOutcome<T>>((resolve) => {
      const pr = preparedWallet.paymentRequest;
      let settled = false;

      const onCancel = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ kind: "cancelled" });
      };

      const onPaymentMethod = async (ev: {
        paymentMethod: StripeJsPaymentMethod;
        complete: (status: "success" | "fail") => void;
      }) => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          const pm = ev.paymentMethod;
          const localPm = stripePmToLocal(pm);
          const first = await execute({ paymentToken: pm.id });

          if (first.ok) {
            ev.complete("success");
            resolve({ kind: "done", result: first, paymentMethod: localPm });
            return;
          }

          const challenge = first as T & RequiresActionResponse;
          if (challenge.requiresAction && challenge.clientSecret) {
            ev.complete("success");
            const action = await completeStripeNextAction(challenge.clientSecret);
            if (!action.ok) {
              resolve({ kind: "error", message: action.message });
              return;
            }
            const confirmed = await execute({ paymentIntentId: action.paymentIntentId });
            if (confirmed.ok) {
              resolve({ kind: "done", result: confirmed, paymentMethod: localPm });
            } else {
              resolve({
                kind: "error",
                message: confirmed.message ?? "Payment could not be completed.",
              });
            }
            return;
          }

          ev.complete("fail");
          resolve({ kind: "error", message: first.message ?? "Google Wallet payment failed." });
        } catch (err) {
          ev.complete("fail");
          resolve({
            kind: "error",
            message: err instanceof Error ? err.message : "Google Wallet payment failed.",
          });
        }
      };

      const cleanup = () => {
        pr.off("paymentmethod", onPaymentMethod as never);
        pr.off("cancel", onCancel);
      };

      pr.on("paymentmethod", onPaymentMethod as never);
      pr.on("cancel", onCancel);

      try {
        pr.show();
      } catch {
        cleanup();
        // Fall through cleanly if browser rejects PaymentRequest.show().
        void fallbackPayJs();
      }

      async function fallbackPayJs() {
        if (settled) return;
        settled = true;
        const outcome = await requestGooglePay(amountUsd, label);
        if (!outcome.ok) {
          if (outcome.reason === "cancelled") {
            resolve({ kind: "cancelled" });
          } else {
            resolve({
              kind: "error",
              message:
                outcome.reason === "unavailable"
                  ? "Google Wallet isn't available in this browser — use Card or Venmo."
                  : (outcome.message ?? "Google Wallet could not complete the payment."),
            });
          }
          return;
        }
        const final = await runWithThreeDSecure(execute, outcome.token);
        if (final.ok) {
          resolve({ kind: "done", result: final, paymentMethod: outcome.paymentMethod });
        } else {
          resolve({ kind: "error", message: final.message ?? "Payment failed." });
        }
      }
    });
  }

  // Verify Stripe readiness before opening pay.js so users aren't prompted when Stripe is unconfigured.
  const runtimeConfig = await fetchStripePublicConfig();
  if (!runtimeConfig.configured) {
    return {
      kind: "error",
      message:
        "Stripe isn't connected on this server yet. Add your Stripe secret key in server settings, or pay with Venmo.",
    };
  }
  if (runtimeConfig.keyModeMismatch) {
    return {
      kind: "error",
      message:
        "Stripe publishable key does not match the server's Stripe secret key mode (live vs test).",
    };
  }

  // Fallback to Google Pay JS (`pay.js`), also used for $0 card saves & tests.
  const outcome = await requestGooglePay(amountUsd, label, runtimeConfig.publishableKey);
  if (!outcome.ok) {
    if (outcome.reason === "cancelled") return { kind: "cancelled" };
    return {
      kind: "error",
      message:
        outcome.reason === "unavailable"
          ? "Google Wallet isn't available in this browser — use Card or Venmo."
          : (outcome.message ?? "Google Wallet could not complete the payment."),
    };
  }
  const final = await runWithThreeDSecure(execute, outcome.token);
  if (final.ok) {
    return { kind: "done", result: final, paymentMethod: outcome.paymentMethod };
  }
  return { kind: "error", message: final.message ?? "Payment failed." };
}
