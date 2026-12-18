/**
 * Client-side video compression & resolution presets for uploads (up to 4K & 8K).
 *
 * Creators can upload original untouched 4K/8K files (default when under the
 * 1 GB storage cap) OR pick a target resolution (`8k`, `4k`, `1080p`, `720p`)
 * when they want faster mobile uploads.
 *
 * We use ffmpeg.wasm, loaded lazily from a CDN the first time it is needed, so
 * the main bundle stays small and short clips never pay for it. If the wasm
 * fails to load (offline, blocked CDN, out of memory) every function here
 * degrades to "return null", and the caller uploads the original file instead.
 */

export type UploadQualityPreset = "original" | "8k" | "4k" | "1080p" | "720p";

export type UploadQualityOption = {
  id: UploadQualityPreset;
  label: string;
  hint: string;
};

export const UPLOAD_QUALITY_OPTIONS: UploadQualityOption[] = [
  { id: "original", label: "Original (up to 8K)", hint: "Best quality · zero re-encoding" },
  { id: "8k", label: "8K (4320p)", hint: "Ultra HD · 40 Mbps cap" },
  { id: "4k", label: "4K (2160p)", hint: "Ultra HD · 20 Mbps cap" },
  { id: "1080p", label: "1080p Full HD", hint: "Balanced speed & detail" },
  { id: "720p", label: "720p Data Saver", hint: "Fastest upload · ~3× smaller" },
];

export type CompressionTarget = "8k" | "4k" | "1080p" | "720p";

const COMPRESSION_PROFILES: Record<
  CompressionTarget,
  { height: number; crf: string; maxrate: string; bufsize: string; suffix: string; label: string }
> = {
  "8k": {
    height: 4320,
    crf: "20",
    maxrate: "40000k",
    bufsize: "80000k",
    suffix: "8k",
    label: "8K (4320p)",
  },
  "4k": {
    height: 2160,
    crf: "21",
    maxrate: "20000k",
    bufsize: "40000k",
    suffix: "4k",
    label: "4K (2160p)",
  },
  "1080p": {
    height: 1080,
    crf: "24",
    maxrate: "6000k",
    bufsize: "12000k",
    suffix: "1080p",
    label: "1080p",
  },
  "720p": {
    height: 720,
    crf: "28",
    maxrate: "2500k",
    bufsize: "5000k",
    suffix: "720p",
    label: "720p",
  },
};

/** Only bother re-encoding videos longer than this. */
export const COMPRESS_MIN_DURATION_SECONDS = 60;

/** …and only when they are bigger than this. */
export const COMPRESS_MIN_BYTES = 50 * 1024 * 1024;

/**
 * Don't try to re-encode anything bigger than this. ffmpeg.wasm runs in a
 * 32-bit heap, so pulling a ~1 GB file into MEMFS alongside the encoder's
 * buffers is a recipe for an out-of-memory crash. Above this we upload the
 * original (still under the 1 GB bucket limit) rather than risk the tab.
 */
export const COMPRESS_MAX_BYTES = 900 * 1024 * 1024;

/** Legacy 720p target constant kept for backward compatibility. */
export const COMPRESS_TARGET_HEIGHT = 720;

/** True when a file is worth the (slow) re-encode under legacy 720p behavior. */
export function shouldCompress(file: File, durationSeconds: number): boolean {
  return (
    durationSeconds > COMPRESS_MIN_DURATION_SECONDS &&
    file.size > COMPRESS_MIN_BYTES &&
    file.size <= COMPRESS_MAX_BYTES
  );
}

/**
 * Decide whether client-side re-encoding should run for the chosen upload preset.
 * When `original`, `8k`, or `4k` is selected, we preserve the untouched original
 * bytes if they fit cleanly in storage (`original` always preserves 4K/8K!).
 * Re-encoding only runs when the creator explicitly chooses `1080p` / `720p` on
 * a heavy file, or explicitly asks to downscale an oversized 4K/8K file.
 */
export function shouldCompressForPreset(
  file: File,
  durationSeconds: number,
  preset: UploadQualityPreset,
): boolean {
  if (preset === "original") return false;
  if (preset === "8k" || preset === "4k") {
    return file.size > 400 * 1024 * 1024 && file.size <= COMPRESS_MAX_BYTES;
  }
  return shouldCompress(file, durationSeconds);
}

export type CompressionProgress = {
  /** 0–100. */
  percent: number;
  /** Human-readable phase, e.g. "Encoding 4K (2160p)". */
  stage: string;
};

export type FfmpegLike = {
  load: (opts: { coreURL: string; wasmURL: string }) => Promise<void>;
  writeFile: (name: string, data: Uint8Array) => Promise<void>;
  readFile: (name: string) => Promise<Uint8Array | string>;
  deleteFile: (name: string) => Promise<void>;
  exec: (args: string[]) => Promise<number>;
  on: (event: "progress", cb: (e: { progress: number; time: number }) => void) => void;
  off: (event: "progress", cb: (e: { progress: number; time: number }) => void) => void;
  terminate: () => void;
};

let ffmpegPromise: Promise<FfmpegLike> | null = null;
let active: FfmpegLike | null = null;

const CORE_BASES = [
  "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm",
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm",
];

export async function loadFfmpeg(): Promise<FfmpegLike> {
  if (ffmpegPromise) return ffmpegPromise;

  ffmpegPromise = (async () => {
    const [{ FFmpeg }, { toBlobURL }] = await Promise.all([
      import("@ffmpeg/ffmpeg"),
      import("@ffmpeg/util"),
    ]);

    let lastError: unknown = null;
    for (const base of CORE_BASES) {
      try {
        const ffmpeg = new FFmpeg() as unknown as FfmpegLike;
        // Blob URLs keep the wasm same-origin, which the single-thread core needs.
        const [coreURL, wasmURL] = await Promise.all([
          toBlobURL(`${base}/ffmpeg-core.js`, "text/javascript"),
          toBlobURL(`${base}/ffmpeg-core.wasm`, "application/wasm"),
        ]);
        await ffmpeg.load({ coreURL, wasmURL });
        active = ffmpeg;
        return ffmpeg;
      } catch (err) {
        lastError = err;
        console.warn("[ffmpeg] load failed from", base, err);
      }
    }
    throw lastError ?? new Error("Could not load the video engine");
  })().catch((err) => {
    ffmpegPromise = null;
    active = null;
    throw err;
  });

  return ffmpegPromise;
}

/** Kill an in-flight encode and drop the instance so the next call reloads. */
export function cancelCompression(): void {
  try {
    active?.terminate();
  } catch {
    /* already gone */
  }
  active = null;
  ffmpegPromise = null;
}

function extensionOf(name: string): string {
  const match = /\.[a-z0-9]+$/i.exec(name);
  return match ? match[0].toLowerCase() : ".mp4";
}

/**
 * Build FFmpeg scale filter keeping aspect ratio & preventing upscaling above target.
 */
export function buildCompressionScaleFilter(target: CompressionTarget): string {
  const profile = COMPRESSION_PROFILES[target];
  return `scale=-2:'min(${profile.height},ih)'`;
}

/**
 * Re-encode `file` to the chosen target resolution (`720p`, `1080p`, `4k`, `8k`).
 *
 * Returns the re-encoded `File`, or `null` when compression is not possible or
 * did not actually make the file smaller — in which case the caller uploads
 * the original. Never throws.
 */
export async function compressVideoToResolution(
  file: File,
  durationSeconds: number,
  target: CompressionTarget,
  onProgress: (progress: CompressionProgress) => void,
): Promise<File | null> {
  const profile = COMPRESSION_PROFILES[target];
  const inName = `in_${Date.now()}${extensionOf(file.name)}`;
  const outName = `out_${Date.now()}.mp4`;
  let ffmpeg: FfmpegLike | null = null;
  let handler: ((e: { progress: number; time: number }) => void) | null = null;

  try {
    onProgress({ percent: 0, stage: "Loading encoder" });
    ffmpeg = await loadFfmpeg();

    onProgress({ percent: 2, stage: "Reading video" });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await ffmpeg.writeFile(inName, bytes);

    handler = ({ progress, time }) => {
      let ratio = Number.isFinite(progress) ? progress : 0;
      if (!Number.isFinite(progress) && durationSeconds > 0 && time > 0) {
        ratio = time / 1_000_000 / durationSeconds;
      }
      onProgress({
        percent: Math.min(99, Math.max(3, Math.round(Math.max(0, Math.min(1, ratio)) * 100))),
        stage: `Encoding ${profile.label}`,
      });
    };
    ffmpeg.on("progress", handler);

    const code = await ffmpeg.exec([
      "-i",
      inName,
      "-vf",
      buildCompressionScaleFilter(target),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      profile.crf,
      "-maxrate",
      profile.maxrate,
      "-bufsize",
      profile.bufsize,
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      target === "8k" || target === "4k" ? "192k" : "128k",
      "-movflags",
      "+faststart",
      outName,
    ]);

    if (code !== 0) return null;

    if (handler) ffmpeg.off("progress", handler);
    handler = null;

    onProgress({ percent: 99, stage: "Finalizing" });
    const data = await ffmpeg.readFile(outName);
    if (typeof data === "string") return null;

    const blob = new Blob([data as unknown as BlobPart], { type: "video/mp4" });
    if (blob.size === 0 || blob.size >= file.size) return null;

    const baseName = file.name.replace(/\.[^.]+$/, "");
    const outFile = new File([blob], `${baseName}-${profile.suffix}.mp4`, {
      type: "video/mp4",
      lastModified: Date.now(),
    });

    onProgress({ percent: 100, stage: "Done" });
    return outFile;
  } catch {
    return null;
  } finally {
    try {
      if (ffmpeg && handler) ffmpeg.off("progress", handler);
      if (ffmpeg) {
        await ffmpeg.deleteFile(inName).catch(() => undefined);
        await ffmpeg.deleteFile(outName).catch(() => undefined);
      }
    } catch {
      /* cleanup is best-effort */
    }
  }
}

/**
 * Legacy helper: re-encode `file` to a 720p H.264 MP4.
 */
export async function compressVideoTo720p(
  file: File,
  durationSeconds: number,
  onProgress: (progress: CompressionProgress) => void,
): Promise<File | null> {
  return compressVideoToResolution(file, durationSeconds, "720p", onProgress);
}

/** Size hint for the UI based on the chosen preset and source size. */
export function compressionHint(file: File, target: UploadQualityPreset = "720p"): string {
  const mb = file.size / (1024 * 1024);
  if (target === "original") return `${mb.toFixed(0)} MB · original quality`;
  if (target === "8k") return `${mb.toFixed(0)} MB · Ultra HD 8K`;
  if (target === "4k") return `${mb.toFixed(0)} MB · Ultra HD 4K`;
  if (target === "1080p") {
    return `${mb.toFixed(0)} MB → about ${Math.max(1, Math.round(mb * 0.55))} MB at 1080p`;
  }
  return `${mb.toFixed(0)} MB → about ${Math.max(1, Math.round(mb / 3))} MB at 720p`;
}
