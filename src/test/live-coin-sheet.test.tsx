import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  createCoinVenmoOrder: vi.fn(async () => ({
    ok: true as const,
    orderId: "order-1",
    referenceCode: "CU-ABC234",
    amountCents: 99,
    amountUsd: "0.99",
    note: "Coolerup coins CU-ABC234",
    recipient: "Drew-McLawhorn-2",
    venmoUrl: "https://venmo.com/?txn=pay",
    appUrl: "venmo://paycharge",
  })),
}));

vi.mock("@/lib/googlepay", () => ({
  googlePayDiagnose: async () => ({ ready: false, reason: "no-api" }),
  requestGooglePay: async () => ({ ok: false, reason: "cancelled" }),
}));

vi.mock("@/lib/coins.functions", () => ({
  coinPaymentStatus: async () => ({
    venmoConfigured: true,
    venmoRecipient: "Drew-McLawhorn-2",
    packs: [],
  }),
  chargeCoinPackWithToken: async () => ({
    ok: false,
    configured: false,
    message: "Payment did not go through",
  }),
  createCoinVenmoOrder: mocks.createCoinVenmoOrder,
}));

import { LiveCoinSheet } from "@/components/LiveCoinSheet";

/**
 * Buying coins inside a LIVE stream must start a real Venmo order without
 * navigating away, show ONLY Venmo and Google Pay, and keep X working even
 * while processing.
 */
describe("LiveCoinSheet", () => {
  beforeEach(() => {
    mocks.createCoinVenmoOrder.mockClear();
  });

  it("starts a Venmo order for the chosen pack and shows only Venmo + Google Pay", async () => {
    const onOrderCreated = vi.fn();
    render(
      <LiveCoinSheet
        open
        onOpenChange={() => {}}
        balance={100}
        signedIn
        onOrderCreated={onOrderCreated}
        onSignIn={() => {}}
      />,
    );

    expect(await screen.findByRole("button", { name: /^Venmo$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Google Pay$/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Card|Apple Pay|Cash App|PayPal|Stripe/i }),
    ).not.toBeInTheDocument();

    const pack = await screen.findByRole("button", { name: /100 coins/i });
    await waitFor(() => expect(pack).toBeEnabled());
    fireEvent.click(pack);

    await waitFor(() =>
      expect(mocks.createCoinVenmoOrder).toHaveBeenCalledWith({ data: { packId: "coins-100" } }),
    );
    expect(onOrderCreated).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, referenceCode: "CU-ABC234" }),
    );
  });

  it("asks a signed-out viewer to sign in instead of buying", async () => {
    const onSignIn = vi.fn();
    render(
      <LiveCoinSheet
        open
        onOpenChange={() => {}}
        balance={null}
        signedIn={false}
        onOrderCreated={() => {}}
        onSignIn={onSignIn}
      />,
    );

    const pack = await screen.findByRole("button", { name: /500 coins/i });
    await waitFor(() => expect(pack).toBeEnabled());
    fireEvent.click(pack);

    expect(onSignIn).toHaveBeenCalled();
    expect(mocks.createCoinVenmoOrder).not.toHaveBeenCalled();
  });

  it("falls back to direct manual Venmo checkout if createCoinVenmoOrder fails", async () => {
    mocks.createCoinVenmoOrder.mockResolvedValueOnce({
      ok: false as const,
      message: "relation coin_venmo_orders does not exist",
    } as never);
    const onOrderCreated = vi.fn();

    render(
      <LiveCoinSheet
        open
        onOpenChange={() => {}}
        balance={100}
        signedIn
        onOrderCreated={onOrderCreated}
        onSignIn={() => {}}
      />,
    );

    const pack = await screen.findByRole("button", { name: /100 coins/i });
    await waitFor(() => expect(pack).toBeEnabled());
    fireEvent.click(pack);

    await waitFor(() =>
      expect(onOrderCreated).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: true,
          packId: "coins-100",
          recipient: "Drew-McLawhorn-2",
        }),
      ),
    );
  });
});
