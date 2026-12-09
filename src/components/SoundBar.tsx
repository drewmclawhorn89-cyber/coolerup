import { Link } from "@tanstack/react-router";

export type SoundBarProps = {
  soundId?: string | null | undefined;
  /** Sound title, e.g. "Original sound - @drewmclawhorn3". */
  title: string;
  creatorUsername?: string | null | undefined;
  onOpenSound?: (() => void) | undefined;
  className?: string | undefined;
};

/**
 * TikTok-style sound bar pinned at the very bottom of the video info stack.
 * Format: `♫ [Sound Name]`, truncated cleanly with ellipsis and never duplicated.
 *
 * Note: there is deliberately no "Original audio" toggle here. Once a post is
 * published with a different sound, that sound is the only audio a viewer
 * hears — the video/pic itself never shows a button to switch back to the
 * original audio.
 */
export function SoundBar({
  soundId,
  title,
  creatorUsername,
  onOpenSound,
  className = "",
}: SoundBarProps) {
  const label = title?.trim() || `Original sound - @${creatorUsername ?? "creator"}`;
  const inner = (
    <>
      <span aria-hidden className="shrink-0 text-[12px] leading-4 text-white drop-shadow">
        ♫
      </span>
      <span className="min-w-0 truncate text-[12px] font-medium leading-4 text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
        {label}
      </span>
    </>
  );

  return (
    <div
      data-testid="video-card-sound"
      className={`repost-sound-bar pointer-events-auto flex max-w-[calc(100vw-90px)] items-center gap-1.5 md:max-w-full ${className}`}
    >
      {soundId ? (
        <Link
          to="/sound/$soundId"
          params={{ soundId }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Open sound: ${label}`}
          className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-black/45 px-2 py-0.5 backdrop-blur-sm"
        >
          {inner}
        </Link>
      ) : onOpenSound ? (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenSound();
          }}
          aria-label={`Open sound: ${label}`}
          className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-black/45 px-2 py-0.5 text-left backdrop-blur-sm"
        >
          {inner}
        </button>
      ) : (
        <div
          aria-label={`Sound: ${label}`}
          className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-black/45 px-2 py-0.5 backdrop-blur-sm"
        >
          {inner}
        </div>
      )}
    </div>
  );
}
