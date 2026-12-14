import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: rpcMock },
}));

import {
  COINS_PER_DIAMOND_EXCHANGE,
  DAILY_PAYOUT_LIMIT,
  adminRejectPayout,
  exchangeDiamondsForCoins,
  isValidPayPalEmail,
  myDiamondExchanges,
  myWallet,
  payoutMethodLabel,
  requestPayout,
  setMyPayoutMethod,
  setMyTaxInfo,
  validateWithdrawalAmount,
} from "@/lib/payouts";

beforeEach(() => {
  rpcMock.mockReset();
});

describe("withdrawal validation and limits", () => {
  it("enforces the $1.00 minimum and available balance", () => {
    expect(validateWithdrawalAmount({ amount: 0.99, cashable: 100 })).toEqual({
      ok: false,
      error: "The minimum cashout is $1.00",
    });

    expect(validateWithdrawalAmount({ amount: 1, cashable: 100 })).toEqual({
      ok: true,
      amount: 1,
    });

    expect(validateWithdrawalAmount({ amount: 150, cashable: 120 })).toEqual({
      ok: false,
      error: "That's more than your cashable balance",
    });

    expect(validateWithdrawalAmount({ amount: 25.5, cashable: 120 })).toEqual({
      ok: true,
      amount: 25.5,
    });
  });

  it("enforces the $1,000.00 daily withdrawal limit across multiple requests", () => {
    expect(DAILY_PAYOUT_LIMIT).toBe(1000);
    expect(
      validateWithdrawalAmount({
        amount: 300,
        cashable: 1500,
        todayWithdrawn: 800,
        dailyLimit: 1000,
      }),
    ).toEqual({
      ok: false,
      error: "Daily cashout limit is $1000.00 ($200.00 left today)",
    });

    expect(
      validateWithdrawalAmount({
        amount: 200,
        cashable: 1500,
        todayWithdrawn: 800,
        dailyLimit: 1000,
      }),
    ).toEqual({
      ok: true,
      amount: 200,
    });
  });

  it("validates PayPal emails and formats payout method labels", () => {
    expect(isValidPayPalEmail("creator@example.com")).toBe(true);
    expect(isValidPayPalEmail("not-an-email")).toBe(false);
    expect(payoutMethodLabel("stripe")).toBe("Bank / Debit (Stripe)");
    expect(payoutMethodLabel("paypal")).toBe("PayPal");
    expect(payoutMethodLabel("venmo")).toBe("Venmo");
  });
});

describe("multi-method cashout requests", () => {
  it("supports custom amount PayPal cashout and normalizes lowercase email", async () => {
    rpcMock.mockResolvedValue({
      data: { ok: true, amount: 45.25, method: "paypal", destination: "pay@creator.io" },
      error: null,
    });

    const res = await requestPayout({
      amount: 45.25,
      method: "paypal",
      destination: "Pay@Creator.io",
    });

    expect(res).toEqual({
      ok: true,
      amount: 45.25,
      method: "paypal",
      destination: "pay@creator.io",
    });
    expect(rpcMock).toHaveBeenCalledWith("request_payout", {
      p_amount: 45.25,
      p_method: "paypal",
      p_destination: "pay@creator.io",
    });
  });

  it("rejects invalid PayPal email locally without calling the RPC", async () => {
    const res = await requestPayout({ amount: 20, method: "paypal", destination: "bad-email" });
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Enter a valid PayPal email address");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("maps stripe_account_required and daily_limit_exceeded to actionable errors", async () => {
    rpcMock.mockResolvedValueOnce({
      data: { ok: false, error: "stripe_account_required" },
      error: null,
    });
    const stripeErr = await requestPayout({ amount: 50, method: "stripe" });
    expect(stripeErr).toEqual({ ok: false, error: "Connect your bank or debit card first" });

    rpcMock.mockResolvedValueOnce({
      data: { ok: false, error: "daily_limit_exceeded" },
      error: null,
    });
    const limitErr = await requestPayout({ amount: 500, method: "venmo" });
    expect(limitErr).toEqual({ ok: false, error: "Daily withdrawal limit is $1000.00" });
  });
});

describe("Diamond-to-Coin exchange and payout preferences", () => {
  it("exchanges diamonds for double the coins atomically", async () => {
    expect(COINS_PER_DIAMOND_EXCHANGE).toBe(2);
    rpcMock.mockResolvedValue({
      data: { ok: true, diamonds: 50, coins: 100, remainingDiamonds: 450, coinBalance: 220 },
      error: null,
    });

    const res = await exchangeDiamondsForCoins(50);
    expect(rpcMock).toHaveBeenCalledWith("exchange_diamonds_for_coins", { p_diamonds: 50 });
    expect(res).toEqual({
      ok: true,
      diamonds: 50,
      coins: 100,
      remainingDiamonds: 450,
      coinBalance: 220,
    });
  });

  it("rejects non-positive diamond exchange amounts locally", async () => {
    const res = await exchangeDiamondsForCoins(0);
    expect(res.ok).toBe(false);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("saves PayPal payout method and taxpayer confirmation", async () => {
    rpcMock.mockResolvedValueOnce({
      data: { ok: true, method: "paypal", destination: "me@example.com" },
      error: null,
    });
    const saved = await setMyPayoutMethod({
      method: "paypal",
      destination: "me@example.com",
      makeDefault: true,
    });
    expect(saved).toEqual({ ok: true, destination: "me@example.com" });
    expect(rpcMock).toHaveBeenCalledWith("set_my_payout_method", {
      p_method: "paypal",
      p_destination: "me@example.com",
      p_make_default: true,
    });

    rpcMock.mockResolvedValueOnce({
      data: { ok: true, taxInfoSubmitted: true },
      error: null,
    });
    const tax = await setMyTaxInfo("Jordan Creator", true);
    expect(tax).toEqual({ ok: true });
    expect(rpcMock).toHaveBeenCalledWith("set_my_tax_info", {
      p_legal_name: "Jordan Creator",
      p_confirmed: true,
    });
  });

  it("reads full wallet payout fields and exchange history", async () => {
    rpcMock.mockResolvedValueOnce({
      data: {
        ok: true,
        diamonds: 1200,
        realBalance: 8.5,
        totalEarned: 25.5,
        coins: 400,
        cashable: 20.5,
        venmoHandle: "jordan",
        paypalEmail: "jordan@example.com",
        stripeConnectAccountId: "acct_123",
        stripePayoutsEnabled: true,
        defaultPayoutMethod: "stripe",
        taxInfoSubmitted: true,
        todayWithdrawn: 100,
        pendingPayouts: 25,
        dailyLimit: 1000,
      },
      error: null,
    });

    const w = await myWallet();
    expect(w.paypalEmail).toBe("jordan@example.com");
    expect(w.stripeConnectAccountId).toBe("acct_123");
    expect(w.stripePayoutsEnabled).toBe(true);
    expect(w.defaultPayoutMethod).toBe("stripe");
    expect(w.taxInfoSubmitted).toBe(true);
    expect(w.todayWithdrawn).toBe(100);
    expect(w.pendingPayouts).toBe(25);

    rpcMock.mockResolvedValueOnce({
      data: {
        ok: true,
        exchanges: [{ id: "ex-1", diamonds: 50, coins: 100, created_at: "2026-12-14T10:00:00Z" }],
      },
      error: null,
    });
    const ex = await myDiamondExchanges(10);
    expect(ex).toEqual([
      { id: "ex-1", diamonds: 50, coins: 100, createdAt: "2026-12-14T10:00:00Z" },
    ]);
  });

  it("supports admin reject and refund RPC", async () => {
    rpcMock.mockResolvedValue({ ok: true, data: { ok: true }, error: null });
    const res = await adminRejectPayout("payout-1", "Invalid account");
    expect(res).toEqual({ ok: true });
    expect(rpcMock).toHaveBeenCalledWith("admin_reject_creator_payout", {
      p_payout_id: "payout-1",
      p_reason: "Invalid account",
    });
  });
});
