import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Clock, Loader2, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PAYMENT_FAILED_MESSAGE, PAYMENT_TIMEOUT_MS, withPaymentTimeout } from "@/lib/paymentTimeout";
import {
  OWNER_HANDLE,
  PENDING_PURCHASES_EVENT,
  formatPendingPurchaseType,
  isOwnerHandle,
  notifyPendingPurchasesChanged,
  type AdminPendingPurchaseRow,
} from "@/lib/pendingPurchases";
import { adminListPendingPurchases, adminReviewPendingPurchase } from "@/lib/pendingPurchases.functions";

type Filter = "pending" | "all" | "reviewed";

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Owner-only (@drewmclawhorn3) queue of Pending Purchases across ALL paid items
 * (Plus / Pro / VIP / Subscriptions, Creator Memberships, Paid Videos, Coins,
 * and Gift Cards). Renders in both Inbox and /admin.
 *
 * Enforces:
 *  - Black background, white text
 *  - Buttons NEVER change color on tap
 *  - 10-second timeout + double-tap protection
 *  - Live Realtime updates across devices
 */
export function PendingPurchasesAdminPanel({
  viewerHandle,
  compact = false,
}: {
  viewerHandle?: string | null | undefined;
  compact?: boolean | undefined;
}) {
  const isOwner = isOwnerHandle(viewerHandle);
  const [rows, setRows] = useState<AdminPendingPurchaseRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>(compact ? "pending" : "all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const busyRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    setError(null);
    try {
      const res = await withPaymentTimeout(adminListPendingPurchases(), PAYMENT_TIMEOUT_MS);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setRows(res.rows);
    } catch {
      setError(PAYMENT_FAILED_MESSAGE);
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    if (!isOwner) return;
    void load();

    const onChange = () => void load();
    window.addEventListener(PENDING_PURCHASES_EVENT, onChange);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (typeof supabase.channel === "function") {
      try {
        channel = supabase
          .channel("admin-pending-purchases")
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "pending_purchases",
            },
            () => void load(),
          )
          .subscribe();
      } catch {
        // Realtime optional
      }
    }

    return () => {
      window.removeEventListener(PENDING_PURCHASES_EVENT, onChange);
      if (channel && typeof supabase.removeChannel === "function") {
        void supabase.removeChannel(channel);
      }
    };
  }, [isOwner, load]);

  if (!isOwner) return null;

  const review = async (purchase: AdminPendingPurchaseRow, action: "approve" | "decline") => {
    if (busyRef.current) return;
    busyRef.current = purchase.id;
    setBusyId(purchase.id);
    try {
      const res = await withPaymentTimeout(
        adminReviewPendingPurchase({ data: { purchaseId: purchase.id, action } }),
        PAYMENT_TIMEOUT_MS,
      );
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setRows((prev) =>
        prev.map((r) => (r.id === purchase.id ? { ...r, ...res.purchase } : r)),
      );
      notifyPendingPurchasesChanged();
      toast.success(
        action === "approve"
          ? `Approved ${purchase.item_label} for @${purchase.buyer_handle ?? "user"}`
          : `Declined — @${purchase.buyer_handle ?? "user"} sees "Payment not found"`,
      );
    } catch {
      toast.error(PAYMENT_FAILED_MESSAGE);
    } finally {
      busyRef.current = null;
      setBusyId(null);
    }
  };

  const pendingCount = rows.filter((r) => r.status === "pending").length;
  const visible =
    filter === "pending"
      ? rows.filter((r) => r.status === "pending")
      : filter === "reviewed"
        ? rows.filter((r) => r.status !== "pending")
        : rows;

  return (
    <section
      aria-label="Pending Purchases"
      data-testid="pending-purchases-admin-panel"
      className="space-y-3 rounded-2xl border border-white/20 bg-black p-4 text-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-base font-bold text-white">Pending Purchases</h3>
          <span className="rounded-full border border-white/25 bg-black px-2.5 py-0.5 text-xs font-bold text-white">
            {pendingCount}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {(["pending", "all", "reviewed"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold capitalize ${
                filter === f
                  ? "border-white bg-black text-white"
                  : "border-white/20 bg-black text-white/65"
              }`}
            >
              {f}
            </button>
          ))}
          <button
            type="button"
            aria-label="Refresh pending purchases"
            disabled={loading}
            onClick={() => void load()}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 bg-black text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <p className="text-xs text-white/65">
        Verify payments in Venmo (@{OWNER_HANDLE} review queue). Approve unlocks the item on the
        buyer&apos;s account; Decline shows &ldquo;Payment not found&rdquo;.
      </p>

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-black p-3 text-xs text-red-400">
          {error}
        </div>
      )}

      {loading && rows.length === 0 ? (
        <div className="flex items-center gap-2 py-4 text-sm text-white/70">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading pending purchases…
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-xl border border-white/15 bg-black p-4 text-center text-sm text-white/65">
          {filter === "pending" ? "No pending Venmo purchases right now." : "No purchases yet."}
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((row) => {
            const isPending = row.status === "pending";
            const rowBusy = busyId === row.id;
            return (
              <article
                key={row.id}
                data-testid={`pending-purchase-row-${row.id}`}
                className="rounded-xl border border-white/20 bg-black p-3.5 text-white"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-white/25 bg-black px-2 py-0.5 text-[11px] font-bold text-white">
                        {formatPendingPurchaseType(row.item_type)}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                          row.status === "approved"
                            ? "border-emerald-500/40 text-emerald-400"
                            : row.status === "declined"
                              ? "border-red-500/40 text-red-400"
                              : "border-amber-500/40 text-amber-300"
                        }`}
                      >
                        {row.status === "pending" ? (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> Pending
                          </span>
                        ) : row.status === "approved" ? (
                          "Approved"
                        ) : (
                          "Declined"
                        )}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-bold text-white">{row.item_label}</p>
                    <p className="mt-0.5 text-xs text-white/75">
                      Buyer:{" "}
                      {row.buyer_handle ? (
                        <Link
                          to="/u/$username"
                          params={{ username: row.buyer_handle }}
                          className="font-semibold text-white underline underline-offset-2"
                        >
                          @{row.buyer_handle}
                        </Link>
                      ) : (
                        <span className="font-mono text-white/80">{row.user_id.slice(0, 8)}</span>
                      )}
                      {row.buyer_display_name ? ` (${row.buyer_display_name})` : ""} ·{" "}
                      {when(row.created_at)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-lg font-extrabold text-white">
                      ${row.amount.toFixed(2)}
                    </p>
                  </div>
                </div>

                {isPending && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void review(row, "approve")}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-emerald-400 bg-black text-xs font-bold text-emerald-400 disabled:opacity-50"
                    >
                      {rowBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void review(row, "decline")}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-red-400 bg-black text-xs font-bold text-red-400 disabled:opacity-50"
                    >
                      {rowBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <X className="h-3.5 w-3.5" />
                      )}
                      Decline
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
