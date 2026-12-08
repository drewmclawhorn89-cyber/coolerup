import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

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

import { LiveCoinSheet } from "@/components/LiveCoinSheet";

/**
 * Buying coins inside a LIVE stream must open a real card checkout (Stripe)
 * without navigating away, offer Google Pay as the only alternative, and keep
 * X working even while processing.
 */
describe("LiveCoinSheet", () => {
  it("opens a card checkout for the chosen pack and offers only Card + Google Pay", async () => {
    render(
      <LiveCoinSheet open onOpenChange={() => {}} balance={100} signedIn onSignIn={() => {}} />,
    );

    expect(await screen.findByRole("button", { name: /^Card$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Google Pay$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Venmo/i })).not.toBeInTheDocument();

    const pack = await screen.findByRole("button", { name: /100 coins/i });
    await waitFor(() => expect(pack).toBeEnabled());
    fireEvent.click(pack);

    expect(await screen.findByRole("button", { name: /Pay with card/i })).toBeInTheDocument();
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
    expect(screen.queryByRole("button", { name: /Pay with card/i })).not.toBeInTheDocument();
  });

  it("shows an unavailable message when neither Stripe nor Google Pay is configured", async () => {
    mocks.stripeConfigured = false;
    mocks.googlePayReady = false;

    render(
      <LiveCoinSheet open onOpenChange={() => {}} balance={100} signedIn onSignIn={() => {}} />,
    );

    expect(await screen.findByText("Payments are unavailable right now")).toBeInTheDocument();

    mocks.stripeConfigured = true;
  });
});
