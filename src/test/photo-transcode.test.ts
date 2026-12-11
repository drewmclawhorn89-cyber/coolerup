import { describe, expect, it } from "vitest";
import { toRenderableImageUrl } from "@/lib/loop";

const SIGNED = "https://proj.supabase.co/storage/v1/object/sign/videos";
const PUBLIC = "https://proj.supabase.co/storage/v1/object/public/videos";

describe("toRenderableImageUrl", () => {
  it("routes HEIC and HEIF photos through the image renderer", () => {
    const signed = `${SIGNED}/abc.heic?token=xyz`;
    expect(toRenderableImageUrl(signed, "abc.heic")).toBe(
      "https://proj.supabase.co/storage/v1/render/image/sign/videos/abc.heic?token=xyz",
    );

    const nested = `${SIGNED}/folder/def.HEIF?token=xyz`;
    expect(toRenderableImageUrl(nested, "folder/def.HEIF")).toBe(
      "https://proj.supabase.co/storage/v1/render/image/sign/videos/folder/def.HEIF?token=xyz",
    );
  });

  it("routes other undecodable formats through the renderer", () => {
    for (const path of ["a.tiff", "a.TIF", "a.bmp"]) {
      expect(toRenderableImageUrl(`${SIGNED}/${path}?token=t`, path)).toContain(
        "/render/image/sign/",
      );
    }
  });

  it("also rewrites public object URLs", () => {
    expect(toRenderableImageUrl(`${PUBLIC}/abc.heic`, "abc.heic")).toBe(
      "https://proj.supabase.co/storage/v1/render/image/public/videos/abc.heic",
    );
  });

  it("leaves browser-safe formats on the plain object URL", () => {
    for (const path of ["a.jpg", "a.jpeg", "a.png", "a.webp", "a.gif", "a.avif", "clip.mp4"]) {
      const url = `${SIGNED}/${path}?token=t`;
      expect(toRenderableImageUrl(url, path), path).toBe(url);
    }
  });

  it("is a no-op for empty or unrecognised URLs", () => {
    expect(toRenderableImageUrl("", "a.heic")).toBe("");
    expect(toRenderableImageUrl("https://cdn.example.com/a.heic", "a.heic")).toBe(
      "https://cdn.example.com/a.heic",
    );
  });
});
