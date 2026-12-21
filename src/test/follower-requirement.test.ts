import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS,
  MARKETPLACE_REQUIRED_FOLLOWERS,
  REQUIRED_FOLLOWERS,
  creatorSubscriptionFollowerRequirementText,
  followerRequirementText,
  marketplaceFollowerRequirementText,
  meetsCreatorSubscriptionFollowerRequirement,
  meetsFollowerRequirement,
  normalizeFollowerCount,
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

describe("100 follower requirement (Marketplace)", () => {
  it("requires 100 followers for Marketplace access", () => {
    expect(MARKETPLACE_REQUIRED_FOLLOWERS).toBe(100);
    expect(meetsFollowerRequirement(99, false, MARKETPLACE_REQUIRED_FOLLOWERS)).toBe(false);
    expect(meetsFollowerRequirement(100, false, MARKETPLACE_REQUIRED_FOLLOWERS)).toBe(true);
    expect(marketplaceFollowerRequirementText(99)).toBe(
      "You need 100 followers for this. You have 99.",
    );
  });

  it("keeps the Supabase and Drizzle Marketplace policies aligned", () => {
    const drizzle = fs.readFileSync(
      path.resolve(process.cwd(), "drizzle/migrations/0067_marketplace_100_followers.sql"),
      "utf8",
    );
    const supabase = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20261353000000_marketplace_100_followers.sql",
      ),
      "utf8",
    );
    expect(supabase).toBe(drizzle);
    expect(drizzle).toContain("follower_count((SELECT auth.uid()))) >= 100");
    expect(drizzle).toContain("FOR SELECT");
    expect(drizzle).toContain("FOR INSERT");
  });
});

describe("real follower counts", () => {
  it("uses the actual count without adding an owner-specific baseline", () => {
    expect(normalizeFollowerCount(42)).toBe(42);
    expect(normalizeFollowerCount(0)).toBe(0);
    expect(normalizeFollowerCount(12_345)).toBe(12_345);
    expect(normalizeFollowerCount(-5)).toBe(0);
  });

  it("removes only the seeded owner followers and keeps migration copies aligned", () => {
    const drizzle = fs.readFileSync(
      path.resolve(process.cwd(), "drizzle/migrations/0068_restore_owner_real_follower_count.sql"),
      "utf8",
    );
    const supabase = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "supabase/migrations/20261354000000_restore_owner_real_follower_count.sql",
      ),
      "utf8",
    );
    expect(supabase).toBe(drizzle);
    expect(drizzle).toContain("follower_id IS NULL");
    expect(drizzle).toContain("coolerup_fan_[0-9]{5}");
    expect(drizzle).toContain("2026-10-01 00:00:00+00");
  });
});
