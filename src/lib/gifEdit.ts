/**
 * Pure-browser animated GIF decoder & editor.
 *
 * Uses `omggif` to decode every frame with accurate GIF89a disposal/transparency
 * compositing, and `gifenc` to re-encode trimmed, rotated, cropped, filtered,
 * reversed/boomeranged, text/sticker-overlaid frames under 5 MB.
 */

import * as gifencPkg from "gifenc";
import { GifReader } from "omggif";
import { MAX_GIF_BYTES, type GifResult, type GifSpeed } from "@/lib/gif";

const { GIFEncoder, applyPalette, quantize } = (
  typeof (gifencPkg as { GIFEncoder?: unknown }).GIFEncoder === "function"
    ? gifencPkg
    : (gifencPkg as unknown as { default: typeof gifencPkg }).default
) as typeof gifencPkg;

export type GifFilter = "none" | "vivid" | "bw" | "warm" | "cool" | "vintage";
export type GifDirection = "normal" | "reverse" | "boomerang";
export type GifTextPosition = "top" | "center" | "bottom";
export type GifTextSize = "sm" | "md" | "lg";
export type GifStickerCorner = "br" | "tr" | "tl" | "bl" | "center";

export type GifEditOptions = {
  startFrame: number;
  endFrame: number;
  speed: GifSpeed;
  direction: GifDirection;
  rotateDeg: 0 | 90 | 180 | 270;
  flipH: boolean;
  cropSquare: boolean;
  filter: GifFilter;
  text: string;
  textColor: string;
  textPosition: GifTextPosition;
  textSize: GifTextSize;
  sticker: string | null;
  stickerCorner: GifStickerCorner;
};

export type DecodedGifFrame = {
  pixels: Uint8ClampedArray;
  delayMs: number;
};

export type DecodedGif = {
  width: number;
  height: number;
  frames: DecodedGifFrame[];
  totalDurationMs: number;
};

export const GIF_FILTERS: { id: GifFilter; label: string; css: string }[] = [
  { id: "none", label: "Original", css: "none" },
  { id: "vivid", label: "Vivid", css: "saturate(1.45) contrast(1.12)" },
  { id: "bw", label: "B&W", css: "grayscale(1) contrast(1.18)" },
  { id: "warm", label: "Warm", css: "sepia(0.28) saturate(1.25) brightness(1.03)" },
  { id: "cool", label: "Cool", css: "hue-rotate(185deg) saturate(0.92) contrast(1.05)" },
  { id: "vintage", label: "Vintage", css: "sepia(0.55) contrast(0.95) brightness(0.96)" },
];

export const GIF_TEXT_COLORS = [
  { id: "#ffffff", label: "White" },
  { id: "#facc15", label: "Yellow" },
  { id: "#fe2c55", label: "Pink" },
  { id: "#25f4ee", label: "Cyan" },
  { id: "#111111", label: "Black" },
];

export const GIF_STICKERS = [
  "😂",
  "🔥",
  "💀",
  "❤️",
  "😭",
  "✨",
  "🐶",
  "🍕",
  "👀",
  "🎉",
  "💯",
  "😎",
];

export function defaultGifEditOptions(frameCount: number): GifEditOptions {
  return {
    startFrame: 0,
    endFrame: Math.max(0, frameCount - 1),
    speed: 1,
    direction: "normal",
    rotateDeg: 0,
    flipH: false,
    cropSquare: false,
    filter: "none",
    text: "",
    textColor: "#ffffff",
    textPosition: "bottom",
    textSize: "md",
    sticker: null,
    stickerCorner: "br",
  };
}

export function hasVisualChanges(opts: GifEditOptions, frameCount: number): boolean {
  const lastIdx = Math.max(0, frameCount - 1);
  return (
    opts.startFrame > 0 ||
    opts.endFrame < lastIdx ||
    opts.speed !== 1 ||
    opts.direction !== "normal" ||
    opts.rotateDeg !== 0 ||
    opts.flipH ||
    opts.cropSquare ||
    opts.filter !== "none" ||
    opts.text.trim().length > 0 ||
    opts.sticker !== null
  );
}

/** Decode any animated or static GIF file into composited RGBA frames. */
export function decodeGifBytes(bytes: Uint8Array): DecodedGif {
  const reader = new GifReader(bytes);
  const width = reader.width;
  const height = reader.height;
  const count = reader.numFrames();
  if (width <= 0 || height <= 0 || count <= 0) {
    throw new Error("This GIF has no readable frames.");
  }

  // Cap decoded frames so huge imported GIFs never exhaust mobile memory.
  const limit = Math.min(count, 180);
  const canvasPixels = new Uint8ClampedArray(width * height * 4);
  const frames: DecodedGifFrame[] = [];
  let totalDurationMs = 0;

  for (let i = 0; i < limit; i++) {
    const info = reader.frameInfo(i);
    const prevSnapshot = info.disposal === 3 ? canvasPixels.slice() : null;

    reader.decodeAndBlitFrameRGBA(i, canvasPixels);
    const delayMs = Math.max(20, (info.delay > 0 ? info.delay : 8) * 10);
    frames.push({ pixels: canvasPixels.slice(), delayMs });
    totalDurationMs += delayMs;

    if (info.disposal === 2) {
      const endY = Math.min(height, info.y + info.height);
      const endX = Math.min(width, info.x + info.width);
      for (let py = Math.max(0, info.y); py < endY; py++) {
        for (let px = Math.max(0, info.x); px < endX; px++) {
          const offset = (py * width + px) * 4;
          canvasPixels[offset] = 0;
          canvasPixels[offset + 1] = 0;
          canvasPixels[offset + 2] = 0;
          canvasPixels[offset + 3] = 0;
        }
      }
    } else if (info.disposal === 3 && prevSnapshot) {
      canvasPixels.set(prevSnapshot);
    }
  }

  return { width, height, frames, totalDurationMs };
}

export async function fetchAndDecodeGif(url: string): Promise<DecodedGif> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Couldn't load GIF (HTTP ${res.status}).`);
  }
  const buf = await res.arrayBuffer();
  return decodeGifBytes(new Uint8Array(buf));
}

export async function decodeGifFile(file: File): Promise<DecodedGif> {
  const buf = await file.arrayBuffer();
  return decodeGifBytes(new Uint8Array(buf));
}

/** Order & time frames for trim, direction (normal/reverse/boomerang), and speed. */
export function buildEditedFrameSequence(
  frames: readonly DecodedGifFrame[],
  opts: Pick<GifEditOptions, "startFrame" | "endFrame" | "direction" | "speed">,
): DecodedGifFrame[] {
  if (frames.length === 0) return [];
  const start = Math.max(0, Math.min(frames.length - 1, Math.floor(opts.startFrame)));
  const end = Math.max(start, Math.min(frames.length - 1, Math.floor(opts.endFrame)));
  let slice = frames.slice(start, end + 1);

  if (opts.direction === "reverse") {
    slice = [...slice].reverse();
  } else if (opts.direction === "boomerang" && slice.length > 1) {
    const middle = slice.slice(1, -1).reverse();
    slice = [...slice, ...middle];
  }

  // Cap output frames at 60 by sampling evenly if boomerang or long clip exceeds budget.
  const MAX_OUT_FRAMES = 60;
  let speedScale = 1 / Math.max(0.25, opts.speed);
  if (slice.length > MAX_OUT_FRAMES) {
    const step = slice.length / MAX_OUT_FRAMES;
    const sampled: DecodedGifFrame[] = [];
    for (let i = 0; i < MAX_OUT_FRAMES; i++) {
      const idx = Math.min(slice.length - 1, Math.floor(i * step));
      sampled.push(slice[idx]!);
    }
    speedScale *= step;
    slice = sampled;
  }

  return slice.map((frame) => ({
    pixels: frame.pixels,
    delayMs: Math.max(20, Math.min(1200, Math.round(frame.delayMs * speedScale))),
  }));
}

export function computeOutputDimensions(
  srcW: number,
  srcH: number,
  opts: Pick<GifEditOptions, "rotateDeg" | "cropSquare">,
  maxEdge: number,
): { width: number; height: number } {
  const swapped = opts.rotateDeg === 90 || opts.rotateDeg === 270;
  const rotW = swapped ? srcH : srcW;
  const rotH = swapped ? srcW : srcH;

  if (opts.cropSquare) {
    const side = Math.max(2, Math.min(maxEdge, Math.max(rotW, rotH)));
    return { width: side, height: side };
  }

  const scale = Math.min(1, maxEdge / Math.max(rotW, rotH));
  return {
    width: Math.max(2, Math.round(rotW * scale)),
    height: Math.max(2, Math.round(rotH * scale)),
  };
}

export function filterCssFor(filter: GifFilter): string {
  return GIF_FILTERS.find((f) => f.id === filter)?.css ?? "none";
}

function applyPixelFilterFallback(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  filter: GifFilter,
): void {
  if (filter === "none") return;
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i]!;
    let g = d[i + 1]!;
    let b = d[i + 2]!;
    if (filter === "bw") {
      const lum = Math.min(
        255,
        Math.max(0, (0.299 * r + 0.587 * g + 0.114 * b - 128) * 1.18 + 128),
      );
      r = lum;
      g = lum;
      b = lum;
    } else if (filter === "warm" || filter === "vintage") {
      const k = filter === "vintage" ? 0.55 : 0.28;
      const sr = r * 0.393 + g * 0.769 + b * 0.189;
      const sg = r * 0.349 + g * 0.686 + b * 0.168;
      const sb = r * 0.272 + g * 0.534 + b * 0.131;
      r = Math.min(255, r * (1 - k) + sr * k);
      g = Math.min(255, g * (1 - k) + sg * k);
      b = Math.min(255, b * (1 - k) + sb * k);
    } else if (filter === "vivid") {
      const avg = (r + g + b) / 3;
      r = Math.min(255, Math.max(0, avg + (r - avg) * 1.45));
      g = Math.min(255, Math.max(0, avg + (g - avg) * 1.45));
      b = Math.min(255, Math.max(0, avg + (b - avg) * 1.45));
    } else if (filter === "cool") {
      r = Math.max(0, r * 0.85);
      b = Math.min(255, b * 1.18);
    }
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Shared frame painter used by BOTH the live canvas preview and final GIF export
 * so transforms, crop, filters, text, and stickers match pixel-for-pixel.
 */
export function paintEditedFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  outW: number,
  outH: number,
  opts: GifEditOptions,
): void {
  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, outW, outH);

  const swapped = opts.rotateDeg === 90 || opts.rotateDeg === 270;
  const rotW = swapped ? source.height : source.width;
  const rotH = swapped ? source.width : source.height;
  const coverScale = opts.cropSquare
    ? Math.max(outW / rotW, outH / rotH)
    : Math.min(outW / rotW, outH / rotH);

  const supportsCanvasFilter = "filter" in ctx;
  ctx.save();
  if (supportsCanvasFilter) {
    ctx.filter = filterCssFor(opts.filter);
  }
  ctx.translate(outW / 2, outH / 2);
  if (opts.flipH) ctx.scale(-1, 1);
  if (opts.rotateDeg !== 0) ctx.rotate((opts.rotateDeg * Math.PI) / 180);
  const drawW = source.width * coverScale;
  const drawH = source.height * coverScale;
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  if (!supportsCanvasFilter && opts.filter !== "none") {
    applyPixelFilterFallback(ctx, outW, outH, opts.filter);
  }

  const text = opts.text.trim();
  if (text) {
    const basePx = opts.textSize === "sm" ? 26 : opts.textSize === "lg" ? 44 : 34;
    const fontSize = Math.max(14, Math.round((basePx * outW) / 360));
    const lineHeight = Math.round(fontSize * 1.18);
    const lines = text.slice(0, 80).split("\n").slice(0, 3);
    ctx.font = `800 ${fontSize}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.16));
    ctx.strokeStyle = opts.textColor === "#111111" ? "#ffffff" : "#000000";
    ctx.fillStyle = opts.textColor;

    const totalH = (lines.length - 1) * lineHeight;
    let centerY = outH * 0.5;
    if (opts.textPosition === "top") centerY = Math.max(lineHeight, outH * 0.16 + totalH / 2);
    if (opts.textPosition === "bottom")
      centerY = Math.min(outH - lineHeight, outH * 0.84 - totalH / 2);

    const startY = centerY - totalH / 2;
    lines.forEach((line, idx) => {
      const y = startY + idx * lineHeight;
      ctx.strokeText(line, outW / 2, y, outW - 24);
      ctx.fillText(line, outW / 2, y, outW - 24);
    });
  }

  if (opts.sticker) {
    const emojiSize = Math.max(24, Math.round((72 * outW) / 360));
    const pad = Math.round(outW * 0.05);
    ctx.font = `${emojiSize}px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif`;
    let x = outW - pad;
    let y = outH - pad;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";

    if (opts.stickerCorner === "tl") {
      x = pad;
      y = pad;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
    } else if (opts.stickerCorner === "tr") {
      x = outW - pad;
      y = pad;
      ctx.textAlign = "right";
      ctx.textBaseline = "top";
    } else if (opts.stickerCorner === "bl") {
      x = pad;
      y = outH - pad;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
    } else if (opts.stickerCorner === "center") {
      x = outW / 2;
      y = outH / 2;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
    }
    ctx.fillText(opts.sticker, x, y);
  }

  ctx.restore();
}

const SIZE_STEPS = [480, 380, 300] as const;
const COLOR_STEPS = [256, 128, 64] as const;

/** Re-encode decoded GIF frames with edits applied, fitting safely under 5 MB. */
export async function reencodeEditedGif(
  decoded: DecodedGif,
  opts: GifEditOptions,
  onProgress?: (percent: number, stage: string) => void,
): Promise<GifResult> {
  const sequence = buildEditedFrameSequence(decoded.frames, opts);
  if (sequence.length === 0) {
    throw new Error("Select at least 1 frame to export.");
  }

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = decoded.width;
  srcCanvas.height = decoded.height;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) throw new Error("This browser can't edit GIF frames.");

  let lastError: Error | null = null;

  for (const maxEdge of SIZE_STEPS) {
    const { width: outW, height: outH } = computeOutputDimensions(
      decoded.width,
      decoded.height,
      opts,
      maxEdge,
    );

    const outCanvas = document.createElement("canvas");
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext("2d", { willReadFrequently: true });
    if (!outCtx) throw new Error("This browser can't render GIF frames.");
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = "high";

    for (const colors of COLOR_STEPS) {
      const gif = GIFEncoder();

      try {
        for (let i = 0; i < sequence.length; i++) {
          const frame = sequence[i]!;
          const imgData = srcCtx.createImageData(decoded.width, decoded.height);
          imgData.data.set(frame.pixels);
          srcCtx.putImageData(imgData, 0, 0);
          paintEditedFrameToCanvas(outCtx, srcCanvas, outW, outH, opts);

          const { data } = outCtx.getImageData(0, 0, outW, outH);
          const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          const palette = quantize(rgba, colors, { format: "rgb565" });
          const index = applyPalette(rgba, palette, "rgb565");
          gif.writeFrame(index, outW, outH, { palette, delay: frame.delayMs });

          if (i % 2 === 0 || i === sequence.length - 1) {
            onProgress?.(
              Math.min(95, Math.round(((i + 1) / sequence.length) * 85) + 10),
              colors === COLOR_STEPS[0] ? "Saving edited GIF" : "Optimizing file size",
            );
            // Yield a frame so mobile browsers stay responsive while encoding.
            await new Promise<void>((r) => window.setTimeout(r, 0));
          }
        }

        gif.finish();
        const bytes = gif.bytes();
        if (bytes.byteLength === 0) throw new Error("Edited GIF came out empty.");

        const blob = new Blob([bytes as unknown as BlobPart], { type: "image/gif" });
        if (blob.size > MAX_GIF_BYTES) {
          lastError = new Error("Edited GIF exceeds 5 MB.");
          continue;
        }

        const totalMs = sequence.reduce((sum, f) => sum + f.delayMs, 0);
        onProgress?.(100, "Done");
        return { blob, width: outW, height: outH, duration: totalMs / 1000 };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
  }

  throw (
    lastError ?? new Error("Couldn't fit this edited GIF under 5 MB. Try trimming a shorter loop.")
  );
}
