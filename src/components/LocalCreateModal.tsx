import { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  Camera,
  Image as ImageIcon,
  LayoutTemplate,
  Music,
  Radio,
  RefreshCw,
  Square,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  LOCAL_UPLOAD_QUOTA_LABEL,
  computeLocalStorageUsage,
  formatLocalBytes,
} from "@/lib/localVideos";

const TikTokTemplateStudio = lazy(() =>
  import("@/components/TikTokTemplateStudio").then((m) => ({
    default: m.TikTokTemplateStudio,
  })),
);

type CreateModalMode = null | "record" | "photo" | "live";

export function LocalCreateModal({
  open,
  onOpenChange,
  handle,
  usedBytes = 0,
  onImportMediaFiles,
  onImportAudioFiles,
  onCreateStory,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  handle: string;
  usedBytes?: number;
  onImportMediaFiles: (files: File[]) => Promise<void>;
  onImportAudioFiles: (files: File[]) => Promise<void>;
  onCreateStory: (story: {
    caption: string;
    mediaKind: "video" | "photo";
    dataUrl: string;
  }) => void;
}) {
  const storageUsage = computeLocalStorageUsage(usedBytes);
  const [captureMode, setCaptureMode] = useState<CreateModalMode>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [storyDialogOpen, setStoryDialogOpen] = useState(false);
  const [storyCaption, setStoryCaption] = useState("");
  const [storyPreview, setStoryPreview] = useState<{
    mediaKind: "video" | "photo";
    dataUrl: string;
  } | null>(null);

  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [cameraError, setCameraError] = useState("");

  const previewRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const mediaPickerRef = useRef<HTMLInputElement | null>(null);
  const photoPickerRef = useRef<HTMLInputElement | null>(null);
  const audioPickerRef = useRef<HTMLInputElement | null>(null);
  const storyPickerRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    recorderRef.current = null;
    setRecording(false);
    setElapsedSec(0);
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (previewRef.current) {
      previewRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!captureMode) {
      stopCamera();
      setCameraError("");
      return;
    }
    let active = true;
    const start = async () => {
      setCameraError("");
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera access isn't supported in this browser. Pick a file instead.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode },
          audio: captureMode !== "photo",
        });
        if (!active) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        if (previewRef.current) {
          previewRef.current.srcObject = stream;
          await previewRef.current.play().catch(() => {});
        }
      } catch {
        if (active) {
          setCameraError("Couldn't open the camera. Allow camera permission or pick a file.");
        }
      }
    };
    void start();
    return () => {
      active = false;
      stopCamera();
    };
  }, [captureMode, facingMode]);

  const startRecording = () => {
    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === "undefined") {
      toast.error("Video recording is not supported on this browser");
      return;
    }
    chunksRef.current = [];
    const mimeCandidates = ["video/webm;codecs=vp9,opus", "video/webm", "video/mp4"];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) ?? "";
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "video/webm" });
      chunksRef.current = [];
      if (blob.size > 0) {
        const ext = blob.type.includes("mp4") ? "mp4" : "webm";
        const file = new File([blob], `coolerup-local-${Date.now()}.${ext}`, {
          type: blob.type || "video/webm",
        });
        void onImportMediaFiles([file]).then(() => {
          setCaptureMode(null);
        });
      }
    };
    recorderRef.current = recorder;
    recorder.start(250);
    setRecording(true);
    setElapsedSec(0);
    timerRef.current = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
  };

  const stopRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  };

  const snapPhoto = () => {
    const video = previewRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      toast.error("Camera isn't ready yet");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `photo-${Date.now()}.jpg`, { type: "image/jpeg" });
        void onImportMediaFiles([file]).then(() => {
          setCaptureMode(null);
        });
      },
      "image/jpeg",
      0.92,
    );
  };

  const readFileAsDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(new Error("Couldn't read file"));
      reader.readAsDataURL(file);
    });

  return (
    <>
      <input
        ref={mediaPickerRef}
        type="file"
        accept="video/*,image/*,.mp4,.mov,.webm,.m4v,.jpg,.jpeg,.png,.webp"
        multiple
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length > 0) void onImportMediaFiles(files);
        }}
      />

      <input
        ref={photoPickerRef}
        type="file"
        accept="image/*,.jpg,.jpeg,.png,.webp"
        multiple
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length > 0) void onImportMediaFiles(files);
        }}
      />

      <input
        ref={audioPickerRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg"
        multiple
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length > 0) void onImportAudioFiles(files);
        }}
      />

      <input
        ref={storyPickerRef}
        type="file"
        accept="image/*,.jpg,.jpeg,.png,.webp"
        className="sr-only"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!file) return;
          void readFileAsDataUrl(file).then((dataUrl) => {
            if (dataUrl) setStoryPreview({ mediaKind: "photo", dataUrl });
          });
        }}
      />

      {/* Online-identical Create Menu Sheet */}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="border-white/10 bg-zinc-950 p-5 text-white sm:max-w-md">
          <DialogTitle className="font-display text-xl">Create on this device</DialogTitle>
          <DialogDescription className="text-xs text-white/60">
            Everything stays locally on your device ({LOCAL_UPLOAD_QUOTA_LABEL} local upload
            allowance for everyone).
          </DialogDescription>

          <div
            aria-label="Local mode upload storage"
            className="mt-1 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-white/80">Local storage allowance</span>
              <span className="tabular-nums text-white">
                {formatLocalBytes(storageUsage.usedBytes)} / {LOCAL_UPLOAD_QUOTA_LABEL}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Local upload storage used"
              aria-valuenow={storageUsage.percentUsed}
              aria-valuemin={0}
              aria-valuemax={100}
              className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
            >
              <div
                className={`h-full rounded-full transition-all ${
                  storageUsage.percentUsed >= 95
                    ? "bg-[#fe2c55]"
                    : storageUsage.percentUsed >= 75
                      ? "bg-amber-400"
                      : "bg-emerald-400"
                }`}
                style={{ width: `${storageUsage.percentUsed}%` }}
              />
            </div>
            <p className="mt-1 text-[10px] text-white/55">
              {storageUsage.remainingBytes > 0
                ? `${formatLocalBytes(storageUsage.remainingBytes)} remaining for local uploads`
                : "1 GB limit reached — delete clips or music to upload more"}
            </p>
          </div>

          <div className="mt-2 space-y-2.5">
            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                setCaptureMode("live");
              }}
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-[#fe2c55]/20 text-[#fe2c55]">
                <Radio />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Local LIVE studio
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Preview camera &amp; save live clips locally
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                setCaptureMode("record");
              }}
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white">
                <Camera />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Record a video
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Capture a short moment
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                setCaptureMode("photo");
              }}
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white">
                <ImageIcon />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Take or pick a photo
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Add a photo post to your device feed
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                mediaPickerRef.current?.click();
              }}
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white">
                <Video />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Upload a video
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Choose videos or photos (up to {LOCAL_UPLOAD_QUOTA_LABEL})
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                setTemplateOpen(true);
              }}
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-[#25f4ee] via-[#2563EB] to-[#fe2c55] text-white">
                <LayoutTemplate />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Templates
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Use beat-sync templates or create your own
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                setStoryDialogOpen(true);
              }}
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-[#fe2c55] to-pink-500 text-white">
                <ImageIcon />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Add to story
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  24h local story visible in Inbox
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                audioPickerRef.current?.click();
              }}
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white">
                <Music />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Add music or sound
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Import MP3, WAV or M4A to play with clips
                </span>
              </span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Camera Recorder / Photo Snap / Local LIVE Studio */}
      <Dialog open={captureMode !== null} onOpenChange={(next) => !next && setCaptureMode(null)}>
        <DialogContent className="block h-[100dvh] w-screen max-w-none overflow-hidden border-0 bg-black p-0 text-white sm:h-[100dvh] sm:w-screen sm:max-w-none sm:rounded-none [&>button:last-child]:hidden">
          <DialogTitle className="sr-only">
            {captureMode === "photo"
              ? "Take a photo"
              : captureMode === "live"
                ? "Local LIVE studio"
                : "Record a video"}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Capture video or photos directly to your device library.
          </DialogDescription>

          <div className="relative flex h-full w-full flex-col bg-black">
            <video
              ref={previewRef}
              muted
              playsInline
              autoPlay
              className="h-full w-full object-cover"
            />

            {/* Top controls */}
            <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent p-4 pt-[max(1rem,env(safe-area-inset-top))]">
              <button
                type="button"
                aria-label="Close camera"
                onClick={() => setCaptureMode(null)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur"
              >
                <X className="size-5" />
              </button>

              {captureMode === "live" && (
                <div className="flex items-center gap-2 rounded-full bg-[#fe2c55] px-3.5 py-1 text-xs font-bold uppercase tracking-wide text-white">
                  <span>LOCAL LIVE</span>
                  {recording && (
                    <span className="tabular-nums">
                      · {Math.floor(elapsedSec / 60)}:{String(elapsedSec % 60).padStart(2, "0")}
                    </span>
                  )}
                </div>
              )}

              {captureMode === "record" && recording && (
                <div className="rounded-full bg-[#fe2c55] px-3 py-1 text-xs font-bold tabular-nums text-white">
                  {Math.floor(elapsedSec / 60)}:{String(elapsedSec % 60).padStart(2, "0")}
                </div>
              )}

              <button
                type="button"
                aria-label="Flip camera"
                onClick={() => setFacingMode((m) => (m === "user" ? "environment" : "user"))}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur"
              >
                <RefreshCw className="size-5" />
              </button>
            </div>

            {cameraError && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-black/85 px-6 text-center">
                <p className="max-w-xs text-sm text-white/80">{cameraError}</p>
                <Button
                  type="button"
                  onClick={() => {
                    setCaptureMode(null);
                    if (captureMode === "photo") photoPickerRef.current?.click();
                    else mediaPickerRef.current?.click();
                  }}
                  className="rounded-full bg-white text-black hover:bg-white/90"
                >
                  Choose file from device
                </Button>
              </div>
            )}

            {/* Bottom shutter controls */}
            {!cameraError && (
              <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-center gap-6 bg-gradient-to-t from-black/80 to-transparent px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-10">
                {captureMode === "photo" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setCaptureMode(null);
                        photoPickerRef.current?.click();
                      }}
                      className="rounded-full bg-white/15 px-4 py-2 text-xs font-semibold text-white backdrop-blur"
                    >
                      Pick photo
                    </button>
                    <button
                      type="button"
                      aria-label="Take photo"
                      onClick={snapPhoto}
                      className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-white/25 transition active:scale-95"
                    >
                      <span className="h-14 w-14 rounded-full bg-white" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    aria-label={recording ? "Stop recording" : "Start recording"}
                    onClick={recording ? stopRecording : startRecording}
                    className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-black/30 transition active:scale-95"
                  >
                    {recording ? (
                      <Square className="size-8 fill-[#fe2c55] text-[#fe2c55]" />
                    ) : (
                      <span className="h-14 w-14 rounded-full bg-[#fe2c55]" />
                    )}
                  </button>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Add Local Story Dialog */}
      <Dialog
        open={storyDialogOpen}
        onOpenChange={(next) => {
          setStoryDialogOpen(next);
          if (!next) {
            setStoryCaption("");
            setStoryPreview(null);
          }
        }}
      >
        <DialogContent className="border-white/15 bg-zinc-950 text-white sm:max-w-md">
          <DialogTitle className="font-display text-lg">Add to local story</DialogTitle>
          <DialogDescription className="text-xs text-white/60">
            Appears in your Inbox Stories Tray for 24 hours on this device.
          </DialogDescription>

          <div className="space-y-4">
            {storyPreview ? (
              <div className="relative aspect-[9/16] max-h-72 w-full overflow-hidden rounded-2xl bg-black">
                <img
                  src={storyPreview.dataUrl}
                  alt="Story preview"
                  className="h-full w-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setStoryPreview(null)}
                  className="absolute right-2 top-2 rounded-full bg-black/70 px-3 py-1 text-xs font-semibold text-white"
                >
                  Change photo
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => storyPickerRef.current?.click()}
                className="flex h-44 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/20 bg-white/[0.03] text-sm text-white/75 hover:bg-white/[0.06]"
              >
                <ImageIcon className="size-8 text-white/60" />
                <span>Choose a photo for your story</span>
              </button>
            )}

            <input
              type="text"
              value={storyCaption}
              onChange={(e) => setStoryCaption(e.target.value.slice(0, 120))}
              placeholder="Add a caption…"
              className="w-full rounded-xl border border-white/15 bg-black px-3 py-2.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/40"
            />

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setStoryDialogOpen(false)}
                className="text-white/75"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={!storyPreview}
                onClick={() => {
                  if (!storyPreview) return;
                  onCreateStory({
                    caption: storyCaption.trim(),
                    mediaKind: storyPreview.mediaKind,
                    dataUrl: storyPreview.dataUrl,
                  });
                  setStoryDialogOpen(false);
                  setStoryCaption("");
                  setStoryPreview(null);
                }}
                className="bg-white text-black hover:bg-white/90"
              >
                Post story
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Online Template Studio working 100% locally */}
      {templateOpen && (
        <Suspense fallback={null}>
          <TikTokTemplateStudio
            open={templateOpen}
            onClose={() => setTemplateOpen(false)}
            authorHandle={handle}
            onExported={(exportedFile) => {
              setTemplateOpen(false);
              void onImportMediaFiles([exportedFile]);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
