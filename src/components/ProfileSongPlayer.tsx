import { useCallback, useEffect, useRef, useState } from "react";
import { Music, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { extractYouTubeId, youtubeWatchUrl } from "@/lib/youtube";
import { loadYouTubeIframeApi } from "@/lib/youtubeIframeLoader";
import {
  currentYouTubeVideoId,
  getYouTubeVolume,
  loadYouTubeAudio,
  pauseYouTubeAudio,
  playYouTubeAudio,
  setYouTubeAudioListeners,
  setYouTubeVolume,
  stopYouTubeAudio,
  type YouTubeAudioEvents,
} from "@/lib/youtubeAudio";
import { songPlayer } from "@/lib/songPlayer";
import { getContrastTextForAccent, normalizeHexColor } from "@/lib/profileCustomization";

const PROFILE_SONG_VOLUME = 90;

type ProfileSongPlayerProps = {
  songUrl: string;
  songName: string;
  accentColor?: string;
  textColor?: string;
  onPlayingChange?: (playing: boolean) => void;
};

/**
 * Compact MySpace-style profile music player.
 *
 * Rules:
 * - NEVER autoplays for visitors or profile owners.
 * - Sound stays OFF/muted by default until the user taps Play.
 * - Routes playback through `@/lib/youtubeAudio` (the app-wide visible 200x200
 *   `#coolerup-youtube-audio` player mounted on `<body>`) so iOS Safari, Android,
 *   and desktop browsers allow audible playback instead of silencing hidden 1x1 iframes.
 * - Only renders for valid YouTube / YouTube Music URLs (`extractYouTubeId`).
 */
export function ProfileSongPlayer({
  songUrl,
  songName,
  accentColor = "#fe2c55",
  textColor = "#ffffff",
  onPlayingChange,
}: ProfileSongPlayerProps) {
  const videoId = extractYouTubeId(songUrl);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [muted, setMuted] = useState(true);
  const [activated, setActivated] = useState(false);
  const [failed, setFailed] = useState(false);

  const startedRef = useRef(false);
  const prevListenersRef = useRef<YouTubeAudioEvents | null>(null);
  const prevVolumeRef = useRef<number | null>(null);

  const safeAccent = normalizeHexColor(accentColor, "#fe2c55");
  const buttonText = getContrastTextForAccent(safeAccent);

  // Preload YouTube IFrame API script (without creating or starting any player)
  // so tapping Play launches playback inside the user's tap gesture on mobile.
  useEffect(() => {
    if (!videoId) return;
    void loadYouTubeIframeApi().catch(() => {});
  }, [videoId]);

  const restoreAudioBackend = useCallback((expectedVideoId: string | null) => {
    if (!startedRef.current) return;
    startedRef.current = false;
    if (expectedVideoId && currentYouTubeVideoId() === expectedVideoId) {
      stopYouTubeAudio();
    }
    if (prevVolumeRef.current !== null) {
      setYouTubeVolume(prevVolumeRef.current);
      prevVolumeRef.current = null;
    }
    if (prevListenersRef.current) {
      setYouTubeAudioListeners(prevListenersRef.current);
      prevListenersRef.current = null;
    }
  }, []);

  // Reset player state when profile song changes or player unmounts
  useEffect(() => {
    setPlaying(false);
    setLoading(false);
    setMuted(true);
    setActivated(false);
    setFailed(false);

    return () => {
      onPlayingChange?.(false);
      restoreAudioBackend(videoId);
    };
  }, [videoId, restoreAudioBackend, onPlayingChange]);

  useEffect(() => {
    onPlayingChange?.(playing);
  }, [playing, onPlayingChange]);

  if (!videoId) return null;

  const attachListeners = () => {
    const previous = setYouTubeAudioListeners({
      onPlayingChange: (isPlaying) => {
        setPlaying(isPlaying);
        if (isPlaying) {
          setLoading(false);
          setFailed(false);
        }
      },
      onLoadingChange: (isLoading) => {
        setLoading(isLoading);
      },
      onEnded: () => {
        setPlaying(false);
        setLoading(false);
      },
      onError: () => {
        setPlaying(false);
        setLoading(false);
        setFailed(true);
      },
    });
    if (!prevListenersRef.current) {
      prevListenersRef.current = previous;
    }
    if (prevVolumeRef.current === null) {
      prevVolumeRef.current = getYouTubeVolume();
    }
  };

  const handleTogglePlay = () => {
    if (playing) {
      pauseYouTubeAudio();
      setPlaying(false);
      setLoading(false);
      return;
    }

    // Pause any active Music-tab track so profile audio never overlaps
    if (songPlayer.getState().playing) {
      songPlayer.toggle();
    }

    attachListeners();
    startedRef.current = true;
    setFailed(false);
    setLoading(true);
    setPlaying(true);

    // Tapping Play always turns sound on (never left silently muted)
    setMuted(false);

    if (!activated || currentYouTubeVideoId() !== videoId) {
      setActivated(true);
      void loadYouTubeAudio(videoId, true, { volume: PROFILE_SONG_VOLUME }).catch(() => {
        setFailed(true);
        setPlaying(false);
        setLoading(false);
      });
      return;
    }

    setYouTubeVolume(PROFILE_SONG_VOLUME);
    playYouTubeAudio();
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (activated && startedRef.current && currentYouTubeVideoId() === videoId) {
      setYouTubeVolume(nextMuted ? 0 : PROFILE_SONG_VOLUME);
    }
  };

  const statusText = failed
    ? "Playback unavailable"
    : playing
      ? muted
        ? "Playing (muted)"
        : loading
          ? "Loading song..."
          : "Playing profile song"
      : "Tap Play to listen";

  return (
    <div
      data-testid="profile-song-player"
      className="inline-flex max-w-full items-center gap-2 rounded-xl border border-white/25 bg-black/25 px-3 py-2 [text-shadow:0_1px_3px_rgba(0,0,0,0.85)]"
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
        <p data-testid="profile-song-status" className="text-[10px] opacity-75">
          {failed ? (
            <>
              {statusText} ·{" "}
              <a
                href={youtubeWatchUrl(videoId)}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
                style={{ color: safeAccent }}
              >
                Open on YouTube
              </a>
            </>
          ) : (
            statusText
          )}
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
    </div>
  );
}
