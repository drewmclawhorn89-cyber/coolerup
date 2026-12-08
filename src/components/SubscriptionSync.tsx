import { useEffect } from "react";
import { toast } from "sonner";

import { useAuth } from "@/hooks/useAuth";
import { clearAccountSubscriptionCache, loadAccountSubscription } from "@/lib/accountSubscriptions";
import { refreshLifetime } from "@/lib/subscription";
import { claimChristmasVip } from "@/lib/christmas-vip";

/**
 * Keeps the cached account subscription in step with the signed-in user.
 *
 * Also the place the Christmas Day VIP drop is applied: every load inside the
 * Dec 25-26 window asks the database for the free month. The RPC is idempotent,
 * so this is safe to run on every mount and on every device — it only ever
 * toasts the first time a grant actually lands.
 */
export function SubscriptionSync() {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;
  const handle = auth.handle;

  useEffect(() => {
    if (!userId) {
      clearAccountSubscriptionCache();
      return;
    }
    void loadAccountSubscription(userId, handle);
    if (handle) {
      void refreshLifetime(handle);
    }
  }, [userId, handle]);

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
      // Re-read the merged account view so the badge and perk gates agree with
      // the grant the database just wrote.
      void loadAccountSubscription(userId, handle);
    });

    return () => {
      cancelled = true;
    };
  }, [userId, handle]);

  return null;
}
