import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  stripeConfigured: true,
  googlePayReady: false,
}));

vi.mock("@/lib/googlepay", () => ({
  googlePayDiagnose: async () => ({
    ready: mocks.googlePayReady,
    reason: mocks.googlePayReady ? "ready" : "no-api",
  }),
  requestGooglePay: async () => ({ ok: false, reason: "cancelled" }),
}));

vi.mock("@/lib/coins.functions", () => ({
  coinPaymentStatus: async () => ({
    stripeConfigured: mocks.stripeConfigured,
    packs: [],
  }),
  chargeCoinPackWithToken: async () => ({
    ok: false,
    configured: false,
    message: "Payment did not go through",
  }),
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

import { LiveCoinSheet } from "@/components/LiveCoinSheet";
import { COIN_PACKS } from "@/lib/coins";

/**
 * Buying coins inside a LIVE stream must open a real card checkout (Stripe)
 * without navigating away, offer Google Pay as the only alternative, and keep
 * X working even while processing.
 */
describe("LiveCoinSheet", () => {
  it("opens Venmo checkout for the chosen pack without card or Google Pay tabs", async () => {
    render(
      <LiveCoinSheet open onOpenChange={() => {}} balance={100} signedIn onSignIn={() => {}} />,
    );

    expect(screen.queryByRole("button", { name: /^Card$|^Google Pay$/i })).not.toBeInTheDocument();
    const pack = await screen.findByRole("button", { name: /100 coins/i });
    await waitFor(() => expect(pack).toBeEnabled());
    fireEvent.click(pack);

    expect(await screen.findByRole("button", { name: /Pay with Venmo/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Back to packs/i })).toBeInTheDocument();
  });

  it("asks a signed-out viewer to sign in instead of buying", async () => {
    const onSignIn = vi.fn();
    render(
      <LiveCoinSheet
        open
        onOpenChange={() => {}}
        balance={null}
        signedIn={false}
        onSignIn={onSignIn}
      />,
    );

    const pack = await screen.findByRole("button", { name: /500 coins/i });
    await waitFor(() => expect(pack).toBeEnabled());
    fireEvent.click(pack);

    expect(onSignIn).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Pay with Venmo/i })).not.toBeInTheDocument();
  });

  it("keeps Venmo available without Stripe or Google Pay configuration", async () => {
    mocks.stripeConfigured = false;
    mocks.googlePayReady = false;

    render(
      <LiveCoinSheet open onOpenChange={() => {}} balance={100} signedIn onSignIn={() => {}} />,
    );

    fireEvent.click(await screen.findByRole("button", { name: /100 coins/i }));
    expect(screen.getByRole("button", { name: /Pay with Venmo/i })).toHaveAttribute(
      "data-request",
      JSON.stringify({ purpose: "coins", packId: COIN_PACKS[0]!.id }),
    );

    mocks.stripeConfigured = true;
  });
});
