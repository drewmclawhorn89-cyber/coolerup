import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubscriptionsPanel } from "@/components/SubscriptionsPanel";

vi.mock("@/components/PaymentSheet", () => ({
  PaymentSheet: ({ plan, billing }: { plan: { id: string } | null; billing: string }) =>
    plan ? (
      <div role="dialog">
        {plan.id}:{billing}
      </div>
    ) : null,
}));
vi.mock("@/components/RedeemCodeBox", () => ({ RedeemCodeBox: () => null }));

describe("paid plan picker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T12:00:00Z")); // Monday
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows restored monthly prices and passes the yearly tier to checkout", () => {
    render(<SubscriptionsPanel handle="checkout-fixture" userId="fixture" />);
    expect(screen.getByRole("button", { name: "Subscribe to Plus · $5.00/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to Pro · $10.00/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to VIP · $15.00/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to 4K · $1.99/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to 8K · $2.99/mo" })).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Yearly subscriptions" }));
    expect(screen.getByRole("button", { name: "Subscribe to Plus · $60.00/year" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to VIP · $180.00/year" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Subscribe to Pro · $120.00/year" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("pro:yearly");
    expect(screen.getAllByText("Stream your game live")).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: /Start 30-day free trial/ })).toHaveLength(5);
    expect(screen.getAllByText(/4K Ultra HD \(2160p\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/8K Ultra HD \(4320p\)/).length).toBeGreaterThan(0);
  });

  it("drops all monthly and yearly subscription prices 70% off on weekends", () => {
    vi.setSystemTime(new Date("2026-12-26T15:00:00Z")); // Saturday
    render(<SubscriptionsPanel handle="checkout-fixture" userId="fixture" />);

    expect(screen.getByText("Weekend Sale: 70% off all subscriptions")).toBeVisible();
    expect(screen.getAllByText("70% OFF")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Subscribe to Plus · $1.50/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to Pro · $3.00/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to VIP · $4.50/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to 4K · $0.60/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to 8K · $0.90/mo" })).toBeVisible();

    fireEvent.click(screen.getByRole("radio", { name: "Yearly subscriptions" }));
    expect(screen.getByRole("button", { name: "Subscribe to Plus · $18.00/year" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to Pro · $36.00/year" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to VIP · $54.00/year" })).toBeVisible();
  });

  it("asks signed-out visitors to sign in before checkout", () => {
    const onSignIn = vi.fn();
    render(<SubscriptionsPanel onSignIn={onSignIn} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in to subscribe: Plus · $5.00/mo" }));
    expect(onSignIn).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
