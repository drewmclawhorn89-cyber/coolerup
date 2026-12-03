import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ retrieve: vi.fn(), upsert: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/stripe.server", () => ({
  createStripeClient: () => ({ subscriptions: { retrieve: mocks.retrieve } }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }),
      upsert: mocks.upsert,
    }),
  },
}));
import { syncCreatorMembership } from "@/lib/creatorMembership.server";
describe("verified paid creator memberships", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.read.mockResolvedValue({ data: null, error: null });
    mocks.upsert.mockResolvedValue({ error: null });
  });
  const subscription = (invoiceStatus: string, status = "active") => ({
    id: "sub_test",
    customer: "cus_test",
    status,
    cancel_at_period_end: false,
    metadata: { kind: "creator_membership", creatorId: "creator-id", userId: "member-id" },
    items: { data: [{ current_period_end: 1798761600 }] },
    latest_invoice: { status: invoiceStatus },
  });
  it("does not grant access just because a subscription exists without payment", async () => {
    mocks.retrieve.mockResolvedValue(subscription("open"));
    await syncCreatorMembership("sub_test", "sandbox");
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ paid_until: null, environment: "sandbox" }),
      expect.anything(),
    );
  });
  it("grants the verified paid month to the correct creator and member", async () => {
    mocks.retrieve.mockResolvedValue(subscription("paid"));
    await syncCreatorMembership("sub_test", "sandbox");
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        creator_id: "creator-id",
        subscriber_id: "member-id",
        paid_until: new Date(1798761600000).toISOString(),
        environment: "sandbox",
      }),
      expect.anything(),
    );
  });
  it("preserves the already-paid month when cancellation has an unpaid latest invoice", async () => {
    mocks.read.mockResolvedValue({ data: { paid_until: "2027-01-01T00:00:00.000Z" }, error: null });
    mocks.retrieve.mockResolvedValue({
      ...subscription("open", "canceled"),
      cancel_at_period_end: true,
    });
    await syncCreatorMembership("sub_test", "sandbox");
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        paid_until: "2027-01-01T00:00:00.000Z",
        status: "canceled",
        cancel_at_period_end: true,
      }),
      expect.anything(),
    );
  });
});
