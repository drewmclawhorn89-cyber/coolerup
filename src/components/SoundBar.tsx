import { Link } from "@tanstack/react-router";
import { Music } from "lucide-react";

export type SoundBarProps = {
  soundId: string;
  /** Sound title, e.g. "Original sound - @drewmclawhorn3". */
  title: string;
  creatorUsername?: string | null;
  className?: string;
};

/**
 * TikTok-style sound bar that sits above the caption on a video card.
 * Tapping the marquee opens the sound page.
 *
 * Note: there is deliberately no "Original audio" toggle here. Once a post is
 * published with a different sound, that sound is the only audio a viewer
 * hears — the video/pic itself never shows a button to switch back to the
 * original audio.
 */
export function SoundBar({ soundId, title, creatorUsername, className = "" }: SoundBarProps) {
  const label = title?.trim() || `Original sound - @${creatorUsername ?? "creator"}`;

  return (
    <>
      {/* Keep the uploader handle just above the audio credit in VideoCard. */}
      <style>{`
        .video-caption:has(.repost-sound-bar) {
          display: flex;
          flex-direction: column;
          gap: 0;
        }
        .video-caption:has(.repost-sound-bar) > :nth-child(1) { order: 3; }
        .video-caption:has(.repost-sound-bar) > :nth-child(2) { order: 2; }
        .video-caption:has(.repost-sound-bar) > :nth-child(3) { order: 1; }
        .video-caption .poster-handle {
          margin-top: 0;
          font-size: 14px;
          line-height: 1.2;
        }
        .video-caption .repost-label {
          margin-top: 2px;
          font-size: 11px;
          line-height: 1.2;
        }
        .video-caption .repost-sound-bar {
          margin-top: 3px;
          line-height: 1.2;
        }
      `}</style>
      <div
        className={`repost-sound-bar pointer-events-auto flex max-w-[calc(100vw-90px)] items-center gap-2 md:max-w-[85%] ${className}`}
      >
        <Link
          to="/sound/$soundId"
          params={{ soundId }}
          aria-label={`Open sound: ${label}`}
          className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-black/35 px-2 py-0.5 backdrop-blur-sm"
        >
          <Music className="h-3 w-3 shrink-0 text-white drop-shadow" aria-hidden />
          <span className="min-w-0 truncate text-[12px] font-medium leading-4 text-white">
            {label}
          </span>
        </Link>
      </div>
    </>
  );
}
