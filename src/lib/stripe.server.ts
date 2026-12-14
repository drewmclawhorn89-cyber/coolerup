/**
 * Server-side Stripe.
 *
 * The browser never decides how much to charge and never decides whether a
 * payment succeeded. This module:
 *
 *   1. creates a PaymentIntent for a price resolved from the server catalogue,
 *   2. later *retrieves* that PaymentIntent from Stripe and only reports
 *      success when Stripe says the money was captured,
 *   3. refuses to reuse a PaymentIntent that has already granted an
 *      entitlement.
 *
 * Two transports are supported so checkout works on any host:
 *
 *   - direct:  STRIPE_SECRET_KEY (sk_live_... / sk_test_...) via the Stripe SDK
 *   - gateway: LOVABLE_API_KEY + STRIPE_LIVE_API_KEY / STRIPE_SANDBOX_API_KEY
 *              through the Lovable Stripe connector
 *
 * Either one is enough. When neither is present the app fails closed: no intent
 * is created and the card button is never rendered.
 */

import { resolveStripePublishableKey } from "@/lib/stripeConfig";

export type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };

const EMPTY_CARD: CardSummary = { last4: "0000", brand: "CARD", expMonth: 0, expYear: 0 };

export const CARD_DECLINED_MESSAGE = "That card was declined. Try another card.";
export const STRIPE_UNCONFIGURED_MESSAGE =
  "Payments are not configured for this build. Complete Stripe go-live in your Lovable project to accept real payments.";
export const PAYMENT_FAILED_MESSAGE = "Payment did not go through";

export const STRIPE_API_VERSION = "2026-11-18.endive";
const STRIPE_API = "https://api.stripe.com/v1";
const GATEWAY_STRIPE_API = "https://connector-gateway.lovable.dev/stripe/v1";

function env(name: string): string | null {
  const raw = process.env[name];
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

type StripeMode = "live" | "test";

type StripeCreds =
  | { kind: "direct"; key: string; mode: StripeMode }
  | { kind: "gateway"; connectionKey: string; lovableKey: string; mode: StripeMode };

/** Secret key, or null when a direct Stripe key is not configured. */
export function stripeSecretKey(): string | null {
  const key = env("STRIPE_SECRET_KEY");
  return key && /^sk_(test|live)_/.test(key) ? key : null;
}

/**
 * Credentials the server can charge with, preferring a direct secret key and
 * falling back to the Lovable Stripe connector (managed payments).
 */
export function activeStripeCreds(): StripeCreds | null {
  const publishable = resolveStripePublishableKey();
  if (!publishable) return null;
  const mode: StripeMode = publishable.startsWith("pk_live_") ? "live" : "test";
  const lovableKey = env("LOVABLE_API_KEY");
  const connectionKey = env(mode === "live" ? "STRIPE_LIVE_API_KEY" : "STRIPE_SANDBOX_API_KEY");
  // Managed keys must win over a legacy secret; never select live merely
  // because both environments have been provisioned.
  if (lovableKey && connectionKey) return { kind: "gateway", connectionKey, lovableKey, mode };
  const secret = stripeSecretKey();
  if (secret && secret.startsWith(mode === "live" ? "sk_live_" : "sk_test_")) {
    return { kind: "direct", key: secret, mode };
  }
  return null;
}

/** True when the server can actually charge a card. */
export function stripeServerConfigured(): boolean {
  return Boolean(activeStripeCreds());
}

/**
 * True when the browser publishable key and the server credentials are in
 * different Stripe modes (live vs test).
 *
 * Stripe Elements cannot confirm a test-mode intent with a live publishable key
 * (or the reverse); it fails later with a confusing "No such PaymentMethod".
 * Detecting it up front turns a mystery into an instruction.
 */
export function stripeKeyModeMismatch(): boolean {
  const creds = activeStripeCreds();
  const publishable = resolveStripePublishableKey();
  if (!creds || !publishable) return false;
  return publishable.startsWith("pk_live_") !== (creds.mode === "live");
}

export const STRIPE_MODE_MISMATCH_MESSAGE =
  "Stripe is misconfigured: the browser key and the server key are in different modes (live vs test). Set matching Stripe keys.";

export type StripeStatus = {
  configured: boolean;
  live: boolean;
  transport: "direct" | "gateway" | "none";
  keyModeMismatch: boolean;
  missing: string[];
};

export function stripeStatus(): StripeStatus {
  const creds = activeStripeCreds();
  const missing: string[] = [];
  if (!creds) {
    missing.push("Matching Stripe connection for this build");
    if (!resolveStripePublishableKey()) missing.push("VITE_PAYMENTS_CLIENT_TOKEN");
  }
  return {
    configured: Boolean(creds),
    live: creds?.mode === "live",
    transport: creds?.kind ?? "none",
    keyModeMismatch: stripeKeyModeMismatch(),
    missing,
  };
}

/* -------------------------------------------------------------------------- */
/*  Transport                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Every Stripe call goes through raw `fetch`, for both transports.
 *
 * The Stripe Node SDK is deliberately not used at runtime. A dynamic
 * `import("stripe")` inside a bundled serverless function is a failure mode the
 * browser can never observe, and the SDK pins its own API version which drifts
 * from the one this app sends. One code path, one header set, one place where
 * the error is actually readable.
 */

export type StripeFailureKind = "auth" | "network" | "api";

export class StripeTransportError extends Error {
  readonly kind: StripeFailureKind;
  readonly status: number;
  constructor(message: string, kind: StripeFailureKind, status = 0) {
    super(message);
    this.name = "StripeTransportError";
    this.kind = kind;
    this.status = status;
  }
}

/** Flattens nested params into Stripe's `a[b]=c` form encoding. */
function encodeParams(params: Record<string, unknown>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value == null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      for (const item of value) {
        out.push(`${encodeURIComponent(`${name}[]`)}=${encodeURIComponent(String(item))}`);
      }
    } else if (typeof value === "object") {
      out.push(...encodeParams(value as Record<string, unknown>, name));
    } else {
      out.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
    }
  }
  return out;
}

const STRIPE_TIMEOUT_MS = 20_000;

/** One Stripe API call, over whichever transport is configured. */
async function stripeRequest(
  method: "GET" | "POST",
  path: string,
  params: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<Record<string, unknown>> {
  const creds = activeStripeCreds();
  if (!creds) throw new StripeTransportError(STRIPE_UNCONFIGURED_MESSAGE, "auth");

  const body = encodeParams(params).join("&");
  const base = creds.kind === "direct" ? STRIPE_API : GATEWAY_STRIPE_API;
  const url = method === "GET" ? `${base}/${path}${body ? `?${body}` : ""}` : `${base}/${path}`;

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
    "Stripe-Version": STRIPE_API_VERSION,
  };
  if (creds.kind === "direct") {
    headers["Authorization"] = `Bearer ${creds.key}`;
  } else {
    headers["Authorization"] = `Bearer ${creds.connectionKey}`;
    headers["X-Connection-Api-Key"] = creds.connectionKey;
    headers["Lovable-API-Key"] = creds.lovableKey;
  }
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey.slice(0, 255);

  // Guard the timeout helper: if it is missing on this runtime, calling it would
  // throw and be misreported as a network failure.
  const signal =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(STRIPE_TIMEOUT_MS)
      : undefined;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      ...(method === "POST" ? { body } : {}),
      ...(signal ? { signal } : {}),
    });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    console.error(`[stripe] ${creds.kind} ${method} ${path} could not connect: ${detail}`);
    throw new StripeTransportError(`could not connect (${detail})`, "network");
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }

  if (!res.ok) {
    const error = json["error"] as Record<string, unknown> | undefined;
    const reason = String(error?.["message"] ?? (text.slice(0, 200) || `HTTP ${res.status}`));
    console.error(`[stripe] ${creds.kind} ${method} ${path} -> ${res.status}: ${reason}`);
    const kind: StripeFailureKind = res.status === 401 || res.status === 403 ? "auth" : "api";
    throw new StripeTransportError(reason, kind, res.status);
  }

  return json;
}

/** Turns a transport failure into copy the buyer (or the owner) can act on. */
function describeStripeFailure(err: unknown): string {
  if (err instanceof StripeTransportError) {
    if (err.kind === "auth") {
      return "Stripe rejected the server credentials. Check the Stripe keys in the hosting environment.";
    }
    if (err.kind === "api") return `Stripe error: ${err.message}`;
  }
  return "We couldn't reach Stripe. Try again.";
}

type IntentLike = {
  id: string;
  amount: number;
  status: string;
  client_secret: string | null;
  metadata: Record<string, string>;
  latest_charge?: unknown;
  payment_method?: unknown;
};

function normalizeIntent(raw: Record<string, unknown>): IntentLike {
  const metadata = (raw["metadata"] as Record<string, string> | null) ?? {};
  return {
    id: String(raw["id"] ?? ""),
    amount: Number(raw["amount"] ?? 0),
    status: String(raw["status"] ?? ""),
    client_secret: typeof raw["client_secret"] === "string" ? raw["client_secret"] : null,
    metadata,
    latest_charge: raw["latest_charge"],
    payment_method: raw["payment_method"],
  };
}

async function createPaymentIntentOnStripe(
  params: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<IntentLike> {
  return normalizeIntent(await stripeRequest("POST", "payment_intents", params, idempotencyKey));
}

async function retrievePaymentIntentOnStripe(id: string, expand: string[]): Promise<IntentLike> {
  return normalizeIntent(await stripeRequest("GET", `payment_intents/${id}`, { expand }));
}

type SetupLike = {
  id: string;
  status: string;
  client_secret: string | null;
  metadata: Record<string, string>;
  payment_method?: unknown;
};

function normalizeSetup(raw: Record<string, unknown>): SetupLike {
  return {
    id: String(raw["id"] ?? ""),
    status: String(raw["status"] ?? ""),
    client_secret: typeof raw["client_secret"] === "string" ? raw["client_secret"] : null,
    metadata: (raw["metadata"] as Record<string, string> | null) ?? {},
    payment_method: raw["payment_method"],
  };
}

async function createSetupIntentOnStripe(params: Record<string, unknown>): Promise<SetupLike> {
  return normalizeSetup(await stripeRequest("POST", "setup_intents", params));
}

async function retrieveSetupIntentOnStripe(id: string, expand: string[]): Promise<SetupLike> {
  return normalizeSetup(await stripeRequest("GET", `setup_intents/${id}`, { expand }));
}

/* -------------------------------------------------------------------------- */
/*  Creating intents                                                          */
/* -------------------------------------------------------------------------- */

export type CreateIntentInput = {
  amountCents: number;
  description: string;
  /** Server-resolved purpose, stored on the intent so verification can check it. */
  purpose: string;
  userId: string;
  /** Extra metadata (planId, packId, videoId, ...). */
  metadata?: Record<string, string>;
  /** Stable key so a double tap cannot create two charges. */
  idempotencyKey?: string;
  receiptEmail?: string;
};

export type CreateIntentResult =
  | { ok: true; clientSecret: string; paymentIntentId: string; amountCents: number }
  | { ok: false; configured: boolean; message: string };

export async function createStripePaymentIntent(
  input: CreateIntentInput,
): Promise<CreateIntentResult> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    return {
      ok: false,
      configured: stripeServerConfigured(),
      message: "That price isn't available",
    };
  }

  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }

  if (stripeKeyModeMismatch()) {
    return { ok: false, configured: true, message: STRIPE_MODE_MISMATCH_MESSAGE };
  }

  try {
    const intent = await createPaymentIntentOnStripe(
      {
        amount: input.amountCents,
        currency: "usd",
        description: input.description.slice(0, 500),
        automatic_payment_methods: { enabled: true },
        ...(input.receiptEmail ? { receipt_email: input.receiptEmail } : {}),
        metadata: {
          userId: input.userId,
          purpose: input.purpose,
          ...(input.metadata ?? {}),
        },
      },
      input.idempotencyKey,
    );

    if (!intent.client_secret) {
      return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
    }

    return {
      ok: true,
      clientSecret: intent.client_secret,
      paymentIntentId: intent.id,
      amountCents: input.amountCents,
    };
  } catch (err) {
    return { ok: false, configured: true, message: describeStripeFailure(err) };
  }
}

export type CreateSetupResult =
  | { ok: true; clientSecret: string; setupIntentId: string }
  | { ok: false; configured: boolean; message: string };

/**
 * A SetupIntent saves a card without moving money. Used for the free trial,
 * which must still prove the buyer has a real card.
 */
export async function createStripeSetupIntent(input: {
  userId: string;
  purpose: string;
  metadata?: Record<string, string>;
}): Promise<CreateSetupResult> {
  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  try {
    const intent = await createSetupIntentOnStripe({
      usage: "off_session",
      automatic_payment_methods: { enabled: true },
      metadata: { userId: input.userId, purpose: input.purpose, ...(input.metadata ?? {}) },
    });
    if (!intent.client_secret) {
      return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
    }
    return { ok: true, clientSecret: intent.client_secret, setupIntentId: intent.id };
  } catch (err) {
    return { ok: false, configured: true, message: describeStripeFailure(err) };
  }
}

/* -------------------------------------------------------------------------- */
/*  Verifying intents                                                         */
/* -------------------------------------------------------------------------- */

const consumedIntents = new Set<string>();

/** Test seam: forget which intents were consumed. */
export function resetConsumedStripeIntents(): void {
  consumedIntents.clear();
}

export type VerifiedPayment = {
  ok: true;
  status: "succeeded";
  processorId: string;
  amountCents: number;
  card: CardSummary;
};

export type VerifyFailure = {
  ok: false;
  configured: boolean;
  message: string;
  /** True when the payment is still settling and may be retried later. */
  pending?: boolean;
};

export function cardFromIntent(intent: { latest_charge?: unknown }): CardSummary {
  const charge = intent.latest_charge;
  const card =
    charge && typeof charge === "object"
      ? ((charge as { payment_method_details?: { card?: Record<string, unknown> } })
          .payment_method_details?.card ?? null)
      : null;
  if (!card) return EMPTY_CARD;
  return {
    last4: String(card["last4"] ?? "0000"),
    brand: String(card["brand"] ?? "card").toUpperCase(),
    expMonth: Number(card["exp_month"] ?? 0) || 0,
    expYear: Number(card["exp_year"] ?? 0) || 0,
  };
}

/**
 * Confirms with Stripe (not with the browser) that a PaymentIntent really
 * captured the expected amount for the expected purpose.
 */
export async function verifyStripePayment(input: {
  paymentIntentId: string;
  amountCents: number;
  purpose: string;
  userId: string;
}): Promise<VerifiedPayment | VerifyFailure> {
  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  if (!input.paymentIntentId) {
    return { ok: false, configured: true, message: "Missing payment" };
  }
  if (consumedIntents.has(input.paymentIntentId)) {
    return { ok: false, configured: true, message: "That payment was already used" };
  }

  let intent: IntentLike;
  try {
    intent = await retrievePaymentIntentOnStripe(input.paymentIntentId, ["latest_charge"]);
  } catch {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }

  if (intent.metadata["userId"] !== input.userId) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  if (intent.metadata["purpose"] !== input.purpose) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  if (intent.amount !== input.amountCents) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }

  if (intent.status === "processing") {
    return {
      ok: false,
      configured: true,
      pending: true,
      message: "Your payment is still processing. Check back in a moment.",
    };
  }
  if (intent.status !== "succeeded") {
    return { ok: false, configured: true, message: CARD_DECLINED_MESSAGE };
  }

  consumedIntents.add(intent.id);
  return {
    ok: true,
    status: "succeeded",
    processorId: intent.id,
    amountCents: intent.amount,
    card: cardFromIntent(intent),
  };
}

export type VerifiedIntent = {
  ok: true;
  intentId: string;
  amountCents: number;
  metadata: Record<string, string>;
  card: CardSummary;
};

/**
 * Retrieves a PaymentIntent and proves it belongs to this user and really
 * captured money. The caller then re-resolves the price from the server
 * catalogue and compares it with `amountCents`, so a tampered metadata value
 * can never unlock something cheaper than it paid for.
 */
export async function verifyStripeIntentForUser(input: {
  paymentIntentId: string;
  userId: string;
}): Promise<VerifiedIntent | VerifyFailure> {
  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  if (!input.paymentIntentId) {
    return { ok: false, configured: true, message: "Missing payment" };
  }
  if (consumedIntents.has(input.paymentIntentId)) {
    return { ok: false, configured: true, message: "That payment was already used" };
  }

  let intent: IntentLike;
  try {
    intent = await retrievePaymentIntentOnStripe(input.paymentIntentId, ["latest_charge"]);
  } catch {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }

  if (intent.metadata["userId"] !== input.userId) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  if (intent.status === "processing") {
    return {
      ok: false,
      configured: true,
      pending: true,
      message: "Your payment is still processing. Check back in a moment.",
    };
  }
  if (intent.status !== "succeeded") {
    return { ok: false, configured: true, message: CARD_DECLINED_MESSAGE };
  }

  consumedIntents.add(intent.id);
  return {
    ok: true,
    intentId: intent.id,
    amountCents: intent.amount,
    metadata: { ...intent.metadata },
    card: cardFromIntent(intent),
  };
}

export type VerifiedSetup = {
  ok: true;
  setupIntentId: string;
  paymentMethodId: string;
  card: CardSummary;
};

/** Confirms a SetupIntent saved a real card, and returns that card. */
export async function verifyStripeSetup(input: {
  setupIntentId: string;
  purpose: string;
  userId: string;
}): Promise<VerifiedSetup | VerifyFailure> {
  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  if (consumedIntents.has(input.setupIntentId)) {
    return { ok: false, configured: true, message: "That card was already saved" };
  }

  let intent: SetupLike;
  try {
    intent = await retrieveSetupIntentOnStripe(input.setupIntentId, ["payment_method"]);
  } catch {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }

  if (intent.metadata["userId"] !== input.userId) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  if (intent.metadata["purpose"] !== input.purpose) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  if (intent.status !== "succeeded") {
    return { ok: false, configured: true, message: CARD_DECLINED_MESSAGE };
  }

  const pm = intent.payment_method;
  if (!pm || typeof pm === "string") {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  const pmRecord = pm as { id?: string; card?: Record<string, unknown> };
  const card = pmRecord.card ?? {};
  consumedIntents.add(intent.id);

  return {
    ok: true,
    setupIntentId: intent.id,
    paymentMethodId: String(pmRecord.id ?? ""),
    card: {
      last4: String(card["last4"] ?? "0000"),
      brand: String(card["brand"] ?? "card").toUpperCase(),
      expMonth: Number(card["exp_month"] ?? 0) || 0,
      expYear: Number(card["exp_year"] ?? 0) || 0,
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Stripe Connect Express (creator payouts)                                  */
/* -------------------------------------------------------------------------- */

export type ConnectAccountStatus = {
  id: string;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  chargesEnabled: boolean;
};

export type ConnectAccountResult =
  { ok: true; account: ConnectAccountStatus } | { ok: false; configured: boolean; message: string };

export async function createStripeConnectAccount(input: {
  userId: string;
  handle?: string | null;
  email?: string | null;
}): Promise<ConnectAccountResult> {
  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  try {
    const raw = await stripeRequest(
      "POST",
      "accounts",
      {
        type: "express",
        country: "US",
        ...(input.email ? { email: input.email } : {}),
        capabilities: {
          transfers: { requested: true },
        },
        business_type: "individual",
        metadata: {
          userId: input.userId,
          ...(input.handle ? { handle: input.handle } : {}),
        },
      },
      `connect_acct_${input.userId}`,
    );
    return {
      ok: true,
      account: {
        id: String(raw["id"] ?? ""),
        payoutsEnabled: Boolean(raw["payouts_enabled"]),
        detailsSubmitted: Boolean(raw["details_submitted"]),
        chargesEnabled: Boolean(raw["charges_enabled"]),
      },
    };
  } catch (err) {
    return { ok: false, configured: true, message: describeStripeFailure(err) };
  }
}

export async function retrieveStripeConnectAccount(
  accountId: string,
): Promise<ConnectAccountResult> {
  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  try {
    const raw = await stripeRequest("GET", `accounts/${encodeURIComponent(accountId)}`, {});
    return {
      ok: true,
      account: {
        id: String(raw["id"] ?? accountId),
        payoutsEnabled: Boolean(raw["payouts_enabled"]),
        detailsSubmitted: Boolean(raw["details_submitted"]),
        chargesEnabled: Boolean(raw["charges_enabled"]),
      },
    };
  } catch (err) {
    return { ok: false, configured: true, message: describeStripeFailure(err) };
  }
}

export async function createStripeConnectAccountLink(input: {
  accountId: string;
  refreshUrl: string;
  returnUrl: string;
}): Promise<{ ok: true; url: string } | { ok: false; configured: boolean; message: string }> {
  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  try {
    const raw = await stripeRequest("POST", "account_links", {
      account: input.accountId,
      refresh_url: input.refreshUrl,
      return_url: input.returnUrl,
      type: "account_onboarding",
    });
    const url = typeof raw["url"] === "string" ? raw["url"] : "";
    if (!url)
      return { ok: false, configured: true, message: "Could not create Stripe onboarding link" };
    return { ok: true, url };
  } catch (err) {
    return { ok: false, configured: true, message: describeStripeFailure(err) };
  }
}

export async function createStripeConnectTransfer(input: {
  accountId: string;
  amountCents: number;
  payoutId: string;
  userId: string;
}): Promise<
  { ok: true; transferId: string } | { ok: false; configured: boolean; message: string }
> {
  if (!stripeServerConfigured()) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  if (!Number.isInteger(input.amountCents) || input.amountCents < 1000) {
    return { ok: false, configured: true, message: "Minimum payout is $10.00" };
  }
  try {
    const raw = await stripeRequest(
      "POST",
      "transfers",
      {
        amount: input.amountCents,
        currency: "usd",
        destination: input.accountId,
        transfer_group: `payout_${input.payoutId}`,
        description: `Coolerup creator cashout (${input.payoutId})`,
        metadata: {
          payoutId: input.payoutId,
          userId: input.userId,
        },
      },
      `payout_transfer_${input.payoutId}`,
    );
    const transferId = typeof raw["id"] === "string" ? raw["id"] : "";
    if (!transferId)
      return { ok: false, configured: true, message: "Stripe transfer did not return an ID" };
    return { ok: true, transferId };
  } catch (err) {
    return { ok: false, configured: true, message: describeStripeFailure(err) };
  }
}

export { EMPTY_CARD };
