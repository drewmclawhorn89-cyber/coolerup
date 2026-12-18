/**
 * Client-side TikTok-style video editing & trimming engine using ffmpeg.wasm.
 *
 * Supports trim (start/end), speed (0.5x–3x), color filters & adjustments
 * (brightness/contrast/saturation), rotate/flip, original audio volume mix,
 * and canvas-rendered text & sticker overlays burned straight into the MP4.
 */

import { filterById } from "./filters";
import { loadFfmpeg, type FfmpegLike } from "./videoCompression";
import { getResolutionPreset } from "./videoQuality";

export type ExportResolutionId = "original" | "8k" | "4k" | "1080p" | "720p";

export const EXPORT_RESOLUTION_OPTIONS: ReadonlyArray<{
  id: ExportResolutionId;
  label: string;
  shortLabel: string;
}> = [
  { id: "original", label: "Original", shortLabel: "Original" },
  { id: "8k", label: "8K Ultra HD", shortLabel: "8K" },
  { id: "4k", label: "4K Ultra HD", shortLabel: "4K" },
  { id: "1080p", label: "1080p Full HD", shortLabel: "1080p" },
  { id: "720p", label: "720p HD", shortLabel: "720p" },
];

export type TrimProgress = {
  /** 0–100. */
  percent: number;
  /** Human-readable phase, e.g. "Exporting edits". */
  stage: string;
};

/** Shortest clip the editor will produce. */
export const MIN_TRIM_SECONDS = 1;

export type PlaybackSpeed = 0.5 | 1 | 1.5 | 2 | 3;
export const PLAYBACK_SPEEDS: PlaybackSpeed[] = [0.5, 1, 1.5, 2, 3];

export type TextOverlayStyle = "classic" | "box" | "outline" | "neon";

export type VideoTextOverlay = {
  id: string;
  text: string;
  /** Horizontal center as percentage of frame width (5–95). */
  xPercent: number;
  /** Vertical center as percentage of frame height (8–92). */
  yPercent: number;
  color: string;
  style: TextOverlayStyle;
  /** Multiplier 0.75–1.5. */
  fontScale: number;
};

export type VideoStickerOverlay = {
  id: string;
  emoji: string;
  xPercent: number;
  yPercent: number;
  /** Multiplier 0.75–1.6. */
  scale: number;
};

export type VideoEditOptions = {
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  speed: PlaybackSpeed;
  filterId: string;
  /** -0.3 .. 0.3 (0 default). */
  brightness: number;
  /** 0.7 .. 1.4 (1 default). */
  contrast: number;
  /** 0 .. 2 (1 default). */
  saturation: number;
  rotation: 0 | 90 | 180 | 270;
  flipHorizontal: boolean;
  /** 0 .. 1 (1 default). */
  originalVolume: number;
  textOverlays: VideoTextOverlay[];
  stickerOverlays: VideoStickerOverlay[];
  /** Target output resolution; omitted / "original" preserves source dimensions (up to 4K/8K). */
  exportResolution?: ExportResolutionId | undefined;
};

export function createDefaultEditOptions(durationSeconds = 0): VideoEditOptions {
  return {
    startSeconds: 0,
    endSeconds: durationSeconds,
    durationSeconds,
    speed: 1,
    filterId: "none",
    brightness: 0,
    contrast: 1,
    saturation: 1,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [],
    stickerOverlays: [],
  };
}

export function isTrimmed(
  opts: Pick<VideoEditOptions, "startSeconds" | "endSeconds" | "durationSeconds">,
): boolean {
  if (opts.durationSeconds <= 0) return false;
  return opts.startSeconds > 0.05 || opts.endSeconds < opts.durationSeconds - 0.05;
}

export function hasPixelOrTimingEdits(opts: VideoEditOptions): boolean {
  return (
    isTrimmed(opts) ||
    opts.speed !== 1 ||
    opts.filterId !== "none" ||
    Math.abs(opts.brightness) > 0.01 ||
    Math.abs(opts.contrast - 1) > 0.01 ||
    Math.abs(opts.saturation - 1) > 0.01 ||
    opts.rotation !== 0 ||
    opts.flipHorizontal ||
    Math.abs(opts.originalVolume - 1) > 0.02 ||
    opts.textOverlays.some((t) => t.text.trim().length > 0) ||
    opts.stickerOverlays.length > 0 ||
    Boolean(opts.exportResolution && opts.exportResolution !== "original")
  );
}

/** Combine preset filter + manual brightness/contrast/saturation into CSS filter string. */
export function buildCssFilterString(
  opts: Pick<VideoEditOptions, "filterId" | "brightness" | "contrast" | "saturation">,
): string {
  const parts: string[] = [];
  const preset = filterById(opts.filterId);
  if (preset.css !== "none") {
    parts.push(preset.css);
  }
  if (Math.abs(opts.brightness) > 0.01) {
    parts.push(`brightness(${(1 + opts.brightness).toFixed(2)})`);
  }
  if (Math.abs(opts.contrast - 1) > 0.01) {
    parts.push(`contrast(${opts.contrast.toFixed(2)})`);
  }
  if (Math.abs(opts.saturation - 1) > 0.01) {
    parts.push(`saturate(${opts.saturation.toFixed(2)})`);
  }
  return parts.length > 0 ? parts.join(" ") : "none";
}

function presetToFfmpegFilters(filterId: string): string[] {
  switch (filterId) {
    case "vivid":
      return ["eq=saturation=1.6:contrast=1.1"];
    case "warm":
      return [
        "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131",
        "eq=saturation=1.15",
      ];
    case "cool":
      return ["hue=h=15:s=1.1", "eq=brightness=0.05"];
    case "mono":
      return ["hue=s=0", "eq=contrast=1.15"];
    case "vintage":
      return [
        "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131",
        "eq=contrast=0.9:brightness=0.08",
      ];
    case "fade":
      return ["eq=contrast=0.85:brightness=0.12:saturation=0.8"];
    case "noir":
      return ["hue=s=0", "eq=contrast=1.5:brightness=-0.08"];
    case "pop":
      return ["eq=saturation=1.9:contrast=1.2", "hue=h=-20"];
    default:
      return [];
  }
}

export function buildFfmpegVideoFilters(opts: VideoEditOptions): string[] {
  const vf: string[] = [];

  if (opts.flipHorizontal) {
    vf.push("hflip");
  }
  if (opts.rotation === 90) {
    vf.push("transpose=1");
  } else if (opts.rotation === 180) {
    vf.push("transpose=1,transpose=1");
  } else if (opts.rotation === 270) {
    vf.push("transpose=2");
  }

  vf.push(...presetToFfmpegFilters(opts.filterId));

  const eqParts: string[] = [];
  if (Math.abs(opts.brightness) > 0.01) {
    eqParts.push(`brightness=${opts.brightness.toFixed(2)}`);
  }
  if (Math.abs(opts.contrast - 1) > 0.01) {
    eqParts.push(`contrast=${opts.contrast.toFixed(2)}`);
  }
  if (Math.abs(opts.saturation - 1) > 0.01) {
    eqParts.push(`saturation=${opts.saturation.toFixed(2)}`);
  }
  if (eqParts.length > 0) {
    vf.push(`eq=${eqParts.join(":")}`);
  }

  if (opts.exportResolution && opts.exportResolution !== "original") {
    const preset = getResolutionPreset(opts.exportResolution);
    vf.push(
      `scale='if(gte(iw,ih),${preset.width},-2)':'if(gte(iw,ih),-2,${preset.portraitHeight})'`,
    );
  }

  if (opts.speed !== 1) {
    vf.push(`setpts=${(1 / opts.speed).toFixed(4)}*PTS`);
  }

  return vf;
}

export function buildFfmpegAudioFilters(opts: Pick<VideoEditOptions, "speed" | "originalVolume">): {
  muted: boolean;
  filters: string[];
} {
  if (opts.originalVolume <= 0.01) {
    return { muted: true, filters: [] };
  }
  const af: string[] = [];
  if (opts.speed === 0.5) {
    af.push("atempo=0.5");
  } else if (opts.speed === 1.5) {
    af.push("atempo=1.5");
  } else if (opts.speed === 2) {
    af.push("atempo=2.0");
  } else if (opts.speed === 3) {
    af.push("atempo=2.0", "atempo=1.5");
  }
  if (Math.abs(opts.originalVolume - 1) > 0.02) {
    af.push(`volume=${opts.originalVolume.toFixed(2)}`);
  }
  return { muted: false, filters: af };
}

/**
 * Render draggable text and sticker overlays to a transparent PNG matching a
 * 9:16 coordinate space so ffmpeg can burn them in cleanly with no external fonts.
 */
export async function renderOverlaysToPng(
  textOverlays: VideoTextOverlay[],
  stickerOverlays: VideoStickerOverlay[],
  width = 720,
  height = 1280,
): Promise<Uint8Array | null> {
  const activeTexts = textOverlays.filter((t) => t.text.trim().length > 0);
  if (activeTexts.length === 0 && stickerOverlays.length === 0) return null;
  if (typeof document === "undefined") return null;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const uiScale = Math.max(0.5, width / 720);
  ctx.clearRect(0, 0, width, height);

  for (const sticker of stickerOverlays) {
    const x = (sticker.xPercent / 100) * width;
    const y = (sticker.yPercent / 100) * height;
    const size = Math.round(76 * uiScale * sticker.scale);
    ctx.save();
    ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(sticker.emoji, x, y);
    ctx.restore();
  }

  for (const item of activeTexts) {
    const x = (item.xPercent / 100) * width;
    const y = (item.yPercent / 100) * height;
    const fontSize = Math.round(42 * uiScale * item.fontScale);
    const lines = item.text.split("\n").slice(0, 5);
    const lineHeight = fontSize * 1.24;
    const startY = y - ((lines.length - 1) * lineHeight) / 2;

    ctx.save();
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    lines.forEach((line, idx) => {
      const ly = startY + idx * lineHeight;
      if (item.style === "box") {
        const metrics = ctx.measureText(line);
        const padX = Math.round(20 * uiScale);
        const padY = Math.round(10 * uiScale);
        const boxW = metrics.width + padX * 2;
        const boxH = fontSize + padY * 1.4;
        const isDarkText =
          item.color.toLowerCase() === "#000000" || item.color.toLowerCase() === "#111111";
        ctx.fillStyle = isDarkText ? "#ffffff" : item.color;
        ctx.beginPath();
        ctx.roundRect(x - boxW / 2, ly - boxH / 2, boxW, boxH, Math.round(14 * uiScale));
        ctx.fill();
        ctx.fillStyle = isDarkText ? "#000000" : isLightHex(item.color) ? "#000000" : "#ffffff";
        ctx.fillText(line, x, ly);
      } else if (item.style === "outline") {
        ctx.lineJoin = "round";
        ctx.lineWidth = Math.max(Math.round(6 * uiScale), Math.round(fontSize * 0.16));
        ctx.strokeStyle = "#000000";
        ctx.strokeText(line, x, ly);
        ctx.fillStyle = item.color;
        ctx.fillText(line, x, ly);
      } else if (item.style === "neon") {
        ctx.shadowColor = item.color;
        ctx.shadowBlur = Math.round(22 * uiScale);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(line, x, ly);
        ctx.shadowBlur = Math.round(10 * uiScale);
        ctx.fillText(line, x, ly);
      } else {
        ctx.shadowColor = "rgba(0,0,0,0.85)";
        ctx.shadowBlur = Math.round(8 * uiScale);
        ctx.shadowOffsetY = Math.round(2 * uiScale);
        ctx.fillStyle = item.color;
        ctx.fillText(line, x, ly);
      }
    });
    ctx.restore();
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    // Fallback to 4K or 1080p overlay canvas if a device caps browser canvas dimensions below 8K.
    if (width > 2160) {
      return renderOverlaysToPng(textOverlays, stickerOverlays, 2160, 3840);
    }
    return null;
  }
  return new Uint8Array(await blob.arrayBuffer());
}

function isLightHex(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.72;
}

function extensionOf(name: string): string {
  const match = /\.[a-z0-9]+$/i.exec(name);
  return match ? match[0].toLowerCase() : ".mp4";
}

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }
  const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error("Couldn't read clip bytes"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read clip bytes"));
    reader.readAsArrayBuffer(file);
  });
  return new Uint8Array(buf);
}

/**
 * Cut `file` down to `[startSeconds, endSeconds]`.
 *
 * Kept for backwards compatibility with existing callers/tests.
 */
export async function trimVideoFile(
  file: File,
  startSeconds: number,
  endSeconds: number,
  onProgress: (progress: TrimProgress) => void,
): Promise<File> {
  return editVideoFile(
    file,
    {
      ...createDefaultEditOptions(Math.max(endSeconds, MIN_TRIM_SECONDS)),
      startSeconds,
      endSeconds,
    },
    onProgress,
  );
}

/**
 * Apply TikTok-style edits (trim, speed, color filters, brightness/contrast/
 * saturation, rotate/flip, volume mix, text & sticker overlays) and return a
 * new MP4 `File`.
 */
export async function editVideoFile(
  file: File,
  options: VideoEditOptions,
  onProgress: (progress: TrimProgress) => void,
): Promise<File> {
  const start = Math.max(0, options.startSeconds);
  const rawEnd =
    options.endSeconds > start + MIN_TRIM_SECONDS
      ? options.endSeconds
      : Math.max(start + MIN_TRIM_SECONDS, options.durationSeconds || start + MIN_TRIM_SECONDS);
  const duration = Math.max(MIN_TRIM_SECONDS, rawEnd - start);

  let ffmpeg: FfmpegLike | null = null;
  let handler: ((e: { progress: number; time: number }) => void) | null = null;

  const stamp = Date.now();
  const inName = `edit_in_${stamp}${extensionOf(file.name)}`;
  const overlayName = `edit_ov_${stamp}.png`;
  const outName = `edit_out_${stamp}.mp4`;
  let hasOverlay = false;

  try {
    onProgress({ percent: 0, stage: "Loading editor" });
    ffmpeg = await loadFfmpeg();

    onProgress({ percent: 3, stage: "Reading video" });
    const bytes = await readFileBytes(file);
    await ffmpeg.writeFile(inName, bytes);

    const targetRes =
      options.exportResolution && options.exportResolution !== "original"
        ? options.exportResolution
        : null;
    const preset = targetRes ? getResolutionPreset(targetRes) : null;
    const overlayW = preset ? preset.portraitWidth : 2160;
    const overlayH = preset ? preset.portraitHeight : 3840;

    const overlayPng = await renderOverlaysToPng(
      options.textOverlays,
      options.stickerOverlays,
      overlayW,
      overlayH,
    );
    if (overlayPng) {
      await ffmpeg.writeFile(overlayName, overlayPng);
      hasOverlay = true;
    }

    handler = ({ progress }) => {
      const ratio = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
      onProgress({ percent: 5 + Math.round(ratio * 90), stage: "Applying edits" });
    };
    ffmpeg.on("progress", handler);

    const videoFilters = buildFfmpegVideoFilters(options);
    const audioPlan = buildFfmpegAudioFilters(options);

    const args: string[] = [];
    if (isTrimmed(options)) {
      args.push("-ss", start.toFixed(3), "-i", inName, "-t", duration.toFixed(3));
    } else {
      args.push("-i", inName);
    }

    if (hasOverlay) {
      args.push("-i", overlayName);
      const baseChain =
        videoFilters.length > 0 ? `[0:v]${videoFilters.join(",")}[v0]` : "[0:v]null[v0]";
      const complex = `${baseChain};[1:v][v0]scale2ref=w=iw:h=ih[ov][base];[base][ov]overlay=0:0:shortest=1[vout]`;
      args.push("-filter_complex", complex, "-map", "[vout]");
      if (!audioPlan.muted) {
        args.push("-map", "0:a?");
      }
    } else if (videoFilters.length > 0) {
      args.push("-vf", videoFilters.join(","));
    }

    args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", String(preset ? preset.crf : 21));
    if (preset) {
      args.push("-maxrate", preset.maxrate, "-bufsize", preset.bufsize);
    }
    args.push("-pix_fmt", "yuv420p");

    if (audioPlan.muted) {
      args.push("-an");
    } else {
      if (audioPlan.filters.length > 0) {
        args.push("-af", audioPlan.filters.join(","));
      }
      const audioBitrate = targetRes === "4k" || targetRes === "8k" ? "192k" : "128k";
      args.push("-c:a", "aac", "-b:a", audioBitrate);
    }

    args.push("-movflags", "+faststart", outName);

    const code = await ffmpeg.exec(args);
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);

    onProgress({ percent: 97, stage: "Finishing" });
    const data = await ffmpeg.readFile(outName);
    if (typeof data === "string") throw new Error("ffmpeg returned no video data");

    const copy = new Uint8Array(data.length);
    copy.set(data);

    const base = file.name.replace(/\.[^.]+$/, "") || "clip";
    const out = new File([copy], `${base}-edited.mp4`, { type: "video/mp4" });
    onProgress({ percent: 100, stage: "Done" });
    return out;
  } finally {
    if (ffmpeg) {
      if (handler) {
        try {
          ffmpeg.off("progress", handler);
        } catch {
          /* instance already gone */
        }
      }
      await ffmpeg.deleteFile(inName).catch(() => {});
      if (hasOverlay) {
        await ffmpeg.deleteFile(overlayName).catch(() => {});
      }
      await ffmpeg.deleteFile(outName).catch(() => {});
    }
  }
}
