import { supabase } from "@/integrations/supabase/client";
import { untypedDb } from "@/lib/untypedDb";
import { resolveVideoUrl, type Video } from "@/lib/loop";
import { filterVideosForPrivacy } from "@/lib/privateAccount";
import { filterPrivateVideos } from "@/lib/videoPrivacy";

/**
 * A copyright-safe "original sound". `audio_url` always points at the audio
 * track of a real user video (the source video file), never a commercial song.
 */
export type SoundSource = "own" | "youtube" | "apple";

export type Sound = {
  id: string;
  /** Null for library sounds (e.g. the Christmas carols) that aren't a video's audio. */
  original_video_id: string | null;
  /** Empty for YouTube songs — those stream from YouTube, never a stored file. */
  audio_url: string;
  title: string;
  creator_username: string;
  uses_count: number;
  created_at: string;
  /** "own" = a Coolerup file, "youtube" = streamed from YouTube's embed player. */
  source?: SoundSource | null;
  /** Watch link for a YouTube song, e.g. https://www.youtube.com/watch?v=… */
  youtube_url?: string | null;
  /** Apple Music share link for an externally streamed song. */
  apple_music_url?: string | null;
  /** Cover art. YouTube songs use the video thumbnail. */
  cover_url?: string | null;
  /**
   * Who owns this sound row. Null for shared library/catalogue sounds (e.g. the
   * Christmas carols) and pre-existing YouTube rows. RLS uses this to decide
   * who may edit or delete the row.
   */
  user_id?: string | null;
};

/** True when this song plays from YouTube instead of a Coolerup audio file. */
export function isYouTubeSound(sound: Pick<Sound, "source" | "youtube_url"> | null | undefined) {
  return sound?.source === "youtube" && Boolean(sound.youtube_url);
}

/** True when this song is linked from Apple Music. */
export function isAppleMusicSound(
  sound: Pick<Sound, "source" | "apple_music_url"> | null | undefined,
) {
  return sound?.source === "apple" && Boolean(sound.apple_music_url);
}

/** Cover image for a song, or null when it only has a generated gradient. */
export function soundCoverUrl(
  sound: Pick<Sound, "cover_url" | "youtube_url"> | null | undefined,
): string | null {
  if (!sound) return null;
  if (sound.cover_url) return sound.cover_url;
  if (sound.youtube_url) {
    const id = youtubeIdFromUrl(sound.youtube_url);
    if (id) return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  }
  return null;
}

/** Pull the video id out of any YouTube watch/short/embed link. */
export function youtubeIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "youtu.be") return parsed.pathname.split("/")[1] || null;
    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      if (parsed.pathname === "/watch") return parsed.searchParams.get("v");
      const match = /^\/(shorts|embed|live)\/([A-Za-z0-9_-]+)/.exec(parsed.pathname);
      if (match?.[2]) return match[2];
    }
    return null;
  } catch {
    return null;
  }
}

export const SOUND_NAME_PARAM_PREFIX = "name:";

export function encodeSoundNameParam(soundName: string): string {
  return `${SOUND_NAME_PARAM_PREFIX}${encodeURIComponent(soundName.trim())}`;
}

export function decodeSoundNameParam(param: string): string | null {
  if (!param?.startsWith(SOUND_NAME_PARAM_PREFIX)) return null;
  try {
    const decoded = decodeURIComponent(param.slice(SOUND_NAME_PARAM_PREFIX.length)).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

function escapeIlikeExact(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Resolved per-session so the feed doesn't refetch the same sound per card. */
const soundCache = new Map<string, Sound | null>();
const soundInflight = new Map<string, Promise<Sound | null>>();

export function getCachedSound(id: string | null | undefined): Sound | null {
  if (!id) return null;
  return soundCache.get(id) ?? null;
}

export function cacheSound(sound: Sound | null | undefined) {
  if (!sound) return;
  soundCache.set(sound.id, sound);
  for (const [key, cached] of soundCache.entries()) {
    if (key.startsWith(SOUND_NAME_PARAM_PREFIX) && cached?.id === sound.id) {
      soundCache.delete(key);
    }
  }
}

/** Load a sound by id (or `name:<encoded title>`), deduping concurrent lookups. */
export async function getSound(id: string): Promise<Sound | null> {
  if (soundCache.has(id)) return soundCache.get(id) ?? null;
  const pending = soundInflight.get(id);
  if (pending) return pending;

  const soundName = decodeSoundNameParam(id);
  const promise = (async () => {
    try {
      const { data, error } = soundName
        ? await supabase
            .from("sounds")
            .select("*")
            .ilike("title", escapeIlikeExact(soundName))
            .order("uses_count", { ascending: false })
            .limit(1)
            .maybeSingle()
        : await supabase.from("sounds").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      const sound = (data as Sound | null) ?? null;
      soundCache.set(id, sound);
      if (sound) soundCache.set(sound.id, sound);
      return sound;
    } catch {
      soundCache.set(id, null);
      return null;
    } finally {
      soundInflight.delete(id);
    }
  })();

  soundInflight.set(id, promise);
  return promise;
}

/**
 * Trending sounds for the "Use sound from video" picker.
 * Ordered by uses_count desc, exactly like TikTok's sound discovery list.
 */
export async function getTrendingSounds(limit = 20, query = ""): Promise<Sound[]> {
  const q = query.trim().replace(/[%,()]/g, "");
  let request = supabase
    .from("sounds")
    .select("*")
    .order("uses_count", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(Math.max(1, Math.min(50, limit)));

  if (q) request = request.or(`title.ilike.%${q}%,creator_username.ilike.%${q}%`);

  const { data, error } = await request;
  if (error) throw error;
  const sounds = (data ?? []) as Sound[];
  sounds.forEach(cacheSound);
  return sounds;
}

/**
 * The 10 "Christmas - ..." sounds by @coolerup, shown as their own section in
 * the sound picker while the Christmas update is live.
 */
export async function getChristmasSounds(): Promise<Sound[]> {
  const { data, error } = await supabase
    .from("sounds")
    .select("*")
    .eq("creator_username", "coolerup")
    .ilike("title", "Christmas - %")
    .order("title", { ascending: true });

  if (error) throw error;
  const sounds = (data ?? []) as Sound[];
  sounds.forEach(cacheSound);
  return sounds;
}

/** Default page size for Music tab lists and search results. */
export const MUSIC_PAGE_SIZE = 10;

/**
 * Original sounds in the library, most-used first (paginated).
 */
export async function getAllSounds(limit = MUSIC_PAGE_SIZE, offset = 0): Promise<Sound[]> {
  const safeLimit = Math.max(1, Math.min(500, limit));
  const from = Math.max(0, offset);
  const { data, error } = await supabase
    .from("sounds")
    .select("*")
    .neq("source", "youtube")
    .order("uses_count", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, from + safeLimit - 1);

  if (error) {
    // Fallback if `source` filter behaves unexpectedly on legacy null values
    const legacy = await supabase
      .from("sounds")
      .select("*")
      .order("uses_count", { ascending: false })
      .order("created_at", { ascending: false })
      .range(from, from + safeLimit - 1);
    if (legacy.error) throw legacy.error;
    const sounds = ((legacy.data ?? []) as Sound[]).filter((s) => s.source !== "youtube");
    sounds.forEach(cacheSound);
    return sounds;
  }
  const sounds = ((data ?? []) as Sound[]).filter((s) => s.source !== "youtube");
  sounds.forEach(cacheSound);
  return sounds;
}

/**
 * Server-side paginated Music search across both Coolerup sounds and YouTube songs.
 */
export async function searchSoundsCatalog(
  query: string,
  limit = MUSIC_PAGE_SIZE,
  offset = 0,
): Promise<Sound[]> {
  const q = query.trim().replace(/[%,()]/g, "");
  if (!q) return [];
  const safeLimit = Math.max(1, Math.min(50, limit));
  const from = Math.max(0, offset);
  const { data, error } = await supabase
    .from("sounds")
    .select("*")
    .or(`title.ilike.%${q}%,creator_username.ilike.%${q}%`)
    .order("uses_count", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, from + safeLimit - 1);

  if (error) throw error;
  const sounds = (data ?? []) as Sound[];
  sounds.forEach(cacheSound);
  return sounds;
}

/**
 * Every video using this sound (matching `sound_id` OR the same `sound_name`),
 * newest first (the sound page grid).
 */
export async function getSoundVideos(
  soundIdOrParam: string,
  knownSoundName?: string | null,
): Promise<Video[]> {
  const nameFromParam = decodeSoundNameParam(soundIdOrParam);
  let targetSoundName = knownSoundName?.trim() || nameFromParam || null;
  if (!targetSoundName && !nameFromParam) {
    const soundRow = await getSound(soundIdOrParam);
    targetSoundName = soundRow?.title?.trim() || null;
  }

  const matchingSoundIds = new Set<string>();
  if (!nameFromParam && soundIdOrParam) matchingSoundIds.add(soundIdOrParam);
  if (targetSoundName) {
    const { data: sameNameSounds } = await supabase
      .from("sounds")
      .select("id")
      .ilike("title", escapeIlikeExact(targetSoundName))
      .limit(50);
    for (const row of (sameNameSounds ?? []) as { id: string }[]) {
      if (row.id) matchingSoundIds.add(row.id);
    }
  }

  const ids = [...matchingSoundIds];
  const withSoundNameCols =
    "id, user_id, username, caption, video_url, likes_count, comments_count, shares_count, views_count, reposts_count, created_at, sound_id, sound_name, is_tiktok, tiktok_id, tiktok_author, source_provider, source_url, has_external_watermark, original_source, is_private, hidden, hidden_at";
  const baseCols =
    "id, username, caption, video_url, likes_count, comments_count, shares_count, reposts_count, created_at, sound_id";

  const collected: Video[] = [];
  const collect = (rows: Video[] | null | undefined) => {
    for (const r of rows ?? []) collected.push(r);
  };

  if (ids.length > 0) {
    const first = await untypedDb
      .from("videos")
      .select(withSoundNameCols)
      .in("sound_id", ids)
      .order("created_at", { ascending: false });
    if (first.error) {
      const fallback = await untypedDb
        .from("videos")
        .select(baseCols)
        .in("sound_id", ids)
        .order("created_at", { ascending: false });
      if (fallback.error) throw fallback.error;
      collect(fallback.data as unknown as Video[]);
    } else {
      collect(first.data as unknown as Video[]);
    }
  }

  if (targetSoundName) {
    const byName = await untypedDb
      .from("videos")
      .select(withSoundNameCols)
      .eq("sound_name", targetSoundName)
      .order("created_at", { ascending: false });
    if (!byName.error) {
      collect(byName.data as unknown as Video[]);
    } else if (!/sound_name|column|schema cache/i.test(`${byName.error.message ?? ""}`)) {
      throw byName.error;
    }
  }

  const seen = new Set<string>();
  const deduped = collected
    .filter((v) => {
      if (!v?.id || seen.has(v.id)) return false;
      if (v.hidden === true || v.hidden_at) return false;
      seen.add(v.id);
      return true;
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .map((v) => ({ ...v, reposts: v.reposts_count ?? 0 }));

  return filterVideosForPrivacy(await filterPrivateVideos(deduped));
}

/**
 * Create the "Original sound" row for an uploaded video and point the video at
 * it. The database also does this in an INSERT trigger; this helper keeps the
 * flow explicit and gives the client the new sound id immediately.
 */
export async function createSoundFromVideo(videoId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("create_sound_from_video", { _video_id: videoId });
  if (error) {
    // The trigger may have already created it, or the RPC may not be deployed.
    return null;
  }
  const id = (data as string | null) ?? null;
  if (id) soundCache.delete(id);
  return id;
}

/**
 * Attach a sound to a video ("Use this sound"). The RPC updates uses_count for
 * both the old and new sound atomically.
 */
export async function useSound(videoId: string, soundId: string | null): Promise<boolean> {
  const { error } = await supabase.rpc("set_video_sound", {
    _video_id: videoId,
    _sound_id: soundId as string,
  });
  if (error) {
    console.error("Couldn't attach sound", error);
    return false;
  }
  if (soundId) soundCache.delete(soundId);
  return true;
}

/** Bump a sound's usage counter (used when a post is published). */
export async function incrementSoundUse(soundId: string): Promise<void> {
  const { error } = await supabase.rpc("increment_sound_use", { _sound_id: soundId });
  if (error) console.error("Couldn't increment sound uses", error);
}

/** Resolve a sound's audio source (handles the `storage:` prefix). */
export function soundAudioUrl(sound: Pick<Sound, "audio_url"> | null | undefined): Promise<string> {
  if (!sound?.audio_url) return Promise.resolve("");
  return resolveVideoUrl(sound.audio_url);
}

/** "613 videos using this sound" */
export function formatUses(count: number): string {
  const n = Math.max(0, count);
  return `${n.toLocaleString()} ${n === 1 ? "video" : "videos"} using this sound`;
}

/** Client-side fallback title, matching the SQL helper. */
export function soundTitleForVideo(caption: string, username: string): string {
  const clean = (caption ?? "").replace(/\s*\[\[(song:[^\]]*|full|baked)\]\]\s*/gi, "").trim();
  return clean || `Original sound - @${username}`;
}

export type ResolveSoundNameInput = {
  /** Explicitly chosen sound title (Coolerup sound or YouTube song). */
  chosenSoundTitle?: string | null | undefined;
  /** Song attached to a photo/post. */
  song?:
    { title?: string | null | undefined; artist?: string | null | undefined } | null | undefined;
  /** Real audio/music title returned by an external source (TikTok/Instagram/YouTube). */
  sourceSoundName?: string | null | undefined;
  /** External source identifier ("youtube", "tiktok", "instagram", "pexels", etc.). */
  sourceProvider?: string | null | undefined;
  /** Original title of an external video (used when the source has no separate sound name). */
  sourceTitle?: string | null | undefined;
  /** Creator username (with or without leading @). */
  username?: string | null | undefined;
};

/**
 * Resolve the canonical `sound_name` to persist on a video/post and display on the feed:
 *   1. Attached photo/post song (`Title · Artist` or `Title`)
 *   2. Chosen Coolerup or YouTube sound (`chosenSoundTitle`, e.g. `"Song Name - Artist"`)
 *   3. Source-provided audio/music title (`sourceSoundName`)
 *   4. For external imports (YouTube, TikTok, Instagram, Pexels, etc.), the source video's original title
 *   5. Coolerup original recording/upload with no song -> `"Original sound - @username"`
 */
export function resolveVideoSoundName(input: ResolveSoundNameInput): string {
  const songTitle = input.song?.title?.trim() ?? "";
  if (songTitle) {
    const artist = input.song?.artist?.trim() ?? "";
    return (artist ? `${songTitle} · ${artist}` : songTitle).slice(0, 140);
  }

  const chosen = input.chosenSoundTitle?.trim() ?? "";
  if (chosen) return chosen.slice(0, 140);

  const sourceSound = input.sourceSoundName?.trim() ?? "";
  if (sourceSound) return sourceSound.slice(0, 140);

  const provider = (input.sourceProvider ?? "").trim().toLowerCase();
  const cleanTitle = (input.sourceTitle ?? "")
    .replace(/\s*\[\[(song:[^\]]*|full|baked)\]\]\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (provider && cleanTitle) {
    return cleanTitle.slice(0, 140);
  }

  const handle = (input.username ?? "").trim().replace(/^@/, "") || "creator";
  return `Original sound - @${handle}`.slice(0, 140);
}

/* ===========================================================================
 * Music tab
 *
 * Everything below reads the SAME `public.sounds` table the Sounds player
 * already uses. No new songs are introduced, and nothing is fetched from
 * YouTube/Spotify — `audio_url` is always a Coolerup-owned file.
 * =========================================================================== */

/** A sound counts as a "full song" once its file runs longer than this. */
export const FULL_SONG_SECONDS = 25;

/** Top Songs — the most-used sounds in Coolerup, 10 at a time. */
export async function getTopSounds(limit = MUSIC_PAGE_SIZE, offset = 0): Promise<Sound[]> {
  const safeLimit = Math.max(1, Math.min(50, limit));
  const from = Math.max(0, offset);
  const { data, error } = await supabase
    .from("sounds")
    .select("*")
    .order("uses_count", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, from + safeLimit - 1);

  if (error) throw error;
  const sounds = ((data ?? []) as Sound[]).filter((s) => s.source !== "youtube");
  sounds.forEach(cacheSound);
  return sounds;
}

/** Trending Sounds — sounds people actually used in videos this week, 10 at a time. */
export async function getTrendingSoundsThisWeek(
  limit = MUSIC_PAGE_SIZE,
  offset = 0,
): Promise<Sound[]> {
  const safeLimit = Math.max(1, Math.min(50, limit));
  const from = Math.max(0, offset);
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("sounds")
    .select("*")
    .gte("created_at", since)
    .order("uses_count", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, from + safeLimit - 1);

  if (error) throw error;
  let sounds = ((data ?? []) as Sound[]).filter((s) => s.source !== "youtube");

  // A quiet week shouldn't leave the row empty — fall back to the all-time
  // chart on the initial page.
  if (offset === 0 && !sounds.length) sounds = await getTopSounds(safeLimit, 0);
  sounds.forEach(cacheSound);
  return sounds;
}

/** Ids of every sound the signed-in user saved with the heart button. */
export async function getSavedSoundIds(): Promise<Set<string>> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Set();

  const { data, error } = await supabase
    .from("saved_sounds")
    .select("sound_id")
    .eq("user_id", user.id);
  if (error) throw error;
  return new Set(((data ?? []) as { sound_id: string }[]).map((r) => r.sound_id));
}

/** "Your Sounds" — the saved songs, newest save first, paginated 10 at a time. */
export async function getSavedSounds(limit = MUSIC_PAGE_SIZE, offset = 0): Promise<Sound[]> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const safeLimit = Math.max(1, Math.min(100, limit));
  const from = Math.max(0, offset);
  const { data, error } = await supabase
    .from("saved_sounds")
    .select("sound_id, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .range(from, from + safeLimit - 1);
  if (error) throw error;

  const ids = ((data ?? []) as { sound_id: string }[]).map((r) => r.sound_id);
  if (!ids.length) return [];

  const { data: rows, error: soundsError } = await supabase
    .from("sounds")
    .select("*")
    .in("id", ids);
  if (soundsError) throw soundsError;

  const byId = new Map(((rows ?? []) as Sound[]).map((s) => [s.id, s]));
  const ordered = ids.map((id) => byId.get(id)).filter((s): s is Sound => Boolean(s));
  ordered.forEach(cacheSound);
  return ordered;
}

/** Save (heart) a sound. Idempotent. */
export async function saveSound(soundId: string): Promise<boolean> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;

  const { error } = await supabase
    .from("saved_sounds")
    .upsert({ user_id: user.id, sound_id: soundId }, { onConflict: "user_id,sound_id" });
  if (error) {
    console.error("Couldn't save sound", error);
    return false;
  }
  return true;
}

/** Remove a sound from "Your Sounds". Idempotent. */
export async function unsaveSound(soundId: string): Promise<boolean> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;

  const { error } = await supabase
    .from("saved_sounds")
    .delete()
    .eq("user_id", user.id)
    .eq("sound_id", soundId);
  if (error) {
    console.error("Couldn't unsave sound", error);
    return false;
  }
  return true;
}

/**
 * Measured length of a sound file, in seconds. Cached for the session so
 * scrolling back and forth doesn't re-download metadata.
 *
 * `null` means "we couldn't read it" — the UI then treats the song as a clip
 * rather than claiming it's a full song.
 */
const durationCache = new Map<string, number | null>();

export async function probeSoundDuration(
  sound: Pick<Sound, "id" | "audio_url">,
): Promise<number | null> {
  if (durationCache.has(sound.id)) return durationCache.get(sound.id) ?? null;
  if (!sound.audio_url) {
    durationCache.set(sound.id, null);
    return null;
  }

  const seconds = await new Promise<number | null>((resolve) => {
    let settled = false;
    const done = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      resolve(value);
    };

    const el = new Audio();
    el.preload = "metadata";
    el.muted = true;
    const timer = setTimeout(() => done(null), 5000);

    el.addEventListener("loadedmetadata", () => {
      const d = el.duration;
      done(Number.isFinite(d) && d > 0 ? d : null);
    });
    el.addEventListener("error", () => done(null));

    void soundAudioUrl(sound).then((url) => {
      if (!url) return done(null);
      el.src = url;
    });
  });

  durationCache.set(sound.id, seconds);
  return seconds;
}

/** Probe a list of sounds a few at a time so we don't hammer storage. */
export async function probeSoundDurations(
  sounds: Sound[],
  limit = 40,
): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const slice = sounds.slice(0, Math.max(1, limit));
  const BATCH = 6;
  for (let i = 0; i < slice.length; i += BATCH) {
    const batch = slice.slice(i, i + BATCH);
    const results = await Promise.all(batch.map((s) => probeSoundDuration(s)));
    batch.forEach((s, j) => out.set(s.id, results[j] ?? null));
  }
  return out;
}

/** Cached duration, or undefined when it hasn't been probed yet. */
export function getKnownDuration(soundId: string): number | null | undefined {
  return durationCache.get(soundId);
}

/** True when we've measured this sound and it's a real full-length track. */
export function isFullSong(soundId: string): boolean {
  const d = durationCache.get(soundId);
  return typeof d === "number" && d >= FULL_SONG_SECONDS;
}

/**
 * Cover art. The `sounds` table has no `cover_url` column, and inventing one
 * would mean storing fake images — so each song gets a stable gradient derived
 * from its id. Same song always looks the same, and it needs no network.
 */
const COVER_PALETTES = [
  ["#f97316", "#db2777"],
  ["#8b5cf6", "#3b82f6"],
  ["#06b6d4", "#22c55e"],
  ["#eab308", "#f97316"],
  ["#ec4899", "#8b5cf6"],
  ["#14b8a6", "#0ea5e9"],
  ["#ef4444", "#f59e0b"],
  ["#6366f1", "#ec4899"],
] as const;

export function soundCoverGradient(soundId: string): string {
  let hash = 0;
  for (let i = 0; i < soundId.length; i++) hash = (hash * 31 + soundId.charCodeAt(i)) >>> 0;
  const [from, to] = COVER_PALETTES[hash % COVER_PALETTES.length]!;
  return `linear-gradient(135deg, ${from}, ${to})`;
}

/** "1.2K plays" — the Music tab wording for `uses_count`. */
export function formatPlays(count: number): string {
  const n = Math.max(0, count);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M plays`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K plays`;
  return `${n} ${n === 1 ? "play" : "plays"}`;
}

/** "0:42" */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}
