import { beforeEach, describe, expect, it } from "vitest";
import {
  cancelSubscription,
  confirmPayment,
  hasMarketplaceAccess,
  requestPayment,
  updatePaymentMethod,
  type PaymentMethod,
} from "@/lib/subscriptions";
import { PLANS, marketplacePlan, planIncludesMarketplace } from "@/lib/plans";
import { saveAccountTrial } from "@/lib/trial";
import { subscriptionPriceCents } from "@/lib/subscriptionBilling";

/**
 * The Marketplace tab is a Plus perk. These tests pin that down so a future
 * refactor can't quietly hand the Marketplace to free accounts, and pin the
 * 99-cent price on every plan and billing period.
 */

const H = "marketplace-tester";

const CARD: PaymentMethod = {
  provider: "card",
  brand: "visa",
  last4: "4242",
  expMonth: 9,
  expYear: 2032,
  holder: "Test User",
  addedAt: new Date().toISOString(),
};

beforeEach(() => {
  localStorage.clear();
});

function subscribe(planId = "plus") {
  requestPayment(H, planId);
  updatePaymentMethod(H, CARD);
  confirmPayment(H);
}

describe("planIncludesMarketplace", () => {
  it("is included from Plus upwards", () => {
    expect(planIncludesMarketplace("plus")).toBe(true);
    expect(planIncludesMarketplace("pro")).toBe(true);
    expect(planIncludesMarketplace("vip")).toBe(true);
  });

  it("is included in the lifetime All Access grant", () => {
    expect(planIncludesMarketplace("all")).toBe(true);
  });

  it("is not included for free or unknown plans", () => {
    expect(planIncludesMarketplace("free")).toBe(false);
    expect(planIncludesMarketplace(undefined)).toBe(false);
    expect(planIncludesMarketplace(null)).toBe(false);
  });

  it("names Plus as the plan the upsell should sell", () => {
    expect(marketplacePlan().id).toBe("plus");
    expect(marketplacePlan().label).toBe("Plus");
  });

  it("lists the Marketplace on every purchasable plan", () => {
    for (const plan of PLANS) {
      expect(plan.perks.join(" ")).toContain("Marketplace");
    }
  });
});

describe("hasMarketplaceAccess", () => {
  it("keeps free and signed-out viewers out", () => {
    expect(hasMarketplaceAccess(H)).toBe(false);
    expect(hasMarketplaceAccess(null)).toBe(false);
    expect(hasMarketplaceAccess(undefined)).toBe(false);
  });

  it("opens for a live Plus subscription", () => {
    subscribe("plus");
    expect(hasMarketplaceAccess(H)).toBe(true);
  });

  it("opens for Pro and VIP too", () => {
    subscribe("pro");
    expect(hasMarketplaceAccess(H)).toBe(true);
    localStorage.clear();
    subscribe("vip");
    expect(hasMarketplaceAccess(H)).toBe(true);
  });

  it("closes again when the plan is cancelled", () => {
    subscribe("plus");
    expect(hasMarketplaceAccess(H)).toBe(true);
    cancelSubscription(H);
    expect(hasMarketplaceAccess(H)).toBe(false);
  });

  it("opens during a 1-year free trial", () => {
    const now = Date.now();
    saveAccountTrial(H, {
      planId: "plus",
      startedAt: new Date(now).toISOString(),
      endsAt: new Date(now + 365 * 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(hasMarketplaceAccess(H)).toBe(true);
  });
});

describe("99-cent pricing", () => {
  it("charges 99 cents a month on every plan", () => {
    for (const plan of PLANS) {
      expect(plan.price).toBe(0.99);
      expect(subscriptionPriceCents(plan.id, "monthly")).toBe(99);
    }
  });

  it("charges 99 cents a year on every plan", () => {
    for (const plan of PLANS) {
      expect(subscriptionPriceCents(plan.id, "yearly")).toBe(99);
    }
  });
});
