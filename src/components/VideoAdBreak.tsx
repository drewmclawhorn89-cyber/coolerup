import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";

import { AD_SECONDS } from "@/lib/adBreaks";
import { pickAd } from "@/lib/adCreatives";

/**
 * The ad you have to watch every 5 videos in the Videos tab.
 *
 * It runs for `AD_SECONDS` seconds and cannot be closed early — the Continue
 * button only appears once the ad has played out, which is what "have to watch
 * an ad" means here.
 */
export function VideoAdBreak({ onDone }: { onDone: () => void }) {
  const [left, setLeft] = useState(AD_SECONDS);
  const ad = pickAd();
  const done = left <= 0;

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLeft((n) => (n <= 1 ? 0 : n - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const pct = done ? 100 : Math.round(((AD_SECONDS - left) / AD_SECONDS) * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Advertisement"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-6 bg-black px-6 text-center text-white"
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/45">
        Advertisement
      </p>

      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#ff2d55]/15">
          <Sparkles className="h-6 w-6 text-[#ff2d55]" />
        </span>
        <p className="mt-4 text-lg font-bold">{ad.title}</p>
        <p className="mt-1 text-sm text-white/70">{ad.body}</p>
      </div>

      <div className="w-full max-w-sm">
        <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[#ff2d55] transition-[width] duration-1000 ease-linear"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-white/55">
          {done ? "Ad finished" : `Watch the ad to continue — ${left}s`}
        </p>
      </div>

      <button
        type="button"
        disabled={!done}
        onClick={onDone}
        className="rounded-full bg-[#ff2d55] px-6 py-3 text-sm font-semibold text-white disabled:opacity-35"
      >
        {done ? "Continue to video" : "Keep watching"}
      </button>
    </div>
  );
}
