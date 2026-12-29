import { describe, expect, it } from "vitest";
import { profileShareUrl, publicUrl } from "@/lib/siteIdentity";

describe("public sharing destinations", () => {
  it("sends short-video shares to the public domain", () => {
    expect(publicUrl("/v/clip-123")).toBe("https://coolerup.lovable.app/v/clip-123");
  });
  it("sends full-video shares to the public watch page", () => {
    expect(publicUrl("/watch/video-123")).toBe("https://coolerup.lovable.app/watch/video-123");
  });
  it("builds copyable Coolerup profile URLs on the public domain", () => {
    expect(profileShareUrl("alice")).toBe("https://coolerup.lovable.app/u/alice");
    expect(profileShareUrl(" @drew.creator ")).toBe("https://coolerup.lovable.app/u/drew.creator");
    expect(profileShareUrl("")).toBe("https://coolerup.lovable.app/");
  });
  it("rejects external destinations", () => {
    expect(() => publicUrl("//untrusted.example/video")).toThrow();
    expect(() => publicUrl("https://untrusted.example/video")).toThrow();
  });
});
