import { beforeEach, describe, expect, it } from "vitest";
import {
  markUserSoundChoice,
  resetUserSoundChoice,
  shouldUnmuteOnFirstTap,
  userChoseSound,
} from "@/lib/soundChoice";

describe("sound on when the app opens", () => {
  beforeEach(() => resetUserSoundChoice());

  it("turns sound on with the first tap when the browser forced a silent start", () => {
    expect(shouldUnmuteOnFirstTap(true, userChoseSound())).toBe(true);
  });

  it("leaves the sound off after the viewer mutes from the share menu", () => {
    markUserSoundChoice();
    expect(shouldUnmuteOnFirstTap(true, userChoseSound())).toBe(false);
  });

  it("does nothing when sound is already on", () => {
    expect(shouldUnmuteOnFirstTap(false, userChoseSound())).toBe(false);
  });
});
