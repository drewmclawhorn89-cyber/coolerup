/**
 * The wallet balance card and the realtime earnings notifier.
 *
 * `WalletBalance` is the single place the app renders "how much do I have":
 * diamonds (from LIVE gifts & paid videos) and cash rewards (`real_balance`
 * from Creator Rewards & follower rewards), plus total cashable balance.
 *
 * `EarningsWatcher` is mounted once at the root. It listens for new gift claims
 * and creator-fund awards and pops a toast, so a creator sees money arrive even
 * while they are watching someone else's video.
 */
import { useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Gem, Wallet as WalletIcon, ArrowUpRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  MIN_PAYOUT,
  amountToPayout,
  canRequestPayout,
  formatDiamonds,
  formatUsd,
  useWallet,
} from "@/lib/payouts";

type WalletBalanceProps = {
  /** Hide the "Withdraw" link when the card is already inside the Balance page. */
  showCashout?: boolean;
  className?: string;
};

export function WalletBalance({ showCashout = true, className = "" }: WalletBalanceProps) {
  const { user, ready } = useAuth();
  const wallet = useWallet(user?.id);

  const canWithdraw = canRequestPayout(wallet.cashable);
  const remaining = amountToPayout(wallet.cashable);

  return (
    <section
      className={`rounded-2xl border border-white/10 bg-zinc-950 p-5 ${className}`}
      aria-label="Wallet balance"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-white/60">Available to withdraw</p>
          <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums text-white">
            {ready ? formatUsd(wallet.cashable) : "—"}
          </p>
          <p className="mt-1 text-xs text-white/50 tabular-nums">
            {ready
              ? `${formatUsd(wallet.totalEarned)} earned all time${wallet.pendingPayouts > 0 ? ` · ${formatUsd(wallet.pendingPayouts)} pending` : ""}`
              : "Loading balance"}
          </p>
        </div>

        {showCashout ? (
          <Link
            to="/wallet"
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
              canWithdraw
                ? "bg-[#fe2c55] text-white hover:bg-[#e0264c]"
                : "border border-white/15 bg-white/5 text-white hover:bg-white/10"
            }`}
          >
            {canWithdraw ? "Withdraw" : "View balance"}
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-4">
        <div>
          <p className="flex items-center gap-1.5 text-xs text-white/55">
            <Gem className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" /> LIVE Diamonds
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-white">
            {ready ? formatDiamonds(wallet.diamonds) : "—"}
          </p>
          <p className="text-xs text-white/45 tabular-nums">
            {ready ? `${formatUsd(wallet.diamonds * 0.01)} value` : "Loading"}
          </p>
        </div>
        <div className="text-right">
          <p className="flex items-center justify-end gap-1.5 text-xs text-white/55">
            <WalletIcon className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" /> Creator
            Rewards
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-300">
            {ready ? formatUsd(wallet.realBalance) : "—"}
          </p>
          <p className="text-xs text-white/45 tabular-nums">
            {ready
              ? canWithdraw
                ? "Ready to withdraw"
                : `${formatUsd(remaining)} more to ${formatUsd(MIN_PAYOUT)} min`
              : "Loading"}
          </p>
        </div>
      </div>
    </section>
  );
}

/**
 * Realtime money toasts. Mounted once at the root; safe to mount twice because
 * it only ever reacts to database inserts, never writes anything.
 */
export function EarningsWatcher() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const seen = useRef(new Set<string>());

  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`earnings-toast:${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "gift_claims", filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as { id?: string; diamonds?: number; amount?: number };
          const id = String(row.id ?? "");
          if (id && seen.current.has(id)) return;
          if (id) seen.current.add(id);
          const amount = Number(row.amount ?? 0);
          toast.success(`You earned ${formatUsd(amount)} from a gift 💎`, {
            description: `${formatDiamonds(Number(row.diamonds ?? 0))} diamonds added to your balance`,
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "creator_fund_earnings",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as { id?: string; amount?: number; milestone_views?: number };
          const id = String(row.id ?? "");
          if (id && seen.current.has(id)) return;
          if (id) seen.current.add(id);
          toast.success(`Creator rewards: ${formatUsd(Number(row.amount ?? 0))} earned 🎉`, {
            description: `You passed ${formatDiamonds(Number(row.milestone_views ?? 0))} views`,
          });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  return null;
}
