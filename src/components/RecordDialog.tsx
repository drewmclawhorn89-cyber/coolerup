import { Suspense, lazy, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Camera,
  Check,
  Columns2,
  FileText,
  Gauge,
  Grid2x2,
  ImagePlus,
  Loader2,
  Minimize2,
  Music,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Timer,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZapOff,
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { describeUploadError, withUploadRetry } from "@/lib/uploadErrors";
import { uploadRecording, uploadVideo } from "@/lib/loop";
import { FilterBar } from "@/components/FilterBar";
import { AnimalOverlay } from "@/components/AnimalOverlay";
import { ChristmasOverlay } from "@/components/ChristmasOverlay";
import { TikTokVideoEditorModal } from "@/components/TikTokVideoEditor";
import { KidsVideoFields } from "@/components/KidsVideoFields";
import { TikTokPostFields } from "@/components/TikTokPostFields";
import { isKidsTextSafe, type VideoKidAgeGroup } from "@/lib/kidsMode";
import {
  publishVideoToTikTok,
  useTikTokAccount,
  type LinkedTikTok,
  type TikTokPrivacy,
} from "@/lib/tiktokLink";
import { useAuth } from "@/hooks/useAuth";
import { getAnimal, drawAnimal, mirrorFace } from "@/lib/animals";
import { useFaceTracker } from "@/lib/face";
import { canBakeFilters, filterById } from "@/lib/filters";
import {
  CHRISTMAS_EFFECTS,
  drawChristmasEffect,
  getChristmasEffect,
  needsFace,
} from "@/lib/christmas-effects";
import { useChristmasMode } from "@/lib/christmas";
import { SoundPickerDialog } from "@/components/SoundPickerDialog";
import {
  canMixSound,
  createSoundTrack,
  primeAudioContext,
  primeAudioElement,
  type SoundTrack,
} from "@/lib/sound-mixer";
import { isYouTubeSound, soundAudioUrl, type Sound } from "@/lib/sounds";
import { YOUTUBE_CLIP_SECONDS, youtubeClipStart, youtubeSongId } from "@/lib/youtubeSongs";
import {
  pauseYouTubeSoundOverlay,
  playYouTubeSoundOverlay,
  restartYouTubeSoundOverlay,
  setYouTubeSoundOverlayMuted,
  setYouTubeSoundOverlayVisible,
  stopYouTubeSoundOverlay,
  useYouTubeSoundOverlay,
} from "@/lib/youtubeSoundOverlay";
import {
  clampCaptureResolution,
  createMediaRecorderWithQuality,
  getResolutionPreset,
  getUserMediaWithFallback,
  nextCaptureResolution,
  useCaptureResolution,
} from "@/lib/videoQuality";
import { planById, useQualityEntitlement, type Plan } from "@/lib/subscriptions";
import {
  DEFAULT_RECORD_SECONDS,
  MAX_RECORD_SECONDS,
  MIN_RECORD_SECONDS,
  RECORD_DURATION_PRESETS,
  clampRecordDuration,
  formatRecordClock,
  formatRecordPresetLabel,
  isRecordDurationPreset,
} from "@/lib/recordDuration";

const PaymentSheet = lazy(() =>
  import("./PaymentSheet").then((m) => ({ default: m.PaymentSheet })),
);

const TikTokTemplateStudio = lazy(() =>
  import("./TikTokTemplateStudio").then((m) => ({ default: m.TikTokTemplateStudio })),
);

const MIME_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
];

type CameraState = "loading" | "ready" | "denied" | "unsupported" | "error";
type FacingMode = "user" | "environment";
type CaptureMode = "video" | "photo" | "text";
type CapturedKind = "video" | "photo";
type LayoutMode = "single" | "split" | "grid";
type CountdownChoice = 0 | 3 | 10;
type CaptureSpeed = 0.5 | 1 | 1.5 | 2 | 3;
type ActiveToolPanel = "none" | "timer" | "layout" | "more" | "effects";
type TextBackdrop = {
  id: string;
  label: string;
  from: string;
  via?: string;
  to: string;
  css: string;
};

const TEXT_BACKDROPS: TextBackdrop[] = [
  {
    id: "sunset",
    label: "Sunset",
    from: "#fe2c55",
    via: "#ff6b4a",
    to: "#f59e0b",
    css: "linear-gradient(155deg, #fe2c55 0%, #ff6b4a 52%, #f59e0b 100%)",
  },
  {
    id: "midnight",
    label: "Midnight",
    from: "#312e81",
    via: "#6d28d9",
    to: "#db2777",
    css: "linear-gradient(155deg, #312e81 0%, #6d28d9 52%, #db2777 100%)",
  },
  {
    id: "ocean",
    label: "Ocean",
    from: "#0f766e",
    via: "#0284c7",
    to: "#25f4ee",
    css: "linear-gradient(155deg, #0f766e 0%, #0284c7 58%, #25f4ee 100%)",
  },
  {
    id: "forest",
    label: "Forest",
    from: "#064e3b",
    via: "#059669",
    to: "#22c55e",
    css: "linear-gradient(155deg, #064e3b 0%, #059669 55%, #22c55e 100%)",
  },
  {
    id: "ink",
    label: "Classic",
    from: "#09090b",
    via: "#18181b",
    to: "#27272a",
    css: "linear-gradient(155deg, #09090b 0%, #18181b 55%, #27272a 100%)",
  },
];

const CAPTURE_SPEEDS: CaptureSpeed[] = [0.5, 1, 1.5, 2, 3];

// Ordered to mirror TikTok's bottom duration & mode strip: 10m 5m 3m 60s 30s Custom PHOTO TEXT
const DISPLAY_DURATION_ORDER = [...RECORD_DURATION_PRESETS].sort((a, b) => b - a);

function durationStripDisplay(seconds: number): string {
  if (seconds === 60) return "60s";
  return formatRecordPresetLabel(seconds);
}

function durationAriaLabel(seconds: number): string {
  return `Record up to ${formatRecordPresetLabel(seconds)}`;
}

function pickMimeType() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return undefined;
  return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
}

function renderTextPostBlob(text: string, backdrop: TextBackdrop): Promise<Blob | null> {
  return new Promise((resolve) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      resolve(null);
      return;
    }

    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, backdrop.from);
    if (backdrop.via) grad.addColorStop(0.55, backdrop.via);
    grad.addColorStop(1, backdrop.to);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 64px system-ui, -apple-system, sans-serif";
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 18;

    const maxWidth = canvas.width - 140;
    const paragraphs = text.split(/\r?\n/);
    const lines: string[] = [];
    for (const para of paragraphs) {
      const words = para.split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        lines.push("");
        continue;
      }
      let current = "";
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width > maxWidth && current) {
          lines.push(current);
          current = word;
        } else {
          current = candidate;
        }
      }
      if (current) lines.push(current);
    }

    const lineHeight = 82;
    const totalHeight = lines.length * lineHeight;
    let y = canvas.height / 2 - totalHeight / 2 + lineHeight / 2;
    for (const line of lines) {
      ctx.fillText(line, canvas.width / 2, y);
      y += lineHeight;
    }

    canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.94);
  });
}

export function RecordDialog({
  open,
  onOpenChange,
  username,
  onPosted,
  onUploadInstead,
  sound,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  username?: string | null;
  onPosted?: () => void;
  onUploadInstead?: () => void;
  /** Pre-selected sound ("Use this sound" from a sound page). */
  sound?: Sound | null;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const stoppingRef = useRef(false);
  const discardRef = useRef(false);
  const startedAtRef = useRef(0);
  const drawRef = useRef(0);
  const countdownTimerRef = useRef<number | null>(null);

  const [filterId, setFilterId] = useState("none");
  const [animalId, setAnimalId] = useState("");
  const animal = getAnimal(animalId);
  // Christmas camera filters (Santa hat / reindeer nose / snow) are only offered
  // while the Christmas update is live.
  const christmas = useChristmasMode();
  const [christmasEffectId, setChristmasEffectId] = useState("");
  const christmasEffect = getChristmasEffect(christmasEffectId);
  const filter = filterById(filterId);

  const auth = useAuth();
  const qualityEntitlement = useQualityEntitlement(username ?? auth.handle);
  const [upgradeQualityPlan, setUpgradeQualityPlan] = useState<Plan | null>(null);
  const [facingMode, setFacingMode] = useState<FacingMode>("user");
  const { resolution: rawCaptureRes, setResolution: setCaptureRes } = useCaptureResolution();
  const captureRes = clampCaptureResolution(rawCaptureRes, qualityEntitlement.maxQuality);
  const capturePreset = getResolutionPreset(captureRes);
  const [cameraState, setCameraState] = useState<CameraState>("loading");
  const [cameraAttempt, setCameraAttempt] = useState(0);

  // TikTok mode, right-rail tools & duration state
  const [captureMode, setCaptureMode] = useState<CaptureMode>("video");
  const [capturedKind, setCapturedKind] = useState<CapturedKind>("video");
  const [flashOn, setFlashOn] = useState(false);
  const [screenFlashBurst, setScreenFlashBurst] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState<CountdownChoice>(0);
  const [countdownLeft, setCountdownLeft] = useState<number | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("single");
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [teleprompterText, setTeleprompterText] = useState("");
  const [captureSpeed, setCaptureSpeed] = useState<CaptureSpeed>(1);
  const [activeTool, setActiveTool] = useState<ActiveToolPanel>("none");
  const [textBody, setTextBody] = useState("");
  const [textBackdropId, setTextBackdropId] = useState<string>(TEXT_BACKDROPS[0]!.id);
  const [createStudioOpen, setCreateStudioOpen] = useState(false);

  const [recording, setRecording] = useState(false);
  const [maxSeconds, setMaxSeconds] = useState<number>(DEFAULT_RECORD_SECONDS);
  const [customDurationOpen, setCustomDurationOpen] = useState(false);
  const maxSecondsRef = useRef(maxSeconds);
  maxSecondsRef.current = maxSeconds;
  const [elapsed, setElapsed] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [studioFile, setStudioFile] = useState<File | null>(null);
  const faceRef = useFaceTracker(
    videoRef,
    (!!animal || (!!christmasEffect && needsFace(christmasEffect.id))) &&
      open &&
      !recordedBlob &&
      captureMode !== "text",
  );
  const [previewUrl, setPreviewUrl] = useState("");
  const [caption, setCaption] = useState("");
  const [kidSafe, setKidSafe] = useState(false);
  const [kidAgeGroup, setKidAgeGroup] = useState<VideoKidAgeGroup>("all");
  const [alsoPostToTikTok, setAlsoPostToTikTok] = useState(false);
  const [tiktokPrivacy, setTiktokPrivacy] = useState<TikTokPrivacy>("PUBLIC_TO_EVERYONE");
  const [linkedOverride, setLinkedOverride] = useState<LinkedTikTok | null>(null);
  const tiktok = useTikTokAccount(open && !!auth.user);
  const activeTikTok = linkedOverride ?? tiktok.account;
  const [posting, setPosting] = useState(false);
  const [chosenSound, setChosenSound] = useState<Sound | null>(sound ?? null);
  const [soundPickerOpen, setSoundPickerOpen] = useState(false);
  const autoOpenedSound = useRef(false);
  const soundTrackRef = useRef<SoundTrack | null>(null);
  const soundLoadingPromiseRef = useRef<Promise<void> | null>(null);
  const primedAudioRef = useRef<HTMLAudioElement | null>(null);
  const primedContextRef = useRef<AudioContext | null>(null);
  const releaseMixRef = useRef<(() => void) | null>(null);
  const bakedRef = useRef(false);
  const recordedBlobRef = useRef<Blob | null>(null);
  recordedBlobRef.current = recordedBlob;
  const capturedKindRef = useRef<CapturedKind>(capturedKind);
  capturedKindRef.current = capturedKind;
  const recordingRef = useRef(recording);
  recordingRef.current = recording;
  const soundPickerOpenRef = useRef(soundPickerOpen);
  soundPickerOpenRef.current = soundPickerOpen;
  const [soundMuted, setSoundMuted] = useState(false);
  const soundMutedRef = useRef(soundMuted);
  soundMutedRef.current = soundMuted;
  const [soundPlayBlocked, setSoundPlayBlocked] = useState(false);

  const RECORD_YOUTUBE_OWNER = "record-dialog";
  const showCamera = !recordedBlob;
  const youTubeId = isYouTubeSound(chosenSound) ? youtubeSongId(chosenSound) : null;
  const youTubeIdRef = useRef<string | null>(youTubeId);
  youTubeIdRef.current = youTubeId;
  const chosenSoundIdRef = useRef<string | null>(chosenSound?.id ?? null);
  chosenSoundIdRef.current = chosenSound?.id ?? null;
  const ytOverlay = useYouTubeSoundOverlay();
  const isYtMine =
    Boolean(youTubeId) &&
    ytOverlay.videoId === youTubeId &&
    ytOverlay.owner === RECORD_YOUTUBE_OWNER;
  const ytSoundBlocked = isYtMine && ytOverlay.status === "blocked";
  const activeTextBackdrop =
    TEXT_BACKDROPS.find((b) => b.id === textBackdropId) ?? TEXT_BACKDROPS[0]!;

  function clearCountdown() {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdownLeft(null);
  }

  // Apply hardware torch on rear camera whenever flashOn or camera stream changes.
  async function syncTorch(enabled: boolean) {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || typeof track.applyConstraints !== "function") return;
    try {
      const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
      if (caps.torch) {
        await track.applyConstraints({
          advanced: [{ torch: enabled } as MediaTrackConstraintSet],
        });
      }
    } catch {
      /* front cameras / desktop webcams without hardware torch use screen-flash fallback */
    }
  }

  useEffect(() => {
    if (cameraState === "ready" && showCamera) {
      void syncTorch(flashOn);
    }
  }, [flashOn, cameraState, showCamera]);

  // A sound page can open the recorder with a sound already selected.
  useEffect(() => {
    if (open) {
      setSoundMuted(false);
      setSoundPlayBlocked(false);
      setChosenSound(sound ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sound?.id]);

  // Load the chosen Coolerup sound into a mixable, looping audio track. It plays
  // through the speakers while previewing/recording (like TikTok), and is baked
  // into the recorded file whenever Web Audio mixing is supported.
  useEffect(() => {
    if (!open || !chosenSound) return;
    if (isYouTubeSound(chosenSound)) return;
    let disposed = false;
    let track: SoundTrack | null = null;
    const primedElement = primedAudioRef.current;
    primedAudioRef.current = null;
    const primedContext = primedContextRef.current;
    primedContextRef.current = null;

    const loadPromise = soundAudioUrl(chosenSound)
      .then((url) => {
        if (disposed || !url) {
          if (primedContext && primedContext.state !== "closed") {
            void primedContext.close().catch(() => {});
          }
          return;
        }
        track = createSoundTrack(url, {
          element: primedElement,
          context: primedContext,
          onFallback: () => {
            if (!disposed) bakedRef.current = false;
          },
          onError: () => {
            if (disposed) return;
            bakedRef.current = false;
            setSoundPlayBlocked(false);
            toast.error("Couldn't load this sound — try another one.");
          },
          onPlayBlocked: (blocked) => {
            if (!disposed) setSoundPlayBlocked(blocked);
          },
        });
        if (!track) {
          if (primedContext && primedContext.state !== "closed") {
            void primedContext.close().catch(() => {});
          }
          return;
        }
        soundTrackRef.current = track;
        track.setMuted(soundMutedRef.current);
        const pauseForBakedVideo = Boolean(
          recordedBlobRef.current && bakedRef.current && capturedKindRef.current === "video",
        );
        if (pauseForBakedVideo || soundPickerOpenRef.current) {
          track.pause();
          setSoundPlayBlocked(false);
        } else {
          void track.play().then((ok) => {
            if (!disposed) setSoundPlayBlocked(!ok);
          });
        }
      })
      .catch(() => {
        if (!disposed) toast.error("Couldn't load this sound — try another one.");
      })
      .finally(() => {
        if (soundLoadingPromiseRef.current === loadPromise) {
          soundLoadingPromiseRef.current = null;
        }
      });

    soundLoadingPromiseRef.current = loadPromise;

    return () => {
      disposed = true;
      if (soundLoadingPromiseRef.current === loadPromise) {
        soundLoadingPromiseRef.current = null;
      }
      track?.dispose();
      if (soundTrackRef.current === track) soundTrackRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, chosenSound?.id]);

  // Drive YouTube Music sounds through the shared 200x200 YT.Player overlay so
  // speakers play audibly during preview, recording, and unbaked post-capture review.
  const shouldPlayReviewSound = Boolean(
    recordedBlob && chosenSound && (!bakedRef.current || capturedKind === "photo"),
  );
  const shouldPlayYouTube = Boolean(open && youTubeId && (showCamera || shouldPlayReviewSound));

  useEffect(() => {
    if (!shouldPlayYouTube || !youTubeId) {
      stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
      return;
    }
    if (soundPickerOpenRef.current) return;
    void playYouTubeSoundOverlay({
      videoId: youTubeId,
      owner: RECORD_YOUTUBE_OWNER,
      start: youtubeClipStart(chosenSound?.id ?? ""),
      muted: soundMuted,
      volume: 100,
    });
    return () => {
      stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldPlayYouTube, youTubeId, chosenSound?.id]);

  // Once the user taps inside the temporary YouTube escape-hatch player to unmute
  // on iOS, tuck it back off-screen so the full-screen camera stays clean.
  useEffect(() => {
    if (isYtMine && ytOverlay.visible && ytOverlay.status === "playing") {
      setYouTubeSoundOverlayVisible(false);
    }
  }, [isYtMine, ytOverlay.visible, ytOverlay.status]);

  // Pause active RecordDialog sound while SoundPickerDialog is open so picker
  // previews don't play over the currently chosen sound, then resume on close.
  useEffect(() => {
    if (!open || !chosenSound) return;
    const track = soundTrackRef.current;
    if (soundPickerOpen) {
      track?.pause();
      if (youTubeId) pauseYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
      return;
    }
    const pauseForBakedVideo = Boolean(
      recordedBlob && bakedRef.current && capturedKind === "video",
    );
    if (pauseForBakedVideo) return;
    if (youTubeId && shouldPlayYouTube) {
      void playYouTubeSoundOverlay({
        videoId: youTubeId,
        owner: RECORD_YOUTUBE_OWNER,
        start: youtubeClipStart(chosenSound.id),
        muted: soundMutedRef.current,
        volume: 100,
      });
    } else if (track && !soundMutedRef.current) {
      void track.play().then((ok) => setSoundPlayBlocked(!ok));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soundPickerOpen]);

  // Pause Coolerup sound during baked video review, keep playing on unbaked/photo
  // preview, and restart cleanly on retake (including restarting YouTube clip sync).
  useEffect(() => {
    const track = soundTrackRef.current;
    if (track) {
      if (recordedBlob) {
        if (bakedRef.current && capturedKind === "video") {
          track.pause();
          setSoundPlayBlocked(false);
        } else if (!soundMutedRef.current && !soundPickerOpenRef.current) {
          track.seekToStart();
          void track.play().then((ok) => setSoundPlayBlocked(!ok));
        }
      } else if (!soundPickerOpenRef.current) {
        track.seekToStart();
        if (!soundMutedRef.current) {
          void track.play().then((ok) => setSoundPlayBlocked(!ok));
        }
      }
    } else if (youTubeId && chosenSound && !soundPickerOpenRef.current) {
      if (recordedBlob && shouldPlayReviewSound) {
        restartYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER, youtubeClipStart(chosenSound.id));
      } else if (!recordedBlob && showCamera) {
        restartYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER, youtubeClipStart(chosenSound.id));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordedBlob, capturedKind]);

  // After recording a video, ask "Add sound?" once (TikTok's post-record step) — but
  // skip it when the video was already recorded with a sound or for photo/text mode.
  useEffect(() => {
    if (
      !open ||
      !recordedBlob ||
      capturedKind !== "video" ||
      autoOpenedSound.current ||
      chosenSound
    )
      return;
    autoOpenedSound.current = true;
    setSoundPickerOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recordedBlob, capturedKind]);

  useEffect(() => {
    if (!open || recordedBlob) return;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setCameraState("unsupported");
      return;
    }

    let cancelled = false;
    setCameraState("loading");

    const openStream = async () => {
      try {
        return await getUserMediaWithFallback(captureRes, facingMode, true);
      } catch (err: unknown) {
        const name = err instanceof DOMException ? err.name : "";
        if (
          name === "NotFoundError" ||
          name === "DevicesNotFoundError" ||
          name === "OverconstrainedError"
        ) {
          return await getUserMediaWithFallback(captureRes, facingMode, false);
        }
        throw err;
      }
    };

    openStream()
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        setCameraState("ready");
        // iOS Safari can suspend audio output while opening/switching the camera/mic session;
        // resume the chosen track as soon as the stream is ready.
        if (soundTrackRef.current && !soundMutedRef.current && !soundPickerOpenRef.current) {
          void soundTrackRef.current.play().then((ok) => {
            if (!cancelled) setSoundPlayBlocked(!ok);
          });
        } else if (
          youTubeIdRef.current &&
          chosenSoundIdRef.current &&
          !soundMutedRef.current &&
          !soundPickerOpenRef.current
        ) {
          void playYouTubeSoundOverlay({
            videoId: youTubeIdRef.current,
            owner: RECORD_YOUTUBE_OWNER,
            start: youtubeClipStart(chosenSoundIdRef.current),
            muted: false,
            volume: 100,
          });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : "";
        setCameraState(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "error");
      });

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [open, facingMode, captureRes, recordedBlob, cameraAttempt]);

  // Re-attach the active camera stream whenever switching back from TEXT mode or review.
  useEffect(() => {
    if (!open || !showCamera || captureMode === "text") return;
    const videoEl = videoRef.current;
    const stream = streamRef.current;
    if (videoEl && stream) {
      if (videoEl.srcObject !== stream) videoEl.srcObject = stream;
      videoEl.play().catch(() => {});
    }
  }, [open, showCamera, captureMode]);

  useEffect(() => {
    if (!recordedBlob) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(recordedBlob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [recordedBlob]);

  useEffect(() => {
    const el = previewVideoRef.current;
    if (!el || capturedKind !== "video") return;
    el.playbackRate = captureSpeed;
    // Mute the raw recorded video whenever a separate review sound overlay is playing
    // (YouTube Music, unmixed fallback, or a sound chosen/changed after recording).
    el.muted = shouldPlayReviewSound;
  }, [previewUrl, captureSpeed, capturedKind, shouldPlayReviewSound]);

  useEffect(() => {
    if (!recording) return;
    const limit = maxSecondsRef.current;
    const id = window.setInterval(() => {
      const seconds = Math.min(limit, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setElapsed(seconds);
      if (seconds >= limit) stopRecording();
    }, 200);
    return () => window.clearInterval(id);
  }, [recording]);

  useEffect(() => {
    return () => clearCountdown();
  }, []);

  async function startRecording() {
    const stream = streamRef.current;
    if (!stream || cameraState !== "ready") return;
    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length > 0 && videoTracks.every((t) => t.readyState === "ended")) {
      toast.error("Camera disconnected — reconnecting…");
      setCameraAttempt((n) => n + 1);
      return;
    }

    stoppingRef.current = false;
    setActiveTool("none");
    setCustomDurationOpen(false);
    setCapturedKind("video");

    if (flashOn && facingMode === "user") {
      setScreenFlashBurst(true);
      window.setTimeout(() => setScreenFlashBurst(false), 300);
    }

    const mimeType = pickMimeType();
    let recordStream: MediaStream = stream;
    bakedRef.current = false;

    const youTubeSound = isYouTubeSound(chosenSound);
    if (!youTubeSound && chosenSound && !soundTrackRef.current && soundLoadingPromiseRef.current) {
      await soundLoadingPromiseRef.current;
      if (streamRef.current !== stream) return;
    }

    const soundTrack = soundTrackRef.current;

    if (youTubeSound && chosenSound) {
      restartYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER, youtubeClipStart(chosenSound.id));
    } else if (!youTubeSound && chosenSound && soundTrack && !soundTrack.failed) {
      soundTrack.resumeSync?.();
      soundTrack.seekToStart();
      if (soundTrack.canMix && canMixSound()) {
        try {
          const mix = soundTrack.createRecordingMix(stream);
          recordStream = mix.stream;
          releaseMixRef.current = mix.release;
          bakedRef.current = true;
        } catch {
          releaseMixRef.current = null;
          recordStream = stream;
          bakedRef.current = false;
        }
      }
      // Always start/resume audible speaker playback synchronously inside the tap,
      // even when Web Audio mixing falls back to attaching sound metadata.
      void soundTrack.play().then((ok) => setSoundPlayBlocked(!ok));
    }

    const videoEl = videoRef.current;
    const canvas = document.createElement("canvas");
    if (
      (filterId !== "none" || animal || christmasEffect) &&
      videoEl &&
      videoEl.videoWidth &&
      canBakeFilters() &&
      typeof canvas.captureStream === "function"
    ) {
      canvas.width = videoEl.videoWidth;
      canvas.height = videoEl.videoHeight;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const draw = () => {
          ctx.save();
          if ("filter" in ctx) ctx.filter = filterId !== "none" ? filter.css : "none";
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          ctx.restore();
          drawAnimal(ctx, animal, faceRef.current);
          drawChristmasEffect(ctx, christmasEffect, faceRef.current, {
            width: canvas.width,
            height: canvas.height,
          });
          drawRef.current = requestAnimationFrame(draw);
        };
        draw();
        recordStream = new MediaStream([
          ...canvas.captureStream(30).getVideoTracks(),
          ...recordStream.getAudioTracks(),
        ]);
      }
    }
    let recorder: MediaRecorder;
    try {
      recorder = createMediaRecorderWithQuality(recordStream, mimeType, captureRes);
    } catch {
      cancelAnimationFrame(drawRef.current);
      releaseMixRef.current?.();
      releaseMixRef.current = null;
      bakedRef.current = false;
      toast.error("Recording isn't supported on this device");
      return;
    }

    const chunks: Blob[] = [];
    discardRef.current = false;
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      recorderRef.current = null;
      stoppingRef.current = false;
      cancelAnimationFrame(drawRef.current);
      releaseMixRef.current?.();
      releaseMixRef.current = null;
      // Never stamp [[baked]] if Web Audio mixing dropped to fallback or errored mid-take.
      if (bakedRef.current && (!soundTrackRef.current?.canMix || soundTrackRef.current?.failed)) {
        bakedRef.current = false;
      }
      setRecording(false);
      if (discardRef.current) return;
      if (chunks.length === 0) {
        toast.error("Recording was too short — try recording a bit longer.");
        return;
      }
      setRecordedBlob(new Blob(chunks, { type: recorder.mimeType || mimeType || "video/webm" }));
    };

    recorderRef.current = recorder;
    startedAtRef.current = Date.now();
    setElapsed(0);
    recorder.start(1000);
    setRecording(true);
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive" || stoppingRef.current) return;
    stoppingRef.current = true;
    try {
      if (typeof recorder.requestData === "function") recorder.requestData();
    } catch {
      /* some browsers disallow requestData right before stop */
    }
    recorder.stop();
  }

  function snapPhoto() {
    const v = videoRef.current;
    if (!v || !v.videoWidth || cameraState !== "ready") return;
    setActiveTool("none");

    const doCapture = () => {
      const canvas = document.createElement("canvas");
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      if (canBakeFilters() && filterId !== "none") ctx.filter = filter.css;
      if (facingMode === "user") {
        ctx.save();
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        ctx.restore();
      } else {
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      }
      const mappedFace = faceRef.current
        ? facingMode === "user"
          ? mirrorFace(faceRef.current, canvas.width)
          : faceRef.current
        : null;
      drawAnimal(ctx, animal, mappedFace);
      drawChristmasEffect(ctx, christmasEffect, mappedFace, {
        width: canvas.width,
        height: canvas.height,
      });

      canvas.toBlob(
        (blob) => {
          if (!blob) return;
          setCapturedKind("photo");
          bakedRef.current = false;
          setRecordedBlob(blob);
        },
        "image/jpeg",
        captureRes === "8k" || captureRes === "4k" ? 0.95 : 0.92,
      );
    };

    if (flashOn && facingMode === "user") {
      setScreenFlashBurst(true);
      window.setTimeout(() => {
        doCapture();
        window.setTimeout(() => setScreenFlashBurst(false), 180);
      }, 120);
      return;
    }
    doCapture();
  }

  async function finalizeTextPost() {
    const trimmed = textBody.trim();
    if (!trimmed) {
      toast.error("Write something for your text post first.");
      return;
    }
    const blob = await renderTextPostBlob(trimmed, activeTextBackdrop);
    if (!blob) {
      toast.error("Couldn't create text post card.");
      return;
    }
    setCapturedKind("photo");
    bakedRef.current = false;
    setRecordedBlob(blob);
  }

  function handlePrimaryShutter() {
    if (recording) {
      stopRecording();
      return;
    }
    if (countdownLeft !== null) {
      clearCountdown();
      return;
    }
    if (captureMode === "text") {
      void finalizeTextPost();
      return;
    }
    if (cameraState !== "ready") return;

    if (chosenSound && !isYouTubeSound(chosenSound)) {
      soundTrackRef.current?.resumeSync?.();
      if (primedContextRef.current && primedContextRef.current.state !== "running") {
        void primedContextRef.current.resume().catch(() => {});
      }
    }

    const triggerCapture = () => {
      if (captureMode === "photo") snapPhoto();
      else void startRecording();
    };

    if (countdownSeconds > 0) {
      // Bless sound playback synchronously inside the tap before the countdown finishes.
      if (soundTrackRef.current && !soundMutedRef.current) {
        void soundTrackRef.current.play().catch(() => {});
      }
      setActiveTool("none");
      let remaining: number = countdownSeconds;
      setCountdownLeft(remaining);
      countdownTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          clearCountdown();
          triggerCapture();
        } else {
          setCountdownLeft(remaining);
        }
      }, 1000);
      return;
    }

    triggerCapture();
  }

  function handlePickLocalMedia(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const isPhoto = file.type.startsWith("image/");
    setCapturedKind(isPhoto ? "photo" : "video");
    bakedRef.current = false;
    setRecordedBlob(file);
  }

  function handleSelectSound(nextSound: Sound | null) {
    setSoundMuted(false);
    setSoundPlayBlocked(false);
    if (recordedBlob) bakedRef.current = false;
    setChosenSound(nextSound);
    if (primedContextRef.current && primedContextRef.current.state !== "closed") {
      void primedContextRef.current.close().catch(() => {});
    }
    primedContextRef.current = null;
    if (!nextSound) {
      primedAudioRef.current = null;
      stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
      return;
    }
    const nextYtId = isYouTubeSound(nextSound) ? youtubeSongId(nextSound) : null;
    if (nextYtId) {
      primedAudioRef.current = null;
      void playYouTubeSoundOverlay({
        videoId: nextYtId,
        owner: RECORD_YOUTUBE_OWNER,
        start: youtubeClipStart(nextSound.id),
        muted: false,
        volume: 100,
      });
      return;
    }
    stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
    primedAudioRef.current = primeAudioElement();
    primedContextRef.current = primeAudioContext();
  }

  function handleToggleSoundMute() {
    const next = !soundMuted;
    setSoundMuted(next);
    soundTrackRef.current?.resumeSync?.();
    soundTrackRef.current?.setMuted(next);
    if (youTubeId) setYouTubeSoundOverlayMuted(next, RECORD_YOUTUBE_OWNER);
  }

  function handleUnlockBlockedSound() {
    setSoundMuted(false);
    if (youTubeId) {
      setYouTubeSoundOverlayMuted(false, RECORD_YOUTUBE_OWNER);
      setYouTubeSoundOverlayVisible(true);
      return;
    }
    soundTrackRef.current?.resumeSync?.();
    soundTrackRef.current?.setMuted(false);
    void soundTrackRef.current?.play().then((ok) => setSoundPlayBlocked(!ok));
  }

  function reset() {
    clearCountdown();
    discardRef.current = true;
    stopRecording();
    releaseMixRef.current?.();
    releaseMixRef.current = null;
    stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
    void syncTorch(false);
    primedAudioRef.current = null;
    if (primedContextRef.current && primedContextRef.current.state !== "closed") {
      void primedContextRef.current.close().catch(() => {});
    }
    primedContextRef.current = null;
    soundLoadingPromiseRef.current = null;
    bakedRef.current = false;
    setRecording(false);
    setCaptureMode("video");
    setCapturedKind("video");
    setFlashOn(false);
    setScreenFlashBurst(false);
    setCountdownSeconds(0);
    setLayoutMode("single");
    setTeleprompterOpen(false);
    setCaptureSpeed(1);
    setActiveTool("none");
    setTextBody("");
    setCreateStudioOpen(false);
    setMaxSeconds(DEFAULT_RECORD_SECONDS);
    setCustomDurationOpen(false);
    setRecordedBlob(null);
    setElapsed(0);
    setCaption("");
    setKidSafe(false);
    setKidAgeGroup("all");
    setAlsoPostToTikTok(false);
    setPosting(false);
    setFilterId("none");
    setAnimalId("");
    setChristmasEffectId("");
    setChosenSound(sound ?? null);
    setSoundMuted(false);
    setSoundPlayBlocked(false);
    setSoundPickerOpen(false);
    autoOpenedSound.current = false;
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      if (posting) return;
      reset();
    }
    onOpenChange(next);
  }

  function retake() {
    setRecordedBlob(null);
    setElapsed(0);
    bakedRef.current = false;
    autoOpenedSound.current = false;
  }

  async function post() {
    if (!recordedBlob) return;
    if (!username) {
      toast.error("Finish setting up your profile before posting");
      return;
    }
    const finalCaption = caption.trim().slice(0, 500);
    if (kidSafe && !isKidsTextSafe(finalCaption, username)) {
      toast.error("Remove adult words or links from your caption before sending to Coolerup Kids.");
      return;
    }
    const crossPost = alsoPostToTikTok && Boolean(activeTikTok);
    const privacyForTikTok = tiktokPrivacy;
    setPosting(true);
    try {
      let videoId: string | null = null;
      if (capturedKind === "photo") {
        const photoFile = new File([recordedBlob], `photo-${Date.now()}.jpg`, {
          type: recordedBlob.type || "image/jpeg",
        });
        videoId = await withUploadRetry(() =>
          uploadVideo(
            photoFile,
            username,
            finalCaption,
            null,
            false,
            chosenSound?.id ?? null,
            null,
            false,
            kidSafe ? { kidSafe: true, kidAgeGroup } : null,
            false,
            chosenSound?.title ?? null,
          ),
        );
      } else {
        videoId = await withUploadRetry(() =>
          uploadRecording(
            recordedBlob,
            username,
            finalCaption,
            chosenSound?.id ?? null,
            bakedRef.current,
            kidSafe ? { kidSafe: true, kidAgeGroup } : null,
            chosenSound?.title ?? null,
          ),
        );
      }

      toast.success(capturedKind === "photo" ? "Your photo is posted!" : "Your video is posted!");
      reset();
      onOpenChange(false);
      onPosted?.();

      // Cross-post after the Coolerup recording is safely saved.
      if (crossPost && videoId && capturedKind === "video") {
        void publishVideoToTikTok({
          videoId,
          caption: finalCaption,
          privacyLevel: privacyForTikTok,
        })
          .then((result) => {
            toast.success(result.message);
          })
          .catch((error) => {
            toast.error(
              error instanceof Error
                ? `Saved to Coolerup, but TikTok failed: ${error.message}`
                : "Saved to Coolerup, but the TikTok post failed.",
            );
          });
      }
    } catch (error) {
      toast.error(describeUploadError(error));
      setPosting(false);
    }
  }

  function handleCycleQuality() {
    const next = nextCaptureResolution(captureRes);
    if (
      (next === "4k" && !qualityEntitlement.has4k) ||
      (next === "8k" && !qualityEntitlement.has8k)
    ) {
      const wrapped = clampCaptureResolution(next, qualityEntitlement.maxQuality);
      const p = planById(next === "8k" ? "vip" : "pro");
      if (p) setUpgradeQualityPlan(p);
      if (wrapped !== captureRes) setCaptureRes(wrapped);
      toast.info(
        next === "8k" ? "8K Ultra HD is included with VIP." : "4K Ultra HD is included with Pro.",
      );
      return;
    }
    setCaptureRes(next);
    toast.message(`Camera quality: ${next.toUpperCase()}`);
  }

  const progress = Math.min(100, (elapsed / maxSeconds) * 100);
  const needsSoundTap = Boolean(chosenSound && !soundMuted && (soundPlayBlocked || ytSoundBlocked));
  const hideSetupChrome = recording || countdownLeft !== null;
  const hasActiveFilterOrEffect =
    filterId !== "none" || Boolean(animalId) || Boolean(christmasEffectId);

  const quickLensOptions = [
    {
      key: "dog",
      label: "Dog filter",
      badge: "🐶",
      active: animalId === "dog",
      onClick: () => setAnimalId((prev) => (prev === "dog" ? "" : "dog")),
    },
    {
      key: "cat",
      label: "Cat filter",
      badge: "🐱",
      active: animalId === "cat",
      onClick: () => setAnimalId((prev) => (prev === "cat" ? "" : "cat")),
    },
    {
      key: "vivid",
      label: "Vivid filter",
      badge: "🌈",
      active: filterId === "vivid",
      onClick: () => setFilterId((prev) => (prev === "vivid" ? "none" : "vivid")),
    },
    {
      key: "noir",
      label: "Noir filter",
      badge: "🎬",
      active: filterId === "noir",
      onClick: () => setFilterId((prev) => (prev === "noir" ? "none" : "noir")),
    },
    ...(christmas
      ? [
          {
            key: "santa-hat",
            label: "Santa hat filter",
            badge: "🎅",
            active: christmasEffectId === "santa-hat",
            onClick: () =>
              setChristmasEffectId((prev) => (prev === "santa-hat" ? "" : "santa-hat")),
          },
        ]
      : []),
  ];

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          overlayClassName="z-[75] bg-black"
          hideClose
          className="!fixed !inset-0 !left-0 !top-0 !right-0 !bottom-0 z-[75] block !h-[100dvh] !max-h-none !w-screen !max-w-none !translate-x-0 !translate-y-0 !rounded-none gap-0 overflow-hidden border-0 bg-black p-0 text-white shadow-none data-[state=open]:animate-none data-[state=closed]:animate-none"
        >
          <DialogTitle className="sr-only">Record a video</DialogTitle>
          <DialogDescription className="sr-only">
            Record a video from 15 seconds to 10 minutes ({formatRecordPresetLabel(maxSeconds)}{" "}
            selected), take a photo, or compose a text post.
          </DialogDescription>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,image/*"
            onChange={handlePickLocalMedia}
            className="hidden"
          />

          <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-black">
            {/* Main TikTok full-bleed camera / text / preview stage */}
            <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
              {showCamera ? (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    style={{
                      ...(filterId !== "none" ? { filter: filter.css } : {}),
                      transform:
                        facingMode === "user" ? "translateZ(0) scaleX(-1)" : "translateZ(0)",
                    }}
                    className={`absolute inset-0 block h-full w-full min-h-full min-w-full object-cover transition-opacity duration-150 ${
                      cameraState === "ready" && captureMode !== "text"
                        ? "opacity-100"
                        : "pointer-events-none opacity-0"
                    }`}
                  />
                  {captureMode === "text" && (
                    <div
                      className="absolute inset-0 z-10 flex flex-col items-center justify-center px-6 pb-48 pt-24"
                      style={{ background: activeTextBackdrop.css }}
                    >
                      <textarea
                        value={textBody}
                        onChange={(e) => setTextBody(e.target.value)}
                        maxLength={280}
                        placeholder="Type something..."
                        aria-label="Text post content"
                        rows={4}
                        className="w-full max-w-md resize-none bg-transparent text-center text-3xl font-extrabold leading-tight text-white placeholder:text-white/60 focus:outline-none"
                      />
                      <div className="mt-5 flex items-center gap-2">
                        {TEXT_BACKDROPS.map((bg) => (
                          <button
                            key={bg.id}
                            type="button"
                            onClick={() => setTextBackdropId(bg.id)}
                            aria-label={`${bg.label} background`}
                            aria-pressed={textBackdropId === bg.id}
                            className={`h-8 w-8 rounded-full border-2 transition ${
                              textBackdropId === bg.id
                                ? "scale-110 border-white"
                                : "border-white/50 opacity-80"
                            }`}
                            style={{ background: bg.css }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                previewUrl &&
                (capturedKind === "photo" ? (
                  <img
                    src={previewUrl}
                    alt="Captured preview"
                    className="absolute inset-0 block h-full w-full object-cover"
                  />
                ) : (
                  <video
                    ref={previewVideoRef}
                    key={previewUrl}
                    src={previewUrl}
                    controls
                    autoPlay
                    loop
                    playsInline
                    muted={shouldPlayReviewSound}
                    onPlay={(e) => {
                      if (
                        !shouldPlayReviewSound ||
                        soundMutedRef.current ||
                        soundPickerOpenRef.current
                      )
                        return;
                      if (youTubeId && chosenSound) {
                        void playYouTubeSoundOverlay({
                          videoId: youTubeId,
                          owner: RECORD_YOUTUBE_OWNER,
                          start: youtubeClipStart(chosenSound.id),
                          muted: false,
                          volume: 100,
                        });
                      } else if (soundTrackRef.current) {
                        soundTrackRef.current.resumeSync?.();
                        soundTrackRef.current.seekTo?.(e.currentTarget.currentTime);
                        void soundTrackRef.current.play().then((ok) => setSoundPlayBlocked(!ok));
                      }
                    }}
                    onPause={(e) => {
                      if (!shouldPlayReviewSound || e.currentTarget.ended) return;
                      if (youTubeId) pauseYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
                      else soundTrackRef.current?.pause();
                    }}
                    onSeeked={(e) => {
                      if (!shouldPlayReviewSound) return;
                      if (!youTubeId) soundTrackRef.current?.seekTo?.(e.currentTarget.currentTime);
                    }}
                    className="absolute inset-0 block h-full w-full object-cover"
                  />
                ))
              )}

              {/* Active face & Christmas overlays */}
              {showCamera && captureMode !== "text" && (
                <div className="pointer-events-none absolute inset-0 z-10">
                  <AnimalOverlay
                    animal={animal}
                    videoRef={videoRef}
                    faceRef={faceRef}
                    mirror={facingMode === "user"}
                  />
                  <ChristmasOverlay
                    effect={christmasEffect}
                    videoRef={videoRef}
                    faceRef={faceRef}
                    mirror={facingMode === "user"}
                  />
                </div>
              )}

              {/* TikTok Layout framing guides */}
              {showCamera && captureMode !== "text" && layoutMode === "split" && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 z-10 grid grid-cols-2"
                >
                  <div className="border-r border-white/40" />
                  <div />
                </div>
              )}
              {showCamera && captureMode !== "text" && layoutMode === "grid" && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 z-10 grid grid-cols-2 grid-rows-2"
                >
                  <div className="border-b border-r border-white/35" />
                  <div className="border-b border-white/35" />
                  <div className="border-r border-white/35" />
                  <div />
                </div>
              )}

              {/* Screen flash glow (front camera) & capture flash burst */}
              {showCamera && flashOn && facingMode === "user" && !screenFlashBurst && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 z-10 ring-inset ring-[10px] ring-white/35"
                />
              )}
              {screenFlashBurst && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 z-40 bg-white/95"
                />
              )}

              {/* Camera permission / loading fallback */}
              {showCamera && captureMode !== "text" && cameraState !== "ready" && (
                <CameraMessage state={cameraState} onRetry={() => setCameraAttempt((n) => n + 1)} />
              )}

              {/* Top red progress bar while recording */}
              {recording && (
                <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-1 bg-white/25">
                  <div
                    className="h-full bg-[#fe2c55] transition-[width] duration-200"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              )}

              {/* Top Bar: Close (X), centered Add sound pill (+ live clock), right vertical TikTok rail */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between bg-gradient-to-b from-black/55 via-black/20 to-transparent px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-6">
                {/* Top-Left: Close */}
                <div className="flex w-11 shrink-0 justify-start">
                  {!hideSetupChrome && (
                    <button
                      type="button"
                      onClick={() => handleOpenChange(false)}
                      aria-label="Close"
                      disabled={posting}
                      className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] transition hover:bg-black/30 disabled:opacity-50"
                    >
                      <X className="h-7 w-7 stroke-[2.25]" />
                    </button>
                  )}
                </div>

                {/* Top-Center: Add sound pill + quiet tabular time readout */}
                <div className="flex min-w-0 flex-col items-center gap-1.5 pt-0.5">
                  {showCamera && !hideSetupChrome && (
                    <div className="pointer-events-auto flex max-w-[60vw] items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSoundPickerOpen(true)}
                        aria-label={chosenSound ? `Sound: ${chosenSound.title}` : "Add a sound"}
                        className="flex min-w-0 items-center gap-1.5 rounded-full bg-black/50 px-4 py-2 text-[13px] font-semibold text-white backdrop-blur-md transition hover:bg-black/65"
                      >
                        <Music className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span className="truncate">
                          {chosenSound ? chosenSound.title : "Add sound"}
                        </span>
                      </button>
                      {chosenSound && (
                        <button
                          type="button"
                          onClick={handleToggleSoundMute}
                          aria-label={soundMuted ? "Unmute sound" : "Mute sound"}
                          aria-pressed={soundMuted}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition hover:bg-black/65"
                        >
                          {soundMuted ? (
                            <VolumeX className="h-4 w-4" />
                          ) : (
                            <Volume2 className="h-4 w-4" />
                          )}
                        </button>
                      )}
                      {needsSoundTap && (
                        <button
                          type="button"
                          onClick={handleUnlockBlockedSound}
                          className="shrink-0 rounded-full bg-[#fe2c55] px-2.5 py-1.5 text-[11px] font-bold text-white"
                        >
                          Tap to hear sound
                        </button>
                      )}
                    </div>
                  )}

                  {showCamera && captureMode === "video" && (
                    <div
                      className={
                        recording
                          ? "flex items-center gap-2 rounded-full bg-[#fe2c55] px-3 py-1 text-sm font-semibold tabular-nums text-white shadow"
                          : "text-[11px] font-semibold tabular-nums text-white/80 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
                      }
                      aria-live="polite"
                    >
                      {recording && (
                        <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
                      )}
                      <span>
                        {formatRecordClock(elapsed)} / {formatRecordClock(maxSeconds)}
                      </span>
                      {!recording && captureSpeed !== 1 && <span>· {captureSpeed}x</span>}
                    </div>
                  )}
                </div>

                {/* Top-Right Vertical Rail (matches TikTok screenshot top-to-bottom) */}
                <div className="flex w-11 shrink-0 flex-col items-center gap-2.5">
                  {showCamera && !hideSetupChrome && (
                    <div className="pointer-events-auto flex flex-col items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setFacingMode((m) => (m === "user" ? "environment" : "user"))
                        }
                        aria-label={
                          facingMode === "user" ? "Switch to back camera" : "Switch to front camera"
                        }
                        disabled={cameraState === "loading"}
                        className="flex h-11 w-11 flex-col items-center justify-center rounded-full text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] transition hover:bg-black/30 disabled:opacity-40"
                      >
                        <RefreshCw className="h-6 w-6" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setFlashOn((prev) => !prev)}
                        aria-label={flashOn ? "Turn flash off" : "Turn flash on"}
                        aria-pressed={flashOn}
                        className={`flex h-11 w-11 items-center justify-center rounded-full drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] transition hover:bg-black/30 ${
                          flashOn ? "text-amber-300" : "text-white"
                        }`}
                      >
                        {flashOn ? (
                          <Zap className="h-6 w-6 fill-amber-300" />
                        ) : (
                          <ZapOff className="h-6 w-6" />
                        )}
                      </button>

                      <span aria-hidden className="h-px w-6 bg-white/25" />

                      <button
                        type="button"
                        onClick={() => setActiveTool((cur) => (cur === "timer" ? "none" : "timer"))}
                        aria-label="Countdown timer"
                        aria-expanded={activeTool === "timer"}
                        className={`relative flex h-11 w-11 items-center justify-center rounded-full drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] transition hover:bg-black/30 ${
                          activeTool === "timer" || countdownSeconds > 0
                            ? "text-[#fe2c55]"
                            : "text-white"
                        }`}
                      >
                        <Timer className="h-6 w-6" />
                        {countdownSeconds > 0 && (
                          <span className="absolute -bottom-0.5 right-0.5 rounded bg-black/75 px-1 text-[9px] font-bold text-white">
                            {countdownSeconds}s
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setActiveTool((cur) => (cur === "layout" ? "none" : "layout"))
                        }
                        aria-label="Camera layout"
                        aria-expanded={activeTool === "layout"}
                        className={`flex h-11 w-11 items-center justify-center rounded-full drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] transition hover:bg-black/30 ${
                          activeTool === "layout" || layoutMode !== "single"
                            ? "text-[#25f4ee]"
                            : "text-white"
                        }`}
                      >
                        <Columns2 className="h-6 w-6" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setTeleprompterOpen((prev) => !prev)}
                        aria-label="Teleprompter"
                        aria-pressed={teleprompterOpen}
                        className={`flex h-11 w-11 items-center justify-center rounded-full drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] transition hover:bg-black/30 ${
                          teleprompterOpen ? "text-[#25f4ee]" : "text-white"
                        }`}
                      >
                        <FileText className="h-6 w-6" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTool((cur) => (cur === "more" ? "none" : "more"))}
                        aria-label="Speed and camera settings"
                        aria-expanded={activeTool === "more"}
                        className={`flex h-11 w-11 items-center justify-center rounded-full drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] transition hover:bg-black/30 ${
                          activeTool === "more" || captureSpeed !== 1
                            ? "text-[#fe2c55]"
                            : "text-white"
                        }`}
                      >
                        <Minimize2 className="h-6 w-6" />
                      </button>

                      <button
                        type="button"
                        onClick={handleCycleQuality}
                        aria-label={`Camera resolution ${capturePreset.shortLabel}`}
                        disabled={cameraState === "loading"}
                        className="flex h-9 min-w-[44px] items-center justify-center rounded-full bg-black/45 px-2 text-[11px] font-extrabold tracking-wide text-white backdrop-blur-sm transition hover:bg-black/65 disabled:opacity-40"
                      >
                        {capturePreset.shortLabel}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Floating Teleprompter Card (stays visible while recording, never baked into file) */}
              {showCamera && teleprompterOpen && captureMode !== "text" && (
                <div className="absolute inset-x-16 top-24 z-20 mx-auto max-w-sm rounded-2xl bg-black/65 p-3 backdrop-blur-md">
                  <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-white/80">
                    <span>Teleprompter</span>
                    <button
                      type="button"
                      onClick={() => setTeleprompterOpen(false)}
                      aria-label="Hide teleprompter"
                      className="rounded-full p-1 text-white/70 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <textarea
                    value={teleprompterText}
                    onChange={(e) => setTeleprompterText(e.target.value)}
                    rows={3}
                    placeholder="Type lines to read while you record..."
                    aria-label="Teleprompter script"
                    className="w-full resize-none bg-transparent text-sm leading-relaxed text-white placeholder:text-white/50 focus:outline-none"
                  />
                </div>
              )}

              {/* Animated 3..2..1 Countdown Overlay */}
              {countdownLeft !== null && (
                <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 bg-black/30">
                  <span
                    className="text-8xl font-black tabular-nums text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.85)]"
                    aria-live="assertive"
                  >
                    {countdownLeft}
                  </span>
                  <button
                    type="button"
                    onClick={clearCountdown}
                    className="rounded-full bg-black/60 px-5 py-2 text-sm font-bold text-white backdrop-blur"
                  >
                    Cancel countdown
                  </button>
                </div>
              )}

              {/* Bottom Camera / Post Overlay */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pb-4 pt-12">
                {showCamera ? (
                  <div className="pointer-events-auto">
                    {/* Compact Playing Sound Marquee while recording */}
                    {recording && chosenSound && (
                      <div className="mb-4 flex flex-wrap items-center justify-center gap-2">
                        <div className="flex max-w-full items-center gap-2 rounded-full bg-black/55 px-3 py-1.5 backdrop-blur">
                          <Music className="h-3.5 w-3.5 shrink-0 text-white" aria-hidden />
                          {youTubeId && (
                            <span className="shrink-0 rounded-full bg-red-600 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                              YouTube · {YOUTUBE_CLIP_SECONDS}s
                            </span>
                          )}
                          <span className="relative block w-[min(54vw,220px)] overflow-hidden">
                            <span className="animate-marquee flex w-max text-[12px] font-semibold text-white">
                              <span className="whitespace-nowrap pr-8">{chosenSound.title}</span>
                              <span aria-hidden className="whitespace-nowrap pr-8">
                                {chosenSound.title}
                              </span>
                            </span>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={handleToggleSoundMute}
                          aria-label={soundMuted ? "Unmute sound" : "Mute sound"}
                          aria-pressed={soundMuted}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-black/75"
                        >
                          {soundMuted ? (
                            <VolumeX className="h-4 w-4" />
                          ) : (
                            <Volume2 className="h-4 w-4" />
                          )}
                        </button>
                        {needsSoundTap && (
                          <button
                            type="button"
                            onClick={handleUnlockBlockedSound}
                            className="rounded-full bg-[#fe2c55] px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Tap to hear sound
                          </button>
                        )}
                      </div>
                    )}

                    {/* Expandable Right-Rail & Effects Drawers (only when idle & opened) */}
                    {!hideSetupChrome && activeTool === "timer" && (
                      <div className="mx-auto mb-3 max-w-sm rounded-2xl bg-black/75 p-3 backdrop-blur-md">
                        <div className="mb-2 flex items-center justify-between text-xs font-bold text-white/80">
                          <span>Countdown before start</span>
                          <button
                            type="button"
                            onClick={() => setActiveTool("none")}
                            className="text-white/60 hover:text-white"
                          >
                            Done
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {([0, 3, 10] as CountdownChoice[]).map((sec) => (
                            <button
                              key={sec}
                              type="button"
                              onClick={() => setCountdownSeconds(sec)}
                              className={`rounded-xl py-2 text-xs font-bold transition ${
                                countdownSeconds === sec
                                  ? "bg-[#fe2c55] text-white"
                                  : "bg-white/10 text-white/80 hover:bg-white/20"
                              }`}
                            >
                              {sec === 0 ? "Off" : `${sec}s`}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {!hideSetupChrome && activeTool === "layout" && (
                      <div className="mx-auto mb-3 max-w-sm rounded-2xl bg-black/75 p-3 backdrop-blur-md">
                        <div className="mb-2 flex items-center justify-between text-xs font-bold text-white/80">
                          <span>Frame layout guide</span>
                          <button
                            type="button"
                            onClick={() => setActiveTool("none")}
                            className="text-white/60 hover:text-white"
                          >
                            Done
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            { id: "single" as LayoutMode, label: "Single", icon: Square },
                            { id: "split" as LayoutMode, label: "Split", icon: Columns2 },
                            { id: "grid" as LayoutMode, label: "Grid", icon: Grid2x2 },
                          ].map(({ id, label, icon: Icon }) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setLayoutMode(id)}
                              className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                                layoutMode === id
                                  ? "bg-[#25f4ee] text-black"
                                  : "bg-white/10 text-white/80 hover:bg-white/20"
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5" />
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {!hideSetupChrome && activeTool === "more" && (
                      <div className="mx-auto mb-3 max-w-sm space-y-3 rounded-2xl bg-black/75 p-3 backdrop-blur-md">
                        <div className="flex items-center justify-between text-xs font-bold text-white/80">
                          <span className="flex items-center gap-1.5">
                            <Gauge className="h-3.5 w-3.5" />
                            Playback speed
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveTool("none")}
                            className="text-white/60 hover:text-white"
                          >
                            Done
                          </button>
                        </div>
                        <div className="grid grid-cols-5 gap-1.5">
                          {CAPTURE_SPEEDS.map((spd) => (
                            <button
                              key={spd}
                              type="button"
                              onClick={() => setCaptureSpeed(spd)}
                              className={`rounded-xl py-1.5 text-xs font-bold transition ${
                                captureSpeed === spd
                                  ? "bg-white text-black"
                                  : "bg-white/10 text-white/80 hover:bg-white/20"
                              }`}
                            >
                              {spd}x
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {!hideSetupChrome && activeTool === "effects" && (
                      <div className="mb-3 rounded-2xl bg-black/75 px-4 pt-3 pb-1 backdrop-blur-md">
                        <div className="mb-2 flex items-center justify-between text-xs font-bold text-white/80">
                          <span>Effects &amp; filters</span>
                          <div className="flex items-center gap-3">
                            {hasActiveFilterOrEffect && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFilterId("none");
                                  setAnimalId("");
                                  setChristmasEffectId("");
                                }}
                                className="text-white/65 hover:text-white"
                              >
                                Clear
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setActiveTool("none")}
                              className="text-[#fe2c55]"
                            >
                              Done
                            </button>
                          </div>
                        </div>
                        {!canBakeFilters() && hasActiveFilterOrEffect && (
                          <p className="pb-2 text-center text-[11px] text-white/70">
                            Filters can&apos;t be saved on this browser, so the video will post
                            unfiltered.
                          </p>
                        )}
                        {christmas && (
                          <div
                            className="no-scrollbar -mx-4 mb-1 flex items-center gap-2 overflow-x-auto px-4 pb-2"
                            role="radiogroup"
                            aria-label="Christmas filters"
                          >
                            <span className="shrink-0 text-base" aria-hidden>
                              🎄
                            </span>
                            <button
                              type="button"
                              role="radio"
                              aria-checked={christmasEffectId === ""}
                              onClick={() => setChristmasEffectId("")}
                              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                                christmasEffectId === ""
                                  ? "bg-[#2ecc55] text-white"
                                  : "bg-white/15 text-white"
                              }`}
                            >
                              Off
                            </button>
                            {CHRISTMAS_EFFECTS.map((e) => (
                              <button
                                key={e.id}
                                type="button"
                                role="radio"
                                aria-checked={christmasEffectId === e.id}
                                aria-label={e.name}
                                onClick={() => setChristmasEffectId(e.id)}
                                className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                                  christmasEffectId === e.id
                                    ? "bg-[#2ecc55] text-white"
                                    : "bg-white/15 text-white"
                                }`}
                              >
                                <span aria-hidden>{e.icon}</span>
                                {e.name}
                              </button>
                            ))}
                          </div>
                        )}
                        <FilterBar
                          value={filterId}
                          onChange={setFilterId}
                          animal={animalId}
                          onAnimalChange={setAnimalId}
                        />
                      </div>
                    )}

                    {/* Custom 15s-10m slider drawer */}
                    {!hideSetupChrome && captureMode === "video" && customDurationOpen && (
                      <div className="mx-auto mb-3 flex max-w-xs items-center gap-2 rounded-full bg-black/75 px-3 py-2 backdrop-blur-md">
                        <span className="shrink-0 text-[11px] font-medium text-white/75">15s</span>
                        <input
                          type="range"
                          min={MIN_RECORD_SECONDS}
                          max={MAX_RECORD_SECONDS}
                          step={15}
                          value={maxSeconds}
                          aria-label="Custom recording duration slider"
                          onChange={(e) =>
                            setMaxSeconds(clampRecordDuration(Number(e.target.value)))
                          }
                          className="h-1.5 w-full accent-white"
                        />
                        <span className="shrink-0 text-[11px] font-medium text-white/75">10m</span>
                      </div>
                    )}

                    {/* TikTok Duration & Mode Strip: 10m 5m 3m 60s 30s 15s Custom PHOTO TEXT */}
                    {!hideSetupChrome && (
                      <div
                        className="no-scrollbar mb-4 flex items-center justify-center gap-1.5 overflow-x-auto px-2"
                        role="radiogroup"
                        aria-label="Recording duration"
                      >
                        {DISPLAY_DURATION_ORDER.map((secs) => {
                          const selected =
                            captureMode === "video" && maxSeconds === secs && !customDurationOpen;
                          return (
                            <button
                              key={secs}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={durationAriaLabel(secs)}
                              onClick={() => {
                                setCaptureMode("video");
                                setMaxSeconds(secs);
                                setCustomDurationOpen(false);
                              }}
                              className={`shrink-0 rounded-full px-3 py-1 text-[13px] transition whitespace-nowrap ${
                                selected
                                  ? "bg-white font-bold text-black"
                                  : "font-semibold text-white/80 hover:text-white"
                              }`}
                            >
                              {durationStripDisplay(secs)}
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          role="radio"
                          aria-checked={
                            captureMode === "video" &&
                            (customDurationOpen || !isRecordDurationPreset(maxSeconds))
                          }
                          aria-label="Custom recording duration"
                          onClick={() => {
                            setCaptureMode("video");
                            setCustomDurationOpen((prev) => !prev);
                          }}
                          className={`shrink-0 rounded-full px-3 py-1 text-[13px] transition whitespace-nowrap ${
                            captureMode === "video" &&
                            (customDurationOpen || !isRecordDurationPreset(maxSeconds))
                              ? "bg-white font-bold text-black"
                              : "font-semibold text-white/80 hover:text-white"
                          }`}
                        >
                          {!isRecordDurationPreset(maxSeconds)
                            ? formatRecordPresetLabel(maxSeconds)
                            : "Custom"}
                        </button>

                        <button
                          type="button"
                          role="radio"
                          aria-checked={captureMode === "photo"}
                          aria-label="Photo mode"
                          onClick={() => {
                            setCaptureMode("photo");
                            setCustomDurationOpen(false);
                          }}
                          className={`shrink-0 rounded-full px-3 py-1 text-[13px] uppercase tracking-wide transition whitespace-nowrap ${
                            captureMode === "photo"
                              ? "bg-white font-bold text-black"
                              : "font-semibold text-white/80 hover:text-white"
                          }`}
                        >
                          PHOTO
                        </button>

                        <button
                          type="button"
                          role="radio"
                          aria-checked={captureMode === "text"}
                          aria-label="Text post mode"
                          onClick={() => {
                            setCaptureMode("text");
                            setCustomDurationOpen(false);
                            setActiveTool("none");
                          }}
                          className={`shrink-0 rounded-full px-3 py-1 text-[13px] uppercase tracking-wide transition whitespace-nowrap ${
                            captureMode === "text"
                              ? "bg-white font-bold text-black"
                              : "font-semibold text-white/80 hover:text-white"
                          }`}
                        >
                          TEXT
                        </button>
                      </div>
                    )}

                    {/* Center Shutter + Flanking Circular Lens Carousel */}
                    <div className="flex items-center justify-center gap-3">
                      {!hideSetupChrome && captureMode !== "text" && (
                        <div className="flex flex-1 items-center justify-end gap-3 overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              setActiveTool((cur) => (cur === "effects" ? "none" : "effects"))
                            }
                            aria-label="Effects and filters"
                            aria-expanded={activeTool === "effects"}
                            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 bg-black/55 backdrop-blur transition ${
                              activeTool === "effects" || hasActiveFilterOrEffect
                                ? "border-[#fe2c55] text-[#fe2c55]"
                                : "border-white/75 text-white hover:border-white"
                            }`}
                          >
                            <Sparkles className="h-5 w-5" />
                          </button>
                          {quickLensOptions.slice(0, 1).map((lens) => (
                            <button
                              key={lens.key}
                              type="button"
                              onClick={lens.onClick}
                              aria-label={lens.label}
                              aria-pressed={lens.active}
                              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 bg-white/15 text-xl backdrop-blur transition ${
                                lens.active
                                  ? "scale-105 border-white bg-white/30"
                                  : "border-white/70 hover:border-white"
                              }`}
                            >
                              <span aria-hidden>{lens.badge}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Primary Big Shutter / Record / Next Button */}
                      <button
                        type="button"
                        onClick={handlePrimaryShutter}
                        disabled={captureMode !== "text" && cameraState !== "ready"}
                        aria-label={
                          countdownLeft !== null
                            ? "Cancel countdown"
                            : captureMode === "text"
                              ? "Create text post"
                              : captureMode === "photo"
                                ? "Take photo"
                                : recording
                                  ? "Stop recording"
                                  : "Start recording"
                        }
                        aria-pressed={captureMode === "video" ? recording : undefined}
                        className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full border-[4px] border-white transition disabled:opacity-40"
                      >
                        {captureMode === "text" ? (
                          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-black">
                            <Check className="h-8 w-8 stroke-[2.75]" />
                          </span>
                        ) : captureMode === "photo" ? (
                          <span className="h-16 w-16 rounded-full bg-white transition-transform active:scale-95" />
                        ) : (
                          <span
                            className={`bg-[#fe2c55] transition-all duration-200 ${
                              recording ? "h-8 w-8 rounded-md" : "h-16 w-16 rounded-full"
                            }`}
                          />
                        )}
                      </button>

                      {!hideSetupChrome && captureMode !== "text" && (
                        <div className="flex flex-1 items-center justify-start gap-3 overflow-hidden">
                          {quickLensOptions.slice(1, 3).map((lens) => (
                            <button
                              key={lens.key}
                              type="button"
                              onClick={lens.onClick}
                              aria-label={lens.label}
                              aria-pressed={lens.active}
                              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 bg-white/15 text-xl backdrop-blur transition ${
                                lens.active
                                  ? "scale-105 border-white bg-white/30"
                                  : "border-white/70 hover:border-white"
                              }`}
                            >
                              <span aria-hidden>{lens.badge}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* Post-Capture Review & Publish Controls */
                  <div className="pointer-events-auto flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSoundPickerOpen(true)}
                        disabled={posting}
                        className="flex max-w-full items-center gap-2 self-start rounded-full bg-white/15 px-3 py-2 text-left text-xs font-semibold text-white transition hover:bg-white/25 disabled:opacity-50"
                      >
                        <Music className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 truncate">
                          {chosenSound ? chosenSound.title : "Original sound"}
                        </span>
                        <span className="shrink-0 text-white/60">· Change</span>
                      </button>
                      {shouldPlayReviewSound && (
                        <>
                          <button
                            type="button"
                            onClick={handleToggleSoundMute}
                            aria-label={soundMuted ? "Unmute sound" : "Mute sound"}
                            aria-pressed={soundMuted}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
                          >
                            {soundMuted ? (
                              <VolumeX className="h-4 w-4" />
                            ) : (
                              <Volume2 className="h-4 w-4" />
                            )}
                          </button>
                          {needsSoundTap && (
                            <button
                              type="button"
                              onClick={handleUnlockBlockedSound}
                              className="rounded-full bg-[#fe2c55] px-3 py-1.5 text-xs font-bold text-white"
                            >
                              Tap to hear sound
                            </button>
                          )}
                        </>
                      )}
                      {recordedBlob && capturedKind === "video" && (
                        <button
                          type="button"
                          disabled={posting}
                          onClick={() => {
                            const clipExt = (recordedBlob.type || "").includes("mp4")
                              ? "mp4"
                              : "webm";
                            setStudioFile(
                              new File([recordedBlob], `recorded-clip.${clipExt}`, {
                                type: recordedBlob.type || "video/webm",
                              }),
                            );
                          }}
                          className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/25 disabled:opacity-50"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5 text-[#fe2c55]" />
                          Edit clip
                        </button>
                      )}
                    </div>
                    <KidsVideoFields
                      variant="overlay"
                      enabled={kidSafe}
                      onEnabledChange={setKidSafe}
                      ageGroup={kidAgeGroup}
                      onAgeGroupChange={setKidAgeGroup}
                      caption={caption}
                      username={username}
                    />
                    {capturedKind === "video" && (
                      <TikTokPostFields
                        enabled={alsoPostToTikTok}
                        onEnabledChange={setAlsoPostToTikTok}
                        linkedUsername={activeTikTok?.username ?? null}
                        checking={tiktok.loading && !tiktok.checked && !linkedOverride}
                        signedIn={!!auth.user}
                        privacyLevel={tiktokPrivacy}
                        onPrivacyLevelChange={setTiktokPrivacy}
                        onLinked={(acc) => {
                          setLinkedOverride(acc);
                          void tiktok.refresh();
                        }}
                      />
                    )}
                    <label className="sr-only" htmlFor="record-caption">
                      Caption
                    </label>
                    <input
                      id="record-caption"
                      value={caption}
                      onChange={(e) => setCaption(e.target.value)}
                      maxLength={500}
                      placeholder="Add a caption… #hashtags"
                      className="w-full rounded-full bg-white/15 px-4 py-3 text-base text-white outline-none placeholder:text-white/60 focus:ring-2 focus:ring-white/70"
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={retake}
                        disabled={posting}
                        className="flex items-center justify-center gap-2 rounded-full border border-white/70 py-3 font-bold disabled:opacity-50"
                      >
                        <RotateCcw className="h-5 w-5" /> Retake
                      </button>
                      <button
                        type="button"
                        onClick={post}
                        disabled={posting}
                        className="flex items-center justify-center gap-2 rounded-full bg-[#fe2c55] py-3 font-bold text-white disabled:opacity-60"
                      >
                        {posting ? (
                          <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                          <Send className="h-5 w-5" />
                        )}
                        {posting ? "Posting…" : "Post"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Black Dock: Upload thumbnail square + CAMERA | CREATE switcher */}
            {showCamera && !hideSetupChrome && (
              <div className="grid shrink-0 grid-cols-3 items-center bg-black px-5 pt-2.5 pb-[max(0.85rem,env(safe-area-inset-bottom))]">
                <div className="flex justify-start">
                  <button
                    type="button"
                    aria-label="Upload"
                    onClick={() => {
                      if (onUploadInstead) {
                        reset();
                        onOpenChange(false);
                        onUploadInstead();
                      } else {
                        fileInputRef.current?.click();
                      }
                    }}
                    className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-lg border-2 border-white/80 bg-white/15 text-white transition hover:border-white hover:bg-white/25"
                  >
                    {onUploadInstead ? (
                      <Upload className="h-5 w-5" />
                    ) : (
                      <ImagePlus className="h-5 w-5" />
                    )}
                  </button>
                </div>

                <div
                  className="flex items-center justify-center gap-6"
                  role="tablist"
                  aria-label="Studio switcher"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!createStudioOpen}
                    onClick={() => setCreateStudioOpen(false)}
                    className={`text-xs font-extrabold tracking-wider uppercase whitespace-nowrap transition ${
                      !createStudioOpen ? "text-white" : "text-white/50 hover:text-white/80"
                    }`}
                  >
                    CAMERA
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={createStudioOpen}
                    onClick={() => setCreateStudioOpen(true)}
                    className={`text-xs font-extrabold tracking-wider uppercase whitespace-nowrap transition ${
                      createStudioOpen ? "text-white" : "text-white/50 hover:text-white/80"
                    }`}
                  >
                    CREATE
                  </button>
                </div>

                <div />
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <SoundPickerDialog
        open={soundPickerOpen}
        onOpenChange={setSoundPickerOpen}
        selectedSound={chosenSound}
        onSelect={handleSelectSound}
        originalLabel={username ? `Original sound - @${username}` : "Your voice"}
        title={recordedBlob ? "Add sound?" : "Add a sound"}
        description={
          recordedBlob
            ? "Keep your voice, or use an original sound from another Coolerup video."
            : "Pick a sound to play while you record. It's mixed into your video and the song name is attached to the post."
        }
      />

      <TikTokVideoEditorModal
        open={Boolean(studioFile)}
        file={studioFile}
        onClose={() => setStudioFile(null)}
        onApply={(editedFile) => {
          setRecordedBlob(editedFile);
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          setPreviewUrl(URL.createObjectURL(editedFile));
          setStudioFile(null);
        }}
        onOpenSoundPicker={() => setSoundPickerOpen(true)}
        soundLabel={chosenSound ? chosenSound.title : "Original sound"}
        userId={auth.user?.id}
        authorHandle={auth.handle}
        profileLinks={auth.profile?.links}
      />

      {createStudioOpen && (
        <Suspense fallback={null}>
          <TikTokTemplateStudio
            open={createStudioOpen}
            onClose={() => setCreateStudioOpen(false)}
            onExported={(exportedFile) => {
              setCapturedKind("video");
              bakedRef.current = false;
              setRecordedBlob(exportedFile);
              setCreateStudioOpen(false);
            }}
            userId={auth.user?.id}
            authorHandle={auth.handle}
            profileLinks={auth.profile?.links}
          />
        </Suspense>
      )}

      {upgradeQualityPlan && (
        <Suspense fallback={null}>
          <PaymentSheet
            plan={upgradeQualityPlan}
            billing="monthly"
            handle={username ?? auth.handle}
            userId={auth.user?.id}
            sub={qualityEntitlement.sub}
            onClose={() => setUpgradeQualityPlan(null)}
            onSignIn={auth.signIn}
          />
        </Suspense>
      )}
    </>
  );
}

const CAMERA_MESSAGES: Record<
  Exclude<CameraState, "loading" | "ready">,
  { title: string; body: string }
> = {
  denied: {
    title: "Allow camera access",
    body: "Coolerup needs your camera and microphone to record. Enable them in your browser or app settings, then try again.",
  },
  unsupported: {
    title: "Recording not supported",
    body: "This browser can't record video. Try a recent version of Chrome, Safari, or Firefox.",
  },
  error: {
    title: "Camera unavailable",
    body: "We couldn't start your camera. Make sure no other app is using it and try again.",
  },
};

function CameraMessage({ state, onRetry }: { state: CameraState; onRetry: () => void }) {
  if (state === "loading" || state === "ready") {
    return (
      <div className="absolute inset-0 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-white/70" aria-label="Starting camera" />
      </div>
    );
  }

  const copy = CAMERA_MESSAGES[state];

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-8 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10">
        <Camera className="h-8 w-8" />
      </span>
      <h3 className="text-xl font-bold">{copy.title}</h3>
      <p className="text-sm text-white/70">{copy.body}</p>
      {state !== "unsupported" && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-full bg-white px-6 py-2.5 font-bold text-black"
        >
          Try again
        </button>
      )}
    </div>
  );
}
