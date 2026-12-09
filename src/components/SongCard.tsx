import { Heart, Music2, Pause, Pencil, Play, Trash2 } from "lucide-react";
import { DownloadButton } from "@/components/DownloadButton";
import { useCompressedThumbnail } from "@/lib/thumbnailCache";
import {
  formatDuration,
  formatPlays,
  getKnownDuration,
  isYouTubeSound,
  soundCoverGradient,
  soundCoverUrl,
  type Sound,
} from "@/lib/sounds";

/**
 * Cover art for a sound.
 *
 * `sounds` has no `cover_url` column, so instead of inventing images we render
 * a stable gradient derived from the sound id. Same song = same cover, no
 * network request, and it looks deliberate rather than broken.
 */
export function SoundCover({
  sound,
  className = "",
  rounded = "rounded-xl",
}: {
  sound: Pick<Sound, "id" | "title" | "cover_url" | "youtube_url">;
  className?: string;
  rounded?: string;
}) {
  const initial = (sound.title || "?")
    .replace(/^Original sound.*/i, "♪")
    .trim()
    .charAt(0)
    .toUpperCase();
  const cover = soundCoverUrl(sound);
  const compressedCover = useCompressedThumbnail(cover, { maxDim: 160 });
  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden ${rounded} ${className}`}
      style={{ background: soundCoverGradient(sound.id) }}
      aria-hidden="true"
    >
      {compressedCover || cover ? (
        // YouTube thumbnail (or any real cover) — the gradient shows while it loads.
        <img
          src={compressedCover || cover || ""}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <span className="text-2xl font-black text-white/90 drop-shadow-sm">{initial}</span>
      )}
      <Music2 className="absolute bottom-1 right-1 h-3 w-3 text-white/60 drop-shadow" />
    </div>
  );
}

/** Small "Full song" / "0:42" pill. */
export function DurationBadge({ soundId }: { soundId: string }) {
  const seconds = getKnownDuration(soundId);
  if (typeof seconds !== "number" || seconds <= 0) return null;
  const full = seconds >= 25;
  return (
    <span className="rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur">
      {full ? `Full song · ${formatDuration(seconds)}` : formatDuration(seconds)}
    </span>
  );
}

/**
 * Horizontal-scroll card used by the "Top Songs" / "Trending" / "Your Sounds"
 * rows. Cover on top, title + artist + plays underneath.
 */
export function SongCard({
  sound,
  onOpen,
  saved = false,
  onToggleSave,
  playing = false,
}: {
  sound: Sound;
  onOpen: () => void;
  saved?: boolean;
  onToggleSave?: () => void;
  playing?: boolean;
}) {
  return (
    <div className="group relative w-32 shrink-0">
      {/* Cover is its own button so the download control can sit beside it
          instead of nesting a button inside a button. */}
      <div className="relative">
        <button
          type="button"
          onClick={onOpen}
          className="block w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label={`Play ${sound.title}`}
        >
          <SoundCover sound={sound} className="aspect-square w-full" rounded="rounded-2xl" />
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
            </span>
          </span>
        </button>
        <span className="pointer-events-none absolute bottom-1.5 left-1.5">
          <DurationBadge soundId={sound.id} />
        </span>
        <span className="absolute bottom-1.5 right-1.5">
          <DownloadButton sound={sound} variant="icon" />
        </span>
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-label={`Play ${sound.title}`}
      >
        <p className="mt-1.5 truncate text-[13px] font-semibold leading-tight">{sound.title}</p>
        <p className="truncate text-[11px] text-muted-foreground">
          {isYouTubeSound(sound) ? sound.creator_username : `@${sound.creator_username}`}
        </p>
        <p className="truncate text-[11px] text-muted-foreground/70">
          {formatPlays(sound.uses_count)}
        </p>
      </button>
      {onToggleSave && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSave();
          }}
          aria-label={saved ? "Remove from Your Sounds" : "Save to Your Sounds"}
          className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur"
        >
          <Heart className={`h-3.5 w-3.5 ${saved ? "fill-red-500 text-red-500" : ""}`} />
        </button>
      )}
    </div>
  );
}

/** Full-width row used by the "Full Songs" list. */
export function SongRow({
  sound,
  onOpen,
  saved = false,
  onToggleSave,
  playing = false,
  index,
  onRename,
  onDelete,
}: {
  sound: Sound;
  onOpen: () => void;
  saved?: boolean;
  onToggleSave?: () => void;
  playing?: boolean;
  index?: number;
  /** Owner-only: rename this sound. */
  onRename?: (() => void) | undefined;
  /** Owner-only: delete this song (used for songs the user uploaded). */
  onDelete?: (() => void) | undefined;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl p-1.5 hover:bg-white/5">
      {typeof index === "number" && (
        <span className="w-4 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
          {index + 1}
        </span>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-label={`Play ${sound.title}`}
      >
        <div className="relative shrink-0">
          <SoundCover sound={sound} className="h-12 w-12" rounded="rounded-lg" />
          <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/40 opacity-0 transition hover:opacity-100">
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
          </span>
        </div>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold">{sound.title}</span>
            <DurationBadge soundId={sound.id} />
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {isYouTubeSound(sound) ? sound.creator_username : `@${sound.creator_username}`} ·{" "}
            {formatPlays(sound.uses_count)}
          </span>
        </span>
      </button>
      <DownloadButton sound={sound} variant="pill" />
      {onRename && (
        <button
          type="button"
          onClick={onRename}
          aria-label={`Rename ${sound.title}`}
          title="Rename sound"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground"
        >
          <Pencil className="h-4 w-4" />
        </button>
      )}
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete ${sound.title}`}
          title="Delete this upload"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
      {onToggleSave && (
        <button
          type="button"
          onClick={onToggleSave}
          aria-label={saved ? "Remove from Your Sounds" : "Save to Your Sounds"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-white/10"
        >
          <Heart
            className={`h-4 w-4 ${saved ? "fill-red-500 text-red-500" : "text-muted-foreground"}`}
          />
        </button>
      )}
    </div>
  );
}
