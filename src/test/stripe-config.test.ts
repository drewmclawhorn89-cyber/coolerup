import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_ENV = { ...process.env };

function resetEnv(overrides: Record<string, string | undefined>) {
  for (const key of [
    "STRIPE_SECRET_KEY",
    "STRIPE_PUBLISHABLE_KEY",
    "PAYMENTS_CLIENT_TOKEN",
    "VITE_PAYMENTS_CLIENT_TOKEN",
    "VITE_STRIPE_PUBLISHABLE_KEY",
    "VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY",
    "LOVABLE_API_KEY",
    "STRIPE_LIVE_API_KEY",
    "STRIPE_SANDBOX_API_KEY",
    "CASHAPP_HANDLE",
    "PAYPAL_HANDLE",
  ]) {
    delete process.env[key];
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined) process.env[k] = v;
  }
}

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.resetModules();
});

describe("stripePayment.server credential & mode resolution", () => {
  it("reports unconfigured when no server Stripe keys exist", async () => {
    resetEnv({});
    const { resolvePublicStripeConfig } = await import("@/lib/stripePayment.server");
    const cfg = resolvePublicStripeConfig();
    expect(cfg.configured).toBe(false);
    expect(cfg.mode).toBe("none");
  });

  it("prefers live credentials over sandbox when both exist in live mode", async () => {
    resetEnv({
      LOVABLE_API_KEY: "lav_test",
      STRIPE_LIVE_API_KEY: "conn_live",
      STRIPE_SANDBOX_API_KEY: "conn_sandbox",
    });
    const { resolveActiveStripeCreds, resolvePublicStripeConfig } = await import(
      "@/lib/stripePayment.server"
    );
    const creds = resolveActiveStripeCreds();
    expect(creds).toMatchObject({ kind: "gateway", mode: "live", connectionKey: "conn_live" });
    expect(resolvePublicStripeConfig().mode).toBe("live");
    expect(resolvePublicStripeConfig().keyModeMismatch).toBe(false);
  });

  it("picks sandbox mode when only STRIPE_SANDBOX_API_KEY is configured", async () => {
    resetEnv({
      LOVABLE_API_KEY: "lav_test",
      STRIPE_SANDBOX_API_KEY: "conn_sandbox",
      VITE_PAYMENTS_CLIENT_TOKEN: "pk_test_123",
    });
    const { resolveActiveStripeCreds, resolvePublicStripeConfig } = await import(
      "@/lib/stripePayment.server"
    );
    const creds = resolveActiveStripeCreds();
    expect(creds).toMatchObject({ kind: "gateway", mode: "sandbox", connectionKey: "conn_sandbox" });
    const pub = resolvePublicStripeConfig();
    expect(pub.configured).toBe(true);
    expect(pub.mode).toBe("sandbox");
    expect(pub.publishableKey).toBe("pk_test_123");
    expect(pub.keyModeMismatch).toBe(false);
  });

  it("flags keyModeMismatch when sandbox secret runs with only a pk_live fallback", async () => {
    resetEnv({
      STRIPE_SECRET_KEY: "sk_test_123",
    });
    const { resolvePublicStripeConfig } = await import("@/lib/stripePayment.server");
    const pub = resolvePublicStripeConfig();
    expect(pub.configured).toBe(true);
    expect(pub.mode).toBe("sandbox");
    expect(pub.publishableKey.startsWith("pk_live_")).toBe(true);
    expect(pub.keyModeMismatch).toBe(true);
  });

  it("uses runtime STRIPE_PUBLISHABLE_KEY & STRIPE_SECRET_KEY in live mode", async () => {
    resetEnv({
      STRIPE_SECRET_KEY: "sk_live_abc",
      STRIPE_PUBLISHABLE_KEY: "pk_live_abc",
    });
    const { resolvePublicStripeConfig } = await import("@/lib/stripePayment.server");
    const pub = resolvePublicStripeConfig();
    expect(pub.configured).toBe(true);
    expect(pub.mode).toBe("live");
    expect(pub.publishableKey).toBe("pk_live_abc");
    expect(pub.keyModeMismatch).toBe(false);
  });

  it("sanitizes optional CASHAPP_HANDLE and PAYPAL_HANDLE and rejects unsafe strings", async () => {
    resetEnv({
      CASHAPP_HANDLE: "$CoolerupApp",
      PAYPAL_HANDLE: "@coolerup.pay",
    });
    const { resolvePublicStripeConfig } = await import("@/lib/stripePayment.server");
    const valid = resolvePublicStripeConfig();
    expect(valid.cashappHandle).toBe("CoolerupApp");
    expect(valid.paypalHandle).toBe("coolerup.pay");

    resetEnv({
      CASHAPP_HANDLE: "https://evil.example/phish",
      PAYPAL_HANDLE: "bad/path?x=1",
    });
    const invalid = resolvePublicStripeConfig();
    expect(invalid.cashappHandle).toBeNull();
    expect(invalid.paypalHandle).toBeNull();
  });
});

describe("Cash App & PayPal direct URL builders", () => {
  it("builds safe https URLs with formatted amounts", async () => {
    const { buildCashAppDirectUrl, buildPayPalDirectUrl } = await import("@/lib/stripeClient");
    expect(buildCashAppDirectUrl("CoolerupApp", 999)).toBe("https://cash.app/$CoolerupApp/9.99");
    expect(buildPayPalDirectUrl("coolerup", 2500)).toBe("https://paypal.me/coolerup/25.00USD");
    expect(buildCashAppDirectUrl("CoolerupApp", 0)).toBe("https://cash.app/$CoolerupApp");
    expect(buildPayPalDirectUrl("coolerup", 0)).toBe("https://paypal.me/coolerup");
  });
});

