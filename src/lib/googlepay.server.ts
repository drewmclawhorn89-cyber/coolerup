/**
 * Server-side Google Pay capture.
 *
 * Google Pay only *tokenizes* a wallet card; the money is captured by the
 * payment gateway named in the tokenization request. This module is that
 * gateway adapter. It is the only place a Google Pay token is turned into a
 * real charge, and it fails closed when the gateway is not configured, so an
 * unverified client token can never unlock paid content.
 *
 * Supported processors (pick one with `GOOGLE_PAY_PROCESSOR`):
 *
 *   square  SQUARE_ACCESS_TOKEN, SQUARE_LOCATION_ID
 *           optional: SQUARE_ENVIRONMENT=sandbox|production, SQUARE_API_VERSION
 *           Google Pay gateway name: "square"
 *
 *   adyen   ADYEN_API_KEY, ADYEN_MERCHANT_ACCOUNT
 *           optional: ADYEN_ENVIRONMENT=test|live, ADYEN_API_VERSION
 *           Google Pay gateway name: "adyen"
 *
 * The public half of this configuration (`VITE_GOOGLE_PAY_GATEWAY`,
 * `VITE_GOOGLE_PAY_GATEWAY_MERCHANT_ID`, `VITE_GOOGLE_PAY_MERCHANT_ID`) must
 * match the processor chosen here, otherwise Google tokenizes for a merchant
 * the server cannot charge.
 */

export type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };

export type GooglePayProcessor = "square" | "adyen";

const EMPTY_CARD: CardSummary = { last4: "0000", brand: "CARD", expMonth: 0, expYear: 0 };

function env(name: string): string | null {
  const raw = process.env[name];
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Processor selected for this deployment. */
export function googlePayProcessor(): GooglePayProcessor {
  const raw = (env("GOOGLE_PAY_PROCESSOR") ?? env("VITE_GOOGLE_PAY_GATEWAY") ?? "square")
    .trim()
    .toLowerCase();
  return raw === "adyen" ? "adyen" : "square";
}

/** Credentials the selected processor still needs. Empty array means ready. */
export function missingGooglePayProcessorConfig(): string[] {
  const missing: string[] = [];
  if (googlePayProcessor() === "adyen") {
    if (!env("ADYEN_API_KEY")) missing.push("ADYEN_API_KEY");
    if (!env("ADYEN_MERCHANT_ACCOUNT")) missing.push("ADYEN_MERCHANT_ACCOUNT");
    return missing;
  }
  if (!env("SQUARE_ACCESS_TOKEN")) missing.push("SQUARE_ACCESS_TOKEN");
  if (!env("SQUARE_LOCATION_ID")) missing.push("SQUARE_LOCATION_ID");
  return missing;
}

/** True when the server can actually capture a Google Pay token. */
export function googlePayProcessorConfigured(): boolean {
  return missingGooglePayProcessorConfig().length === 0;
}

export type GooglePayProcessorStatus = {
  processor: GooglePayProcessor;
  configured: boolean;
  missing: string[];
  environment: "production" | "sandbox";
};

export function googlePayProcessorStatus(): GooglePayProcessorStatus {
  const processor = googlePayProcessor();
  const missing = missingGooglePayProcessorConfig();
  const environment =
    processor === "adyen"
      ? env("ADYEN_ENVIRONMENT") === "live"
        ? "production"
        : "sandbox"
      : env("SQUARE_ENVIRONMENT") === "production"
        ? "production"
        : "sandbox";
  return { processor, configured: missing.length === 0, missing, environment };
}

export type GooglePayChargeResult =
  | {
      ok: true;
      configured: true;
      processorId: string;
      status: "succeeded" | "processing";
      card: CardSummary;
    }
  | { ok: false; configured: boolean; message: string };

export const CARD_DECLINED_MESSAGE = "That card was declined. Try another card in Google Pay.";
export const PROCESSOR_UNCONFIGURED_MESSAGE = "Card payments aren't set up yet";

function fail(message: string): GooglePayChargeResult {
  return { ok: false, configured: true, message };
}

function normalizeBrand(raw: unknown): string {
  const value = String(raw ?? "").toUpperCase();
  if (value.includes("VISA")) return "VISA";
  if (value.includes("MASTER")) return "MASTERCARD";
  if (value.includes("AMEX") || value.includes("AMERICAN")) return "AMEX";
  if (value.includes("DISCOVER")) return "DISCOVER";
  if (value.includes("JCB")) return "JCB";
  return value || "CARD";
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Tokens already captured in this process. The processor idempotency key below
 * is the durable guard; this set just avoids a pointless round trip.
 */
const capturedTokens = new Set<string>();

type ChargeInput = {
  /** Google Pay token from `paymentMethodData.tokenizationData.token`. */
  token: string;
  /** Amount resolved server-side from the catalogue - never from the client. */
  amountCents: number;
  description: string;
  /** Stable reference for reconciliation, e.g. `plan:pro:user-id`. */
  reference: string;
  /** Optional extra idempotency seed (defaults to the token itself). */
  idempotencySeed?: string;
  currency?: string;
  /** Card details parsed on the client, used when a processor omits them. */
  cardHint?: CardSummary;
};

type SquarePayment = {
  id?: string;
  status?: string;
  card_details?: {
    card?: {
      card_brand?: string;
      last_4?: string;
      exp_month?: number;
      exp_year?: number;
    };
  };
};

type SquarePaymentResponse = {
  payment?: SquarePayment;
  errors?: { code?: string; detail?: string; category?: string }[];
};

async function chargeWithSquare(input: ChargeInput): Promise<GooglePayChargeResult> {
  const accessToken = env("SQUARE_ACCESS_TOKEN");
  const locationId = env("SQUARE_LOCATION_ID");
  if (!accessToken || !locationId) {
    return { ok: false, configured: false, message: PROCESSOR_UNCONFIGURED_MESSAGE };
  }

  const base =
    env("SQUARE_ENVIRONMENT") === "sandbox"
      ? "https://connect.squareupsandbox.com"
      : "https://connect.squareup.com";
  const idempotencyKey = (await sha256Hex(`square:${input.idempotencySeed ?? input.token}`)).slice(
    0,
    45,
  );

  let response: Response;
  try {
    response = await fetch(`${base}/v2/payments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Square-Version": env("SQUARE_API_VERSION") ?? "2024-06-04",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        idempotency_key: idempotencyKey,
        source_id: input.token,
        location_id: locationId,
        amount_money: { amount: input.amountCents, currency: input.currency ?? "USD" },
        reference_id: input.reference.slice(0, 40),
        note: input.description.slice(0, 500),
        autocomplete: true,
      }),
    });
  } catch {
    return fail("We couldn't reach the card processor. Try again.");
  }

  const payload = (await response.json().catch(() => ({}))) as SquarePaymentResponse;
  const payment = payload.payment;
  const card = payment?.card_details?.card;

  if (!response.ok || !payment?.id) {
    const detail = payload.errors?.[0]?.detail ?? payload.errors?.[0]?.code ?? "";
    if (/declin|insufficient|cvv|postal|expired/i.test(detail)) return fail(CARD_DECLINED_MESSAGE);
    return fail("Payment did not go through");
  }

  const status = String(payment.status ?? "").toUpperCase();
  if (status === "COMPLETED" || status === "APPROVED") {
    return {
      ok: true,
      configured: true,
      processorId: payment.id,
      status: "succeeded",
      card: card
        ? {
            last4: String(card.last_4 ?? "0000"),
            brand: normalizeBrand(card.card_brand),
            expMonth: Number(card.exp_month ?? 0) || 0,
            expYear: Number(card.exp_year ?? 0) || 0,
          }
        : (input.cardHint ?? EMPTY_CARD),
    };
  }
  if (status === "PENDING") {
    return {
      ok: true,
      configured: true,
      processorId: payment.id,
      status: "processing",
      card: input.cardHint ?? EMPTY_CARD,
    };
  }
  if (status === "CANCELED" || status === "FAILED") return fail(CARD_DECLINED_MESSAGE);
  return fail("Payment did not go through");
}

type AdyenPayment = {
  pspReference?: string;
  resultCode?: string;
  refusalReason?: string;
  amount?: { value?: number; currency?: string };
};

async function chargeWithAdyen(input: ChargeInput): Promise<GooglePayChargeResult> {
  const apiKey = env("ADYEN_API_KEY");
  const merchantAccount = env("ADYEN_MERCHANT_ACCOUNT");
  if (!apiKey || !merchantAccount) {
    return { ok: false, configured: false, message: PROCESSOR_UNCONFIGURED_MESSAGE };
  }

  const version = env("ADYEN_API_VERSION") ?? "v71";
  const base =
    env("ADYEN_ENVIRONMENT") === "test"
      ? `https://checkout-test.adyen.com/${version}`
      : `https://checkout-live.adyen.com/${version}`;
  const idempotencyKey = (await sha256Hex(`adyen:${input.idempotencySeed ?? input.token}`)).slice(
    0,
    45,
  );

  let response: Response;
  try {
    response = await fetch(`${base}/payments`, {
      method: "POST",
      headers: {
        "x-API-key": apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        amount: { value: input.amountCents, currency: input.currency ?? "USD" },
        reference: input.reference.slice(0, 80),
        paymentMethod: { type: "googlepay", googlePayToken: input.token },
        merchantAccount,
        channel: "Web",
        shopperInteraction: "Ecommerce",
        returnUrl: env("APP_URL") ?? "https://coolerup.app",
      }),
    });
  } catch {
    return fail("We couldn't reach the card processor. Try again.");
  }

  const payload = (await response.json().catch(() => ({}))) as AdyenPayment;
  const code = String(payload.resultCode ?? "");

  if (response.ok && (code === "Authorised" || code === "Received" || code === "Pending")) {
    return {
      ok: true,
      configured: true,
      processorId: payload.pspReference ?? idempotencyKey,
      status: code === "Authorised" ? "succeeded" : "processing",
      card: input.cardHint ?? EMPTY_CARD,
    };
  }
  if (code === "Refused" || code === "Cancelled" || code === "Error") {
    return fail(CARD_DECLINED_MESSAGE);
  }
  return fail("Payment did not go through");
}

/**
 * Captures a Google Pay token. Repeating the same token returns the same
 * processor payment (idempotent) instead of charging twice.
 */
export async function chargeGooglePayToken(input: ChargeInput): Promise<GooglePayChargeResult> {
  if (!input.token)
    return {
      ok: false,
      configured: googlePayProcessorConfigured(),
      message: "Missing payment token",
    };
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    return {
      ok: false,
      configured: googlePayProcessorConfigured(),
      message: "That price isn't available",
    };
  }
  if (!googlePayProcessorConfigured()) {
    return { ok: false, configured: false, message: PROCESSOR_UNCONFIGURED_MESSAGE };
  }

  const tokenHash = await sha256Hex(input.token);
  if (capturedTokens.has(tokenHash)) {
    return { ok: false, configured: true, message: "That payment was already used" };
  }

  const result =
    googlePayProcessor() === "adyen" ? await chargeWithAdyen(input) : await chargeWithSquare(input);

  if (result.ok) capturedTokens.add(tokenHash);
  return result;
}

export type SaveCardResult =
  | { ok: true; configured: true; customerId: string; paymentMethodId: string; card: CardSummary }
  | { ok: false; configured: boolean; message: string };

type SquareCustomer = { customer?: { id?: string }; errors?: { detail?: string }[] };
type SquareCard = {
  card?: {
    id?: string;
    card_brand?: string;
    last_4?: string;
    exp_month?: number;
    exp_year?: number;
  };
  errors?: { detail?: string }[];
};

/**
 * Saves the wallet card on file for a free trial without taking money.
 *
 * Square supports creating a card on file from a Google Pay nonce, which is
 * exactly what a trial needs: a verified card the processor will let us charge
 * when the trial ends. Adyen needs a payment to store a card, so trials there
 * report that the card could not be saved.
 */
export async function saveGooglePayCardOnFile(opts: {
  token: string;
  userId: string;
  holderName?: string;
}): Promise<SaveCardResult> {
  if (!opts.token) {
    return {
      ok: false,
      configured: googlePayProcessorConfigured(),
      message: "Missing payment token",
    };
  }
  if (!googlePayProcessorConfigured()) {
    return { ok: false, configured: false, message: PROCESSOR_UNCONFIGURED_MESSAGE };
  }
  if (googlePayProcessor() !== "square") {
    return {
      ok: false,
      configured: true,
      message: "Saving a card for a free trial needs a processor that supports card on file",
    };
  }

  const accessToken = env("SQUARE_ACCESS_TOKEN")!;
  const base =
    env("SQUARE_ENVIRONMENT") === "sandbox"
      ? "https://connect.squareupsandbox.com"
      : "https://connect.squareup.com";
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Square-Version": env("SQUARE_API_VERSION") ?? "2024-06-04",
    "Content-Type": "application/json",
  };

  const customerKey = (await sha256Hex(`square-customer:${opts.userId}`)).slice(0, 45);
  let customerId: string | undefined;
  try {
    const customerRes = await fetch(`${base}/v2/customers`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        idempotency_key: customerKey,
        reference_id: opts.userId.slice(0, 40),
        given_name: opts.holderName?.slice(0, 300) || undefined,
      }),
    });
    const customerPayload = (await customerRes.json().catch(() => ({}))) as SquareCustomer;
    customerId = customerPayload.customer?.id;
  } catch {
    return {
      ok: false,
      configured: true,
      message: "We couldn't reach the card processor. Try again.",
    };
  }
  if (!customerId) {
    return { ok: false, configured: true, message: "Payment did not go through" };
  }

  const cardKey = (await sha256Hex(`square-card:${opts.token}`)).slice(0, 45);
  let cardId: string | undefined;
  let card: CardSummary | undefined;
  try {
    const cardRes = await fetch(`${base}/v2/customers/${customerId}/cards`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        idempotency_key: cardKey,
        source_id: opts.token,
        card: { cardholder_name: opts.holderName?.slice(0, 300) || "Google Pay" },
      }),
    });
    const cardPayload = (await cardRes.json().catch(() => ({}))) as SquareCard;
    cardId = cardPayload.card?.id;
    if (cardPayload.card) {
      card = {
        last4: String(cardPayload.card.last_4 ?? "0000"),
        brand: normalizeBrand(cardPayload.card.card_brand),
        expMonth: Number(cardPayload.card.exp_month ?? 0) || 0,
        expYear: Number(cardPayload.card.exp_year ?? 0) || 0,
      };
    }
  } catch {
    return {
      ok: false,
      configured: true,
      message: "We couldn't reach the card processor. Try again.",
    };
  }
  if (!cardId) {
    return {
      ok: false,
      configured: true,
      message: "That card couldn't be saved. Try another card.",
    };
  }

  return {
    ok: true,
    configured: true,
    customerId,
    paymentMethodId: cardId,
    card: card ?? EMPTY_CARD,
  };
}
