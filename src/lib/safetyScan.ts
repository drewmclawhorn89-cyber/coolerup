import { supabase } from "@/integrations/supabase/client";

/**
 * Ask the server to scan a freshly uploaded video.
 *
 * The database already queued the file in `moderation_media_queue`; this is
 * the nudge that drains it. Fire-and-forget on purpose — a moderation outage
 * must never make an upload look like it failed. The queue keeps the row, so
 * Admin > Hidden / Taken Down can always retry it.
 */
export async function kickMediaScan(contentId?: string): Promise<void> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;

    await fetch("/api/moderation/scan", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action: "queue", limit: 5, contentId: contentId ?? null }),
    });
  } catch {
    // Non-fatal: the row stays queued for the next scan.
  }
}
