import type { PaymentMethod as StripeJsPaymentMethod } from "@stripe/stripe-js";
import {
  createAltMethodPaymentIntent,
  type AltPaymentItem,
  type AltPaymentMethod,
} from "@/lib/altPayments.functions";
import { requestGooglePay } from "@/lib/googlepay";
import {
  buildCashAppDirectUrl,
  buildPayPalDirectUrl,
  completeStripeNextAction,
  confirmStripeCashAppPayment,
  confirmStripePayPalPayment,
  fetchStripePublicConfig,
  type PreparedWalletRequest,
} from "@/lib/stripeClient";
import type { CardBrand, PaymentMethod, PaymentProvider } from "@/lib/subscriptions";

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

function stripePmToLocal(
  pm: StripeJsPaymentMethod,
  provider: PaymentProvider,
  holder: string,
): PaymentMethod {
  return {
    provider,
    brand: normalizeBrand(pm.card?.brand),
    last4: pm.card?.last4 ?? "0000",
    expMonth: pm.card?.exp_month ?? 0,
    expYear: pm.card?.exp_year ?? 0,
    holder,
    addedAt: new Date().toISOString(),
  };
}

export function syntheticWalletPaymentMethod(provider: "cashapp" | "paypal"): PaymentMethod {
  return {
    provider,
    brand: "card",
    last4: "0000",
    expMonth: 0,
    expYear: 0,
    holder: provider === "cashapp" ? "Cash App" : "PayPal",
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
  | { kind: "redirecting" }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

function runStripePaymentRequestSheet<T extends { ok: boolean; message?: string }>(opts: {
  preparedWallet: PreparedWalletRequest;
  provider: "googlepay" | "applepay";
  holderLabel: string;
  execute: (args: { paymentToken?: string; paymentIntentId?: string }) => Promise<T>;
  onShowFailed?: () => Promise<WalletFlowOutcome<T>>;
}): Promise<WalletFlowOutcome<T>> {
  const { preparedWallet, provider, holderLabel, execute, onShowFailed } = opts;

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
        const localPm = stripePmToLocal(pm, provider, holderLabel);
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
        resolve({ kind: "error", message: first.message ?? `${holderLabel} payment failed.` });
      } catch (err) {
        ev.complete("fail");
        resolve({
          kind: "error",
          message: err instanceof Error ? err.message : `${holderLabel} payment failed.`,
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
      if (onShowFailed) {
        void onShowFailed().then((res) => {
          if (!settled) {
            settled = true;
            resolve(res);
          }
        });
      } else {
        settled = true;
        resolve({ kind: "error", message: `${holderLabel} sheet could not open in this browser.` });
      }
    }
  });
}

/**
 * Triggers Apple Pay via Stripe's native `PaymentRequest` on Safari (iOS/macOS).
 */
export async function payWithApplePayFlow<T extends { ok: boolean; message?: string }>(opts: {
  preparedWallet: PreparedWalletRequest | null;
  execute: (args: { paymentToken?: string; paymentIntentId?: string }) => Promise<T>;
}): Promise<WalletFlowOutcome<T>> {
  const { preparedWallet, execute } = opts;

  if (preparedWallet?.canPay["applePay"]) {
    return runStripePaymentRequestSheet({
      preparedWallet,
      provider: "applepay",
      holderLabel: "Apple Pay",
      execute,
    });
  }

  const runtimeConfig = await fetchStripePublicConfig();
  if (!runtimeConfig.configured) {
    return {
      kind: "error",
      message:
        "Apple Pay requires Stripe to be connected on this server. Add STRIPE_SECRET_KEY in server settings, or pay with Venmo.",
    };
  }
  if (runtimeConfig.keyModeMismatch) {
    return {
      kind: "error",
      message:
        "Stripe publishable key does not match the server's Stripe secret key mode (live vs test).",
    };
  }

  return {
    kind: "error",
    message:
      "Apple Pay is only available in Safari on an iPhone, iPad, or Mac with a card in Apple Wallet — use Card, Google Wallet, Cash App, PayPal, or Venmo.",
  };
}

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

  const fallbackPayJs = async (): Promise<WalletFlowOutcome<T>> => {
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

    const outcome = await requestGooglePay(amountUsd, label, runtimeConfig.publishableKey);
    if (!outcome.ok) {
      if (outcome.reason === "cancelled") return { kind: "cancelled" };
      return {
        kind: "error",
        message:
          outcome.reason === "unavailable"
            ? "Google Wallet isn't available in this browser — use Card, Apple Pay, Cash App, PayPal, or Venmo."
            : (outcome.message ?? "Google Wallet could not complete the payment."),
      };
    }
    const final = await runWithThreeDSecure(execute, outcome.token);
    if (final.ok) {
      return { kind: "done", result: final, paymentMethod: outcome.paymentMethod };
    }
    return { kind: "error", message: final.message ?? "Payment failed." };
  };

  // Only route to Stripe PaymentRequest when it's Google Pay / non-Apple wallet.
  if (preparedWallet && !preparedWallet.canPay["applePay"] && amountUsd > 0) {
    return runStripePaymentRequestSheet({
      preparedWallet,
      provider: "googlepay",
      holderLabel: "Google Wallet",
      execute,
      onShowFailed: fallbackPayJs,
    });
  }

  return fallbackPayJs();
}

/**
 * Builds a same-origin return URL carrying the Coolerup purchase context so
 * Cash App mobile & PayPal redirects automatically confirm and unlock on return.
 */
export function buildAltPaymentReturnUrl(
  params: Record<string, string>,
  returnPath?: string,
): string {
  if (typeof window === "undefined") return "https://coolerup.lovable.app";
  const url = returnPath
    ? new URL(returnPath, window.location.origin)
    : new URL(window.location.href);
  url.searchParams.delete("payment_intent");
  url.searchParams.delete("payment_intent_client_secret");
  url.searchParams.delete("redirect_status");
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

export type AltPaymentOutcome<T> =
  | { kind: "done"; result: T; paymentMethod: PaymentMethod }
  | { kind: "redirecting" }
  | { kind: "direct_fallback"; url: string; handle: string }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

/**
 * Pays via Cash App Pay or PayPal using a server-created Stripe PaymentIntent.
 *
 * - Cash App Pay on desktop opens Stripe's QR modal and completes in-page,
 *   immediately verifying & unlocking via `confirmIntent(paymentIntentId)`.
 * - Cash App Pay on mobile & PayPal redirect to authorize, then return to
 *   `returnUrl` where the page confirms the PaymentIntent on the server.
 * - If Stripe isn't configured on this server yet and `CASHAPP_HANDLE` or
 *   `PAYPAL_HANDLE` is set, returns `direct_fallback` with a validated link.
 */
export async function payWithAltMethodFlow<
  T extends { ok: boolean; message?: string },
>(opts: {
  method: AltPaymentMethod;
  item: AltPaymentItem;
  amountCents: number;
  returnParams: Record<string, string>;
  returnPath?: string;
  confirmIntent: (paymentIntentId: string) => Promise<T>;
}): Promise<AltPaymentOutcome<T>> {
  const { method, item, amountCents, returnParams, returnPath, confirmIntent } = opts;
  const label = method === "cashapp" ? "Cash App" : "PayPal";
  const runtimeConfig = await fetchStripePublicConfig();

  if (!runtimeConfig.configured) {
    const directHandle =
      method === "cashapp" ? runtimeConfig.cashappHandle : runtimeConfig.paypalHandle;
    if (directHandle) {
      const url =
        method === "cashapp"
          ? buildCashAppDirectUrl(directHandle, amountCents)
          : buildPayPalDirectUrl(directHandle, amountCents);
      return { kind: "direct_fallback", url, handle: directHandle };
    }
    return {
      kind: "error",
      message: `${label} isn't connected on this server yet. Add STRIPE_SECRET_KEY${method === "cashapp" ? " (or CASHAPP_HANDLE)" : " (or PAYPAL_HANDLE)"} in server settings, or pay with Venmo.`,
    };
  }

  if (runtimeConfig.keyModeMismatch) {
    return {
      kind: "error",
      message:
        "Stripe publishable key does not match the server's Stripe secret key mode (live vs test).",
    };
  }

  const created = await createAltMethodPaymentIntent({
    data: { method, item },
  });
  if (!created.ok) {
    return { kind: "error", message: created.message };
  }

  const returnUrl = buildAltPaymentReturnUrl(
    {
      coolerup_pay_method: method,
      ...returnParams,
    },
    returnPath,
  );

  const confirmed =
    method === "cashapp"
      ? await confirmStripeCashAppPayment(created.clientSecret, returnUrl)
      : await confirmStripePayPalPayment(created.clientSecret, returnUrl);

  if (confirmed.kind === "cancelled") return { kind: "cancelled" };
  if (confirmed.kind === "redirecting") return { kind: "redirecting" };
  if (confirmed.kind === "error") return { kind: "error", message: confirmed.message };

  const serverRes = await confirmIntent(confirmed.paymentIntentId);
  if (serverRes.ok) {
    return {
      kind: "done",
      result: serverRes,
      paymentMethod: syntheticWalletPaymentMethod(method),
    };
  }
  return {
    kind: "error",
    message: serverRes.message ?? `${label} payment could not be confirmed.`,
  };
}
