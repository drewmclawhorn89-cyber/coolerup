import { fireEvent, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/components/ManualVenmoButton", () => ({
  ManualVenmoButton: ({ request }: { request: unknown }) => (
    <button type="button" data-request={JSON.stringify(request)}>
      Pay with Venmo
    </button>
  ),
}));

import { PaymentSheet } from "@/components/PaymentSheet";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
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
  const plusPlan = PLANS.find((p) => p.id === "plus");
  if (!plusPlan) throw new Error("Missing Plus plan");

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

  it.each(["monthly", "yearly"] as const)("offers only Venmo for a %s paid plan", (billing) => {
    render(
      <PaymentSheet
        plan={plusPlan}
        billing={billing}
        handle="alex"
        sub={null}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "Pay with Venmo" })).toHaveAttribute(
      "data-request",
      JSON.stringify({ purpose: "plan", planId: "plus", billing }),
    );
    expect(
      screen.queryByRole("button", { name: /Pay with card|Google Pay/i }),
    ).not.toBeInTheDocument();
  });
  it("keeps close available independently of checkout", () => {
    const onClose = vi.fn();
    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={onClose} />);
    const close = screen.getAllByRole("button", { name: "Close" });
    expect(close).toHaveLength(2);
    fireEvent.click(close[0]!);
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("does not depend on Stripe or Google Pay for paid plans", () => {
    mocks.stripeConfigured = false;
    mocks.googlePayReady = false;
    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Pay with Venmo" })).toBeVisible();
  });
  it("preserves free-trial card setup without collecting a Venmo payment", () => {
    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} hasTrial onClose={() => {}} />);
    expect(screen.getByRole("button", { name: /Start Plus free trial/i })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Pay with Venmo" })).not.toBeInTheDocument();
  });
  it("explains unavailable trial setup without altering existing trials", () => {
    mocks.stripeConfigured = false;
    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} hasTrial onClose={() => {}} />);
    expect(screen.getByText(/Free-trial card setup is currently unavailable/)).toBeVisible();
  });
});
