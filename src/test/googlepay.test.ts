import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Tests for the direct Google Pay client (Venmo + Google Pay only, zero Stripe).
 */

type Req = Record<string, unknown>;

class FakePaymentsClient {
  static lastIsReadyToPay: Req | null = null;
  static lastLoadPaymentData: Req | null = null;
  static nextPaymentData: Req | null = null;
  static hangLoadPaymentData = false;
  private readonly ld = { ready: true };

  constructor(public opts: Req) {}

  async isReadyToPay(req: Req) {
    if (!this.ld.ready) throw new Error("missing internal state");
    FakePaymentsClient.lastIsReadyToPay = req;
    return { result: true };
  }

  async loadPaymentData(req: Req) {
    if (!this.ld.ready) throw new Error("missing internal state");
    FakePaymentsClient.lastLoadPaymentData = req;
    if (FakePaymentsClient.hangLoadPaymentData) {
      return await new Promise<never>(() => {});
    }
    return FakePaymentsClient.nextPaymentData ?? undefined;
  }
}

const SAMPLE_GPAY_TOKEN = JSON.stringify({
  id: "tok_gpay_1234567890",
  card: { last4: "4242", brand: "Visa", exp_month: 9, exp_year: 2032 },
});

function installGooglePay(paymentData: Req | null, hang = false) {
  FakePaymentsClient.nextPaymentData = paymentData;
  FakePaymentsClient.hangLoadPaymentData = hang;
  (window as unknown as { google: unknown }).google = {
    payments: { api: { PaymentsClient: FakePaymentsClient } },
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.useRealTimers();
  FakePaymentsClient.lastIsReadyToPay = null;
  FakePaymentsClient.lastLoadPaymentData = null;
  FakePaymentsClient.hangLoadPaymentData = false;
  delete (window as unknown as { google?: unknown }).google;
});

describe("googlePayAvailable", () => {
  it("asks for readiness without requiring a saved card", async () => {
    installGooglePay(null);
    const { googlePayAvailable } = await import("@/lib/googlepay");

    await expect(googlePayAvailable()).resolves.toBe(true);

    const req = FakePaymentsClient.lastIsReadyToPay;
    expect(req).not.toBeNull();
    expect(req?.["existingPaymentMethodRequired"]).toBe(false);
  });

  it("reports unavailable when the script is blocked", async () => {
    const realAppend = document.head.appendChild.bind(document.head);
    const spy = vi
      .spyOn(document.head, "appendChild")
      .mockImplementation(<T extends Node>(node: T): T => {
        if (node instanceof HTMLScriptElement) {
          queueMicrotask(() => node.dispatchEvent(new Event("error")));
          return node;
        }
        return realAppend(node);
      });

    const { googlePayAvailable } = await import("@/lib/googlepay");
    await expect(googlePayAvailable()).resolves.toBe(false);
    spy.mockRestore();
  });
});

describe("requestGooglePay", () => {
  it("uses NOT_CURRENTLY_KNOWN for a zero-amount save", async () => {
    installGooglePay({
      paymentMethodData: [{ tokenizationData: { token: SAMPLE_GPAY_TOKEN }, info: {} }],
    });
    const { requestGooglePay } = await import("@/lib/googlepay");

    await requestGooglePay(0, "Pro trial");

    const info = FakePaymentsClient.lastLoadPaymentData?.["transactionInfo"] as Req;
    expect(info["totalPriceStatus"]).toBe("NOT_CURRENTLY_KNOWN");
    expect(info["totalPrice"]).toBeUndefined();
  });

  it("uses a FINAL total for a real charge", async () => {
    installGooglePay({
      paymentMethodData: [{ tokenizationData: { token: SAMPLE_GPAY_TOKEN }, info: {} }],
    });
    const { requestGooglePay } = await import("@/lib/googlepay");

    await requestGooglePay(9.99, "Pro");

    const info = FakePaymentsClient.lastLoadPaymentData?.["transactionInfo"] as Req;
    expect(info["totalPriceStatus"]).toBe("FINAL");
    expect(info["totalPrice"]).toBe("9.99");
    expect(info["currencyCode"]).toBe("USD");
  });

  it("parses the Google Pay token into a payment method", async () => {
    installGooglePay({
      paymentMethodData: [{ tokenizationData: { token: SAMPLE_GPAY_TOKEN }, info: {} }],
    });
    const { requestGooglePay } = await import("@/lib/googlepay");

    const out = await requestGooglePay(9.99, "Pro");
    expect(out.ok).toBe(true);
    if (!out.ok) return;

    expect(out.token).toBe("tok_gpay_1234567890");
    expect(out.paymentMethod.provider).toBe("googlepay");
    expect(out.paymentMethod.brand).toBe("visa");
    expect(out.paymentMethod.last4).toBe("4242");
    expect(out.paymentMethod.expMonth).toBe(9);
    expect(out.paymentMethod.expYear).toBe(2032);
  });

  it("parses real Google Pay v2 object-shaped paymentMethodData", async () => {
    installGooglePay({
      paymentMethodData: {
        tokenizationData: { token: SAMPLE_GPAY_TOKEN },
        info: { cardNetwork: "VISA" },
      },
    });
    const { requestGooglePay } = await import("@/lib/googlepay");

    const out = await requestGooglePay(4.0, "Pro");
    expect(out.ok).toBe(true);
    if (!out.ok) return;

    expect(out.token).toBe("tok_gpay_1234567890");
    expect(out.paymentMethod.brand).toBe("visa");
    expect(out.paymentMethod.last4).toBe("4242");
  });

  it("treats a dismissed sheet as cancelled, not failed", async () => {
    installGooglePay(null);
    const { requestGooglePay } = await import("@/lib/googlepay");

    const out = await requestGooglePay(9.99, "Pro");
    expect(out).toEqual({ ok: false, reason: "cancelled" });
  });

  it("fails cleanly when the sheet returns no token", async () => {
    installGooglePay({ paymentMethodData: [{ tokenizationData: { token: "" }, info: {} }] });
    const { requestGooglePay } = await import("@/lib/googlepay");

    const out = await requestGooglePay(9.99, "Pro");
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toBe("failed");
  });

  it("times out after 10 seconds instead of hanging forever", async () => {
    vi.useFakeTimers();
    installGooglePay(null, true);
    const { requestGooglePay } = await import("@/lib/googlepay");

    const pending = requestGooglePay(9.99, "Pro");
    await vi.advanceTimersByTimeAsync(10_500);

    const out = await pending;
    expect(out).toEqual({ ok: false, reason: "timeout", message: "Payment did not go through" });
  });
});

describe("Google Pay namespace", () => {
  it("uses google.payments.api.PaymentsClient", async () => {
    installGooglePay(null);
    const { googlePayAvailable } = await import("@/lib/googlepay");

    await expect(googlePayAvailable()).resolves.toBe(true);
  });

  it("still accepts the legacy google.pay namespace", async () => {
    (window as unknown as { google: unknown }).google = {
      pay: { api: { PaymentsClient: FakePaymentsClient } },
    };
    const { googlePayAvailable } = await import("@/lib/googlepay");
    await expect(googlePayAvailable()).resolves.toBe(true);
  });

  it("reports ready instead of 'not available' when the real namespace is present", async () => {
    installGooglePay(null);
    const { googlePayDiagnose } = await import("@/lib/googlepay");
    await expect(googlePayDiagnose()).resolves.toEqual({ ready: true, reason: "ready" });
  });
});
