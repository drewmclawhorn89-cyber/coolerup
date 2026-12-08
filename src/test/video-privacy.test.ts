import { describe, expect, it, vi } from "vitest";

/**
 * Per-video "Private" visibility.
 *
 * The database policy is the authoritative gate, but the client also has to
 * filter so a feed page never renders a card the viewer cannot open, and so the
 * app keeps working on a database where the privacy migration has not run yet.
 */

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: vi.fn(async () => ({ data: { user: null } })) } },
}));

import {
  canViewVideo,
  filterPrivateVideos,
  isPrivateVideo,
  missingPrivateColumn,
  privacyOrFilter,
} from "@/lib/videoPrivacy";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

describe("per-video privacy", () => {
  it("treats a missing or null flag as public so an un-migrated database is unchanged", () => {
    expect(isPrivateVideo({})).toBe(false);
    expect(isPrivateVideo({ is_private: null })).toBe(false);
    expect(isPrivateVideo({ is_private: false })).toBe(false);
    expect(isPrivateVideo({ is_private: true })).toBe(true);
    expect(isPrivateVideo(null)).toBe(false);
  });

  it("shows public posts to everyone, including signed-out visitors", () => {
    expect(canViewVideo({ is_private: false, user_id: OWNER }, null)).toBe(true);
    expect(canViewVideo({ user_id: OWNER }, OTHER)).toBe(true);
  });

  it("shows a private post only to its creator", () => {
    const row = { is_private: true, user_id: OWNER };
    expect(canViewVideo(row, OWNER)).toBe(true);
    expect(canViewVideo(row, OTHER)).toBe(false);
    expect(canViewVideo(row, null)).toBe(false);
    expect(canViewVideo(row, undefined)).toBe(false);
  });

  it("fails closed for a private row with no owner id", () => {
    expect(canViewVideo({ is_private: true, user_id: null }, OTHER)).toBe(false);
  });

  it("builds an or filter that keeps public rows plus the viewer's own private rows", () => {
    expect(privacyOrFilter(null)).toBe("is_private.eq.false,is_private.is.null");
    expect(privacyOrFilter(OWNER)).toBe(
      `is_private.eq.false,is_private.is.null,user_id.eq.${OWNER}`,
    );
  });

  it("drops other people's private rows from a page but keeps the viewer's own", async () => {
    const rows = [
      { id: "public", is_private: false, user_id: OTHER },
      { id: "legacy", user_id: OTHER },
      { id: "mine", is_private: true, user_id: OWNER },
      { id: "theirs", is_private: true, user_id: OTHER },
    ];
    const visible = await filterPrivateVideos(rows, OWNER);
    expect(visible.map((row) => row.id)).toEqual(["public", "legacy", "mine"]);
  });

  it("returns the same array untouched when nothing is private", async () => {
    const rows = [{ id: "a", is_private: false, user_id: OTHER }];
    expect(await filterPrivateVideos(rows, OTHER)).toBe(rows);
  });

  it("recognises a missing-column error so callers can retry without the filter", () => {
    expect(missingPrivateColumn(null)).toBe(false);
    expect(
      missingPrivateColumn({
        message: "column videos.is_private does not exist",
      }),
    ).toBe(true);
    expect(
      missingPrivateColumn({
        message: "Could not find the 'is_private' column of 'videos' in the schema cache",
      }),
    ).toBe(true);
    expect(missingPrivateColumn({ message: "permission denied" })).toBe(false);
  });
});
