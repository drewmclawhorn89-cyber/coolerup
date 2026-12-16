import { supabase } from "@/integrations/supabase/client";
import { safeRandomUUID } from "@/lib/browserSafe";
import { isFacebookVideoUrl } from "@/lib/facebook";
import { FULL_VIDEO_BUCKET, probeVideo, uploadWithProgress } from "@/lib/fullVideos";

export const MAX_AD_BYTES = 50 * 1024 * 1024;
export const MAX_AD_SECONDS = 15;
const AD_FORMATS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/ogg": "ogg",
};

export function isYouTubeFullVideo(
  video?: {
    is_youtube?: boolean | null;
    youtube_id?: string | null;
    original_source?: string | null;
  } | null,
): boolean {
  return Boolean(video?.is_youtube || video?.youtube_id || video?.original_source === "youtube");
}

export function isFacebookFullVideo(
  video?: {
    is_facebook?: boolean | null;
    facebook_url?: string | null;
    source_provider?: string | null;
    original_source?: string | null;
    video_url?: string | null;
  } | null,
): boolean {
  if (!video) return false;
  if (
    video.is_facebook ||
    video.facebook_url ||
    video.original_source === "facebook" ||
    video.source_provider === "facebook"
  ) {
    return true;
  }
  return isFacebookVideoUrl(video.video_url);
}

export function isExternalEmbedFullVideo(
  video?: {
    is_youtube?: boolean | null;
    youtube_id?: string | null;
    is_facebook?: boolean | null;
    facebook_url?: string | null;
    source_provider?: string | null;
    original_source?: string | null;
    video_url?: string | null;
  } | null,
): boolean {
  return isYouTubeFullVideo(video) || isFacebookFullVideo(video);
}

export function validateCreatorAd(file: File): string | null {
  if (!AD_FORMATS[file.type]) return "Choose an MP4, WebM or Ogg video.";
  if (!file.size) return "This video file is empty.";
  if (file.size > MAX_AD_BYTES) return "Choose an ad video smaller than 50 MB.";
  return null;
}

export function videoPreRollKind(
  fromVideos: boolean,
  adFree: boolean,
  adUrl?: string | null,
  isExternalEmbed = false,
): "creator" | "app" | "none" {
  if (!fromVideos || adFree || isExternalEmbed) return "none";
  return adUrl ? "creator" : "app";
}

export async function uploadCreatorAd(
  file: File,
  userId: string,
  onProgress: (percent: number) => void,
): Promise<string> {
  const error = validateCreatorAd(file);
  if (error) throw new Error(error);
  const { data } = await supabase.auth.getUser();
  if (data.user?.id !== userId) throw new Error("Sign in to upload your ad.");
  const { duration } = await probeVideo(file);
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_AD_SECONDS) {
    throw new Error("Choose an ad video up to 15 seconds long.");
  }
  const extension = AD_FORMATS[file.type];
  if (!extension) throw new Error("Choose a supported video file.");
  const path = `${userId}/full-ads/${safeRandomUUID()}.${extension}`;
  await uploadWithProgress(FULL_VIDEO_BUCKET, path, file, onProgress);
  return `storage:${path}`;
}
