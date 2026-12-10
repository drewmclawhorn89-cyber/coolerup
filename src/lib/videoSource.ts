/**
 * Where a creator says a video came from, chosen on the posting screens.
 * The choice is saved with the video and decides whether a download gets the
 * Coolerup mark: videos from another app already carry that app's mark, so
 * they download untouched.
 */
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
