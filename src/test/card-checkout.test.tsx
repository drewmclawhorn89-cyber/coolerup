import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  authUser: { id: "buyer-1", email: "buyer@example.com" } as {
    id: string;
    email?: string;
  } | null,
  signIn: vi.fn(),
  marketplaceItems: [
    {
      id: "item-paid",
      user_id: "seller-1",
      title: "Vintage Film Camera",
      price: 45,
      image_url: null,
      location: "Austin, TX",
      category: "Electronics",
      description: "Works great.",
      seller_username: "drew",
      created_at: "2026-12-01T00:00:00Z",
      is_sold: false,
      buyer_id: null,
    },
    {
      id: "item-sold",
      user_id: "seller-2",
      title: "Sold Jacket",
      price: 60,
      image_url: null,
      location: "Seattle, WA",
      category: "Apparel",
      description: "Warm jacket.",
      seller_username: "alex",
      created_at: "2026-11-30T00:00:00Z",
      is_sold: true,
      buyer_id: "other-buyer",
    },
    {
      id: "item-own",
      user_id: "buyer-1",
      title: "My Own Desk",
      price: 120,
      image_url: null,
      location: "Austin, TX",
      category: "Home",
      description: "Solid wood.",
      seller_username: "me",
      created_at: "2026-11-29T00:00:00Z",
      is_sold: false,
      buyer_id: null,
    },
    {
      id: "item-free",
      user_id: "seller-3",
      title: "Free Plant Pots",
      price: 0,
      image_url: null,
      location: "Austin, TX",
      category: "Free",
      description: "Pick up today.",
      seller_username: "sam",
      created_at: "2026-11-28T00:00:00Z",
      is_sold: false,
      buyer_id: null,
    },
  ],
  createCoinVenmoOrder: vi.fn(async () => ({
    ok: true as const,
    orderId: "ord-1",
    referenceCode: "CU-123456",
    amountCents: 99,
    amountUsd: "0.99",
    note: "Coolerup coins CU-123456",
    recipient: "coolerup",
    venmoUrl: "https://venmo.com/?txn=pay",
    appUrl: "venmo://paycharge",
  })),
  createCoinPaymentIntent: vi.fn(async () => ({
    ok: true as const,
    purchaseId: "pur-1",
    clientSecret: "pi_secret_test",
    publishableKey: "pk_test_123",
    amountCents: 99,
    coins: 100,
  })),
  confirmMarketplacePaymentIntent: vi.fn(async () => ({
    ok: true as const,
    orderId: "mkt-1",
    itemId: "item-paid",
    amountCents: 4500,
    alreadyPaid: false,
    cardBrand: "VISA",
    cardLast4: "4242",
  })),
  giftCardStripeConfigured: true,
  stripePublishableKey: "pk_test_123",
  confirmCardPayment: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
    paymentIntent: { id: "pi_test_123", status: "succeeded" },
  })),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mocks.authUser,
    handle: "buyer",
    name: "Buyer",
    avatar: null,
    signIn: mocks.signIn,
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: async () => ({
        data: { user: mocks.authUser },
      }),
    },
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        getPublicUrl: () => ({ data: { publicUrl: "https://example.com/a.jpg" } }),
      }),
    },
  },
}));

vi.mock("@/lib/untypedDb", () => ({
  untypedDb: {
    from: () => ({
      select: () => ({
        order: () => ({
          limit: async () => ({ data: mocks.marketplaceItems, error: null }),
        }),
      }),
    }),
  },
}));

vi.mock("@/lib/marketplace.functions", () => ({
  marketplacePaymentStatus: async () => ({
    configured: true,
    cardFormConfigured: true,
    publishableKey: "pk_test_123",
  }),
  createMarketplacePaymentIntent: async () => ({
    ok: true,
    orderId: "mkt-1",
    clientSecret: "pi_secret_mkt",
    publishableKey: "pk_test_123",
    amountCents: 4500,
    itemTitle: "Vintage Film Camera",
  }),
  confirmMarketplacePaymentIntent: mocks.confirmMarketplacePaymentIntent,
  createMarketplaceCheckout: async () => ({
    ok: true,
    url: "https://checkout.stripe.com/test",
    orderId: "mkt-1",
  }),
  confirmMarketplaceCheckout: async () => ({ ok: false, message: "unused" }),
  myMarketplaceOrders: async () => [],
}));

vi.mock("@/lib/paidVideos", async () => {
  const actual = await vi.importActual<typeof import("@/lib/paidVideos")>("@/lib/paidVideos");
  return {
    ...actual,
    useVideoOwnership: () => false,
  };
});

vi.mock("@/lib/coins", async () => {
  const actual = await vi.importActual<typeof import("@/lib/coins")>("@/lib/coins");
  return {
    ...actual,
    useCoins: () => ({
      balance: 0,
      diamonds: 0,
      totalRecharged: 0,
      setBalance: () => {},
      refresh: async () => {},
    }),
  };
});

vi.mock("@/lib/payments.functions", () => ({
  paymentStatus: async () => ({
    configured: true,
    cardFormConfigured: true,
    publishableKey: "pk_test_123",
  }),
  chargePlanWithGooglePay: async () => ({
    ok: false,
    configured: true,
    message: "unused",
  }),
  saveCardForTrial: async () => ({ ok: false, configured: true, message: "unused" }),
  createPlanPaymentIntent: async () => ({
    ok: true,
    clientSecret: "pi_secret_plan",
    publishableKey: "pk_test_123",
    amountCents: 999,
  }),
  confirmPlanPaymentIntent: async () => ({
    ok: true,
    amountCents: 999,
    paymentIntentId: "pi_test_123",
    card: { brand: "VISA", last4: "4242", expMonth: 12, expYear: 2030 },
  }),
  chargeVideoWithGooglePay: async () => ({ ok: false, configured: true, message: "unused" }),
  createPaidVideoPaymentIntent: async () => ({
    ok: true,
    clientSecret: "pi_secret_vid",
    publishableKey: "pk_test_123",
    amountCents: 299,
  }),
  confirmPaidVideoPaymentIntent: async () => ({
    ok: true,
    amountCents: 299,
    purchaseId: "vp-1",
    alreadyOwned: false,
  }),
  createPaidVideoCheckout: async () => ({ ok: true, url: "https://checkout.stripe.com/vid" }),
  confirmPaidVideoCheckout: async () => ({ ok: false, configured: true, message: "unused" }),
}));

vi.mock("@/lib/coins.functions", () => ({
  coinPaymentStatus: async () => ({
    stripeConfigured: true,
    cardFormConfigured: true,
    publishableKey: "pk_test_123",
    venmoConfigured: true,
    venmoRecipient: "coolerup",
    packs: [],
  }),
  createCoinVenmoOrder: mocks.createCoinVenmoOrder,
  createCoinPaymentIntent: mocks.createCoinPaymentIntent,
  confirmCoinPaymentIntent: async () => ({
    ok: true,
    coins: 100,
    balance: 100,
    alreadyCredited: false,
  }),
  createCoinCheckout: async () => ({
    ok: true,
    url: "https://checkout.stripe.com/coins",
    purchaseId: "pur-1",
  }),
}));

vi.mock("@/lib/giftcards.functions", () => ({
  giftCardStatus: async () => ({
    providerConfigured: true,
    stripeConfigured: mocks.giftCardStripeConfigured,
    cardFormConfigured: mocks.giftCardStripeConfigured,
    publishableKey: mocks.giftCardStripeConfigured ? "pk_test_123" : null,
  }),
  purchaseGiftCard: async () => ({ ok: false, message: "unused" }),
  createGiftCardPaymentIntent: async () =>
    mocks.giftCardStripeConfigured
      ? {
          ok: true,
          orderId: "gc-1",
          clientSecret: "pi_secret_gc",
          publishableKey: "pk_test_123",
          amountCents: 2500,
        }
      : {
          ok: false,
          configured: false,
          message: "Live card payments aren't connected yet.",
        },
  confirmGiftCardPaymentIntent: async () => ({
    ok: true,
    delivered: true,
    charged: true,
    card: { brand: "VISA", last4: "4242", expMonth: 12, expYear: 2030 },
    order: {
      id: "gc-1",
      card_id: "amazon",
      card_name: "Amazon",
      amount_cents: 2500,
      recipient_email: "buyer@example.com",
      status: "delivered",
      code: "AMZ-1234",
      redemption_url: null,
      created_at: "2026-12-01T00:00:00Z",
    },
  }),
}));

vi.mock("@/lib/googlepay", () => ({
  HAS_STRIPE: true,
  googlePayDiagnose: async () => ({ ready: false, reason: "no-api" }),
  requestGooglePay: async () => ({ ok: false, reason: "unavailable" }),
}));

vi.mock("@/lib/stripeClient", () => {
  const listeners: Record<string, Array<(payload?: unknown) => void>> = {};
  const mockCard = {
    mount: () => {},
    destroy: () => {},
    on: (ev: string, cb: (payload?: unknown) => void) => {
      listeners[ev] = listeners[ev] ?? [];
      listeners[ev].push(cb);
      if (ev === "ready") cb();
      if (ev === "change") cb({ complete: true });
    },
  };
  return {
    envStripePublishableKey: () => mocks.stripePublishableKey,
    isRunningInIframe: () => false,
    getStripeClient: async () => ({
      elements: () => ({ create: () => mockCard }),
      confirmCardPayment: (...args: unknown[]) => mocks.confirmCardPayment(...args),
    }),
  };
});

import { checkMarketplaceCardPurchase, marketplacePriceCents } from "@/lib/marketplace";
import { verifyPaidCheckoutSession, verifySucceededCardIntent } from "@/lib/stripe.server";
import { Marketplace } from "@/components/Marketplace";
import { PaidVideoGate } from "@/components/PaidVideoGate";
import { LiveCoinSheet } from "@/components/LiveCoinSheet";
import { GiftCardSheet } from "@/components/GiftCardSheet";
import { PaymentSheet } from "@/components/PaymentSheet";
import { giftCardById } from "@/lib/giftcards";
import { PLANS } from "@/lib/subscriptions";

describe("marketplace pricing and eligibility", () => {
  it("converts dollar strings and numbers to integer cents", () => {
    expect(marketplacePriceCents(19.99)).toBe(1999);
    expect(marketplacePriceCents("45")).toBe(4500);
    expect(marketplacePriceCents(0)).toBe(0);
    expect(marketplacePriceCents(-5)).toBeNull();
  });

  it("blocks free, under-minimum, sold, and own listings", () => {
    expect(
      checkMarketplaceCardPurchase({ price: 0, sellerId: "s1", viewerId: "b1" }),
    ).toMatchObject({ ok: false, reason: "free" });
    expect(
      checkMarketplaceCardPurchase({ price: 0.25, sellerId: "s1", viewerId: "b1" }),
    ).toMatchObject({ ok: false, reason: "below_minimum" });
    expect(
      checkMarketplaceCardPurchase({ price: 20, isSold: true, sellerId: "s1", viewerId: "b1" }),
    ).toMatchObject({ ok: false, reason: "already_sold" });
    expect(
      checkMarketplaceCardPurchase({ price: 20, sellerId: "b1", viewerId: "b1" }),
    ).toMatchObject({ ok: false, reason: "own_listing" });
    expect(checkMarketplaceCardPurchase({ price: 45, sellerId: "s1", viewerId: "b1" })).toEqual({
      ok: true,
      priceCents: 4500,
    });
  });
});

describe("Marketplace card checkout UI", () => {
  beforeEach(() => {
    mocks.authUser = { id: "buyer-1", email: "buyer@example.com" };
  });

  it("shows Buy with Card for paid items and opens checkout modal", async () => {
    render(<Marketplace />);

    const paidCard = await screen.findByText("Vintage Film Camera");
    fireEvent.click(paidCard);

    const buyBtn = await screen.findByRole("button", { name: /Buy with Card · \$45\.00/i });
    expect(buyBtn).toBeInTheDocument();

    fireEvent.click(buyBtn);
    expect(
      await screen.findByRole("dialog", { name: /Buy Vintage Film Camera/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Debit or credit card")).toBeInTheDocument();
  });

  it("marks sold items as Sold and omits Buy button on own and free items", async () => {
    render(<Marketplace />);

    expect(await screen.findByText("Sold")).toBeInTheDocument();
    fireEvent.click(screen.getByText("My Own Desk"));
    expect(screen.queryByRole("button", { name: /Buy with Card/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    fireEvent.click(screen.getByText("Free Plant Pots"));
    expect(screen.queryByRole("button", { name: /Buy with Card/i })).not.toBeInTheDocument();
  });
});

describe("PaidVideoGate card checkout UI", () => {
  it("opens inline card checkout form when clicking Pay with Card", async () => {
    render(
      <PaidVideoGate videoId="vid-1" kind="short" priceCents={299} title="Behind the scenes" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Pay to Watch" }));
    fireEvent.click(await screen.findByRole("button", { name: /Pay with Card/i }));

    expect(await screen.findByText("Debit or credit card")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Or pay with Google Pay/i })).toBeInTheDocument();
  });
});

describe("LiveCoinSheet card checkout UI", () => {
  it("lets a viewer switch from Venmo to Card inside the drawer", async () => {
    render(
      <LiveCoinSheet
        open
        onOpenChange={() => {}}
        balance={50}
        signedIn
        onOrderCreated={() => {}}
        onSignIn={() => {}}
      />,
    );

    const cardTab = await screen.findByRole("button", { name: "Card" });
    fireEvent.click(cardTab);

    const pack = await screen.findByRole("button", { name: /100 coins/i });
    await waitFor(() => expect(pack).toBeEnabled());
    fireEvent.click(pack);

    expect(await screen.findByText("Debit or credit card")).toBeInTheDocument();
  });
});

describe("GiftCardSheet Stripe card checkout UI", () => {
  beforeEach(() => {
    mocks.giftCardStripeConfigured = true;
    mocks.stripePublishableKey = "pk_test_123";
  });

  it("renders Stripe card entry when stripeConfigured is true", async () => {
    const amazon = giftCardById("amazon")!;
    render(<GiftCardSheet card={amazon} handle="drew" onClose={() => {}} />);

    const cardBtn = await screen.findByRole("button", { name: "Pay with a card" });
    await waitFor(() => expect(cardBtn).toBeEnabled());
    fireEvent.click(cardBtn);

    expect(await screen.findByText("Debit or credit card")).toBeInTheDocument();
  });

  it("never falls back to an unverified offline card form when Stripe is disabled", async () => {
    mocks.giftCardStripeConfigured = false;
    mocks.stripePublishableKey = "";
    const amazon = giftCardById("amazon")!;
    render(<GiftCardSheet card={amazon} handle="drew" onClose={() => {}} />);

    const cardBtn = await screen.findByRole("button", { name: "Pay with a card" });
    await waitFor(() => expect(cardBtn).toBeEnabled());
    fireEvent.click(cardBtn);

    expect(await screen.findByText(/Live card payments aren't connected yet/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/card number/i)).not.toBeInTheDocument();
  });
});

describe("PaymentSheet live card verification", () => {
  beforeEach(() => {
    mocks.stripePublishableKey = "pk_test_123";
  });

  it("uses Stripe CardCheckoutForm instead of unverified local card entry", async () => {
    render(<PaymentSheet plan={PLANS[0]!} handle="buyer" sub={null} onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "Pay with card" }));
    expect(await screen.findByText("Debit or credit card")).toBeInTheDocument();
  });
});

describe("Empty card / insufficient funds protection", () => {
  beforeEach(() => {
    mocks.stripePublishableKey = "pk_test_123";
    mocks.confirmMarketplacePaymentIntent.mockClear();
  });

  it("rejects zero-balance, declined, processing, partial, or uncaptured intents", () => {
    const declined = verifySucceededCardIntent(
      {
        id: "pi_1",
        status: "requires_payment_method",
        currency: "usd",
        amount: 4500,
        amount_received: 0,
        last_payment_error: { message: "Your card has insufficient funds." },
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "b-1" },
      },
      {
        amountCents: 4500,
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "b-1" },
      },
    );
    expect(declined).toEqual({ ok: false, message: "Your card has insufficient funds." });

    const processing = verifySucceededCardIntent(
      {
        id: "pi_2",
        status: "processing",
        currency: "usd",
        amount: 4500,
        amount_received: 0,
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "b-1" },
      },
      {
        amountCents: 4500,
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "b-1" },
      },
    );
    expect(processing.ok).toBe(false);

    const zeroReceived = verifySucceededCardIntent(
      {
        id: "pi_3",
        status: "succeeded",
        currency: "usd",
        amount: 4500,
        amount_received: 0,
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "b-1" },
      },
      { amountCents: 4500 },
    );
    expect(zeroReceived.ok).toBe(false);

    const uncaptured = verifySucceededCardIntent(
      {
        id: "pi_4",
        status: "succeeded",
        currency: "usd",
        amount: 4500,
        amount_received: 4500,
        latest_charge: { paid: true, captured: false, refunded: false, amount_captured: 0 },
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "b-1" },
      },
      { amountCents: 4500 },
    );
    expect(uncaptured.ok).toBe(false);

    const unpaidCharge = verifySucceededCardIntent(
      {
        id: "pi_5",
        status: "succeeded",
        currency: "usd",
        amount: 4500,
        amount_received: 4500,
        latest_charge: { paid: false, captured: true, refunded: false, amount_captured: 4500 },
      },
      { amountCents: 4500 },
    );
    expect(unpaidCharge.ok).toBe(false);

    const wrongOwner = verifySucceededCardIntent(
      {
        id: "pi_6",
        status: "succeeded",
        currency: "usd",
        amount: 4500,
        amount_received: 4500,
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "attacker" },
      },
      {
        amountCents: 4500,
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "victim" },
      },
    );
    expect(wrongOwner.ok).toBe(false);

    const valid = verifySucceededCardIntent(
      {
        id: "pi_valid",
        status: "succeeded",
        currency: "usd",
        amount: 4500,
        amount_received: 4500,
        latest_charge: { paid: true, captured: true, refunded: false, amount_captured: 4500 },
        payment_method: {
          card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 },
        },
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "b-1" },
      },
      {
        amountCents: 4500,
        metadata: { kind: "marketplace_order", order_id: "ord-1", buyer_id: "b-1" },
      },
    );
    expect(valid).toEqual({
      ok: true,
      intentId: "pi_valid",
      amountReceivedCents: 4500,
      card: { brand: "VISA", last4: "4242", expMonth: 12, expYear: 2030 },
    });
  });

  it("rejects unpaid or partial Stripe Checkout sessions", () => {
    const unpaid = verifyPaidCheckoutSession(
      {
        id: "cs_1",
        payment_status: "unpaid",
        status: "open",
        currency: "usd",
        amount_total: 2500,
        metadata: { kind: "coin_purchase", user_id: "u1" },
      },
      { amountCents: 2500, metadata: { kind: "coin_purchase", user_id: "u1" } },
    );
    expect(unpaid.ok).toBe(false);

    const underpaid = verifyPaidCheckoutSession(
      {
        id: "cs_2",
        payment_status: "paid",
        status: "complete",
        currency: "usd",
        amount_total: 100,
        metadata: { kind: "coin_purchase", user_id: "u1" },
      },
      { amountCents: 2500, metadata: { kind: "coin_purchase", user_id: "u1" } },
    );
    expect(underpaid.ok).toBe(false);
  });

  it("blocks fulfillment in UI and surfaces insufficient-funds decline message", async () => {
    mocks.confirmCardPayment.mockResolvedValueOnce({
      error: { message: "Your card has insufficient funds." },
    });
    const onPurchased = vi.fn();

    render(<Marketplace />);
    fireEvent.click(await screen.findByText("Vintage Film Camera"));
    fireEvent.click(await screen.findByRole("button", { name: /Buy with Card · \$45\.00/i }));

    fireEvent.change(await screen.findByLabelText("Name on card"), {
      target: { value: "Empty Card User" },
    });
    const payBtn = screen.getByRole("button", { name: "Pay $45.00" });
    await waitFor(() => expect(payBtn).toBeEnabled());
    fireEvent.click(payBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent("Your card has insufficient funds.");
    expect(mocks.confirmMarketplacePaymentIntent).not.toHaveBeenCalled();
    expect(onPurchased).not.toHaveBeenCalled();
  });
});
