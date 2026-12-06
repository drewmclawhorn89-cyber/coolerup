/**
 * Coolerup Christmas update.
 *
 * Everything Christmas is gated behind `isChristmasMode()`, which is a plain
 * date check — no flag, no database row, no admin toggle. The window is
 * Nov 15 2026 00:00 through Jan 1 2027 23:59:59 local time, so the update turns
 * itself on and off on its own:
 *
 *   Nov 1  -> off (normal coolerup.)
 *   Nov 15 -> Santa hat, snow, lights, Christmas camera filters, gifts, sounds
 *   Jan 1  -> off again, back to normal coolerup.
 *
 * Keep this file free of React APIs at module scope so it can be imported from
 * anywhere (components, tests, scripts). The hook lives at the bottom.
 */
import { useEffect, useState } from "react";

import { CHRISTMAS_TEST_EVENT, isChristmasTestMode } from "@/lib/christmas-test";

/** First moment the update is live. */
export const CHRISTMAS_START_ISO = "2026-11-15T00:00:00";
/** Last moment the update is live. */
export const CHRISTMAS_END_ISO = "2027-01-01T23:59:59";

export const CHRISTMAS_START = new Date(CHRISTMAS_START_ISO);
export const CHRISTMAS_END = new Date(CHRISTMAS_END_ISO);

/**
 * The single source of truth for the Christmas update.
 *
 * Dates are intentionally local-time `new Date("YYYY-MM-DDTHH:mm:ss")` strings
 * (not UTC) so the update flips at midnight where the user actually is.
 */
/**
 * Pure date-window check (safe across SSR/client without reading localStorage).
 *
 * The window repeats every year — Nov 15 through Jan 1 — so the Christmas
 * update and the Dec 25 live stage come back on their own without a deploy.
 * The 2026/2027 constants above are the first occurrence, kept for tests and
 * for anything that needs a fixed reference date.
 */
function isChristmasDateActive(now: Date = new Date()): boolean {
  const year = now.getFullYear();
  const startThisYear = new Date(year, 10, 15, 0, 0, 0, 0); // Nov 15
  const endThisYear = new Date(year + 1, 0, 1, 23, 59, 59, 999); // Jan 1 next year
  if (now >= startThisYear) return now <= endThisYear;
  // January: still inside last year's window.
  return now <= new Date(year, 0, 1, 23, 59, 59, 999);
}

export const isChristmasMode = () => {
  // The owner can force the update on from Settings to preview it off-season.
  if (isChristmasTestMode()) return true;
  return isChristmasDateActive();
};

/** Nov 1 of the given year: the earliest the Christmas strip appears. */
function christmasSeasonStart(year: number): Date {
  return new Date(year, 10, 1, 0, 0, 0, 0);
}

/** Nov 15 of the given year: the update itself goes live. */
function christmasUpdateLaunch(year: number): Date {
  return new Date(year, 10, 15, 0, 0, 0, 0);
}

/**
 * True while the pre-launch countdown banner should be visible.
 *
 * This repeats every year with no terminal date: the strip appears on Nov 1,
 * counts down to Nov 15, and then hands over to the Christmas Live states. It
 * is deliberately year-relative so the countdown comes back in 2027, 2028 and
 * every year after, instead of stopping once the first season ends.
 */
export function isChristmasCountdownVisible(now: Date = new Date()): boolean {
  const year = now.getFullYear();
  if (now >= christmasUpdateLaunch(year)) return false;
  return now >= christmasSeasonStart(year);
}

/** Whole days until the update starts (0 once it's live). Handy for banners. */
export function daysUntilChristmas(from: Date = new Date()): number {
  if (isChristmasDateActive(from)) return 0;
  const year = from.getFullYear();
  let launch = christmasUpdateLaunch(year);
  if (from >= launch) launch = christmasUpdateLaunch(year + 1);
  return Math.ceil((launch.getTime() - from.getTime()) / 86_400_000);
}

/**
 * React binding for `isChristmasMode()`.
 *
 * Re-checks at most once a minute and immediately when the tab becomes visible
 * again, so an app left open overnight flips on Nov 15 and off on Jan 1 without
 * a reload.
 */
export function useChristmasMode(): boolean {
  const [on, setOn] = useState<boolean>(() => isChristmasDateActive());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      setOn(isChristmasMode());
      timer = setTimeout(tick, 60_000);
    };

    setOn(isChristmasMode());
    timer = setTimeout(tick, 60_000);

    const onVisible = () => {
      if (document.visibilityState === "visible") setOn(isChristmasMode());
    };
    document.addEventListener("visibilitychange", onVisible);
    // The owner's test switch flips the update instantly, without waiting for
    // the next minute tick.
    window.addEventListener(CHRISTMAS_TEST_EVENT, onVisible);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(CHRISTMAS_TEST_EVENT, onVisible);
    };
  }, []);

  return on;
}

/** Virtual gifts for the 🎁 button next to Share. Free to send, just for fun. */
export type ChristmasGift = {
  id: string;
  name: string;
  emoji: string;
  blurb: string;
};

export const CHRISTMAS_GIFTS: ChristmasGift[] = [
  { id: "gift-box", name: "Gift box", emoji: "🎁", blurb: "The classic. Wrapped and ready." },
  { id: "candy-cane", name: "Candy cane", emoji: "🍬", blurb: "Sweet, striped, slightly sticky." },
  { id: "hot-cocoa", name: "Hot cocoa", emoji: "☕", blurb: "Marshmallows included." },
  { id: "snow-globe", name: "Snow globe", emoji: "🔮", blurb: "Shake it for instant snow." },
  {
    id: "christmas-tree",
    name: "Christmas tree",
    emoji: "🎄",
    blurb: "Lights not included. Or are they?",
  },
  { id: "snowman", name: "Snowman", emoji: "⛄", blurb: "He'll melt for you." },
  { id: "star", name: "Star", emoji: "⭐", blurb: "Put it on top of their tree." },
  {
    id: "sleigh",
    name: "Sleigh ride",
    emoji: "🛷",
    blurb: "One ride, no reindeer licence needed.",
  },
];

export function getChristmasGift(id: string): ChristmasGift | null {
  return CHRISTMAS_GIFTS.find((g) => g.id === id) ?? null;
}

/**
 * The 10 Christmas sounds seeded into `public.sounds` by
 * `supabase/migrations/20261103000000_christmas_sounds.sql`.
 *
 * All ten are public-domain carols, synthesised into short loops by
 * `scripts/generate-christmas-sounds.py` and served from
 * `/sounds/christmas/*.mp3`. Nothing here is a commercial recording, so
 * "Use this sound" stays copyright-safe like the rest of the sound library.
 */
export type ChristmasSoundSeed = {
  /** File name (without extension) under public/sounds/christmas. */
  slug: string;
  title: string;
  creator: string;
};

export const CHRISTMAS_SOUND_CREATOR = "coolerup";

export const CHRISTMAS_SOUNDS: ChristmasSoundSeed[] = [
  { slug: "jingle-bells", title: "Christmas - Jingle Bells", creator: CHRISTMAS_SOUND_CREATOR },
  {
    slug: "we-wish-you-a-merry-christmas",
    title: "Christmas - We Wish You a Merry Christmas",
    creator: CHRISTMAS_SOUND_CREATOR,
  },
  { slug: "deck-the-halls", title: "Christmas - Deck the Halls", creator: CHRISTMAS_SOUND_CREATOR },
  { slug: "silent-night", title: "Christmas - Silent Night", creator: CHRISTMAS_SOUND_CREATOR },
  {
    slug: "o-christmas-tree",
    title: "Christmas - O Christmas Tree",
    creator: CHRISTMAS_SOUND_CREATOR,
  },
  {
    slug: "joy-to-the-world",
    title: "Christmas - Joy to the World",
    creator: CHRISTMAS_SOUND_CREATOR,
  },
  { slug: "the-first-noel", title: "Christmas - The First Noel", creator: CHRISTMAS_SOUND_CREATOR },
  {
    slug: "away-in-a-manger",
    title: "Christmas - Away in a Manger",
    creator: CHRISTMAS_SOUND_CREATOR,
  },
  {
    slug: "hark-the-herald-angels-sing",
    title: "Christmas - Hark! The Herald Angels Sing",
    creator: CHRISTMAS_SOUND_CREATOR,
  },
  {
    slug: "o-come-all-ye-faithful",
    title: "Christmas - O Come, All Ye Faithful",
    creator: CHRISTMAS_SOUND_CREATOR,
  },
];

/** Public URL for a seeded Christmas sound. */
export function christmasSoundUrl(slug: string): string {
  return `/sounds/christmas/${slug}.mp3`;
}
