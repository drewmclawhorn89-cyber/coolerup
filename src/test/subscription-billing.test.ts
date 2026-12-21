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
  it.each([
    ["plus", 500, 6000],
    ["pro", 1000, 12000],
    ["vip", 1500, 18000],
  ] as const)("%s has the restored monthly and yearly prices in Venmo", (plan, month, year) => {
    expect(subscriptionPriceCents(plan, "monthly")).toBe(month);
    expect(subscriptionPriceCents(plan, "yearly")).toBe(year);
    expect(venmoPurchaseDetails({ purpose: "plan", planId: plan })).toMatchObject({
      cents: month,
      itemId: plan,
      billing: "monthly",
    });
    expect(
      venmoPurchaseDetails({ purpose: "plan", planId: plan, billing: "yearly" }),
    ).toMatchObject({
      cents: year,
      itemId: `${plan}:yearly`,
      billing: "yearly",
    });
  });
  it("sells standalone Ultra HD add-ons monthly and never offers them yearly", () => {
    expect(subscriptionPriceCents("4k", "monthly")).toBe(199);
    expect(subscriptionPriceCents("8k", "monthly")).toBe(299);
    expect(subscriptionPriceCents("4k", "yearly")).toBeNull();
    expect(subscriptionPriceCents("8k", "yearly")).toBeNull();
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "4k" })).toMatchObject({
      cents: 199,
      itemId: "4k",
      billing: "monthly",
    });
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "8k" })).toMatchObject({
      cents: 299,
      itemId: "8k",
      billing: "monthly",
    });
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "all" })).toBeNull();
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
