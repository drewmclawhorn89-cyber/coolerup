import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  venmoConfigured: true,
  createPendingPurchase: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "user-drew", email: "buyer@example.com" } } }) },
  },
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

vi.mock("@/lib/pendingPurchases.functions", () => ({
  createPendingPurchase: mocks.createPendingPurchase,
  myPendingPurchases: async () => [],
}));

import { GiftCardSheet } from "@/components/GiftCardSheet";
import { giftCardById } from "@/lib/giftcards";

/**
 * The checkout sheet is the money path, so it must show the real denominations
 * from the catalogue, a total that matches the server-side price, manual Venmo
 * payment instructions, exact amount, and an I Paid button.
 */
describe("GiftCardSheet", () => {
  beforeEach(() => {
    mocks.venmoConfigured = true;
    mocks.createPendingPurchase.mockReset();
  });

  it("shows the retailer's denominations, total, Venmo instructions, and I Paid", async () => {
    const amazon = giftCardById("amazon")!;
    render(<GiftCardSheet card={amazon} handle="drew" userId="user-drew" onClose={() => {}} />);

    expect(await screen.findByText("Amazon gift card")).toBeInTheDocument();
    [10, 25, 50, 100, 200].forEach((amount) => {
      expect(screen.getByRole("button", { name: `$${amount}` })).toBeInTheDocument();
    });
    expect(screen.getByText("Total today")).toBeInTheDocument();
    expect(screen.getAllByText("$25.00").length).toBeGreaterThan(0);

    expect(await screen.findByText(/Venmo payment instructions/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^I Paid$/i })).toBeInTheDocument();
    expect(
      screen.queryByText(/Apple Pay|Cash App|PayPal|Stripe|with Card|Pay with Google Pay/i),
    ).not.toBeInTheDocument();
  });

  it("pre-selects the chosen Visa Prepaid denomination when initialAmount is passed", async () => {
    const visa = giftCardById("visa-prepaid")!;
    render(
      <GiftCardSheet card={visa} initialAmount={100} handle="drew" userId="user-drew" onClose={() => {}} />,
    );

    expect(await screen.findByText("Visa Prepaid gift card")).toBeInTheDocument();
    expect(screen.getAllByText("$100.00").length).toBeGreaterThan(0);
  });

  it("shows an unavailable message with a Close button when Venmo is unavailable", async () => {
    mocks.venmoConfigured = false;
    const amazon = giftCardById("amazon")!;
    render(<GiftCardSheet card={amazon} handle="drew" userId="user-drew" onClose={() => {}} />);

    expect(await screen.findByText("Payments are unavailable right now")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Close/i }).length).toBeGreaterThan(0);
  });

  it("renders nothing when no card is selected", () => {
    const { container } = render(<GiftCardSheet card={null} handle="drew" onClose={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
