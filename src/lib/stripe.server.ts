import { getRequest } from "@tanstack/react-start/server";

const STRIPE_API = "https://api.stripe.com/v1";

export type StripeCardSummary = {
  last4: string;
  brand: string;
  expMonth: number;
  expYear: number;
};

export const EMPTY_CARD_SUMMARY: StripeCardSummary = {
  last4: "0000",
  brand: "CARD",
  expMonth: 0,
  expYear: 0,
};

/** Server-only Stripe secret key (`sk_...`). Never expose this to the client. */
export function stripeSecretKey(): string | null {
  const key = process.env["STRIPE_SECRET_KEY"]?.trim();
  return key && key.startsWith("sk_") ? key : null;
}

/** Public Stripe publishable key (`pk_...`), safe to share with the browser. */
export function stripePublishableKey(): string | null {
  const candidates = [
    process.env["VITE_STRIPE_PUBLISHABLE_KEY"],
    process.env["VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY"],
    process.env["STRIPE_PUBLISHABLE_KEY"],
    import.meta.env?.["VITE_STRIPE_PUBLISHABLE_KEY"] as string | undefined,
    import.meta.env?.["VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY"] as string | undefined,
  ];
  for (const raw of candidates) {
    const key = raw?.trim();
    if (key && key.startsWith("pk_")) return key;
  }
  return null;
}

export function isStripeServerConfigured(): boolean {
  return Boolean(stripeSecretKey());
}

export function isStripeCardFormConfigured(): boolean {
  return Boolean(stripeSecretKey() && stripePublishableKey());
}

export async function stripeRequest(
  path: string,
  params: Record<string, string>,
  method: "POST" | "GET" = "POST",
): Promise<Record<string, unknown>> {
  const key = stripeSecretKey();
  if (!key) throw new Error("Stripe is not configured");

  const body = new URLSearchParams(params).toString();
  const url =
    method === "GET"
      ? body
        ? `${STRIPE_API}/${path}?${body}`
        : `${STRIPE_API}/${path}`
      : `${STRIPE_API}/${path}`;

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2024-06-20",
    },
    ...(method === "POST" ? { body } : {}),
  });

  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const error = json["error"] as Record<string, unknown> | undefined;
    throw new Error(String(error?.["message"] ?? `Stripe error ${res.status}`));
  }
  return json;
}

export function extractCardSummary(
  pm: Record<string, unknown> | null | undefined,
): StripeCardSummary {
  const card = (pm?.["card"] as Record<string, unknown> | undefined) ?? {};
  return {
    last4: String(card["last4"] ?? "0000"),
    brand: String(card["brand"] ?? "card").toUpperCase(),
    expMonth: Number(card["exp_month"] ?? 0) || 0,
    expYear: Number(card["exp_year"] ?? 0) || 0,
  };
}

/** Exchanges a Google Pay gateway token for a Stripe PaymentMethod. */
export async function paymentMethodFromToken(token: string): Promise<Record<string, unknown>> {
  if (!/^(tok|pm)_[A-Za-z0-9_]+$/.test(token)) {
    throw new Error("That Google Pay token is not a Stripe token");
  }
  if (token.startsWith("pm_")) {
    return stripeRequest(`payment_methods/${token}`, {}, "GET");
  }
  return stripeRequest("payment_methods", { type: "card", "card[token]": token });
}

/** Best-effort card brand/last4 lookup from an expanded PaymentIntent. */
export function cardSummaryFromPaymentIntent(intent: Record<string, unknown>): StripeCardSummary {
  const pm = intent["payment_method"];
  if (pm && typeof pm === "object") {
    return extractCardSummary(pm as Record<string, unknown>);
  }
  const latestCharge = intent["latest_charge"];
  if (latestCharge && typeof latestCharge === "object") {
    const details = (latestCharge as Record<string, unknown>)["payment_method_details"] as
      Record<string, unknown> | undefined;
    const card = details?.["card"] as Record<string, unknown> | undefined;
    if (card) {
      return {
        last4: String(card["last4"] ?? "0000"),
        brand: String(card["brand"] ?? "card").toUpperCase(),
        expMonth: Number(card["exp_month"] ?? 0) || 0,
        expYear: Number(card["exp_year"] ?? 0) || 0,
      };
    }
  }
  return EMPTY_CARD_SUMMARY;
}

/** Issue a full refund if an order lost a race (e.g. Marketplace item sold mid-checkout). */
export async function refundPaymentIntent(paymentIntentId: string): Promise<boolean> {
  if (!paymentIntentId || !paymentIntentId.startsWith("pi_") || !stripeSecretKey()) return false;
  try {
    await stripeRequest("refunds", { payment_intent: paymentIntentId });
    return true;
  } catch {
    return false;
  }
}

export type VerifiedIntentResult =
  | { ok: true; intentId: string; amountReceivedCents: number; card: StripeCardSummary }
  | { ok: false; message: string };

/**
 * Verifies a retrieved or confirmed Stripe PaymentIntent actually collected the
 * full expected USD amount via a paid, captured charge (rejects unverified,
 * unpaid, insufficient-funds, `processing`, or partial/zero authorizations).
 */
export function verifySucceededCardIntent(
  intent: Record<string, unknown>,
  expected: {
    amountCents: number;
    currency?: string;
    metadata?: Record<string, string>;
  },
): VerifiedIntentResult {
  const intentId = String(intent["id"] ?? "");
  if (!intentId.startsWith("pi_")) {
    return { ok: false, message: "Missing payment confirmation from Stripe" };
  }

  const metadata = (intent["metadata"] as Record<string, unknown> | undefined) ?? {};
  if (expected.metadata) {
    for (const [k, want] of Object.entries(expected.metadata)) {
      if (String(metadata[k] ?? "") !== want) {
        return { ok: false, message: "That payment does not match this order or account" };
      }
    }
  }

  const status = String(intent["status"] ?? "");
  if (status !== "succeeded") {
    const lastError = intent["last_payment_error"] as Record<string, unknown> | undefined;
    const declineMsg = lastError?.["message"] ? String(lastError["message"]) : null;
    return {
      ok: false,
      message: declineMsg || "Your card was not charged — payment did not complete.",
    };
  }

  const expectedCurrency = (expected.currency ?? "usd").toLowerCase();
  const actualCurrency = String(intent["currency"] ?? "").toLowerCase();
  if (actualCurrency !== expectedCurrency) {
    return { ok: false, message: "Payment currency mismatch" };
  }

  const expectedCents = Math.round(expected.amountCents);
  const intentAmount = Number(intent["amount"] ?? 0);
  const amountReceived = Number(intent["amount_received"] ?? 0);
  if (
    !Number.isFinite(expectedCents) ||
    expectedCents <= 0 ||
    intentAmount !== expectedCents ||
    amountReceived < expectedCents
  ) {
    return {
      ok: false,
      message: "Card charge did not cover the full order amount.",
    };
  }

  const latestCharge = intent["latest_charge"];
  if (latestCharge && typeof latestCharge === "object") {
    const charge = latestCharge as Record<string, unknown>;
    if (charge["paid"] !== true) {
      return { ok: false, message: "Card charge was not marked paid by the processor." };
    }
    if (charge["captured"] === false) {
      return { ok: false, message: "Card funds were not captured." };
    }
    if (charge["refunded"] === true) {
      return { ok: false, message: "This payment has already been refunded." };
    }
    const capturedAmount = Number(charge["amount_captured"] ?? charge["amount"] ?? 0);
    if (capturedAmount < expectedCents) {
      return { ok: false, message: "Captured card amount was less than the item price." };
    }
  }

  return {
    ok: true,
    intentId,
    amountReceivedCents: amountReceived,
    card: cardSummaryFromPaymentIntent(intent),
  };
}

/**
 * Verifies a Stripe Hosted Checkout Session is fully paid (`payment_status === "paid"`
 * & `status === "complete"`) for the expected amount and metadata.
 */
export function verifyPaidCheckoutSession(
  session: Record<string, unknown>,
  expected: {
    amountCents: number;
    currency?: string;
    metadata?: Record<string, string>;
  },
): VerifiedIntentResult {
  const metadata = (session["metadata"] as Record<string, unknown> | undefined) ?? {};
  if (expected.metadata) {
    for (const [k, want] of Object.entries(expected.metadata)) {
      if (String(metadata[k] ?? "") !== want) {
        return { ok: false, message: "That payment belongs to a different order or account" };
      }
    }
  }

  if (String(session["payment_status"] ?? "") !== "paid") {
    return { ok: false, message: "Your card payment has not cleared yet." };
  }
  const sessionStatus = String(session["status"] ?? "complete");
  if (sessionStatus && sessionStatus !== "complete") {
    return { ok: false, message: "Checkout session did not complete." };
  }

  const expectedCurrency = (expected.currency ?? "usd").toLowerCase();
  const actualCurrency = String(session["currency"] ?? "").toLowerCase();
  if (actualCurrency && actualCurrency !== expectedCurrency) {
    return { ok: false, message: "Payment currency mismatch" };
  }

  const expectedCents = Math.round(expected.amountCents);
  const total = Number(session["amount_total"] ?? 0);
  if (!Number.isFinite(expectedCents) || expectedCents <= 0 || total < expectedCents) {
    return { ok: false, message: "Paid checkout amount did not cover the item price." };
  }

  const piRaw = session["payment_intent"];
  if (piRaw && typeof piRaw === "object") {
    return verifySucceededCardIntent(piRaw as Record<string, unknown>, expected);
  }

  return {
    ok: true,
    intentId: String(piRaw ?? session["id"] ?? ""),
    amountReceivedCents: total,
    card: EMPTY_CARD_SUMMARY,
  };
}

/** Where Stripe Checkout should redirect back after payment. */
export function resolveAppOrigin(): string {
  const configured = process.env["APP_URL"] ?? process.env["VITE_APP_URL"];
  if (configured && /^https?:\/\//.test(configured)) return configured.replace(/\/+$/, "");
  try {
    const request = getRequest();
    const headers = request?.headers;
    const origin = headers?.get("origin");
    if (origin && /^https?:\/\//.test(origin)) return origin.replace(/\/+$/, "");
    const referer = headers?.get("referer");
    if (referer) return new URL(referer).origin;
  } catch {
    // Outside request scope; fall back below.
  }
  return "https://coolerup.lovable.app";
}
