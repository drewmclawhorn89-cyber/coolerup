import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stripeMock = vi.hoisted(() => ({
  createPaymentIntent: vi.fn(),
  createSetupIntent: vi.fn(),
  retrievePaymentIntent: vi.fn(),
  retrieveSetupIntent: vi.fn(),
}));

vi.mock("stripe", () => {
  class FakeStripe {
    paymentIntents = {
      create: stripeMock.createPaymentIntent,
      retrieve: stripeMock.retrievePaymentIntent,
    };
    setupIntents = {
      create: stripeMock.createSetupIntent,
      retrieve: stripeMock.retrieveSetupIntent,
    };
    constructor(
      public key: string,
      public opts: unknown,
    ) {}
  }
  return { default: FakeStripe };
});

import {
  CARD_DECLINED_MESSAGE,
  STRIPE_UNCONFIGURED_MESSAGE,
  createStripePaymentIntent,
  createStripeSetupIntent,
  resetConsumedStripeIntents,
  stripeSecretKey,
  stripeServerConfigured,
  stripeStatus,
  verifyStripeIntentForUser,
  verifyStripePayment,
} from "@/lib/stripe.server";

const SECRET = "sk_test_abc123";

function intent(overrides: Record<string, unknown> = {}) {
  return {
    id: "pi_1",
    amount: 999,
    status: "succeeded",
    client_secret: "pi_1_secret",
    metadata: { userId: "user-1", purpose: "plan", planId: "plus" },
    latest_charge: {
      payment_method_details: {
        card: { last4: "4242", brand: "visa", exp_month: 4, exp_year: 2030 },
      },
    },
    ...overrides,
  };
}

beforeEach(() => {
  resetConsumedStripeIntents();
  vi.stubEnv("STRIPE_SECRET_KEY", SECRET);
  vi.stubEnv("VITE_STRIPE_PUBLISHABLE_KEY", "pk_test_abc123");
  stripeMock.createPaymentIntent.mockReset();
  stripeMock.createSetupIntent.mockReset();
  stripeMock.retrievePaymentIntent.mockReset();
  stripeMock.retrieveSetupIntent.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("stripeConfig", () => {
  async function loadConfig(key: string) {
    vi.resetModules();
    vi.stubEnv("VITE_STRIPE_PUBLISHABLE_KEY", key);
    return import("@/lib/stripeConfig");
  }

  it("prefers a publishable key supplied by the environment", async () => {
    const cfg = await loadConfig("pk_test_abc123");
    expect(cfg.resolveStripePublishableKey()).toBe("pk_test_abc123");
    expect(cfg.stripeConfigured()).toBe(true);
    expect(cfg.stripeLiveMode()).toBe(false);
    expect(cfg.missingStripeConfig()).toEqual([]);
  });

  it("falls back to the built-in live key so checkout always renders", async () => {
    const cfg = await loadConfig("");
    expect(cfg.DEFAULT_STRIPE_PUBLISHABLE_KEY).toMatch(/^pk_live_[A-Za-z0-9]+$/);
    expect(cfg.resolveStripePublishableKey()).toBe(cfg.DEFAULT_STRIPE_PUBLISHABLE_KEY);
    expect(cfg.stripeConfigured()).toBe(true);
    expect(cfg.stripeLiveMode()).toBe(true);
    expect(cfg.missingStripeConfig()).toEqual([]);
  });

  it("ignores malformed publishable keys", async () => {
    const fallback = (await loadConfig("")).DEFAULT_STRIPE_PUBLISHABLE_KEY;
    for (const bogus of ["pk_test_", "not-a-key", "sk_test_abc123", " pk_live_ "]) {
      const cfg = await loadConfig(bogus);
      expect(cfg.resolveStripePublishableKey()).toBe(fallback);
    }
  });

  it("reports live mode only for pk_live_", async () => {
    expect((await loadConfig("pk_test_abc123")).stripeLiveMode()).toBe(false);
    expect((await loadConfig("pk_live_abc123")).stripeLiveMode()).toBe(true);
  });
});

describe("stripe.server configuration", () => {
  it("only accepts sk_test_/sk_live_ secrets", () => {
    expect(stripeSecretKey()).toBe(SECRET);
    expect(stripeServerConfigured()).toBe(true);
    vi.stubEnv("LOVABLE_API_KEY", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "pk_test_abc123");
    expect(stripeSecretKey()).toBeNull();
    expect(stripeServerConfigured()).toBe(false);
  });

  it("reports a complete direct configuration", () => {
    expect(stripeStatus()).toEqual({
      configured: true,
      live: false,
      transport: "direct",
      missing: [],
    });
    vi.stubEnv("LOVABLE_API_KEY", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(stripeStatus().configured).toBe(false);
    expect(stripeStatus().transport).toBe("none");
    expect(stripeStatus().missing[0]).toMatch(/STRIPE_SECRET_KEY/);
  });

  it("accepts the Lovable Stripe connector as a second transport", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("LOVABLE_API_KEY", "lovable_key_123");
    vi.stubEnv("STRIPE_LIVE_API_KEY", "live_connection_123");
    expect(stripeSecretKey()).toBeNull();
    expect(stripeServerConfigured()).toBe(true);
    expect(stripeStatus()).toEqual({
      configured: true,
      live: true,
      transport: "gateway",
      missing: [],
    });
  });
});

describe("createStripePaymentIntent", () => {
  it("refuses to create an intent when Stripe is unconfigured", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const out = await createStripePaymentIntent({
      amountCents: 999,
      description: "Plus",
      purpose: "plan",
      userId: "user-1",
    });
    expect(out).toEqual({ ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE });
    expect(stripeMock.createPaymentIntent).not.toHaveBeenCalled();
  });

  it("rejects a non-positive or fractional amount", async () => {
    for (const amountCents of [0, -1, 9.99]) {
      const out = await createStripePaymentIntent({
        amountCents,
        description: "Plus",
        purpose: "plan",
        userId: "user-1",
      });
      expect(out.ok).toBe(false);
    }
    expect(stripeMock.createPaymentIntent).not.toHaveBeenCalled();
  });

  it("stamps the user and purpose onto the intent metadata", async () => {
    stripeMock.createPaymentIntent.mockResolvedValue(intent());
    const out = await createStripePaymentIntent({
      amountCents: 999,
      description: "Coolerup Plus",
      purpose: "plan",
      userId: "user-1",
      metadata: { planId: "plus" },
      idempotencyKey: "plan:user-1:plus",
    });

    expect(out).toMatchObject({ ok: true, paymentIntentId: "pi_1", amountCents: 999 });
    const [params, options] = stripeMock.createPaymentIntent.mock.calls[0]!;
    expect(params.amount).toBe(999);
    expect(params.currency).toBe("usd");
    expect(params.automatic_payment_methods).toEqual({ enabled: true });
    expect(params.metadata).toEqual({ userId: "user-1", purpose: "plan", planId: "plus" });
    expect(options).toEqual({ idempotencyKey: "plan:user-1:plus" });
  });

  it("fails closed when Stripe returns no client secret", async () => {
    stripeMock.createPaymentIntent.mockResolvedValue(intent({ client_secret: null }));
    const out = await createStripePaymentIntent({
      amountCents: 999,
      description: "Plus",
      purpose: "plan",
      userId: "user-1",
    });
    expect(out.ok).toBe(false);
  });

  it("does not throw when Stripe errors", async () => {
    stripeMock.createPaymentIntent.mockRejectedValue(new Error("network"));
    const out = await createStripePaymentIntent({
      amountCents: 999,
      description: "Plus",
      purpose: "plan",
      userId: "user-1",
    });
    expect(out.ok).toBe(false);
  });
});

describe("createStripeSetupIntent", () => {
  it("creates an off_session setup intent for a trial", async () => {
    stripeMock.createSetupIntent.mockResolvedValue({
      id: "seti_1",
      client_secret: "seti_1_secret",
      metadata: { userId: "user-1", purpose: "trial" },
    });
    const out = await createStripeSetupIntent({ userId: "user-1", purpose: "trial" });
    expect(out).toEqual({ ok: true, clientSecret: "seti_1_secret", setupIntentId: "seti_1" });
    const [params] = stripeMock.createSetupIntent.mock.calls[0]!;
    expect(params.usage).toBe("off_session");
    expect(params.metadata).toEqual({ userId: "user-1", purpose: "trial" });
  });

  it("fails closed when unconfigured", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const out = await createStripeSetupIntent({ userId: "user-1", purpose: "trial" });
    expect(out).toEqual({ ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE });
  });
});

describe("verifyStripePayment", () => {
  const base = { paymentIntentId: "pi_1", amountCents: 999, purpose: "plan", userId: "user-1" };

  it("accepts a succeeded intent for the right user, purpose and amount", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(intent());
    const out = await verifyStripePayment(base);
    expect(out).toMatchObject({ ok: true, amountCents: 999, processorId: "pi_1" });
    if (out.ok)
      expect(out.card).toEqual({ last4: "4242", brand: "VISA", expMonth: 4, expYear: 2030 });
  });

  it("rejects an intent that belongs to another user", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(
      intent({ metadata: { userId: "someone-else", purpose: "plan" } }),
    );
    const out = await verifyStripePayment(base);
    expect(out.ok).toBe(false);
  });

  it("rejects an intent for a different purpose", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(
      intent({ metadata: { userId: "user-1", purpose: "coins" } }),
    );
    const out = await verifyStripePayment(base);
    expect(out.ok).toBe(false);
  });

  it("rejects an intent that captured a different amount", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(intent({ amount: 1 }));
    const out = await verifyStripePayment(base);
    expect(out.ok).toBe(false);
  });

  it("reports a declined card without granting anything", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(
      intent({ status: "requires_payment_method" }),
    );
    const out = await verifyStripePayment(base);
    expect(out).toMatchObject({ ok: false, message: CARD_DECLINED_MESSAGE });
  });

  it("flags a still-processing payment as pending", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(intent({ status: "processing" }));
    const out = await verifyStripePayment(base);
    expect(out).toMatchObject({ ok: false, pending: true });
  });

  it("refuses to reuse a payment that already granted an entitlement", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(intent());
    expect((await verifyStripePayment(base)).ok).toBe(true);
    const second = await verifyStripePayment(base);
    expect(second).toMatchObject({ ok: false, message: "That payment was already used" });
    expect(stripeMock.retrievePaymentIntent).toHaveBeenCalledTimes(1);
  });

  it("does not trust the browser when Stripe cannot find the intent", async () => {
    stripeMock.retrievePaymentIntent.mockRejectedValue(new Error("no such intent"));
    const out = await verifyStripePayment(base);
    expect(out.ok).toBe(false);
  });
});

describe("verifyStripeIntentForUser", () => {
  it("expands the latest charge so the card can be shown", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(intent());
    const out = await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" });
    expect(out).toMatchObject({ ok: true, intentId: "pi_1", amountCents: 999 });
    expect(stripeMock.retrievePaymentIntent).toHaveBeenCalledWith("pi_1", {
      expand: ["latest_charge"],
    });
  });

  it("returns the metadata so the caller can re-resolve the price", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(intent());
    const out = await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" });
    if (out.ok) expect(out.metadata).toMatchObject({ purpose: "plan", planId: "plus" });
  });

  it("rejects another user's intent", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(
      intent({ metadata: { userId: "other", purpose: "plan" } }),
    );
    const out = await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" });
    expect(out.ok).toBe(false);
  });

  it("is single-use", async () => {
    stripeMock.retrievePaymentIntent.mockResolvedValue(intent());
    await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" });
    const again = await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" });
    expect(again).toMatchObject({ ok: false, message: "That payment was already used" });
  });
});
