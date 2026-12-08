import { describe, expect, it } from "vitest";
import { aiMessageAllowance } from "@/lib/aiMessageLimits";

describe("AI message limits", () => {
  const now = new Date("2026-12-08T22:26:00Z");
  it("free accounts keep 20 per UTC day", () => {
    expect(aiMessageAllowance(null, now)).toEqual({ limit: 20, period: "day", startsAt: "2026-12-08T00:00:00.000Z" });
  });
  it.each([["plus", 100], ["pro", 200], ["vip", 300], ["all", 300]] as const)("%s gets %i per UTC calendar month", (plan, limit) => {
    expect(aiMessageAllowance(plan, now)).toEqual({ limit, period: "month", startsAt: "2026-12-01T00:00:00.000Z" });
    expect(aiMessageAllowance(plan, new Date("2026-12-09T12:00:00Z")).startsAt).toBe("2026-12-01T00:00:00.000Z");
  });
  it("resets monthly allowance at the start of the next year", () => {
    expect(aiMessageAllowance("plus", new Date("2027-01-01T00:00:00Z")).startsAt).toBe("2027-01-01T00:00:00.000Z");
  });
  it("uses UTC even when the local date has crossed into another month", () => {
    expect(aiMessageAllowance("vip", new Date("2027-01-01T01:00:00+02:00")).startsAt).toBe("2026-12-01T00:00:00.000Z");
  });
  it("unknown plans keep the free daily allowance", () => {
    expect(aiMessageAllowance("unknown", now)).toEqual({ limit: 20, period: "day", startsAt: "2026-12-08T00:00:00.000Z" });
  });
});
