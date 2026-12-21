import { describe, expect, it } from "vitest";
import { PLANS } from "@/lib/plans";
import {
  SUBSCRIPTION_GIFT_CARDS,
  SUBSCRIPTION_GIFT_MONTHS,
  isCoolerupSubGiftOrder,
  isSubscriptionGiftMonths,
  subscriptionGiftCardById,
  subscriptionGiftCardByPlanId,
  subscriptionGiftDurationLabel,
  subscriptionGiftPriceCents,
} from "@/lib/subscriptionGiftCards";
import { generateCoolerupGiftCode } from "@/lib/subscriptionGiftCards.functions";

const EXPECTED_CODE_PLAN = {
  plus: "basic",
  pro: "pro",
  vip: "premium",
} as const;

describe("Coolerup Subscription Gift Cards catalog", () => {
  it("exposes Plus, Pro, and VIP cards aligned with PLANS and subscription_codes plans", () => {
    expect(SUBSCRIPTION_GIFT_CARDS.map((c) => c.planId)).toEqual(["plus", "pro", "vip"]);

    for (const card of SUBSCRIPTION_GIFT_CARDS) {
      const plan = PLANS.find((p) => p.id === card.planId);
      expect(plan).toBeDefined();
      expect(card.monthlyPriceUsd).toBe(plan!.price);
      expect(card.codePlan).toBe(EXPECTED_CODE_PLAN[card.planId]);
      expect(subscriptionGiftCardById(card.id)?.planId).toBe(card.planId);
      expect(subscriptionGiftCardByPlanId(card.planId)?.id).toBe(card.id);
      expect(isCoolerupSubGiftOrder(card.id)).toBe(true);
    }

    expect(isCoolerupSubGiftOrder("visa-prepaid")).toBe(false);
  });

  it.each([
    ["plus", 500, 1500, 6000],
    ["pro", 1000, 3000, 12000],
    ["vip", 1500, 4500, 18000],
  ] as const)(
    "computes exact %s prices in cents for 1, 3, and 12 months",
    (plan, one, three, twelve) => {
      expect(subscriptionGiftPriceCents(plan, 1)).toBe(one);
      expect(subscriptionGiftPriceCents(plan, 3)).toBe(three);
      expect(subscriptionGiftPriceCents(plan, 12)).toBe(twelve);
    },
  );

  it("rejects invalid plans or unsupported month durations", () => {
    expect(subscriptionGiftPriceCents("all", 1)).toBeNull();
    expect(subscriptionGiftPriceCents("free", 1)).toBeNull();
    expect(subscriptionGiftPriceCents("plus", 0)).toBeNull();
    expect(subscriptionGiftPriceCents("plus", 2)).toBeNull();
    expect(subscriptionGiftPriceCents("plus", 6)).toBeNull();
    expect(subscriptionGiftPriceCents("pro", -1)).toBeNull();
    expect(subscriptionGiftPriceCents("vip", 1.5)).toBeNull();
    expect(subscriptionGiftPriceCents("vip", Number.NaN)).toBeNull();

    for (const m of SUBSCRIPTION_GIFT_MONTHS) {
      expect(isSubscriptionGiftMonths(m)).toBe(true);
    }
    expect(isSubscriptionGiftMonths(2)).toBe(false);
    expect(isSubscriptionGiftMonths("1")).toBe(false);
  });

  it("formats duration labels cleanly", () => {
    expect(subscriptionGiftDurationLabel(1)).toBe("1 Month");
    expect(subscriptionGiftDurationLabel(3)).toBe("3 Months");
    expect(subscriptionGiftDurationLabel(12)).toBe("12 Months");
  });

  it("generates unambiguous, unique single-use Coolerup subscription codes", () => {
    const seen = new Set<string>();
    for (const planId of ["plus", "pro", "vip"] as const) {
      for (let i = 0; i < 20; i++) {
        const code = generateCoolerupGiftCode(planId);
        expect(code).toMatch(
          new RegExp(`^COOL-${planId.toUpperCase()}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$`),
        );
        expect(seen.has(code)).toBe(false);
        seen.add(code);
      }
    }
  });
});
