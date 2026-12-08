import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarDays, X } from "lucide-react";
import { toast } from "sonner";
import { ManualVenmoCheckout } from "@/components/ManualVenmoCheckout";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  creatorOfferAvailable,
  formatCreatorMonthlyPrice,
  useCreatorSubscriptionOffer,
} from "@/lib/creatorSubscriptionSettings";
import { paidMembershipActive } from "@/lib/creatorMembership";
import { cancelCreatorMembership } from "@/lib/creatorMembership.functions";
import {
  PAYMENT_NOT_FOUND_MESSAGE,
  PENDING_PURCHASES_EVENT,
  WAITING_FOR_APPROVAL_MESSAGE,
  usePendingPurchaseStatus,
} from "@/lib/pendingPurchases";
import { PAYMENT_TIMEOUT_MS, withPaymentTimeout } from "@/lib/paymentTimeout";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";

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

  const { purchase: pendingMembership } = usePendingPurchaseStatus({
    userId: auth.user?.id,
    itemType: "creator_membership",
    itemId: creatorId,
    enabled: Boolean(auth.user?.id && creatorId && !membership.data),
    onApproved: () => {
      invalidateMembershipQueries();
      void membership.refetch();
    },
  });

  useEffect(() => {
    const onPending = () => {
      invalidateMembershipQueries();
      void membership.refetch();
    };
    window.addEventListener(PENDING_PURCHASES_EVENT, onPending);
    return () => {
      window.removeEventListener(PENDING_PURCHASES_EVENT, onPending);
    };
  }, [invalidateMembershipQueries, membership]);

  useEffect(() => {
    if (!open) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusyCancel(false);
    }
  }, [open]);

  if (!creatorOfferAvailable(offer) && !membership.data) return null;

  const priceCents = offer?.monthly_price_cents ?? 0;
  const price = priceCents ? formatCreatorMonthlyPrice(priceCents) : "";

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusyCancel(false);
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

  const buttonLabel = membership.data
    ? "Subscribed"
    : pendingMembership?.status === "pending"
      ? WAITING_FOR_APPROVAL_MESSAGE
      : pendingMembership?.status === "declined"
        ? `${PAYMENT_NOT_FOUND_MESSAGE} · Retry`
        : `Subscribe · ${price}/month`;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Subscribe to @${username}`}
        className="inline-flex h-9 max-w-full items-center justify-center gap-2 rounded-md border border-white/25 bg-black px-4 text-sm font-medium text-white"
      >
        <CalendarDays className="size-4 shrink-0" />
        <span className="truncate">{buttonLabel}</span>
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
          ) : (
            <ManualVenmoCheckout
              userId={auth.user.id}
              itemType="creator_membership"
              itemId={creatorId}
              itemLabel={`@${username} Creator Membership`}
              amountCents={priceCents}
              venmoRecipient={DEFAULT_VENMO_RECIPIENT}
              venmoAvailable={Boolean(DEFAULT_VENMO_RECIPIENT)}
              note={`Coolerup @${username} Membership`}
              metadata={{ creatorId, creatorHandle: username }}
              onSignIn={() => {
                handleClose();
                void auth.signIn();
              }}
              onClose={handleClose}
              onApproved={() => {
                invalidateMembershipQueries();
                void membership.refetch();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
