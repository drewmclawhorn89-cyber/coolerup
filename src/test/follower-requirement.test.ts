import { describe, expect, it } from "vitest";
import { meetsFollowerRequirement } from "@/lib/followerRequirement";

describe("10,000 follower requirement", () => {
  it("blocks accounts under 10,000 followers", () => {
    expect(meetsFollowerRequirement(9_999, false)).toBe(false);
  });
  it("allows accounts with 10,000 followers", () => {
    expect(meetsFollowerRequirement(10_000, false)).toBe(true);
  });
  it("lets the admin through", () => {
    expect(meetsFollowerRequirement(0, true)).toBe(true);
  });
});
