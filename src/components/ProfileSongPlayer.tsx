import { useEffect, useId, useRef, useState } from "react";
import { Music, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { extractYouTubeId } from "@/lib/youtube";
import { youtubeEmbedUrl } from "@/lib/youtubeSongs";
import {
  loadYouTubeIframeApi,
  YT_ENDED,
  YT_PAUSED,
  YT_PLAYING,
  type YTPlayer,
} from "@/lib/youtubeIframeLoader";
import { getContrastTextForAccent, normalizeHexColor } from "@/lib/profileCustomization";

type ProfileSongPlayerProps = {
  songUrl: string;
  songName: string;
  accentColor?: string;
  textColor?: string;
};

/**
 * Compact MySpace-style profile music player.
 *
 * Rules:
 * - NEVER autoplays for visitors or profile owners.
 * - Sound stays OFF/muted by default until the user taps Play (and only unmutes when toggled or played intentionally).
 * - Only renders for valid YouTube / YouTube Music URLs (extractYouTubeId).
 */
export function ProfileSongPlayer({
  songUrl,
  songName,
  accentColor = "#fe2c55",
  textColor = "#ffffff",
}: ProfileSongPlayerProps) {
  const videoId = extractYouTubeId(songUrl);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [activated, setActivated] = useState(false);
  const [failed, setFailed] = useState(false);
  const containerId = useId().replace(/:/g, "-");
  const playerRef = useRef<YTPlayer | null>(null);
  const mountNodeRef = useRef<HTMLDivElement>(null);

  const safeAccent = normalizeHexColor(accentColor, "#fe2c55");
  const buttonText = getContrastTextForAccent(safeAccent);

  // Reset player state when profile song changes
  useEffect(() => {
    setPlaying(false);
    setMuted(true);
    setActivated(false);
    setFailed(false);
    try {
      playerRef.current?.destroy();
    } catch {
      /* ignore cleanup */
    }
    playerRef.current = null;
  }, [videoId]);

  useEffect(() => {
    if (!activated || !videoId) return;
    let alive = true;

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (!alive || !mountNodeRef.current) return;
        const player = new YT.Player(mountNodeRef.current, {
          videoId,
          playerVars: {
            autoplay: 1,
            controls: 0,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            enablejsapi: 1,
          },
          events: {
            onReady: () => {
              if (!alive) return;
              try {
                // Visitor tapped Play -> start playback with sound enabled when unmuted on explicit tap
                if (muted) {
                  player.mute();
                } else {
                  player.unMute();
                  player.setVolume(80);
                }
                player.playVideo();
                setPlaying(true);
              } catch {
                /* ignore in non-browser tests */
              }
            },
            onStateChange: (ev) => {
              if (!alive) return;
              if (ev.data === YT_PLAYING) setPlaying(true);
              else if (ev.data === YT_PAUSED || ev.data === YT_ENDED) setPlaying(false);
            },
            onError: () => {
              if (!alive) return;
              setPlaying(false);
              setFailed(true);
            },
          },
        });
        playerRef.current = player;
      })
      .catch(() => {
        if (alive) setFailed(false);
      });

    return () => {
      alive = false;
      try {
        playerRef.current?.destroy();
      } catch {
        /* ignore */
      }
      playerRef.current = null;
    };
  }, [activated, videoId]);

  if (!videoId) return null;

  const handleTogglePlay = () => {
    if (!activated) {
      setMuted(false);
      setActivated(true);
      setPlaying(true);
      return;
    }
    const player = playerRef.current;
    if (playing) {
      try {
        player?.pauseVideo();
      } catch {
        /* ignore */
      }
      setPlaying(false);
    } else {
      try {
        if (muted) {
          player?.unMute();
          player?.setVolume(80);
          setMuted(false);
        }
        player?.playVideo();
      } catch {
        /* ignore */
      }
      setPlaying(true);
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    const player = playerRef.current;
    if (!player) return;
    try {
      if (nextMuted) player.mute();
      else {
        player.unMute();
        player.setVolume(80);
      }
    } catch {
      /* ignore */
    }
  };

  const fallbackEmbedSrc = youtubeEmbedUrl(videoId, {
    autoplay: activated && playing,
    mute: muted,
    loop: true,
    origin: typeof window !== "undefined" ? window.location.origin : undefined,
  });

  return (
    <div
      data-testid="profile-song-player"
      className="inline-flex max-w-full items-center gap-2 rounded-xl border border-white/20 bg-black/65 px-3 py-2 backdrop-blur-sm"
      style={{ color: textColor }}
    >
      <button
        type="button"
        onClick={handleTogglePlay}
        aria-label={playing ? `Pause ${songName}` : `Play ${songName}`}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
        style={{ backgroundColor: safeAccent, color: buttonText }}
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
      </button>

      <div className="min-w-0 flex-1 pr-1">
        <p
          className="flex items-center gap-1.5 truncate text-xs font-semibold"
          style={{ color: textColor }}
        >
          <Music className="h-3.5 w-3.5 shrink-0" style={{ color: safeAccent }} aria-hidden />
          <span className="truncate">{songName}</span>
        </p>
        <p className="text-[10px] opacity-75">
          {failed
            ? "Playback unavailable"
            : playing
              ? muted
                ? "Playing (muted)"
                : "Playing profile song"
              : "Tap Play to listen"}
        </p>
      </div>

      <button
        type="button"
        onClick={handleToggleMute}
        aria-label={muted ? "Unmute profile song" : "Mute profile song"}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white"
      >
        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </button>

      {/* Hidden player container mounted ONLY after user taps Play (never autoplays on load) */}
      {activated && (
        <div
          id={containerId}
          ref={mountNodeRef}
          className="pointer-events-none fixed -left-[9999px] h-1 w-1 opacity-0"
          aria-hidden="true"
        >
          <iframe
            title={songName}
            src={fallbackEmbedSrc}
            allow="autoplay; encrypted-media"
            className="h-1 w-1"
          />
        </div>
      )}
    </div>
  );
}
