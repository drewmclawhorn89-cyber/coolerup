import { supabase } from "@/integrations/supabase/client";
import { cacheSound, type Sound } from "@/lib/sounds";
import { untypedDb } from "@/lib/untypedDb";

/**
 * Uploading your own song into the Music tab.
 *
 * An uploaded song is a normal `public.sounds` row with `source = 'own'` and no
 * `original_video_id` (it doesn't come from a video). The audio file lives in
 * the public `sounds` storage bucket under `{user_id}/…`, which is exactly the
 * folder the bucket's RLS policy allows the caller to write to, and the row is
 * stamped with `user_id = auth.uid()` so only the uploader can edit or delete it.
 *
 * `audio_url` stores the bucket's public URL. `soundAudioUrl()` passes public
 * URLs straight through, so playback and offline downloads work with no extra
 * signing step.
 */

/** Storage bucket that holds uploaded audio. Mirrors the RLS migration. */
export const SONG_BUCKET = "sounds";

/**
 * Fallback bucket.
 *
 * The dedicated `sounds` bucket has to be created on the Supabase project
 * (bucket row + object policies). When that step was missed, every upload died
 * with "Bucket not found" and the Music tab was unusable. The `videos` bucket
 * already exists on every deployment, is public, and accepts authenticated
 * writes, so songs go there under `songs/{user_id}/...` until `sounds` exists.
 *
 * The URL still carries the real bucket name, so `songObjectRef()` can work out
 * which bucket an existing song lives in and delete it from the right place.
 */
export const FALLBACK_SONG_BUCKET = "videos";

/**
 * Sub-folder inside the fallback bucket that marks an object as a song.
 *
 * The path is `{user_id}/songs/{id}.{ext}` rather than `songs/{user_id}/...`
 * on purpose: the first path segment stays the caller's uid, so the upload also
 * satisfies a stricter `(storage.foldername(name))[1] = auth.uid()::text` policy
 * if the project has one.
 */
const FALLBACK_FOLDER = "songs";

/** True when a storage error means the bucket itself is absent. */
export function isMissingBucketError(message: string | null | undefined): boolean {
  const text = (message ?? "").toLowerCase();
  return text.includes("bucket not found") || text.includes("nosuchbucket");
}

/**
 * Per-file cap. Keep in sync with the `sounds` bucket's `file_size_limit`
 * (26214400 bytes) set in `20261203000000_fix_sounds_rls.sql`.
 */
export const MAX_SONG_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_SONG_UPLOAD_MB = Math.round(MAX_SONG_UPLOAD_BYTES / (1024 * 1024));
export const MAX_RECORDED_SOUND_SECONDS = 60;

/** Cover art is optional and much smaller than the audio. */
export const MAX_COVER_BYTES = 5 * 1024 * 1024;

/** What the file picker offers. */
export const AUDIO_ACCEPT = "audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.webm";
export const COVER_ACCEPT = "image/jpeg,image/png,image/webp";

const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "m4a",
  "aac",
  "wav",
  "ogg",
  "oga",
  "opus",
  "flac",
  "webm",
  "mp4",
]);

const COVER_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);

const EXT_BY_MIME: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/webm": "webm",
  "video/mp4": "m4a",
  "application/ogg": "ogg",
};

/**
 * A UUID for object names. `crypto.randomUUID` only exists in secure contexts,
 * so an installed app or a LAN dev server on plain http would otherwise throw
 * before the upload even starts.
 */
function newObjectId(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") {
    try {
      return c.randomUUID();
    } catch {
      /* fall through to the manual version */
    }
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  // RFC 4122 v4 layout: version nibble + variant bits.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Turn a storage/Postgres error into something the person uploading can act on.
 *
 * The old code collapsed every failure into "check your connection", which hid
 * a real outage: the `sounds` bucket was missing on the server, so uploads
 * failed with "Bucket not found" and the message blamed the user's wifi.
 */
export function describeUploadError(message: string | null | undefined, fallback: string): string {
  const raw = (message ?? "").trim();
  const text = raw.toLowerCase();

  if (text.includes("bucket not found") || text.includes("nosuchbucket")) {
    return "Song storage isn't set up on the server yet. Please try again later.";
  }
  if (text.includes("exceeded") || text.includes("too large") || text.includes("payload")) {
    return `That file is too big for the server. Songs must be ${MAX_SONG_UPLOAD_MB} MB or smaller.`;
  }
  if (
    text.includes("row-level security") ||
    text.includes("policy") ||
    text.includes("permission")
  ) {
    return "Your account isn't allowed to upload songs right now. Sign out, sign back in, and try again.";
  }
  if (text.includes("jwt") || text.includes("unauthorized") || text.includes("401")) {
    return "Your session expired. Sign in again to upload songs.";
  }
  if (text.includes("mime") || text.includes("content type")) {
    return "That audio format isn't supported. Try an MP3, M4A, WAV, OGG, OPUS or FLAC.";
  }
  if (
    text.includes("failed to fetch") ||
    text.includes("networkerror") ||
    text.includes("network")
  ) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  return raw ? `${fallback} (${raw})` : fallback;
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

/** Best-guess storage extension for an uploaded audio file. */
export function audioExtension(file: File): string {
  const fromName = fileExtension(file.name);
  if (AUDIO_EXTENSIONS.has(fromName)) return fromName === "oga" ? "ogg" : fromName;
  const fromMime = EXT_BY_MIME[(file.type || "").toLowerCase()];
  if (fromMime) return fromMime;
  return "mp3";
}

/** Cover extension, or null when the file isn't an accepted image. */
export function coverExtension(file: File): string | null {
  const fromName = fileExtension(file.name);
  if (COVER_EXTENSIONS.has(fromName)) return fromName === "jpeg" ? "jpg" : fromName;
  const mime = (file.type || "").toLowerCase();
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return null;
}

/**
 * Validate the chosen audio file. Returns a human-readable error, or null when
 * the file is fine. Checked before uploading so a huge file never starts.
 */
export function validateSongFile(file: File | null | undefined): string | null {
  if (!file) return "Choose an audio file first.";
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_SONG_UPLOAD_BYTES) {
    return `Songs must be ${MAX_SONG_UPLOAD_MB} MB or smaller.`;
  }
  const ext = fileExtension(file.name);
  const mime = (file.type || "").toLowerCase();
  const looksLikeAudio =
    mime.startsWith("audio/") ||
    mime === "video/mp4" ||
    mime === "application/ogg" ||
    AUDIO_EXTENSIONS.has(ext);
  if (!looksLikeAudio) {
    return "That doesn't look like an audio file. Pick an MP3, M4A, WAV, OGG, OPUS or FLAC.";
  }
  return null;
}

/** Validate optional cover art. Returns an error string, or null when it's fine. */
export function validateCoverFile(file: File | null | undefined): string | null {
  if (!file) return null;
  if (file.size > MAX_COVER_BYTES) return "Cover art must be 5 MB or smaller.";
  if (!coverExtension(file)) return "Cover art must be a JPG, PNG or WEBP image.";
  return null;
}

/** "my_song (1).mp3" -> "my song (1)" */
export function songTitleFromFileName(name: string): string {
  const base = (name || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (base || "My song").slice(0, 140);
}

/** "3.4 MB" for the picker summary. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** True for a song the user uploaded directly (not a video's sound, not YouTube). */
export function isUploadedSong(
  sound: Pick<Sound, "source" | "original_video_id" | "audio_url" | "user_id"> | null | undefined,
): boolean {
  if (!sound) return false;
  return (
    sound.source !== "youtube" &&
    !sound.original_video_id &&
    Boolean(sound.audio_url) &&
    Boolean(sound.user_id)
  );
}

/**
 * True for `{uid}/songs/{file}` (and the older `songs/{uid}/{file}` shape) in
 * the fallback bucket. Anything else in `videos` is a video, not a song.
 */
function isFallbackSongPath(path: string): boolean {
  const parts = path.split("/").filter(Boolean);
  if (parts.length < 3) return false;
  return parts[1] === FALLBACK_FOLDER || parts[0] === FALLBACK_FOLDER;
}

/** Bucket + object path for a stored song URL. */
export type SongObjectRef = { bucket: string; path: string };

/**
 * Work out which bucket and object path a public URL points at.
 *
 * Songs normally live in `sounds`, but an upload made while that bucket was
 * missing went to `videos` instead, so both are recognised.
 */
export function songObjectRef(url: string | null | undefined): SongObjectRef | null {
  if (!url) return null;
  for (const bucket of [SONG_BUCKET, FALLBACK_SONG_BUCKET]) {
    const marker = `/storage/v1/object/public/${bucket}/`;
    const at = url.indexOf(marker);
    if (at === -1) continue;
    const raw =
      url
        .slice(at + marker.length)
        .split("?")[0]
        ?.split("#")[0] ?? "";
    if (!raw) return null;
    try {
      return { bucket, path: decodeURIComponent(raw) };
    } catch {
      return { bucket, path: raw };
    }
  }
  return null;
}

/**
 * Pull the object path back out of a public song URL.
 *
 * Kept for callers that only need the path; `songObjectRef` is what deletion
 * uses, because it also says which bucket to remove the object from.
 */
export function songObjectPath(url: string | null | undefined): string | null {
  const ref = songObjectRef(url);
  if (!ref) return null;
  // A song parked in the fallback bucket is only a song when it sits in the
  // `{uid}/songs/` folder; anything else there is a video and must not be
  // deleted by the song cleanup path.
  if (ref.bucket === FALLBACK_SONG_BUCKET && !isFallbackSongPath(ref.path)) {
    return null;
  }
  return ref.path;
}

export type UploadSongInput = {
  file: File;
  /** Optional title; falls back to the file name. */
  title?: string;
  /** Optional cover art. */
  cover?: File | null;
};

/**
 * Upload an audio file and create its `sounds` row.
 *
 * The object path is `{user_id}/{uuid}.{ext}` so the bucket policy can prove
 * ownership, and the row carries `user_id` for the same reason. If the row
 * insert fails the uploaded objects are removed so no orphans are left behind.
 */
export async function uploadSong({ file, title, cover }: UploadSongInput): Promise<Sound> {
  const invalid = validateSongFile(file);
  if (invalid) throw new Error(invalid);
  const coverInvalid = validateCoverFile(cover);
  if (coverInvalid) throw new Error(coverInvalid);

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to upload songs.");

  const { data: profile } = await supabase
    .from("profiles")
    .select("handle")
    .eq("id", user.id)
    .maybeSingle();

  const handle =
    (profile?.handle ?? "").replace(/^@/, "").trim() ||
    user.email?.split("@")[0] ||
    user.phone ||
    "you";

  const ext = audioExtension(file);
  const objectId = newObjectId();

  // Try the dedicated bucket first, then fall back to the `videos` bucket when
  // `sounds` has not been created on the project yet. Without the fallback a
  // missing bucket made every upload fail with a message that blamed the
  // user's connection.
  let audioBucket = SONG_BUCKET;
  let audioPath = `${user.id}/${objectId}.${ext}`;
  let uploadError = (
    await supabase.storage.from(SONG_BUCKET).upload(audioPath, file, {
      contentType: file.type || "audio/mpeg",
      cacheControl: "31536000",
      upsert: false,
    })
  ).error;

  if (uploadError && isMissingBucketError(uploadError.message)) {
    audioBucket = FALLBACK_SONG_BUCKET;
    audioPath = `${user.id}/${FALLBACK_FOLDER}/${objectId}.${ext}`;
    uploadError = (
      await supabase.storage.from(FALLBACK_SONG_BUCKET).upload(audioPath, file, {
        contentType: file.type || "audio/mpeg",
        cacheControl: "31536000",
        upsert: false,
      })
    ).error;
  }

  if (uploadError) {
    throw new Error(
      describeUploadError(
        uploadError.message,
        "Couldn't upload that song. Check your connection and try again.",
      ),
    );
  }

  const audioUrl = supabase.storage.from(audioBucket).getPublicUrl(audioPath).data.publicUrl;

  let coverUrl: string | null = null;
  let coverPath: string | null = null;
  if (cover) {
    const coverExt = coverExtension(cover) ?? "jpg";
    coverPath = `${user.id}/covers/${newObjectId()}.${coverExt}`;
    const { error: coverError } = await supabase.storage
      .from(audioBucket)
      .upload(coverPath, cover, {
        contentType: cover.type || `image/${coverExt}`,
        cacheControl: "31536000",
        upsert: false,
      });
    if (!coverError) {
      coverUrl = supabase.storage.from(audioBucket).getPublicUrl(coverPath).data.publicUrl;
    } else {
      // A missing cover shouldn't sink the upload — the gradient stands in.
      coverPath = null;
    }
  }

  const cleanTitle = (title ?? "").trim().slice(0, 140) || songTitleFromFileName(file.name);

  const { data: inserted, error: insertError } = await supabase
    .from("sounds")
    .insert({
      // RLS: only the owner may insert, and `user_id` must equal auth.uid().
      user_id: user.id,
      original_video_id: null,
      audio_url: audioUrl,
      title: cleanTitle,
      creator_username: handle,
      source: "own",
      uses_count: 0,
      cover_url: coverUrl,
    })
    .select("*")
    .single();

  if (insertError || !inserted) {
    // Don't leave orphaned objects in storage when the row is rejected.
    const orphans = [audioPath, coverPath].filter((p): p is string => Boolean(p));
    await supabase.storage
      .from(audioBucket)
      .remove(orphans)
      .catch(() => undefined);
    throw new Error(
      describeUploadError(insertError?.message, "Couldn't save that song. Please try again."),
    );
  }

  const sound = inserted as Sound;
  cacheSound(sound);
  return sound;
}

/** Delete one of your uploaded songs, including its stored files. */
export async function deleteUploadedSong(
  sound: Pick<Sound, "id" | "audio_url" | "cover_url">,
): Promise<void> {
  // A song's audio and cover can sit in different buckets (see
  // FALLBACK_SONG_BUCKET), so remove each object from the bucket it lives in.
  const byBucket = new Map<string, string[]>();
  for (const url of [sound.audio_url, sound.cover_url]) {
    const ref = songObjectRef(url);
    if (!ref) continue;
    if (ref.bucket === FALLBACK_SONG_BUCKET && !isFallbackSongPath(ref.path)) {
      // Not a song object — never delete a video file.
      continue;
    }
    byBucket.set(ref.bucket, [...(byBucket.get(ref.bucket) ?? []), ref.path]);
  }
  for (const [bucket, paths] of byBucket) {
    await supabase.storage
      .from(bucket)
      .remove(paths)
      .catch(() => undefined);
  }
  const { error } = await supabase.from("sounds").delete().eq("id", sound.id);
  if (error) throw new Error("Couldn't delete that song. Please try again.");
}

/** The songs you uploaded directly, newest first (for the "Your Uploads" shelf). */
export async function getMyUploadedSongs(limit = 100): Promise<Sound[]> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase
    .from("sounds")
    .select("*")
    .eq("user_id", user.id)
    .eq("source", "own")
    .is("original_video_id", null)
    .order("created_at", { ascending: false })
    .limit(Math.max(1, Math.min(200, limit)));
  if (error) throw error;

  const songs = (data ?? []) as Sound[];
  songs.forEach(cacheSound);
  return songs;
}

/** Rename a sound you own and sync `videos.sound_name` where supported. */
export async function renameSound(soundId: string, newTitle: string): Promise<Sound> {
  const cleanTitle = (newTitle ?? "").trim().slice(0, 140);
  if (!cleanTitle) throw new Error("Enter a sound name.");

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to rename sounds.");

  const rpcResult = await untypedDb.rpc("rename_sound", {
    _sound_id: soundId,
    _title: cleanTitle,
  });

  if (!rpcResult.error && rpcResult.data) {
    const sound = rpcResult.data as Sound;
    cacheSound(sound);
    return sound;
  }

  const rpcMsg = (rpcResult.error?.message ?? "").toLowerCase();
  const missingRpc =
    rpcMsg.includes("rename_sound") ||
    rpcMsg.includes("function") ||
    rpcMsg.includes("schema cache");

  if (!missingRpc && rpcResult.error) {
    throw new Error(describeUploadError(rpcResult.error.message, "Couldn't rename that sound."));
  }

  const { data: updated, error: updateError } = await supabase
    .from("sounds")
    .update({ title: cleanTitle })
    .eq("id", soundId)
    .select("*")
    .single();

  if (updateError || !updated) {
    throw new Error(describeUploadError(updateError?.message, "Couldn't rename that sound."));
  }

  // Best-effort sync on the caller's own videos when the RPC hasn't been deployed yet.
  await untypedDb
    .from("videos")
    .update({ sound_name: cleanTitle })
    .eq("sound_id", soundId)
    .eq("user_id", user.id)
    .then(
      () => undefined,
      () => undefined,
    );

  const sound = updated as Sound;
  cacheSound(sound);
  return sound;
}
