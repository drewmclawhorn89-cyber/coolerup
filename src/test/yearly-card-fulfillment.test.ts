import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), persist: vi.fn(), intent: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      validator: () => builder,
      handler: (fn: unknown) => fn,
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/appSubscription.server", () => ({ persistServerAppSubscription: mocks.persist }));
vi.mock("@/lib/subscriptionGiftCards.functions", () => ({ generateCoolerupGiftCode: vi.fn() }));
vi.mock("@/lib/stripe.server", () => ({
  PAYMENT_FAILED_MESSAGE: "Payment did not go through",
  stripeServerConfigured: () => true,
  verifyStripeIntentForUser: mocks.verify,
  verifyStripeSetup: vi.fn(),
  createStripePaymentIntent: mocks.intent,
  createStripeSetupIntent: vi.fn(),
  stripeStatus: vi.fn(),
}));
import { confirmStripePurchase } from "@/lib/stripePurchases.functions";
import { createStripeIntent } from "@/lib/stripe.functions";

const confirm = confirmStripePurchase as unknown as (args: {
  data: { paymentIntentId: string };
  context: { userId: string };
}) => Promise<{ ok: boolean; expiresAt?: string }>;
const create = createStripeIntent as unknown as (args: {
  data: { purpose: "plan"; planId: string; billing: "monthly" | "yearly" };
  context: { userId: string };
}) => Promise<{ ok: boolean; message?: string }>;

describe("paid subscription Stripe safeguards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.persist.mockResolvedValue(undefined);
    mocks.intent.mockResolvedValue({ ok: true });
  });

  it.each([
    ["plus", "monthly", 500],
    ["pro", "monthly", 1000],
    ["vip", "monthly", 1500],
    ["plus", "yearly", 6000],
    ["pro", "yearly", 12000],
    ["vip", "yearly", 18000],
  ] as const)("charges and verifies %s %s at %i cents", async (planId, billing, amountCents) => {
    const res = await create({
      data: { purpose: "plan", planId, billing },
      context: { userId: "buyer" },
    });
    expect(res.ok).toBe(true);
    expect(mocks.intent).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents,
        metadata: { planId, billing },
      }),
    );
    mocks.verify.mockResolvedValue({
      ok: true,
      amountCents,
      metadata: { purpose: "plan", planId, billing },
    });
    const before = Date.now();
    const result = await confirm({
      data: { paymentIntentId: "pi_fixture" },
      context: { userId: "buyer" },
    });
    expect(result.ok).toBe(true);
    const duration = (billing === "yearly" ? 365 : 30) * 86_400_000;
    expect(Date.parse(result.expiresAt!)).toBeGreaterThanOrEqual(before + duration);
    expect(Date.parse(result.expiresAt!)).toBeLessThanOrEqual(Date.now() + duration);
    expect(mocks.persist).toHaveBeenCalledWith(
      expect.objectContaining({
        planId,
        billing,
        status: "active",
        ...(billing === "yearly" ? { autoRenew: false } : {}),
      }),
    );
  });

  it.each([0, 99, 200] as const)(
    "rejects a mismatched annual payment of %i cents",
    async (amountCents) => {
      mocks.verify.mockResolvedValue({
        ok: true,
        amountCents,
        metadata: { purpose: "plan", planId: "plus", billing: "yearly" },
      });
      expect(
        (await confirm({ data: { paymentIntentId: "pi_wrong" }, context: { userId: "buyer" } })).ok,
      ).toBe(false);
      expect(mocks.persist).not.toHaveBeenCalled();
    },
  );
  it("never grants an unverified annual payment", async () => {
    mocks.verify.mockResolvedValue({ ok: false, configured: true, message: "Not paid" });
    expect(
      (await confirm({ data: { paymentIntentId: "pi_pending" }, context: { userId: "buyer" } })).ok,
    ).toBe(false);
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});
