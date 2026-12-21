import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isWeekendSubscriptionSale,
  regularSubscriptionPriceCents,
  subscriptionBilling,
  subscriptionExpiresAt,
  subscriptionPriceCents,
} from "@/lib/subscriptionBilling";
import { venmoPurchaseDetails } from "@/lib/manualVenmo";

const WEEKDAY = new Date("2026-12-21T12:00:00Z"); // Monday
const SATURDAY = new Date("2026-12-26T12:00:00Z");
const SUNDAY = new Date("2026-12-27T12:00:00Z");

describe("subscription billing periods", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(WEEKDAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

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

  it("applies 70% off to every subscription on Saturday and Sunday while preserving regular weekday pricing", () => {
    expect(isWeekendSubscriptionSale(WEEKDAY)).toBe(false);
    expect(isWeekendSubscriptionSale(new Date("2026-12-25T23:59:59Z"))).toBe(false); // Friday
    expect(isWeekendSubscriptionSale(SATURDAY)).toBe(true);
    expect(isWeekendSubscriptionSale(SUNDAY)).toBe(true);
    expect(isWeekendSubscriptionSale(new Date("2026-12-28T00:00:00Z"))).toBe(false); // Monday

    for (const day of [SATURDAY, SUNDAY]) {
      vi.setSystemTime(day);
      expect(regularSubscriptionPriceCents("plus", "monthly")).toBe(500);
      expect(subscriptionPriceCents("plus", "monthly")).toBe(150);
      expect(subscriptionPriceCents("plus", "yearly")).toBe(1800);
      expect(subscriptionPriceCents("pro", "monthly")).toBe(300);
      expect(subscriptionPriceCents("pro", "yearly")).toBe(3600);
      expect(subscriptionPriceCents("vip", "monthly")).toBe(450);
      expect(subscriptionPriceCents("vip", "yearly")).toBe(5400);
      expect(subscriptionPriceCents("4k", "monthly")).toBe(60);
      expect(subscriptionPriceCents("8k", "monthly")).toBe(90);

      expect(
        venmoPurchaseDetails({ purpose: "plan", planId: "pro", billing: "yearly" }),
      ).toMatchObject({
        cents: 3600,
        itemId: "pro:yearly",
        billing: "yearly",
        metadata: { weekendSale: true },
      });
    }
  });
});
