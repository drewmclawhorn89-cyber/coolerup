import { detectExistingVideoWatermark } from "./existingWatermark";
import { readBlobHeaderAndTailBytes, scanMediaHeaderSignatures, normalizeOriginalSource } from "./smartWatermark";

/** Saved provenance used by downloads, without asking the uploader to choose. */
export type VideoSourceChoice = "coolerup" | "tiktok" | "youtube" | "other";

export const VIDEO_SOURCE_QUESTION = "Where did this video come from?";

export const VIDEO_SOURCE_OPTIONS: ReadonlyArray<{ value: VideoSourceChoice; label: string }> = [
  { value: "coolerup", label: "Recorded in Coolerup" },
  { value: "tiktok", label: "TikTok" },
  { value: "youtube", label: "YouTube" },
  { value: "other", label: "Other App" },
];

export const VIDEO_SOURCE_REQUIRED_MESSAGE = "Choose where this video came from before posting.";

export function isVideoSourceChoice(value: unknown): value is VideoSourceChoice {
  return value === "coolerup" || value === "tiktok" || value === "youtube" || value === "other";
}

/** The two values saved on the video row for a chosen source. */
export function videoSourceColumns(choice: VideoSourceChoice): {
  has_external_watermark: boolean;
  original_source: VideoSourceChoice;
} {
  if (!isVideoSourceChoice(choice)) throw new Error(VIDEO_SOURCE_REQUIRED_MESSAGE);
  return { has_external_watermark: choice !== "coolerup", original_source: choice };
}

/**
 * Inspect the actual file, never its name. Only a mark visible in the picture
 * makes a file "from another app": container metadata just names which app,
 * because clean files that passed through TikTok or CapCut still need the
 * Coolerup mark on download. Unreadable files stay unknown.
 */
export async function detectUploadVideoSource(blob: Blob): Promise<VideoSourceChoice | null> {
  try {
    if (!(await detectExistingVideoWatermark(blob))) return "coolerup";
    const header = scanMediaHeaderSignatures(await readBlobHeaderAndTailBytes(blob));
    return header.detected ? normalizeOriginalSource(header.platform, true) : "other";
  } catch {
    return null;
  }
}
