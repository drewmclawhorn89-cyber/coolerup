/**
 * Coolerup Christmas Live — the Dec 25 stage event.
 *
 * This is the same Christmas the app already ships (see `@/lib/christmas`). It
 * is not a second event and not a second banner: the existing Christmas banner
 * is extended to point at this one event, and the event itself lives in a
 * single database row (`christmas_live_event`, slug `christmas-live`).
 *
 * Everything here is a plain date calculation, so the event comes back on its
 * own every year with no deploy, no flag and no admin action:
 *
 *   Dec 25, 6:00 PM   -> stage opens
 *   Dec 27, 6:00 PM   -> stage closes (48 hours later, Sunday)
 *   Dec 27, 6:00 PM+  -> "See you next Christmas Dec 25, <next year>"
 *
 * Keep this file free of React APIs at module scope. The hook is at the bottom.
 */
import { useEffect, useState } from "react";

/** Database slug for the one and only Christmas Live event. */
export const CHRISTMAS_LIVE_SLUG = "christmas-live";

/** Title shown on the event page and the stage. */
export const CHRISTMAS_LIVE_TITLE = "Coolerup Christmas Live";

/** The stage opens at 6:00 PM local time on Dec 25. */
export const CHRISTMAS_LIVE_START_HOUR = 18;
export const CHRISTMAS_LIVE_START_MINUTE = 0;

/**
 * The stage closes at 6:00 PM local time on Dec 27 — two full days after it
 * opens. The end lands on a different calendar day than the start, which is
 * why there is an end *day* and not just an end time.
 */
export const CHRISTMAS_LIVE_END_DAY = 27;
export const CHRISTMAS_LIVE_END_HOUR = 18;
export const CHRISTMAS_LIVE_END_MINUTE = 0;

/** Dec is month 11 in JavaScript dates. */
export const CHRISTMAS_LIVE_MONTH = 11;
export const CHRISTMAS_LIVE_DAY = 25;

/** The stage holds ten singers, no more. */
export const MAX_STAGE_PERFORMERS = 10;

/**
 * Owner-only test clock.
 *
 * The real event is a date check, which means there is no way to look at the
 * Dec 26 "see you next year" state in July. This stores an ISO timestamp in
 * `localStorage` so the owner can pin the clock from the event page
 * (`?testNow=2026-12-26T12:00:00`). It never touches the database and never
 * affects anyone else's device.
 */
export const CHRISTMAS_LIVE_TEST_CLOCK_KEY = "christmas-live-test-now";

/** Fired on `window` whenever the test clock changes. */
export const CHRISTMAS_LIVE_CLOCK_EVENT = "christmas-live-clock-change";

/** Current time, honouring the owner's test clock when one is set. */
export function christmasLiveNow(): Date {
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY);
      if (raw) {
        const pinned = new Date(raw);
        if (!Number.isNaN(pinned.getTime())) return pinned;
      }
    } catch {
      /* storage can be blocked in private mode; fall through to the real clock */
    }
  }
  return new Date();
}

/** Pin the clock to an ISO timestamp, or pass null to go back to real time. */
export function setChristmasLiveTestClock(iso: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (iso) window.localStorage.setItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY, iso);
    else window.localStorage.removeItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY);
  } catch {
    /* ignore blocked storage */
  }
  window.dispatchEvent(new Event(CHRISTMAS_LIVE_CLOCK_EVENT));
}

/** True when a test clock is currently pinned. */
export function hasChristmasLiveTestClock(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(window.localStorage.getItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY));
  } catch {
    return false;
  }
}

export type ChristmasLiveWindow = { start: Date; end: Date };

/** The Dec 25 -> Dec 27 window for a given calendar year, in local time. */
export function christmasLiveWindow(year: number): ChristmasLiveWindow {
  return {
    start: new Date(
      year,
      CHRISTMAS_LIVE_MONTH,
      CHRISTMAS_LIVE_DAY,
      CHRISTMAS_LIVE_START_HOUR,
      CHRISTMAS_LIVE_START_MINUTE,
      0,
      0,
    ),
    end: new Date(
      year,
      CHRISTMAS_LIVE_MONTH,
      CHRISTMAS_LIVE_END_DAY,
      CHRISTMAS_LIVE_END_HOUR,
      CHRISTMAS_LIVE_END_MINUTE,
      0,
      0,
    ),
  };
}

/**
 * Where we are relative to this year's stage.
 *
 *   "before" — any time up to Dec 25 5:59:59 PM
 *   "live"   — Dec 25 6:00 PM through Dec 27 6:00 PM (48 hours)
 *   "after"  — after Dec 27 6:00 PM, until next December
 */
export type ChristmasLivePhase = "before" | "live" | "after";

export function christmasLivePhase(now: Date = christmasLiveNow()): ChristmasLivePhase {
  const { start, end } = christmasLiveWindow(now.getFullYear());
  if (now < start) return "before";
  if (now <= end) return "live";
  return "after";
}

/**
 * The year of the next time the stage opens.
 *
 * After the stage closes on Dec 27 2026 this is 2027, which is what the
 * "see you next Christmas" banner prints.
 */
export function nextChristmasLiveYear(now: Date = christmasLiveNow()): number {
  const year = now.getFullYear();
  return now < christmasLiveWindow(year).start ? year : year + 1;
}

/** The exact moment the stage opens next. */
export function nextChristmasLiveStart(now: Date = christmasLiveNow()): Date {
  return christmasLiveWindow(nextChristmasLiveYear(now)).start;
}

export type Countdown = {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** Milliseconds remaining, clamped at zero. */
  ms: number;
};

/** Split the time until the stage opens into days / hours / minutes / seconds. */
export function christmasLiveCountdown(now: Date = christmasLiveNow()): Countdown {
  // While the stage is open there is nothing left to count down to.
  const ms =
    christmasLivePhase(now) === "live"
      ? 0
      : Math.max(nextChristmasLiveStart(now).getTime() - now.getTime(), 0);
  return {
    days: Math.floor(ms / 86_400_000),
    hours: Math.floor((ms % 86_400_000) / 3_600_000),
    minutes: Math.floor((ms % 3_600_000) / 60_000),
    seconds: Math.floor((ms % 60_000) / 1000),
    ms,
  };
}

/** "Dec 25, 6:00 PM – Dec 27, 6:00 PM" */
export function christmasLiveDateLabel(now: Date = christmasLiveNow()): string {
  const year = nextChristmasLiveYear(now);
  const { start, end } = christmasLiveWindow(year);
  const day = start.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const endDay = end.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const from = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const to = end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${day}, ${from} – ${endDay}, ${to}`;
}

/** "See you next Christmas Dec 25, 2027" — the after-the-stage state. */
export function seeYouNextChristmasLabel(now: Date = christmasLiveNow()): string {
  const year = nextChristmasLiveYear(now);
  return `See you next Christmas Dec 25, ${year}`;
}

/** True when the stage should be joinable right now. */
export function isChristmasLiveOpen(now: Date = christmasLiveNow()): boolean {
  return christmasLivePhase(now) === "live";
}

/**
 * The singing rules, shown on the event page and pinned in the stage chat.
 * These are the same rules the Auto Moderation checks enforce.
 */
export const STAGE_SINGING_RULES: string[] = [
  "Sing live with your own voice. No lip-syncing.",
  "No playing a famous artist's recording in the background.",
  "Covers are fine only if you sing them yourself, with no original backing track.",
  "Original songs or royalty-free backing tracks are always welcome.",
  "Stage chat and stage audio are moderated exactly like normal Live.",
];

/** Human label for the song type picker in the admin queue. */
export const SONG_KINDS = [
  { id: "original", label: "Original song", hint: "Written or owned by the singer" },
  { id: "cover", label: "Cover, sung live", hint: "Their own voice, no original backing track" },
  { id: "public_domain", label: "Public domain / royalty-free", hint: "Carol or licensed backing track" },
] as const;

export type SongKind = (typeof SONG_KINDS)[number]["id"];

export function songKindLabel(kind: string): string {
  return SONG_KINDS.find((k) => k.id === kind)?.label ?? "Original song";
}

/**
 * React binding for the clock.
 *
 * Re-reads every second so the countdown ticks, and immediately when the test
 * clock changes or the tab becomes visible again.
 */
export function useChristmasLiveClock(): Date {
  const [now, setNow] = useState<Date>(() => christmasLiveNow());

  useEffect(() => {
    const tick = () => setNow(christmasLiveNow());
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
