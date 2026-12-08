import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CARD_DECLINED_MESSAGE,
  STRIPE_API_VERSION,
  STRIPE_UNCONFIGURED_MESSAGE,
  createStripePaymentIntent,
  createStripeSetupIntent,
  resetConsumedStripeIntents,
  stripeKeyModeMismatch,
  stripeSecretKey,
  stripeServerConfigured,
  stripeStatus,
  verifyStripeIntentForUser,
  verifyStripePayment,
} from "@/lib/stripe.server";

const SECRET = "sk_test_abc123";

/* -------------------------------------------------------------------------- */
/*  fetch harness                                                             */
/* -------------------------------------------------------------------------- */

type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
};

type Reply = { status?: number; json?: unknown; text?: string };

/** Replaces global fetch and records every request the module makes. */
function stubFetch(responder: (call: Call) => Reply | Promise<Reply>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: unknown, init: Record<string, unknown> = {}) => {
    const call: Call = {
      url: String(input),
      method: String(init["method"] ?? "GET"),
      headers: (init["headers"] as Record<string, string>) ?? {},
      body: String(init["body"] ?? ""),
    };
    calls.push(call);
    const reply = await responder(call);
    const text = reply.text ?? JSON.stringify(reply.json ?? {});
    return new Response(text, { status: reply.status ?? 200 });
  });
  return calls;
}

/** Parses a Stripe form body into its `a[b]=c` keys. */
function parseForm(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of body.split("&")) {
    if (!pair) continue;
    const index = pair.indexOf("=");
    const key = index === -1 ? pair : pair.slice(0, index);
    const value = index === -1 ? "" : pair.slice(index + 1);
    out[decodeURIComponent(key)] = decodeURIComponent(value);
  }
  return out;
}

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
  vi.stubEnv("VITE_PAYMENTS_CLIENT_TOKEN", "");
  vi.stubEnv("VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY", "");
  vi.stubEnv("LOVABLE_API_KEY", "");
  vi.stubEnv("STRIPE_LIVE_API_KEY", "");
  vi.stubEnv("STRIPE_SANDBOX_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/* -------------------------------------------------------------------------- */
/*  Public config                                                             */
/* -------------------------------------------------------------------------- */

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

  it("does not default an unconfigured build to live", async () => {
    const cfg = await loadConfig("");
    expect(cfg.resolveStripePublishableKey()).toBe("");
    expect(cfg.stripeConfigured()).toBe(false);
    expect(cfg.stripeLiveMode()).toBe(false);
    expect(cfg.missingStripeConfig()).toEqual(["VITE_PAYMENTS_CLIENT_TOKEN"]);
  });

  it("ignores malformed publishable keys", async () => {
    for (const bogus of ["pk_test_", "not-a-key", "sk_test_abc123", " pk_live_ "]) {
      expect((await loadConfig(bogus)).resolveStripePublishableKey()).toBe("");
    }
  });

  it("uses the managed test token instead of a legacy live key", async () => {
    vi.stubEnv("VITE_PAYMENTS_CLIENT_TOKEN", "pk_test_managed123");
    const cfg = await loadConfig("pk_live_legacy123");
    expect(cfg.resolveStripePublishableKey()).toBe("pk_test_managed123");
    expect(cfg.stripeLiveMode()).toBe(false);
  });

  it("does not replace an invalid managed token with a live key", async () => {
    vi.stubEnv("VITE_PAYMENTS_CLIENT_TOKEN", "invalid");
    expect((await loadConfig("pk_live_legacy123")).stripeConfigured()).toBe(false);
  });

  it("reports live mode only for pk_live_", async () => {
    expect((await loadConfig("pk_test_abc123")).stripeLiveMode()).toBe(false);
    expect((await loadConfig("pk_live_abc123")).stripeLiveMode()).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/*  Server config                                                             */
/* -------------------------------------------------------------------------- */

describe("stripe.server configuration", () => {
  it("only accepts sk_test_/sk_live_ secrets", () => {
    expect(stripeSecretKey()).toBe(SECRET);
    expect(stripeServerConfigured()).toBe(true);
    vi.stubEnv("STRIPE_SECRET_KEY", "pk_test_abc123");
    expect(stripeSecretKey()).toBeNull();
    expect(stripeServerConfigured()).toBe(false);
  });

  it("reports a complete direct configuration", () => {
    expect(stripeStatus()).toEqual({
      configured: true,
      live: false,
      transport: "direct",
      keyModeMismatch: false,
      missing: [],
    });
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(stripeStatus().configured).toBe(false);
    expect(stripeStatus().transport).toBe("none");
    expect(stripeStatus().missing[0]).toMatch(/Matching Stripe connection/);
  });

  it("accepts the Lovable Stripe connector as a second transport", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("LOVABLE_API_KEY", "lovable_key_123");
    vi.stubEnv("STRIPE_LIVE_API_KEY", "live_connection_123");
    vi.stubEnv("VITE_STRIPE_PUBLISHABLE_KEY", "pk_live_abc123");
    expect(stripeSecretKey()).toBeNull();
    expect(stripeServerConfigured()).toBe(true);
    expect(stripeStatus()).toEqual({
      configured: true,
      live: true,
      transport: "gateway",
      keyModeMismatch: false,
      missing: [],
    });
  });

  it("refuses a live browser key with only test credentials", () => {
    vi.stubEnv("VITE_STRIPE_PUBLISHABLE_KEY", "pk_live_abc123");
    expect(stripeServerConfigured()).toBe(false);
  });

  it("keeps preview on the test connection when live is also provisioned", () => {
    vi.stubEnv("VITE_PAYMENTS_CLIENT_TOKEN", "pk_test_managed123");
    vi.stubEnv("LOVABLE_API_KEY", "lovable_key_123");
    vi.stubEnv("STRIPE_SANDBOX_API_KEY", "sandbox_connection_123");
    vi.stubEnv("STRIPE_LIVE_API_KEY", "live_connection_123");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_legacy123");
    expect(stripeStatus()).toMatchObject({ configured: true, live: false, transport: "gateway", keyModeMismatch: false });
  });

  it("pins the API version the installed SDK declares", () => {
    // A split-brain version is how a field silently disappears from a payload.
    const sdk = readFileSync(join(process.cwd(), "node_modules/stripe/esm/apiVersion.js"), "utf8");
    const declared = /ApiVersion = '([^']+)'/.exec(sdk)?.[1];
    expect(declared).toBeTruthy();
    expect(STRIPE_API_VERSION).toBe(declared);
  });
});

/* -------------------------------------------------------------------------- */
/*  Creating intents                                                          */
/* -------------------------------------------------------------------------- */

describe("createStripePaymentIntent", () => {
  const request = {
    amountCents: 999,
    description: "Plus",
    purpose: "plan",
    userId: "user-1",
  };

  it("refuses to create an intent when Stripe is unconfigured", async () => {
    const calls = stubFetch(() => ({ json: intent() }));
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const out = await createStripePaymentIntent(request);
    expect(out).toEqual({ ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE });
    expect(calls).toHaveLength(0);
  });

  it("rejects a non-positive or fractional amount", async () => {
    const calls = stubFetch(() => ({ json: intent() }));
    for (const amountCents of [0, -1, 9.99]) {
      const out = await createStripePaymentIntent({ ...request, amountCents });
      expect(out.ok).toBe(false);
    }
    expect(calls).toHaveLength(0);
  });

  it("posts to Stripe with the server price, metadata and idempotency key", async () => {
    const calls = stubFetch(() => ({ json: intent() }));
    const out = await createStripePaymentIntent({
      ...request,
      description: "Coolerup Plus",
      metadata: { planId: "plus" },
      idempotencyKey: "plan:user-1:plus",
    });

    expect(out).toMatchObject({ ok: true, paymentIntentId: "pi_1", amountCents: 999 });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    if (!call) throw new Error("Expected a Stripe request");
    expect(call.url).toBe("https://api.stripe.com/v1/payment_intents");
    expect(call.method).toBe("POST");
    expect(call.headers["Authorization"]).toBe(`Bearer ${SECRET}`);
    expect(call.headers["Idempotency-Key"]).toBe("plan:user-1:plus");
    expect(call.headers["Stripe-Version"]).toBe(STRIPE_API_VERSION);

    const form = parseForm(call.body);
    expect(form["amount"]).toBe("999");
    expect(form["currency"]).toBe("usd");
    expect(form["description"]).toBe("Coolerup Plus");
    expect(form["automatic_payment_methods[enabled]"]).toBe("true");
    expect(form["metadata[userId]"]).toBe("user-1");
    expect(form["metadata[purpose]"]).toBe("plan");
    expect(form["metadata[planId]"]).toBe("plus");
  });

  it("charges through the connector when only the gateway is configured", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("LOVABLE_API_KEY", "lovable_key_123");
    vi.stubEnv("STRIPE_SANDBOX_API_KEY", "sandbox_connection_123");
    const calls = stubFetch(() => ({ json: intent() }));

    const out = await createStripePaymentIntent(request);
    expect(out.ok).toBe(true);
    const [call] = calls;
    if (!call) throw new Error("Expected a Stripe request");
    expect(call.url).toBe("https://connector-gateway.lovable.dev/stripe/v1/payment_intents");
    expect(call.headers["Lovable-API-Key"]).toBe("lovable_key_123");
    expect(call.headers["X-Connection-Api-Key"]).toBe("sandbox_connection_123");
    expect(call.headers["Authorization"]).toBe("Bearer sandbox_connection_123");
  });

  it("refuses to start checkout when the key modes disagree", async () => {
    vi.stubEnv("VITE_STRIPE_PUBLISHABLE_KEY", "pk_live_abc123");
    const calls = stubFetch(() => ({ json: intent() }));
    const out = await createStripePaymentIntent(request);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toBe(STRIPE_UNCONFIGURED_MESSAGE);
    expect(calls).toHaveLength(0);
  });

  it("fails closed when Stripe returns no client secret", async () => {
    stubFetch(() => ({ json: intent({ client_secret: null }) }));
    const out = await createStripePaymentIntent(request);
    expect(out.ok).toBe(false);
  });

  it("says something actionable when Stripe rejects the credentials", async () => {
    stubFetch(() => ({
      status: 401,
      json: { error: { message: "Invalid API Key provided: sk_test_***" } },
    }));
    const out = await createStripePaymentIntent(request);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/rejected the server credentials/i);
  });

  it("surfaces the Stripe reason for a bad request instead of a generic error", async () => {
    stubFetch(() => ({
      status: 400,
      json: { error: { message: "Amount must be at least 50 cents." } },
    }));
    const out = await createStripePaymentIntent(request);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toContain("Amount must be at least 50 cents.");
  });

  it("does not throw when the network is unreachable", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("ECONNREFUSED")));
    const out = await createStripePaymentIntent(request);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/couldn't reach Stripe/i);
  });

  it("does not throw when Stripe returns a non-JSON body", async () => {
    stubFetch(() => ({ status: 502, text: "<html>bad gateway</html>" }));
    const out = await createStripePaymentIntent(request);
    expect(out.ok).toBe(false);
  });
});

describe("createStripeSetupIntent", () => {
  it("creates an off_session setup intent for a trial", async () => {
    const calls = stubFetch(() => ({
      json: {
        id: "seti_1",
        status: "requires_payment_method",
        client_secret: "seti_1_secret",
        metadata: { userId: "user-1", purpose: "trial" },
      },
    }));
    const out = await createStripeSetupIntent({ userId: "user-1", purpose: "trial" });
    expect(out).toEqual({ ok: true, clientSecret: "seti_1_secret", setupIntentId: "seti_1" });

    const first = calls[0];
    if (!first) throw new Error("Expected a Stripe request");
    const form = parseForm(first.body);
    expect(first.url).toBe("https://api.stripe.com/v1/setup_intents");
    expect(form["usage"]).toBe("off_session");
    expect(form["metadata[userId]"]).toBe("user-1");
    expect(form["metadata[purpose]"]).toBe("trial");
  });

  it("fails closed when unconfigured", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const out = await createStripeSetupIntent({ userId: "user-1", purpose: "trial" });
    expect(out).toEqual({ ok: false, configured: false, message: STRIPE_UNCONFIGURED_MESSAGE });
  });
});

/* -------------------------------------------------------------------------- */
/*  Verification                                                              */
/* -------------------------------------------------------------------------- */

describe("verifyStripePayment", () => {
  const base = { paymentIntentId: "pi_1", amountCents: 999, purpose: "plan", userId: "user-1" };

  it("accepts a succeeded intent for the right user, purpose and amount", async () => {
    stubFetch(() => ({ json: intent() }));
    const out = await verifyStripePayment(base);
    expect(out).toMatchObject({ ok: true, amountCents: 999, processorId: "pi_1" });
    if (out.ok)
      expect(out.card).toEqual({ last4: "4242", brand: "VISA", expMonth: 4, expYear: 2030 });
  });

  it("asks Stripe for the latest charge so the card can be shown", async () => {
    const calls = stubFetch(() => ({ json: intent() }));
    await verifyStripePayment(base);
    const first = calls[0];
    if (!first) throw new Error("Expected a Stripe request");
    expect(first.method).toBe("GET");
    expect(first.url).toContain("https://api.stripe.com/v1/payment_intents/pi_1?");
    expect(parseForm(first.url.split("?")[1] ?? "")["expand[]"]).toBe("latest_charge");
  });

  it("rejects an intent that belongs to another user", async () => {
    stubFetch(() => ({ json: intent({ metadata: { userId: "someone-else", purpose: "plan" } }) }));
    expect((await verifyStripePayment(base)).ok).toBe(false);
  });

  it("rejects an intent for a different purpose", async () => {
    stubFetch(() => ({ json: intent({ metadata: { userId: "user-1", purpose: "coins" } }) }));
    expect((await verifyStripePayment(base)).ok).toBe(false);
  });

  it("rejects an intent that captured a different amount", async () => {
    stubFetch(() => ({ json: intent({ amount: 1 }) }));
    expect((await verifyStripePayment(base)).ok).toBe(false);
  });

  it("reports a declined card without granting anything", async () => {
    stubFetch(() => ({ json: intent({ status: "requires_payment_method" }) }));
    const out = await verifyStripePayment(base);
    expect(out).toMatchObject({ ok: false, message: CARD_DECLINED_MESSAGE });
  });

  it("flags a still-processing payment as pending", async () => {
    stubFetch(() => ({ json: intent({ status: "processing" }) }));
    const out = await verifyStripePayment(base);
    expect(out).toMatchObject({ ok: false, pending: true });
  });

  it("refuses to reuse a payment that already granted an entitlement", async () => {
    const calls = stubFetch(() => ({ json: intent() }));
    expect((await verifyStripePayment(base)).ok).toBe(true);
    const second = await verifyStripePayment(base);
    expect(second).toMatchObject({ ok: false, message: "That payment was already used" });
    expect(calls).toHaveLength(1);
  });

  it("does not trust the browser when Stripe cannot find the intent", async () => {
    stubFetch(() => ({ status: 404, json: { error: { message: "No such payment_intent" } } }));
    expect((await verifyStripePayment(base)).ok).toBe(false);
  });
});

describe("verifyStripeIntentForUser", () => {
  it("returns the intent, amount and card for a real payment", async () => {
    stubFetch(() => ({ json: intent() }));
    const out = await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" });
    expect(out).toMatchObject({ ok: true, intentId: "pi_1", amountCents: 999 });
  });

  it("returns the metadata so the caller can re-resolve the price", async () => {
    stubFetch(() => ({ json: intent() }));
    const out = await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" });
    if (out.ok) expect(out.metadata).toMatchObject({ purpose: "plan", planId: "plus" });
  });

  it("rejects another user's intent", async () => {
    stubFetch(() => ({ json: intent({ metadata: { userId: "other", purpose: "plan" } }) }));
    expect(
      (await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" })).ok,
    ).toBe(false);
  });

  it("rejects an intent that did not capture money", async () => {
    stubFetch(() => ({ json: intent({ status: "requires_action" }) }));
    expect(
      (await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" })).ok,
    ).toBe(false);
  });

  it("fails closed when unconfigured", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const out = await verifyStripeIntentForUser({ paymentIntentId: "pi_1", userId: "user-1" });
    expect(out).toMatchObject({ ok: false, configured: false });
  });
});
