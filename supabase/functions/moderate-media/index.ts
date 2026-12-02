/**
 * Supabase Edge Function: moderate-media
 *
 * Postgres can classify text synchronously, but it cannot look at a picture.
 * Every image / video frame Auto Ban needs to see is written to
 * `moderation_media_queue` by the `safety_media_rescan` trigger. This function
 * drains that queue, asks Sightengine (or Hive) what is in the media, and hands
 * the verdict back to `safety_apply_media_verdict()`, which performs the same
 * two-step takedown as the text path:
 *
 *   (a) INSERT into hidden_content with thumbnail_url + thumbnail_blurred
 *   (b) UPDATE the original row SET hidden_at = now(), hidden_reason = ...
 *
 * Deploy:
 *   supabase functions deploy moderate-media --no-verify-jwt
 *   supabase secrets set SIGHTENGINE_API_USER=... SIGHTENGINE_API_SECRET=...
 *   # optional fallback:
 *   supabase secrets set HIVE_API_KEY=...
 *
 * Schedule it (every minute) with pg_cron + pg_net, or call it from the app:
 *   select net.http_post(
 *     url := 'https://<project>.supabase.co/functions/v1/moderate-media',
 *     headers := jsonb_build_object('Authorization', 'Bearer <service_role_key>')
 *   );
 */

type QueueRow = {
  id: string;
  content_type: string;
  content_id: string;
  media_kind: string;
  media_url: string;
  attempts: number;
  created_at: string;
};

type Verdict = Record<string, unknown>;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const SIGHTENGINE_USER = Deno.env.get("SIGHTENGINE_API_USER") ?? "";
const SIGHTENGINE_SECRET = Deno.env.get("SIGHTENGINE_API_SECRET") ?? "";
const HIVE_KEY = Deno.env.get("HIVE_API_KEY") ?? "";

const SIGHTENGINE_MODELS = "nudity-2.1,gore-2.0,violence,offensive-2.0";
const VIDEO_KINDS = new Set(["frame", "dm_video", "story_video", "group_video", "live"]);
const VIDEO_EXT = /\.(mp4|mov|webm|m3u8|m4v)(\?|#|$)/i;

const STORAGE_PREFIX = "storage:";
const SIGNED_URL_TTL_SECONDS = 900;

/**
 * Uploads in this app are stored in PRIVATE buckets and the queue holds a
 * `storage:<path>` reference, not a URL. Sightengine cannot fetch that, so
 * every scan used to fail before it started. These are the buckets a queued
 * media reference can point at, tried in order.
 */
const STORAGE_BUCKETS = [
  "videos",
  "dm-media",
  "direct-messages",
  "dating-photos",
  "profile-covers",
  "avatars",
  "gifs",
  "sounds",
  "age-verification",
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    throw new Error(`${fn} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Highest nudity / gore / violence score in a verdict (0-1). */
function verdictScore(verdict: Verdict): number {
  const nudity = (verdict["nudity"] as Record<string, unknown> | undefined) ?? {};
  const gore = (verdict["gore"] as Record<string, unknown> | undefined) ?? {};
  const violence = (verdict["violence"] as Record<string, unknown> | undefined) ?? {};
  return Math.max(
    num(nudity["sexual_activity"]),
    num(nudity["sexual_display"]),
    num(nudity["erotic"]),
    num(nudity["very_suggestive"]) * 0.8,
    num(gore["prob"]),
    num(violence["prob"]),
  );
}

/**
 * Sightengine's video endpoint returns one verdict per sampled frame in
 * `frames[]`. The old code only looked at the top-level keys, so a video could
 * never score above zero no matter what was in it. Collapse to the worst frame.
 */
function worstFrame(verdict: Verdict): Verdict {
  const frames = Array.isArray(verdict["frames"]) ? (verdict["frames"] as Verdict[]) : [];
  if (frames.length === 0) return verdict;

  let worst: Verdict = {};
  let worstScore = -1;
  for (const frame of frames) {
    const score = verdictScore(frame);
    if (score > worstScore) {
      worstScore = score;
      worst = frame;
    }
  }
  return { ...worst, provider: verdict["provider"] ?? worst["provider"] };
}

/** Exchange a `storage:<path>` reference for a short-lived signed URL. */
async function toFetchableUrl(mediaUrl: string): Promise<string | null> {
  if (typeof mediaUrl !== "string" || !mediaUrl.startsWith(STORAGE_PREFIX)) {
    return mediaUrl || null;
  }
  const path = mediaUrl.slice(STORAGE_PREFIX.length).trim();
  if (!path) return null;

  for (const bucket of STORAGE_BUCKETS) {
    const res = await fetch(
      `${SUPABASE_URL}/storage/v1/object/sign/${bucket}/${path
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          apikey: SERVICE_KEY,
          authorization: `Bearer ${SERVICE_KEY}`,
        },
        body: JSON.stringify({ expiresIn: SIGNED_URL_TTL_SECONDS }),
      },
    );
    if (!res.ok) continue;
    const data = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const signed = data.signedURL ?? data.signedUrl;
    if (signed) {
      return signed.startsWith("http") ? signed : `${SUPABASE_URL}/storage/v1${signed}`;
    }
  }
  return null;
}

/** Sightengine image check. Returns the provider's raw JSON. */
async function sightengineImage(url: string): Promise<Verdict> {
  const params = new URLSearchParams({
    models: SIGHTENGINE_MODELS,
    api_user: SIGHTENGINE_USER,
    api_secret: SIGHTENGINE_SECRET,
    url,
  });
  const res = await fetch(`https://api.sightengine.com/1.0/check.json?${params}`);
  const data = (await res.json()) as Verdict;
  if (data["status"] && data["status"] !== "success") {
    throw new Error(`sightengine image: ${JSON.stringify(data["error"] ?? data)}`);
  }
  return data;
}

/**
 * Sightengine video check. It samples frames server-side, which is exactly what
 * "check video frames" means for a long upload we cannot decode in an edge
 * function. Sync mode caps at ~60s of video; longer videos return a partial
 * verdict rather than nothing.
 */
async function sightengineVideo(url: string): Promise<Verdict> {
  const params = new URLSearchParams({
    models: SIGHTENGINE_MODELS,
    api_user: SIGHTENGINE_USER,
    api_secret: SIGHTENGINE_SECRET,
    url,
  });
  const res = await fetch(`https://api.sightengine.com/1.0/video/check-sync.json?${params}`);
  const data = (await res.json()) as Verdict;
  if (data["status"] && data["status"] !== "success") {
    throw new Error(`sightengine video: ${JSON.stringify(data["error"] ?? data)}`);
  }
  return data;
}

/** Hive fallback for images. Normalised into the shape Postgres expects. */
async function hiveImage(url: string): Promise<Verdict> {
  const res = await fetch("https://api.thehive.ai/api/v2/task/sync", {
    method: "POST",
    headers: {
      authorization: `Token ${HIVE_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) throw new Error(`hive ${res.status}`);
  const data = (await res.json()) as Record<string, unknown>;
  const statusArr = data["status"] as Array<Record<string, unknown>> | undefined;
  const responseArr = statusArr?.[0]?.["response"] as
    | Array<Record<string, unknown>>
    | undefined;
  const classes =
    (responseArr?.[0]?.["output"] as Array<{ class_name?: string; score?: number }> | undefined) ??
    [];

  const score = (names: string[]) =>
    classes
      .filter((c) => names.includes((c.class_name ?? "").toLowerCase()))
      .reduce((max, c) => Math.max(max, Number(c.score ?? 0)), 0);

  return {
    nudity: {
      sexual_activity: score(["explicit_nudity", "sexual_activity", "yes_sexual_activity"]),
      sexual_display: score(["explicit_nudity", "yes_sexual_nudity", "nudity"]),
      erotic: score(["suggestive_nudity", "erotic"]),
    },
    gore: { prob: score(["gore", "yes_gore"]) },
    violence: { prob: score(["violence", "yes_violence"]) },
    provider: "hive",
  };
}

async function classify(url: string, mediaKind: string): Promise<Verdict> {
  const isVideo = VIDEO_KINDS.has(mediaKind) || VIDEO_EXT.test(url);

  if (SIGHTENGINE_USER && SIGHTENGINE_SECRET) {
    return isVideo ? await sightengineVideo(url) : await sightengineImage(url);
  }
  if (HIVE_KEY && !isVideo) {
    return await hiveImage(url);
  }
  throw new Error("No visual moderation provider configured");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST" && req.method !== "GET") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }

  const auth = req.headers.get("authorization") ?? "";
  if (!SERVICE_KEY || auth !== `Bearer ${SERVICE_KEY}`) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  const url = new URL(req.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 25), 1), 100);

  let queue: QueueRow[] = [];
  try {
    queue = (await rpc<QueueRow[]>("moderation_media_pending", { _limit: limit })) ?? [];
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "queue read failed" }, 500);
  }

  const results: Array<Record<string, unknown>> = [];

  for (const row of queue) {
    try {
      const fetchable = await toFetchableUrl(row.media_url);
      if (!fetchable) throw new Error("media file could not be resolved to a signed URL");

      const verdict = await classify(fetchable, row.media_kind);
      const outcome = await rpc<string>("safety_apply_media_verdict", {
        _content_type: row.content_type,
        _content_id: row.content_id,
        _verdict: worstFrame(verdict),
        _media_url: row.media_url,
        _media_kind: row.media_kind,
      });
      results.push({
        content_type: row.content_type,
        content_id: row.content_id,
        media_kind: row.media_kind,
        outcome,
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "scan failed";
      try {
        await rpc<void>("safety_media_failed", {
          _content_type: row.content_type,
          _content_id: row.content_id,
          _error: message,
          _media_kind: row.media_kind,
        });
      } catch {
        // The queue row will be retried on the next run regardless.
      }
      results.push({
        content_type: row.content_type,
        content_id: row.content_id,
        media_kind: row.media_kind,
        outcome: "error",
        error: message,
      });
    }
  }

  return json({ ok: true, scanned: queue.length, results });
});
