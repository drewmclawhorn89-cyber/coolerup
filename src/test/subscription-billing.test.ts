import { describe, expect, it } from "vitest";
import {
  subscriptionBilling,
  subscriptionExpiresAt,
  subscriptionPriceCents,
} from "@/lib/subscriptionBilling";
import { venmoPurchaseDetails } from "@/lib/manualVenmo";

describe("subscription billing periods", () => {
  it("keeps historical purchases monthly", () =>
    expect(subscriptionBilling(undefined)).toBe("monthly"));
  it("accepts yearly and rejects unknown periods", () => {
    expect(subscriptionBilling("yearly")).toBe("yearly");
    expect(() => subscriptionBilling("weekly")).toThrow();
  });
  it("keeps all monthly plans free (0 cents)", () => {
    expect(subscriptionPriceCents("plus", "monthly")).toBe(0);
    expect(subscriptionPriceCents("pro", "monthly")).toBe(0);
    expect(subscriptionPriceCents("vip", "monthly")).toBe(0);
  });
  it.each([
    ["plus", 0],
    ["pro", 0],
    ["vip", 0],
  ] as const)("%s yearly costs %i cents (free) and skips Venmo", (plan, cents) => {
    expect(subscriptionPriceCents(plan, "yearly")).toBe(cents);
    expect(venmoPurchaseDetails({ purpose: "plan", planId: plan, billing: "yearly" })).toBeNull();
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
