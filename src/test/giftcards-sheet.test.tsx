import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  venmoConfigured: true,
  googlePayReady: false,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { email: "buyer@example.com" } } }) } },
}));

vi.mock("@/lib/googlepay", () => ({
  googlePayDiagnose: async () =>
    mocks.googlePayReady
      ? { ready: true, reason: "ready" }
      : { ready: false, reason: "no-api" },
  requestGooglePay: async () => ({ ok: false, reason: "cancelled" }),
}));

vi.mock("@/lib/giftcards.functions", () => ({
  giftCardStatus: async () => ({
    providerConfigured: false,
    venmoConfigured: mocks.venmoConfigured,
    venmoRecipient: mocks.venmoConfigured ? "Drew-McLawhorn-2" : null,
  }),
  purchaseGiftCard: async () => ({ ok: false, message: "not used" }),
  reserveGiftCardOrder: async () => ({ ok: false, message: "not used" }),
}));

import { GiftCardSheet } from "@/components/GiftCardSheet";
import { giftCardById } from "@/lib/giftcards";

/**
 * The checkout sheet is the money path, so it must show the real denominations
 * from the catalogue, a total that matches the server-side price, and ONLY
 * Venmo and Google Pay as payment methods.
 */
describe("GiftCardSheet", () => {
  beforeEach(() => {
    mocks.venmoConfigured = true;
    mocks.googlePayReady = false;
  });

  it("shows the retailer's denominations, total, and only Venmo + Google Pay", async () => {
    const amazon = giftCardById("amazon")!;
    render(<GiftCardSheet card={amazon} handle="drew" onClose={() => {}} />);

    expect(await screen.findByText("Amazon gift card")).toBeInTheDocument();
    // Every denomination Amazon sells is offered.
    [10, 25, 50, 100, 200].forEach((amount) => {
      expect(screen.getByRole("button", { name: `$${amount}` })).toBeInTheDocument();
    });
    // Default amount is the second denomination (25) and is charged in full.
    expect(screen.getByText("Total today")).toBeInTheDocument();
    expect(screen.getAllByText("$25.00").length).toBeGreaterThan(0);

    // Only Venmo and Google Pay options exist — never Card, Apple Pay, Cash App, PayPal, or Stripe.
    expect(screen.getByRole("button", { name: /Pay with Venmo/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay with Google Pay/i })).toBeInTheDocument();
    expect(screen.queryByText(/Apple Pay|Cash App|PayPal|Stripe|with Card/i)).not.toBeInTheDocument();
  });

  it("pre-selects the chosen Visa Prepaid denomination when initialAmount is passed", async () => {
    const visa = giftCardById("visa-prepaid")!;
    render(<GiftCardSheet card={visa} initialAmount={100} handle="drew" onClose={() => {}} />);

    expect(await screen.findByText("Visa Prepaid gift card")).toBeInTheDocument();
    expect(screen.getAllByText("$100.00").length).toBeGreaterThan(0);
  });

  it("shows an unavailable message with a Close button when no payment method is available", async () => {
    mocks.venmoConfigured = false;
    mocks.googlePayReady = false;
    const amazon = giftCardById("amazon")!;
    render(<GiftCardSheet card={amazon} handle="drew" onClose={() => {}} />);

    expect(await screen.findByText("Payments are unavailable right now")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Close/i }).length).toBeGreaterThan(0);
  });

  it("renders nothing when no card is selected", () => {
    const { container } = render(<GiftCardSheet card={null} handle="drew" onClose={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
