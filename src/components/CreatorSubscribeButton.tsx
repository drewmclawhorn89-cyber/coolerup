import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarDays, ExternalLink, Loader2, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  creatorOfferAvailable,
  formatCreatorMonthlyPrice,
  useCreatorSubscriptionOffer,
} from "@/lib/creatorSubscriptionSettings";
import { paidMembershipActive } from "@/lib/creatorMembership";
import {
  cancelCreatorMembership,
  chargeCreatorMembershipWithGooglePay,
  createCreatorVenmoPayment,
  type CreatorMembershipVenmoResult,
} from "@/lib/creatorMembership.functions";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { payWithGooglePayFlow } from "@/lib/walletPay";

type ReadyVenmo = Extract<CreatorMembershipVenmoResult, { ok: true }>;

export function CreatorSubscribeButton({
  creatorId,
  username,
  isOwn,
}: {
  creatorId: string;
  username: string;
  isOwn: boolean;
}) {
  const auth = useAuth();
  const { data: offer } = useCreatorSubscriptionOffer(creatorId);
  const cache = useQueryClient();

  const [open, setOpen] = useState(false);
  const [busyCancel, setBusyCancel] = useState(false);
  const [busyPay, setBusyPay] = useState<"venmo" | "gpay" | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [venmoReady, setVenmoReady] = useState<ReadyVenmo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  const cancel = useServerFn(cancelCreatorMembership);

  const membership = useQuery({
    queryKey: ["my-creator-membership", creatorId, auth.user?.id],
    enabled: Boolean(auth.user),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("creator_memberships")
        .select("*")
        .eq("creator_id", creatorId)
        .eq("subscriber_id", auth.user?.id ?? "")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return data?.find((row) => paidMembershipActive(row.status, row.paid_until)) ?? null;
    },
    refetchInterval: 30000,
  });

  const invalidateMembershipQueries = useCallback(() => {
    void cache.invalidateQueries({ queryKey: ["my-creator-membership"] });
    void cache.invalidateQueries({ queryKey: ["creator-member-access"] });
    void cache.invalidateQueries({ queryKey: ["creator-member-posts"] });
  }, [cache]);

  useEffect(() => {
    if (!open) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusyCancel(false);
      setBusyPay(null);
      setVenmoReady(null);
      setError(null);
      return;
    }
    let alive = true;
    googlePayDiagnose()
      .then((diag) => {
        if (alive) setGpDiag(diag);
      })
      .catch(() => {
        if (alive) setGpDiag({ ready: false, reason: "unsupported" });
      });
    return () => {
      alive = false;
    };
  }, [open]);

  if (!creatorOfferAvailable(offer) && !membership.data) return null;

  const priceCents = offer?.monthly_price_cents ?? 0;
  const price = priceCents ? formatCreatorMonthlyPrice(priceCents) : "";

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusyCancel(false);
    setBusyPay(null);
    setVenmoReady(null);
    setError(null);
    setOpen(false);
  };

  async function cancelRenewal() {
    if (!membership.data || inFlightRef.current) return;
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyCancel(true);
    try {
      const result = await withPaymentTimeout(
        cancel({ data: { id: membership.data.id } }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if ("error" in result) throw new Error(result.error);
      invalidateMembershipQueries();
      await membership.refetch();
      toast.success("Renewal canceled. Access continues through your paid month.");
    } catch (e) {
      if (attemptIdRef.current === myAttempt) {
        toast.error(e instanceof Error ? e.message : "Could not cancel");
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyCancel(false);
      }
    }
  }

  async function startVenmo() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyPay("venmo");
    setError(null);
    try {
      const res = await withPaymentTimeout(
        createCreatorVenmoPayment({ data: { creatorId } }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        setError(res.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      setVenmoReady(res);
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyPay(null);
      }
    }
  }

  async function startGooglePay() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyPay("gpay");
    setError(null);
    try {
      const out = await payWithGooglePayFlow({
        amountUsd: priceCents / 100,
        label: `@${username} Membership`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          chargeCreatorMembershipWithGooglePay({ data: { creatorId, paymentToken } }),
      });
      if (attemptIdRef.current !== myAttempt) return;
      if (out.kind === "cancelled") return;
      if (out.kind !== "done") {
        setError(out.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      invalidateMembershipQueries();
      await membership.refetch();
      toast.success(`Subscribed to @${username}!`);
      handleClose();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyPay(null);
      }
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Subscribe to @${username}`}
        className="inline-flex h-9 max-w-full items-center justify-center gap-2 rounded-md border border-white/25 bg-black px-4 text-sm font-medium text-white"
      >
        <CalendarDays className="size-4 shrink-0" />
        <span className="truncate">
          {membership.data ? "Subscribed" : `Subscribe · ${price}/month`}
        </span>
      </button>

      <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
        <DialogContent
          hideClose
          className="max-h-[88dvh] overflow-y-auto border-white/20 bg-black text-white sm:max-w-md"
        >
          <div className="flex items-start justify-between gap-3">
            <DialogHeader className="text-left">
              <DialogTitle className="text-white">
                {membership.data ? "Your membership" : `Subscribe to @${username}`}
              </DialogTitle>
            </DialogHeader>
            <button
              type="button"
              aria-label="Close"
              onClick={handleClose}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {membership.data ? (
            <div className="space-y-3 bg-black text-white">
              <p className="text-sm text-white/80">
                Access until{" "}
                {membership.data.paid_until
                  ? new Date(membership.data.paid_until).toLocaleDateString()
                  : ""}
              </p>
              <button
                type="button"
                disabled={busyCancel || membership.data.cancel_at_period_end}
                onClick={() => void cancelRenewal()}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white disabled:opacity-50"
              >
                {busyCancel
                  ? "Processing..."
                  : membership.data.cancel_at_period_end
                    ? "Renewal canceled"
                    : "Cancel monthly renewal"}
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
              >
                Close
              </button>
            </div>
          ) : isOwn ? (
            <div className="space-y-3 bg-black text-white">
              <p className="text-sm text-white/80">
                This is your offer. You can&apos;t subscribe to yourself.
              </p>
              <button
                type="button"
                onClick={handleClose}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
              >
                Close
              </button>
            </div>
          ) : !auth.user ? (
            <div className="space-y-3 bg-black text-white">
              <button
                type="button"
                onClick={() => {
                  handleClose();
                  void auth.signIn();
                }}
                className="h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
              >
                Sign in to subscribe
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
              >
                Close
              </button>
            </div>
          ) : venmoReady ? (
            <div className="space-y-3 bg-black text-white">
              <div className="rounded-xl border border-white/20 bg-black p-4 text-sm">
                <p className="font-semibold text-white">
                  Send ${venmoReady.amountUsd} to @{venmoReady.recipient} on Venmo
                </p>
                <p className="mt-1 text-xs text-white/70">
                  For @{venmoReady.creatorHandle} monthly membership.
                </p>
              </div>
              <a
                href={venmoReady.venmoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-bold text-white"
              >
                Open Venmo <ExternalLink className="h-4 w-4" />
              </a>
              <button
                type="button"
                onClick={handleClose}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
              >
                Close
              </button>
            </div>
          ) : (
            <div className="space-y-3 bg-black text-white">
              <p className="text-sm text-white/80">
                {price}/month &mdash; unlock members-only posts from @{username}.
              </p>

              <button
                type="button"
                disabled={busyPay !== null}
                onClick={() => void startVenmo()}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#008CFF] text-sm font-extrabold text-white disabled:opacity-60"
              >
                {busyPay === "venmo" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                  </>
                ) : (
                  <>
                    <Wallet className="h-4 w-4" /> Pay with Venmo
                  </>
                )}
              </button>

              {gpDiag?.ready && (
                <button
                  type="button"
                  disabled={busyPay !== null}
                  onClick={() => void startGooglePay()}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-extrabold text-white disabled:opacity-60"
                >
                  {busyPay === "gpay" ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                    </>
                  ) : (
                    "Pay with Google Pay"
                  )}
                </button>
              )}

              {error && (
                <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-center text-xs text-red-400">
                  {error}
                </p>
              )}

              <button
                type="button"
                onClick={handleClose}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
              >
                Close
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
