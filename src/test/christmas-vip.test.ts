import { describe, expect, it } from "vitest";

import {
  CHRISTMAS_VIP_CODE,
  christmasVipOpenYear,
  christmasVipWindow,
  isChristmasVipOver,
  isChristmasVipWindow,
} from "@/lib/christmas-vip";

/**
 * The Christmas Day VIP drop is date-gated on the client and enforced in the
 * database. These tests pin the client window so a timezone slip or an
 * off-by-one cannot quietly open the drop early or close it on Christmas.
 */
describe("Christmas Day VIP window", () => {
  it("is shut the day before", () => {
    expect(isChristmasVipWindow(new Date("2026-12-24T23:59:59Z"))).toBe(false);
    expect(christmasVipOpenYear(new Date("2026-12-24T23:59:59Z"))).toBeNull();
  });

  it("opens at midnight UTC on Dec 25", () => {
    expect(isChristmasVipWindow(new Date("2026-12-25T00:00:00Z"))).toBe(true);
    expect(christmasVipOpenYear(new Date("2026-12-25T00:00:00Z"))).toBe(2026);
  });

  it("stays open all of Christmas Day and the 26th", () => {
    expect(isChristmasVipWindow(new Date("2026-12-25T12:00:00Z"))).toBe(true);
    expect(isChristmasVipWindow(new Date("2026-12-26T23:59:59Z"))).toBe(true);
  });

  it("closes at midnight UTC on Dec 27", () => {
    expect(isChristmasVipWindow(new Date("2026-12-27T00:00:00Z"))).toBe(false);
    expect(isChristmasVipOver(new Date("2026-12-27T00:00:00Z"))).toBe(true);
  });

  it("is not over before it opens", () => {
    expect(isChristmasVipOver(new Date("2026-12-01T00:00:00Z"))).toBe(false);
  });

  it("covers Christmas in every US timezone", () => {
    // 8pm Christmas Eve in Hawaii is already Dec 25 UTC.
    expect(isChristmasVipWindow(new Date("2026-12-25T06:00:00Z"))).toBe(true);
    // 11:59pm Christmas Day in Hawaii is still inside the window.
    expect(isChristmasVipWindow(new Date("2026-12-26T09:59:00Z"))).toBe(true);
  });

  it("builds a two-day window", () => {
    const { opensAt, closesAt } = christmasVipWindow(2026);
    expect(opensAt.toISOString()).toBe("2026-12-25T00:00:00.000Z");
    expect(closesAt.toISOString()).toBe("2026-12-27T00:00:00.000Z");
  });

  it("names the seeded code", () => {
    expect(CHRISTMAS_VIP_CODE).toBe("CHRISTMAS-VIP-2026");
  });
});
