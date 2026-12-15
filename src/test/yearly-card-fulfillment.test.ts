import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), persist: vi.fn(), intent: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      validator: () => builder,
      inputValidator: () => builder,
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
  data: { purpose: "plan"; planId: string; billing: "yearly" };
  context: { userId: string };
}) => Promise<{ ok: boolean; message?: string }>;

describe("free subscription Stripe safeguards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.persist.mockResolvedValue(undefined);
    mocks.intent.mockResolvedValue({ ok: true });
  });
  it.each(["plus", "pro", "vip"] as const)(
    "refuses to create a Stripe payment intent for free %s plan",
    async (plan) => {
      const res = await create({
        data: { purpose: "plan", planId: plan, billing: "yearly" },
        context: { userId: "buyer" },
      });
      expect(res.ok).toBe(false);
      expect(mocks.intent).not.toHaveBeenCalled();
    },
  );
  it.each([0, 2400] as const)(
    "refuses to confirm a Stripe plan charge of %i cents now that plans are free",
    async (cents) => {
      mocks.verify.mockResolvedValue({
        ok: true,
        amountCents: cents,
        metadata: { purpose: "plan", planId: "plus", billing: "yearly" },
      });
      expect(
        (await confirm({ data: { paymentIntentId: "pi_yearly" }, context: { userId: "buyer" } }))
          .ok,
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
