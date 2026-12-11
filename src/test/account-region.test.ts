import { describe, expect, it } from "vitest";
import { requiresAccountId, trustedRequestCountry } from "@/lib/accountRegion";

describe("worldwide 16+ account ID requirement", () => {
  it("requires ID in the UK", () => {
    expect(requiresAccountId(trustedRequestCountry({ cf: { country: "GB" } }))).toBe(true);
  });
  it("requires account ID in the US", () => {
    expect(requiresAccountId(trustedRequestCountry({ cf: { country: "US" } }))).toBe(true);
  });
  it("requires account ID in Ireland", () => {
    expect(requiresAccountId(trustedRequestCountry({ cf: { country: "IE" } }))).toBe(true);
  });
  it("requires account ID when location is unavailable", () => {
    expect(requiresAccountId(trustedRequestCountry({}))).toBe(true);
    expect(requiresAccountId(trustedRequestCountry({ cf: { country: "XX" } }))).toBe(true);
  });
  it("ignores a caller's country header", () => {
    const request = Object.assign(new Request("https://coolerloop.app", {
      headers: { "cf-ipcountry": "US" },
    }), { cf: undefined });
    expect(trustedRequestCountry(request)).toBeNull();
  });
});