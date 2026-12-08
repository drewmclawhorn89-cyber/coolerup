import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  venmoConfigured: true,
  googlePayReady: true,
  requestGooglePay: vi.fn(),
  chargePlanWithGooglePay: vi.fn(),
}));

vi.mock("@/lib/payments.functions", () => ({
  paymentStatus: async () => ({
    configured: false,
    venmoConfigured: mocks.venmoConfigured,
    venmoRecipient: mocks.venmoConfigured ? "Drew-McLawhorn-2" : null,
  }),
  chargePlanWithGooglePay: mocks.chargePlanWithGooglePay,
  saveCardForTrial: vi.fn(async () => ({ ok: false, configured: false, message: "not used" })),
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

describe("Stripe completely removed from codebase", () => {
  const root = resolve(process.cwd());

  it("has no Stripe packages in package.json", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const dep of Object.keys(allDeps)) {
      expect(dep.toLowerCase()).not.toContain("stripe");
    }
  });

  it("has no Stripe keys in .env.example", () => {
    const env = readFileSync(join(root, ".env.example"), "utf8");
    expect(env).not.toMatch(/STRIPE_/i);
    expect(env).not.toMatch(/PAYMENTS_LIVE_WEBHOOK_SECRET|PAYMENTS_SANDBOX_WEBHOOK_SECRET/);
    expect(env).not.toMatch(/CASHAPP_HANDLE|PAYPAL_HANDLE/);
  });

  it("has no Stripe imports, keys, or Stripe checkout references in runtime source files", () => {
    const files = walkFiles(join(root, "src")).filter(
      (f) =>
        !f.endsWith("src/integrations/supabase/types.ts") &&
        !f.endsWith("src/routeTree.gen.ts") &&
        !f.includes("/src/test/"),
    );

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content, `Stripe import in ${file}`).not.toMatch(/from\s+["']@?stripe/i);
      expect(content, `Stripe key in ${file}`).not.toMatch(/\b(pk|sk)_(test|live)_/);
      expect(content, `StripeCardForm in ${file}`).not.toMatch(/StripeCardForm/);
      expect(content, `stripe.com in ${file}`).not.toMatch(/stripe\.com/i);
    }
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
    mocks.venmoConfigured = true;
    mocks.googlePayReady = true;
    mocks.requestGooglePay.mockReset();
    mocks.chargePlanWithGooglePay.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows ONLY Venmo and Google Pay buttons when configured", async () => {
    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={() => {}} />);

    expect(await screen.findByRole("button", { name: /Pay with Venmo/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay with Google Pay/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Apple Pay|Cash App|PayPal|Stripe|with Card/i }),
    ).not.toBeInTheDocument();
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

  it("shows 'Payments are unavailable right now' with a Close button when neither Venmo nor Google Pay is configured", async () => {
    mocks.venmoConfigured = false;
    mocks.googlePayReady = false;

    render(<PaymentSheet plan={plusPlan} handle="alex" sub={null} onClose={() => {}} />);

    expect(await screen.findByText(PAYMENTS_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Close/i }).length).toBeGreaterThan(0);
  });
});
