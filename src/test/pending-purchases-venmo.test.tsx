import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authUser: { id: "buyer-1", email: "buyer@example.com" } as { id: string; email: string } | null,
  authHandle: "buyer1",
  pendingRows: [] as Array<Record<string, unknown>>,
  adminRows: [] as Array<Record<string, unknown>>,
  createPendingPurchase: vi.fn(),
  adminListPendingPurchases: vi.fn(),
  adminReviewPendingPurchase: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...props }: { children: unknown; to?: string }) => (
    <a href={to ?? "#"} {...props}>
      {children as never}
    </a>
  ),
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => ({
    handler: (fn: unknown) => fn,
    validator: () => ({ handler: (fn: unknown) => fn }),
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mocks.authUser,
    handle: mocks.authHandle,
    signIn: vi.fn(),
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: mocks.authUser } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            order: async () => ({ data: [], error: null }),
          }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  },
}));

vi.mock("@/lib/creatorSubscriptionSettings", () => ({
  creatorOfferAvailable: () => true,
  formatCreatorMonthlyPrice: (cents: number) => `$${(cents / 100).toFixed(2)}`,
  useCreatorSubscriptionOffer: () => ({
    data: { creator_id: "creator-1", monthly_price_cents: 999, enabled: true },
  }),
}));

vi.mock("@/lib/creatorMembership", () => ({
  paidMembershipActive: () => false,
}));

vi.mock("@/lib/creatorMembership.functions", () => ({
  cancelCreatorMembership: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/paidVideos", () => ({
  FREE_PREVIEW_SECONDS: 3,
  formatPriceCents: (cents: number) => `$${(cents / 100).toFixed(2)}`,
  notifyPaidVideoChanged: vi.fn(),
  rememberOwned: vi.fn(),
  useVideoOwnership: () => false,
}));

vi.mock("@/lib/payments.functions", () => ({
  paymentStatus: async () => ({
    configured: false,
    venmoConfigured: true,
    venmoRecipient: "Drew-McLawhorn-2",
  }),
}));

vi.mock("@/lib/subscriptionGiftCards.functions", () => ({
  subscriptionGiftCheckoutStatus: async () => ({
    venmoConfigured: true,
    venmoRecipient: "Drew-McLawhorn-2",
  }),
}));

vi.mock("@/lib/pendingPurchases.functions", () => ({
  createPendingPurchase: mocks.createPendingPurchase,
  myPendingPurchases: async () => mocks.pendingRows,
  adminListPendingPurchases: mocks.adminListPendingPurchases,
  adminReviewPendingPurchase: mocks.adminReviewPendingPurchase,
}));

import { CoinVenmoSheet } from "@/components/CoinVenmoSheet";
import { CreatorSubscribeButton } from "@/components/CreatorSubscribeButton";
import { PaidVideoGate } from "@/components/PaidVideoGate";
import { PendingPurchasesAdminPanel } from "@/components/PendingPurchasesAdminPanel";
import { SubscriptionGiftCardSheet } from "@/components/SubscriptionGiftCardSheet";
import {
  OWNER_HANDLE,
  PAYMENT_NOT_FOUND_MESSAGE,
  WAITING_FOR_APPROVAL_MESSAGE,
} from "@/lib/pendingPurchases";
import { SUBSCRIPTION_GIFT_CARDS } from "@/lib/subscriptionGiftCards";

function makePendingRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "pp-100",
    user_id: "buyer-1",
    item_type: "plus",
    item_id: "plus",
    item_label: "Coolerup Plus (Monthly)",
    amount: 5,
    amount_cents: 500,
    status: "pending",
    metadata: {},
    reviewed_by: null,
    reviewed_at: null,
    created_at: "2026-12-08T10:00:00.000Z",
    updated_at: "2026-12-08T10:00:00.000Z",
    ...overrides,
  };
}

function wrapQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Manual Venmo approval flow across ALL Coolerup purchase types", () => {
  beforeEach(() => {
    vi.useRealTimers();
    mocks.authUser = { id: "buyer-1", email: "buyer@example.com" };
    mocks.authHandle = "buyer1";
    mocks.pendingRows = [];
    mocks.adminRows = [];
    mocks.createPendingPurchase.mockReset();
    mocks.adminListPendingPurchases.mockReset();
    mocks.adminReviewPendingPurchase.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("handles Creator Membership purchase -> Waiting for approval + Close button", async () => {
    mocks.createPendingPurchase.mockResolvedValue({
      ok: true,
      alreadyPending: false,
      purchase: makePendingRow({
        item_type: "creator_membership",
        item_id: "creator-1",
        item_label: "@starcreator Creator Membership",
        amount: 9.99,
        amount_cents: 999,
      }),
    });

    wrapQuery(<CreatorSubscribeButton creatorId="creator-1" username="starcreator" isOwn={false} />);

    fireEvent.click(screen.getByRole("button", { name: /Subscribe to @starcreator/i }));

    expect(await screen.findByText(/Venmo payment instructions/i)).toBeInTheDocument();
    expect(screen.getByText("@starcreator Creator Membership")).toBeInTheDocument();
    expect(screen.getAllByText("$9.99").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /^I Paid$/i }));
    expect(await screen.findByText(WAITING_FOR_APPROVAL_MESSAGE)).toBeInTheDocument();
    expect(mocks.createPendingPurchase).toHaveBeenCalledWith({
      data: {
        itemType: "creator_membership",
        itemId: "creator-1",
        metadata: { creatorId: "creator-1", creatorHandle: "starcreator" },
      },
    });
  });

  it("handles Paid Video purchase -> Waiting for approval", async () => {
    mocks.createPendingPurchase.mockResolvedValue({
      ok: true,
      alreadyPending: false,
      purchase: makePendingRow({
        item_type: "paid_video",
        item_id: "short:vid-1",
        item_label: "Paid Video: Behind the Scenes",
        amount: 2.99,
        amount_cents: 299,
      }),
    });

    wrapQuery(
      <PaidVideoGate videoId="vid-1" kind="short" priceCents={299} title="Behind the Scenes" />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Pay to Watch/i }));

    expect(await screen.findByText(/Venmo payment instructions/i)).toBeInTheDocument();
    expect(screen.getAllByText("$2.99").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /^I Paid$/i }));
    expect(await screen.findByText(WAITING_FOR_APPROVAL_MESSAGE)).toBeInTheDocument();
    expect(mocks.createPendingPurchase).toHaveBeenCalledWith({
      data: {
        itemType: "paid_video",
        itemId: "short:vid-1",
        metadata: { videoId: "vid-1", kind: "short", title: "Behind the Scenes" },
      },
    });
  });

  it("handles Coins purchase -> Waiting for approval + Close button", async () => {
    mocks.createPendingPurchase.mockResolvedValue({
      ok: true,
      alreadyPending: false,
      purchase: makePendingRow({
        item_type: "coins",
        item_id: "coins-500",
        item_label: "500 Coins (500 Coins)",
        amount: 5,
        amount_cents: 500,
      }),
    });
    const onSubmitted = vi.fn();

    render(
      <CoinVenmoSheet
        open
        userId="buyer-1"
        onOpenChange={() => {}}
        onSubmitted={onSubmitted}
        order={{
          ok: true,
          packId: "coins-500",
          orderId: "coin-order-1",
          referenceCode: "CLR-500",
          recipient: "Drew-McLawhorn-2",
          amountCents: 500,
          amountUsd: "5.00",
          note: "CLR-500 coins",
          venmoUrl: "https://venmo.com/",
          appUrl: "venmo://paycharge",
        }}
      />,
    );

    expect(await screen.findByText(/Venmo payment instructions/i)).toBeInTheDocument();
    expect(screen.getAllByText("$5.00").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /^I Paid$/i }));
    expect(await screen.findByText(WAITING_FOR_APPROVAL_MESSAGE)).toBeInTheDocument();
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(mocks.createPendingPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          itemType: "coins",
          itemId: "coins-500",
        }),
      }),
    );
  });

  it("handles Subscription Gift Card purchase -> Waiting for approval", async () => {
    const plusGift = SUBSCRIPTION_GIFT_CARDS[0]!;
    mocks.createPendingPurchase.mockResolvedValue({
      ok: true,
      alreadyPending: false,
      purchase: makePendingRow({
        item_type: "subscription_gift",
        item_id: `${plusGift.planId}:1:buyer@example.com`,
        item_label: `${plusGift.name} (1 month)`,
        amount: 5,
        amount_cents: 500,
      }),
    });

    render(
      <SubscriptionGiftCardSheet
        card={plusGift}
        handle="buyer1"
        userId="buyer-1"
        onClose={() => {}}
      />,
    );

    expect(await screen.findByText(/Venmo payment instructions/i)).toBeInTheDocument();
    await act(async () => {
      await Promise.resolve();
    });

    const iPaidBtn = screen.getByRole("button", { name: /^I Paid$/i });
    await waitFor(() => expect(iPaidBtn).toBeEnabled());
    fireEvent.click(iPaidBtn);

    expect(await screen.findByText(WAITING_FOR_APPROVAL_MESSAGE)).toBeInTheDocument();
    expect(mocks.createPendingPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          itemType: "subscription_gift",
        }),
      }),
    );
  });

  it("hides Pending Purchases Admin panel from anyone except @drewmclawhorn3", () => {
    const { container } = render(<PendingPurchasesAdminPanel viewerHandle="someoneelse" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lets @drewmclawhorn3 review, Approve, and Decline pending purchases", async () => {
    const pendingPlus = makePendingRow({
      id: "pp-admin-1",
      item_type: "plus",
      item_label: "Coolerup Plus (Monthly)",
      amount: 5,
      amount_cents: 500,
      status: "pending",
      buyer_handle: "buyer1",
      buyer_display_name: "Buyer One",
      buyer_avatar_url: null,
    });
    const pendingCoins = makePendingRow({
      id: "pp-admin-2",
      item_type: "coins",
      item_id: "coins-100",
      item_label: "100 Coins",
      amount: 1,
      amount_cents: 100,
      status: "pending",
      buyer_handle: "buyer2",
      buyer_display_name: "Buyer Two",
      buyer_avatar_url: null,
    });

    let adminList = [pendingPlus, pendingCoins];
    mocks.adminListPendingPurchases.mockImplementation(async () => ({
      ok: true,
      rows: adminList,
    }));
    mocks.adminReviewPendingPurchase.mockImplementation(
      async ({ data }: { data: { purchaseId: string; action: "approve" | "decline" } }) => {
        const nextStatus = data.action === "approve" ? "approved" : "declined";
        adminList = adminList.map((row) =>
          row.id === data.purchaseId ? { ...row, status: nextStatus } : row,
        );
        const updated = adminList.find((row) => row.id === data.purchaseId)!;
        return { ok: true, purchase: updated };
      },
    );

    render(<PendingPurchasesAdminPanel viewerHandle={OWNER_HANDLE} />);

    expect(await screen.findByText("Coolerup Plus (Monthly)")).toBeInTheDocument();
    expect(screen.getByText("100 Coins")).toBeInTheDocument();

    const approveButtons = screen.getAllByRole("button", { name: /^Approve$/i });
    fireEvent.click(approveButtons[0]!);

    await waitFor(() => {
      expect(mocks.adminReviewPendingPurchase).toHaveBeenCalledWith({
        data: { purchaseId: "pp-admin-1", action: "approve" },
      });
      expect(screen.getByTestId("pending-purchase-row-pp-admin-1")).toHaveTextContent("Approved");
    });

    const declineButtons = screen.getAllByRole("button", { name: /^Decline$/i });
    expect(declineButtons).toHaveLength(1);
    fireEvent.click(declineButtons[0]!);

    await waitFor(() => {
      expect(mocks.adminReviewPendingPurchase).toHaveBeenCalledWith({
        data: { purchaseId: "pp-admin-2", action: "decline" },
      });
      expect(screen.getByTestId("pending-purchase-row-pp-admin-2")).toHaveTextContent("Declined");
    });
  });

  it("keeps black background / white text and ensures buttons NEVER change color on tap across Venmo UI files", () => {
    const root = resolve(process.cwd());
    const uiFiles = [
      "src/components/ManualVenmoCheckout.tsx",
      "src/components/PendingPurchasesAdminPanel.tsx",
      "src/components/PaymentSheet.tsx",
      "src/components/SubscriptionsPanel.tsx",
      "src/components/CreatorSubscribeButton.tsx",
      "src/components/PaidVideoGate.tsx",
      "src/components/CoinVenmoSheet.tsx",
      "src/components/LiveCoinSheet.tsx",
      "src/components/GiftCardSheet.tsx",
      "src/components/SubscriptionGiftCardSheet.tsx",
      "src/components/ShopPanel.tsx",
      "src/routes/coins.recharge.tsx",
    ];

    for (const rel of uiFiles) {
      const code = readFileSync(join(root, rel), "utf8");
      expect(code, `${rel} should not have active tap color changes`).not.toMatch(/\bactive:bg-/);
      expect(code, `${rel} should not have active text color changes`).not.toMatch(/\bactive:text-/);
      expect(code, `${rel} should not have hover background color shifts on buttons`).not.toMatch(
        /\bhover:bg-/,
      );
      expect(code, `${rel} should not have active scale shrink on tap`).not.toMatch(/\bactive:scale-/);
    }

    expect(PAYMENT_NOT_FOUND_MESSAGE).toBe("Payment not found");
    expect(WAITING_FOR_APPROVAL_MESSAGE).toBe("Waiting for approval");
  });

  it("shows a Sign in prompt when submission returns an unauthorized error", async () => {
    const { ManualVenmoCheckout } = await import("@/components/ManualVenmoCheckout");
    const { isUuid } = await import("@/lib/pendingPurchases");

    expect(isUuid("buyer-1")).toBe(false);
    expect(isUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);

    mocks.createPendingPurchase.mockRejectedValue(
      new Error("Unauthorized: No authorization header provided"),
    );
    const onSignIn = vi.fn();

    render(
      <ManualVenmoCheckout
        userId="buyer-1"
        itemType="plus"
        itemId="plus"
        itemLabel="Coolerup Plus (Monthly)"
        amountCents={200}
        onSignIn={onSignIn}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^I Paid$/i }));

    expect(
      await screen.findByText(/Sign in with Google or Email first to complete your purchase\./i),
    ).toBeInTheDocument();
    const signInBtn = screen.getByRole("button", { name: /^Sign in$/i });
    fireEvent.click(signInBtn);
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });
});
