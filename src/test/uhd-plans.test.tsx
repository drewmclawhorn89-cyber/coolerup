import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/accountSubscriptions", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/accountSubscriptions")>();
  return {
    ...mod,
    persistAccountSubscriptionForHandle: vi.fn(async () => {}),
    cancelAccountSubscriptionForHandle: vi.fn(async () => {}),
    refreshAccountSubscription: vi.fn(async () => null),
  };
});

import {
  activatePaidSubscription,
  has4kAccess,
  has8kAccess,
  maxAllowedQuality,
  planById,
} from "@/lib/subscriptions";
import { QualitySelector } from "@/components/QualitySelector";

function activatePlan(handle: string, planId: string) {
  activatePaidSubscription(handle, {
    planId,
    paymentMethod: {
      brand: "visa",
      last4: "4242",
      expMonth: 12,
      expYear: 2029,
      holder: "Fixture",
      addedAt: new Date().toISOString(),
    },
  });
}

describe("Ultra HD plan entitlements", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("includes 4K with Pro and 8K with VIP instead of selling separate add-ons", () => {
    expect(planById("plus")?.maxQuality).toBeUndefined();
    expect(planById("pro")?.maxQuality).toBe("4k");
    expect(planById("vip")?.maxQuality).toBe("8k");
    expect(planById("4k")).toBeUndefined();
    expect(planById("8k")).toBeUndefined();
  });

  it("keeps Plus at 1080p, gives Pro 4K only, and gives VIP both 4K and 8K", () => {
    activatePlan("plus-user", "plus");
    expect(has4kAccess("plus-user")).toBe(false);
    expect(has8kAccess("plus-user")).toBe(false);
    expect(maxAllowedQuality("plus-user")).toBe("1080p");

    activatePlan("pro-user", "pro");
    expect(has4kAccess("pro-user")).toBe(true);
    expect(has8kAccess("pro-user")).toBe(false);
    expect(maxAllowedQuality("pro-user")).toBe("4k");

    activatePlan("vip-user", "vip");
    expect(has4kAccess("vip-user")).toBe(true);
    expect(has8kAccess("vip-user")).toBe(true);
    expect(maxAllowedQuality("vip-user")).toBe("8k");
  });

  it("does not let a historical quality add-on row grant Ultra HD by itself", () => {
    activatePlan("legacy-user", "4k");
    expect(has4kAccess("legacy-user")).toBe(false);
    expect(has8kAccess("legacy-user")).toBe(false);
    expect(maxAllowedQuality("legacy-user")).toBe("1080p");
  });

  it("labels locked qualities with Pro or VIP and requests the correct upgrade", () => {
    const onSelect = vi.fn();
    const onUpgradeRequired = vi.fn();
    render(
      <QualitySelector
        open
        quality="auto"
        has4k={false}
        has8k={false}
        onSelect={onSelect}
        onUpgradeRequired={onUpgradeRequired}
        onClose={() => {}}
      />,
    );

    expect(screen.getAllByText("Pro").length).toBeGreaterThan(0);
    expect(screen.getAllByText("VIP").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /4K/ }));
    expect(onUpgradeRequired).toHaveBeenCalledWith("4k");
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /8K/ }));
    expect(onUpgradeRequired).toHaveBeenCalledWith("8k");
    expect(onSelect).not.toHaveBeenCalled();
  });
});
