import { describe, expect, it } from "vitest";
import { matureWatchStateForId } from "@/lib/matureVideos";

const TODAY = new Date("2026-12-10T12:00:00");

describe("an approved ID only unlocks 18+ when the ID shows an adult", () => {
  it("keeps 18+ locked for an approved 16-17 year old even with an adult birthday typed in", () => {
    expect(matureWatchStateForId("1990-01-01", TODAY, "approved", false)).toEqual({
      allowed: false,
      reason: "underage",
    });
  });
  it("unlocks 18+ for an approved ID that shows an adult", () => {
    expect(matureWatchStateForId("1990-01-01", TODAY, "approved", true)).toEqual({
      allowed: true,
      reason: "ok",
    });
  });
  it("still waits for approval", () => {
    expect(matureWatchStateForId("1990-01-01", TODAY, "pending", false).reason).toBe("pending");
  });
});
