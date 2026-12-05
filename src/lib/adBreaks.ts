/**
 * Ad breaks in the Videos tab.
 *
 * Two rules, both asked for by the owner:
 *  1. Every 5 videos you open here, you have to watch an ad before the next
 *     one plays (`AD_EVERY`).
 *  2. A video opened from this tab plays a short ad first, the way YouTube
 *     does, and you can skip it once `PREROLL_SKIP_SECONDS` have played.
 *
 * The watch counter lives on this device under one key. It is deliberately not
 * keyed by account: the signed-in handle is still loading for a beat after
 * every page load, and a counter that hopped between keys would hand out free
 * passes.
 */

/** How many videos you watch before the must-watch ad is due. */
export const AD_EVERY = 5;

/** How long the must-watch ad runs, in seconds. It cannot be closed early. */
export const AD_SECONDS = 10;

/** Seconds a pre-roll ad plays before the skip button unlocks. */
export const PREROLL_SKIP_SECONDS = 5;

/** Longest a pre-roll ad runs if you never skip it. */
export const PREROLL_MAX_SECONDS = 15;

const KEY = "coolerup:ad-break";
const PREROLL_PREFIX = "coolerup:preroll:";

function readCount(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(KEY);
    const n = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeCount(n: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, String(n));
  } catch {
    /* storage full or blocked — the count simply starts over */
  }
}

/** Videos left to watch before the next ad. */
export function videosUntilAd(): number {
  const left = AD_EVERY - readCount();
  return left > 0 ? left : 0;
}

/**
 * Count one video and report whether an ad is due now.
 *
 * Returns true on every 5th video; the caller shows the ad and then calls
 * `resetAdCounter` once the ad has actually been watched.
 */
export function recordVideoWatch(): boolean {
  const next = readCount() + 1;
  writeCount(next);
  return next >= AD_EVERY;
}

/** Start the count over after an ad has been watched. */
export function resetAdCounter(): void {
  writeCount(0);
}

/* -------------------------------------------------------------------------- */
/*  Pre-roll marker                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Note that this video was opened from the Videos tab, so the watch page plays
 * an ad first. Kept in sessionStorage: it belongs to this tab's visit and
 * disappears when the tab does.
 */
export function markPreRoll(id: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`${PREROLL_PREFIX}${id}`, "1");
  } catch {
    /* ignore */
  }
}

/**
 * True when this video is waiting behind a pre-roll ad, and the note is
 * removed so the ad only plays once per visit.
 */
export function takePreRoll(id: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    const key = `${PREROLL_PREFIX}${id}`;
    const marked = window.sessionStorage.getItem(key) === "1";
    if (marked) window.sessionStorage.removeItem(key);
    return marked;
  } catch {
    return false;
  }
}
