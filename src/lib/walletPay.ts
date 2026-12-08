import { requestGooglePay } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PaymentTimeoutError,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import type { PaymentMethod } from "@/lib/subscriptions";

export type WalletFlowOutcome<T> =
  | { kind: "done"; result: T; paymentMethod: PaymentMethod }
  | { kind: "cancelled" }
  | { kind: "timeout"; message: string }
  | { kind: "error"; message: string };

/**
 * Runs a direct Google Pay payment flow bounded by a strict 10-second timeout.
 * Never touches Stripe and never hangs on "Processing...".
 */
export async function payWithGooglePayFlow<
  T extends { ok: boolean; message?: string },
>(opts: {
  amountUsd: number;
  label: string;
  execute: (args: { paymentToken: string }) => Promise<T>;
  timeoutMs?: number;
}): Promise<WalletFlowOutcome<T>> {
  const { amountUsd, label, execute, timeoutMs = PAYMENT_TIMEOUT_MS } = opts;

  try {
    const outcome = await withPaymentTimeout(requestGooglePay(amountUsd, label), timeoutMs);
    if (!outcome.ok) {
      if (outcome.reason === "cancelled") return { kind: "cancelled" };
      if (outcome.reason === "timeout") {
        return { kind: "timeout", message: PAYMENT_FAILED_MESSAGE };
      }
      return {
        kind: "error",
        message:
          outcome.reason === "unavailable"
            ? "Google Pay is unavailable in this browser. Use a card instead."
            : (outcome.message ?? PAYMENT_FAILED_MESSAGE),
      };
    }

    const result = await withPaymentTimeout(execute({ paymentToken: outcome.token }), timeoutMs);
    if (result.ok) {
      return { kind: "done", result, paymentMethod: outcome.paymentMethod };
    }
    return { kind: "error", message: result.message || PAYMENT_FAILED_MESSAGE };
  } catch (err) {
    if (err instanceof PaymentTimeoutError) {
      return { kind: "timeout", message: PAYMENT_FAILED_MESSAGE };
    }
    return { kind: "error", message: PAYMENT_FAILED_MESSAGE };
  }
}
