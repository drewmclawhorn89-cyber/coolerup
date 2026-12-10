/**
 * The TikTok sync engine.
 *
 * One function, called from two places:
 *   - the cron route  (src/routes/api/tiktok/sync.ts), every 15 minutes
 *   - the admin panel ("Sync now")
 *
 * It is deliberately boring: read settings, read enabled sources, resolve each
 * source into a handful of videos, insert the ones we have never seen, write a
 * run row. Every failure is recorded per source instead of thrown, so one dead
 * creator cannot stop the other sources from syncing.
 *
 * Concurrency: the cron path claims its slot through `tiktok_claim_run()`,
 * which takes an advisory lock and refuses to start when a run is already in
 * flight or the last one was too recent. A manual run skips the interval check
 * but still refuses to overlap.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseTikTokInput, shortCaption, type TikTokImportOutcome } from "./tiktok";
import { resolveVideoSoundName } from "./sounds";
import { listSourceVideos, tiktokDiscoveryStatus } from "./tiktok.server";

const db = supabaseAdmin as unknown as SupabaseClient;

export type TikTokSyncSettings = {
  enabled: boolean;
  interval_minutes: number;
  max_per_source: number;
  owner_user_id: string | null;
  auto_publish: boolean;
};

export type TikTokSyncSummary = {
  runId: string | null;
  status: "ok" | "partial" | "error" | "skipped";
  sourcesChecked: number;
  videosAdded: number;
  videosSkipped: number;
  message: string;
};

const DEFAULT_SETTINGS: TikTokSyncSettings = {
  enabled: true,
  interval_minutes: 15,
  max_per_source: 5,
  owner_user_id: null,
  auto_publish: true,
};

/** Read the single settings row, falling back to sane defaults. */
export async function loadTikTokSettings(): Promise<TikTokSyncSettings> {
  const { data } = await db
    .from("tiktok_sync_settings")
    .select("enabled, interval_minutes, max_per_source, owner_user_id, auto_publish")
    .eq("id", 1)
    .maybeSingle();
  if (!data) return { ...DEFAULT_SETTINGS };
  const row = data as Partial<TikTokSyncSettings>;
  return {
    enabled: row.enabled ?? DEFAULT_SETTINGS.enabled,
    interval_minutes: row.interval_minutes ?? DEFAULT_SETTINGS.interval_minutes,
    max_per_source: row.max_per_source ?? DEFAULT_SETTINGS.max_per_source,
    owner_user_id: row.owner_user_id ?? null,
    auto_publish: row.auto_publish ?? DEFAULT_SETTINGS.auto_publish,
  };
}

/**
 * The Coolerup account that ingested rows are attributed to.
 *
 * Order of preference:
 *   1. `tiktok_sync_settings.owner_user_id` — the pinned account.
 *   2. The oldest `admin`/`owner` in `user_roles`.
 *
 * The handle is resolved from `profiles` so the feed can label the card with a
 * real Coolerup account instead of the TikTok creator. The TikTok creator is
 * still recorded in `tiktok_author`, so attribution is not lost.
 */
type TikTokOwner = { userId: string | null; handle: string | null };

async function resolveOwner(settings: TikTokSyncSettings): Promise<TikTokOwner> {
  let userId = settings.owner_user_id;
  if (!userId) {
    const { data } = await db
      .from("user_roles")
      .select("user_id, role, created_at")
      .in("role", ["admin", "owner"])
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    userId = (data as { user_id?: string } | null)?.user_id ?? null;
  }
  if (!userId) return { userId: null, handle: null };

  const { data: profile } = await db
    .from("profiles")
    .select("handle")
    .eq("id", userId)
    .maybeSingle();
  const handle = (profile as { handle?: string | null } | null)?.handle?.trim() || null;
  return { userId, handle };
}

async function finishRun(runId: string, summary: Omit<TikTokSyncSummary, "runId">): Promise<void> {
  await db
    .from("tiktok_sync_runs")
    .update({
      status: summary.status,
      finished_at: new Date().toISOString(),
      sources_checked: summary.sourcesChecked,
      videos_added: summary.videosAdded,
      videos_skipped: summary.videosSkipped,
      message: summary.message.slice(0, 2000),
    })
    .eq("id", runId);
}

export type RunTikTokSyncOptions = {
  trigger: "cron" | "manual";
  /** Manual runs ignore the "last run was too recent" guard. */
  force?: boolean;
};

export async function runTikTokSync(options: RunTikTokSyncOptions): Promise<TikTokSyncSummary> {
  const settings = await loadTikTokSettings();

  if (!settings.enabled && options.trigger === "cron") {
    return {
      runId: null,
      status: "skipped",
      sourcesChecked: 0,
      videosAdded: 0,
      videosSkipped: 0,
      message: "TikTok sync is turned off in settings.",
    };
  }

  // Claim a run slot. Cron goes through the database function (advisory lock +
  // interval guard); a manual run inserts its own row but still bails out when
  // another run is in flight.
  let runId: string | null = null;
  if (options.trigger === "cron") {
    const { data, error } = await db.rpc("tiktok_claim_run", {
      p_trigger: "cron",
      p_interval_minutes: settings.interval_minutes,
    });
    if (error) {
      return {
        runId: null,
        status: "error",
        sourcesChecked: 0,
        videosAdded: 0,
        videosSkipped: 0,
        message: `Could not claim a run slot: ${error.message}`,
      };
    }
    runId = (data as string | null) ?? null;
    if (!runId) {
      return {
        runId: null,
        status: "skipped",
        sourcesChecked: 0,
        videosAdded: 0,
        videosSkipped: 0,
        message: "Another run is in flight, or the last one was too recent.",
      };
    }
  } else {
    const { data: running } = await db
      .from("tiktok_sync_runs")
      .select("id")
      .eq("status", "running")
      .gt("started_at", new Date(Date.now() - 10 * 60_000).toISOString())
      .limit(1)
      .maybeSingle();
    if (running && !options.force) {
      return {
        runId: null,
        status: "skipped",
        sourcesChecked: 0,
        videosAdded: 0,
        videosSkipped: 0,
        message: "A sync is already running.",
      };
    }
    const { data: created, error } = await db
      .from("tiktok_sync_runs")
      .insert({ trigger: "manual" })
      .select("id")
      .single();
    if (error || !created) {
      return {
        runId: null,
        status: "error",
        sourcesChecked: 0,
        videosAdded: 0,
        videosSkipped: 0,
        message: `Could not start a run: ${error?.message ?? "unknown error"}`,
      };
    }
    runId = (created as { id: string }).id;
  }

  try {
    // `videos.user_id` is nullable, so a missing owner is not fatal: the clip
    // still lands in the feed. When an owner exists we attribute the post to
    // that Coolerup account (handle from `profiles`) and keep the TikTok
    // creator in `tiktok_author` for attribution.
    const owner = await resolveOwner(settings);
    const ownerId = owner.userId;
    const posterUsername = owner.handle;

    // Rows written by the retired "creator embed card" fallback are not videos:
    // they carry no `tiktok_id` and cannot play. Clear them out so the feed is
    // only ever real posts.
    await db.from("videos").delete().eq("is_tiktok", true).is("tiktok_id", null);

    const { data: sourceRows, error: sourceError } = await db
      .from("tiktok_sources")
      .select("id, kind, value, label")
      .eq("enabled", true)
      .order("last_synced_at", { ascending: true, nullsFirst: true })
      .limit(50);

    if (sourceError) {
      const summary = {
        status: "error" as const,
        sourcesChecked: 0,
        videosAdded: 0,
        videosSkipped: 0,
        message: `Could not read sources: ${sourceError.message}`,
      };
      await finishRun(runId, summary);
      return { runId, ...summary };
    }

    const sources = (sourceRows ?? []) as {
      id: string;
      kind: string;
      value: string;
      label: string;
    }[];

    let added = 0;
    let skipped = 0;
    let checked = 0;
    const problems: string[] = [];

    for (const source of sources) {
      checked += 1;
      const raw =
        source.kind === "creator"
          ? `@${source.value}`
          : source.kind === "hashtag"
            ? `#${source.value}`
            : source.value;
      const ref = parseTikTokInput(raw);

      if (!ref) {
        await db
          .from("tiktok_sources")
          .update({
            last_error: "Unrecognised source value.",
            last_synced_at: new Date().toISOString(),
          })
          .eq("id", source.id);
        problems.push(`${raw}: unrecognised source`);
        continue;
      }

      const result = await listSourceVideos(ref, settings.max_per_source);

      // Creator sources cannot be enumerated without a Display API token:
      // TikTok serves a login wall to server-side requests and its item_list
      // endpoint is signature-gated. We record the reason and add nothing.
      // The feed only ever contains real, playable posts — never a placeholder
      // widget row standing in for a whole profile.
      if (ref.kind === "creator" && result.items.length === 0) {
        const reason = describeReason(result.reason ?? "creator_discovery_unavailable");
        await db
          .from("tiktok_sources")
          .update({ last_synced_at: new Date().toISOString(), last_error: reason })
          .eq("id", source.id);
        problems.push(`${raw}: ${reason}`);
        continue;
      }

      for (const item of result.items) {
        // Dedupe on the TikTok id. The unique partial index is the real guard;
        // this check just avoids a pointless insert + error round-trip.
        const { data: existing } = await db
          .from("videos")
          .select("id")
          .eq("tiktok_id", item.id)
          .maybeSingle();
        if (existing) {
          skipped += 1;
          continue;
        }

        // Ingested clips go into the short-form feed (`videos`), not the
        // long-form library. `video_url` is the canonical TikTok share URL —
        // the card plays it through TikTok's embed, so nothing is rehosted.
        const soundName = resolveVideoSoundName({
          sourceSoundName: item.soundName,
          sourceProvider: "tiktok",
          sourceTitle: item.title,
          username: posterUsername ?? item.author,
        });
        const insertPayload: Record<string, unknown> = {
          user_id: ownerId,
          username: posterUsername ?? item.author,
          caption: shortCaption(item.title, 300),
          video_url: item.url,
          // `hidden` is the feed's moderation flag: auto-publish off means the
          // clip lands out of the feed for an admin to review first.
          hidden: !settings.auto_publish,
          is_tiktok: true,
          tiktok_id: item.id,
          tiktok_author: item.author,
          has_external_watermark: true,
          original_source: "tiktok",
          sound_name: soundName,
          // Show the original posting date so imports read like native posts.
          ...(item.createdAt ? { created_at: item.createdAt } : {}),
        };
        let { error: insertError } = await db.from("videos").insert(insertPayload);
        for (let attempt = 0; attempt < 3 && insertError; attempt += 1) {
          const msg = insertError.message ?? "";
          let removed = false;
          for (const col of ["sound_name", "has_external_watermark", "original_source"]) {
            if ((msg.includes(col) || /column|schema cache/i.test(msg)) && col in insertPayload) {
              delete insertPayload[col];
              removed = true;
            }
          }
          if (!removed) break;
          ({ error: insertError } = await db.from("videos").insert(insertPayload));
        }

        if (insertError) {
          // A unique violation means another run got there first: that is a
          // skip, not a failure.
          if (/duplicate key|unique/i.test(insertError.message)) {
            skipped += 1;
          } else {
            problems.push(`${raw}: ${insertError.message}`);
          }
          continue;
        }
        added += 1;
      }

      await db
        .from("tiktok_sources")
        .update({
          last_synced_at: new Date().toISOString(),
          last_error: result.reason ? describeReason(result.reason) : null,
        })
        .eq("id", source.id);

      if (result.reason) problems.push(`${raw}: ${describeReason(result.reason)}`);
    }

    const status: TikTokSyncSummary["status"] = problems.length === 0 ? "ok" : "partial";
    const message =
      sources.length === 0
        ? "No enabled sources yet — add a TikTok creator or video link in the admin panel."
        : problems.length === 0
          ? `Checked ${checked} source(s), added ${added}, skipped ${skipped}.`
          : `Checked ${checked} source(s), added ${added}, skipped ${skipped}. Notes: ${problems
              .slice(0, 8)
              .join("; ")}`;

    const summary = {
      status,
      sourcesChecked: checked,
      videosAdded: added,
      videosSkipped: skipped,
      message,
    };
    await finishRun(runId, summary);
    return { runId, ...summary };
  } catch (err) {
    const summary = {
      status: "error" as const,
      sourcesChecked: 0,
      videosAdded: 0,
      videosSkipped: 0,
      message: err instanceof Error ? err.message : "Unexpected sync failure.",
    };
    await finishRun(runId, summary);
    return { runId, ...summary };
  }
}

export type TikTokImportSummary = {
  runId: string | null;
  added: number;
  duplicate: number;
  failed: number;
  results: TikTokImportOutcome[];
  message: string;
};

/**
 * Import a batch of individual TikTok video links as real feed rows.
 *
 * This is the only token-free path to genuine TikTok videos: oEmbed describes
 * one known post at a time, so a link in means a real `tiktok_id` out, played
 * through TikTok's own embed player. Nothing is downloaded or rehosted.
 *
 * Every link is resolved independently — one dead post cannot abort the batch.
 */
export async function importTikTokVideos(links: string[]): Promise<TikTokImportSummary> {
  const settings = await loadTikTokSettings();
  const owner = await resolveOwner(settings);
  const results: TikTokImportOutcome[] = [];
  let added = 0;
  let duplicate = 0;
  let failed = 0;

  const { data: runRow } = await db
    .from("tiktok_sync_runs")
    .insert({ trigger: "manual" })
    .select("id")
    .maybeSingle();
  const runId = (runRow as { id: string } | null)?.id ?? null;

  const seen = new Set<string>();

  for (const raw of links) {
    const input = raw.trim();
    if (!input) continue;

    const ref = parseTikTokInput(input);
    if (!ref || (ref.kind !== "video" && ref.kind !== "short")) {
      results.push({
        input,
        status: "invalid",
        message: "not a single-video link (paste a /video/<id> URL)",
        tiktokId: null,
      });
      failed += 1;
      continue;
    }

    const result = await listSourceVideos(ref, 1);
    const item = result.items[0];
    if (!item) {
      results.push({
        input,
        status: "unavailable",
        message: describeReason(result.reason ?? "oembed_unavailable"),
        tiktokId: null,
      });
      failed += 1;
      continue;
    }

    if (seen.has(item.id)) {
      results.push({
        input,
        status: "duplicate",
        message: "repeated in this batch",
        tiktokId: item.id,
      });
      duplicate += 1;
      continue;
    }
    seen.add(item.id);

    const { data: existing } = await db
      .from("videos")
      .select("id")
      .eq("tiktok_id", item.id)
      .maybeSingle();
    if (existing) {
      results.push({
        input,
        status: "duplicate",
        message: "already in the feed",
        tiktokId: item.id,
      });
      duplicate += 1;
      continue;
    }

    const soundName = resolveVideoSoundName({
      sourceSoundName: item.soundName,
      sourceProvider: "tiktok",
      sourceTitle: item.title,
      username: owner.handle ?? item.author,
    });
    const insertPayload: Record<string, unknown> = {
      user_id: owner.userId,
      username: owner.handle ?? item.author,
      caption: shortCaption(item.title, 300),
      video_url: item.url,
      hidden: !settings.auto_publish,
      is_tiktok: true,
      tiktok_id: item.id,
      tiktok_author: item.author,
      has_external_watermark: true,
      original_source: "tiktok",
      sound_name: soundName,
    };
    let { error: insertError } = await db.from("videos").insert(insertPayload);
    for (let attempt = 0; attempt < 3 && insertError; attempt += 1) {
      const msg = insertError.message ?? "";
      let removed = false;
      for (const col of ["sound_name", "has_external_watermark", "original_source"]) {
        if ((msg.includes(col) || /column|schema cache/i.test(msg)) && col in insertPayload) {
          delete insertPayload[col];
          removed = true;
        }
      }
      if (!removed) break;
      ({ error: insertError } = await db.from("videos").insert(insertPayload));
    }

    if (insertError) {
      if (/duplicate key|unique/i.test(insertError.message)) {
        results.push({
          input,
          status: "duplicate",
          message: "already in the feed",
          tiktokId: item.id,
        });
        duplicate += 1;
      } else {
        results.push({
          input,
          status: "error",
          message: insertError.message,
          tiktokId: item.id,
        });
        failed += 1;
      }
      continue;
    }

    results.push({ input, status: "added", message: item.title || item.id, tiktokId: item.id });
    added += 1;
  }

  const message = `Imported ${added}, ${duplicate} already present, ${failed} failed.`;
  if (runId) {
    await finishRun(runId, {
      status: failed === 0 ? "ok" : added > 0 ? "partial" : "error",
      sourcesChecked: links.length,
      videosAdded: added,
      videosSkipped: duplicate + failed,
      message,
    });
  }

  return { runId, added, duplicate, failed, results, message };
}

/** Turn a machine reason code into something an admin can act on. */
export function describeReason(reason: string): string {
  if (reason === "no_token") return "creator discovery needs TIKTOK_ACCESS_TOKEN";
  if (reason === "creator_discovery_unavailable")
    return "creator handles need TIKTOK_ACCESS_TOKEN — paste individual video links instead";
  if (reason === "hashtag_sources_need_research_api")
    return "hashtag sources need TikTok Research API access";
  if (reason === "profile_no_video_ids") return "TikTok served a login wall instead of the profile";
  if (reason === "profile_unreachable") return "could not reach the TikTok profile page";
  if (reason === "profile_metadata_unavailable")
    return "found videos but could not read their details";
  if (reason === "oembed_unavailable") return "TikTok would not describe this video";
  if (reason === "short_link_unresolved") return "could not expand the short link";
  if (reason === "no_videos") return "the account has no videos to sync";
  if (reason.startsWith("token_belongs_to_"))
    return `your token belongs to ${reason.replace("token_belongs_to_", "")}, not this creator`;
  if (reason.startsWith("display_api_"))
    return `Display API error (${reason.replace("display_api_", "")})`;
  if (reason.startsWith("profile_"))
    return `profile request failed (${reason.replace("profile_", "")})`;
  return reason;
}

export { tiktokDiscoveryStatus };
