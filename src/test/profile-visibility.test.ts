import { describe, expect, it } from "vitest";
import { canSeeProfileSection, PROFILE_SECTIONS, readProfileVisibility } from "@/lib/profileVisibility";

describe("profile section visibility", () => {
  for (const { key } of PROFILE_SECTIONS) {
    it(`hides private ${key} from visitors, but not its owner`, () => {
      expect(canSeeProfileSection({ [key]: "private" }, key, false)).toBe(false);
      expect(canSeeProfileSection({ [key]: "private" }, key, true)).toBe(true);
      expect(canSeeProfileSection({ [key]: "public" }, key, false)).toBe(true);
    });
  }
  it("keeps unchanged profiles public", () => {
    expect(canSeeProfileSection(null, "videos", false)).toBe(true);
    expect(canSeeProfileSection({}, "gifs", false)).toBe(true);
  });
  it("ignores invalid stored choices", () => {
    expect(readProfileVisibility({ videos: "invalid", gifs: "private", unknown: "private" })).toEqual({ gifs: "private" });
  });
});