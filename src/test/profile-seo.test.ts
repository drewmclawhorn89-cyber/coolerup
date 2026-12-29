import { describe, expect, it, vi } from "vitest";
import { profileSearchHead, publicProfileQuery } from "@/lib/profileSeo";

describe("public profile search privacy", () => {
  it("requires completed, public, visible, unbanned profiles", () => {
    const query = { eq: vi.fn() };
    query.eq.mockReturnValue(query);
    publicProfileQuery(query, "creator");
    expect(query.eq.mock.calls).toEqual([
      ["handle", "creator"], ["onboarding_complete", true],
      ["is_private", false], ["hidden", false], ["is_banned", false],
    ]);
  });
  it("keeps unavailable or nonpublic profiles out of indexing", () => {
    expect(profileSearchHead("private", null).meta).toContainEqual({ name: "robots", content: "noindex, follow" });
  });
  it("allows indexing only when the public query returned a profile", () => {
    const head = profileSearchHead("creator", { handle: "creator", display_name: "Creator", bio: null });
    expect(head.meta).toContainEqual({ name: "robots", content: "index, follow" });
    expect(head.links).toEqual([{ rel: "canonical", href: "https://coolerup.lovable.app/u/creator" }]);
  });
});