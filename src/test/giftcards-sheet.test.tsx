import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stripeConfigured: true,
  googlePayReady: false,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { id: "user-drew", email: "buyer@example.com" } } }),
    },
  },
}));

vi.mock("@/lib/giftcards.functions", () => ({
  giftCardStatus: async () => ({
    providerConfigured: false,
    stripeConfigured: mocks.stripeConfigured,
  }),
  purchaseGiftCard: async () => ({ ok: false, message: "not used" }),
}));

vi.mock("@/lib/googlepay", () => ({
  googlePayDiagnose: async () => ({
    ready: mocks.googlePayReady,
    reason: mocks.googlePayReady ? "ready" : "no-api",
  }),
  requestGooglePay: async () => ({ ok: false, reason: "cancelled" }),
}));

vi.mock("@/lib/stripeConfig", async () => {
  const actual = await vi.importActual<typeof import("@/lib/stripeConfig")>("@/lib/stripeConfig");
  return { ...actual, stripeConfigured: () => mocks.stripeConfigured };
});

vi.mock("@/components/StripeCardForm", () => ({
  StripePayButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));

vi.mock("@/components/ManualVenmoButton", () => ({
  ManualVenmoButton: ({ request }: { request: unknown }) => (
    <button type="button" data-request={JSON.stringify(request)}>
      Pay with Venmo
    </button>
  ),
}));

import { GiftCardSheet } from "@/components/GiftCardSheet";
import { giftCardById } from "@/lib/giftcards";

describe("GiftCardSheet", () => {
  beforeEach(() => {
    mocks.stripeConfigured = true;
    mocks.googlePayReady = false;
  });

  it("shows the retailer's denominations, total, and a Venmo option", async () => {
    const amazon = giftCardById("amazon")!;
    render(<GiftCardSheet card={amazon} handle="drew" onClose={() => {}} />);

    expect(await screen.findByText("Amazon gift card")).toBeInTheDocument();
    [10, 25, 50, 100, 200].forEach((amount) => {
      expect(screen.getByRole("button", { name: `$${amount}` })).toBeInTheDocument();
    });
    expect(screen.getByText("Total today")).toBeInTheDocument();
    expect(screen.getAllByText("$25.00").length).toBeGreaterThan(0);

    expect(await screen.findByRole("button", { name: /Venmo/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Apple Pay|Cash App|PayPal/i }),
    ).not.toBeInTheDocument();
  });

  it("pre-selects the chosen Visa Prepaid denomination when initialAmount is passed", async () => {
    const visa = giftCardById("visa-prepaid")!;
    render(<GiftCardSheet card={visa} initialAmount={100} handle="drew" onClose={() => {}} />);

    expect(await screen.findByText("Visa Prepaid gift card")).toBeInTheDocument();
    expect(screen.getAllByText("$100.00").length).toBeGreaterThan(0);
  });

  it("offers Venmo and Close even when Stripe and Google Pay are unavailable", async () => {
    mocks.stripeConfigured = false;
    mocks.googlePayReady = false;
    const amazon = giftCardById("amazon")!;
    render(<GiftCardSheet card={amazon} handle="drew" onClose={() => {}} />);

    expect(await screen.findByRole("button", { name: /Pay with Venmo/i })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Close/i }).length).toBeGreaterThan(0);
  });

  it("renders nothing when no card is selected", () => {
    const { container } = render(<GiftCardSheet card={null} handle="drew" onClose={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
