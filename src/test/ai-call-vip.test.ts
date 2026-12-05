import { beforeEach, describe, expect, it } from "vitest";

import {
  cancelSubscription,
  confirmPayment,
  hasAiCallAccess,
  requestPayment,
  updatePaymentMethod,
  type PaymentMethod,
} from "@/lib/subscriptions";
import { aiCallPlan, PLANS, planIncludesAiCall } from "@/lib/plans";

/**
 * Voice calls with Coolerup AI are a VIP-only perk. These tests pin that down so
 * a future refactor cannot quietly hand calling to Plus or Pro (which keep their
 * text-message allowance) or leave it unlocked after a downgrade.
 */

const H = "call-tester";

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

function subscribe(planId = "vip") {
  requestPayment(H, planId);
  updatePaymentMethod(H, CARD);
  confirmPayment(H);
}

describe("planIncludesAiCall", () => {
  it("is VIP-only", () => {
    expect(planIncludesAiCall("vip")).toBe(true);
    expect(planIncludesAiCall("plus")).toBe(false);
    expect(planIncludesAiCall("pro")).toBe(false);
    expect(planIncludesAiCall("free")).toBe(false);
    expect(planIncludesAiCall(undefined)).toBe(false);
  });

  it("is included in the lifetime all-access plan", () => {
    expect(planIncludesAiCall("all")).toBe(true);
  });

  it("is advertised on the VIP plan and not below it", () => {
    expect(PLANS.filter((p) => p.aiCall).map((p) => p.id)).toEqual(["vip"]);
    expect(PLANS.find((p) => p.id === "vip")!.perks).toContain("AI voice calls with Coolerup AI");
    expect(PLANS.find((p) => p.id === "plus")!.perks.join(" ")).not.toContain("voice calls");
    expect(PLANS.find((p) => p.id === "pro")!.perks.join(" ")).not.toContain("voice calls");
  });

  it("points the upsell at VIP", () => {
    expect(aiCallPlan().id).toBe("vip");
    expect(aiCallPlan().aiCall).toBe(true);
  });
});

describe("hasAiCallAccess", () => {
  it("is locked for a signed-out visitor", () => {
    expect(hasAiCallAccess(null)).toBe(false);
    expect(hasAiCallAccess(undefined)).toBe(false);
  });

  it("is locked for a signed-in user with no plan", () => {
    expect(hasAiCallAccess(H)).toBe(false);
  });

  it("is locked on active Plus and Pro subscriptions", () => {
    subscribe("plus");
    expect(hasAiCallAccess(H)).toBe(false);
    subscribe("pro");
    expect(hasAiCallAccess(H)).toBe(false);
  });

  it("unlocks on an active VIP subscription", () => {
    subscribe("vip");
    expect(hasAiCallAccess(H)).toBe(true);
  });

  it("stays locked while a VIP payment is pending", () => {
    requestPayment(H, "vip");
    updatePaymentMethod(H, CARD);
    expect(hasAiCallAccess(H)).toBe(false);
  });

  it("locks again once the VIP subscription is cancelled", () => {
    subscribe("vip");
    cancelSubscription(H);
    expect(hasAiCallAccess(H)).toBe(false);
  });
});
