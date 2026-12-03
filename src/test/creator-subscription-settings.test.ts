import { describe, expect, it } from "vitest";
import { creatorOfferAvailable, parseCreatorMonthlyPrice } from "@/lib/creatorSubscriptionSettings";

describe("creator subscription offers", () => {
  it("keeps a creator's chosen monthly price in cents", () => {
    expect(parseCreatorMonthlyPrice("7.25")).toBe(725);
    expect(parseCreatorMonthlyPrice("12")).toBe(1200);
    expect(parseCreatorMonthlyPrice("0.50")).toBe(50);
  });
  it("rejects invalid prices instead of enabling a free or malformed offer", () => {
    for (const value of ["", "0", "-5", "0.49", "5.999", "5e2", "abc", "10000"]) {
      expect(parseCreatorMonthlyPrice(value)).toBeNull();
    }
  });
  it("shows an offer only after the creator turns it on with a price", () => {
    expect(creatorOfferAvailable({ enabled: true, monthly_price_cents: 725 })).toBe(true);
    expect(creatorOfferAvailable({ enabled: false, monthly_price_cents: 725 })).toBe(false);
    expect(creatorOfferAvailable({ enabled: true, monthly_price_cents: null })).toBe(false);
    expect(creatorOfferAvailable(null)).toBe(false);
  });
});