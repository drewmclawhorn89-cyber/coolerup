import { supabase } from "@/integrations/supabase/client";
import { resolveVideoUrl } from "@/lib/loop";
import { resolveProfileCoverUrl } from "@/lib/profileCover";
import { normaliseHandle } from "@/lib/safety";
import { untypedDb } from "@/lib/untypedDb";
import { extractYouTubeId, youtubeWatchUrl } from "@/lib/youtube";

export type BackgroundType = "default" | "color" | "image" | "video";
export type LayoutStyle = "classic" | "myspace";
export type BioFont = "normal" | "bold" | "cool" | "cute" | "gamer";

export const BACKGROUND_BUCKET = "profile-backgrounds";
export const BACKGROUND_PREFIX = "profile-backgrounds:";
export const MAX_BACKGROUND_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_BACKGROUND_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_TOP_FRIENDS = 8;

export const PROFILE_CUSTOMIZATION_CHANGED_EVENT = "coolerup-profile-customization-changed";

export type ProfileCustomization = {
  user_id: string;
  background_type: BackgroundType;
  background_value: string | null;
  background_color: string;
  text_color: string;
  accent_color: string;
  banner_image_url: string | null;
  profile_song_url: string | null;
  profile_song_name: string | null;
  layout_style: LayoutStyle;
  show_top_friends: boolean;
  top_friends: string[];
  bio_font: BioFont;
  is_public: boolean;
  updated_at?: string | undefined;
};

export type TopFriendProfile = {
  user_id: string;
  handle: string;
  display_name: string | null;
  avatar_url: string | null;
};

export type SavedProfileBackground = {
  id: string;
  media_type: "image" | "video";
  media_url: string;
  resolved_url?: string | null;
  created_at: string;
};

export const BIO_FONT_OPTIONS: ReadonlyArray<{
  id: BioFont;
  label: string;
  sample: string;
  className: string;
}> = [
  { id: "normal", label: "Normal", sample: "Clean & classic", className: "bio-font-normal" },
  { id: "bold", label: "Bold", sample: "Strong statement", className: "bio-font-bold" },
  { id: "cool", label: "Cool", sample: "Sleek editorial", className: "bio-font-cool" },
  { id: "cute", label: "Cute", sample: "Soft & rounded", className: "bio-font-cute" },
  { id: "gamer", label: "Gamer", sample: "Arcade HUD", className: "bio-font-gamer" },
];

export const DEFAULT_PROFILE_CUSTOMIZATION: Omit<ProfileCustomization, "user_id"> = {
  background_type: "default",
  background_value: null,
  background_color: "#000000",
  text_color: "#ffffff",
  accent_color: "#fe2c55",
  banner_image_url: null,
  profile_song_url: null,
  profile_song_name: null,
  layout_style: "classic",
  show_top_friends: false,
  top_friends: [],
  bio_font: "normal",
  is_public: true,
};

export function createDefaultCustomization(userId = ""): ProfileCustomization {
  return {
    user_id: userId,
    ...DEFAULT_PROFILE_CUSTOMIZATION,
    top_friends: [],
  };
}

/** Strict 6-digit hex color sanitizer; rejects non-hex inputs to block CSS injection. */
export function normalizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

export function isValidHexColor(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  return /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(raw.trim());
}

/** Block javascript:/vbscript:/SVG/script/HTML injection in stored media URLs. */
export function sanitizeMediaUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("data:text/") ||
    lower.startsWith("data:application/") ||
    lower.startsWith("data:image/svg") ||
    /<\s*script/i.test(trimmed) ||
    /[<>]/.test(trimmed)
  ) {
    return null;
  }
  if (
    trimmed.startsWith(BACKGROUND_PREFIX) ||
    trimmed.startsWith("profile-covers:") ||
    trimmed.startsWith("avatars:") ||
    trimmed.startsWith("videos:") ||
    trimmed.startsWith("storage:") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/** Validate and normalize a YouTube or YouTube Music link (never allows arbitrary hosts or scripts). */
export function validateYouTubeMusicUrl(raw: string): {
  valid: boolean;
  normalizedUrl: string | null;
  videoId: string | null;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, normalizedUrl: null, videoId: null };
  }
  if (trimmed.length > 2048 || /[<>]/.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: null,
      videoId: null,
      error: "Paste a valid YouTube Music or YouTube link.",
    };
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const videoId = extractYouTubeId(withScheme);
  if (!videoId) {
    return {
      valid: false,
      normalizedUrl: null,
      videoId: null,
      error: "Only YouTube Music or YouTube links are allowed.",
    };
  }
  try {
    const u = new URL(withScheme);
    const host = u.hostname.toLowerCase();
    const normalizedUrl =
      host === "music.youtube.com"
        ? `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`
        : youtubeWatchUrl(videoId);
    return { valid: true, normalizedUrl, videoId };
  } catch {
    return { valid: true, normalizedUrl: youtubeWatchUrl(videoId), videoId };
  }
}

export function normalizeBackgroundType(raw: unknown): BackgroundType {
  if (raw === "color" || raw === "image" || raw === "video" || raw === "default") return raw;
  return "default";
}

export function normalizeLayoutStyle(raw: unknown): LayoutStyle {
  return raw === "myspace" ? "myspace" : "classic";
}

export function normalizeBioFont(raw: unknown): BioFont {
  if (raw === "bold" || raw === "cool" || raw === "cute" || raw === "gamer" || raw === "normal") {
    return raw;
  }
  return "normal";
}

export function bioFontClassName(font: BioFont | null | undefined): string {
  const match = BIO_FONT_OPTIONS.find((item) => item.id === font);
  return match?.className ?? "bio-font-normal";
}

export function normalizeTopFriendsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    let rawHandle = "";
    if (typeof item === "string") {
      rawHandle = item;
    } else if (
      item &&
      typeof item === "object" &&
      typeof (item as { handle?: unknown }).handle === "string"
    ) {
      rawHandle = (item as { handle: string }).handle;
    }
    const clean = normaliseHandle(rawHandle);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_TOP_FRIENDS) break;
  }
  return out;
}

export function normalizeProfileCustomization(
  raw: Record<string, unknown> | null | undefined,
  fallbackUserId = "",
): ProfileCustomization {
  if (!raw) return createDefaultCustomization(fallbackUserId);
  const bgType = normalizeBackgroundType(raw["background_type"]);
  const songRaw = typeof raw["profile_song_url"] === "string" ? raw["profile_song_url"] : "";
  const validatedSong = songRaw
    ? validateYouTubeMusicUrl(songRaw)
    : { valid: true, normalizedUrl: null };
  const songNameRaw =
    typeof raw["profile_song_name"] === "string"
      ? raw["profile_song_name"].trim().slice(0, 140)
      : "";

  return {
    user_id: typeof raw["user_id"] === "string" ? raw["user_id"] : fallbackUserId,
    background_type: bgType,
    background_value: sanitizeMediaUrl(raw["background_value"]),
    background_color: normalizeHexColor(raw["background_color"], "#000000"),
    text_color: normalizeHexColor(raw["text_color"], "#ffffff"),
    accent_color: normalizeHexColor(raw["accent_color"], "#fe2c55"),
    banner_image_url: sanitizeMediaUrl(raw["banner_image_url"]),
    profile_song_url: validatedSong.valid ? validatedSong.normalizedUrl : null,
    profile_song_name: songNameRaw || null,
    layout_style: normalizeLayoutStyle(raw["layout_style"]),
    show_top_friends: Boolean(raw["show_top_friends"]),
    top_friends: normalizeTopFriendsList(raw["top_friends"]),
    bio_font: normalizeBioFont(raw["bio_font"]),
    is_public: raw["is_public"] === undefined ? true : Boolean(raw["is_public"]),
    updated_at: typeof raw["updated_at"] === "string" ? raw["updated_at"] : undefined,
  };
}

// ---------------------------------------------------------------------------
// Auto-moderation / bad-word filtering for bio & song name
// ---------------------------------------------------------------------------
const BLOCKED_WORDS_RE =
  /(?:^|[^a-z0-9])(nigger|niggers|nigga|niggas|n1gger|faggot|faggots|fag|fags|dyke|dykes|tranny|trannies|retard|retards|retarded|spic|spics|wetback|chink|chinks|gook|gooks|kike|kikes|paki|pakis|raghead|ragheads|towelhead|coon|coons|sandnigger|beaner|beaners|mongoloid|subhuman|vermin|porn|porno|pornography|pornhub|onlyfans|nudes|nude|naked|blowjob|handjob|cumshot|jizz|creampie|hentai|nsfw|pussy|dick|cock|boobs|titties|whore|whores|slut|sluts|cunt|cunts|bitch|bitches|motherfucker|motherfucking|fuck|fucks|fucked|fucking|fucker|fuckers|shit|shits|shitty|bullshit|asshole|assholes|kys|kill\s+yourself|kill\s+you|kill\s+myself|suicide|suicidal|white\s+power|heil\s+hitler|nazi|swastika)(?![a-z0-9])/i;

const SCRIPT_OR_HTML_RE = /<\s*\/?\s*[a-z][^>]*>|javascript\s*:|vbscript\s*:|on[a-z]+\s*=/i;

export function checkCustomizationTextSafety(
  text: string | null | undefined,
  fieldLabel = "text",
): { safe: boolean; reason?: string } {
  const cleaned = (text ?? "").trim();
  if (!cleaned) return { safe: true };
  if (SCRIPT_OR_HTML_RE.test(cleaned)) {
    return {
      safe: false,
      reason: `Custom HTML or scripts are not allowed in your ${fieldLabel}.`,
    };
  }
  if (BLOCKED_WORDS_RE.test(cleaned)) {
    return {
      safe: false,
      reason: `Your ${fieldLabel} contains words that violate Coolerup community guidelines.`,
    };
  }
  return { safe: true };
}

// ---------------------------------------------------------------------------
// Contrast & readability safeguards
// ---------------------------------------------------------------------------
function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHexColor(hex, "#000000").slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

export function relativeLuminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = hexToRgb(hex).map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * True when the background can reduce text legibility so the profile surface
 * should automatically render a subtle dark contrast scrim behind text.
 */
export function needsContrastOverlay(
  customization: Pick<ProfileCustomization, "background_type" | "background_color" | "text_color">,
): boolean {
  if (customization.background_type === "image" || customization.background_type === "video") {
    return true;
  }
  if (customization.background_type === "color") {
    const ratio = contrastRatio(customization.background_color, customization.text_color);
    return ratio < 4.5;
  }
  return false;
}

/** Returns readable text color (#000000 or #ffffff) over a custom accent button fill. */
export function getContrastTextForAccent(accentHex: string): "#000000" | "#ffffff" {
  const normalized = normalizeHexColor(accentHex, "#fe2c55");
  return relativeLuminance(normalized) > 0.42 ? "#000000" : "#ffffff";
}

/** Effective readable text color on a dark contrast overlay or light panel. */
export function getReadableProfileTextColor(
  customization: Pick<ProfileCustomization, "background_type" | "background_color" | "text_color">,
): string {
  const textColor = normalizeHexColor(customization.text_color, "#ffffff");
  const bgColor =
    customization.background_type === "color"
      ? normalizeHexColor(customization.background_color, "#000000")
      : "#000000";

  if (customization.background_type === "image" || customization.background_type === "video") {
    // Dark scrim sits behind text on media backgrounds; keep light text crisp or ensure readable light fallback if user chose very dark text.
    return relativeLuminance(textColor) < 0.18 ? "#ffffff" : textColor;
  }
  if (customization.background_type === "default") {
    return contrastRatio("#000000", textColor) < 3.5 ? "#ffffff" : textColor;
  }
  // Custom color background: if dark scrim is applied, light text stays readable; if dark text on light color, keep dark text.
  if (contrastRatio(bgColor, textColor) < 4.5 && relativeLuminance(textColor) < 0.18) {
    return "#ffffff";
  }
  return textColor;
}

// ---------------------------------------------------------------------------
// Storage & DB operations
// ---------------------------------------------------------------------------
export function isImageMediaFile(file: { type?: string | null; name?: string | null }): boolean {
  const mime = (file.type ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("image/")) return true;
  return /\.(jpe?g|png|gif|webp|heic|heif|avif|bmp)$/i.test(file.name ?? "");
}

function inferMediaMeta(
  file: Blob,
  options?: { fileName?: string; contentType?: string },
): { mediaType: "image" | "video"; ext: string; contentType: string } {
  const rawType =
    (options?.contentType || file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  const fileName =
    options?.fileName || (typeof File !== "undefined" && file instanceof File ? file.name : "");
  const extMatch = fileName.match(/\.([a-z0-9]+)$/i);
  const fileExt = extMatch?.[1]?.toLowerCase() ?? "";
  const isVideo =
    rawType.startsWith("video/") || /\.(mp4|mov|webm|m4v|ogv|ogg|3gp|3g2)$/i.test(fileName);

  if (isVideo) {
    const ext =
      rawType === "video/webm" || fileExt === "webm"
        ? "webm"
        : rawType === "video/quicktime" || fileExt === "mov"
          ? "mov"
          : rawType === "video/x-m4v" || fileExt === "m4v"
            ? "m4v"
            : "mp4";
    const contentType = rawType.startsWith("video/")
      ? rawType
      : ext === "mov"
        ? "video/quicktime"
        : ext === "webm"
          ? "video/webm"
          : "video/mp4";
    return { mediaType: "video", ext, contentType };
  }

  const ext =
    rawType === "image/png" || fileExt === "png"
      ? "png"
      : rawType === "image/webp" || fileExt === "webp"
        ? "webp"
        : rawType === "image/gif" || fileExt === "gif"
          ? "gif"
          : "jpg";
  const contentType = rawType.startsWith("image/")
    ? rawType
    : `image/${ext === "jpg" ? "jpeg" : ext}`;
  return { mediaType: "image", ext, contentType };
}

const CUSTOMIZATION_FALLBACK_KEY = "_customization";
const BACKGROUNDS_FALLBACK_KEY = "_backgrounds";

function isMissingCustomizationTableError(
  err: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!err) return false;
  const code = String(err.code ?? "");
  const msg = String(err.message ?? "").toLowerCase();
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    msg.includes("schema cache") ||
    msg.includes("could not find the table") ||
    msg.includes("does not exist")
  );
}

async function readProfileLinksFallback(userId: string): Promise<Record<string, unknown>> {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("links")
      .eq("id", userId)
      .maybeSingle();
    if (error || !data?.links || typeof data.links !== "object" || Array.isArray(data.links)) {
      return {};
    }
    return data.links as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function writeProfileLinksFallback(
  userId: string,
  patch: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const existing = await readProfileLinksFallback(userId);
    const nextLinks = { ...existing, ...patch };
    const { error } = await supabase
      .from("profiles")
      .update({ links: nextLinks as never })
      .eq("id", userId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Fallback save failed" };
  }
}

/**
 * Upload an image or video background using `profile-backgrounds` (with clean
 * fallback to `profile-covers` / `avatars` / `videos`), and save a record in
 * `public.profile_backgrounds` (or fallback profile links when un-migrated).
 */
export async function uploadProfileBackground(
  userId: string,
  file: Blob,
  options?: { fileName?: string; contentType?: string },
): Promise<string> {
  const { mediaType, ext, contentType } = inferMediaMeta(file, options);
  const filename = `bg-${Date.now()}.${ext}`;
  const path = `${userId}/${filename}`;

  let storedUrl: string | null = null;
  const primary = await supabase.storage
    .from(BACKGROUND_BUCKET)
    .upload(path, file, { contentType, upsert: true });

  if (!primary.error) {
    const { data } = supabase.storage.from(BACKGROUND_BUCKET).getPublicUrl(path);
    storedUrl = data?.publicUrl || `${BACKGROUND_PREFIX}${path}`;
  } else {
    const coverTry = await supabase.storage
      .from("profile-covers")
      .upload(path, file, { contentType, upsert: true });
    if (!coverTry.error) {
      const { data } = supabase.storage.from("profile-covers").getPublicUrl(path);
      storedUrl = data?.publicUrl || `profile-covers:${path}`;
    } else if (mediaType === "image") {
      const avTry = await supabase.storage
        .from("avatars")
        .upload(path, file, { contentType, upsert: true });
      if (!avTry.error) {
        storedUrl = `avatars:${path}`;
      }
    } else {
      const vidPath = `${userId}/backgrounds/${filename}`;
      const vidTry = await supabase.storage
        .from("videos")
        .upload(vidPath, file, { contentType, upsert: true });
      if (!vidTry.error) {
        storedUrl = `videos:${vidPath}`;
      }
    }
    if (!storedUrl) {
      throw new Error(primary.error.message || "Couldn't upload background media");
    }
  }

  let savedToTable = false;
  try {
    const res = await untypedDb.from("profile_backgrounds").insert({
      user_id: userId,
      media_type: mediaType,
      media_url: storedUrl,
    });
    if (!res.error) savedToTable = true;
  } catch {
    savedToTable = false;
  }

  if (!savedToTable) {
    const links = await readProfileLinksFallback(userId);
    const prevList = Array.isArray(links[BACKGROUNDS_FALLBACK_KEY])
      ? (links[BACKGROUNDS_FALLBACK_KEY] as SavedProfileBackground[])
      : [];
    const nextItem: SavedProfileBackground = {
      id: `bg-${Date.now()}`,
      media_type: mediaType,
      media_url: storedUrl,
      created_at: new Date().toISOString(),
    };
    await writeProfileLinksFallback(userId, {
      [BACKGROUNDS_FALLBACK_KEY]: [nextItem, ...prevList].slice(0, 12),
    });
  }

  return storedUrl;
}

/** Resolve any stored profile background reference into a playable/displayable URL. */
export async function resolveBackgroundMediaUrl(
  raw: string | null | undefined,
): Promise<string | null> {
  const clean = sanitizeMediaUrl(raw);
  if (!clean) return null;

  if (clean.startsWith(BACKGROUND_PREFIX)) {
    const path = clean.slice(BACKGROUND_PREFIX.length);
    const { data } = supabase.storage.from(BACKGROUND_BUCKET).getPublicUrl(path);
    if (data?.publicUrl) return data.publicUrl;
    try {
      const signed = await supabase.storage
        .from(BACKGROUND_BUCKET)
        .createSignedUrl(path, 60 * 60 * 6);
      if (signed.data?.signedUrl) return signed.data.signedUrl;
    } catch {
      /* ignore */
    }
    return null;
  }

  if (clean.startsWith("storage:")) {
    return resolveVideoUrl(clean);
  }

  return resolveProfileCoverUrl(clean);
}

export async function fetchMyProfileBackgrounds(userId: string): Promise<SavedProfileBackground[]> {
  let rows: SavedProfileBackground[] = [];
  let loadedFromTable = false;

  try {
    const { data, error } = await untypedDb
      .from("profile_backgrounds")
      .select("id, media_type, media_url, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(24);
    if (!error && Array.isArray(data)) {
      loadedFromTable = true;
      rows = (data as SavedProfileBackground[]).filter(
        (row) =>
          row &&
          typeof row.media_url === "string" &&
          (row.media_type === "image" || row.media_type === "video"),
      );
    }
  } catch {
    /* fallback below */
  }

  if (!loadedFromTable) {
    const links = await readProfileLinksFallback(userId);
    const rawList = links[BACKGROUNDS_FALLBACK_KEY];
    if (Array.isArray(rawList)) {
      rows = (rawList as SavedProfileBackground[]).filter(
        (row) =>
          row &&
          typeof row.media_url === "string" &&
          (row.media_type === "image" || row.media_type === "video"),
      );
    }
  }

  return Promise.all(
    rows.map(async (row) => {
      const resolved = await resolveBackgroundMediaUrl(row.media_url).catch(() => null);
      return {
        ...row,
        resolved_url: resolved ?? (sanitizeMediaUrl(row.media_url) || row.media_url),
      };
    }),
  );
}

export async function fetchProfileCustomization(userId: string): Promise<ProfileCustomization> {
  if (!userId) return createDefaultCustomization("");
  try {
    const { data, error } = await untypedDb
      .from("profile_customization")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    if (!error && data) {
      return normalizeProfileCustomization(data as Record<string, unknown>, userId);
    }
  } catch {
    /* fallback below */
  }

  const links = await readProfileLinksFallback(userId);
  const fromLinks = links[CUSTOMIZATION_FALLBACK_KEY];
  if (fromLinks && typeof fromLinks === "object" && !Array.isArray(fromLinks)) {
    return normalizeProfileCustomization(fromLinks as Record<string, unknown>, userId);
  }

  try {
    const { data } = await supabase.auth.getUser();
    const meta =
      data.user?.id === userId ? data.user.user_metadata?.["profile_customization"] : undefined;
    if (meta && typeof meta === "object" && !Array.isArray(meta)) {
      return normalizeProfileCustomization(meta as Record<string, unknown>, userId);
    }
  } catch {
    /* ignore */
  }

  return createDefaultCustomization(userId);
}

export async function saveProfileCustomization(
  userId: string,
  input: Partial<ProfileCustomization>,
): Promise<{ ok: boolean; data?: ProfileCustomization; error?: string }> {
  if (!userId) return { ok: false, error: "Sign in to customize your profile" };

  const songUrlInput =
    typeof input.profile_song_url === "string" ? input.profile_song_url.trim() : "";
  const songValidation = validateYouTubeMusicUrl(songUrlInput);
  if (!songValidation.valid) {
    return { ok: false, error: songValidation.error || "Invalid song link" };
  }

  const songNameInput =
    typeof input.profile_song_name === "string" ? input.profile_song_name.trim() : "";
  const songSafety = checkCustomizationTextSafety(songNameInput, "song name");
  if (!songSafety.safe) {
    return {
      ok: false,
      error: songSafety.reason ?? "Song name violates Coolerup community guidelines.",
    };
  }

  const normalized = normalizeProfileCustomization(
    {
      ...input,
      user_id: userId,
      profile_song_url: songValidation.normalizedUrl,
      profile_song_name: songNameInput || null,
    },
    userId,
  );

  const row = {
    user_id: userId,
    background_type: normalized.background_type,
    background_value: normalized.background_value,
    background_color: normalized.background_color,
    text_color: normalized.text_color,
    accent_color: normalized.accent_color,
    banner_image_url: normalized.banner_image_url,
    profile_song_url: normalized.profile_song_url,
    profile_song_name: normalized.profile_song_name,
    layout_style: normalized.layout_style,
    show_top_friends: normalized.show_top_friends,
    top_friends: normalized.top_friends,
    bio_font: normalized.bio_font,
    is_public: normalized.is_public,
    updated_at: new Date().toISOString(),
  };

  let saved: ProfileCustomization | null = null;
  let tableError: { message?: string; code?: string } | null = null;

  try {
    const { data, error } = await untypedDb
      .from("profile_customization")
      .upsert(row, { onConflict: "user_id" })
      .select("*")
      .maybeSingle();

    if (!error) {
      saved = normalizeProfileCustomization(
        (data as Record<string, unknown> | null) ?? row,
        userId,
      );
    } else {
      tableError = error;
    }
  } catch (e) {
    tableError = { message: e instanceof Error ? e.message : "Database error" };
  }

  if (!saved && isMissingCustomizationTableError(tableError)) {
    const fallbackRes = await writeProfileLinksFallback(userId, {
      [CUSTOMIZATION_FALLBACK_KEY]: row,
    });
    let authSaved = false;
    try {
      const authRes = await supabase.auth.updateUser({
        data: { profile_customization: row },
      });
      if (!authRes.error) authSaved = true;
    } catch {
      authSaved = false;
    }

    if (fallbackRes.ok || authSaved) {
      saved = normalizeProfileCustomization(row, userId);
    } else {
      return {
        ok: false,
        error: fallbackRes.error || tableError?.message || "Couldn't save profile customization",
      };
    }
  }

  if (!saved) {
    return {
      ok: false,
      error: tableError?.message || "Couldn't save profile customization",
    };
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(PROFILE_CUSTOMIZATION_CHANGED_EVENT, { detail: { userId, data: saved } }),
    );
  }
  return { ok: true, data: saved };
}

export async function resetProfileCustomization(
  userId: string,
): Promise<{ ok: boolean; data?: ProfileCustomization; error?: string }> {
  return saveProfileCustomization(userId, createDefaultCustomization(userId));
}

export async function adminResetProfileCustomization(params: {
  userId?: string | null;
  username?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanHandle = params.username ? normaliseHandle(params.username) : null;
  try {
    const { data, error } = await supabase.rpc(
      "admin_reset_profile_customization" as never,
      {
        _target_user_id: params.userId ?? null,
        _target_username: cleanHandle,
      } as never,
    );
    if (!error) {
      const row = (Array.isArray(data) ? data[0] : data) as
        { ok?: boolean; error?: string } | null | undefined;
      if (row && row.ok === false) {
        return { ok: false, error: row.error || "Couldn't reset profile" };
      }
      return { ok: true };
    }
    // Fallback: direct admin update when RPC isn't present in an un-migrated test stub
    if (params.userId) {
      const { error: upErr } = await untypedDb.from("profile_customization").upsert(
        {
          user_id: params.userId,
          ...DEFAULT_PROFILE_CUSTOMIZATION,
          top_friends: [],
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );
      if (!upErr) return { ok: true };
    }
    return { ok: false, error: error.message };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't reset profile" };
  }
}

export async function fetchTopFriendProfiles(handles: string[]): Promise<TopFriendProfile[]> {
  const clean = normalizeTopFriendsList(handles);
  if (clean.length === 0) return [];
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, handle, display_name, avatar_url")
      .in("handle", clean);
    if (error || !data) return [];
    const byHandle = new Map(
      data.map((row) => [
        normaliseHandle(row.handle),
        {
          user_id: row.id,
          handle: row.handle,
          display_name: row.display_name,
          avatar_url: row.avatar_url,
        } satisfies TopFriendProfile,
      ]),
    );
    return clean
      .map((h) => byHandle.get(h))
      .filter((item): item is TopFriendProfile => Boolean(item));
  } catch {
    return [];
  }
}

export async function searchFriendsForTop8(
  query: string,
  excludeHandle?: string | null,
): Promise<TopFriendProfile[]> {
  const cleanQuery = query.trim().replace(/^@+/, "").slice(0, 40);
  const skip = normaliseHandle(excludeHandle);
  try {
    let req = supabase.from("profiles").select("id, handle, display_name, avatar_url").limit(20);
    if (cleanQuery) {
      req = req.or(`handle.ilike.%${cleanQuery}%,display_name.ilike.%${cleanQuery}%`);
    } else {
      req = req.order("created_at", { ascending: false });
    }
    const { data, error } = await req;
    if (error || !data) return [];
    return data
      .filter((row) => Boolean(row.handle) && normaliseHandle(row.handle) !== skip)
      .map((row) => ({
        user_id: row.id,
        handle: row.handle,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
      }));
  } catch {
    return [];
  }
}
