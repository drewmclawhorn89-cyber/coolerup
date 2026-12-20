import { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  Camera,
  Loader2,
  Music,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { describeUploadError, withUploadRetry } from "@/lib/uploadErrors";
import { uploadRecording } from "@/lib/loop";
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
import { getAnimal, drawAnimal } from "@/lib/animals";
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
  primeAudioElement,
  type SoundTrack,
} from "@/lib/sound-mixer";
import { isYouTubeSound, soundAudioUrl, type Sound } from "@/lib/sounds";
import { YOUTUBE_CLIP_SECONDS, youtubeClipStart, youtubeSongId } from "@/lib/youtubeSongs";
import {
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

const MIME_CANDIDATES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
];

type CameraState = "loading" | "ready" | "denied" | "unsupported" | "error";
type FacingMode = "user" | "environment";

function pickMimeType() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return undefined;
  return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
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
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const discardRef = useRef(false);
  const startedAtRef = useRef(0);
  const drawRef = useRef(0);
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
    (!!animal || (!!christmasEffect && needsFace(christmasEffect.id))) && open && !recordedBlob,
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
  const primedAudioRef = useRef<HTMLAudioElement | null>(null);
  const releaseMixRef = useRef<(() => void) | null>(null);
  const bakedRef = useRef(false);
  const [soundMuted, setSoundMuted] = useState(false);
  const soundMutedRef = useRef(soundMuted);
  soundMutedRef.current = soundMuted;
  const [soundPlayBlocked, setSoundPlayBlocked] = useState(false);

  const RECORD_YOUTUBE_OWNER = "record-dialog";
  const showCamera = !recordedBlob;
  const youTubeId = isYouTubeSound(chosenSound) ? youtubeSongId(chosenSound) : null;
  const ytOverlay = useYouTubeSoundOverlay();
  const isYtMine =
    Boolean(youTubeId) &&
    ytOverlay.videoId === youTubeId &&
    ytOverlay.owner === RECORD_YOUTUBE_OWNER;
  const ytSoundBlocked = isYtMine && ytOverlay.status === "blocked";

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

    void soundAudioUrl(chosenSound).then((url) => {
      if (disposed || !url) return;
      track = createSoundTrack(url, { element: primedElement });
      if (!track) return;
      soundTrackRef.current = track;
      track.setMuted(soundMuted);
      if (recordedBlob) {
        track.pause();
        setSoundPlayBlocked(false);
      } else {
        void track.play().then((ok) => {
          if (!disposed) setSoundPlayBlocked(!ok);
        });
      }
    });

    return () => {
      disposed = true;
      track?.dispose();
      if (soundTrackRef.current === track) soundTrackRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, chosenSound?.id]);

  // Drive YouTube Music sounds through the shared 200x200 YT.Player overlay so
  // speakers play audibly during preview and stay synced (no iframe reload) on record.
  useEffect(() => {
    if (!open || !showCamera || !youTubeId) {
      stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
      return;
    }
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
  }, [open, showCamera, youTubeId, chosenSound?.id]);

  // Once the user taps inside the temporary YouTube escape-hatch player to unmute
  // on iOS, tuck it back off-screen so the full-screen camera stays clean.
  useEffect(() => {
    if (isYtMine && ytOverlay.visible && ytOverlay.status === "playing") {
      setYouTubeSoundOverlayVisible(false);
    }
  }, [isYtMine, ytOverlay.visible, ytOverlay.status]);

  // Pause Coolerup sound during post-record preview and restart it on retake.
  useEffect(() => {
    const track = soundTrackRef.current;
    if (!track) return;
    if (recordedBlob) {
      track.pause();
      setSoundPlayBlocked(false);
    } else {
      track.seekToStart();
      void track.play().then((ok) => setSoundPlayBlocked(!ok));
    }
  }, [recordedBlob]);

  // After recording, ask "Add sound?" once (TikTok's post-record step) — but
  // skip it when the video was already recorded with a sound.
  useEffect(() => {
    if (!open || !recordedBlob || autoOpenedSound.current || chosenSound) return;
    autoOpenedSound.current = true;
    setSoundPickerOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recordedBlob]);

  useEffect(() => {
    if (!open || recordedBlob) return;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setCameraState("unsupported");
      return;
    }

    let cancelled = false;
    setCameraState("loading");

    getUserMediaWithFallback(captureRes, facingMode, true)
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
        // iOS Safari can suspend audio output while opening the camera/mic session;
        // resume the chosen track as soon as the stream is ready.
        if (soundTrackRef.current && !soundMutedRef.current) {
          void soundTrackRef.current.play().then((ok) => {
            if (!cancelled) setSoundPlayBlocked(!ok);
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
    if (!recording) return;
    const limit = maxSecondsRef.current;
    const id = window.setInterval(() => {
      const seconds = Math.min(limit, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setElapsed(seconds);
      if (seconds >= limit) stopRecording();
    }, 200);
    return () => window.clearInterval(id);
  }, [recording]);

  async function startRecording() {
    const stream = streamRef.current;
    if (!stream || cameraState !== "ready") return;

    const mimeType = pickMimeType();
    let recordStream: MediaStream = stream;
    bakedRef.current = false;

    // Mix the chosen sound with the microphone so the song ends up inside the
    // recorded file. If the browser can't mix it, we still record the mic and
    // attach the sound as metadata (the feed plays it over the video).
    // A YouTube song can never be mixed into the file: it streams from YouTube's
    // own player and the only thing the microphone might pick up is speaker
    // bleed. Marking it `[[baked]]` made the feed skip the YouTube overlay and
    // play a silent file instead, which is why posted Shorts had no sound. Leave
    // it un-baked so the sound is always attached and played back on top.
    const youTubeSound = isYouTubeSound(chosenSound);
    const soundTrack = soundTrackRef.current;

    if (youTubeSound && chosenSound) {
      restartYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER, youtubeClipStart(chosenSound.id));
    } else if (!youTubeSound && chosenSound && soundTrack && !soundTrack.failed) {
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
        ctx.filter = filter.css;
        const draw = () => {
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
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
      cancelAnimationFrame(drawRef.current);
      releaseMixRef.current?.();
      releaseMixRef.current = null;
      setRecording(false);
      if (discardRef.current || chunks.length === 0) return;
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
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function handleSelectSound(nextSound: Sound | null) {
    setSoundMuted(false);
    setSoundPlayBlocked(false);
    setChosenSound(nextSound);
    if (!nextSound) {
      primedAudioRef.current = null;
      stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
      return;
    }
    const nextYtId = isYouTubeSound(nextSound) ? youtubeSongId(nextSound) : null;
    if (nextYtId) {
      primedAudioRef.current = null;
      if (!recordedBlob) {
        void playYouTubeSoundOverlay({
          videoId: nextYtId,
          owner: RECORD_YOUTUBE_OWNER,
          start: youtubeClipStart(nextSound.id),
          muted: false,
          volume: 100,
        });
      }
      return;
    }
    stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
    if (!recordedBlob) {
      primedAudioRef.current = primeAudioElement();
    }
  }

  function handleToggleSoundMute() {
    const next = !soundMuted;
    setSoundMuted(next);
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
    soundTrackRef.current?.setMuted(false);
    void soundTrackRef.current?.play().then((ok) => setSoundPlayBlocked(!ok));
  }

  function reset() {
    discardRef.current = true;
    stopRecording();
    releaseMixRef.current?.();
    releaseMixRef.current = null;
    stopYouTubeSoundOverlay(RECORD_YOUTUBE_OWNER);
    primedAudioRef.current = null;
    bakedRef.current = false;
    setRecording(false);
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
      const videoId = await withUploadRetry(() =>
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
      toast.success("Your video is posted!");
      reset();
      onOpenChange(false);
      onPosted?.();

      // Cross-post after the Coolerup recording is safely saved.
      if (crossPost && videoId) {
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

  const progress = Math.min(100, (elapsed / maxSeconds) * 100);
  const needsSoundTap = Boolean(chosenSound && !soundMuted && (soundPlayBlocked || ytSoundBlocked));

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
            Record a video from 30 seconds to 10 minutes ({formatRecordPresetLabel(maxSeconds)}{" "}
            selected), then preview and post it to your feed.
          </DialogDescription>

          <div className="relative h-[100dvh] w-full overflow-hidden bg-black">
            {showCamera ? (
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                style={{
                  ...(filterId !== "none" ? { filter: filter.css } : {}),
                  transform: facingMode === "user" ? "translateZ(0) scaleX(-1)" : "translateZ(0)",
                }}
                className={`absolute inset-0 block h-full w-full min-h-full min-w-full object-cover transition-opacity duration-150 ${
                  cameraState === "ready" ? "opacity-100" : "opacity-0"
                }`}
              />
            ) : (
              previewUrl && (
                <video
                  key={previewUrl}
                  src={previewUrl}
                  controls
                  autoPlay
                  loop
                  playsInline
                  className="absolute inset-0 block h-full w-full object-cover"
                />
              )
            )}

            {showCamera && (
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

            {showCamera && cameraState !== "ready" && (
              <CameraMessage state={cameraState} onRetry={() => setCameraAttempt((n) => n + 1)} />
            )}

            {recording && (
              <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-1 bg-white/20">
                <div
                  className="h-full bg-red-500 transition-[width] duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
            )}

            <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent p-4 pt-[max(1rem,env(safe-area-inset-top))]">
              {!recording ? (
                <button
                  type="button"
                  onClick={() => handleOpenChange(false)}
                  aria-label="Close"
                  disabled={posting}
                  className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/40 disabled:opacity-50"
                >
                  <X className="h-6 w-6" />
                </button>
              ) : (
                <span className="h-10 w-10" />
              )}

              {showCamera && (
                <div
                  className={`flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold tabular-nums ${
                    recording ? "bg-red-500" : "bg-black/40"
                  }`}
                  aria-live="polite"
                >
                  {recording && <span className="h-2 w-2 animate-pulse rounded-full bg-white" />}
                  {formatRecordClock(elapsed)} / {formatRecordClock(maxSeconds)}
                </div>
              )}

              {showCamera && !recording ? (
                <div className="pointer-events-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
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
                          next === "8k"
                            ? "8K Ultra HD is included with VIP."
                            : "4K Ultra HD is included with Pro.",
                        );
                        return;
                      }
                      setCaptureRes(next);
                      toast.message(`Camera quality: ${next.toUpperCase()}`);
                    }}
                    aria-label={`Camera resolution ${capturePreset.shortLabel}`}
                    disabled={cameraState === "loading"}
                    className="flex h-10 min-w-[44px] items-center justify-center rounded-full bg-black/50 px-2.5 text-xs font-extrabold tracking-wide text-white disabled:opacity-40"
                  >
                    {capturePreset.shortLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFacingMode((m) => (m === "user" ? "environment" : "user"))}
                    aria-label={
                      facingMode === "user" ? "Switch to back camera" : "Switch to front camera"
                    }
                    disabled={cameraState === "loading"}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 disabled:opacity-40"
                  >
                    <RefreshCw className="h-5 w-5" />
                  </button>
                </div>
              ) : (
                <span className="h-10 w-10" />
              )}
            </div>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/80 to-transparent px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-12">
              {showCamera ? (
                <div className="pointer-events-auto">
                  {recording && chosenSound && (
                    <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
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

                  {!recording && (
                    <>
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSoundPickerOpen(true)}
                          aria-label={chosenSound ? `Sound: ${chosenSound.title}` : "Add a sound"}
                          className="flex min-w-0 items-center gap-2 rounded-full bg-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/25"
                        >
                          <Music className="h-4 w-4 shrink-0" aria-hidden />
                          <span className="min-w-0 max-w-[52vw] truncate">
                            {chosenSound ? chosenSound.title : "Add sound"}
                          </span>
                          <span className="shrink-0 text-white/60">
                            {chosenSound ? "\u00b7 Change" : "\u00b7 Browse"}
                          </span>
                        </button>
                        {chosenSound && (
                          <button
                            type="button"
                            onClick={handleToggleSoundMute}
                            aria-label={soundMuted ? "Unmute sound" : "Mute sound"}
                            aria-pressed={soundMuted}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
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
                            className="rounded-full bg-[#fe2c55] px-3 py-2 text-xs font-bold text-white"
                          >
                            Tap to hear sound
                          </button>
                        )}
                      </div>
                      {!canBakeFilters() &&
                        (filterId !== "none" || !!animal || !!christmasEffect) && (
                          <p className="pb-2 text-center text-xs text-white/70">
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
                      <div className="mb-3 space-y-2">
                        <div
                          className="no-scrollbar flex items-center justify-center gap-1.5 overflow-x-auto"
                          role="radiogroup"
                          aria-label="Recording duration"
                        >
                          {RECORD_DURATION_PRESETS.map((secs) => {
                            const selected = maxSeconds === secs && !customDurationOpen;
                            const label = formatRecordPresetLabel(secs);
                            return (
                              <button
                                key={secs}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                aria-label={`Record up to ${label}`}
                                onClick={() => {
                                  setMaxSeconds(secs);
                                  setCustomDurationOpen(false);
                                }}
                                className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold transition ${
                                  selected
                                    ? "bg-white text-black"
                                    : "bg-white/15 text-white/85 hover:bg-white/25"
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            role="radio"
                            aria-checked={customDurationOpen || !isRecordDurationPreset(maxSeconds)}
                            aria-label="Custom recording duration"
                            onClick={() => setCustomDurationOpen((prev) => !prev)}
                            className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold transition ${
                              customDurationOpen || !isRecordDurationPreset(maxSeconds)
                                ? "bg-white text-black"
                                : "bg-white/15 text-white/85 hover:bg-white/25"
                            }`}
                          >
                            {!isRecordDurationPreset(maxSeconds)
                              ? formatRecordPresetLabel(maxSeconds)
                              : "Custom"}
                          </button>
                        </div>
                        {customDurationOpen && (
                          <div className="mx-auto flex max-w-xs items-center gap-2 rounded-full bg-black/65 px-3 py-1.5 backdrop-blur">
                            <span className="shrink-0 text-[11px] font-medium text-white/70">
                              30s
                            </span>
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
                            <span className="shrink-0 text-[11px] font-medium text-white/70">
                              10m
                            </span>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                  <div className="grid grid-cols-3 items-center">
                    <div className="flex justify-start">
                      {onUploadInstead && !recording && (
                        <button
                          type="button"
                          onClick={() => {
                            reset();
                            onOpenChange(false);
                            onUploadInstead();
                          }}
                          className="flex flex-col items-center gap-1 text-xs font-semibold"
                        >
                          <span className="flex h-10 w-10 items-center justify-center rounded-lg border-2 border-white/80">
                            <Upload className="h-5 w-5" />
                          </span>
                          Upload
                        </button>
                      )}
                    </div>
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={recording ? stopRecording : startRecording}
                        disabled={cameraState !== "ready"}
                        aria-label={recording ? "Stop recording" : "Start recording"}
                        aria-pressed={recording}
                        className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white transition disabled:opacity-40"
                      >
                        <span
                          className={`bg-red-500 transition-all duration-200 ${
                            recording ? "h-8 w-8 rounded-md" : "h-16 w-16 rounded-full"
                          }`}
                        />
                      </button>
                    </div>
                    <div />
                  </div>
                </div>
              ) : (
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
                    {recordedBlob && (
                      <button
                        type="button"
                        disabled={posting}
                        onClick={() =>
                          setStudioFile(
                            new File([recordedBlob], "recorded-clip.webm", {
                              type: recordedBlob.type || "video/webm",
                            }),
                          )
                        }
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
                      className="flex items-center justify-center gap-2 rounded-full bg-white py-3 font-bold text-black disabled:opacity-60"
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
