import { useEffect, useState } from "react";

import {
  isNewYearsBannerVisible,
  isNewYearsDay,
  newYearsCountdown,
  newYearsNow,
  useNewYearsClock,
} from "@/lib/newYears";

/**
 * The recurring New Year's countdown strip.
 *
 * Shows ONLY from Dec 30 00:00 through New Year's Day (Jan 1 23:59:59) every
 * year, and stays completely hidden Jan 2 – Dec 29:
 *
 *   Dec 30 -> Dec 31 -> "🥂 New Year 2027 in 1d 13h 18m 42s"
 *   Jan 1            -> "🎉 Happy New Year 2027!"
 *   Jan 2 -> Dec 29  -> null
 */
const BAR =
  "w-full text-center py-2 px-4 text-sm font-bold sticky top-0 z-50 border-b border-amber-300/30 bg-gradient-to-r from-zinc-950 via-amber-800 to-zinc-950 text-white";

export const NewYearsCountdown = () => {
  const now = useNewYearsClock();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Avoid a server/client timezone mismatch on first paint.
  if (!mounted) return null;

  const current = mounted ? now : newYearsNow();
  if (!isNewYearsBannerVisible(current)) return null;

  if (isNewYearsDay(current)) {
    return (
      <div className={BAR} role="status" aria-live="polite">
        🎉 Happy New Year {current.getFullYear()}!
      </div>
    );
  }

  const left = newYearsCountdown(current);
  return (
    <div className={BAR} role="timer" aria-live="off">
      🥂 New Year {left.targetYear} in{" "}
      <span className="tabular-nums">
        {left.days}d {left.hours}h {left.minutes}m {left.seconds}s
      </span>
    </div>
  );
};
