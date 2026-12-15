import { Link } from "@tanstack/react-router";
import { Check, Lock, Store } from "lucide-react";
import { marketplacePlan } from "@/lib/plans";

/**
 * Shown inside the Marketplace tab when the viewer has no live Plus (or
 * higher) plan.
 *
 * The Marketplace is a Plus perk, so free accounts land on this upsell instead
 * of the listings. Subscribing (or starting the 1-year free trial on the plans
 * page) swaps this panel for the real Marketplace without a reload.
 */
export function MarketplaceUpsell({
  signedIn = false,
  onSignIn,
}: {
  signedIn?: boolean | undefined;
  onSignIn?: (() => void) | undefined;
}) {
  const plan = marketplacePlan();
  const price = `$${plan.price.toFixed(2)}`;

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto bg-black px-4 pb-28 pt-6 text-white">
      <div className="mx-auto w-full max-w-md rounded-2xl border border-white/15 bg-white/[0.04] p-5 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-black">
          <Store className="h-7 w-7 text-white" />
        </div>

        <h2 className="mt-4 flex items-center justify-center gap-2 text-xl font-bold text-white">
          <Lock className="h-4 w-4 text-white/70" />
          Marketplace is a {plan.label} perk
        </h2>

        <p className="mt-2 text-sm text-white/70">
          {plan.label} unlocks the Marketplace, where you can list what you&apos;re selling and buy
          from other members. Every {plan.label} perk is included for {price}/mo.
        </p>

        <ul className="mt-4 space-y-2 text-left text-sm text-white/80">
          {plan.perks.slice(0, 4).map((perk) => (
            <li key={perk} className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{perk}</span>
            </li>
          ))}
        </ul>

        {signedIn ? (
          <Link
            to="/paywall"
            className="mt-5 flex h-11 w-full items-center justify-center rounded-xl border border-white bg-black text-sm font-bold text-white"
          >
            Get {plan.label} — {price}/mo
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => onSignIn?.()}
            className="mt-5 h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
          >
            Sign in to subscribe
          </button>
        )}

        <p className="mt-3 text-xs text-white/55">
          Already subscribed? The Marketplace unlocks as soon as your plan is active.
        </p>
      </div>
    </div>
  );
}
