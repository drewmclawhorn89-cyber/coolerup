/**
 * Shared loader for YouTube's IFrame Player API.
 *
 * Two independent players need it — the Music tab's hidden player
 * (`@/lib/youtubeAudio`) and the feed's borrowed-sound overlay player
 * (`@/lib/youtubeSoundOverlay`). The API script is global and must only be
 * injected once, and `window.onYouTubeIframeAPIReady` is a single slot, so both
 * callers share this one promise. Injecting the script twice used to leave the
 * second caller waiting on a callback that had already fired.
 */

/** The bits of the IFrame Player API we actually use. */
export type YTPlayer = {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  setVolume: (volume: number) => void;
  getVolume?: () => number;
  mute: () => void;
  unMute: () => void;
  isMuted?: () => boolean;
  getPlayerState?: () => number;
  getCurrentTime: () => number;
  getDuration: () => number;
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  destroy: () => void;
};

export type YTPlayerOptions = {
  videoId?: string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
    onError?: (event?: { data?: number }) => void;
  };
};

export type YTNamespace = {
  Player: new (element: HTMLElement | string, options: YTPlayerOptions) => YTPlayer;
};

/** YouTube player state codes. */
export const YT_UNSTARTED = -1;
export const YT_ENDED = 0;
export const YT_PLAYING = 1;
export const YT_PAUSED = 2;
export const YT_BUFFERING = 3;
export const YT_CUED = 5;

let apiPromise: Promise<YTNamespace> | null = null;

/**
 * Resolve the IFrame API namespace, injecting the script on first use.
 *
 * Safe to call from anywhere (including tests, which can pre-seed
 * `window.YT`). The promise is cached for the lifetime of the page.
 */
export function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("No browser"));
  }
  const w = window as unknown as { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void };
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (apiPromise) return apiPromise;

  apiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const previous = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (w.YT) resolve(w.YT);
      else reject(new Error("YouTube player unavailable"));
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      // Let a later attempt retry instead of caching the failure forever.
      apiPromise = null;
      reject(new Error("Couldn't load the YouTube player."));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

/** Test/hot-reload helper: forget the cached promise. */
export function resetYouTubeIframeApi() {
  apiPromise = null;
}
