import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  stripeConfigured: true,
  googlePayReady: true,
  requestGooglePay: vi.fn(),
  chargePlanWithGooglePay: vi.fn(),
}));

vi.mock("@/lib/payments.functions", () => ({
  paymentStatus: async () => ({
    configured: false,
    stripeConfigured: mocks.stripeConfigured,
    googlePayConfigured: mocks.googlePayReady,
  }),
  chargePlanWithGooglePay: mocks.chargePlanWithGooglePay,
  saveCardForTrial: vi.fn(async () => ({ ok: false, configured: false, message: "not used" })),
}));

vi.mock("@/lib/stripeConfig", async () => {
  const actual = await vi.importActual<typeof import("@/lib/stripeConfig")>("@/lib/stripeConfig");
  return {
    ...actual,
    stripeConfigured: () => mocks.stripeConfigured,
  };
});

vi.mock("@/lib/stripe.functions", () => ({
  createStripeIntent: vi.fn(async () => ({ ok: false, message: "not used" })),
  createStripeTrialSetup: vi.fn(async () => ({ ok: false, message: "not used" })),
  stripePaymentStatus: vi.fn(async () => ({ configured: false })),
}));

vi.mock("@/lib/stripePurchases.functions", () => ({
  confirmStripePurchase: vi.fn(async () => ({ ok: false, message: "not used" })),
  confirmStripeTrialSetup: vi.fn(async () => ({ ok: false, message: "not used" })),
}));

vi.mock("@/components/StripeCardForm", () => ({
  StripePayButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
  StripeTrialButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));

vi.mock("@/lib/googlepay", () => ({
  googlePayDiagnose: async () => ({
    ready: mocks.googlePayReady,
    reason: mocks.googlePayReady ? "ready" : "no-api",
  }),
  requestGooglePay: mocks.requestGooglePay,
  googlePayButton: () => null,
}));

vi.mock("@/lib/accountSubscriptions", () => ({
  cachedAccountSubscription: () => null,
  setCachedAccountSubscription: () => {},
  clearCachedAccountSubscription: () => {},
  persistAccountSubscriptionForHandle: async () => {},
  cancelAccountSubscriptionForHandle: async () => {},
  refreshAccountSubscription: vi.fn(async () => null),
  ACCOUNT_SUBSCRIPTION_EVENT: "account-subscription-change",
}));

import { PaymentSheet } from "@/components/PaymentSheet";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  PaymentTimeoutError,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { PLANS } from "@/lib/subscriptions";

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue;
      out.push(...walkFiles(full));
    } else if (/\.(ts|tsx|js|jsx|json)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("Stripe is the card payment rail", () => {
  const root = resolve(process.cwd());

  it("has the Stripe packages installed", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(Object.keys(allDeps)).toContain("stripe");
    expect(Object.keys(allDeps)).toContain("@stripe/stripe-js");
    expect(Object.keys(allDeps)).toContain("@stripe/react-stripe-js");
  });

  it("documents blank Stripe keys in .env.example", () => {
    const env = readFileSync(join(root, ".env.example"), "utf8");
    expect(env).toMatch(/^STRIPE_SECRET_KEY=$/m);
    expect(env).toMatch(/^VITE_STRIPE_PUBLISHABLE_KEY=$/m);
    // No secret is allowed to ship a real value.
    expect(env).not.toMatch(/^STRIPE_SECRET_KEY=.+/m);
    expect(env).not.toMatch(/^VITE_STRIPE_PUBLISHABLE_KEY=.+/m);
  });

  it("never ships a hardcoded Stripe secret key", () => {
    const files = walkFiles(join(root, "src")).filter(
      (f) =>
        !f.endsWith("src/integrations/supabase/types.ts") &&
        !f.endsWith("src/routeTree.gen.ts") &&
        !f.includes("/src/test/"),
    );

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content, `hardcoded Stripe secret key in ${file}`).not.toMatch(
        /\bsk_(test|live)_[A-Za-z0-9]/,
      );
    }
  });

  it("only allows the public publishable key in the one config module", () => {
    // A pk_ key is public by design (it ships to the browser), so the built-in
    // fallback is allowed in stripeConfig.ts and nowhere else.
    const files = walkFiles(join(root, "src")).filter(
      (f) =>
        !f.endsWith("src/integrations/supabase/types.ts") &&
        !f.endsWith("src/routeTree.gen.ts") &&
        !f.includes("/src/test/") &&
        !f.endsWith("src/lib/stripeConfig.ts"),
    );

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content, `hardcoded publishable key in ${file}`).not.toMatch(
        /\bpk_(test|live)_[A-Za-z0-9]{10,}/,
      );
    }
  });

  it("keeps Venmo out of the purchase UI", () => {
    const purchaseFiles = [
      "src/components/PaymentSheet.tsx",
      "src/components/StripeCardForm.tsx",
      "src/components/GiftCardSheet.tsx",
      "src/components/SubscriptionGiftCardSheet.tsx",
      "src/components/CreatorSubscribeButton.tsx",
      "src/components/PaidVideoGate.tsx",
      "src/components/LiveCoinSheet.tsx",
      "src/routes/coins.recharge.tsx",
    ];

    for (const rel of purchaseFiles) {
      const content = readFileSync(join(root, rel), "utf8");
      expect(content, `Venmo checkout copy in ${rel}`).not.toMatch(/pay with venmo/i);
      expect(content, `Venmo checkout import in ${rel}`).not.toMatch(
        /CoinVenmoSheet|VenmoFreeCoins/,
      );
    }
  });

  it("no longer ships the removed Venmo purchase components", () => {
    expect(() => statSync(join(root, "src/components/CoinVenmoSheet.tsx"))).toThrow();
    expect(() => statSync(join(root, "src/components/VenmoFreeCoins.tsx"))).toThrow();
  });
});

describe("withPaymentTimeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects with PaymentTimeoutError after 10 seconds", async () => {
    vi.useFakeTimers();
    const never = new Promise<string>(() => {});
    const timed = withPaymentTimeout(never, PAYMENT_TIMEOUT_MS);
    const caught = timed.catch((err) => err);

    await vi.advanceTimersByTimeAsync(PAYMENT_TIMEOUT_MS + 50);

    const err = await caught;
    expect(err).toBeInstanceOf(PaymentTimeoutError);
    expect((err as Error).message).toBe(PAYMENT_FAILED_MESSAGE);
  });

  it("resolves normally before the timeout", async () => {
    await expect(withPaymentTimeout(Promise.resolve("ok"), 1_000)).resolves.toBe("ok");
  });
});

describe("PaymentSheet safeguards", () => {
  const plusPlan = PLANS.find((p) => p.id === "plus")!;

  beforeEach(() => {
    localStorage.clear();
    vi.useRealTimers();
    mocks.stripeConfigured = true;
    mocks.googlePayReady = true;
    mocks.requestGooglePay.mockReset();
    mocks.chargePlanWithGooglePay.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a card button plus Google Pay, and no Venmo button", async () => {
    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={() => {}} />);

    expect(await screen.findByRole("button", { name: /Pay with card/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay with Google Pay/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Venmo/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Apple Pay|Cash App|PayPal/i }),
    ).not.toBeInTheDocument();
  });

  it("shows a card-only checkout when Google Pay is unavailable", async () => {
    mocks.googlePayReady = false;

    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={() => {}} />);

    expect(await screen.findByRole("button", { name: /Pay with card/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pay with Google Pay/i })).not.toBeInTheDocument();
  });

  it("prevents double-charging and allows closing via X while Processing...", async () => {
    mocks.requestGooglePay.mockImplementation(() => new Promise(() => {}));
    const onClose = vi.fn();

    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={onClose} />);

    const gpayBtn = await screen.findByRole("button", { name: /Pay with Google Pay/i });
    fireEvent.click(gpayBtn);
    fireEvent.click(gpayBtn);

    await waitFor(() => {
      expect(screen.getByText(/Processing\.\.\./i)).toBeInTheDocument();
    });
    expect(gpayBtn).toBeDisabled();
    expect(mocks.requestGooglePay).toHaveBeenCalledTimes(1);

    const closeButtons = screen.getAllByRole("button", { name: /^Close$/i });
    expect(closeButtons.length).toBeGreaterThanOrEqual(2);
    for (const btn of closeButtons) {
      expect(btn).toBeEnabled();
    }
    fireEvent.click(closeButtons[0]!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("times out after 10 seconds and shows 'Payment did not go through' with a Close button", async () => {
    vi.useFakeTimers();
    mocks.requestGooglePay.mockImplementation(() => new Promise(() => {}));

    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={() => {}} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const gpayBtn = screen.getByRole("button", { name: /Pay with Google Pay/i });
    fireEvent.click(gpayBtn);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PAYMENT_TIMEOUT_MS + 100);
    });

    expect(screen.getByText(PAYMENT_FAILED_MESSAGE)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Close/i }).length).toBeGreaterThan(0);
  });

  it("shows 'Payments are unavailable right now' when neither Stripe nor Google Pay is configured", async () => {
    mocks.stripeConfigured = false;
    mocks.googlePayReady = false;

    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={() => {}} />);

    expect(await screen.findByText(PAYMENTS_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Close/i }).length).toBeGreaterThan(0);
  });
});
