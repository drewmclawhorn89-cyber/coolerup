import { analyzeCornerWatermarkFrames, type FrameSample } from "./smartWatermark";

/** On-device inspection of the actual video bytes & pixels, never filenames or uploader claims. */
export type WatermarkReading = { text: string; confidence: number };

const BRAND_MIN_CONFIDENCE = 20;
const HANDLE_MIN_CONFIDENCE = 40;

export function hasExistingWatermark(readings: readonly WatermarkReading[]): boolean {
  const handles = new Map<string, number>();
  for (const reading of readings) {
    // A whole-frame read mixes the mark with busy scenery, so its overall
    // confidence is low even when the mark is read perfectly. Random noise
    // does not spell an app's name, so the name alone is enough.
    if (reading.confidence < BRAND_MIN_CONFIDENCE) continue;
    const text = reading.text.toLowerCase();
    const compact = text.replace(/\s+/g, "");
    if (
      /\b(tik\s*tok|instagram|youtube|snap\s*chat|facebook|twitter|pinterest|reddit|kwai|kuaishou|douyin|triller|likee|vimeo|cooler\s*up|cap\s*cut|threads|lemon8|xiaohongshu|rednote|inshot|kinemaster|filmora|vivavideo|vllo|snaptik|ssstik)\b/i.test(
        text,
      ) ||
      /(?:tiktok|instagram|youtube|snapchat|facebook|twitter|pinterest|reddit|kwai|douyin|triller|likee|vimeo|capcut|threads|snaptik|ssstik)\.com\b/.test(
        compact,
      )
    ) {
      return true;
    }
    // An unfamiliar service/creator stamp must recur on different sampled frames.
    // One incidental caption containing an @mention is not enough.
    if (reading.confidence < HANDLE_MIN_CONFIDENCE) continue;
    const unique = new Set(text.match(/@[a-z0-9_][a-z0-9_.]{2,29}/g) ?? []);
    for (const handle of unique) {
      const count = (handles.get(handle) ?? 0) + 1;
      handles.set(handle, count);
      if (count >= 2) return true;
    }
  }
  return false;
}

/** Size of the picture handed to the text reader. */
const OCR_FRAME_WIDTH = 1000;
const OCR_FRAME_MAX_HEIGHT = 1800;
/** Darkest colour channel a pixel may have and still count as white lettering. */
const WHITE_INK_MIN = 232;

export function watermarkSampleTimes(duration: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Cannot inspect this video");
  const end = Math.max(0, duration - 0.1);
  return [
    ...new Set([
      Math.min(0.15, end),
      Math.min(3.3, end),
      Math.min(6.3, end),
      duration / 2,
      // Other apps close on a branded end card; catch it as well as the last frame.
      Math.max(0, duration - 1),
      end,
    ]),
  ];
}

function waitForVideo(video: HTMLVideoElement, event: string, action: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener("error", failed);
    };
    const ready = () => {
      cleanup();
      resolve();
    };
    const failed = () => {
      cleanup();
      reject(new Error("Cannot read video for watermark detection"));
    };
    const timer = setTimeout(failed, 15_000);
    video.addEventListener(event, ready, { once: true });
    video.addEventListener("error", failed, { once: true });
    action();
  });
}

/**
 * True only when the decoded picture itself shows a burned-in mark: corner
 * logos/overlays and corner OCR text across several timestamps (including
 * moving marks). Container metadata is deliberately ignored here: a file that
 * merely passed through another app can still have a clean picture.
 * Unreadable media fails closed instead of allowing an unchecked export.
 */
export async function detectVisibleVideoWatermark(
  blob: Blob,
  onProgress?: (progress: { percent: number; stage: string }) => void,
  onReading?: (text: string, confidence: number) => void,
): Promise<boolean> {
  onProgress?.({ percent: 1, stage: "Checking existing watermark" });

  // 2. Load playable video frames for pixel + OCR corner inspection
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const url = URL.createObjectURL(blob);
  let worker: Awaited<ReturnType<typeof import("tesseract.js").createWorker>> | undefined;

  try {
    await waitForVideo(video, "loadeddata", () => {
      video.src = url;
      video.load();
    });
    const times = watermarkSampleTimes(video.duration);
    if (!video.videoWidth || !video.videoHeight) throw new Error("Video has no readable frames");

    try {
      const { createWorker, PSM } = await import("tesseract.js");
      worker = await createWorker("eng", 1, {
        workerPath: new URL("/watermark-ocr/worker.min.js", window.location.origin).href,
        corePath: new URL("/watermark-ocr/tesseract-core-lstm.wasm.js", window.location.origin)
          .href,
        langPath: new URL("/watermark-ocr/", window.location.origin).href,
        workerBlobURL: false,
      });
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    } catch {
      worker = undefined;
    }

    // Read the whole picture, not just the corners: TikTok's mark sits on the
    // left edge near the middle and on the lower right, and other apps place
    // theirs along any edge.
    const ocrCanvas = document.createElement("canvas");
    const ocrCtx = ocrCanvas.getContext("2d", { willReadFrequently: true });
    const ocrScale = Math.min(
      OCR_FRAME_WIDTH / video.videoWidth,
      OCR_FRAME_MAX_HEIGHT / video.videoHeight,
    );
    ocrCanvas.width = Math.max(2, Math.round(video.videoWidth * ocrScale));
    ocrCanvas.height = Math.max(2, Math.round(video.videoHeight * ocrScale));
    const isolatedCanvas = document.createElement("canvas");
    isolatedCanvas.width = ocrCanvas.width;
    isolatedCanvas.height = ocrCanvas.height;
    const isolatedCtx = isolatedCanvas.getContext("2d");

    const visualScale = Math.min(1, 240 / Math.max(video.videoWidth, video.videoHeight));
    const vw = Math.max(48, Math.round(video.videoWidth * visualScale));
    const vh = Math.max(48, Math.round(video.videoHeight * visualScale));
    const visualCanvas = document.createElement("canvas");
    visualCanvas.width = vw;
    visualCanvas.height = vh;
    const visualCtx = visualCanvas.getContext("2d", { willReadFrequently: true });

    if (!ocrCtx && !visualCtx) throw new Error("Canvas is unavailable");

    const readings: WatermarkReading[] = [];
    const visualFrames: FrameSample[] = [];

    for (const [index, time] of times.entries()) {
      if (Math.abs(video.currentTime - time) > 0.01) {
        await waitForVideo(video, "seeked", () => {
          video.currentTime = time;
        });
      }

      if (visualCtx) {
        try {
          visualCtx.drawImage(video, 0, 0, vw, vh);
          const imageData = visualCtx.getImageData(0, 0, vw, vh);
          visualFrames.push({ width: vw, height: vh, data: imageData.data });
          if (analyzeCornerWatermarkFrames(visualFrames).detected) {
            return true;
          }
        } catch {
          /* ignore visual frame read failure when OCR still runs */
        }
      }

      if (worker && ocrCtx) {
        ocrCtx.drawImage(video, 0, 0, ocrCanvas.width, ocrCanvas.height);
        const { data } = await worker.recognize(ocrCanvas);
        readings.push({ text: data.text, confidence: data.confidence });
        onReading?.(data.text, data.confidence);
        onProgress?.({
          percent: Math.round(((index + 1) / times.length) * 4),
          stage: "Checking existing watermark",
        });
        if (hasExistingWatermark(readings)) return true;

        // White marks on pale scenery are too faint for the reader as-is.
        // Keep only the near-white, colourless pixels (the mark's lettering)
        // and read that picture as well.
        if (isolatedCtx) {
          try {
            const frame = ocrCtx.getImageData(0, 0, ocrCanvas.width, ocrCanvas.height);
            const px = frame.data;
            for (let i = 0; i < px.length; i += 4) {
              const ink = Math.min(px[i]!, px[i + 1]!, px[i + 2]!) >= WHITE_INK_MIN ? 0 : 255;
              px[i] = ink;
              px[i + 1] = ink;
              px[i + 2] = ink;
              px[i + 3] = 255;
            }
            isolatedCtx.putImageData(frame, 0, 0);
            const isolated = await worker.recognize(isolatedCanvas);
            readings.push({ text: isolated.data.text, confidence: isolated.data.confidence });
            onReading?.(isolated.data.text, isolated.data.confidence);
            if (hasExistingWatermark(readings)) return true;
          } catch {
            /* the plain read above still counts */
          }
        }
      }
    }

    if (!worker && visualFrames.length === 0) {
      throw new Error("Cannot inspect video frames for watermark detection");
    }

    return analyzeCornerWatermarkFrames(visualFrames).detected;
  } finally {
    await worker?.terminate();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/**
 * Whether a file already carries a watermark that must be preserved. Only the
 * visible picture decides; container metadata never does.
 */
export const detectExistingVideoWatermark = detectVisibleVideoWatermark;
