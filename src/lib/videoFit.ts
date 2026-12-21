export type MediaFitMode = "cover" | "contain";

export type VideoMediaLayout = {
  fit: MediaFitMode;
  isLandscape: boolean;
};

/**
 * Maximum aspect-ratio mismatch allowed before `object-cover` would crop too
 * much of the frame. Beyond ~8% difference (including landscape, square, 4:3,
 * 3:4, or 9:16 inside taller/shorter viewports), the player resizes to
 * `object-contain` so the viewer can see the full video without cut-off edges.
 */
const CROP_THRESHOLD = 1.08;

export function computeVideoMediaLayout(
  mediaWidth: number,
  mediaHeight: number,
  boxWidth: number,
  boxHeight: number,
): VideoMediaLayout {
  if (
    !Number.isFinite(mediaWidth) ||
    !Number.isFinite(mediaHeight) ||
    mediaWidth <= 0 ||
    mediaHeight <= 0
  ) {
    return { fit: "cover", isLandscape: false };
  }

  const mediaRatio = mediaWidth / mediaHeight;
  const isLandscape = mediaRatio >= 1.15;
  const boxRatio =
    Number.isFinite(boxWidth) && Number.isFinite(boxHeight) && boxWidth > 0 && boxHeight > 0
      ? boxWidth / boxHeight
      : 9 / 16;

  const cropRatio = Math.max(mediaRatio / boxRatio, boxRatio / mediaRatio);
  if (isLandscape || cropRatio > CROP_THRESHOLD) {
    return { fit: "contain", isLandscape };
  }
  return { fit: "cover", isLandscape };
}
