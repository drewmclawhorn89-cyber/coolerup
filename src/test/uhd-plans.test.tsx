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
  QUALITY_PLANS,
  activateFreeSubscription,
  activatePaidSubscription,
  cancelSubscription,
  getQualitySubscription,
  getSubscription,
  has4kAccess,
  has8kAccess,
  maxAllowedQuality,
  meetsPlanFollowerRequirement,
  planById,
} from "@/lib/subscriptions";
import { QualitySelector } from "@/components/QualitySelector";

describe("4K ($1.99/mo) & 8K ($2.99/mo) quality subscriptions", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("defines 4k at $1.99/mo and 8k at $2.99/mo and rejects follower free-claims", () => {
    expect(QUALITY_PLANS.map((p) => p.id)).toEqual(["4k", "8k"]);
    const p4k = planById("4k")!;
    const p8k = planById("8k")!;
    expect(p4k.price).toBe(1.99);
    expect(p8k.price).toBe(2.99);

    expect(meetsPlanFollowerRequirement("4k", 10_000)).toBe(false);
    expect(meetsPlanFollowerRequirement("8k", 10_000)).toBe(false);
    expect(activateFreeSubscription("drew", { planId: "4k", followerCount: 5000 }).ok).toBe(false);
    expect(activateFreeSubscription("drew", { planId: "8k", followerCount: 5000 }).ok).toBe(false);
  });

  it("keeps 4K/8K independent from paid VIP and 8K includes 4K", () => {
    expect(activateFreeSubscription("drew", { planId: "vip", followerCount: 500 }).ok).toBe(false);
    activatePaidSubscription("drew", {
      planId: "vip",
      paymentMethod: {
        brand: "visa",
        last4: "4242",
        expMonth: 12,
        expYear: 2029,
        holder: "Fixture",
        addedAt: new Date().toISOString(),
      },
    });
    expect(getSubscription("drew")?.planId).toBe("vip");
    expect(has4kAccess("drew")).toBe(false);
    expect(has8kAccess("drew")).toBe(false);
    expect(maxAllowedQuality("drew")).toBe("1080p");

    activatePaidSubscription("drew", {
      planId: "4k",
      paymentMethod: {
        brand: "visa",
        last4: "4242",
        expMonth: 12,
        expYear: 2029,
        holder: "Drew",
        addedAt: new Date().toISOString(),
      },
    });
    expect(getSubscription("drew")?.planId).toBe("vip");
    expect(getQualitySubscription("drew")?.planId).toBe("4k");
    expect(has4kAccess("drew")).toBe(true);
    expect(has8kAccess("drew")).toBe(false);
    expect(maxAllowedQuality("drew")).toBe("4k");

    activatePaidSubscription("drew", {
      planId: "8k",
      paymentMethod: {
        brand: "visa",
        last4: "4242",
        expMonth: 12,
        expYear: 2029,
        holder: "Drew",
        addedAt: new Date().toISOString(),
      },
    });
    expect(getSubscription("drew")?.planId).toBe("vip");
    expect(has4kAccess("drew")).toBe(true);
    expect(has8kAccess("drew")).toBe(true);
    expect(maxAllowedQuality("drew")).toBe("8k");

    cancelSubscription("drew", "8k");
    expect(getSubscription("drew")?.planId).toBe("vip");
    expect(has4kAccess("drew")).toBe(false);
    expect(has8kAccess("drew")).toBe(false);
  });

  it("shows lock prices in QualitySelector and fires onUpgradeRequired when locked", () => {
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

    expect(screen.getAllByText(/\$1\.99\/mo/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$2\.99\/mo/i).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /4K/ }));
    expect(onUpgradeRequired).toHaveBeenCalledWith("4k");
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /8K/ }));
    expect(onUpgradeRequired).toHaveBeenCalledWith("8k");
    expect(onSelect).not.toHaveBeenCalled();
  });
});
