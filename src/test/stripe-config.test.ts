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
});
