import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Play } from "lucide-react";

import { PREROLL_MAX_SECONDS, PREROLL_SKIP_SECONDS } from "@/lib/adBreaks";
import { pickAd } from "@/lib/adCreatives";

/**
 * The short ad that plays before a video opened from the Videos tab, the way
 * YouTube does it: it counts down, and once `PREROLL_SKIP_SECONDS` have played
 * you can skip to the video.
 *
 * It sits in the player's own space, so nothing of the video loads or plays
 * until the ad is over or skipped.
 */
export function PreRollAd({ onDone }: { onDone: () => void }) {
  const [left, setLeft] = useState(PREROLL_MAX_SECONDS);
  const ad = pickAd();

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLeft((n) => (n <= 1 ? 0 : n - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const elapsed = PREROLL_MAX_SECONDS - left;
  const canSkip = elapsed >= PREROLL_SKIP_SECONDS;
  const finished = left <= 0;
  const pct = Math.round((elapsed / PREROLL_MAX_SECONDS) * 100);

  const inner = (
    <>
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#ff2d55]/15">
        <Play className="h-5 w-5 fill-[#ff2d55] text-[#ff2d55]" />
      </span>
      <p className="mt-3 text-base font-bold text-white">{ad.title}</p>
      <p className="mt-1 text-[13px] text-white/70">{ad.body}</p>
    </>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Advertisement"
      className="relative mx-3 mt-2 flex aspect-video flex-col items-center justify-center overflow-hidden rounded-xl bg-black px-6 text-center sm:mx-0"
    >
      <p className="absolute left-3 top-3 rounded bg-black/70 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-white/80">
        Ad
      </p>
      <p className="absolute right-3 top-3 text-[11px] text-white/60">
        {finished ? "Ad finished" : `Ad ends in ${left}s`}
      </p>

      {ad.to ? (
        <Link to={ad.to} className="block w-full max-w-xs">
          {inner}
        </Link>
      ) : (
        <div className="w-full max-w-xs">{inner}</div>
      )}

      <div className="mt-5 h-1 w-full max-w-xs overflow-hidden rounded-full bg-white/15">
        <div
          className="h-full rounded-full bg-[#ff2d55] transition-[width] duration-1000 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="mt-4 flex items-center gap-3">
        {canSkip ? (
          <button
            type="button"
            onClick={onDone}
            className="rounded-full bg-white px-5 py-2 text-sm font-bold text-black"
          >
            {finished ? "Watch now" : "Skip ad"}
          </button>
        ) : (
          <p className="text-xs text-white/55">
            You can skip this ad in {PREROLL_SKIP_SECONDS - elapsed}s
          </p>
        )}
      </div>
    </div>
  );
}
