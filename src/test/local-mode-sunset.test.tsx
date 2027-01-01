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

describe("Local mode is enabled", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("reports Local mode available across dates", () => {
    expect(isLocalModeAvailable()).toBe(true);
    expect(isLocalModeAvailable(new Date(2027, 0, 1, 12, 4, 0))).toBe(true);
    expect(isLocalModeAvailable(new Date(2027, 0, 5, 0, 0, 0))).toBe(true);
    expect(hasLocalModeEnded()).toBe(false);
    expect(isLocalModeSunsetReached()).toBe(false);
  });

  it("returns true from useLocalModeAvailable", () => {
    const { result } = renderHook(() => useLocalModeAvailable());
    expect(result.current).toBe(true);
  });

  it("wires /local route, Home More menu, and root fallback links to useLocalModeAvailable", () => {
    const localRoute = read("src/routes/local.tsx");
    expect(localRoute).toContain("useLocalModeAvailable");
    expect(localRoute).toContain("LocalPageActive");

    const indexRoute = read("src/routes/index.tsx");
    expect(indexRoute).toContain("useLocalModeAvailable");
    expect(indexRoute).toContain("localModeAvailable");
    expect(indexRoute).toContain('label: "Local mode"');

    const rootRoute = read("src/routes/__root.tsx");
    expect(rootRoute).toContain("useLocalModeAvailable");
    expect(rootRoute).toContain('to="/local"');
  });
});
