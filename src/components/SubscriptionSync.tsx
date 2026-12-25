import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { clearAccountSubscriptionCache, loadAccountSubscription } from "@/lib/accountSubscriptions";
import { claimChristmasVip } from "@/lib/christmas-vip";
import { notifyPaidVideoChanged, resetPaidVideoCache } from "@/lib/paidVideos";
import { refreshLifetime } from "@/lib/subscription";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Keeps the cached account subscription and server grants in step with Postgres
 * for the signed-in user across devices, without rendering any UI.
 */
export function SubscriptionSync() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const userId = auth.user?.id ?? null;
  const handle = auth.handle;

  useEffect(() => {
    if (!userId) {
      clearAccountSubscriptionCache();
      resetPaidVideoCache();
      return;
    }
    void loadAccountSubscription(userId, handle);
    if (handle) {
      void refreshLifetime(handle);
    }

    let lastFocusSyncAt = Date.now();
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusSyncAt < 60_000) return;
      lastFocusSyncAt = now;
      void loadAccountSubscription(userId, handle);
      if (handle) void refreshLifetime(handle);
    };
    window.addEventListener("focus", onFocus);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      if (UUID_RE.test(userId) && typeof supabase.channel === "function") {
        channel = supabase
          .channel(`account-sync:${userId}`)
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
          .subscribe();
      }
    } catch {
      // Realtime optional in unit tests / offline mode
    }

    return () => {
      window.removeEventListener("focus", onFocus);
      if (channel && typeof supabase.removeChannel === "function") {
        void supabase.removeChannel(channel);
      }
    };
  }, [userId, handle, queryClient]);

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
