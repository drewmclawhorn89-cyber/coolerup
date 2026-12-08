import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  venmoConfigured: true,
  pendingRows: [] as Array<Record<string, unknown>>,
  createPendingPurchase: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "user-1", email: "alex@example.com" } } }) },
  },
}));

vi.mock("@/lib/payments.functions", () => ({
  paymentStatus: async () => ({
    configured: false,
    venmoConfigured: mocks.venmoConfigured,
    venmoRecipient: mocks.venmoConfigured ? "Drew-McLawhorn-2" : null,
  }),
  chargePlanWithGooglePay: vi.fn(async () => ({ ok: false, configured: false, message: "not used" })),
  saveCardForTrial: vi.fn(async () => ({ ok: false, configured: false, message: "not used" })),
}));

vi.mock("@/lib/pendingPurchases.functions", () => ({
  createPendingPurchase: mocks.createPendingPurchase,
  myPendingPurchases: vi.fn(async () => mocks.pendingRows),
}));

vi.mock("@/lib/accountSubscriptions", () => ({
  refreshAccountSubscription: vi.fn(async () => null),
}));

import { PaymentSheet } from "@/components/PaymentSheet";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  PaymentTimeoutError,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { PAYMENT_NOT_FOUND_MESSAGE, WAITING_FOR_APPROVAL_MESSAGE } from "@/lib/pendingPurchases";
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
    vi.useRealTimers();
    mocks.venmoConfigured = true;
    mocks.pendingRows = [];
    mocks.createPendingPurchase.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows ONLY manual Venmo instructions, exact amount, item, and I Paid button", async () => {
    render(<PaymentSheet plan={plusPlan} handle="alex" userId="user-1" sub={null} onClose={() => {}} />);

    expect(await screen.findByText(/Venmo payment instructions/i)).toBeInTheDocument();
    expect(screen.getByText(/Coolerup Plus \(Monthly\)/i)).toBeInTheDocument();
    expect(screen.getAllByText("$2.00").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /^I Paid$/i })).toBeInTheDocument();
    expect(
      screen.queryByText(/Apple Pay|Cash App|PayPal|Stripe|with Card|Pay with Google Pay/i),
    ).not.toBeInTheDocument();
  });

  it("submits pending purchase on I Paid and shows Waiting for approval", async () => {
    mocks.createPendingPurchase.mockResolvedValue({
      ok: true,
      alreadyPending: false,
      purchase: {
        id: "pp-1",
        user_id: "user-1",
        item_type: "plus",
        item_id: "plus",
        item_label: "Coolerup Plus (Monthly)",
        amount: 2,
        amount_cents: 200,
        status: "pending",
        metadata: { planId: "plus" },
        reviewed_by: null,
        reviewed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });

    render(<PaymentSheet plan={plusPlan} handle="alex" userId="user-1" sub={null} onClose={() => {}} />);

    const iPaidBtn = await screen.findByRole("button", { name: /^I Paid$/i });
    fireEvent.click(iPaidBtn);

    expect(await screen.findByText(WAITING_FOR_APPROVAL_MESSAGE)).toBeInTheDocument();
    expect(mocks.createPendingPurchase).toHaveBeenCalledWith({
      data: {
        itemType: "plus",
        itemId: "plus",
        metadata: { planId: "plus" },
      },
    });
  });

  it("shows Payment not found when the purchase is declined", async () => {
    mocks.pendingRows = [
      {
        id: "pp-declined",
        user_id: "user-1",
        item_type: "plus",
        item_id: "plus",
        item_label: "Coolerup Plus (Monthly)",
        amount: 5,
        amount_cents: 500,
        status: "declined",
        metadata: { planId: "plus" },
        reviewed_by: "owner-1",
        reviewed_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    render(<PaymentSheet plan={plusPlan} handle="alex" userId="user-1" sub={null} onClose={() => {}} />);
    expect(await screen.findByText(PAYMENT_NOT_FOUND_MESSAGE)).toBeInTheDocument();
  });

  it("prevents double-charging and allows closing via X while Processing...", async () => {
    mocks.createPendingPurchase.mockImplementation(() => new Promise(() => {}));
    const onClose = vi.fn();

    render(<PaymentSheet plan={plusPlan} handle="alex" userId="user-1" sub={null} onClose={onClose} />);

    const iPaidBtn = await screen.findByRole("button", { name: /^I Paid$/i });
    fireEvent.click(iPaidBtn);
    fireEvent.click(iPaidBtn);

    await waitFor(() => {
      expect(screen.getAllByText(/Processing\.\.\./i).length).toBeGreaterThan(0);
    });
    expect(iPaidBtn).toBeDisabled();
    expect(mocks.createPendingPurchase).toHaveBeenCalledTimes(1);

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
    mocks.createPendingPurchase.mockImplementation(() => new Promise(() => {}));

    render(<PaymentSheet plan={plusPlan} handle="alex" userId="user-1" sub={null} onClose={() => {}} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const iPaidBtn = screen.getByRole("button", { name: /^I Paid$/i });
    fireEvent.click(iPaidBtn);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PAYMENT_TIMEOUT_MS + 100);
    });

    expect(screen.getByText(PAYMENT_FAILED_MESSAGE)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Close/i }).length).toBeGreaterThan(0);
  });

  it("shows 'Payments are unavailable right now' with a Close button when Venmo is unavailable", async () => {
    mocks.venmoConfigured = false;

    render(<PaymentSheet plan={plusPlan} handle="alex" userId="user-1" sub={null} onClose={() => {}} />);

    expect(await screen.findByText(PAYMENTS_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Close/i }).length).toBeGreaterThan(0);
  });
});
