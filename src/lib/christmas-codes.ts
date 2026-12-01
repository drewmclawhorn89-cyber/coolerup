/**
 * Christmas codes tab — seasonal visibility.
 *
 * The "Codes" top tab only exists during the Coolerup Christmas Update. Unlike
 * `isChristmasMode()` in `@/lib/christmas` (which is pinned to the 2026 launch
 * window), this window repeats every year: it opens on Nov 15 and closes at the
 * end of Jan 1, so the tab turns itself on and off with no deploy, no flag and
 * no database row.
 *
 *   Nov 14  -> hidden
 *   Nov 15  -> visible, with the Christmas code list
 *   Jan 2   -> hidden again
 *   Nov 15 (next year) -> visible again, automatically
 *
 * Keep this file free of React APIs at module scope so it can be imported from
 * anywhere. The hook lives at the bottom.
 */
/** Month is 0-indexed, matching `Date#getMonth()`. Nov = 10. */
export const SEASON_START_MONTH = 10;
export const SEASON_START_DAY = 15;
/** The season runs through the end of Jan 1 (Jan = 0). */
export const SEASON_END_MONTH = 0;
export const SEASON_END_DAY = 1;

/** Christmas codes seasonal tab has been turned off. */
export function isChristmasCodesSeason(_now: Date = new Date()): boolean {
  return false;
}

/**
 * The season this date belongs to, as a stable `YYYY` key. January dates count
 * toward the previous year's season, so Dec 2026 and Jan 2027 share "2026".
 * Handy for one-time-per-season flags such as "already saw the intro".
 */
export function christmasCodesSeasonKey(now: Date = new Date()): number {
  const year = now.getFullYear();
  return now.getMonth() === SEASON_END_MONTH ? year - 1 : year;
}

/** Whole days left in the current season (0 once it has closed). */
export function daysLeftInSeason(now: Date = new Date()): number {
  const key = christmasCodesSeasonKey(now);
  // Season closes at the very end of Jan 1 following the season year.
  const end = new Date(key + 1, SEASON_END_MONTH, SEASON_END_DAY, 23, 59, 59, 999);
  const ms = end.getTime() - now.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / 86_400_000);
}

/** "Christmas 2026" — the label shown above the tab's code list. */
export function christmasCodesSeasonLabel(now: Date = new Date()): string {
  return `Christmas ${christmasCodesSeasonKey(now)}`;
}

/**
 * React binding for `isChristmasCodesSeason()` (always off).
 */
export function useChristmasCodesSeason(): boolean {
  return false;
}

/* -------------------------------------------------------------------------- */
/*  Codes featured in the tab                                                 */
/* -------------------------------------------------------------------------- */

export type ChristmasCodeHighlight = {
  code: string;
  title: string;
  blurb: string;
  emoji: string;
  /** Matches the `plan` column: basic -> Plus, pro -> Pro, premium -> VIP. */
  plan: "basic" | "pro" | "premium";
  months: number;
  /** Cosmetic only — the database is the real source of truth for limits. */
  note: string;
};

/**
 * The codes the tab advertises. These are seeded by
 * `supabase/migrations/20261124000000_bulk_subscription_codes.sql` and
 * `supabase/migrations/20261213000000_new_subscription_codes.sql`; anything
 * deleted or deactivated in /admin/codes will simply fail to redeem, and the
 * error the user sees comes straight from the RPC.
 */
export const CHRISTMAS_CODE_HIGHLIGHTS: ChristmasCodeHighlight[] = [
  {
    code: "THANKSGIVING-2026",
    title: "Thanksgiving drop",
    blurb: "A month of Basic while the turkey cools. Gratitude included.",
    emoji: "\u{0001F983}",
    plan: "basic",
    months: 1,
    note: "1,000 uses",
  },
  {
    code: "BLACKFRIDAY-2026",
    title: "Black Friday",
    blurb: "Three months of Premium for the biggest sale of the year.",
    emoji: "\u{0001F6CD}\uFE0F",
    plan: "premium",
    months: 3,
    note: "500 uses",
  },
  {
    code: "CYBERMONDAY-2026",
    title: "Cyber Monday",
    blurb: "One month of Premium to close out the sale weekend.",
    emoji: "\u{0001F4BB}",
    plan: "premium",
    months: 1,
    note: "1,000 uses",
  },
  {
    code: "COOLERUP-PRO-1M",
    title: "Pro for a month",
    blurb: "The middle tier, free for a month. Offline video and priority uploads.",
    emoji: "\u{0001F680}",
    plan: "pro",
    months: 1,
    note: "100 uses",
  },
  {
    code: "CREATOR-PRO",
    title: "Creator Pro",
    blurb: "Three months of Pro for the people posting the videos.",
    emoji: "\u{0001F3AC}",
    plan: "pro",
    months: 3,
    note: "100 uses",
  },
  {
    code: "CHRISTMAS-2026",
    title: "Christmas gift",
    blurb: "One month of Basic, on the house. Our way of saying merry Christmas.",
    emoji: "🎄",
    plan: "basic",
    months: 1,
    note: "1,000 uses",
  },
  {
    code: "XMAS-2026",
    title: "Premium stocking",
    blurb: "One month of Premium — every perk unlocked through the holidays.",
    emoji: "🎁",
    plan: "premium",
    months: 1,
    note: "500 uses",
  },
  {
    code: "HOLIDAY-2026",
    title: "Holiday bundle",
    blurb: "Three months of Premium to carry you past New Year.",
    emoji: "❄️",
    plan: "premium",
    months: 3,
    note: "200 uses",
  },
  {
    code: "NEWYEAR-2027",
    title: "New Year drop",
    blurb: "Start the year with a month of Premium. Resolutions optional.",
    emoji: "🎆",
    plan: "premium",
    months: 1,
    note: "1,000 uses",
  },
  {
    code: "COOLERUP-FREE",
    title: "Coolerup Free",
    blurb: "The classic. A month of Premium, any time of year.",
    emoji: "👑",
    plan: "premium",
    months: 1,
    note: "100 uses",
  },
  {
    code: "WELCOME",
    title: "New here?",
    blurb: "A month of Basic for anyone who just joined Coolerup.",
    emoji: "⭐",
    plan: "basic",
    months: 1,
    note: "1,000 uses",
  },
];
