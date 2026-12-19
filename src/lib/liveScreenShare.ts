/**
 * Helpers for switching a live host's outgoing WebRTC video track between
 * their camera and a screen-share capture (native OS display capture on
 * supported devices, plus mobile-friendly media/recording cast, live drawing
 * board, and back-camera share on phones whose browser blocks getDisplayMedia)
 * without dropping viewers or mic audio.
 */

import {
  clampCaptureResolution,
  getResolutionPreset,
  getUserMediaWithFallback,
  readCaptureResolution,
  type MaxAllowedQuality,
} from "./videoQuality";

export type NativeScreenShareResult =
  | { status: "ok"; stream: MediaStream; track: MediaStreamTrack }
  | { status: "cancelled" }
  | { status: "unsupported" }
  | { status: "error"; message: string };

export type PhoneScreenShareMode = "native" | "media" | "board" | "rear-camera";

export type MediaScreenShareController = {
  stream: MediaStream;
  track: MediaStreamTrack;
  kind: "image" | "video";
  label: string;
  isPaused: () => boolean;
  togglePause: () => void;
  cleanup: () => void;
};

type LegacyDisplayMediaNavigator = Navigator & {
  getDisplayMedia?: (constraints?: DisplayMediaStreamOptions) => Promise<MediaStream>;
};

export function supportsScreenShare(): boolean {
  if (typeof navigator === "undefined") return false;
  if (typeof navigator.mediaDevices?.getDisplayMedia === "function") return true;
  return typeof (navigator as LegacyDisplayMediaNavigator).getDisplayMedia === "function";
}

export function supportsCanvasStreamCapture(): boolean {
  if (typeof document === "undefined") return false;
  const canvas = document.createElement("canvas");
  return (
    typeof (canvas as HTMLCanvasElement & { captureStream?: unknown }).captureStream === "function"
  );
}

function getErrorName(err: unknown): string {
  if (typeof DOMException !== "undefined" && err instanceof DOMException) return err.name;
  if (typeof err === "object" && err !== null && "name" in err) {
    const name = (err as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

/**
 * Requests OS-level screen sharing via `getDisplayMedia`, automatically
 * falling back to simpler constraints on mobile browsers that reject detailed
 * video constraint objects.
 */
export async function requestNativeScreenShare(
  options: { withAudio?: boolean } = {},
): Promise<NativeScreenShareResult> {
  if (!supportsScreenShare()) return { status: "unsupported" };

  const invoke = (constraints: DisplayMediaStreamOptions): Promise<MediaStream> => {
    if (typeof navigator.mediaDevices?.getDisplayMedia === "function") {
      return navigator.mediaDevices.getDisplayMedia(constraints);
    }
    return (navigator as LegacyDisplayMediaNavigator).getDisplayMedia!(constraints);
  };

  let stream: MediaStream;
  try {
    stream = await invoke({
      video: { frameRate: { ideal: options.withAudio ? 60 : 30 } },
      audio: options.withAudio === true,
    });
  } catch (err) {
    const name = getErrorName(err);
    if (name === "AbortError" || name === "NotAllowedError") {
      return { status: "cancelled" };
    }
    if (name === "NotSupportedError") {
      return { status: "unsupported" };
    }
    if (name === "OverconstrainedError" || name === "TypeError") {
      try {
        stream = await invoke({ video: true });
      } catch (retryErr) {
        const retryName = getErrorName(retryErr);
        if (retryName === "AbortError" || retryName === "NotAllowedError") {
          return { status: "cancelled" };
        }
        if (retryName === "NotSupportedError" || retryName === "TypeError") {
          return { status: "unsupported" };
        }
        return { status: "error", message: "Couldn't start screen sharing." };
      }
    } else {
      return { status: "error", message: "Couldn't start screen sharing." };
    }
  }

  const track = stream.getVideoTracks()[0];
  if (!track) {
    stopStreamTracks(stream);
    return { status: "error", message: "No screen video was selected." };
  }
  try {
    // Games are fast-moving, so favour smooth motion over sharp still text.
    track.contentHint = options.withAudio ? "motion" : "detail";
  } catch {
    // Not all browsers allow setting contentHint.
  }
  return { status: "ok", stream, track };
}

/**
 * Draws a source image or video centered inside a canvas while preserving its
 * aspect ratio (`object-contain`) on a pure black background.
 */
export function drawContainedFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  canvasWidth: number,
  canvasHeight: number,
): void {
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  if (sourceWidth <= 0 || sourceHeight <= 0) return;
  const scale = Math.min(canvasWidth / sourceWidth, canvasHeight / sourceHeight);
  const drawW = sourceWidth * scale;
  const drawH = sourceHeight * scale;
  const x = (canvasWidth - drawW) / 2;
  const y = (canvasHeight - drawH) / 2;
  ctx.drawImage(source, x, y, drawW, drawH);
}

/**
 * Turns a phone screenshot, photo, or screen recording file into a live
 * WebRTC-ready MediaStream via canvas capture so hosts on iPhone and Android
 * can stream their phone content live even when `getDisplayMedia` is blocked.
 */
export async function createMediaFileScreenShare(
  file: File,
  maxAllowed: MaxAllowedQuality = "8k",
): Promise<MediaScreenShareController> {
  if (typeof document === "undefined" || !supportsCanvasStreamCapture()) {
    throw new Error("Live media sharing isn't supported on this browser.");
  }

  const preset = getResolutionPreset(clampCaptureResolution(readCaptureResolution(), maxAllowed));
  // Live WebRTC canvas capture works best up to 4K portrait (2160x3840) to avoid browser encoder bottlenecks,
  // while still exceeding 1080p for crystal-clear screen & photo sharing.
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(2160, preset.portraitWidth);
  canvas.height = Math.min(3840, preset.portraitHeight);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't initialize screen canvas.");

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const objectUrl = URL.createObjectURL(file);
  const isVideo = file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v|3gp)$/i.test(file.name);

  let disposed = false;
  let rafId: number | null = null;
  let timerId: number | null = null;
  let videoEl: HTMLVideoElement | null = null;

  const cleanupMedia = () => {
    disposed = true;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    if (videoEl) {
      try {
        videoEl.pause();
        videoEl.removeAttribute("src");
        videoEl.load();
      } catch {
        // Ignore teardown errors.
      }
      videoEl = null;
    }
    URL.revokeObjectURL(objectUrl);
  };

  try {
    if (isVideo) {
      const video = document.createElement("video");
      video.src = objectUrl;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = "auto";
      videoEl = video;

      await new Promise<void>((resolve, reject) => {
        const onReady = () => {
          video.removeEventListener("loadeddata", onReady);
          video.removeEventListener("error", onErr);
          resolve();
        };
        const onErr = () => {
          video.removeEventListener("loadeddata", onReady);
          video.removeEventListener("error", onErr);
          reject(new Error("Couldn't load that video."));
        };
        video.addEventListener("loadeddata", onReady, { once: true });
        video.addEventListener("error", onErr, { once: true });
        video.load();
      });

      await video.play().catch(() => {});

      const paintVideo = () => {
        if (disposed || !videoEl) return;
        if (videoEl.readyState >= 2) {
          drawContainedFrame(
            ctx,
            videoEl,
            videoEl.videoWidth || canvas.width,
            videoEl.videoHeight || canvas.height,
            canvas.width,
            canvas.height,
          );
        }
        rafId = window.requestAnimationFrame(paintVideo);
      };
      paintVideo();
    } else {
      const img = new Image();
      img.decoding = "async";
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Couldn't load that image."));
        img.src = objectUrl;
      });
      const paintImage = () => {
        if (disposed) return;
        drawContainedFrame(
          ctx,
          img,
          img.naturalWidth || canvas.width,
          img.naturalHeight || canvas.height,
          canvas.width,
          canvas.height,
        );
      };
      paintImage();
      // Keep emitting frames so new viewers joining mid-share receive the image immediately.
      timerId = window.setInterval(paintImage, 250);
    }
  } catch (err) {
    cleanupMedia();
    throw err;
  }

  const stream = canvas.captureStream(isVideo ? 30 : 10);
  const track = stream.getVideoTracks()[0];
  if (!track) {
    cleanupMedia();
    stopStreamTracks(stream);
    throw new Error("Couldn't create live screen track.");
  }
  try {
    track.contentHint = isVideo ? "motion" : "detail";
  } catch {
    // Ignore unsupported contentHint.
  }

  return {
    stream,
    track,
    kind: isVideo ? "video" : "image",
    label: file.name || (isVideo ? "Screen recording" : "Screenshot"),
    isPaused: () => (videoEl ? videoEl.paused : false),
    togglePause: () => {
      if (!videoEl) return;
      if (videoEl.paused) void videoEl.play().catch(() => {});
      else videoEl.pause();
    },
    cleanup: () => {
      cleanupMedia();
      stopStreamTracks(stream);
    },
  };
}

/**
 * Opens the phone's rear camera so the host can point their phone at another
 * screen (TV, laptop, console, or another device) while keeping mic audio live.
 */
export async function requestRearCameraShare(
  maxAllowed: MaxAllowedQuality = "8k",
): Promise<MediaStream> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera access isn't available on this device.");
  }
  return getUserMediaWithFallback(
    clampCaptureResolution(readCaptureResolution(), maxAllowed),
    { ideal: "environment" },
    false,
  );
}

/**
 * Combines a replacement video track (e.g. from getDisplayMedia or canvas
 * capture) with the live audio tracks from an existing camera/mic stream.
 */
export function buildBroadcastStream(
  videoTrack: MediaStreamTrack,
  audioSource: MediaStream | null,
): MediaStream {
  const tracks: MediaStreamTrack[] = [videoTrack];
  if (audioSource) {
    for (const audioTrack of audioSource.getAudioTracks()) {
      if (audioTrack.readyState !== "ended") tracks.push(audioTrack);
    }
  }
  return new MediaStream(tracks);
}

/**
 * Swaps the outgoing video track on every connected WebRTC peer connection.
 * Individual peer failures are caught so one disconnected viewer cannot block
 * screen sharing for everyone else.
 */
export async function replaceVideoTrackOnPeers(
  peers: Iterable<RTCPeerConnection>,
  nextTrack: MediaStreamTrack,
  stream?: MediaStream,
): Promise<number> {
  let updated = 0;
  for (const peer of peers) {
    if (peer.connectionState === "closed") continue;
    try {
      const senders = peer.getSenders();
      let videoSender = senders.find((sender) => sender.track?.kind === "video");
      if (!videoSender && typeof peer.getTransceivers === "function") {
        const videoTransceiver = peer
          .getTransceivers()
          .find((t) => t.receiver?.track?.kind === "video");
        if (videoTransceiver) videoSender = videoTransceiver.sender;
      }
      if (videoSender) {
        await videoSender.replaceTrack(nextTrack);
        updated += 1;
      } else if (stream) {
        peer.addTrack(nextTrack, stream);
        updated += 1;
      }
    } catch {
      // Best effort: ignore peers that disconnected mid-switch.
    }
  }
  return updated;
}

/** Safely stops every track on a MediaStream. */
export function stopStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped tracks.
    }
  }
}

export type GameAudioMix = { track: MediaStreamTrack; cleanup: () => void };

type AudioContextCtor = new () => AudioContext;

/**
 * Blends the game's own sound (captured with the screen) with the host's mic
 * into one outgoing audio track, so viewers hear the game and the streamer.
 * Returns null when the capture has no sound or the browser can't mix audio.
 */
export function mixGameAudio(
  micSource: MediaStream | null,
  gameSource: MediaStream,
): GameAudioMix | null {
  const gameTracks = gameSource.getAudioTracks().filter((t) => t.readyState !== "ended");
  if (gameTracks.length === 0 || typeof window === "undefined") return null;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    const ctx = new Ctor();
    const destination = ctx.createMediaStreamDestination();
    ctx.createMediaStreamSource(new MediaStream(gameTracks)).connect(destination);
    const micTracks = (micSource?.getAudioTracks() ?? []).filter((t) => t.readyState !== "ended");
    if (micTracks.length > 0) {
      ctx.createMediaStreamSource(new MediaStream(micTracks)).connect(destination);
    }
    void ctx.resume().catch(() => {});
    const track = destination.stream.getAudioTracks()[0];
    if (!track) {
      void ctx.close().catch(() => {});
      return null;
    }
    return {
      track,
      cleanup: () => {
        try {
          track.stop();
        } catch {
          // Already stopped.
        }
        void ctx.close().catch(() => {});
      },
    };
  } catch {
    return null;
  }
}

/** Swaps the outgoing audio track on every connected viewer; best effort per viewer. */
export async function replaceAudioTrackOnPeers(
  peers: Iterable<RTCPeerConnection>,
  nextTrack: MediaStreamTrack,
  stream?: MediaStream,
): Promise<number> {
  let updated = 0;
  for (const peer of peers) {
    if (peer.connectionState === "closed") continue;
    try {
      const sender = peer.getSenders().find((s) => s.track?.kind === "audio");
      if (sender) {
        await sender.replaceTrack(nextTrack);
        updated += 1;
      } else if (stream) {
        peer.addTrack(nextTrack, stream);
        updated += 1;
      }
    } catch {
      // Ignore viewers that disconnected mid-switch.
    }
  }
  return updated;
}
