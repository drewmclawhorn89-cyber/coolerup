import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  hasLocalModeEnded,
  isLocalModeAvailable,
  isLocalModeSunsetReached,
  useLocalModeAvailable,
} from "@/lib/localModeSunset";

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("Local mode is permanently off", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("reports Local mode unavailable regardless of date", () => {
    expect(isLocalModeAvailable()).toBe(false);
    expect(isLocalModeAvailable(new Date(2026, 11, 31, 18, 0, 0))).toBe(false);
    expect(isLocalModeAvailable(new Date(2027, 0, 1, 10, 25, 0))).toBe(false);
    expect(isLocalModeAvailable(new Date(2027, 0, 5, 0, 0, 0))).toBe(false);
    expect(hasLocalModeEnded()).toBe(true);
    expect(isLocalModeSunsetReached()).toBe(true);
  });

  it("returns false from useLocalModeAvailable", () => {
    const { result } = renderHook(() => useLocalModeAvailable());
    expect(result.current).toBe(false);
  });

  it("gates /local route, Home More menu, and root fallback links behind useLocalModeAvailable", () => {
    const localRoute = read("src/routes/local.tsx");
    expect(localRoute).toContain("useLocalModeAvailable");
    expect(localRoute).toContain("Local mode has ended");

    const indexRoute = read("src/routes/index.tsx");
    expect(indexRoute).toContain("useLocalModeAvailable");
    expect(indexRoute).toContain("localModeAvailable");

    const rootRoute = read("src/routes/__root.tsx");
    expect(rootRoute).toContain("useLocalModeAvailable");
  });
});
