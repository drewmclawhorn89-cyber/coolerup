import { describe, expect, it } from "vitest";
import { subscriptionBilling, subscriptionExpiresAt, subscriptionPriceCents } from "@/lib/subscriptionBilling";
import { venmoPurchaseDetails } from "@/lib/manualVenmo";

describe("subscription billing periods", () => {
  it("keeps historical purchases monthly", () => expect(subscriptionBilling(undefined)).toBe("monthly"));
  it("accepts yearly and rejects unknown periods", () => {
    expect(subscriptionBilling("yearly")).toBe("yearly");
    expect(() => subscriptionBilling("weekly")).toThrow();
  });
  it("charges 99 cents a month on every plan", () => {
    expect(subscriptionPriceCents("plus", "monthly")).toBe(99);
    expect(subscriptionPriceCents("pro", "monthly")).toBe(99);
    expect(subscriptionPriceCents("vip", "monthly")).toBe(99);
  });
  it.each([["plus", 99], ["pro", 99], ["vip", 99]] as const)("%s yearly costs %i cents", (plan, cents) => {
    expect(subscriptionPriceCents(plan, "yearly")).toBe(cents);
    expect(venmoPurchaseDetails({ purpose: "plan", planId: plan, billing: "yearly" })?.cents).toBe(cents);
  });
  it("does not offer an unknown yearly purchase", () => {
    expect(subscriptionPriceCents("unknown", "yearly")).toBeNull();
  });
  it("grants one year without changing the monthly duration", () => {
    const now = new Date("2026-12-08T22:40:00Z");
    expect(subscriptionExpiresAt("yearly", now)).toBe("2027-12-08T22:40:00.000Z");
    expect(subscriptionExpiresAt("monthly", now)).toBe("2027-01-07T22:40:00.000Z");
  });
});