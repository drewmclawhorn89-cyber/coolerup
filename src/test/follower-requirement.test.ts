import { describe, expect, it } from "vitest";
import {
  CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS,
  REQUIRED_FOLLOWERS,
  creatorSubscriptionFollowerRequirementText,
  followerRequirementText,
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
