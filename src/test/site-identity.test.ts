import { describe, expect, it } from "vitest";
import { publicUrl } from "@/lib/siteIdentity";

describe("public sharing destinations", () => {
  it("sends short-video shares to the public domain", () => {
    expect(publicUrl("/v/clip-123")).toBe("https://coolerloop.app/v/clip-123");
  });
  it("sends full-video shares to the public watch page", () => {
    expect(publicUrl("/watch/video-123")).toBe("https://coolerloop.app/watch/video-123");
  });
  it("rejects external destinations", () => {
    expect(() => publicUrl("//untrusted.example/video")).toThrow();
    expect(() => publicUrl("https://untrusted.example/video")).toThrow();
  });
});
