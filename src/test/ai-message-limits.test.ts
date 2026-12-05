import { describe, expect, it } from "vitest";
import { aiDailyLimit } from "@/lib/aiMessageLimits";

describe("AI daily message limits", () => {
  it("free accounts get 20", () => expect(aiDailyLimit(null)).toBe(20));
  it("Plus gets 100", () => expect(aiDailyLimit("plus")).toBe(100));
  it("Pro gets 200", () => expect(aiDailyLimit("pro")).toBe(200));
  it("VIP gets 300", () => expect(aiDailyLimit("vip")).toBe(300));
});
