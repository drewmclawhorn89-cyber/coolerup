/**
 * Auto Ban · media scan runner (server only)
 *
 * Postgres can classify text by itself, but it cannot look at a picture or a
 * video frame. Those rows land in `moderation_media_queue` and nothing in the
 * repo ever drained that queue — which is why a video with a clean caption and
 * explicit footage stayed visible forever.
 *
 * This module is the missing consumer. It runs on the app server (Lovable
 * Cloud) with the service-role key, so it needs no separate edge-function
 * deploy and no cron:
 *
 *   1. every upload kicks `scanQueue()` for that one video,
 *   2. Admin > Hidden / Taken Down can drain the whole backlog,
 *   3. `sweepExistingContent()` runs the text sweep over old rows first.
 *
 * Two bugs are fixed here as well:
 *   * uploads store `storage:<path>` in a PRIVATE bucket; Sightengine cannot
 *     fetch that, so we exchange it for a short-lived signed URL first.
 *   * Sightengine's video endpoint returns one verdict per sampled frame in
 *     `frames[]`; the old code only read the top-level keys, so a video could
 *     never score above zero.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * The generated Database type predates the Auto Ban tables, so the queue and
 * the safety_* RPCs are not in it. Use an untyped client for those calls only.
 */
const db = supabaseAdmin as unknown as SupabaseClient;

const STORAGE_PREFIX = "storage:";

/** Buckets a queued media URL can point at. Tried in order. */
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
] as const;

const SIGNED_URL_TTL_SECONDS = 15 * 60;

const VIDEO_KINDS = new Set(["frame", "dm_video", "story_video", "group_video", "live"]);
const VIDEO_EXT = /\.(mp4|mov|webm|m3u8|m4v)(\?|#|$)/i;

export type MediaVerdict = {
  flagged?: boolean;
  explicit?: boolean;
  kind?: string;
  provider?: string;
  nudity?: {
    sexual_activity?: number;
    sexual_display?: number;
    erotic?: number;
    very_suggestive?: number;
  };
  gore?: { prob?: number };
  violence?: { prob?: number };
  frames?: MediaVerdict[];
  [key: string]: unknown;
};

export type QueueRow = {
  id: string;
  content_type: string;
  content_id: string;
  media_kind: string;
  media_url: string;
  attempts: number;
};

export type ScanSummary = {
  ok: boolean;
  scanned: number;
  hidden: number;
  clean: number;
  errors: number;
  provider: string | null;
  results: Array<Record<string, unknown>>;
};

/** Which visual provider is configured, if any. */
export function providerName(): "sightengine" | "hive" | null {
  if (process.env["SIGHTENGINE_API_USER"] && process.env["SIGHTENGINE_API_SECRET"]) {
    return "sightengine";
  }
  if (process.env["HIVE_API_KEY"]) return "hive";
  return null;
}

/** True when the media URL is one of our private-bucket references. */
export function isStorageRef(url: string): boolean {
  return typeof url === "string" && url.startsWith(STORAGE_PREFIX);
}

/** The storage path inside a `storage:` reference (null for normal URLs). */
export function storagePathOf(url: string): string | null {
  if (!isStorageRef(url)) return null;
  const path = url.slice(STORAGE_PREFIX.length).trim();
  return path.length > 0 ? path : null;
}

/**
 * Turn a queued media URL into something an external provider can fetch.
 * Signed URLs are short-lived and the bucket is private, so this is the only
 * way Sightengine can see the file.
 */
export async function toFetchableUrl(url: string): Promise<string | null> {
  const path = storagePathOf(url);
  if (!path) return url || null;

  for (const bucket of STORAGE_BUCKETS) {
    const { data, error } = await supabaseAdmin.storage
      .from(bucket)
      .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
    if (!error && data?.signedUrl) return data.signedUrl;
  }
  return null;
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Collapse a video verdict (one entry per sampled frame) into the single
 * worst frame. Sightengine returns `{ frames: [...] }` for `/video/check-sync`;
 * reading only the top level is why video scans always scored 0.
 */
export function worstFrame(verdict: MediaVerdict): MediaVerdict {
  const frames = Array.isArray(verdict.frames) ? verdict.frames : [];
  if (frames.length === 0) return verdict;

  let worst: MediaVerdict = {};
  let worstScore = -1;
  for (const frame of frames) {
    const score = verdictScore(frame);
    if (score > worstScore) {
      worstScore = score;
      worst = frame;
    }
  }
  const provider = verdict.provider ?? worst.provider;
  return provider ? { ...worst, provider } : { ...worst };
}

/** Highest nudity / gore / violence score in a verdict (0–1). */
export function verdictScore(verdict: MediaVerdict): number {
  const nudity = verdict.nudity ?? {};
  return Math.max(
    num(nudity.sexual_activity),
    num(nudity.sexual_display),
    num(nudity.erotic),
    num(nudity.very_suggestive) * 0.8,
    num(verdict.gore?.prob),
    num(verdict.violence?.prob),
  );
}

/** True when the provider says the media breaks the rules. */
export function isFlagged(verdict: MediaVerdict): boolean {
  if (verdict.flagged === true || verdict.explicit === true) return true;
  return verdictScore(verdict) >= 0.55;
}

async function sightengineImage(url: string): Promise<MediaVerdict> {
  const params = new URLSearchParams({
    models: "nudity-2.1,gore-2.0,violence,offensive-2.0",
    api_user: process.env["SIGHTENGINE_API_USER"] ?? "",
    api_secret: process.env["SIGHTENGINE_API_SECRET"] ?? "",
    url,
  });
  const res = await fetch(`https://api.sightengine.com/1.0/check.json?${params}`);
  const data = (await res.json()) as MediaVerdict & {
    status?: string;
    error?: unknown;
  };
  if (data.status && data.status !== "success") {
    throw new Error(`sightengine image: ${JSON.stringify(data.error ?? data)}`);
  }
  return { ...data, provider: "sightengine" };
}

async function sightengineVideo(url: string): Promise<MediaVerdict> {
  const params = new URLSearchParams({
    models: "nudity-2.1,gore-2.0,violence,offensive-2.0",
    api_user: process.env["SIGHTENGINE_API_USER"] ?? "",
    api_secret: process.env["SIGHTENGINE_API_SECRET"] ?? "",
    url,
  });
  const res = await fetch(`https://api.sightengine.com/1.0/video/check-sync.json?${params}`);
  const data = (await res.json()) as MediaVerdict & {
    status?: string;
    error?: unknown;
  };
  if (data.status && data.status !== "success") {
    throw new Error(`sightengine video: ${JSON.stringify(data.error ?? data)}`);
  }
  return { ...data, provider: "sightengine" };
}

async function hiveImage(url: string): Promise<MediaVerdict> {
  const res = await fetch("https://api.thehive.ai/api/v2/task/sync", {
    method: "POST",
    headers: {
      authorization: `Token ${process.env["HIVE_API_KEY"] ?? ""}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) throw new Error(`hive ${res.status}`);
  const data = (await res.json()) as Record<string, unknown>;
  const statusArr = data["status"] as Array<Record<string, unknown>> | undefined;
  const responseArr = statusArr?.[0]?.["response"] as Array<Record<string, unknown>> | undefined;
  const classes =
    (responseArr?.[0]?.["output"] as Array<{ class_name?: string; score?: number }> | undefined) ??
    [];

  const score = (names: string[]) =>
    classes
      .filter((c) => names.includes((c.class_name ?? "").toLowerCase()))
      .reduce((max, c) => Math.max(max, Number(c.score ?? 0)), 0);

  return {
    provider: "hive",
    nudity: {
      sexual_activity: score(["explicit_nudity", "sexual_activity", "yes_sexual_activity"]),
      sexual_display: score(["explicit_nudity", "yes_sexual_nudity", "nudity"]),
      erotic: score(["suggestive_nudity", "erotic"]),
    },
    gore: { prob: score(["gore", "yes_gore"]) },
    violence: { prob: score(["violence", "yes_violence"]) },
  };
}

export async function classifyMedia(url: string, mediaKind: string): Promise<MediaVerdict> {
  const provider = providerName();
  if (!provider) throw new Error("No visual moderation provider configured");

  const isVideo = VIDEO_KINDS.has(mediaKind) || VIDEO_EXT.test(url);

  if (provider === "sightengine") {
    return isVideo ? await sightengineVideo(url) : await sightengineImage(url);
  }
  if (isVideo) throw new Error("Hive fallback only supports images");
  return await hiveImage(url);
}

/** Pending queue rows, oldest first. `contentId` narrows to one upload. */
export async function pendingQueue(limit: number, contentId?: string): Promise<QueueRow[]> {
  let query = db
    .from("moderation_media_queue")
    .select("id, content_type, content_id, media_kind, media_url, attempts")
    .eq("status", "pending")
    .lt("attempts", 5)
    .order("priority", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(Math.max(1, Math.min(limit, 100)));

  if (contentId) query = query.eq("content_id", contentId);

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as QueueRow[];
}

export async function pendingMediaCount(): Promise<number> {
  const { count, error } = await db
    .from("moderation_media_queue")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");
  if (error) throw error;
  return count ?? 0;
}

async function applyVerdict(row: QueueRow, verdict: MediaVerdict): Promise<string> {
  const { data, error } = await db.rpc("safety_apply_media_verdict", {
    _content_type: row.content_type,
    _content_id: row.content_id,
    _verdict: worstFrame(verdict),
    _media_url: row.media_url,
    _media_kind: row.media_kind,
  });
  if (error) throw error;
  return typeof data === "string" ? data : "unknown";
}

async function failRow(row: QueueRow, message: string): Promise<void> {
  await db.rpc("safety_media_failed", {
    _content_type: row.content_type,
    _content_id: row.content_id,
    _error: message.slice(0, 500),
    _media_kind: row.media_kind,
  });
}

/**
 * Drain up to `limit` pending media rows. Each row is independent: one bad
 * file never stops the rest of the queue.
 */
export type ResolveSummary = {
  checked: number;
  hidden: number;
  skipped: number;
  errors: number;
};

/**
 * Resolve queued media without a visual provider.
 *
 * The queue is only ever cleared by a pixel scan, and a pixel scan needs an API
 * key. With no key the rows sat at 'pending' forever, which looked like work in
 * progress but was really a stalled queue. This calls the database resolver,
 * which hides anything with 2+ distinct serious reports and marks the rest
 * 'skipped' so the backlog stops growing.
 */
export async function resolvePendingWithoutProvider(limit = 500): Promise<ResolveSummary> {
  const { data, error } = await db.rpc("safety_media_resolve_pending", {
    _limit: Math.max(1, Math.min(limit, 5000)),
  });
  if (error) throw new Error(error.message);

  const row = (data ?? {}) as Record<string, unknown>;
  const num = (value: unknown): number => {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  };

  return {
    checked: num(row["checked"]),
    hidden: num(row["hidden"]),
    skipped: num(row["skipped"]),
    errors: num(row["errors"]),
  };
}

/** Put skipped / errored queue rows back in line for a real pixel scan. */
export async function requeueMedia(): Promise<number> {
  const { data, error } = await db.rpc("safety_media_requeue", {});
  if (error) throw new Error(error.message);
  const n = typeof data === "number" ? data : Number(data);
  return Number.isFinite(n) ? n : 0;
}

export type QueueStats = {
  pending: number;
  done: number;
  skipped: number;
  error: number;
  oldest: string | null;
};

/** Honest queue counts so 'pending' is never mistaken for progress. */
export async function queueStats(): Promise<QueueStats> {
  const { data, error } = await db.rpc("safety_media_queue_stats", {});
  if (error) throw new Error(error.message);

  const row = (data ?? {}) as Record<string, unknown>;
  const num = (value: unknown): number => {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  };

  return {
    pending: num(row["pending"]),
    done: num(row["done"]),
    skipped: num(row["skipped"]),
    error: num(row["error"]),
    oldest: typeof row["oldest"] === "string" ? row["oldest"] : null,
  };
}

export async function scanQueue(options?: {
  limit?: number;
  contentId?: string;
}): Promise<ScanSummary> {
  const limit = Math.max(1, Math.min(options?.limit ?? 25, 100));
  const provider = providerName();
  const summary: ScanSummary = {
    ok: true,
    scanned: 0,
    hidden: 0,
    clean: 0,
    errors: 0,
    provider,
    results: [],
  };

  if (!provider) {
    // No pixel scanner configured. Do not leave the queue stalled: resolve it
    // with the signals Postgres already has (report counts) so content that
    // people keep flagging still disappears.
    const resolved = await resolvePendingWithoutProvider(limit);
    return {
      ...summary,
      ok: true,
      provider: null,
      scanned: resolved.checked,
      hidden: resolved.hidden,
      clean: resolved.skipped,
      errors: resolved.errors,
      results: [
        {
          content_type: "queue",
          content_id: "resolve",
          media_kind: "report-only",
          outcome: "resolved",
          error: "no visual provider configured",
        },
      ],
    };
  }

  const rows = await pendingQueue(limit, options?.contentId);

  for (const row of rows) {
    summary.scanned += 1;
    try {
      const fetchable = await toFetchableUrl(row.media_url);
      if (!fetchable) throw new Error("media file could not be resolved to a signed URL");

      const verdict = await classifyMedia(fetchable, row.media_kind);
      const outcome = await applyVerdict(row, verdict);

      if (outcome === "hidden" || outcome === "review") summary.hidden += 1;
      else summary.clean += 1;

      summary.results.push({
        content_type: row.content_type,
        content_id: row.content_id,
        media_kind: row.media_kind,
        outcome,
      });
    } catch (e) {
      summary.errors += 1;
      const message = e instanceof Error ? e.message : "scan failed";
      try {
        await failRow(row, message);
      } catch {
        // The row stays pending and is retried on the next run.
      }
      summary.results.push({
        content_type: row.content_type,
        content_id: row.content_id,
        media_kind: row.media_kind,
        outcome: "error",
        error: message,
      });
    }
  }

  return summary;
}

/**
 * Scan content that already exists. The text sweep hides old captions; the
 * queue drain then covers thumbnails/frames for the same rows.
 */
export async function sweepExistingContent(limit = 5000): Promise<{
  text: Record<string, unknown>;
  media: ScanSummary;
}> {
  const { data, error } = await db.rpc("safety_sweep", {
    _limit: Math.max(1, Math.min(limit, 20000)),
  });
  if (error) throw error;

  const media = await scanQueue({ limit: 100 });
  return {
    text: (data ?? {}) as unknown as Record<string, unknown>,
    media,
  };
}
