import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
  it("shows restored monthly prices and passes the yearly tier to checkout", () => {
    render(<SubscriptionsPanel handle="checkout-fixture" userId="fixture" />);
    expect(screen.getByRole("button", { name: "Subscribe to Plus · $5.00/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to Pro · $10.00/mo" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to VIP · $15.00/mo" })).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Yearly subscriptions" }));
    expect(screen.getByRole("button", { name: "Subscribe to Plus · $60.00/year" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Subscribe to VIP · $180.00/year" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Subscribe to Pro · $120.00/year" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("pro:yearly");
    expect(screen.getAllByText("Stream your game live")).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: /Start 30-day free trial/ })).toHaveLength(3);
    expect(screen.getByText(/4K Ultra HD \(2160p\) streaming/)).toBeVisible();
    expect(screen.getByText(/8K Ultra HD \(4320p\) streaming/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Subscribe to 4K/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Subscribe to 8K/ })).not.toBeInTheDocument();
  });

  it("asks signed-out visitors to sign in before checkout", () => {
    const onSignIn = vi.fn();
    render(<SubscriptionsPanel onSignIn={onSignIn} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in to subscribe: Plus · $5.00/mo" }));
    expect(onSignIn).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
