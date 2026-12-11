import { describe, expect, it } from "vitest";
import { requiresUkAccountId, trustedRequestCountry } from "@/lib/accountRegion";

describe("UK-only 16+ account ID requirement", () => {
  it("requires ID in the UK", () => {
    expect(requiresUkAccountId(trustedRequestCountry({ cf: { country: "GB" } }))).toBe(true);
  });
  it("does not require account ID in the US", () => {
    expect(requiresUkAccountId(trustedRequestCountry({ cf: { country: "US" } }))).toBe(false);
  });
  it("does not require account ID in Ireland", () => {
    expect(requiresUkAccountId(trustedRequestCountry({ cf: { country: "IE" } }))).toBe(false);
  });
  it("does not accept missing location as proof of non-UK access", () => {
    expect(requiresUkAccountId(trustedRequestCountry({}))).toBe(true);
    expect(requiresUkAccountId(trustedRequestCountry({ cf: { country: "XX" } }))).toBe(true);
  });
  it("ignores a caller's country header", () => {
    const request = Object.assign(new Request("https://coolerloop.app", {
      headers: { "cf-ipcountry": "US" },
    }), { cf: undefined });
    expect(trustedRequestCountry(request)).toBeNull();
  });
});