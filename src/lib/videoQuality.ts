/**
 * Playback & capture quality, TikTok-style (with Ultra HD 4K & 8K support).
 *
 * Every video row can carry renditions (`video_8k_url`, `video_4k_url`,
 * `video_1080_url` … `video_360_url`). When a higher rendition column is not
 * present on older or single-file rows, the resolver falls back cleanly to
 * `video_url` (which holds the untouched original upload, up to 4K/8K).
 *
 * Keep this module free of JSX so upload, capture, and tests can import it cleanly.
 */
import { useEffect, useState } from "react";
import { isLowDataMode, type EffectiveType } from "./network";

/** What the user picked. `data` is TikTok's "Data Saver". */
export type QualityId = "auto" | "8k" | "4k" | "1080p" | "720p" | "480p" | "360p" | "data";

/** A concrete rendition we can actually play. */
export type RenditionId = "8k" | "4k" | "1080p" | "720p" | "480p" | "360p";

export type QualityUrlKey =
  | "video_8k_url"
  | "video_4k_url"
  | "video_1080_url"
  | "video_720_url"
  | "video_480_url"
  | "video_360_url";

export type QualityOption = {
  id: QualityId;
  label: string;
  /** Shown under the label in the picker. */
  hint?: string;
};

export const QUALITY_OPTIONS: QualityOption[] = [
  { id: "auto", label: "Auto", hint: "Adjusts to your connection" },
  { id: "8k", label: "8K", hint: "Ultra HD 4320p" },
  { id: "4k", label: "4K", hint: "Ultra HD 2160p" },
  { id: "1080p", label: "1080p", hint: "Full HD" },
  { id: "720p", label: "720p", hint: "HD" },
  { id: "480p", label: "480p", hint: "Saves data" },
  { id: "360p", label: "360p", hint: "Lowest quality" },
  { id: "data", label: "Data Saver", hint: "Always stream the smallest file" },
];

/** The exact localStorage key the spec asks for (not namespaced). */
export const QUALITY_PREF_KEY = "video_quality";

const EVT = "video-quality-change";

const VALID: QualityId[] = ["auto", "8k", "4k", "1080p", "720p", "480p", "360p", "data"];

export function isQualityId(value: unknown): value is QualityId {
  return typeof value === "string" && (VALID as string[]).includes(value);
}

/** Read the saved preference. Anything unknown falls back to Auto. */
export function readQuality(): QualityId {
  if (typeof window === "undefined") return "auto";
  try {
    const raw = localStorage.getItem(QUALITY_PREF_KEY);
    return isQualityId(raw) ? raw : "auto";
  } catch {
    return "auto";
  }
}

export function writeQuality(quality: QualityId) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(QUALITY_PREF_KEY, quality);
  } catch {
    /* private mode / quota — the in-memory hook still updates */
  }
  window.dispatchEvent(new Event(EVT));
}

/** React hook: the shared preference, kept in sync across tabs and cards. */
export function useVideoQuality() {
  const [quality, setQuality] = useState<QualityId>("auto");
  useEffect(() => {
    const sync = () => setQuality(readQuality());
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return {
    quality,
    setQuality: (next: QualityId) => writeQuality(next),
  };
}

/** Which column holds the rendition for a concrete quality. */
export function qualityUrlKey(quality: RenditionId): QualityUrlKey {
  if (quality === "8k") return "video_8k_url";
  if (quality === "4k") return "video_4k_url";
  // "1080p" -> video_1080_url (the column drops the "p").
  return `video_${quality.replace("p", "")}_url` as QualityUrlKey;
}

/** Human-facing badge string for a concrete rendition. */
export function renditionLabel(rendition: RenditionId): string {
  if (rendition === "8k") return "8K";
  if (rendition === "4k") return "4K";
  return rendition;
}

/** The subset of a video row this module needs. */
export type QualitySources = {
  video_url: string;
  video_8k_url?: string | null;
  video_4k_url?: string | null;
  video_1080_url?: string | null;
  video_720_url?: string | null;
  video_480_url?: string | null;
  video_360_url?: string | null;
};

/** Downlink thresholds (Mbps) for automatic Ultra HD selection. */
export const AUTO_4K_MIN_DOWNLINK_MBPS = 20;
export const AUTO_8K_MIN_DOWNLINK_MBPS = 50;

export type MaxAllowedQuality = "8k" | "4k" | "1080p";

/** Clamps a playback rendition to the user's highest unlocked quality tier. */
export function clampRenditionForEntitlement(
  rendition: RenditionId,
  maxAllowed: MaxAllowedQuality = "8k",
): RenditionId {
  if (maxAllowed === "1080p" && (rendition === "8k" || rendition === "4k")) {
    return "1080p";
  }
  if (maxAllowed === "4k" && rendition === "8k") {
    return "4k";
  }
  return rendition;
}

/** Clamps a capture/export preset to the user's highest unlocked quality tier. */
export function clampCaptureResolution(
  resolution: CaptureResolutionId,
  maxAllowed: MaxAllowedQuality = "8k",
): CaptureResolutionId {
  if (maxAllowed === "1080p" && (resolution === "8k" || resolution === "4k")) {
    return "1080p";
  }
  if (maxAllowed === "4k" && resolution === "8k") {
    return "4k";
  }
  return resolution;
}

/**
 * Auto picks a rendition from the connection:
 * Low Data Mode → 360p,
 * 4g + >=50 Mbps downlink → 8k, 4g + >=20 Mbps downlink → 4k, 4g → 1080p,
 * 3g → 720p, everything slower (or unknown) → 480p.
 */
export function autoRendition(
  effectiveType: EffectiveType = "unknown",
  lowData: boolean = isLowDataMode(),
  downlinkMbps?: number,
  maxAllowed: MaxAllowedQuality = "8k",
): RenditionId {
  if (lowData) return "360p";
  if (effectiveType === "4g") {
    if (typeof downlinkMbps === "number" && downlinkMbps >= AUTO_8K_MIN_DOWNLINK_MBPS) {
      return clampRenditionForEntitlement("8k", maxAllowed);
    }
    if (typeof downlinkMbps === "number" && downlinkMbps >= AUTO_4K_MIN_DOWNLINK_MBPS) {
      return clampRenditionForEntitlement("4k", maxAllowed);
    }
    return "1080p";
  }
  if (effectiveType === "3g") return "720p";
  return "480p";
}

/**
 * Which rendition a selection resolves to. `data` always means 360p; `auto`
 * asks the network (or 360p in Low Data Mode). Returned separately so the UI can show what Auto chose.
 */
export function resolveRendition(
  quality: QualityId,
  effectiveType: EffectiveType = "unknown",
  lowData: boolean = isLowDataMode(),
  downlinkMbps?: number,
  maxAllowed: MaxAllowedQuality = "8k",
): RenditionId {
  if (quality === "auto") return autoRendition(effectiveType, lowData, downlinkMbps, maxAllowed);
  if (quality === "data") return "360p";
  return clampRenditionForEntitlement(quality, maxAllowed);
}

export type ResolvedSource = {
  /** The URL to hand to the <video> element (still may be `storage:`). */
  url: string;
  /** Rendition that will play. */
  rendition: RenditionId;
  /** True when the row had no rendition for that quality and we fell back. */
  fallback: boolean;
  /** Badge text: only shown when the user picked a quality by hand. */
  badge: string | null;
};

/** Pick the URL for a quality, falling back to the original upload. */
export function resolveQualitySource(
  video: QualitySources,
  quality: QualityId,
  effectiveType: EffectiveType = "unknown",
  lowData: boolean = isLowDataMode(),
  downlinkMbps?: number,
  maxAllowed: MaxAllowedQuality = "8k",
): ResolvedSource {
  const rendition = resolveRendition(quality, effectiveType, lowData, downlinkMbps, maxAllowed);
  const url = video[qualityUrlKey(rendition)];
  return {
    url: url || video.video_url,
    rendition,
    fallback: !url,
    // Auto hides the badge unless Low Data Mode forced it; Data Saver labels itself.
    badge:
      quality === "auto"
        ? lowData
          ? "Low Data · 360p"
          : null
        : quality === "data"
          ? "Data Saver"
          : renditionLabel(rendition),
  };
}

/* -------------------------------------------------------------------------- */
/*  Capture, Live & Export 4K / 8K Resolution Presets                         */
/* -------------------------------------------------------------------------- */

export type CaptureResolutionId = "8k" | "4k" | "1080p" | "720p";

export type ResolutionPreset = {
  id: CaptureResolutionId;
  label: string;
  shortLabel: string;
  hint: string;
  /** Landscape width/height (camera/photo/full video). */
  width: number;
  height: number;
  /** Vertical 9:16 width/height (reels/templates). */
  portraitWidth: number;
  portraitHeight: number;
  /** Target MediaRecorder bitrate in bits/sec. */
  videoBitsPerSecond: number;
  /** Target FFmpeg CRF (lower = higher detail). */
  crf: number;
  /** Target FFmpeg maxrate & bufsize for encoding. */
  maxrate: string;
  bufsize: string;
};

export const CAPTURE_RESOLUTION_OPTIONS: ResolutionPreset[] = [
  {
    id: "8k",
    label: "8K Ultra HD",
    shortLabel: "8K",
    hint: "7680×4320 · Maximum detail (when device supports it)",
    width: 7680,
    height: 4320,
    portraitWidth: 4320,
    portraitHeight: 7680,
    videoBitsPerSecond: 45_000_000,
    crf: 20,
    maxrate: "40000k",
    bufsize: "80000k",
  },
  {
    id: "4k",
    label: "4K Ultra HD",
    shortLabel: "4K",
    hint: "3840×2160 · Ultra-sharp video & photos",
    width: 3840,
    height: 2160,
    portraitWidth: 2160,
    portraitHeight: 3840,
    videoBitsPerSecond: 24_000_000,
    crf: 21,
    maxrate: "20000k",
    bufsize: "40000k",
  },
  {
    id: "1080p",
    label: "1080p Full HD",
    shortLabel: "1080p",
    hint: "1920×1080 · Smooth & balanced",
    width: 1920,
    height: 1080,
    portraitWidth: 1080,
    portraitHeight: 1920,
    videoBitsPerSecond: 8_000_000,
    crf: 23,
    maxrate: "6000k",
    bufsize: "12000k",
  },
  {
    id: "720p",
    label: "720p HD",
    shortLabel: "720p",
    hint: "1280×720 · Faster uploads & smaller files",
    width: 1280,
    height: 720,
    portraitWidth: 720,
    portraitHeight: 1280,
    videoBitsPerSecond: 4_000_000,
    crf: 26,
    maxrate: "2500k",
    bufsize: "5000k",
  },
];

export const CAPTURE_RESOLUTION_PREF_KEY = "coolerup:capture_resolution";
const CAPTURE_EVT = "coolerup-capture-resolution-change";
const VALID_CAPTURE: CaptureResolutionId[] = ["8k", "4k", "1080p", "720p"];

export function isCaptureResolutionId(value: unknown): value is CaptureResolutionId {
  return typeof value === "string" && (VALID_CAPTURE as string[]).includes(value);
}

export function getResolutionPreset(id: CaptureResolutionId): ResolutionPreset {
  return CAPTURE_RESOLUTION_OPTIONS.find((o) => o.id === id) ?? CAPTURE_RESOLUTION_OPTIONS[1]!;
}

/** Default to 4K so high-res capture is enabled immediately while falling back smoothly on 1080p/720p cams. */
export function readCaptureResolution(): CaptureResolutionId {
  if (typeof window === "undefined") return "4k";
  try {
    const raw = localStorage.getItem(CAPTURE_RESOLUTION_PREF_KEY);
    return isCaptureResolutionId(raw) ? raw : "4k";
  } catch {
    return "4k";
  }
}

export function writeCaptureResolution(res: CaptureResolutionId): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CAPTURE_RESOLUTION_PREF_KEY, res);
  } catch {
    /* private mode / quota */
  }
  window.dispatchEvent(new Event(CAPTURE_EVT));
}

export function useCaptureResolution() {
  const [resolution, setResolution] = useState<CaptureResolutionId>("4k");
  useEffect(() => {
    const sync = () => setResolution(readCaptureResolution());
    sync();
    window.addEventListener(CAPTURE_EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CAPTURE_EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return {
    resolution,
    setResolution: (next: CaptureResolutionId) => writeCaptureResolution(next),
    preset: getResolutionPreset(resolution),
  };
}

/** Cycle 4K -> 8K -> 720p -> 1080p -> 4K cleanly for quick camera toggles. */
export function nextCaptureResolution(current: CaptureResolutionId): CaptureResolutionId {
  const order: CaptureResolutionId[] = ["720p", "1080p", "4k", "8k"];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length] ?? "4k";
}

/** Build ordered fallback MediaTrackConstraints from highest desired preset down to 720p. */
export function buildCameraConstraintChain(
  preferred: CaptureResolutionId,
  facingMode: "user" | "environment" | { ideal: "user" | "environment" },
): MediaTrackConstraints[] {
  const order: CaptureResolutionId[] = ["8k", "4k", "1080p", "720p"];
  const startIdx = Math.max(0, order.indexOf(preferred));
  const chain: MediaTrackConstraints[] = order.slice(startIdx).map((id) => {
    const p = getResolutionPreset(id);
    return {
      facingMode,
      width: { ideal: p.width },
      height: { ideal: p.height },
      frameRate: { ideal: 30, max: 60 },
    };
  });
  chain.push({ facingMode });
  return chain;
}

/**
 * Open camera with graceful step-down fallback: requests up to 8K/4K using
 * `{ ideal }` constraints, stepping down on OverconstrainedError so cameras that
 * cap at 1080p or 720p still open reliably without errors.
 */
export async function getUserMediaWithFallback(
  preferred: CaptureResolutionId,
  facingMode: "user" | "environment" | { ideal: "user" | "environment" },
  audio: boolean | MediaTrackConstraints,
): Promise<MediaStream> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new DOMException("Camera access is unavailable", "NotSupportedError");
  }
  const chain = buildCameraConstraintChain(preferred, facingMode);
  let lastError: unknown = null;
  for (const video of chain) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video, audio });
    } catch (err) {
      lastError = err;
      const name = err instanceof DOMException ? err.name : "";
      // Permission / device in use / hardware missing should fail immediately.
      if (name === "NotAllowedError" || name === "SecurityError" || name === "NotFoundError") {
        throw err;
      }
    }
  }
  throw lastError ?? new Error("Could not open camera");
}

/** Create a MediaRecorder with 4K/8K target bitrate and a safe fallback if rejected. */
export function createMediaRecorderWithQuality(
  stream: MediaStream,
  mimeType: string | undefined,
  resolution: CaptureResolutionId,
): MediaRecorder {
  const preset = getResolutionPreset(resolution);
  const attempts: MediaRecorderOptions[] = [];
  if (mimeType) {
    attempts.push({ mimeType, videoBitsPerSecond: preset.videoBitsPerSecond });
    attempts.push({ mimeType });
  } else {
    attempts.push({ videoBitsPerSecond: preset.videoBitsPerSecond });
  }
  let lastErr: unknown = null;
  for (const opts of attempts) {
    try {
      return new MediaRecorder(stream, opts);
    } catch (err) {
      lastErr = err;
    }
  }
  try {
    return new MediaRecorder(stream);
  } catch (err) {
    throw lastErr ?? err;
  }
}

/* -------------------------------------------------------------------------- */
/*  Upload helpers                                                            */
/* -------------------------------------------------------------------------- */

export type QualityUrls = Record<RenditionId, string>;

/**
 * Build the rendition URLs for a freshly uploaded video.
 *
 * Every quality points at the original uploaded file (up to 4K/8K) until
 * dedicated server transcoding is wired up.
 */
export async function createQualityVersions(original: File | string): Promise<QualityUrls> {
  const originalUrl = typeof original === "string" ? original : URL.createObjectURL(original);
  return {
    "8k": originalUrl,
    "4k": originalUrl,
    "1080p": originalUrl,
    "720p": originalUrl,
    "480p": originalUrl,
    "360p": originalUrl,
  };
}

/**
 * Spread the database-persisted rendition URLs into the shape `videos` accepts.
 * Note: 4K & 8K play from the untouched `video_url` (and `video_8k_url` /
 * `video_4k_url` when hydrated on read) so strict DB/Firestore schemas without
 * 4K/8K columns never reject inserts.
 */
export function qualityColumns(urls: QualityUrls) {
  return {
    video_1080_url: urls["1080p"],
    video_720_url: urls["720p"],
    video_480_url: urls["480p"],
    video_360_url: urls["360p"],
  };
}
