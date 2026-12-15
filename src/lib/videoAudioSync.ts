/**
 * Helpers for keeping feed <video>, borrowed <audio> overlays, and TikTok
 * embeds in sync with the viewer's mute state so videos never play silently
 * while appearing unmuted.
 */

export type TikTokPlayerCommand = "play" | "pause" | "mute" | "unMute";
export type YouTubePlayerCommand = "playVideo" | "pauseVideo" | "mute" | "unMute";

/**
 * Normalizes a Coolerup media reference (`storage:...`, Supabase public/signed
 * storage URL, or plain HTTP URL) so two references to the same underlying file
 * compare equal even when one is a legacy public URL and the other is signed.
 */
export function normalizeMediaRef(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("storage:")) {
    const key = trimmed.slice("storage:".length).replace(/^\/+/, "");
    try {
      return `videos:${decodeURIComponent(key)}`;
    } catch {
      return `videos:${key}`;
    }
  }
  const storageMatch = trimmed.match(
    /\/storage\/v1\/object\/(?:public|sign)\/([^/?#]+)\/([^?#]+)/i,
  );
  if (storageMatch?.[1] && storageMatch[2]) {
    const bucket = storageMatch[1];
    const key = storageMatch[2].replace(/^\/+/, "");
    try {
      return `${bucket}:${decodeURIComponent(key)}`;
    } catch {
      return `${bucket}:${key}`;
    }
  }
  return (trimmed.split(/[?#]/)[0] ?? trimmed).trim();
}

/** True when a sound row points to the exact same media file as the video. */
export function isSameAudioSource(
  soundAudioUrl: string | null | undefined,
  videoUrl: string | null | undefined,
): boolean {
  const a = normalizeMediaRef(soundAudioUrl);
  const b = normalizeMediaRef(videoUrl);
  return Boolean(a && b && a === b);
}

/**
 * Decides whether a card should mute the `<video>` element and play a separate
 * `<audio>` overlay instead.
 *
 * Returning `false` whenever the borrowed sound points to the same file, hasn't
 * resolved to a playable URL, or failed to decode guarantees the video's own
 * audio track stays audible instead of playing silently.
 */
export function shouldUseBorrowedSoundOverlay(params: {
  sound: {
    source?: string | null;
    original_video_id?: string | null;
    audio_url?: string | null;
  } | null;
  videoId: string;
  videoUrl: string | null | undefined;
  soundBakedIn: boolean;
  soundSrc: string;
  soundAudioFailed: boolean;
  isImage: boolean;
}): boolean {
  const { sound, videoId, videoUrl, soundBakedIn, soundSrc, soundAudioFailed, isImage } = params;
  if (!sound || sound.source === "youtube" || soundBakedIn || soundAudioFailed) return false;
  if (sound.original_video_id === videoId) return false;
  if (!soundSrc.trim()) return false;
  if (!isImage && isSameAudioSource(sound.audio_url, videoUrl)) return false;
  return true;
}

/**
 * True when a feed video or photo should stream an attached YouTube / YouTube
 * Music song via YouTube's own player instead of playing the file's audio.
 *
 * The `[[baked]]` caption flag is deliberately ignored here. A YouTube song is
 * never mixed into the recording — the only thing the microphone could capture
 * was speaker bleed — so an old post tagged `[[baked]]` has a silent audio track
 * and skipping the overlay left it mute. The overlay is the only way the song is
 * ever audible, so it always plays.
 */
export function shouldUseBorrowedYouTubeSound(params: {
  sound: {
    source?: string | null;
    youtube_url?: string | null;
  } | null;
  soundBakedIn?: boolean;
}): boolean {
  const { sound } = params;
  if (!sound || sound.source !== "youtube") return false;
  return Boolean(sound.youtube_url?.trim());
}

function getErrorName(err: unknown): string {
  if (typeof DOMException !== "undefined" && err instanceof DOMException) {
    return err.name;
  }
  if (typeof err === "object" && err !== null && "name" in err) {
    const name = (err as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

/**
 * Start media with the viewer's chosen sound setting and never respond to an
 * autoplay rejection by silently muting it. A browser can still refuse audible
 * playback; in that case the rejection reaches the caller with sound left on.
 */
export async function playMediaWithChosenSound(
  media: HTMLMediaElement,
  muted: boolean,
  hasBorrowedSound = false,
): Promise<void> {
  syncVideoAudioElement(media, muted, hasBorrowedSound);
  try {
    await media.play();
  } finally {
    syncVideoAudioElement(media, muted, hasBorrowedSound);
  }
}

/**
 * True when a borrowed `<audio>` element cannot decode/play its source (e.g.
 * unsupported container, corrupt stream, or non-gesture/non-abort error) and
 * the card should fall back to the `<video>` element's native audio track.
 */
export function isUnsupportedAudioError(err: unknown): boolean {
  const name = getErrorName(err);
  if (!name) return true;
  if (name === "AbortError" || name === "NotAllowedError") return false;
  return true;
}

/**
 * Explicitly reconciles the DOM `<video>` element's `muted` and `volume`
 * properties with React state. React does not reapply `dom.muted` if a previous
 * imperative fallback set `dom.muted = true` while the React prop stayed false.
 */
export function syncVideoAudioElement(
  video: HTMLMediaElement | null,
  muted: boolean,
  hasBorrowedSound: boolean,
): void {
  if (!video) return;
  const targetMuted = muted || hasBorrowedSound;
  if (video.muted !== targetMuted) video.muted = targetMuted;
  if (!targetMuted && video.volume === 0) video.volume = 1;
}

/** Sends a playback or mute command to an embedded TikTok Player v1 iframe. */
export function postTikTokPlayerCommand(
  iframe: HTMLIFrameElement | null,
  type: TikTokPlayerCommand,
): void {
  try {
    iframe?.contentWindow?.postMessage({ type, "x-tiktok-player": true }, "https://www.tiktok.com");
  } catch {
    /* ignore cross-origin frame teardown */
  }
}

/** Sends a playback or mute command to an embedded YouTube player iframe. */
export function postYouTubePlayerCommand(
  iframe: HTMLIFrameElement | null,
  func: YouTubePlayerCommand,
): void {
  try {
    iframe?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func, args: [] }),
      "https://www.youtube-nocookie.com",
    );
  } catch {
    /* ignore cross-origin frame teardown */
  }
}
