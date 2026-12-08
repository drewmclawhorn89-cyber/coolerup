import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PaymentTimeoutError,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import type { PaymentMethod } from "@/lib/subscriptions";
import {
  GOOGLE_PAY_ENV,
  GOOGLE_PAY_GATEWAY,
  GOOGLE_PAY_GATEWAY_MERCHANT_ID,
  GOOGLE_PAY_MERCHANT_ID,
  googlePayConfigured,
  missingGooglePayConfig,
} from "@/lib/googlepayConfig";

/**
 * Direct Google Pay integration (no Stripe).
 *
 * Uses Google Pay JS (`pay.google.com/gp/p/js/pay.js`) with strict timeouts so
 * readiness checks and payment sheets can never leave a screen stuck on
 * "Processing...".
 *
 * This is a *real* integration: the payment sheet is Google's own sheet, so the
 * only cards a buyer can pick are the cards already saved in their Google
 * Wallet. There is no card-number form anywhere in the app, and the token is
 * produced by Google for a registered gateway merchant - never by us.
 */

type AnyRecord = Record<string, unknown>;

const SCRIPT_SRC = "https://pay.google.com/gp/p/js/pay.js";
const MERCHANT_NAME = "Coolerup";
const SCRIPT_LOAD_TIMEOUT_MS = 4_000;
const READY_CHECK_TIMEOUT_MS = 4_000;

export { GOOGLE_PAY_ENV, googlePayConfigured, missingGooglePayConfig };

type PaymentsClientInstance = AnyRecord & {
  isReadyToPay: (req: AnyRecord) => Promise<{ result?: boolean } | undefined>;
  loadPaymentData: (req: AnyRecord) => Promise<AnyRecord | undefined>;
  createButton?: (opts: AnyRecord) => HTMLElement;
};

type PaymentsClientCtor = new (opts: AnyRecord) => PaymentsClientInstance;

type GooglePayWindow = Window & {
  google?: {
    payments?: { api?: { PaymentsClient?: PaymentsClientCtor } };
    pay?: { api?: { PaymentsClient?: PaymentsClientCtor } };
  };
};

function paymentsClientCtor(): PaymentsClientCtor | null {
  if (typeof window === "undefined") return null;
  const g = (window as GooglePayWindow).google;
  return g?.payments?.api?.PaymentsClient ?? g?.pay?.api?.PaymentsClient ?? null;
}

const ALLOWED_CARD_NETWORKS = ["AMEX", "DISCOVER", "MASTERCARD", "VISA"];

let scriptPromise: Promise<boolean> | null = null;
let scriptBlocked = false;

/** Injects Google Pay JS once and resolves true when the API is usable. */
export function loadGooglePay(): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(false);
  }
  if (paymentsClientCtor()) return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => done(Boolean(paymentsClientCtor())));
      existing.addEventListener("error", () => {
        scriptBlocked = true;
        done(false);
      });
      setTimeout(() => done(Boolean(paymentsClientCtor())), SCRIPT_LOAD_TIMEOUT_MS);
      return;
    }

    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => done(Boolean(paymentsClientCtor()));
    script.onerror = () => {
      scriptBlocked = true;
      done(false);
    };
    document.head.appendChild(script);
    setTimeout(() => done(Boolean(paymentsClientCtor())), SCRIPT_LOAD_TIMEOUT_MS);
  }).then((ok) => {
    if (!ok) scriptPromise = null;
    return ok;
  });

  return scriptPromise;
}

function paymentsClient(envOverride?: "TEST" | "PRODUCTION"): PaymentsClientInstance | null {
  const Ctor = paymentsClientCtor();
  if (!Ctor) return null;
  return new Ctor({
    environment: envOverride ?? GOOGLE_PAY_ENV,
  });
}

function baseCardPaymentMethod() {
  return {
    type: "CARD",
    parameters: {
      allowedAuthMethods: ["PAN_ONLY", "CRYPTOGRAM_3DS"],
      allowedCardNetworks: ALLOWED_CARD_NETWORKS,
      // Processors (Square, Adyen, ...) run address verification, so Google
      // must hand back the billing address the wallet already holds.
      billingAddressRequired: true,
      billingAddressParameters: { format: "FULL" },
    },
  };
}

function tokenizationSpecification() {
  return {
    type: "PAYMENT_GATEWAY",
    parameters: {
      gateway: GOOGLE_PAY_GATEWAY,
      gatewayMerchantId: GOOGLE_PAY_GATEWAY_MERCHANT_ID,
    },
  };
}

/**
 * True when this browser can show the Google Pay sheet *and* the app is wired
 * to a real merchant. `existingPaymentMethodRequired: true` is what makes the
 * sheet list the cards already in the buyer's Google Wallet instead of
 * offering a "add a new card" flow.
 */
export async function googlePayAvailable(): Promise<boolean> {
  if (!googlePayConfigured()) return false;
  const ok = await loadGooglePay();
  if (!ok) return false;
  const client = paymentsClient();
  if (!client) return false;
  try {
    const res = await withPaymentTimeout(
      client.isReadyToPay({
        apiVersion: 2,
        apiVersionMinor: 0,
        existingPaymentMethodRequired: true,
        allowedPaymentMethods: [baseCardPaymentMethod()],
      }),
      READY_CHECK_TIMEOUT_MS,
    );
    return Boolean(res?.result);
  } catch {
    return false;
  }
}

type TokenDetails = {
  token: string;
  last4: string;
  network: string;
  expMonth: number;
  expYear: number;
};

function readToken(raw: string): TokenDetails {
  const fallback: TokenDetails = {
    token: raw,
    last4: "0000",
    network: "",
    expMonth: 0,
    expYear: 0,
  };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as AnyRecord;
    const card = parsed["card"] as AnyRecord | undefined;
    if (card) {
      const last4 = String(card["last4"] ?? "");
      return {
        token: String(parsed["id"] ?? raw),
        last4: /^\d{4}$/.test(last4) ? last4 : "0000",
        network: String(card["brand"] ?? "").toUpperCase(),
        expMonth: Number(card["exp_month"] ?? 0) || 0,
        expYear: Number(card["exp_year"] ?? 0) || 0,
      };
    }
    const flat = JSON.stringify(parsed);
    const last4 = flat.match(/"last4"\s*:\s*"(\d{4})"/)?.[1];
    const network = flat.match(/"cardNetwork"\s*:\s*"([A-Z_]+)"/)?.[1];
    return {
      token: raw,
      last4: last4 ?? "0000",
      network: network ?? "",
      expMonth: 0,
      expYear: 0,
    };
  } catch {
    const loose = raw.match(/(\d{4})(?!.*\d)/);
    return { ...fallback, last4: loose?.[1] ?? "0000" };
  }
}

export type GooglePayReason =
  "ready" | "no-api" | "script-blocked" | "no-wallet" | "not-configured" | "unsupported";

export type GooglePayDiagnosis = { ready: boolean; reason: GooglePayReason };

export async function googlePayDiagnose(): Promise<GooglePayDiagnosis> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { ready: false, reason: "unsupported" };
  }
  if (!googlePayConfigured()) {
    return { ready: false, reason: "not-configured" };
  }
  const ok = await loadGooglePay();
  if (!ok) {
    return { ready: false, reason: scriptBlocked ? "script-blocked" : "no-api" };
  }
  const client = paymentsClient();
  if (!client) return { ready: false, reason: "no-api" };
  try {
    const res = await withPaymentTimeout(
      client.isReadyToPay({
        apiVersion: 2,
        apiVersionMinor: 0,
        existingPaymentMethodRequired: true,
        allowedPaymentMethods: [baseCardPaymentMethod()],
      }),
      READY_CHECK_TIMEOUT_MS,
    );
    return res?.result ? { ready: true, reason: "ready" } : { ready: false, reason: "no-wallet" };
  } catch {
    return { ready: false, reason: "no-wallet" };
  }
}

export function resetGooglePay(): void {
  scriptPromise = null;
  scriptBlocked = false;
  if (typeof document !== "undefined") {
    document.querySelectorAll(`script[src="${SCRIPT_SRC}"]`).forEach((el) => el.remove());
  }
  if (typeof window !== "undefined") {
    delete (window as GooglePayWindow).google;
  }
}

/**
 * Builds Google's official "Buy with Google Pay" button. Google renders the
 * button (and the wallet card picker) itself, which is the only supported way
 * to surface the buyer's real saved cards.
 */
export async function googlePayButton(opts: {
  onClick: () => void;
  buttonType?: "buy" | "plain" | "pay" | "checkout" | "book" | "donate" | "order";
  buttonColor?: "default" | "black" | "white";
  buttonLocale?: string;
}): Promise<HTMLElement | null> {
  if (!googlePayConfigured()) return null;
  const ok = await loadGooglePay();
  if (!ok) return null;
  const client = paymentsClient();
  if (!client?.createButton) return null;
  try {
    return client.createButton({
      onClick: opts.onClick,
      buttonType: opts.buttonType ?? "pay",
      buttonColor: opts.buttonColor ?? "black",
      buttonLocale: opts.buttonLocale ?? "en",
      buttonSizeMode: "fill",
      allowedPaymentMethods: [baseCardPaymentMethod()],
    });
  } catch {
    return null;
  }
}

export type GooglePayOutcome =
  | { ok: true; paymentMethod: PaymentMethod; token: string }
  | {
      ok: false;
      reason: "unavailable" | "cancelled" | "timeout" | "failed";
      message?: string;
    };

/**
 * Opens the native Google Pay sheet with a 10-second timeout and returns a
 * PaymentMethod record plus the gateway token.
 *
 * The sheet is only opened when the merchant and gateway are configured, so a
 * buyer is never shown a placeholder gateway or a fake card list.
 */
export async function requestGooglePay(price: number, label: string): Promise<GooglePayOutcome> {
  if (!googlePayConfigured()) return { ok: false, reason: "unavailable" };

  const ok = await loadGooglePay();
  const client = ok ? paymentsClient(GOOGLE_PAY_ENV) : null;
  if (!client) return { ok: false, reason: "unavailable" };

  const savingOnly = !(price > 0);
  const transactionInfo: AnyRecord = savingOnly
    ? {
        totalPriceStatus: "NOT_CURRENTLY_KNOWN",
        currencyCode: "USD",
        countryCode: "US",
        transactionId: `coolerup-${Date.now()}`,
        totalPriceLabel: label,
      }
    : {
        totalPriceStatus: "FINAL",
        totalPrice: price.toFixed(2),
        currencyCode: "USD",
        countryCode: "US",
        transactionId: `coolerup-${Date.now()}`,
        totalPriceLabel: label,
      };

  const request = {
    apiVersion: 2,
    apiVersionMinor: 0,
    allowedPaymentMethods: [
      {
        ...baseCardPaymentMethod(),
        tokenizationSpecification: tokenizationSpecification(),
      },
    ],
    transactionInfo,
    merchantInfo: {
      merchantName: MERCHANT_NAME,
      ...(GOOGLE_PAY_ENV === "PRODUCTION" && GOOGLE_PAY_MERCHANT_ID
        ? { merchantId: GOOGLE_PAY_MERCHANT_ID }
        : {}),
    },
  };

  try {
    const paymentData = await withPaymentTimeout(
      client.loadPaymentData(request),
      PAYMENT_TIMEOUT_MS,
    );
    if (!paymentData) return { ok: false, reason: "cancelled" };

    const rawMethodData = paymentData["paymentMethodData"];
    const methodData =
      (Array.isArray(rawMethodData)
        ? (rawMethodData[0] as AnyRecord | undefined)
        : (rawMethodData as AnyRecord | undefined)) ?? {};
    const tokenization = methodData["tokenizationData"] as AnyRecord | undefined;
    const rawToken = String(tokenization?.["token"] ?? "");
    if (!rawToken) return { ok: false, reason: "failed", message: PAYMENT_FAILED_MESSAGE };

    const info = (methodData["info"] as AnyRecord | undefined) ?? {};
    const details = readToken(rawToken);
    const network = (details.network || String(info["cardNetwork"] ?? "")).toUpperCase();

    const brand =
      network === "VISA"
        ? "visa"
        : network === "MASTERCARD"
          ? "mastercard"
          : network === "AMEX"
            ? "amex"
            : network === "DISCOVER"
              ? "discover"
              : "card";

    return {
      ok: true,
      token: details.token,
      paymentMethod: {
        provider: "googlepay",
        brand,
        last4: details.last4,
        expMonth: details.expMonth,
        expYear: details.expYear,
        holder: "Google Pay",
        addedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    if (err instanceof PaymentTimeoutError) {
      return { ok: false, reason: "timeout", message: PAYMENT_FAILED_MESSAGE };
    }
    const message = err instanceof Error ? err.message : String(err);
    if (/CANCELED|CANCELLED/i.test(message)) return { ok: false, reason: "cancelled" };
    return { ok: false, reason: "failed", message: PAYMENT_FAILED_MESSAGE };
  }
}
