import { describe, expect, it } from "vitest";
import { paidMembershipActive } from "@/lib/creatorMembership";
describe("paid creator access", () => {
  const now = Date.parse("2026-12-03T00:00:00Z");
  it("keeps canceled membership access through the paid month", () => {
    expect(paidMembershipActive("canceled", "2026-12-31T00:00:00Z", now)).toBe(true);
    expect(paidMembershipActive("canceled", "2026-12-02T00:00:00Z", now)).toBe(false);
  });
  it("does not unlock posts from unpaid or incomplete subscriptions", () => {
    expect(paidMembershipActive("incomplete", "2026-12-31T00:00:00Z", now)).toBe(false);
    expect(paidMembershipActive("unpaid", "2026-12-31T00:00:00Z", now)).toBe(false);
    expect(paidMembershipActive("active", null, now)).toBe(false);
  });
  it("only lets paid current active members and retrying renewals view posts", () => {
    expect(paidMembershipActive("active", "2026-12-31T00:00:00Z", now)).toBe(true);
    expect(paidMembershipActive("past_due", "2026-12-31T00:00:00Z", now)).toBe(true);
    expect(paidMembershipActive("active", "2026-12-02T00:00:00Z", now)).toBe(false);
  });
});
