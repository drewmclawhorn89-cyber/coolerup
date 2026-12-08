import { describe, expect, it } from "vitest";
import { canKeepOfflineVideo, offlineVideoLimit } from "@/lib/offlineVideoLimit";

describe("Plus offline videos", () => {
  it("allows 20 saved videos, shared across short and full videos", () => {
    const limit = offlineVideoLimit("plus");
    expect(limit).toBe(20);
    expect(canKeepOfflineVideo(10,9,false,limit)).toBe(true);
    expect(canKeepOfflineVideo(10,10,false,limit)).toBe(false);
    expect(canKeepOfflineVideo(20,0,false,limit)).toBe(false);
    expect(canKeepOfflineVideo(0,20,false,limit)).toBe(false);
  });
  it("allows re-saving and freeing a slot without deleting existing downloads", () => {
    expect(canKeepOfflineVideo(20,0,true,20)).toBe(true);
    expect(canKeepOfflineVideo(19,0,false,20)).toBe(true);
    expect(canKeepOfflineVideo(21,0,false,20)).toBe(false);
  });
  it("preserves Pro's 50-video limit", () => {
    expect(offlineVideoLimit("pro")).toBe(50);
    expect(canKeepOfflineVideo(25,25,false,offlineVideoLimit("pro"))).toBe(false);
  });
  it("VIP has no video count limit across short and full videos", () => {
    expect(offlineVideoLimit("vip")).toBe(Infinity);
    expect(canKeepOfflineVideo(25,25,false,offlineVideoLimit("vip"))).toBe(true);
    expect(canKeepOfflineVideo(1000,1000,false,offlineVideoLimit("vip"))).toBe(true);
  });
});