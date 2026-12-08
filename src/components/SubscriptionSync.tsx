import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { clearAccountSubscriptionCache, loadAccountSubscription } from "@/lib/accountSubscriptions";
import { claimChristmasVip } from "@/lib/christmas-vip";
import { notifyCoinsChanged } from "@/lib/coins";
import { notifyPaidVideoChanged, rememberOwned, resetPaidVideoCache } from "@/lib/paidVideos";
import {
  PAYMENT_NOT_FOUND_MESSAGE,
  PENDING_PURCHASES_EVENT,
  claimApprovedNotification,
  isUuid,
  notifyPendingPurchasesChanged,
  type PendingPurchaseRow,
} from "@/lib/pendingPurchases";
import { myPendingPurchases } from "@/lib/pendingPurchases.functions";
import { refreshLifetime } from "@/lib/subscription";

/**
 * Keeps the cached account subscription and ALL Venmo-purchased unlocks in step
 * with Postgres for the signed-in user across iPhone, Android, and web.
 *
 * Even if the buyer closes a checkout sheet after tapping "I Paid", this global
 * watcher hears the owner's Approval / Decline (via Realtime or pending-only
 * background polling), invalidates cached gates, and shows a confirmation toast.
 */
export function SubscriptionSync() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const userId = auth.user?.id ?? null;
  const handle = auth.handle;

  const [hasPending, setHasPending] = useState(false);
  const knownStatusesRef = useRef<Map<string, string> | null>(null);
  const syncingRef = useRef(false);

  useEffect(() => {
    knownStatusesRef.current = null;
    setHasPending(false);
    if (!userId) {
      clearAccountSubscriptionCache();
      resetPaidVideoCache();
      return;
    }
    void loadAccountSubscription(userId, handle);
    if (handle) {
      void refreshLifetime(handle);
    }
  }, [userId, handle]);

  const applyUnlocksForPurchase = useCallback(
    (row: PendingPurchaseRow) => {
      if (
        row.item_type === "plus" ||
        row.item_type === "pro" ||
        row.item_type === "vip" ||
        row.item_type === "subscription"
      ) {
        if (userId) void loadAccountSubscription(userId, handle);
      } else if (row.item_type === "creator_membership") {
        void queryClient.invalidateQueries({ queryKey: ["my-creator-membership"] });
        void queryClient.invalidateQueries({ queryKey: ["creator-member-access"] });
        void queryClient.invalidateQueries({ queryKey: ["creator-member-posts"] });
      } else if (row.item_type === "paid_video") {
        let kind = row.metadata.kind;
        let videoId = row.metadata.videoId;
        if ((!kind || !videoId) && row.item_id.includes(":")) {
          const [rawKind, rawId] = row.item_id.split(":", 2);
          if ((rawKind === "short" || rawKind === "full") && rawId) {
            kind = rawKind;
            videoId = rawId;
          }
        }
        if (kind && videoId) {
          rememberOwned(kind, videoId);
        }
        notifyPaidVideoChanged();
      } else if (row.item_type === "coins") {
        notifyCoinsChanged();
      }
      notifyPendingPurchasesChanged();
    },
    [userId, handle, queryClient],
  );

  const checkPendingPurchases = useCallback(async () => {
    if (!userId || syncingRef.current) return;
    syncingRef.current = true;
    try {
      const rows = await myPendingPurchases({ data: {} });
      setHasPending(rows.some((r) => r.status === "pending"));

      const prev = knownStatusesRef.current;
      const next = new Map<string, string>();
      for (const row of rows) {
        next.set(row.id, row.status);
        if (prev !== null) {
          const prevStatus = prev.get(row.id);
          if (prevStatus && prevStatus !== "approved" && row.status === "approved") {
            applyUnlocksForPurchase(row);
            if (claimApprovedNotification(row.id)) {
              toast.success(
                row.item_type === "subscription_gift" && row.metadata.generatedCode
                  ? `${row.item_label} approved! Code: ${row.metadata.generatedCode}`
                  : `${row.item_label} approved! Unlocked on your account.`,
              );
            }
          } else if (prevStatus === "pending" && row.status === "declined") {
            toast.error(`${PAYMENT_NOT_FOUND_MESSAGE} — ${row.item_label}`);
          }
        }
      }
      knownStatusesRef.current = next;
    } catch {
      // Ignore network hiccups during background sync
    } finally {
      syncingRef.current = false;
    }
  }, [userId, applyUnlocksForPurchase]);

  useEffect(() => {
    if (!userId) return;
    void checkPendingPurchases();

    const onPendingEvent = () => {
      void checkPendingPurchases();
    };
    const onFocus = () => {
      void checkPendingPurchases();
      void loadAccountSubscription(userId, handle);
    };

    window.addEventListener(PENDING_PURCHASES_EVENT, onPendingEvent);
    window.addEventListener("focus", onFocus);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      if (isUuid(userId) && typeof supabase.channel === "function") {
        channel = supabase
          .channel(`global-unlocks:${userId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "pending_purchases",
              filter: `user_id=eq.${userId}`,
            },
            () => {
              void checkPendingPurchases();
            },
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "user_subscriptions",
              filter: `user_id=eq.${userId}`,
            },
            () => {
              void loadAccountSubscription(userId, handle);
            },
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "creator_memberships",
              filter: `subscriber_id=eq.${userId}`,
            },
            () => {
              void queryClient.invalidateQueries({ queryKey: ["my-creator-membership"] });
              void queryClient.invalidateQueries({ queryKey: ["creator-member-access"] });
              void queryClient.invalidateQueries({ queryKey: ["creator-member-posts"] });
            },
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "video_purchases",
              filter: `buyer_id=eq.${userId}`,
            },
            () => {
              resetPaidVideoCache();
              notifyPaidVideoChanged();
            },
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "gift_card_orders",
              filter: `user_id=eq.${userId}`,
            },
            () => {
              notifyPendingPurchasesChanged();
            },
          )
          .subscribe();
      }
    } catch {
      // Realtime optional in unit tests / offline mode
    }

    return () => {
      window.removeEventListener(PENDING_PURCHASES_EVENT, onPendingEvent);
      window.removeEventListener("focus", onFocus);
      if (channel && typeof supabase.removeChannel === "function") {
        void supabase.removeChannel(channel);
      }
    };
  }, [userId, handle, queryClient, checkPendingPurchases]);

  useEffect(() => {
    if (!userId || !hasPending) return;
    const timer = window.setInterval(() => {
      void checkPendingPurchases();
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [userId, hasPending, checkPendingPurchases]);

  // Christmas Day VIP: one month, free, for everyone, no code to type.
  useEffect(() => {
    if (!userId || !handle) return;
    let cancelled = false;

    void claimChristmasVip(handle).then((result) => {
      if (cancelled || !result || result.alreadyClaimed) return;
      toast.success("Merry Christmas — 1 month of VIP is on us 🎄", {
        description: "Every perk is unlocked until your month runs out.",
        duration: 8000,
      });
      void loadAccountSubscription(userId, handle);
    });

    return () => {
      cancelled = true;
    };
  }, [userId, handle]);

  return null;
}
