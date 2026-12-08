import { describe, expect, it } from "vitest";
import { canKeepOfflineSong, PLUS_OFFLINE_SONGS, serializeMusicDownload } from "@/lib/offlineMusicLimit";

describe("Plus music allowance", () => {
  it("allows 20 songs but refuses the 21st", () => {
    expect(PLUS_OFFLINE_SONGS).toBe(20);
    expect(canKeepOfflineSong(19, false, PLUS_OFFLINE_SONGS)).toBe(true);
    expect(canKeepOfflineSong(20, false, PLUS_OFFLINE_SONGS)).toBe(false);
  });
  it("allows replacement without deleting an existing library on downgrade", () => {
    expect(canKeepOfflineSong(25, true, 20)).toBe(true);
    expect(canKeepOfflineSong(25, false, 20)).toBe(false);
  });
  it("allows Pro's 50th song but refuses the 51st, preserving replacements", () => {
    expect(canKeepOfflineSong(49, false, 50)).toBe(true);
    expect(canKeepOfflineSong(50, false, 50)).toBe(false);
    expect(canKeepOfflineSong(50, true, 50)).toBe(true);
  });
  it("serializes concurrent downloads so only one can take the last slot", async () => {
    let count = 19;
    const action = () => serializeMusicDownload(async () => {
      const allowed = canKeepOfflineSong(count, false, 20);
      await Promise.resolve();
      if (allowed) count++;
      return allowed;
    });
    expect(await Promise.all([action(), action()])).toEqual([true, false]);
    expect(count).toBe(20);
  });
});