import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  extractFacebookVideoId,
  extractFacebookVideoUrl,
  needsFacebookResolve,
  normalizeFacebookVideoUrl,
  parseFacebookMetadata,
  unwrapFacebookLoginRedirect,
} from "./facebook";
import { MAX_PAID_PRICE_CENTS, MIN_PAID_PRICE_CENTS } from "./paidVideos";

const FACEBOOK_UA = "Mozilla/5.0 (compatible; CoolerupLinkResolver/1.0; +https://coolerup.lovable.app)";

/**
 * Best-effort resolution and OpenGraph metadata fetch for a Facebook video link.
 * Only follows redirects between validated Facebook hosts. Never fails the add
 * when Facebook serves a login wall or throttles scraping.
 */
async function fetchFacebookVideoInfo(startUrl: string): Promise<{
  url: string;
  title: string | null;
  thumbnailUrl: string | null;
  duration: number | null;
}> {
  let current = startUrl;
  let meta: {
    title: string | null;
    thumbnailUrl: string | null;
    duration: number | null;
    canonicalUrl: string | null;
  } = { title: null, thumbnailUrl: null, duration: null, canonicalUrl: null };

  try {
    for (let hop = 0; hop < 5; hop++) {
      const safe = normalizeFacebookVideoUrl(current);
      if (!safe) break;
      const res = await fetch(safe, {
        redirect: "manual",
        headers: {
          "user-agent": FACEBOOK_UA,
          "accept-language": "en-US,en;q=0.9",
          accept: "text/html,application/xhtml+xml",
        },
        signal: AbortSignal.timeout(8000),
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        const nextRaw = unwrapFacebookLoginRedirect(new URL(location, safe).toString());
        const nextSafe = normalizeFacebookVideoUrl(nextRaw);
        if (!nextSafe || nextSafe === safe) break;
        current = nextSafe;
        continue;
      }
      if (res.ok) {
        const html = (await res.text()).slice(0, 400_000);
        meta = parseFacebookMetadata(html);
        if (meta.canonicalUrl && !needsFacebookResolve(meta.canonicalUrl)) {
          current = meta.canonicalUrl;
        }
      }
      break;
    }
  } catch {
    // Keep the validated URL and honest fallback metadata if Facebook blocks scraping.
  }

  const finalUrl =
    extractFacebookVideoUrl(current) ?? normalizeFacebookVideoUrl(current) ?? startUrl;
  return {
    url: finalUrl,
    title: meta.title,
    thumbnailUrl: meta.thumbnailUrl,
    duration: meta.duration,
  };
}

export const addFacebookVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      url: string;
      isPaid?: boolean;
      priceCents?: number | null;
      isMature?: boolean;
      adVideoUrl?: string | null;
    }) => {
      if (typeof input?.url !== "string" || input.url.length > 2048) {
        throw new Error("Paste a valid Facebook link.");
      }
      const url = extractFacebookVideoUrl(input.url);
      if (!url) throw new Error("Paste a valid Facebook video link.");

      const isPaid = input?.isPaid === true;
      let priceCents: number | null = null;
      if (isPaid) {
        const raw = input?.priceCents;
        if (
          typeof raw !== "number" ||
          !Number.isInteger(raw) ||
          raw < MIN_PAID_PRICE_CENTS ||
          raw > MAX_PAID_PRICE_CENTS
        ) {
          throw new Error("Pick a price between $0.50 and $1,000.");
        }
        priceCents = raw;
      }

      if (input?.adVideoUrl) {
        throw new Error("Ads cannot be added to Facebook videos.");
      }

      return { url, isPaid, priceCents, isMature: input?.isMature === true };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: profile } = await supabase
      .from("profiles")
      .select("handle")
      .eq("id", userId)
      .single();
    if (!profile) throw new Error("Finish setting up your profile first.");

    const info = await fetchFacebookVideoInfo(data.url);
    const fbId = extractFacebookVideoId(info.url);
    const isReel = /\/(?:reel|reels|share\/r)\//i.test(info.url);
    const fallbackTitle = fbId
      ? `${isReel ? "Facebook Reel" : "Facebook video"} · ${fbId}`
      : isReel
        ? "Facebook Reel"
        : "Facebook video";
    const title = info.title || fallbackTitle;

    const payload: Record<string, unknown> = {
      user_id: userId,
      username: profile.handle,
      title,
      description: "",
      video_url: info.url,
      thumbnail_url: info.thumbnailUrl,
      is_facebook: true,
      facebook_url: info.url,
      source_provider: "facebook",
      duration: info.duration ?? 0,
      status: "ready",
      category: "All",
      has_external_watermark: true,
      original_source: "facebook",
      sound_name: title.slice(0, 140),
    };
    if (data.isPaid) {
      payload["is_paid"] = true;
      payload["price_cents"] = data.priceCents;
    }
    if (data.isMature) {
      payload["is_mature"] = true;
    }

    let { data: row, error } = await supabase
      .from("full_videos")
      .insert(payload as never)
      .select("*")
      .single();

    // A database that predates optional columns or widened original_source check
    // constraints should still save the Facebook video cleanly.
    const optionalCols = [
      "is_facebook",
      "facebook_url",
      "source_provider",
      "is_paid",
      "price_cents",
      "is_mature",
      "sound_name",
    ];
    for (let attempt = 0; attempt < optionalCols.length + 2 && error; attempt += 1) {
      const errText = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
      let changed = false;

      for (const col of optionalCols) {
        if (errText.includes(col) && col in payload) {
          delete payload[col];
          if (col === "price_cents") delete payload["is_paid"];
          changed = true;
        }
      }

      if (
        !changed &&
        payload["original_source"] === "facebook" &&
        (error.code === "23514" || errText.includes("original_source"))
      ) {
        payload["original_source"] = "other";
        changed = true;
      }

      if (!changed) break;
      ({ data: row, error } = await supabase
        .from("full_videos")
        .insert(payload as never)
        .select("*")
        .single());
    }

    if (error || !row) throw new Error("Could not add the Facebook video. Please try again.");
    return { ...row, status: "ready" as const };
  });
