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
 * Required (server only, never exposed to the browser):
 *   STRIPE_SECRET_KEY        - sk_live_... or sk_test_...
 *   VITE_STRIPE_PUBLISHABLE_KEY - pk_... (public, but checked here so a
 *                                 half-configured deployment fails closed)
 */

import type Stripe from "stripe";

export type CardSummary = { last4: string; brand: string; expMonth: number; expYear: number };

const EMPTY_CARD: CardSummary = { last4: "0000", brand: "CARD", expMonth: 0, expYear: 0 };

export const CARD_DECLINED_MESSAGE = "That card was declined. Try another card.";
export const STRIPE_UNCONFIGURED_MESSAGE = "Card payments aren't set up yet";
export const PAYMENT_FAILED_MESSAGE = "Payment did not go through";

function env(name: string): string | null {
  const raw = process.env[name];
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Secret key, or null when Stripe is not configured. */
export function stripeSecretKey(): string | null {
  const key = env("STRIPE_SECRET_KEY");
  return key && /^sk_(test|live)_/.test(key) ? key : null;
}

/** True when the server can actually charge a card. */
export function stripeServerConfigured(): boolean {
  return Boolean(stripeSecretKey());
}

export type StripeStatus = {
  configured: boolean;
  live: boolean;
  missing: string[];
};

export function stripeStatus(): StripeStatus {
  const missing: string[] = [];
  if (!stripeSecretKey()) missing.push("STRIPE_SECRET_KEY");
  const publishable = env("VITE_STRIPE_PUBLISHABLE_KEY");
  if (!publishable) missing.push("VITE_STRIPE_PUBLISHABLE_KEY");
  return {
    configured: missing.length === 0,
    live: Boolean(stripeSecretKey()?.startsWith("sk_live_")),
    missing,
  };
}

let cached: Stripe | null = null;

async function stripeClient(): Promise<Stripe | null> {
  const key = stripeSecretKey();
  if (!key) return null;
  if (cached) return cached;
  const { default: StripeCtor } = await import("stripe");
  cached = new StripeCtor(key, {
    apiVersion: "2025-10-29.clover" as Stripe.LatestApiVersion,
    appInfo: { name: "Coolerup", version: "1.0.0" },
    maxNetworkRetries: 2,
    timeout: 20_000,
  });
  return cached;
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

  const stripe = await stripeClient();
  if (!stripe) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }

  try {
    const intent = await stripe.paymentIntents.create(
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
      input.idempotencyKey ? { idempotencyKey: input.idempotencyKey.slice(0, 255) } : undefined,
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
  } catch {
    return { ok: false, configured: true, message: "We couldn't reach Stripe. Try again." };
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
  const stripe = await stripeClient();
  if (!stripe) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  try {
    const intent = await stripe.setupIntents.create({
      usage: "off_session",
      automatic_payment_methods: { enabled: true },
      metadata: { userId: input.userId, purpose: input.purpose, ...(input.metadata ?? {}) },
    });
    if (!intent.client_secret) {
      return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
    }
    return { ok: true, clientSecret: intent.client_secret, setupIntentId: intent.id };
  } catch {
    return { ok: false, configured: true, message: "We couldn't reach Stripe. Try again." };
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

function cardFromIntent(intent: Stripe.PaymentIntent): CardSummary {
  const charge = intent.latest_charge;
  const card =
    charge && typeof charge !== "string"
      ? (charge as Stripe.Charge).payment_method_details?.card
      : null;
  if (!card) return EMPTY_CARD;
  return {
    last4: card.last4 ?? "0000",
    brand: (card.brand ?? "card").toUpperCase(),
    expMonth: card.exp_month ?? 0,
    expYear: card.exp_year ?? 0,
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
  const stripe = await stripeClient();
  if (!stripe) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  if (!input.paymentIntentId) {
    return { ok: false, configured: true, message: "Missing payment" };
  }
  if (consumedIntents.has(input.paymentIntentId)) {
    return { ok: false, configured: true, message: "That payment was already used" };
  }

  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.retrieve(input.paymentIntentId);
  } catch {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }

  if (intent.metadata?.["userId"] !== input.userId) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  if (intent.metadata?.["purpose"] !== input.purpose) {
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
  const stripe = await stripeClient();
  if (!stripe) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  if (!input.paymentIntentId) {
    return { ok: false, configured: true, message: "Missing payment" };
  }
  if (consumedIntents.has(input.paymentIntentId)) {
    return { ok: false, configured: true, message: "That payment was already used" };
  }

  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.retrieve(input.paymentIntentId, {
      expand: ["latest_charge"],
    });
  } catch {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }

  if (intent.metadata?.["userId"] !== input.userId) {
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
    metadata: { ...(intent.metadata ?? {}) } as Record<string, string>,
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
  const stripe = await stripeClient();
  if (!stripe) {
    return { ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE };
  }
  if (consumedIntents.has(input.setupIntentId)) {
    return { ok: false, configured: true, message: "That card was already saved" };
  }

  let intent: Stripe.SetupIntent;
  try {
    intent = await stripe.setupIntents.retrieve(input.setupIntentId, {
      expand: ["payment_method"],
    });
  } catch {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }

  if (intent.metadata?.["userId"] !== input.userId) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  if (intent.metadata?.["purpose"] !== input.purpose) {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  if (intent.status !== "succeeded") {
    return { ok: false, configured: true, message: CARD_DECLINED_MESSAGE };
  }

  const pm = intent.payment_method;
  if (!pm || typeof pm === "string") {
    return { ok: false, configured: true, message: PAYMENT_FAILED_MESSAGE };
  }
  const card = pm.card;
  consumedIntents.add(intent.id);

  return {
    ok: true,
    setupIntentId: intent.id,
    paymentMethodId: pm.id,
    card: {
      last4: card?.last4 ?? "0000",
      brand: (card?.brand ?? "card").toUpperCase(),
      expMonth: card?.exp_month ?? 0,
      expYear: card?.exp_year ?? 0,
    },
  };
}

export { EMPTY_CARD };
