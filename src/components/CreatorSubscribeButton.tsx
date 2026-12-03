import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CalendarDays } from "lucide-react";
import {
  creatorOfferAvailable,
  formatCreatorMonthlyPrice,
  useCreatorSubscriptionOffer,
} from "@/lib/creatorSubscriptionSettings";
import { membershipEnvironment, paidMembershipActive } from "@/lib/creatorMembership";
import { cancelCreatorMembership, confirmCreatorCheckout } from "@/lib/creatorMembership.functions";
import { CreatorMembershipCheckout } from "@/components/CreatorMembershipCheckout";
import { toast } from "sonner";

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
  const env = membershipEnvironment();
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmedSessionRef = useRef<string | null>(null);
  const cancel = useServerFn(cancelCreatorMembership);
  const confirm = useServerFn(confirmCreatorCheckout);

  const membership = useQuery({
    queryKey: ["my-creator-membership", creatorId, auth.user?.id, env],
    enabled: Boolean(auth.user && env),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("creator_memberships")
        .select("*")
        .eq("creator_id", creatorId)
        .eq("subscriber_id", auth.user?.id ?? "")
        .eq("environment", env ?? "")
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

  const completed = useCallback(() => {
    setCheckout(false);
    setOpen(false);
    invalidateMembershipQueries();
    toast.success("Membership payment confirmed");
  }, [invalidateMembershipQueries]);

  useEffect(() => {
    const id = new URL(window.location.href).searchParams.get("membership_session");
    if (!id || !auth.user || !env) return;
    if (confirmedSessionRef.current === id) return;
    confirmedSessionRef.current = id;

    void confirm({ data: { sessionId: id, environment: env } }).then((result) => {
      if ("error" in result) {
        toast.error(result.error);
      } else if ("ok" in result) {
        completed();
        const url = new URL(window.location.href);
        url.searchParams.delete("membership_session");
        window.history.replaceState(null, "", url);
      }
    });
  }, [auth.user?.id, env, confirm, completed]);

  if (!creatorOfferAvailable(offer) && !membership.data) return null;
  const price = offer?.monthly_price_cents
    ? formatCreatorMonthlyPrice(offer.monthly_price_cents)
    : "";

  async function cancelRenewal() {
    if (!membership.data || !env) return;
    setBusy(true);
    try {
      const result = await cancel({ data: { id: membership.data.id, environment: env } });
      if ("error" in result) throw new Error(result.error);
      invalidateMembershipQueries();
      await membership.refetch();
      toast.success("Renewal canceled. Access continues through your paid month.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not cancel");
    } finally {
      setBusy(false);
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
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) setCheckout(false);
        }}
      >
        <DialogContent className={checkout ? "max-h-[90dvh] max-w-2xl overflow-y-auto" : ""}>
          <DialogHeader>
            <DialogTitle>
              {membership.data ? "Your membership" : `Subscribe to @${username}`}
            </DialogTitle>
          </DialogHeader>
          {env === "sandbox" && (
            <p className="text-sm text-muted-foreground">
              Test payment — no real money is charged.
            </p>
          )}
          {membership.data ? (
            <>
              <p className="text-sm">
                Access until{" "}
                {membership.data.paid_until
                  ? new Date(membership.data.paid_until).toLocaleDateString()
                  : ""}
              </p>
              <Button
                disabled={busy || membership.data.cancel_at_period_end}
                onClick={() => void cancelRenewal()}
              >
                {membership.data.cancel_at_period_end
                  ? "Renewal canceled"
                  : "Cancel monthly renewal"}
              </Button>
            </>
          ) : isOwn ? (
            <p className="text-sm">This is your offer. You can't subscribe to yourself.</p>
          ) : !auth.user ? (
            <Button
              onClick={() => {
                setOpen(false);
                void auth.signIn();
              }}
            >
              Sign in to subscribe
            </Button>
          ) : env === null ? (
            <p className="text-sm text-muted-foreground">
              Creator memberships aren&apos;t configured on this deployment yet.
            </p>
          ) : env !== "sandbox" ? (
            <p className="text-sm">
              Real payments are not enabled yet. Creator payout setup is still required.
            </p>
          ) : checkout ? (
            <CreatorMembershipCheckout creatorId={creatorId} onComplete={completed} />
          ) : (
            <>
              <p className="text-lg font-semibold">{price} / month</p>
              <p className="text-sm text-muted-foreground">
                Exclusive posts from @{username}. Renews monthly until canceled. After cancellation,
                access continues until the paid month ends.
              </p>
              <Button onClick={() => setCheckout(true)}>Continue to payment</Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
