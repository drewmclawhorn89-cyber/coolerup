import { supabase } from "@/integrations/supabase/client";
import { isImageUrl, resolveVideoUrl } from "@/lib/loop";
import { normaliseHandle } from "@/lib/safety";
import { untypedDb } from "@/lib/untypedDb";

export const COVER_BUCKET = "profile-covers";
export const COVER_FALLBACK_AVATARS = "avatars";
export const COVER_FALLBACK_VIDEOS = "videos";

export const COVER_ASPECT_WIDTH = 16;
export const COVER_ASPECT_HEIGHT = 6;
export const COVER_OUTPUT_WIDTH = 1600;
export const COVER_OUTPUT_HEIGHT = 600;
export const MAX_COVER_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_COVER_VIDEO_BYTES = 50 * 1024 * 1024;

export const COVER_PREFIX = "profile-covers:";
export const AVATAR_COVER_PREFIX = "avatars:";
export const VIDEO_COVER_PREFIX = "videos:";
const STORAGE_VIDEO_PREFIX = "storage:";

const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|ogv|ogg|3gp|3g2|mkv|avi)(\?|#|$)/i;
const SAFE_VIDEO_NAME_RE = /\.(mp4|mov|webm|m4v|ogv|ogg|3gp|3g2|mkv|avi)$/i;

export function isVideoCoverFile(file: { type?: string | null; name?: string | null }): boolean {
  const mime = (file.type ?? "").toLowerCase();
  if (mime.startsWith("video/")) return true;
  return SAFE_VIDEO_NAME_RE.test(file.name ?? "");
}

export function isVideoCoverUrl(url: string | null | undefined): boolean {
  const raw = typeof url === "string" ? url.trim() : "";
  if (!raw) return false;
  if (/^data:video\//i.test(raw)) return true;
  if (VIDEO_EXT_RE.test(raw)) return true;
  if (raw.startsWith(STORAGE_VIDEO_PREFIX) && !isImageUrl(raw)) return true;
  if (raw.startsWith(VIDEO_COVER_PREFIX) && !isImageUrl(raw)) return true;
  if (raw.includes("/object/public/videos/") && !isImageUrl(raw.split("?")[0] ?? "")) return true;
  return false;
}

const OWNER_HANDLE = "drewmclawhorn3";

export type CoverSafetyCategory = "sexual" | "hate" | "threats" | "personal_info";

export type CoverSafetyResult =
  | { safe: true }
  | {
      safe: false;
      category: CoverSafetyCategory;
      reason: string;
    };

const SEXUAL_RE =
  /(?<![a-z0-9])(porn|xxx|nude|nudes|naked|nsfw|onlyfans|sex|hentai|boobs|tits|dick|cock|pussy|blowjob|anal)(?![a-z0-9])/i;
const HATE_RE =
  /(?<![a-z0-9])(nazi|swastika|white[\s_-]*power|kkk|slur|racial[\s_-]*slur|hate[\s_-]*crime)(?![a-z0-9])/i;
const THREAT_RE =
  /(?<![a-z0-9])(kill[\s_-]*you|shoot[\s_-]*you|bomb[\s_-]*threat|murder[\s_-]*threat|kys|kill[\s_-]*yourself)(?![a-z0-9])/i;
const PERSONAL_INFO_RE =
  /(?:(?<![a-z0-9])\d{3}-\d{2}-\d{4}(?![a-z0-9])|(?<![a-z0-9])(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?![a-z0-9])|(?<![a-z0-9])(?:4\d{3}|5[1-5]\d{2}|6011)[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}(?![a-z0-9])|(?<![a-z0-9])ssn(?![a-z0-9])|(?<![a-z0-9])home[\s_-]*address(?![a-z0-9])|(?<![a-z0-9])passport(?![a-z0-9])|(?<![a-z0-9])driver'?s?[\s_-]*license(?![a-z0-9]))/i;

export function isOwnerExempt(handle: string | null | undefined): boolean {
  return normaliseHandle(handle) === OWNER_HANDLE;
}

/**
 * Automated safety screening for profile cover images/videos/filenames/captions:
 * checks for sexual content, hate, threats, and personal info.
 * - Owner @drewmclawhorn3 is always exempt and never banned.
 * - Violations trigger a Warning + soft-delete only (`cover_hidden = true`),
 *   never a hard-delete or account ban.
 */
export function checkProfileCoverSafety(
  input: { fileName?: string | null; text?: string | null },
  handle?: string | null,
): CoverSafetyResult {
  if (isOwnerExempt(handle)) return { safe: true };

  const combined = `${input.fileName ?? ""} ${input.text ?? ""}`.trim();
  if (!combined) return { safe: true };

  if (SEXUAL_RE.test(combined)) {
    return {
      safe: false,
      category: "sexual",
      reason: "Warning: Sexual or explicit cover media isn't allowed. Cover was soft-deleted.",
    };
  }
  if (HATE_RE.test(combined)) {
    return {
      safe: false,
      category: "hate",
      reason: "Warning: Hate imagery or symbols aren't allowed. Cover was soft-deleted.",
    };
  }
  if (THREAT_RE.test(combined)) {
    return {
      safe: false,
      category: "threats",
      reason: "Warning: Threats or violent imagery aren't allowed. Cover was soft-deleted.",
    };
  }
  if (PERSONAL_INFO_RE.test(combined)) {
    return {
      safe: false,
      category: "personal_info",
      reason:
        "Warning: Personal info (SSN, phone, address, ID) can't be on your cover. Cover was soft-deleted.",
    };
  }
  return { safe: true };
}

function isMissingColumnError(
  err: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!err) return false;
  const code = String(err.code ?? "");
  const msg = String(err.message ?? "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("column") ||
    msg.includes("schema cache")
  );
}

/** Resolve any stored profile cover reference into a viewable image or video URL. */
export async function resolveProfileCoverUrl(
  url: string | null | undefined,
): Promise<string | null> {
  const raw = typeof url === "string" ? url.trim() : "";
  if (!raw) return null;

  if (raw.startsWith(COVER_PREFIX)) {
    const path = raw.slice(COVER_PREFIX.length);
    const { data } = supabase.storage.from(COVER_BUCKET).getPublicUrl(path);
    return data?.publicUrl ?? null;
  }

  if (raw.startsWith(AVATAR_COVER_PREFIX)) {
    const path = raw.slice(AVATAR_COVER_PREFIX.length);
    const { data } = await supabase.storage
      .from(COVER_FALLBACK_AVATARS)
      .createSignedUrl(path, 60 * 60 * 6);
    if (data?.signedUrl) return data.signedUrl;
    const pub = supabase.storage.from(COVER_FALLBACK_AVATARS).getPublicUrl(path);
    return pub.data?.publicUrl ?? null;
  }

  if (raw.startsWith(VIDEO_COVER_PREFIX)) {
    const path = raw.slice(VIDEO_COVER_PREFIX.length);
    const { data } = await supabase.storage
      .from(COVER_FALLBACK_VIDEOS)
      .createSignedUrl(path, 60 * 60 * 6);
    if (data?.signedUrl) return data.signedUrl;
    const pub = supabase.storage.from(COVER_FALLBACK_VIDEOS).getPublicUrl(path);
    return pub.data?.publicUrl ?? null;
  }

  if (raw.startsWith(STORAGE_VIDEO_PREFIX) || raw.includes("/object/public/videos/")) {
    const signed = await resolveVideoUrl(raw);
    if (signed) return signed;
    return /^https?:\/\//i.test(raw) ? raw : null;
  }

  return raw;
}

/**
 * Crop & scale an image source to exact 16:6 Facebook-style banner dimensions
 * (`1600x600`). Supports vertical/horizontal pan (`offsetX`/`offsetY` in
 * `[-1, 1]`) and zoom (`>= 1`).
 */
export async function cropCoverToBannerBlob(
  source: Blob | string,
  options: { offsetX?: number; offsetY?: number; zoom?: number } = {},
): Promise<Blob> {
  const zoom = Math.max(1, Math.min(3, options.zoom ?? 1));
  const offsetX = Math.max(-1, Math.min(1, options.offsetX ?? 0));
  const offsetY = Math.max(-1, Math.min(1, options.offsetY ?? 0));

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    let objectUrl = "";
    if (typeof source !== "string") {
      objectUrl = URL.createObjectURL(source);
    } else {
      el.crossOrigin = "anonymous";
    }
    el.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(el);
    };
    el.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(new Error("Couldn't read that photo"));
    };
    el.src = typeof source === "string" ? source : objectUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = COVER_OUTPUT_WIDTH;
  canvas.height = COVER_OUTPUT_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable on this device");

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) throw new Error("Photo has invalid dimensions");

  const targetAspect = COVER_OUTPUT_WIDTH / COVER_OUTPUT_HEIGHT;
  const srcAspect = srcW / srcH;

  let baseCropW = srcW;
  let baseCropH = srcH;
  if (srcAspect > targetAspect) {
    baseCropW = srcH * targetAspect;
  } else {
    baseCropH = srcW / targetAspect;
  }

  const cropW = baseCropW / zoom;
  const cropH = baseCropH / zoom;
  const maxPanX = Math.max(0, (srcW - cropW) / 2);
  const maxPanY = Math.max(0, (srcH - cropH) / 2);
  const sx = Math.max(0, Math.min(srcW - cropW, (srcW - cropW) / 2 - offsetX * maxPanX));
  const sy = Math.max(0, Math.min(srcH - cropH, (srcH - cropH) / 2 - offsetY * maxPanY));

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, COVER_OUTPUT_WIDTH, COVER_OUTPUT_HEIGHT);
  ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, COVER_OUTPUT_WIDTH, COVER_OUTPUT_HEIGHT);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9),
  );
  if (!blob) throw new Error("Couldn't save cropped banner");
  return blob;
}

function inferCoverUploadMeta(
  file: Blob,
  options?: { fileName?: string; contentType?: string },
): { isVideo: boolean; ext: string; contentType: string } {
  const rawType =
    (options?.contentType || file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  const fileName =
    options?.fileName || (typeof File !== "undefined" && file instanceof File ? file.name : "");
  const nameMatch = fileName.match(/\.([a-z0-9]+)$/i);
  const fileExt = nameMatch?.[1]?.toLowerCase() ?? "";
  const isVideo = rawType.startsWith("video/") || SAFE_VIDEO_NAME_RE.test(fileName);

  if (!isVideo) {
    return {
      isVideo: false,
      ext: "jpg",
      contentType: rawType.startsWith("image/") ? rawType : "image/jpeg",
    };
  }

  let ext = "mp4";
  if (rawType === "video/webm" || fileExt === "webm") ext = "webm";
  else if (rawType === "video/quicktime" || fileExt === "mov") ext = "mov";
  else if (rawType === "video/x-m4v" || fileExt === "m4v") ext = "m4v";
  else if (rawType === "video/ogg" || fileExt === "ogv" || fileExt === "ogg") ext = "ogv";
  else if (rawType === "video/3gpp" || fileExt === "3gp") ext = "3gp";
  else if (fileExt === "mp4") ext = "mp4";

  const contentType = rawType.startsWith("video/")
    ? rawType
    : ext === "mov"
      ? "video/quicktime"
      : ext === "webm"
        ? "video/webm"
        : "video/mp4";

  return { isVideo: true, ext, contentType };
}

/**
 * Upload cover banner (photo or video) to account-scoped storage (`user_id/` folder).
 * Uses `profile-covers` first, falling back cleanly to `avatars` (images) or `videos`
 * if the bucket rejects the MIME/size or has not yet been updated in the target project.
 */
export async function uploadProfileCover(
  userId: string,
  file: Blob,
  options?: { fileName?: string; contentType?: string },
): Promise<string> {
  const { isVideo, ext, contentType } = inferCoverUploadMeta(file, options);
  const filename = `cover-${Date.now()}.${ext}`;
  const ownerPath = `${userId}/${filename}`;

  const primary = await supabase.storage
    .from(COVER_BUCKET)
    .upload(ownerPath, file, { contentType, upsert: true });
  if (!primary.error) {
    const { data } = supabase.storage.from(COVER_BUCKET).getPublicUrl(ownerPath);
    return data?.publicUrl || `${COVER_PREFIX}${ownerPath}`;
  }

  if (!isVideo) {
    const avatarTry = await supabase.storage
      .from(COVER_FALLBACK_AVATARS)
      .upload(ownerPath, file, { contentType, upsert: true });
    if (!avatarTry.error) {
      return `${AVATAR_COVER_PREFIX}${ownerPath}`;
    }
  }

  // Match the existing videos-bucket owner-folder upload rule.
  const videosPath = `${userId}/covers/${filename}`;
  const videoTry = await supabase.storage
    .from(COVER_FALLBACK_VIDEOS)
    .upload(videosPath, file, { contentType, upsert: true });
  if (videoTry.error) {
    throw new Error(
      videoTry.error.message ||
        primary.error.message ||
        (isVideo ? "Couldn't upload cover video" : "Couldn't upload cover photo"),
    );
  }
  if (isVideo) {
    return `${VIDEO_COVER_PREFIX}${videosPath}`;
  }
  const { data } = supabase.storage.from(COVER_FALLBACK_VIDEOS).getPublicUrl(videosPath);
  return data?.publicUrl || `${VIDEO_COVER_PREFIX}${videosPath}`;
}

/** Persist the cover URL to the signed-in user's account in Supabase (`user_id`). */
export async function saveProfileCover(
  userId: string,
  coverUrl: string | null,
  options: { softDelete?: boolean } = {},
): Promise<{ ok: boolean; error?: string }> {
  const softDelete = Boolean(options.softDelete);
  const payload: Record<string, unknown> = softDelete
    ? {
        cover_url: coverUrl,
        cover_hidden: true,
        cover_deleted_at: new Date().toISOString(),
      }
    : {
        cover_url: coverUrl,
        cover_hidden: false,
        cover_deleted_at: null,
      };

  const { error } = await untypedDb.from("profiles").update(payload).eq("id", userId);

  // Mirror onto auth user metadata as an account-level cross-device backup
  // (never stored in localStorage / device cache).
  let authErrorMsg: string | undefined;
  try {
    const { error: authErr } = await supabase.auth.updateUser({
      data: {
        cover_url: coverUrl,
        cover_hidden: softDelete,
      },
    });
    if (authErr) authErrorMsg = authErr.message;
  } catch {
    /* ignore auth metadata errors when DB succeeded */
  }

  if (error) {
    return { ok: false, error: error.message || authErrorMsg || "Couldn't save cover" };
  }
  return { ok: true };
}

export async function removeProfileCover(userId: string): Promise<{ ok: boolean; error?: string }> {
  return saveProfileCover(userId, null, { softDelete: false });
}

export type GalleryMediaItem = {
  id: string;
  rawUrl: string;
  url: string;
  caption: string;
  kind: "image" | "video";
};

export type GalleryPhotoItem = GalleryMediaItem;

function isYouTubeUrl(url: string): boolean {
  return /(?:youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(url);
}

/**
 * Fetch the owner's public uploaded videos and photo posts from Coolerup
 * so they can pick either a video or a photo as their page background.
 */
export async function fetchUserGalleryMedia(
  username: string,
  userId?: string | null,
): Promise<GalleryMediaItem[]> {
  const buildQuery = (cols: string) => {
    let q = untypedDb
      .from("videos")
      .select(cols)
      .eq("hidden", false)
      .order("created_at", { ascending: false })
      .limit(60);
    if (userId) {
      q = q.or(`user_id.eq.${userId},username.eq.${username}`);
    } else {
      q = q.eq("username", username);
    }
    return q;
  };

  type RawGalleryRow = {
    id: string;
    video_url?: string | null;
    caption?: string | null;
    is_private?: boolean | null;
    is_mature?: boolean | null;
    is_paid?: boolean | null;
    tiktok_id?: string | null;
  };

  let result = (await buildQuery(
    "id, video_url, caption, created_at, is_private, is_mature, is_paid, tiktok_id",
  )) as { data: RawGalleryRow[] | null; error: { code?: string; message?: string } | null };

  if (result.error && isMissingColumnError(result.error)) {
    result = (await buildQuery("id, video_url, caption, created_at")) as {
      data: RawGalleryRow[] | null;
      error: { code?: string; message?: string } | null;
    };
  }

  if (result.error || !result.data) return [];

  const eligible = result.data.filter((row) => {
    const raw = typeof row.video_url === "string" ? row.video_url.trim() : "";
    if (!raw) return false;
    if (row.tiktok_id) return false;
    if (row.is_private || row.is_mature || row.is_paid) return false;
    if (isYouTubeUrl(raw)) return false;
    return isImageUrl(raw) || isVideoCoverUrl(raw);
  });

  const resolved = await Promise.all(
    eligible.map(async (row) => {
      const raw = row.video_url?.trim();
      if (!raw) return null;
      const url = await resolveVideoUrl(raw);
      if (!url) return null;
      return {
        id: row.id,
        rawUrl: raw,
        url,
        caption: row.caption ?? "",
        kind: isImageUrl(raw) ? "image" : "video",
      } as GalleryMediaItem;
    }),
  );
  return resolved.filter((item): item is GalleryMediaItem => item !== null);
}

/** Fetch the owner's uploaded photo posts from Coolerup so they can pick one for their cover. */
export async function fetchUserGalleryImages(
  username: string,
  userId?: string | null,
): Promise<GalleryPhotoItem[]> {
  const items = await fetchUserGalleryMedia(username, userId);
  return items.filter((item) => item.kind === "image");
}
