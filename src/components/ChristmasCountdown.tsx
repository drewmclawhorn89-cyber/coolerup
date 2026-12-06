import { useEffect, useState } from "react";

import {
  CHRISTMAS_LIVE_TITLE,
  christmasLiveCountdown,
  christmasLiveNow,
  christmasLivePhase,
  seeYouNextChristmasLabel,
} from "@/lib/christmasLive";

/**
 * The one Christmas banner.
 *
 * This is the banner that already ships. It is NOT duplicated for the live
 * event — the same strip changes what it says as the season moves:
 *
 *   before Nov 15 2026  -> "Christmas Update in 3d 4h 5m 6s — Nov 15!"
 *   Nov 15 -> Dec 25    -> "Coolerup Christmas Live — Dec 25, in 12d 3h"
 *   Dec 25 18:00 -> Dec 27 18:00 -> "Coolerup Christmas Live is on now — Join the stage"
 *   Dec 27 18:00 -> Jan 1        -> "See you next Christmas Dec 25, 2027"
 *   after Jan 1         -> hidden
 *
 * It reads the shared Christmas Live clock, so the owner's test clock
 * (`?testNow=`) moves the banner too.
 */

const UPDATE_LAUNCH = new Date("2026-11-15T00:00:00");
const HIDE_AFTER = new Date("2027-01-01T23:59:59");

type TimeLeft = { days: number; hours: number; minutes: number; seconds: number };

function split(diff: number): TimeLeft {
  return {
    days: Math.floor(diff / 86_400_000),
    hours: Math.floor((diff % 86_400_000) / 3_600_000),
    minutes: Math.floor((diff % 3_600_000) / 60_000),
    seconds: Math.floor((diff % 60_000) / 1000),
  };
}

const BAR =
  "w-full text-center py-2 px-4 text-sm font-bold sticky top-0 z-50 text-white";

export const ChristmasCountdown = () => {
  const [now, setNow] = useState<Date>(() => christmasLiveNow());
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const tick = () => setNow(christmasLiveNow());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Avoid a server/client mismatch on the very first paint.
  if (!mounted) return null;

  // The Christmas update is over for good after Jan 1.
  if (now > HIDE_AFTER) return null;

  // 1) Still waiting for the update itself.
  if (now < UPDATE_LAUNCH) {
    const left = split(Math.max(UPDATE_LAUNCH.getTime() - now.getTime(), 0));
    return (
      <div className={`${BAR} bg-gradient-to-r from-red-600 to-green-600`}>
        🎄 Christmas Update in {left.days}d {left.hours}h {left.minutes}m {left.seconds}s — Nov 15!
        🎅
      </div>
    );
  }

  const phase = christmasLivePhase(now);

  // 2) The stage is on right now.
  if (phase === "live") {
    return (
      <a
        href="/christmas-live"
        className={`${BAR} block bg-red-600 transition hover:bg-red-500`}
      >
        🔴 {CHRISTMAS_LIVE_TITLE} is on now — Join the stage →
      </a>
    );
  }

  // 3) After the show, before the season ends.
  if (phase === "after") {
    return (
      <a
        href="/christmas-live"
        className={`${BAR} block bg-gradient-to-r from-green-700 to-red-700 transition hover:brightness-110`}
      >
        🎄 {seeYouNextChristmasLabel(now)}
      </a>
    );
  }

  // 4) Nov 15 -> Dec 25 6:00 PM: count down to the stage.
  const left = christmasLiveCountdown(now);
  return (
    <a
      href="/christmas-live"
      className={`${BAR} block bg-gradient-to-r from-red-600 to-green-600 transition hover:brightness-110`}
    >
      🎤 {CHRISTMAS_LIVE_TITLE} — Dec 25, in {left.days}d {left.hours}h {left.minutes}m · Set
      reminder →
    </a>
  );
};
