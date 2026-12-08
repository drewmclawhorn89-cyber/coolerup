import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Tests for the server-side Google Pay capture adapter.
 *
 * These assert the two things that make payments real: the processor is
 * actually called with the server-resolved amount, and nothing is granted when
 * the processor is missing or declines.
 */

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("processor configuration", () => {
  it("is unconfigured with no credentials", async () => {
    const { googlePayProcessorConfigured, googlePayProcessorStatus } = await import(
      "@/lib/googlepay.server"
    );
    expect(googlePayProcessorConfigured()).toBe(false);
    expect(googlePayProcessorStatus().missing).toEqual([
      "SQUARE_ACCESS_TOKEN",
      "SQUARE_LOCATION_ID",
    ]);
  });

  it("fails closed instead of charging when unconfigured", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { chargeGooglePayToken } = await import("@/lib/googlepay.server");

    const out = await chargeGooglePayToken({
      token: "tok",
      amountCents: 999,
      description: "Pro",
      reference: "plan:pro:user",
    });

    expect(out).toEqual({ ok: false, configured: false, message: "Card payments aren't set up yet" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Square capture", () => {
  function configureSquare() {
    vi.stubEnv("GOOGLE_PAY_PROCESSOR", "square");
    vi.stubEnv("SQUARE_ACCESS_TOKEN", "sq-token");
    vi.stubEnv("SQUARE_LOCATION_ID", "LOC1");
  }

  it("charges the server-resolved amount and returns the wallet card", async () => {
    configureSquare();
    const fetchSpy = vi.fn(async () =>
      jsonResponse({
        payment: {
          id: "pay_123",
          status: "COMPLETED",
          card_details: {
            card: { card_brand: "VISA", last_4: "4242", exp_month: 9, exp_year: 2032 },
          },
        },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { chargeGooglePayToken } = await import("@/lib/googlepay.server");
    const out = await chargeGooglePayToken({
      token: "gpay-nonce",
      amountCents: 999,
      description: "Coolerup Pro",
      reference: "plan:pro:user-1",
    });

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.processorId).toBe("pay_123");
    expect(out.status).toBe("succeeded");
    expect(out.card).toEqual({ last4: "4242", brand: "VISA", expMonth: 9, expYear: 2032 });

    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://connect.squareup.com/v2/payments");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body["source_id"]).toBe("gpay-nonce");
    expect(body["amount_money"]).toEqual({ amount: 999, currency: "USD" });
    expect(body["location_id"]).toBe("LOC1");
    expect(String(body["idempotency_key"]).length).toBeGreaterThan(10);
  });

  it("surfaces a decline instead of unlocking anything", async () => {
    configureSquare();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ errors: [{ code: "CARD_DECLINED", detail: "Card declined" }] }, false, 402),
      ),
    );

    const { chargeGooglePayToken } = await import("@/lib/googlepay.server");
    const out = await chargeGooglePayToken({
      token: "gpay-nonce-2",
      amountCents: 999,
      description: "Coolerup Pro",
      reference: "plan:pro:user-1",
    });

    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.message).toMatch(/declined/i);
  });

  it("refuses to reuse the same wallet token twice", async () => {
    configureSquare();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ payment: { id: "pay_1", status: "COMPLETED" } })),
    );

    const { chargeGooglePayToken } = await import("@/lib/googlepay.server");
    const first = await chargeGooglePayToken({
      token: "same-token",
      amountCents: 500,
      description: "Coins",
      reference: "coins:1:user",
    });
    const second = await chargeGooglePayToken({
      token: "same-token",
      amountCents: 500,
      description: "Coins",
      reference: "coins:1:user",
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.message).toMatch(/already used/i);
  });

  it("saves the wallet card on file for a trial without charging", async () => {
    configureSquare();
    const fetchSpy = vi.fn(async (url: string) => {
      if (String(url).endsWith("/v2/customers")) {
        return jsonResponse({ customer: { id: "cust_1" } });
      }
      return jsonResponse({
        card: { id: "card_1", card_brand: "MASTERCARD", last_4: "4444", exp_month: 1, exp_year: 2030 },
      });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const { saveGooglePayCardOnFile } = await import("@/lib/googlepay.server");
    const out = await saveGooglePayCardOnFile({ token: "trial-nonce", userId: "user-1" });

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.customerId).toBe("cust_1");
    expect(out.paymentMethodId).toBe("card_1");
    expect(out.card.last4).toBe("4444");
    // No /v2/payments call: a trial must never take money.
    const urls = fetchSpy.mock.calls.map((call) => String(call[0]));
    expect(urls.some((u) => u.endsWith("/v2/payments"))).toBe(false);
  });
});

describe("Adyen capture", () => {
  it("charges through the live checkout endpoint", async () => {
    vi.stubEnv("GOOGLE_PAY_PROCESSOR", "adyen");
    vi.stubEnv("ADYEN_API_KEY", "adyen-key");
    vi.stubEnv("ADYEN_MERCHANT_ACCOUNT", "Coolerup");
    vi.stubEnv("ADYEN_ENVIRONMENT", "live");
    const fetchSpy = vi.fn(async () =>
      jsonResponse({ pspReference: "psp_1", resultCode: "Authorised" }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const { chargeGooglePayToken } = await import("@/lib/googlepay.server");
    const out = await chargeGooglePayToken({
      token: "adyen-token",
      amountCents: 250,
      description: "Plus",
      reference: "plan:plus:user-2",
    });

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.processorId).toBe("psp_1");

    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("checkout-live.adyen.com");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body["amount"]).toEqual({ value: 250, currency: "USD" });
    expect(body["paymentMethod"]).toEqual({ type: "googlepay", googlePayToken: "adyen-token" });
  });
});
