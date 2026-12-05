import { describe, expect, it } from "vitest";
import { appPaywallAllows } from "@/lib/appPaywall";

describe("app paywall", () => {
  it("blocks the feed without a plan", () => {
    expect(appPaywallAllows({ pathname: "/", isAdmin: false, plan: null })).toBe(false);
    expect(appPaywallAllows({ pathname: "/watch/abc", isAdmin: false, plan: null })).toBe(false);
  });
  it("lets subscribers watch", () => {
    expect(appPaywallAllows({ pathname: "/", isAdmin: false, plan: "plus" })).toBe(true);
  });
  it("keeps the plans page open so people can pay", () => {
    expect(appPaywallAllows({ pathname: "/paywall", isAdmin: false, plan: null })).toBe(true);
  });
  it("lets the admin in", () => {
    expect(appPaywallAllows({ pathname: "/", isAdmin: true, plan: null })).toBe(true);
  });
});
