import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Pencil, Play, Loader2 } from "lucide-react";
import { PaidVideoGate } from "@/components/PaidVideoGate";
import { formatPriceCents, useVideoOwnership } from "@/lib/paidVideos";
import { MATURE_LABEL, isMatureVideo } from "@/lib/matureVideos";
import { useCompressedThumbnail } from "@/lib/thumbnailCache";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import {
  formatDuration,
  formatViews,
  resolveFullVideoUrl,
  timeAgo,
  type FullVideo,
} from "@/lib/fullVideos";

/**
 * One cell in the /videos grid — YouTube's "home" card.
 *
 * Horizontal 16:9 thumbnail with the duration burned into the bottom-right
 * corner, then the title, channel handle, views and relative time underneath.
 *
 * Share and offline saving live on the watch page, not on the card, so the
 * grid stays clean and tapping a card is the only action.
 */
export function FullVideoCard({
  video,
  onEdit,
  onOpen,
  showBadge = false,
}: {
  video: FullVideo;
  /** When provided, an owner-only pencil button appears on the thumbnail. */
  onEdit?: ((video: FullVideo) => void) | undefined;
  /**
   * When provided, the card opens this handler instead of navigating to the
   * watch page. The Videos > Offline shelf uses it to play a local blob.
   */
  onOpen?: (() => void) | undefined;
  /**
   * When true, a red "YouTube" badge is drawn on the thumbnail.
   *
   * The /videos grid keeps this off so a YouTube pick looks exactly like a
   * native Coolerup upload in the grid. The watch page is where the YouTube
   * provenance is surfaced instead.
   */
  showBadge?: boolean;
}) {
  const [thumb, setThumb] = useState<string>("");
  const compressedThumb = useCompressedThumbnail(thumb || null, { maxDim: 320 });
  const isPaid = Boolean(video.is_paid) && (video.price_cents ?? 0) > 0;
  const mature = isMatureVideo(video);
  const owned = useVideoOwnership(video.id, "full", isPaid);

  useEffect(() => {
    let alive = true;
    if (!video.thumbnail_url) return;
    void resolveFullVideoUrl(video.thumbnail_url).then((u) => {
      if (alive) setThumb(u);
    });
    return () => {
      alive = false;
    };
  }, [video.thumbnail_url]);

  return (
    <div className="group relative min-w-0">
      {onEdit && (
        <button
          type="button"
          onClick={() => onEdit(video)}
          aria-label={`Edit ${video.title}`}
          title="Edit your video"
          className="absolute right-1.5 top-1.5 z-10 flex size-8 items-center justify-center rounded-full bg-black/70 text-white shadow-sm backdrop-blur transition hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Pencil className="size-4" />
        </button>
      )}

      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="block w-full min-w-0 text-left focus-visible:outline-none"
          aria-label={`Play ${video.title} offline`}
        >
          <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-zinc-800">
            {compressedThumb || thumb ? (
              <img
                src={compressedThumb || thumb}
                alt=""
                loading="lazy"
                decoding="async"
                className={`h-full w-full object-cover transition duration-200 group-hover:scale-[1.02] ${mature ? "scale-110 blur-xl" : ""}`}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-zinc-800 text-muted-foreground">
                <Play className="h-8 w-8" />
              </div>
            )}

            {video.duration > 0 && (
              <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums">
                {formatDuration(video.duration)}
              </span>
            )}

            {isPaid && !owned && (
              <span
                className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold leading-none"
                style={{ backgroundColor: "rgba(0,0,0,0.78)", color: "#FFC107" }}
              >
                <span aria-hidden>🔒</span>
                {formatPriceCents(video.price_cents)}
              </span>
            )}

            {mature && (
              <span
                className="absolute left-1.5 top-1.5 z-[1] flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold leading-none"
                style={{ backgroundColor: "rgba(0,0,0,0.8)", color: "#fff" }}
              >
                <span aria-hidden>🔒</span>
                {MATURE_LABEL}
              </span>
            )}

            {/* Only the owner ever sees a private row, so this badge is a
                reminder of the post's visibility rather than a gate. */}
            {video.is_private && (
              <span
                className="absolute left-1.5 top-1.5 z-[2] flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold leading-none"
                style={{ backgroundColor: "rgba(0,0,0,0.8)", color: "#3897F0" }}
              >
                <span aria-hidden>🔒</span>
                Private
              </span>
            )}

            {video.is_youtube && showBadge && (
              <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-youtube px-1.5 py-1 text-[11px] font-semibold leading-none text-youtube-foreground">
                <Play className="size-3 fill-current" /> YouTube
              </span>
            )}

            {video.status === "processing" && (
              <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded bg-amber-500/90 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-black">
                <Loader2 className="size-3 animate-spin" />
                Uploading
              </span>
            )}
          </div>

          <div className="mt-2 min-w-0">
            <h3 className="line-clamp-2 text-[13px] font-semibold leading-snug text-foreground">
              {video.title}
            </h3>
            <p className="mt-1 flex items-center gap-1 text-[12px] text-muted-foreground"><span className="truncate">@{video.username}</span><VerifiedBadge username={video.username} showPlan={false} /></p>
            <p className="truncate text-[12px] text-muted-foreground">
              {formatViews(video.views)} · {timeAgo(video.created_at)}
            </p>
          </div>
        </button>
      ) : (
        <Link
          to="/watch/$id"
          params={{ id: video.id }}
          className="block min-w-0 focus-visible:outline-none"
          aria-label={`${video.title} by ${video.username}`}
        >
          <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-zinc-800">
            {compressedThumb || thumb ? (
              <img
                src={compressedThumb || thumb}
                alt=""
                loading="lazy"
                decoding="async"
                className={`h-full w-full object-cover transition duration-200 group-hover:scale-[1.02] ${mature ? "scale-110 blur-xl" : ""}`}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-zinc-800 text-muted-foreground">
                <Play className="h-8 w-8" />
              </div>
            )}

            {video.duration > 0 && (
              <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums">
                {formatDuration(video.duration)}
              </span>
            )}

            {isPaid && !owned && (
              <PaidVideoGate
                videoId={video.id}
                kind="full"
                priceCents={video.price_cents ?? 0}
                title={video.title}
                thumbnailUrl={thumb || null}
                variant="compact"
              />
            )}

            {mature && (
              <span
                className="absolute left-1.5 top-1.5 z-[1] flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold leading-none"
                style={{ backgroundColor: "rgba(0,0,0,0.8)", color: "#fff" }}
              >
                <span aria-hidden>🔒</span>
                {MATURE_LABEL}
              </span>
            )}

            {/* Only the owner ever sees a private row, so this badge is a
                reminder of the post's visibility rather than a gate. */}
            {video.is_private && (
              <span
                className="absolute left-1.5 top-1.5 z-[2] flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold leading-none"
                style={{ backgroundColor: "rgba(0,0,0,0.8)", color: "#3897F0" }}
              >
                <span aria-hidden>🔒</span>
                Private
              </span>
            )}

            {video.is_youtube && showBadge && (
              <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-youtube px-1.5 py-1 text-[11px] font-semibold leading-none text-youtube-foreground">
                <Play className="size-3 fill-current" /> YouTube
              </span>
            )}

            {video.status === "processing" && (
              <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded bg-amber-500/90 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-black">
                <Loader2 className="size-3 animate-spin" />
                Uploading
              </span>
            )}
          </div>

          <div className="mt-2 min-w-0">
            <h3 className="line-clamp-2 text-[13px] font-semibold leading-snug text-foreground">
              {video.title}
            </h3>
            <p className="mt-1 flex items-center gap-1 text-[12px] text-muted-foreground"><span className="truncate">@{video.username}</span><VerifiedBadge username={video.username} showPlan={false} /></p>
            <p className="truncate text-[12px] text-muted-foreground">
              {formatViews(video.views)} · {timeAgo(video.created_at)}
            </p>
          </div>
        </Link>
      )}
    </div>
  );
}
