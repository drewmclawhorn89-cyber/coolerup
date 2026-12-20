/**
 * Borrowed YouTube sound playback for the feed
 * -------------------------------------------
 * A Short or photo post can carry a YouTube / YouTube Music song. The song is
 * never downloaded, so the only way to hear it is YouTube's own player.
 *
 * The old approach rendered a 1px `<iframe>` inside the card and fired
 * `postMessage({ event: "command", func: "playVideo" })` at it. That was silent
 * on a lot of devices:
 *
 * 1. **1x1 frame.** YouTube refuses to start playback in a player that is not
 *    really rendered. The Music tab hit exactly this and had to grow its host to
 *    200x200 (see the "make YouTube sound previews actually audible" fix). The
 *    feed card was still 1px wide and 0.01 opaque.
 * 2. **Commands fired before the frame existed.** The messages were sent on the
 *    render that mounted the iframe, so they arrived before YouTube's player was
 *    listening and were dropped. Nothing retried.
 * 3. **No feedback.** Nothing could tell whether the song actually started, so a
 *    browser autoplay block looked identical to a working player that was simply
 *    muted — the speaker icon said "unmuted" and there was silence.
 * 4. **Unmuting cross-origin on iOS.** Safari will not let a parent page unmute a
 *    cross-origin media element it never got a gesture inside. A hidden player
 *    therefore can never become audible on iOS, no matter what we postMessage.
 *
 * This module owns ONE hidden player for the whole app, driven through the
 * official IFrame API instead of raw postMessage:
 *
 * - it is 200x200 and off-screen (not `display:none`), so YouTube plays;
 * - requests that arrive while the player is booting are parked and applied in
 *   `onReady` instead of being lost;
 * - it reports a `status`, including `blocked`, so the card can show a real
 *   "tap to hear the sound" affordance;
 * - `setVisible(true)` grows the host into a small on-screen player, which puts
 *   YouTube's own controls under the viewer's finger. A tap inside the frame is
 *   a gesture YouTube owns, so playback with sound is allowed on every device,
 *   iOS included.
 */

import { useSyncExternalStore } from "react";
import {
  YT_BUFFERING,
  YT_ENDED,
  YT_PAUSED,
  YT_PLAYING,
  loadYouTubeIframeApi,
  type YTNamespace,
  type YTPlayer,
} from "@/lib/youtubeIframeLoader";

export type YouTubeSoundOverlayStatus =
  "idle" | "loading" | "playing" | "paused" | "blocked" | "error";

export type YouTubeSoundOverlaySnapshot = {
  status: YouTubeSoundOverlayStatus;
  /** The YouTube video id currently loaded in the overlay player. */
  videoId: string;
  /** Who asked for the current playback (a card instance). */
  owner: string;
  muted: boolean;
  /** True when the player is on screen so the viewer can tap YouTube's controls. */
  visible: boolean;
};

const IDLE: YouTubeSoundOverlaySnapshot = {
  status: "idle",
  videoId: "",
  owner: "",
  muted: true,
  visible: false,
};

let snapshot: YouTubeSoundOverlaySnapshot = IDLE;
const listeners = new Set<() => void>();

function emit(patch: Partial<YouTubeSoundOverlaySnapshot>) {
  const next = { ...snapshot, ...patch };
  if (
    next.status === snapshot.status &&
    next.videoId === snapshot.videoId &&
    next.owner === snapshot.owner &&
    next.muted === snapshot.muted &&
    next.visible === snapshot.visible
  ) {
    return;
  }
  snapshot = next;
  listeners.forEach((listener) => listener());
}

/** Current overlay state (for `useSyncExternalStore`). */
export function getYouTubeSoundOverlaySnapshot(): YouTubeSoundOverlaySnapshot {
  return snapshot;
}

export function subscribeYouTubeSoundOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** React binding for the overlay state. */
export function useYouTubeSoundOverlay(): YouTubeSoundOverlaySnapshot {
  return useSyncExternalStore(
    subscribeYouTubeSoundOverlay,
    getYouTubeSoundOverlaySnapshot,
    () => IDLE,
  );
}

/* ------------------------------------------------------------------ host -- */

let host: HTMLDivElement | null = null;

/**
 * The container the player renders into.
 *
 * Kept small, almost transparent and off the bottom edge instead of
 * `display:none` / `visibility:hidden`, because YouTube checks that its element
 * is actually rendered and refuses to play if it is not. 200x200 (not 1x1) is
 * what the Music tab needed for iOS to start playback at all.
 */
function ensureHost(): HTMLDivElement {
  if (host && host.isConnected) return host;
  const el = document.createElement("div");
  el.id = "coolerup-youtube-sound-overlay";
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = hiddenHostCss();
  document.body.appendChild(el);
  host = el;
  return el;
}

function hiddenHostCss() {
  return [
    "position:fixed",
    "left:0",
    "bottom:0",
    "width:200px",
    "height:200px",
    "opacity:0.01",
    "pointer-events:none",
    "overflow:hidden",
    "border-radius:12px",
    "z-index:-1",
  ].join(";");
}

function visibleHostCss() {
  return [
    "position:fixed",
    "left:12px",
    "bottom:calc(env(safe-area-inset-bottom) + 84px)",
    "width:260px",
    "height:146px",
    "opacity:1",
    "pointer-events:auto",
    "overflow:hidden",
    "border-radius:12px",
    "box-shadow:0 10px 30px rgba(0,0,0,0.55)",
    "background:#000",
    "z-index:130",
  ].join(";");
}

function applyHostStyle() {
  if (!host) return;
  host.style.cssText = snapshot.visible ? visibleHostCss() : hiddenHostCss();
  host.setAttribute("aria-hidden", snapshot.visible ? "false" : "true");
}

/**
 * A brand new mount node for one player instance.
 *
 * `new YT.Player(div)` replaces that div with an iframe, so a mount can never be
 * reused. Handing YouTube the leftover iframe gives a player that reports itself
 * ready but never loads a video.
 */
function freshMount(): HTMLDivElement {
  const el = ensureHost();
  const previous = el.querySelector("#coolerup-youtube-sound-overlay-inner");
  if (previous) previous.remove();
  const mount = document.createElement("div");
  mount.id = "coolerup-youtube-sound-overlay-inner";
  mount.style.cssText = "width:100%;height:100%";
  el.appendChild(mount);
  return mount;
}

/* ---------------------------------------------------------------- player -- */

let player: YTPlayer | null = null;
let ready = false;
/**
 * True between `new YT.Player(...)` and its `onReady`. Requests that arrive in
 * that window are parked in `pending` instead of tearing the half-built player
 * down (which used to brick the player for the rest of the session).
 */
let initializing = false;
let currentVideoId = "";
let wantPlaying = false;
let wantMuted = true;
let wantStart = 0;
let wantVolume = 100;
let watchdog = 0;

type OverlayRequest = {
  videoId: string;
  owner: string;
  start: number;
  muted: boolean;
  volume: number;
};

let pending: OverlayRequest | null = null;

function stopWatchdog() {
  if (!watchdog) return;
  window.clearInterval(watchdog);
  watchdog = 0;
}

function playerState(): number | null {
  try {
    const value = player?.getPlayerState?.();
    return typeof value === "number" ? value : null;
  } catch {
    return null;
  }
}

function playerMuted(): boolean | null {
  try {
    const value = player?.isMuted?.();
    return typeof value === "boolean" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Watch the player after asking it to play.
 *
 * A cross-origin player that is refused autoplay simply stays unstarted (or
 * muted), and the API reports success either way. Polling for a couple of
 * seconds is the only way to tell a real start from a silent block, which is
 * what lets the card offer a tap-to-play fallback instead of pretending the
 * sound is on.
 */
function startWatchdog() {
  stopWatchdog();
  const startedAt = Date.now();
  watchdog = window.setInterval(() => {
    if (!player || !ready) return;
    if (!wantPlaying) {
      stopWatchdog();
      return;
    }
    const state = playerState();
    const mutedNow = playerMuted();

    if (state === YT_PLAYING && wantMuted) {
      emit({ status: "playing" });
      stopWatchdog();
      return;
    }
    if (state === YT_PLAYING && mutedNow === false) {
      emit({ status: "playing" });
      stopWatchdog();
      return;
    }
    // Playing, but still muted while we asked for sound: the browser refused the
    // unmute (iOS / strict autoplay). Offer the visible player right away.
    if (state === YT_PLAYING && !wantMuted && mutedNow === true) {
      emit({ status: "blocked" });
      stopWatchdog();
      return;
    }
    if (Date.now() - startedAt > 3000) {
      emit({ status: "blocked" });
      stopWatchdog();
    }
  }, 400);
}

function applyMute() {
  if (!player || !ready) return;
  try {
    if (wantMuted) player.mute();
    else player.unMute();
    player.setVolume(wantVolume);
  } catch {
    /* player torn down between calls */
  }
}

function handleStateChange(state: number) {
  if (state === YT_PLAYING) {
    emit({ status: "playing" });
    // Playing but silent: the browser refused the unmute.
    if (!wantMuted && playerMuted() === true) emit({ status: "blocked" });
    return;
  }
  if (state === YT_BUFFERING) {
    emit({ status: "loading" });
    return;
  }
  if (state === YT_PAUSED) {
    emit({ status: wantPlaying ? "loading" : "paused" });
    return;
  }
  if (state === YT_ENDED) {
    // The card loops the sound under the video, like a borrowed audio track.
    if (!wantPlaying) {
      emit({ status: "paused" });
      return;
    }
    try {
      player?.seekTo(wantStart, true);
      player?.playVideo();
    } catch {
      /* ignore */
    }
  }
}

function createPlayer(YT: YTNamespace, request: OverlayRequest) {
  const mount = freshMount();
  initializing = true;
  ready = false;
  currentVideoId = request.videoId;
  player = new YT.Player(mount, {
    videoId: request.videoId,
    playerVars: {
      autoplay: 1,
      playsinline: 1,
      // Controls stay on so the revealed player is usable with a thumb; they are
      // invisible while the host is the off-screen 200x200 box.
      controls: 1,
      disablekb: 1,
      modestbranding: 1,
      rel: 0,
      iv_load_policy: 3,
      enablejsapi: 1,
      origin: window.location.origin,
    },
    events: {
      onReady: () => {
        ready = true;
        initializing = false;
        // A newer request may have arrived while we were booting; it wins.
        const next = pending;
        pending = null;
        if (next && next.videoId !== currentVideoId) {
          currentVideoId = next.videoId;
          wantPlaying = true;
          wantMuted = next.muted;
          wantStart = next.start;
          wantVolume = next.volume;
          try {
            player?.loadVideoById(next.videoId, next.start);
          } catch {
            /* ignore */
          }
        }
        applyMute();
        if (wantStart > 0) {
          try {
            player?.seekTo(wantStart, true);
          } catch {
            /* ignore */
          }
        }
        if (wantPlaying) {
          try {
            player?.playVideo();
          } catch {
            /* ignore */
          }
          emit({ status: "loading" });
          startWatchdog();
        }
      },
      onStateChange: (event) => handleStateChange(event.data),
      onError: () => {
        stopWatchdog();
        emit({ status: "error" });
      },
    },
  });
}

/**
 * Load a YouTube song into the overlay player and (optionally) start it.
 *
 * Safe to call on every render: the same video id is never reloaded, so mute
 * and play/pause changes do not restart the song.
 */
export async function playYouTubeSoundOverlay(request: {
  videoId: string;
  owner: string;
  start?: number;
  muted: boolean;
  volume?: number;
}): Promise<void> {
  const videoId = request.videoId?.trim();
  if (!videoId || typeof window === "undefined") return;

  wantPlaying = true;
  wantMuted = request.muted;
  wantVolume = typeof request.volume === "number" ? request.volume : wantVolume;
  wantStart = Math.max(0, Math.floor(request.start ?? 0));

  emit({ videoId, owner: request.owner, muted: request.muted });

  if (player && ready) {
    if (currentVideoId !== videoId) {
      currentVideoId = videoId;
      try {
        player.loadVideoById(videoId, wantStart);
      } catch {
        /* player mid-teardown */
      }
    }
    applyMute();
    try {
      player.playVideo();
    } catch {
      /* ignore */
    }
    emit({ status: "loading" });
    startWatchdog();
    return;
  }

  // Still booting: park the request and let `onReady` apply it.
  if (initializing) {
    pending = {
      videoId,
      owner: request.owner,
      start: wantStart,
      muted: request.muted,
      volume: wantVolume,
    };
    return;
  }

  initializing = true;
  currentVideoId = videoId;
  let YT: YTNamespace;
  try {
    YT = await loadYouTubeIframeApi();
  } catch {
    initializing = false;
    emit({ status: "error" });
    return;
  }

  try {
    createPlayer(YT, {
      videoId,
      owner: request.owner,
      start: wantStart,
      muted: request.muted,
      volume: wantVolume,
    });
  } catch {
    initializing = false;
    player = null;
    ready = false;
    emit({ status: "error" });
  }
}

/** Mute or unmute the overlay player. */
export function setYouTubeSoundOverlayMuted(muted: boolean, owner?: string) {
  if (owner && snapshot.owner && owner !== snapshot.owner) return;
  wantMuted = muted;
  emit({ muted });
  applyMute();
  if (!muted && wantPlaying && ready) {
    // A mute toggle is a real gesture in the parent page; ask again and re-check
    // whether the browser honoured it.
    try {
      player?.playVideo();
    } catch {
      /* ignore */
    }
    startWatchdog();
  }
}

/** Seek back to clip start and play without reloading the YouTube iframe. */
export function restartYouTubeSoundOverlay(owner?: string, start?: number) {
  if (owner && snapshot.owner && owner !== snapshot.owner) return;
  wantPlaying = true;
  if (typeof start === "number" && Number.isFinite(start)) {
    wantStart = Math.max(0, Math.floor(start));
  }
  applyMute();
  try {
    player?.seekTo(wantStart, true);
    player?.playVideo();
  } catch {
    /* ignore */
  }
  if (ready) {
    emit({ status: "loading" });
    startWatchdog();
  }
}

/** Pause the overlay (only the owner of the current sound may do this). */
export function pauseYouTubeSoundOverlay(owner?: string) {
  if (owner && snapshot.owner && owner !== snapshot.owner) return;
  wantPlaying = false;
  stopWatchdog();
  try {
    player?.pauseVideo();
  } catch {
    /* ignore */
  }
  if (snapshot.status !== "idle") emit({ status: "paused" });
}

/** Pause and forget the current sound (only its owner may do this). */
export function stopYouTubeSoundOverlay(owner?: string) {
  if (owner && snapshot.owner && owner !== snapshot.owner) return;
  wantPlaying = false;
  stopWatchdog();
  try {
    player?.pauseVideo();
  } catch {
    /* ignore */
  }
  currentVideoId = "";
  pending = null;
  emit({ status: "idle", videoId: "", owner: "", visible: false });
  applyHostStyle();
}

/**
 * Grow the off-screen player into a small on-screen one (or shrink it back).
 *
 * This is the iOS escape hatch: a tap that lands inside YouTube's own frame is a
 * gesture YouTube owns, so playback with sound is allowed even though the parent
 * page could never unmute it.
 */
export function setYouTubeSoundOverlayVisible(visible: boolean) {
  emit({ visible });
  applyHostStyle();
  if (visible && wantPlaying) {
    try {
      player?.playVideo();
    } catch {
      /* ignore */
    }
    startWatchdog();
  }
}

/** True once the hidden player is ready to accept commands. */
export function isYouTubeSoundOverlayReady() {
  return Boolean(player && ready);
}

/** The video currently loaded in the overlay player, if any. */
export function currentYouTubeSoundOverlayVideoId() {
  return currentVideoId;
}

/** Tear the player down entirely (tests / hot reload). */
export function destroyYouTubeSoundOverlay() {
  stopWatchdog();
  try {
    player?.destroy();
  } catch {
    /* ignore */
  }
  player = null;
  ready = false;
  initializing = false;
  currentVideoId = "";
  pending = null;
  wantPlaying = false;
  snapshot = IDLE;
  listeners.forEach((listener) => listener());
  host?.remove();
  host = null;
}
