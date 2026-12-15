/**
 * Admin payout queue.
 *
 * Supports Bank / Debit payouts via Stripe Connect Express transfers, manual
 * PayPal / Venmo fulfillment with audit notes, and atomic Reject & Refund so
 * declined requests return Diamonds and Creator Rewards back to the creator.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Banknote,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Undo2,
  Users,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { resolveAvatarUrl } from "@/components/EditProfileDialog";
import {
  adminMarkPayoutPaid,
  adminPayoutStats,
  adminPayouts,
  adminRejectPayout,
  formatDiamonds,
  formatUsd,
  payoutMethodLabel,
  venmoPayoutUrl,
  type AdminPayoutRow,
  type PayoutStats,
} from "@/lib/payouts";
import { adminSendStripeConnectPayout } from "@/lib/payouts.functions";

type Filter = "all" | "pending" | "paid" | "rejected";

const EMPTY_STATS: PayoutStats = {
  pendingCount: 0,
  paidCount: 0,
  requestedAmount: 0,
  paidAmount: 0,
};

export function PayoutsPanel() {
  const [rows, setRows] = useState<AdminPayoutRow[]>([]);
  const [stats, setStats] = useState<PayoutStats>(EMPTY_STATS);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<AdminPayoutRow | null>(null);
  const [stripeConfirming, setStripeConfirming] = useState<AdminPayoutRow | null>(null);
  const [rejecting, setRejecting] = useState<AdminPayoutRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [working, setWorking] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [nextRows, nextStats] = await Promise.all([adminPayouts(200), adminPayoutStats()]);
      setRows(nextRows);
      setStats(nextStats);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load payouts");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const channel = supabase
      .channel("admin-payouts")
      .on("postgres_changes", { event: "*", schema: "public", table: "payouts" }, () => {
        void load();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    const missing = rows.filter((r) => r.avatarUrl && !avatars[r.userId]);
    if (missing.length === 0) return;
    void (async () => {
      const next: Record<string, string> = {};
      for (const row of missing.slice(0, 40)) {
        const url = await resolveAvatarUrl(row.avatarUrl);
        if (url) next[row.userId] = url;
      }
      if (!cancelled && Object.keys(next).length > 0) {
        setAvatars((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rows, avatars]);

  const visible = useMemo(
    () => (filter === "all" ? rows : rows.filter((r) => r.status === filter)),
    [rows, filter],
  );

  const markPaid = async (row: AdminPayoutRow) => {
    setWorking(row.id);
    const label = payoutMethodLabel(row.method);
    const dest = row.destination ?? row.paypalEmail ?? row.venmoHandle ?? "creator";
    const result = await adminMarkPayoutPaid(row.id, `${label} to ${dest}`);
    setWorking(null);
    if (!result.ok) {
      toast.error(result.error ?? "Couldn't mark it paid");
      return;
    }
    setConfirming(null);
    toast.success(`Marked ${formatUsd(row.amount)} paid`);
    await load();
  };

  const sendViaStripe = async (row: AdminPayoutRow) => {
    setWorking(row.id);
    try {
      const result = await adminSendStripeConnectPayout({ data: { payoutId: row.id } });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setStripeConfirming(null);
      toast.success(`Sent ${formatUsd(row.amount)} via Stripe (${result.transferId})`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Stripe transfer failed");
    } finally {
      setWorking(null);
    }
  };

  const confirmReject = async () => {
    if (!rejecting) return;
    setWorking(rejecting.id);
    const result = await adminRejectPayout(
      rejecting.id,
      rejectReason.trim() || "Declined by payout review",
    );
    setWorking(null);
    if (!result.ok) {
      toast.error(result.error ?? "Couldn't reject payout");
      return;
    }
    toast.success(`Rejected & refunded ${formatUsd(rejecting.amount)} to @${rejecting.username}`);
    setRejecting(null);
    setRejectReason("");
    await load();
  };

  const copyDestination = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied destination");
    } catch {
      toast.error("Couldn't copy");
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          icon={<Clock className="h-4 w-4" />}
          label="Pending"
          value={String(stats.pendingCount)}
        />
        <Stat
          icon={<Banknote className="h-4 w-4" />}
          label="Requested"
          value={formatUsd(stats.requestedAmount)}
        />
        <Stat
          icon={<CheckCircle2 className="h-4 w-4" />}
          label="Paid out"
          value={formatUsd(stats.paidAmount)}
        />
        <Stat
          icon={<Users className="h-4 w-4" />}
          label="Paid count"
          value={String(stats.paidCount)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 rounded-full bg-white/5 p-1">
          {(["all", "pending", "paid", "rejected"] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-full px-3 py-1 text-xs font-medium capitalize ${
                filter === f ? "bg-white text-black" : "text-white/60 hover:text-white"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void load()}
          disabled={loading}
          className="gap-1.5 text-white/70"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          Refresh
        </Button>
      </div>

      {error ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
          {error}
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-2xl border border-white/10">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-white/[0.04] text-[11px] uppercase tracking-wide text-white/45">
            <tr>
              <th className="px-3 py-2.5 font-medium">Creator</th>
              <th className="px-3 py-2.5 font-medium">Diamonds</th>
              <th className="px-3 py-2.5 font-medium">Real balance</th>
              <th className="px-3 py-2.5 font-medium">Requested</th>
              <th className="px-3 py-2.5 font-medium">Status</th>
              <th className="px-3 py-2.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {loading && rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-white/50">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" aria-hidden="true" />
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-white/50">
                  No payout requests yet.
                </td>
              </tr>
            ) : (
              visible.map((row) => {
                const venmoDest = row.destination ?? row.venmoHandle;
                const paypalDest = row.destination ?? row.paypalEmail;
                return (
                  <tr key={row.id} className="align-middle">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        {avatars[row.userId] ? (
                          <img
                            src={avatars[row.userId]}
                            alt=""
                            className="h-7 w-7 rounded-full object-cover"
                          />
                        ) : (
                          <div className="h-7 w-7 rounded-full bg-white/10" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate font-medium">@{row.username}</p>
                            {row.taxInfoSubmitted && (
                              <span
                                title="Taxpayer info confirmed"
                                className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
                              >
                                <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" /> Tax
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-white/40">
                            {row.displayName ?? "Creator"} · {formatDiamonds(row.totalViews)} views
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-white/80">
                      {formatDiamonds(row.currentDiamonds)}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-emerald-300">
                      {formatUsd(row.currentRealBalance)}
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold tabular-nums">{formatUsd(row.amount)}</p>
                      <p className="text-[11px] text-white/55">
                        {payoutMethodLabel(row.method)}
                        {row.destination ? ` · ${row.destination}` : ""}
                      </p>
                      {row.stripeTransferId && (
                        <p className="text-[10px] text-emerald-300/80">{row.stripeTransferId}</p>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusPill status={row.status} />
                    </td>
                    <td className="px-3 py-2.5">
                      {row.status === "paid" ? (
                        <span className="text-[11px] text-white/45">
                          {row.paidAt ? new Date(row.paidAt).toLocaleDateString() : "Paid"}
                        </span>
                      ) : row.status === "rejected" ? (
                        <span className="text-[11px] text-red-300/75">
                          {row.refundedAt ? "Refunded" : "Rejected"}
                        </span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {row.method === "stripe" ? (
                            row.stripePayoutsEnabled && row.stripeConnectAccountId ? (
                              <Button
                                size="sm"
                                onClick={() => setStripeConfirming(row)}
                                disabled={working === row.id}
                                className="gap-1 bg-emerald-600 text-white hover:bg-emerald-500"
                              >
                                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                                Send via Stripe
                              </Button>
                            ) : (
                              <span className="text-xs text-amber-300">
                                Creator onboarding incomplete
                              </span>
                            )
                          ) : row.method === "paypal" ? (
                            <>
                              {paypalDest && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void copyDestination(paypalDest)}
                                  className="gap-1 border-white/20 bg-white/5 text-white hover:bg-white/10"
                                >
                                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                  Copy PayPal
                                </Button>
                              )}
                              <Button
                                size="sm"
                                onClick={() => setConfirming(row)}
                                disabled={working === row.id}
                                className="gap-1 bg-[#0070ba] text-white hover:bg-[#005ea6]"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Mark paid
                              </Button>
                            </>
                          ) : venmoDest ? (
                            <a
                              href={venmoPayoutUrl(venmoDest, row.amount)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => setConfirming(row)}
                              className="inline-flex h-8 items-center gap-1 rounded-md bg-[#008cff] px-3 text-xs font-medium text-white hover:bg-[#007be0]"
                            >
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Pay via
                              Venmo
                            </a>
                          ) : (
                            <Button
                              size="sm"
                              onClick={() => setConfirming(row)}
                              disabled={working === row.id}
                              className="bg-white/15 text-white"
                            >
                              Mark paid
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setRejectReason("");
                              setRejecting(row);
                            }}
                            disabled={working === row.id}
                            className="gap-1 text-red-300 hover:bg-red-500/15 hover:text-red-200"
                          >
                            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Reject
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Manual PayPal / Venmo mark-paid confirmation */}
      <Dialog open={!!confirming} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent className="border-white/10 bg-[#141018] text-white">
          <DialogHeader>
            <DialogTitle>Did you send the money?</DialogTitle>
            <DialogDescription className="text-white/60">
              {confirming
                ? `${formatUsd(confirming.amount)} via ${payoutMethodLabel(confirming.method)} to @${confirming.username}${
                    confirming.destination ? ` (${confirming.destination})` : ""
                  }. Marking it paid records who paid and when.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setConfirming(null)}>
              Not yet
            </Button>
            <Button
              onClick={() => confirming && void markPaid(confirming)}
              disabled={!confirming || working === confirming.id}
            >
              {working ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Yes, mark paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Automated Stripe Connect transfer confirmation */}
      <Dialog open={!!stripeConfirming} onOpenChange={(open) => !open && setStripeConfirming(null)}>
        <DialogContent className="border-white/10 bg-[#141018] text-white">
          <DialogHeader>
            <DialogTitle>Send automated Stripe payout?</DialogTitle>
            <DialogDescription className="text-white/60">
              {stripeConfirming
                ? `This transfers ${formatUsd(stripeConfirming.amount)} from your Stripe platform balance to @${stripeConfirming.username}'s connected account (${stripeConfirming.stripeConnectAccountId}).`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setStripeConfirming(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => stripeConfirming && void sendViaStripe(stripeConfirming)}
              disabled={!stripeConfirming || working === stripeConfirming.id}
              className="bg-emerald-600 text-white hover:bg-emerald-500"
            >
              {working ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Send transfer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject & Refund confirmation */}
      <Dialog open={!!rejecting} onOpenChange={(open) => !open && setRejecting(null)}>
        <DialogContent className="border-white/10 bg-[#141018] text-white">
          <DialogHeader>
            <DialogTitle>Reject &amp; refund payout?</DialogTitle>
            <DialogDescription className="text-white/60">
              {rejecting
                ? `Rejecting returns ${formatUsd(rejecting.amount)} (${formatDiamonds(rejecting.diamonds)} diamonds / cash rewards) back to @${rejecting.username}'s wallet.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <label className="block space-y-1.5 text-sm">
            <span className="text-white/70">Reason shown to creator</span>
            <input
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. Unverified payout destination"
              maxLength={200}
              className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-white/40 focus:outline-none"
            />
          </label>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmReject()}
              disabled={!rejecting || working === rejecting.id}
            >
              {working ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Reject &amp; refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-white/45">
        {icon}
        {label}
      </p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function StatusPill({ status }: { status: AdminPayoutRow["status"] }) {
  if (status === "paid") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Paid
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300">
        <XCircle className="h-3 w-3" aria-hidden="true" /> Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
      <Clock className="h-3 w-3" aria-hidden="true" /> Pending
    </span>
  );
}
