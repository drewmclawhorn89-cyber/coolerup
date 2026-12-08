import { Link } from "@tanstack/react-router";

/**
 * A sponsored tile in the Videos tab grid, the way YouTube slips a sponsored
 * card between results. It is Coolerup's own promo and says so.
 */
export function AdTile() {
  return (
    <Link
      to="/paywall"
      className="flex flex-col justify-between rounded-xl border border-white/10 bg-white/[0.03] p-3 transition hover:bg-white/[0.06]"
    >
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">
          Advertisement
        </p>
        <p className="mt-2 text-sm font-bold text-white">Coolerup Plus</p>
        <p className="mt-1 text-[12px] text-white/60">
          100 AI text messages per month and offline video and music downloads for $2.00/mo.
        </p>
      </div>
      <p className="mt-3 text-[12px] font-semibold text-[#ff2d55]">See plans</p>
    </Link>
  );
}
