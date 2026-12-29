import { describe, expect, it } from "vitest";
import { requiresAccountId, trustedRequestCountry } from "@/lib/accountRegion";

describe("UK-only 16+ account ID requirement", () => {
  it("requires the account check in the UK", () => {
    expect(requiresAccountId(trustedRequestCountry({ cf: { country: "GB" } }))).toBe(true);
  });
  it("does not require the account check in the US", () => {
    expect(requiresAccountId(trustedRequestCountry({ cf: { country: "US" } }))).toBe(false);
  });
  it("does not require the account check in Ireland", () => {
    expect(requiresAccountId(trustedRequestCountry({ cf: { country: "IE" } }))).toBe(false);
  });
  it("does not require the account check when location is unavailable", () => {
    expect(requiresAccountId(trustedRequestCountry({}))).toBe(false);
    expect(requiresAccountId(trustedRequestCountry({ cf: { country: "XX" } }))).toBe(false);
  });
  it("still requires it for a confirmed GB caller", () => {
    expect(requiresAccountId("GB")).toBe(true);
  });
  it("ignores a caller's country header", () => {
    const request = Object.assign(new Request("https://coolerup.lovable.app", {
      headers: { "cf-ipcountry": "US" },
    }), { cf: undefined });
    expect(trustedRequestCountry(request)).toBeNull();
  });
});
