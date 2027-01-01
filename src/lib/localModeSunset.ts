/**
 * Permanent sunset for Local mode (/local).
 *
 * Local mode stays available through January 4, 2027 23:59:59.999 local time,
 * permanently turns off on January 5, 2027 at 00:00:00 (01/05/27), and never
 * comes back. Once triggered in a browser (outside owner test-clock previews),
 * a device latch also keeps it permanently off even if the system clock moves
 * backwards.
 */
import { useEffect, useState } from "react";

import {
  CHRISTMAS_LIVE_CLOCK_EVENT,
  christmasLiveNow,
  hasChristmasLiveTestClock,
} from "@/lib/christmasLive";

export const LOCAL_MODE_SUNSET_YEAR = 2027;
export const LOCAL_MODE_SUNSET_MONTH = 0; // January (0-indexed)
export const LOCAL_MODE_SUNSET_DAY = 5;
export const LOCAL_MODE_ENDED_KEY = "coolerup-local-mode-ended-v1";

/** Exact local midnight when Local mode permanently turns off (01/05/27 00:00:00). */
export function localModeSunsetAt(): Date {
  return new Date(
    LOCAL_MODE_SUNSET_YEAR,
    LOCAL_MODE_SUNSET_MONTH,
    LOCAL_MODE_SUNSET_DAY,
    0,
    0,
    0,
    0,
  );
}

/** Pure date check: true on or after 01/05/27 00:00:00 local time forever. */
export function isLocalModeSunsetReached(now: Date = christmasLiveNow()): boolean {
  return now.getTime() >= localModeSunsetAt().getTime();
}

function readPermanentLatch(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(LOCAL_MODE_ENDED_KEY) === "1";
  } catch {
    return false;
  }
}

function writePermanentLatch(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_MODE_ENDED_KEY, "1");
  } catch {
    /* ignore blocked storage */
  }
}

/**
 * True once Local mode has permanently ended.
 *
 * When `explicitNow` is supplied (unit tests), evaluates purely against that
 * timestamp without mutating persistent storage. During live execution without a
 * test clock, persists a permanent latch once 01/05/27 is reached so Local mode
 * never comes back.
 */
export function hasLocalModeEnded(explicitNow?: Date): boolean {
  if (explicitNow !== undefined) {
    return isLocalModeSunsetReached(explicitNow);
  }
  if (hasChristmasLiveTestClock()) {
    return isLocalModeSunsetReached(christmasLiveNow());
  }
  if (readPermanentLatch()) {
    return true;
  }
  const ended = isLocalModeSunsetReached(new Date());
  if (ended) {
    writePermanentLatch();
  }
  return ended;
}

/** True only before 01/05/27 00:00:00 (and never once permanently ended). */
export function isLocalModeAvailable(explicitNow?: Date): boolean {
  return !hasLocalModeEnded(explicitNow);
}

/**
 * React hook returning whether Local mode is still available.
 * Automatically flips to false at 01/05/27 00:00:00 and never comes back.
 */
export function useLocalModeAvailable(): boolean {
  const [available, setAvailable] = useState<boolean>(() => isLocalModeAvailable());

  useEffect(() => {
    let timerId: number | null = null;

    const sync = () => {
      const next = isLocalModeAvailable();
      setAvailable((prev) =>
        prev && !next ? false : hasChristmasLiveTestClock() ? next : prev && next,
      );
      return next;
    };

    const scheduleNextCheck = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      if (!sync()) return;
      const msUntil = localModeSunsetAt().getTime() - christmasLiveNow().getTime();
      const delay = Math.min(Math.max(msUntil, 50), 60_000);
      timerId = window.setTimeout(scheduleNextCheck, delay);
    };

    scheduleNextCheck();

    const onWake = () => {
      scheduleNextCheck();
    };
    window.addEventListener(CHRISTMAS_LIVE_CLOCK_EVENT, onWake);
    window.addEventListener("storage", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener(CHRISTMAS_LIVE_CLOCK_EVENT, onWake);
      window.removeEventListener("storage", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, []);

  return available;
}
