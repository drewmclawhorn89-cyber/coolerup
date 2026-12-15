import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS,
  OWNER_SEEDED_FOLLOWERS,
  REQUIRED_FOLLOWERS,
  applyOwnerFollowerFloor,
  creatorSubscriptionFollowerRequirementText,
  followerRequirementText,
  isOwnerHandle,
  meetsCreatorSubscriptionFollowerRequirement,
  meetsFollowerRequirement,
} from "@/lib/followerRequirement";

describe("10,000 follower requirement (account verification)", () => {
  it("keeps verification threshold at 10,000 followers", () => {
    expect(REQUIRED_FOLLOWERS).toBe(10_000);
    expect(followerRequirementText(9_999)).toBe(
      "You need 10,000 followers for this. You have 9,999.",
    );
  });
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

describe("500 follower requirement (Creator subscriptions)", () => {
  it("requires 500 followers for Creator subscriptions", () => {
    expect(CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS).toBe(500);
    expect(creatorSubscriptionFollowerRequirementText(499)).toBe(
      "You need 500 followers for this. You have 499.",
    );
  });
  it("blocks non-admin accounts under 500 followers", () => {
    expect(meetsCreatorSubscriptionFollowerRequirement(499, false)).toBe(false);
  });
  it("allows accounts with 500 followers", () => {
    expect(meetsCreatorSubscriptionFollowerRequirement(500, false)).toBe(true);
  });
  it("lets the admin through", () => {
    expect(meetsCreatorSubscriptionFollowerRequirement(0, true)).toBe(true);
  });
});

describe("@drewmclawhorn3 >10k follower baseline", () => {
  it("identifies @drewmclawhorn3 case-insensitively and ignores other handles", () => {
    expect(isOwnerHandle("drewmclawhorn3")).toBe(true);
    expect(isOwnerHandle("@DrewMcLawhorn3")).toBe(true);
    expect(isOwnerHandle("someone_else")).toBe(false);
  });

  it("ensures @drewmclawhorn3 starts over 10,000 followers without double counting higher totals", () => {
    expect(OWNER_SEEDED_FOLLOWERS).toBeGreaterThan(10_000);
    expect(applyOwnerFollowerFloor("drewmclawhorn3", 0)).toBe(OWNER_SEEDED_FOLLOWERS);
    expect(applyOwnerFollowerFloor("@drewmclawhorn3", 42)).toBe(OWNER_SEEDED_FOLLOWERS);
    expect(applyOwnerFollowerFloor("drewmclawhorn3", 12_345)).toBe(12_345);
    expect(applyOwnerFollowerFloor("otheruser", 42)).toBe(42);
  });

  it("ships idempotent Supabase and Drizzle migrations seeding >=10,250 followers for drewmclawhorn3", () => {
    for (const rel of [
      "supabase/migrations/20261347000000_owner_10k_followers.sql",
      "drizzle/migrations/0061_owner_10k_followers.sql",
    ]) {
      const sql = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(sql).toContain("drewmclawhorn3");
      expect(sql).toContain("10250");
      expect(sql).toContain("public.follows");
    }
  });
});
