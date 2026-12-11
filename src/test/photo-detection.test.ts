import { describe, expect, it } from "vitest";
import { isImageUrl } from "@/lib/loop";

/**
 * Photos must be rendered as <img>, never as <video>. iPhones upload HEIC/HEIF
 * by default, so a missing extension here turns a still photo into a <video>
 * element that no browser can decode — the card then shows nothing at all
 * instead of the picture.
 */
describe("isImageUrl", () => {
  it("detects the common web photo formats", () => {
    for (const url of [
      "storage:abc/photo.jpg",
      "storage:abc/photo.jpeg",
      "storage:abc/photo.JPG",
      "storage:abc/photo.png",
      "storage:abc/photo.webp",
      "storage:abc/photo.gif",
      "storage:abc/photo.avif",
      "https://cdn.example.com/a/b/pic.jpeg?token=1",
      "https://cdn.example.com/a/b/pic.webp#frag",
    ]) {
      expect(isImageUrl(url), url).toBe(true);
    }
  });

  it("detects iPhone photo formats", () => {
    for (const url of [
      "storage:59bc1aa0-6526-4b17-97de-dfed5f6001e5.heic",
      "storage:ba1a90a2/4989fe8b-b054-45d4-ab18-20d240163dee.heic",
      "storage:abc/photo.HEIF",
      "storage:abc/photo.bmp",
      "storage:abc/photo.tif",
      "storage:abc/photo.tiff",
      "storage:abc/photo.jfif",
      "storage:abc/photo.apng",
    ]) {
      expect(isImageUrl(url), url).toBe(true);
    }
  });

  it("never treats a video as a photo", () => {
    for (const url of [
      "storage:abc/clip.mp4",
      "storage:abc/clip.MP4",
      "storage:abc/clip.mov",
      "storage:abc/clip.webm",
      "https://cdn.example.com/clip.mp4?token=1",
      "storage:abc/clip",
      "",
    ]) {
      expect(isImageUrl(url), url).toBe(false);
    }
  });

  it("does not match an extension that only appears mid-path", () => {
    expect(isImageUrl("storage:abc/photo.jpg/clip.mp4")).toBe(false);
  });
});
