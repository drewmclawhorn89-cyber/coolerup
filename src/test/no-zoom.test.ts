import { describe, expect, it } from "vitest";
import { isZoomShortcut } from "@/lib/noZoom";

describe("zooming is off", () => {
  it("cancels the keyboard zoom shortcuts", () => {
    for (const key of ["+", "=", "-", "_", "0"]) {
      expect(isZoomShortcut({ ctrlKey: true, metaKey: false, key })).toBe(true);
      expect(isZoomShortcut({ ctrlKey: false, metaKey: true, key })).toBe(true);
    }
  });

  it("leaves ordinary typing and other shortcuts alone", () => {
    expect(isZoomShortcut({ ctrlKey: false, metaKey: false, key: "+" })).toBe(false);
    expect(isZoomShortcut({ ctrlKey: true, metaKey: false, key: "c" })).toBe(false);
  });
});
