import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callerFromRequest, jsonError, jsonOk } from "@/lib/tiktokLinkAuth.server";
import { freshAccessToken, publishVideo, tiktokCaption } from "@/lib/tiktokLink.server";
import { withTikTokSchema } from "@/lib/tiktokDatabase";

/**
 * Posts one of the caller's Coolerup videos to their linked TikTok account.
 *
 * Called right after a successful upload when "Also post to TikTok" is on. The
 * publish is logged to `tiktok_publishes` either way, so a failure is visible in
 * Settings instead of vanishing into the console.
 */
/** A short-lived URL for a file in this app's own video storage, or null. */
async function ownStorageFileUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith("storage:")) {
    const { data } = await supabaseAdmin.storage
      .from("videos")
      .createSignedUrl(url.slice("storage:".length), 60 * 10);
    return data?.signedUrl ?? null;
  }
  const base = process.env["SUPABASE_URL"];
  if (!base) return null;
  try {
    const target = new URL(url);
    const own = new URL(base);
    const ok =
      target.protocol === "https:" &&
      target.host === own.host &&
      target.pathname.startsWith("/storage/v1/object/");
    return ok ? target.href : null;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/api/tiktok/publish")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const caller = await callerFromRequest(request);
        if (!caller) return jsonError("Sign in to post to TikTok.", 401);

        let body: {
          videoId?: string;
          source?: "videos" | "full_videos";
          caption?: string;
          privacyLevel?: string;
        };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return jsonError("Invalid request body.");
        }

        const videoId = body.videoId?.trim();
        if (!videoId) return jsonError("A videoId is required.");

        const auth = await freshAccessToken(caller.userId);
        if (!auth) {
          return jsonError(
            "Your TikTok account isn't linked, or TikTok revoked access. Link it again in Settings.",
            409,
          );
        }

        // Read the row through the service role, but only if this user owns it.
        const source = body.source === "full_videos" ? "full_videos" : "videos";
        let video: { id: string; caption: string | null; video_url: string | null } | null = null;
        if (source === "full_videos") {
          const { data, error: readError } = await supabaseAdmin
            .from("full_videos")
            .select("id, user_id, title, description, video_url")
            .eq("id", videoId)
            .eq("user_id", caller.userId)
            .maybeSingle();
          if (!readError && data) {
            const combined = [data.title, data.description].filter(Boolean).join("\n\n");
            video = { id: data.id, caption: combined || null, video_url: data.video_url };
          }
        } else {
          const { data, error: readError } = await supabaseAdmin
            .from("videos")
            .select("id, user_id, caption, video_url")
            .eq("id", videoId)
            .eq("user_id", caller.userId)
            .maybeSingle();
          if (!readError && data) {
            video = { id: data.id, caption: data.caption, video_url: data.video_url };
          }
        }

        if (!video) return jsonError("That video isn't yours.", 403);

        // Only publish files that live in this app's own storage; never let a
        // row's URL pick where the server connects.
        const fileUrl = await ownStorageFileUrl(video.video_url);
        if (!fileUrl) {
          return jsonError("Only videos uploaded to Coolerup can be posted to TikTok.", 400);
        }

        const caption = (body.caption ?? video.caption ?? "").toString();
        const result = await publishVideo({
          accessToken: auth.token,
          videoUrl: fileUrl,
          caption,
          privacyLevel: body.privacyLevel,
        });

        await withTikTokSchema(supabaseAdmin).from("tiktok_publishes").insert({
          user_id: caller.userId,
          video_id: video.id,
          tiktok_publish_id: result.publishId ?? null,
          status: result.ok ? (result.mode === "inbox" ? "inbox" : "posted") : "failed",
          mode: result.mode,
          caption: tiktokCaption(caption),
          error: result.error ?? null,
        });

        if (!result.ok) return jsonError(result.error ?? "TikTok rejected the post.", 502);

        return jsonOk({
          ok: true,
          mode: result.mode,
          publishId: result.publishId ?? null,
          // The inbox path lands in the user's TikTok drafts, not the public feed.
          message:
            result.mode === "inbox"
              ? "Sent to your TikTok drafts. Open TikTok to finish posting."
              : "Posted to TikTok.",
        });
      },
    },
  },
});
