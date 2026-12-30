/**
 * Coolerup New Year's countdown.
 *
 * Pure local-date calculation so it turns itself on and off every year with
 * no deploy, no flag, and no database calls:
 *
 *   Dec 30 00:00:00 -> Dec 31 23:59:59 -> counts down to Jan 1 00:00:00
 *   Jan 1  00:00:00 -> Jan 1  23:59:59 -> celebrates "Happy New Year {year}!"
 *   Jan 2  00:00:00 -> Dec 29 23:59:59 -> hidden (never counts down early)
 *
 * Keep module scope free of React hooks except the clock hook at the bottom.
 */
import { useEffect, useState } from "react";

import { CHRISTMAS_LIVE_CLOCK_EVENT, christmasLiveNow } from "@/lib/christmasLive";

export const NEW_YEARS_START_MONTH = 11; // December
export const NEW_YEARS_START_DAY = 30;

export type NewYearsTimeLeft = {
  targetYear: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** Milliseconds remaining until midnight Jan 1, clamped at zero. */
  ms: number;
};

/** Local time clock, honoring the owner's pinned test clock if one is active. */
export function newYearsNow(): Date {
  return christmasLiveNow();
}

/** Start of the New Year's countdown window for a given December year (Dec 30 00:00:00). */
export function newYearsCountdownStart(year: number): Date {
  return new Date(year, NEW_YEARS_START_MONTH, NEW_YEARS_START_DAY, 0, 0, 0, 0);
}

/** Exact midnight when the given year flips to `year + 1` (Jan 1 00:00:00 of `year + 1`). */
export function newYearsMidnight(year: number): Date {
  return new Date(year + 1, 0, 1, 0, 0, 0, 0);
}

/** True strictly from Dec 30 00:00:00 through Dec 31 23:59:59.999 of any year. */
export function isNewYearsCountdownVisible(now: Date = newYearsNow()): boolean {
  return now.getMonth() === NEW_YEARS_START_MONTH && now.getDate() >= NEW_YEARS_START_DAY;
}

/** True strictly on New Year's Day (Jan 1 00:00:00 through Jan 1 23:59:59.999) of any year. */
export function isNewYearsDay(now: Date = newYearsNow()): boolean {
  return now.getMonth() === 0 && now.getDate() === 1;
}

/**
 * True while the New Year's strip is visible (Dec 30 through Jan 1 every year).
 * Hidden Jan 2 through Dec 29 so no early countdown ever appears.
 */
export function isNewYearsBannerVisible(now: Date = newYearsNow()): boolean {
  return isNewYearsCountdownVisible(now) || isNewYearsDay(now);
}

/** The New Year number being counted down to (or celebrated on Jan 1). */
export function targetNewYear(now: Date = newYearsNow()): number {
  if (isNewYearsDay(now)) return now.getFullYear();
  return now.getFullYear() + 1;
}

/** Split the time until midnight Jan 1 into days / hours / minutes / seconds. */
export function newYearsCountdown(now: Date = newYearsNow()): NewYearsTimeLeft {
  if (isNewYearsDay(now)) {
    return {
      targetYear: now.getFullYear(),
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      ms: 0,
    };
  }
  const year = now.getFullYear();
  const target = newYearsMidnight(year);
  const ms = Math.max(target.getTime() - now.getTime(), 0);
  return {
    targetYear: year + 1,
    days: Math.floor(ms / 86_400_000),
    hours: Math.floor((ms % 86_400_000) / 3_600_000),
    minutes: Math.floor((ms % 3_600_000) / 60_000),
    seconds: Math.floor((ms % 60_000) / 1000),
    ms,
  };
}

/** React clock hook updating once per second and on visibility/test-clock updates. */
export function useNewYearsClock(): Date {
  const [now, setNow] = useState<Date>(() => newYearsNow());

  useEffect(() => {
    const tick = () => setNow(newYearsNow());
    tick();
    const timer = window.setInterval(tick, 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    window.addEventListener(CHRISTMAS_LIVE_CLOCK_EVENT, tick);
    window.addEventListener("storage", tick);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(CHRISTMAS_LIVE_CLOCK_EVENT, tick);
      window.removeEventListener("storage", tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return now;
}
