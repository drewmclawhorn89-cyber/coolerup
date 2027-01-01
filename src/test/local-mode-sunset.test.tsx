import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasLocalModeEnded,
  isLocalModeAvailable,
  isLocalModeSunsetReached,
  LOCAL_MODE_ENDED_KEY,
  localModeSunsetAt,
  useLocalModeAvailable,
} from "@/lib/localModeSunset";

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("Local mode 01/05/27 permanent sunset", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("stays on through January 4, 2027 23:59:59.999 local time", () => {
    const sunset = localModeSunsetAt();
    expect(sunset.getFullYear()).toBe(2027);
    expect(sunset.getMonth()).toBe(0);
    expect(sunset.getDate()).toBe(5);
    expect(sunset.getHours()).toBe(0);
    expect(sunset.getMinutes()).toBe(0);

    expect(isLocalModeAvailable(new Date(2026, 11, 31, 18, 0, 0))).toBe(true);
    expect(isLocalModeAvailable(new Date(2027, 0, 4, 23, 59, 59, 999))).toBe(true);
    expect(isLocalModeSunsetReached(new Date(2027, 0, 4, 23, 59, 59, 999))).toBe(false);
  });

  it("turns off permanently at 01/05/27 00:00:00 and never comes back in future months or years", () => {
    expect(isLocalModeAvailable(new Date(2027, 0, 5, 0, 0, 0, 0))).toBe(false);
    expect(hasLocalModeEnded(new Date(2027, 0, 5, 0, 0, 0, 0))).toBe(true);

    expect(isLocalModeAvailable(new Date(2027, 5, 15, 12, 0, 0))).toBe(false);
    expect(isLocalModeAvailable(new Date(2028, 0, 1, 0, 0, 0))).toBe(false);
    expect(isLocalModeAvailable(new Date(2032, 11, 31, 23, 59, 59))).toBe(false);
  });

  it("latches permanently in browser storage once 01/05/27 arrives so it never comes back", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 4, 23, 59, 59));
    expect(isLocalModeAvailable()).toBe(true);
    expect(window.localStorage.getItem(LOCAL_MODE_ENDED_KEY)).toBeNull();

    // Advance across midnight to 01/05/27
    vi.setSystemTime(new Date(2027, 0, 5, 0, 0, 1));
    expect(isLocalModeAvailable()).toBe(false);
    expect(window.localStorage.getItem(LOCAL_MODE_ENDED_KEY)).toBe("1");

    // Even if the device clock is set backwards later, Local mode stays off forever
    vi.setSystemTime(new Date(2026, 11, 31, 12, 0, 0));
    expect(isLocalModeAvailable()).toBe(false);
    expect(hasLocalModeEnded()).toBe(true);
  });

  it("turns off live at midnight on 01/05/27 inside useLocalModeAvailable", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 4, 23, 59, 30));

    const { result } = renderHook(() => useLocalModeAvailable());
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(31_000);
    });

    expect(result.current).toBe(false);

    // Turning clock back does not re-enable Local mode
    vi.setSystemTime(new Date(2026, 11, 31, 12, 0, 0));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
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
