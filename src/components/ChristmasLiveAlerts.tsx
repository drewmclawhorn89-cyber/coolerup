import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import {
  CHRISTMAS_LIVE_SLUG,
  CHRISTMAS_LIVE_TITLE,
  useChristmasLiveClock,
} from "@/lib/christmasLive";

/**
 * The two in-app alerts for Christmas Live.
 *
 *   Dec 24, 6:00 PM  -> "Christmas Live tomorrow!"
 *   Dec 25, 11:30 AM -> "Christmas Live in 30 min!"
 *
 * Only fires for people who tapped "Set reminder", and each alert is written
 * back to `event_reminders` so it can never fire twice on the same account.
 * Mounted once at the root, so it works on every screen.
 */

const ALERTS = [
  {
    id: "day-before",
    column: "reminded_day_before" as const,
    // Dec 24 18:00 -> Dec 25 00:00
    matches: (now: Date) =>
      now.getMonth() === 11 && now.getDate() === 24 && now.getHours() >= 18,
    title: "Christmas Live tomorrow! 🎄",
    body: "Coolerup Christmas Live starts Dec 25 at 12 PM.",
  },
  {
    id: "half-hour",
    column: "reminded_half_hour" as const,
    // Dec 25 11:30 -> Dec 25 12:00
    matches: (now: Date) =>
      now.getMonth() === 11 &&
      now.getDate() === 25 &&
      (now.getHours() === 11 ? now.getMinutes() >= 30 : false),
    title: "Christmas Live in 30 min! 🎤",
    body: "The stage opens at 12 PM. Tap to join.",
  },
];

export function ChristmasLiveAlerts({ userId }: { userId?: string | undefined }) {
  const now = useChristmasLiveClock();
  const fired = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!userId) return;

    const due = ALERTS.filter((alert) => alert.matches(now) && !fired.current.has(alert.id));
    if (due.length === 0) return;

    let cancelled = false;
    void (async () => {
      const { data: event } = await supabase
        .from("christmas_live_event")
        .select("id")
        .eq("slug", CHRISTMAS_LIVE_SLUG)
        .maybeSingle();
      if (!event || cancelled) return;

      const { data: reminder } = await supabase
        .from("event_reminders")
        .select("id, remind, reminded_day_before, reminded_half_hour")
        .eq("user_id", userId)
        .eq("event_id", event.id)
        .maybeSingle();
      if (!reminder?.remind || cancelled) return;

      for (const alert of due) {
        if (reminder[alert.column]) {
          fired.current.add(alert.id);
          continue;
        }
        fired.current.add(alert.id);
        toast(CHRISTMAS_LIVE_TITLE, {
          description: `${alert.title} ${alert.body}`,
          duration: 12_000,
          action: {
            label: "Open",
            onClick: () => {
              globalThis.location?.assign("/christmas-live");
            },
          },
        });
        const patch =
          alert.column === "reminded_day_before"
            ? { reminded_day_before: true, updated_at: new Date().toISOString() }
            : { reminded_half_hour: true, updated_at: new Date().toISOString() };
        await supabase.from("event_reminders").update(patch).eq("id", reminder.id);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [now, userId]);

  return null;
}
