/**
 * TikTok-style "record with a sound".
 *
 * The camera stream carries the microphone. A chosen sound is played through an
 * <audio> element, routed through the Web Audio API, and mixed with the mic into
 * a single audio track. That mixed track is what MediaRecorder writes to the
 * file, so the posted video already contains the song (no separate overlay
 * needed when the feed plays it back).
 */

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Whether this browser can mix a sound into the recording. */
export function canMixSound(): boolean {
  return !!getAudioContextCtor() && typeof MediaStream !== "undefined";
}

export type RecordingMix = {
  /** Camera video tracks + the mixed (mic + sound) audio track. */
  stream: MediaStream;
  /** Disconnect the mix once the recorder stops. */
  release: () => void;
};

const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

/**
 * Synchronously bless an `<audio>` element inside a click/tap handler so iOS
 * Safari keeps allowing unmuted `.play()` after async URL resolution.
 */
export function primeAudioElement(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  try {
    const el = new Audio();
    el.loop = true;
    el.preload = "auto";
    el.setAttribute("playsinline", "");
    el.volume = 1;
    el.src = SILENT_WAV_DATA_URI;
    void el.play().catch(() => {});
    return el;
  } catch {
    return null;
  }
}

export type SoundTrack = {
  /** True when the sound could not be loaded even with fallback playback. */
  readonly failed: boolean;
  /** True when Web Audio mixing into the recording stream is available. */
  readonly canMix: boolean;
  /** Start or resume playback (returns false if browser autoplay blocked it). */
  play: () => Promise<boolean>;
  pause: () => void;
  seekToStart: () => void;
  setMuted: (muted: boolean) => void;
  /** Build a stream that records the mic and the sound together. */
  createRecordingMix: (cameraStream: MediaStream) => RecordingMix;
  dispose: () => void;
};

/**
 * Create a looping, mixable sound track for `url`.
 *
 * Keeps the sound audible through the speakers while the camera preview and
 * recording are open (falling back to a plain `<audio>` monitor if CORS or Web
 * Audio mixing isn't available), and folds it into the recording when supported.
 */
export function createSoundTrack(
  url: string,
  options?: { element?: HTMLAudioElement | null | undefined },
): SoundTrack | null {
  if (!url || typeof Audio === "undefined") return null;

  const element = options?.element ?? new Audio();
  element.loop = true;
  element.preload = "auto";
  element.setAttribute("playsinline", "");
  element.volume = 1;

  const Ctor = getAudioContextCtor();
  let context: AudioContext | null = null;
  let source: MediaElementAudioSourceNode | null = null;
  let monitor: GainNode | null = null;
  let mixable = false;

  if (Ctor) {
    try {
      // Needed so Web Audio can read cross-origin audio bytes for mixing.
      element.crossOrigin = "anonymous";
      element.src = url;
      context = new Ctor();
      source = context.createMediaElementSource(element);
      // Monitoring path: user hears the sound; mic stays out to prevent feedback.
      monitor = context.createGain();
      monitor.gain.value = 1;
      source.connect(monitor);
      monitor.connect(context.destination);
      mixable = true;
    } catch {
      mixable = false;
      try {
        source?.disconnect();
        monitor?.disconnect();
      } catch {
        /* ignore */
      }
      if (context) void context.close().catch(() => {});
      context = null;
      source = null;
      monitor = null;
      try {
        element.removeAttribute("crossorigin");
      } catch {
        /* ignore */
      }
      element.src = url;
    }
  } else {
    element.src = url;
  }

  let fallbackElement: HTMLAudioElement | null = null;
  let failed = false;
  let disposed = false;
  let mutedState = false;
  let wantPlay = false;

  const activeAudio = () => fallbackElement ?? element;

  const switchToFallbackAudio = () => {
    if (disposed || fallbackElement) {
      failed = true;
      return;
    }
    mixable = false;
    try {
      element.pause();
    } catch {
      /* ignore */
    }
    const direct = new Audio();
    direct.loop = true;
    direct.preload = "auto";
    direct.setAttribute("playsinline", "");
    direct.muted = mutedState;
    direct.volume = 1;
    direct.addEventListener("error", () => {
      failed = true;
    });
    direct.src = url;
    fallbackElement = direct;
    if (wantPlay) {
      void direct.play().catch(() => {});
    }
  };

  element.addEventListener("error", () => {
    if (disposed || fallbackElement) return;
    if (mixable) {
      switchToFallbackAudio();
    } else {
      failed = true;
    }
  });

  const resume = async (): Promise<boolean> => {
    if (!context || fallbackElement) return true;
    if (context.state === "suspended") {
      try {
        await context.resume();
      } catch {
        return false;
      }
    }
    return context.state === "running";
  };

  const play = async (): Promise<boolean> => {
    if (disposed) return false;
    wantPlay = true;
    const contextRunning = await resume();
    const audio = activeAudio();
    audio.muted = mutedState;
    audio.volume = 1;
    try {
      await audio.play();
      return contextRunning;
    } catch {
      return false;
    }
  };

  const pause = () => {
    wantPlay = false;
    try {
      activeAudio().pause();
    } catch {
      /* element already torn down */
    }
  };

  const seekToStart = () => {
    try {
      activeAudio().currentTime = 0;
    } catch {
      /* metadata not loaded yet */
    }
  };

  const setMuted = (muted: boolean) => {
    mutedState = muted;
    if (monitor) monitor.gain.value = muted ? 0 : 1;
    element.muted = muted;
    if (fallbackElement) fallbackElement.muted = muted;
  };

  const createRecordingMix = (cameraStream: MediaStream): RecordingMix => {
    if (!mixable || !context || !source) {
      throw new Error("Audio mixing unavailable");
    }
    void resume();
    const destination = context.createMediaStreamDestination();

    const micTracks = cameraStream.getAudioTracks();
    let micSource: MediaStreamAudioSourceNode | null = null;
    let micGain: GainNode | null = null;
    if (micTracks.length > 0) {
      micSource = context.createMediaStreamSource(new MediaStream(micTracks));
      micGain = context.createGain();
      micGain.gain.value = 1;
      micSource.connect(micGain);
      micGain.connect(destination);
    }

    source.connect(destination);

    const stream = new MediaStream([
      ...cameraStream.getVideoTracks(),
      ...destination.stream.getAudioTracks(),
    ]);

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      try {
        source?.disconnect(destination);
      } catch {
        /* already disconnected */
      }
      try {
        micSource?.disconnect();
        micGain?.disconnect();
      } catch {
        /* already disconnected */
      }
      destination.stream.getTracks().forEach((track) => track.stop());
    };

    return { stream, release };
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    wantPlay = false;
    for (const audio of [element, fallbackElement]) {
      if (!audio) continue;
      try {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      } catch {
        /* ignore */
      }
    }
    try {
      source?.disconnect();
      monitor?.disconnect();
    } catch {
      /* ignore */
    }
    if (context) void context.close().catch(() => {});
  };

  return {
    get failed() {
      return failed;
    },
    get canMix() {
      return mixable && !failed;
    },
    play,
    pause,
    seekToStart,
    setMuted,
    createRecordingMix,
    dispose,
  };
}
