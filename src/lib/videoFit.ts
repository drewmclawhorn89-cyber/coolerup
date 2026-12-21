export type VideoMediaLayout = {
  fit: "cover" | "contain";
  isLandscape: boolean;
};

const CROP_THRESHOLD = 1.08;
const LANDSCAPE_RATIO = 1.15;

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
  const isLandscape = mediaRatio >= LANDSCAPE_RATIO;

  if (
    !Number.isFinite(boxWidth) ||
    !Number.isFinite(boxHeight) ||
    boxWidth <= 0 ||
    boxHeight <= 0
  ) {
    return {
      fit: isLandscape || mediaRatio >= 0.85 ? "contain" : "cover",
      isLandscape,
    };
  }

  const boxRatio = boxWidth / boxHeight;
  const mismatch = Math.max(mediaRatio / boxRatio, boxRatio / mediaRatio);

  return {
    fit: mismatch > CROP_THRESHOLD ? "contain" : "cover",
    isLandscape,
  };
}
