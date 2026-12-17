import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ charge: vi.fn(), insert: vi.fn() }));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      validator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/googlepay.server", () => ({ chargeGooglePayToken: mocks.charge }));
vi.mock("@/integrations/supabase/client.server", () => ({
  hasServerSupabase: () => true,
  supabaseAdmin: { from: () => ({ insert: mocks.insert }) },
}));

import { chargeCreatorMembershipWithGooglePay } from "@/lib/creatorMembership.functions";

const chargeMembership = chargeCreatorMembershipWithGooglePay as unknown as (args: {
  data: { creatorId: string; paymentToken: string; email: string; userId: string };
  context: {
    userId: string;
    claims: { email: string };
    supabase: ReturnType<typeof accountClient>;
  };
}) => Promise<{ ok: boolean; message: string }>;

function accountClient() {
  return {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({
          data:
            table === "creator_subscription_settings"
              ? { enabled: true, monthly_price_cents: 500 }
              : null,
          error: null,
        }),
      };
      return query;
    },
  };
}

describe("creator membership billing identity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.charge.mockResolvedValue({ ok: true, processorId: "payment_1" });
    mocks.insert.mockResolvedValue({ error: null });
  });

  it("keeps accounts with the same unverified email separate and ignores a supplied account ID", async () => {
    for (const userId of ["authenticated-account-a", "authenticated-account-b"]) {
      const result = await chargeMembership({
        data: {
          creatorId: "creator-account",
          paymentToken: "wallet-token",
          email: "someone-else@example.com",
          userId: "victim-account",
        },
        context: {
          userId,
          claims: { email: "someone-else@example.com" },
          supabase: accountClient(),
        },
      });

      expect(result.ok).toBe(true);
      expect(mocks.charge).toHaveBeenLastCalledWith({
        token: "wallet-token",
        amountCents: 500,
        description: "Coolerup creator membership",
        reference: `membership:creator-account:${userId}`,
        idempotencySeed: `${userId}:creator-account:wallet-token`,
      });
      expect(mocks.insert).toHaveBeenLastCalledWith(
        expect.objectContaining({
          subscriber_id: userId,
          stripe_customer_id: "",
        }),
      );
    }
    expect(mocks.charge).toHaveBeenCalledTimes(2);
  });
});
