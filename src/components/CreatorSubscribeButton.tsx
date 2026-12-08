import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarDays, ExternalLink, Loader2, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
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
} from "@/lib/creatorMembership.functions";
import { googlePayDiagnose } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  navigateBackToFeed,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";
import { payWithGooglePayFlow } from "@/lib/walletPay";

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
  const [busyMode, setBusyMode] = useState<"cancel" | "venmo" | "gpay" | null>(null);
  const [checking, setChecking] = useState(false);
  const [googlePayReady, setGooglePayReady] = useState(false);
  const [venmoAvailable, setVenmoAvailable] = useState(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [failedMessage, setFailedMessage] = useState<string | null>(null);
  const [venmoDone, setVenmoDone] = useState<{ url: string; recipient: string; amountUsd: string } | null>(
    null,
  );

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  const cancel = useServerFn(cancelCreatorMembership);
  const createVenmo = useServerFn(createCreatorVenmoPayment);
  const chargeGooglePay = useServerFn(chargeCreatorMembershipWithGooglePay);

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
      setBusyMode(null);
      setFailedMessage(null);
      setVenmoDone(null);
      return;
    }

    let alive = true;
    setChecking(true);
    setVenmoAvailable(Boolean(DEFAULT_VENMO_RECIPIENT));
    withPaymentTimeout(googlePayDiagnose(), 4_000)
      .then((diag) => {
        if (alive) setGooglePayReady(diag.ready);
      })
      .catch(() => {
        if (alive) setGooglePayReady(false);
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, [open]);

  if (!creatorOfferAvailable(offer) && !membership.data) return null;

  const priceCents = offer?.monthly_price_cents ?? 0;
  const price = priceCents ? formatCreatorMonthlyPrice(priceCents) : "";
  const busy = busyMode !== null;
  const noMethodsAvailable = !checking && !venmoAvailable && !googlePayReady;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusyMode(null);
    setFailedMessage(null);
    setVenmoDone(null);
    setOpen(false);
  };

  const handleCloseToFeed = () => {
    handleClose();
    navigateBackToFeed();
  };

  async function cancelRenewal() {
    if (!membership.data || inFlightRef.current) return;
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyMode("cancel");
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
        setBusyMode(null);
      }
    }
  }

  async function payWithVenmo() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBusyMode("venmo");
    try {
      const res = await withPaymentTimeout(
        createVenmo({ data: { creatorId } }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        setFailedMessage(res.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      setVenmoDone({ url: res.venmoUrl, recipient: res.recipient, amountUsd: res.amountUsd });
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyMode(null);
      }
    }
  }

  async function payWithGooglePay() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBusyMode("gpay");
    try {
      const out = await payWithGooglePayFlow({
        amountUsd: priceCents / 100,
        label: `@${username} Membership`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          chargeGooglePay({ data: { creatorId, paymentToken } }),
      });
      if (attemptIdRef.current !== myAttempt) return;
      if (out.kind === "cancelled") return;
      if (out.kind === "timeout" || out.kind === "error" || !out.result.ok) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }
      invalidateMembershipQueries();
      toast.success("Membership payment confirmed");
      handleClose();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyMode(null);
      }
    }
  }

  return (
    <>
      <Button
        variant="outline"
        className="max-w-full"
        onClick={() => setOpen(true)}
        aria-label={`Subscribe to @${username}`}
      >
        <CalendarDays className="size-4" />
        {membership.data ? "Subscribed" : `Subscribe · ${price}/month`}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
        <DialogContent
          hideClose
          className="border-white/15 bg-black text-white sm:max-w-md"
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
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {membership.data ? (
            <div className="space-y-3">
              <p className="text-sm text-white/80">
                Access until{" "}
                {membership.data.paid_until
                  ? new Date(membership.data.paid_until).toLocaleDateString()
                  : ""}
              </p>
              <button
                type="button"
                disabled={busy || membership.data.cancel_at_period_end}
                onClick={() => void cancelRenewal()}
                className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black disabled:opacity-50"
              >
                {busyMode === "cancel"
                  ? "Processing..."
                  : membership.data.cancel_at_period_end
                    ? "Renewal canceled"
                    : "Cancel monthly renewal"}
              </button>
            </div>
          ) : isOwn ? (
            <p className="text-sm text-white/80">
              This is your offer. You can&apos;t subscribe to yourself.
            </p>
          ) : !auth.user ? (
            <button
              type="button"
              onClick={() => {
                handleClose();
                void auth.signIn();
              }}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Sign in to subscribe
            </button>
          ) : noMethodsAvailable ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-white/15 bg-zinc-950 p-4 text-center text-sm text-white">
                {PAYMENTS_UNAVAILABLE_MESSAGE}
              </div>
              <button
                type="button"
                onClick={handleCloseToFeed}
                className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
              >
                Close
              </button>
            </div>
          ) : failedMessage ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-red-500/40 bg-zinc-950 p-4 text-center text-sm font-semibold text-white">
                {failedMessage}
              </div>
              <button
                type="button"
                onClick={handleCloseToFeed}
                className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
              >
                Close
              </button>
            </div>
          ) : venmoDone ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-emerald-500/40 bg-zinc-950 p-3 text-sm text-white">
                Send ${venmoDone.amountUsd} to @{venmoDone.recipient} on Venmo to complete your
                membership for @{username}.
              </div>
              <a
                href={venmoDone.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3D95CE] text-sm font-bold text-white"
              >
                <Wallet className="h-4 w-4" />
                Open Venmo
                <ExternalLink className="h-4 w-4" />
              </a>
              <button
                type="button"
                onClick={handleClose}
                className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
              >
                Close
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-lg font-semibold text-white">{price} / month</p>
              <p className="text-sm text-white/70">
                Exclusive posts from @{username}. Pay with Venmo or Google Pay.
              </p>

              {busy && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-zinc-950 px-3 py-2.5 text-sm text-white">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Processing...
                  </span>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-lg border border-white/25 bg-black px-3 py-1 text-xs font-bold text-white"
                  >
                    Close
                  </button>
                </div>
              )}

              <div className="space-y-2">
                {venmoAvailable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void payWithVenmo()}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#3D95CE] text-sm font-bold text-white disabled:opacity-50"
                  >
                    {busyMode === "venmo" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Wallet className="h-4 w-4" />
                    )}
                    {busyMode === "venmo" ? "Processing..." : "Pay with Venmo"}
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void payWithGooglePay()}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold text-black disabled:opacity-50"
                >
                  {busyMode === "gpay" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Wallet className="h-4 w-4" />
                  )}
                  {busyMode === "gpay" ? "Processing..." : "Pay with Google Pay"}
                </button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
