import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, ImagePlus, Loader2, Lock, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { planById, useQualityEntitlement, type Plan } from "@/lib/subscriptions";

const PaymentSheet = lazy(() =>
  import("@/components/PaymentSheet").then((m) => ({ default: m.PaymentSheet })),
);
import {
  FULL_VIDEO_CATEGORIES,
  MAX_FULL_VIDEO_SECONDS,
  STORAGE_PREFIX,
  captureThumbnail,
  createFullVideo,
  finalizeFullVideo,
  formatDuration,
  fullVideoObjectPath,
  markFullVideoFailed,
  probeVideo,
  uploadFullVideoFiles,
  type UploadProgress,
} from "@/lib/fullVideos";
import { clearPendingVideo, registerPendingVideo } from "@/lib/pendingUploads";
import { PaidVideoFields, paidSelectionInvalid } from "@/components/PaidVideoFields";
import { MatureVideoFields } from "@/components/MatureVideoFields";
import { PrivateVideoFields } from "@/components/PrivateVideoFields";
import { TikTokPostFields } from "@/components/TikTokPostFields";
import { CreatorAdPicker } from "@/components/CreatorAdPicker";
import { uploadCreatorAd } from "@/lib/creatorVideoAds";
import {
  publishVideoToTikTok,
  useTikTokAccount,
  type LinkedTikTok,
  type TikTokPrivacy,
} from "@/lib/tiktokLink";
import {
  UPLOAD_QUALITY_OPTIONS,
  cancelCompression,
  compressVideoToResolution,
  compressionHint,
  shouldCompressForPreset,
  type UploadQualityPreset,
} from "@/lib/videoCompression";
import { detectUploadVideoSource } from "@/lib/videoSource";

export const Route = createFileRoute("/upload-full")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Upload a full video — Coolerup" },
      {
        name: "description",
        content:
          "Upload full-length videos up to 60 minutes to Coolerup — title, description, thumbnail, category and tags.",
      },
      { property: "og:title", content: "Upload a full video — Coolerup" },
      {
        property: "og:description",
        content: "Post full-length videos on Coolerup with an optional creator video ad.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: UploadFullPage,
});

type Stage = "idle" | "probing" | "compressing" | "uploading" | "saving" | "done";

/** "10 min" / "45 sec" — the length label used in the upload status line. */
function lengthLabel(seconds: number): string {
  if (seconds >= 60) return `${Math.max(1, Math.round(seconds / 60))} min`;
  return `${Math.max(1, Math.round(seconds))} sec`;
}

/** "3.4 MB/s" — throughput, so a slow upload is visibly slow, not stuck. */
function formatSpeed(bytesPerSecond: number): string {
  const mb = bytesPerSecond / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB/s`;
  return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

/** "about 4 min left" */
function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "estimating…";
  if (seconds < 5) return "almost done";
  if (seconds < 60) return `about ${Math.round(seconds)}s left`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `about ${mins} min left`;
  return `about ${(mins / 60).toFixed(1)} h left`;
}

function UploadFullPage() {
  const auth = useAuth();
  const navigate = useNavigate();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const thumbInputRef = useRef<HTMLInputElement | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string>("");
  const [duration, setDuration] = useState(0);
  const [thumbBlob, setThumbBlob] = useState<Blob | null>(null);
  const [thumbPreview, setThumbPreview] = useState<string>("");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string>("Music");
  const [tagInput, setTagInput] = useState("");
  const [tags, setTags] = useState<string[]>([]);

  const [stage, setStage] = useState<Stage>("idle");
  const [progress, setProgress] = useState(0);
  const [speed, setSpeed] = useState<UploadProgress | null>(null);
  const [uploaded, setUploaded] = useState(false);
  const [publishing, setPublishing] = useState(false);
  // Paid videos: OFF by default, so publishing is unchanged unless turned on.
  const [isPaid, setIsPaid] = useState(false);
  const [priceCents, setPriceCents] = useState<number | null>(null);
  // 18+ Mature: OFF by default. Only the creator can mark their own video.
  const [isMature, setIsMature] = useState(false);
  // Private: OFF by default. Hides this one long-form video from everyone but
  // its owner; the account-wide switch in Settings is separate.
  const [isPrivate, setIsPrivate] = useState(false);
  const [alsoPostToTikTok, setAlsoPostToTikTok] = useState(false);
  const [tiktokPrivacy, setTiktokPrivacy] = useState<TikTokPrivacy>("PUBLIC_TO_EVERYONE");
  const [linkedOverride, setLinkedOverride] = useState<LinkedTikTok | null>(null);
  const tiktok = useTikTokAccount(!!auth.user);
  const activeTikTok = linkedOverride ?? tiktok.account;
  const [adFile, setAdFile] = useState<File | null>(null);
  const [adProgress, setAdProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const qualityEntitlement = useQualityEntitlement(auth.handle);
  const [upgradePlan, setUpgradePlan] = useState<Plan | null>(null);
  /** Preferred upload resolution — defaults to Original, or 4K/8K when unlocked. */
  const [uploadQuality, setUploadQuality] = useState<UploadQualityPreset>("original");
  /** Re-encode progress, shown before the bytes start moving. */
  const [compProgress, setCompProgress] = useState(0);
  const [compStage, setCompStage] = useState("");
  /** True while a large file is being compressed (drives the skip button). */
  const [compressing, setCompressing] = useState(false);
  /** The file as picked, kept so the compression hint can show its size. */
  const [sourceFile, setSourceFile] = useState<File | null>(null);

  /**
   * Guards the whole pick → probe → compress → upload chain. Bumped when the
   * user removes the file, so a compression that finishes after that can't
   * resurrect the old file.
   */
  const flowRef = useRef(0);

  /**
   * The upload starts the moment a file is picked, not when Publish is hit, so
   * the bytes are already moving while the user types a title. `token` guards
   * against a stale upload from a file the user has since replaced.
   */
  const uploadRef = useRef<{
    token: number;
    promise: Promise<{ videoUrl: string; thumbnailUrl: string | null }>;
  } | null>(null);
  const tokenRef = useRef(0);
  /** Storage path reserved when the file was picked, so the row can point at it. */
  const videoPathRef = useRef<string>("");
  const [videoPath, setVideoPath] = useState("");
  /** Required: where the creator says the video came from. Nothing is preselected. */

  // Release object URLs when they are replaced or the page unmounts.
  useEffect(
    () => () => {
      if (videoPreview) URL.revokeObjectURL(videoPreview);
    },
    [videoPreview],
  );
  useEffect(
    () => () => {
      if (thumbPreview) URL.revokeObjectURL(thumbPreview);
    },
    [thumbPreview],
  );

  /** Actions that must not be interrupted (reading the file, writing the row). */
  const busy = stage === "probing" || stage === "compressing" || stage === "saving";
  /** The bytes are moving, but the form stays usable and Publish stays live. */
  const uploading = stage === "uploading";

  // A long upload (or a long 720p re-encode) lives in this tab. Closing it
  // kills the work, so warn before that happens rather than letting a
  // 15-minute file die silently.
  useEffect(() => {
    if (!uploading && stage !== "compressing") return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading, stage]);

  /**
   * Kick off the upload in the background. Resolves with the storage refs, and
   * drives the progress bar as bytes land. Safe to call repeatedly — each call
   * bumps the token so an older in-flight upload can't clobber the newer one.
   */
  function beginUpload(next: File, seconds: number) {
    if (!auth.user) {
      return Promise.reject(new Error("Sign in to upload a video."));
    }
    const token = ++tokenRef.current;
    setStage("uploading");
    setProgress(0);
    setUploaded(false);
    setError(null);

    const promise = (async () => {
      // Grab the poster frame *alongside* the upload, not before it. Waiting on
      // a decode before sending the first byte delayed every upload by a
      // noticeable beat — and for an exotic codec it could stall it entirely.
      const thumbPromise: Promise<Blob | null> = captureThumbnail(
        next,
        Math.min(1, seconds / 2),
      ).catch(() => null);

      void thumbPromise.then((thumb) => {
        if (!thumb || token !== tokenRef.current) return;
        setThumbBlob(thumb);
        setThumbPreview(URL.createObjectURL(thumb));
      });

      const result = await uploadFullVideoFiles(
        next,
        await thumbPromise,
        auth.user!.id,
        (percent, info) => {
          if (token !== tokenRef.current) return;
          setProgress(percent);
          if (info) setSpeed(info);
        },
        {
          ...(videoPathRef.current ? { videoPath: videoPathRef.current } : {}),
        },
      );
      if (token === tokenRef.current) {
        setProgress(100);
        setUploaded(true);
        setSpeed(null);
        setStage("idle");
      }
      return result;
    })();

    // Surface a background failure immediately rather than at Publish time.
    promise.catch((err) => {
      if (token !== tokenRef.current) return;
      uploadRef.current = null;
      setStage("idle");
      setProgress(0);
      setError(err instanceof Error ? err.message : "Upload failed. Try again.");
    });

    uploadRef.current = { token, promise };
    return promise;
  }

  async function handleFile(next: File) {
    const flow = ++flowRef.current;
    setError(null);
    setStage("probing");
    setCompProgress(0);
    setCompStage("");
    setCompressing(false);
    setSourceFile(next);
    try {
      const meta = await probeVideo(next);
      if (flow !== flowRef.current) return;
      if (!Number.isFinite(meta.duration) || meta.duration <= 0) {
        throw new Error("We couldn't read that video. Try a different file.");
      }
      if (meta.duration > MAX_FULL_VIDEO_SECONDS + 1) {
        throw new Error(
          `That video is ${formatDuration(Math.round(meta.duration))}. Full videos can be up to 60 minutes.`,
        );
      }
      const seconds = Math.round(meta.duration);
      // Reserve the destination now: the row is inserted before the upload
      // finishes, so both sides must agree on where the object will live.
      const reserved = fullVideoObjectPath(auth.user?.id ?? "anon", next.name);
      videoPathRef.current = reserved;
      setVideoPath(reserved);
      setDuration(seconds);
      setVideoPreview(URL.createObjectURL(next));
      if (!title) {
        setTitle(
          next.name
            .replace(/\.[^.]+$/, "")
            .replace(/[_-]+/g, " ")
            .slice(0, 100),
        );
      }

      // ---- Preserve 4K/8K Original by default, or encode to the selected preset ----
      let toUpload = next;
      if (uploadQuality !== "original" && shouldCompressForPreset(next, seconds, uploadQuality)) {
        setStage("compressing");
        setCompressing(true);
        setCompProgress(0);
        setCompStage("Preparing");
        const compressed = await compressVideoToResolution(
          next,
          seconds,
          uploadQuality,
          ({ percent, stage }) => {
            if (flow !== flowRef.current) return;
            setCompProgress(percent);
            setCompStage(stage);
          },
        );
        if (flow !== flowRef.current) return;
        setCompressing(false);
        if (compressed) {
          toUpload = compressed;
          const before = (next.size / (1024 * 1024)).toFixed(0);
          const after = (compressed.size / (1024 * 1024)).toFixed(0);
          toast.success(
            `Prepared ${uploadQuality.toUpperCase()} — ${before} MB → ${after} MB. Uploading now.`,
          );
        } else {
          toast.message("Couldn't re-encode this one — uploading the original instead.", {
            duration: 8_000,
          });
        }
      }

      if (flow !== flowRef.current) return;
      setFile(toUpload);
      // Start pushing bytes now — the user still has a form to fill in.
      void beginUpload(toUpload, seconds).catch(() => {});
    } catch (err) {
      if (flow !== flowRef.current) return;
      setFile(null);
      setVideoPreview("");
      setDuration(0);
      setCompressing(false);
      setStage("idle");
      setError(err instanceof Error ? err.message : "That file could not be read.");
    }
  }

  /** Give up on the re-encode and send the original file instead. */
  function skipCompression() {
    if (!compressing) return;
    cancelCompression();
    setCompressing(false);
    setCompStage("");
    setCompProgress(0);
    toast.message("Skipped compression — uploading the original file.");
  }

  async function handleThumb(next: File) {
    if (!next.type.startsWith("image/")) {
      toast.error("Pick an image file for the thumbnail.");
      return;
    }
    setThumbBlob(next);
    setThumbPreview(URL.createObjectURL(next));
  }

  function addTag(raw: string) {
    const clean = raw.replace(/^#/, "").trim().slice(0, 24);
    if (!clean) return;
    setTags((prev) =>
      prev.some((t) => t.toLowerCase() === clean.toLowerCase()) || prev.length >= 8
        ? prev
        : [...prev, clean],
    );
    setTagInput("");
  }

  async function submit() {
    if (publishing) return;
    if (!auth.user) {
      toast.error("Sign in to upload a video.");
      return;
    }
    if (!file) {
      setError("Choose a video file first.");
      return;
    }
    if (title.trim().length < 3) {
      setError("Give your video a title of at least 3 characters.");
      return;
    }
    if (paidSelectionInvalid(isPaid, priceCents)) {
      setError("Pick a price between $0.50 and $1,000 for your paid video.");
      return;
    }

    setError(null);
    setPublishing(true);
    try {
      // Publish *first*, upload second. The row goes in immediately so the
      // video is visible in the grid and playable from local disk within a
      // second, while the bytes keep moving in the background.
      setStage("saving");
      const videoSource = await detectUploadVideoSource(file);
      const adVideoUrl = adFile ? await uploadCreatorAd(adFile, auth.user.id, setAdProgress) : null;
      const created = await createFullVideo({
        userId: auth.user.id,
        username: auth.handle ?? auth.name ?? "coolerup",
        title,
        description,
        category,
        tags,
        duration,
        // Reserved up front so the row and the eventual object agree.
        videoUrl: `${STORAGE_PREFIX}${videoPath}`,
        thumbnailUrl: null,
        status: "processing",
        // Lets the watch page detect an upload that finished but never got
        // flipped to `ready` (e.g. the tab closed right at the end).
        expectedBytes: file.size,
        isPaid,
        priceCents,
        isMature,
        isPrivate,
        source: videoSource,
        adVideoUrl,
      });

      // Let the watch page read straight off the user's disk until the real
      // object exists.
      registerPendingVideo(created.id, file, thumbPreview || null);

      const crossPost = alsoPostToTikTok && Boolean(activeTikTok);
      const privacyForTikTok = tiktokPrivacy;
      const tiktokText = [title.trim(), description.trim()].filter(Boolean).join("\n\n");
      const pending = uploadRef.current?.promise ?? beginUpload(file, duration);
      void pending
        .then(async ({ videoUrl, thumbnailUrl }) => {
          await finalizeFullVideo(created.id, { videoUrl, thumbnailUrl });
          clearPendingVideo(created.id);
          if (crossPost) {
            try {
              const result = await publishVideoToTikTok({
                videoId: created.id,
                source: "full_videos",
                caption: tiktokText,
                privacyLevel: privacyForTikTok,
              });
              toast.success(result.message);
            } catch (error) {
              toast.error(
                error instanceof Error
                  ? `Saved to Coolerup, but TikTok failed: ${error.message}`
                  : "Saved to Coolerup, but the TikTok post failed.",
              );
            }
          }
        })
        .catch((err) => {
          // Don't leave the row stuck on `processing` forever — that is a
          // video nobody can watch and the owner cannot remove. Mark it
          // `failed` so the watch page can offer a retry.
          const reason =
            err instanceof Error ? err.message : "The upload did not finish. Try again.";
          void markFullVideoFailed(created.id, reason).catch(() => {
            /* best effort — the toast below still tells the user */
          });
          toast.error(reason, { duration: 12_000 });
        });

      toast.success("Published — uploading in the background.");
      navigate({ to: "/watch/$id", params: { id: created.id } });
    } catch (err) {
      setStage("idle");
      setError(
        err instanceof Error ? err.message : "Upload failed. Check your connection and try again.",
      );
    } finally {
      setPublishing(false);
      setAdProgress(null);
    }
  }

  if (!auth.ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background pb-24 text-foreground">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <Link
          to="/videos"
          className="flex size-9 items-center justify-center rounded-full hover:bg-muted"
          aria-label="Back to videos"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="text-base font-bold">Upload a full video</h1>
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-5">
        {!auth.user && (
          <div className="rounded-xl border border-border bg-card p-4 text-sm">
            You need an account to upload.{" "}
            <button
              type="button"
              onClick={() => void auth.signIn()}
              className="font-semibold text-primary underline"
            >
              Sign in
            </button>
          </div>
        )}

        {/* Step 1 — the file */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Video</h2>
            <span className="text-xs text-muted-foreground">Up to 8K &amp; 60 minutes</span>
          </div>

          {!file && (
            <div className="space-y-1.5 rounded-xl border border-border bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">Upload quality</span>
                <span className="text-[11px] text-muted-foreground">
                  {UPLOAD_QUALITY_OPTIONS.find((o) => o.id === uploadQuality)?.hint}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Upload quality">
                {UPLOAD_QUALITY_OPTIONS.map((opt) => {
                  const locked =
                    (opt.id === "8k" && !qualityEntitlement.has8k) ||
                    (opt.id === "4k" && !qualityEntitlement.has4k);
                  const active = !locked && uploadQuality === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={busy}
                      onClick={() => {
                        if (locked) {
                          const target = planById(opt.id);
                          if (target) setUpgradePlan(target);
                          else
                            toast.info(
                              opt.id === "8k"
                                ? "8K Ultra HD is $2.99/mo in Subscriptions."
                                : "4K Ultra HD is $1.99/mo in Subscriptions.",
                            );
                          return;
                        }
                        setUploadQuality(opt.id);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                        active
                          ? "bg-foreground text-background"
                          : "border border-border bg-background hover:bg-muted"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {locked && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-500">
                          <Lock className="size-3" />
                          {opt.id === "8k" ? "$2.99/mo" : "$1.99/mo"}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {file ? (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <video
                src={videoPreview}
                controls
                playsInline
                className="aspect-video w-full bg-black"
              />
              <div className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{file.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDuration(duration)} · {(file.size / (1024 * 1024)).toFixed(1)} MB
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    // Invalidate any in-flight upload so its progress and
                    // result can't land on the next file the user picks.
                    flowRef.current += 1;
                    cancelCompression();
                    tokenRef.current += 1;
                    uploadRef.current = null;
                    videoPathRef.current = "";
                    setVideoPath("");
                    setFile(null);
                    setVideoPreview("");
                    setThumbBlob(null);
                    setThumbPreview("");
                    setDuration(0);
                    setProgress(0);
                    setCompProgress(0);
                    setCompStage("");
                    setCompressing(false);
                    setUploaded(false);
                    setStage("idle");
                  }}
                >
                  <X className="mr-1 size-4" /> Remove
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-card px-4 py-12 text-center transition hover:border-primary/60 hover:bg-muted/40 disabled:opacity-60"
            >
              {stage === "probing" || stage === "compressing" ? (
                <Loader2 className="size-8 animate-spin text-muted-foreground" />
              ) : (
                <Upload className="size-8 text-muted-foreground" />
              )}
              <span className="text-sm font-semibold">
                {stage === "probing"
                  ? "Reading video…"
                  : stage === "compressing"
                    ? `Encoding ${uploadQuality.toUpperCase()} — ${Math.round(compProgress)}%`
                    : "Select a video to upload"}
              </span>
              <span className="text-xs text-muted-foreground">
                {stage === "compressing"
                  ? `${compStage || "Working"} · preparing your upload`
                  : "MP4, MOV or WebM · up to 4K & 8K · horizontal or vertical · max 60 minutes"}
              </span>
            </button>
          )}

          {stage === "compressing" && (
            <div className="space-y-2 rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">
                  Encoding {uploadQuality.toUpperCase()} — {Math.round(compProgress)}%
                </span>
                <span className="tabular-nums text-xs text-muted-foreground">
                  {compStage || "Working"}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300"
                  style={{ width: `${compProgress}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] text-muted-foreground">
                  {sourceFile
                    ? compressionHint(sourceFile, uploadQuality)
                    : "Optimizing resolution before upload."}{" "}
                  Keep this tab open.
                </p>
                <Button type="button" variant="ghost" size="sm" onClick={skipCompression}>
                  Skip
                </Button>
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              const next = e.target.files?.[0];
              e.target.value = "";
              if (next) void handleFile(next);
            }}
          />
        </section>

        {/* Step 2 — details */}
        <section className="space-y-4">
          <h2 className="text-sm font-semibold">Details</h2>

          <div className="space-y-1.5">
            <label htmlFor="title" className="text-xs font-medium text-muted-foreground">
              Title <span className="text-destructive">*</span>
            </label>
            <Input
              id="title"
              value={title}
              maxLength={100}
              placeholder="An interesting title"
              onChange={(e) => setTitle(e.target.value)}
            />
            <p className="text-right text-[11px] text-muted-foreground">{title.length}/100</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="description" className="text-xs font-medium text-muted-foreground">
              Description
            </label>
            <Textarea
              id="description"
              value={description}
              maxLength={5000}
              rows={5}
              placeholder="Tell viewers about your video"
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">Thumbnail</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => thumbInputRef.current?.click()}
                className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-lg border border-border bg-muted"
              >
                {thumbPreview ? (
                  <img
                    src={thumbPreview}
                    alt="Thumbnail preview"
                    className="size-full object-cover"
                  />
                ) : (
                  <span className="flex size-full flex-col items-center justify-center gap-1 text-muted-foreground">
                    <ImagePlus className="size-5" />
                    <span className="text-[11px]">Add</span>
                  </span>
                )}
              </button>
              <div className="text-xs text-muted-foreground">
                <p>We grab a frame automatically — upload your own to replace it.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => thumbInputRef.current?.click()}
                >
                  Change thumbnail
                </Button>
              </div>
            </div>
            <input
              ref={thumbInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const next = e.target.files?.[0];
                e.target.value = "";
                if (next) void handleThumb(next);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">Category</span>
            <div className="flex flex-wrap gap-2">
              {FULL_VIDEO_CATEGORIES.filter((c) => c !== "All").map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  className={
                    category === c
                      ? "rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background"
                      : "rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted"
                  }
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="tags" className="text-xs font-medium text-muted-foreground">
              Tags
            </label>
            <Input
              id="tags"
              value={tagInput}
              placeholder="Type a tag and press Enter"
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addTag(tagInput);
                }
              }}
              onBlur={() => addTag(tagInput)}
            />
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs"
                  >
                    #{t}
                    <button
                      type="button"
                      aria-label={`Remove tag ${t}`}
                      onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">Up to 8 tags.</p>
          </div>
        </section>

        {error && (
          <p
            role="alert"
            className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <MatureVideoFields enabled={isMature} onEnabledChange={setIsMature} />
        <PrivateVideoFields enabled={isPrivate} onEnabledChange={setIsPrivate} />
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
        <CreatorAdPicker
          file={adFile}
          onChange={setAdFile}
          disabled={publishing}
          progress={adProgress}
        />
        <PaidVideoFields
          enabled={isPaid}
          onEnabledChange={setIsPaid}
          priceCents={priceCents}
          onPriceCentsChange={setPriceCents}
        />

        {(uploading || stage === "saving" || stage === "done" || uploaded) && (
          <div className="space-y-2 rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">
                {stage === "saving"
                  ? "Finishing up…"
                  : stage === "done" || uploaded
                    ? "Video uploaded — ready to publish"
                    : `Uploading ${lengthLabel(duration)} video — ${Math.round(progress)}% — don't close`}
              </span>
              {stage === "done" || uploaded ? (
                <CheckCircle2 className="size-4 text-emerald-500" />
              ) : (
                <span className="tabular-nums text-xs text-muted-foreground">
                  {Math.round(progress)}%
                </span>
              )}
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{
                  width: `${stage === "saving" || stage === "done" || uploaded ? 100 : progress}%`,
                }}
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {uploaded
                ? "Bytes are in storage. Fill in the details and hit Publish."
                : speed && speed.bytesPerSecond > 0
                  ? `${formatSpeed(speed.bytesPerSecond)} · ${formatEta(speed.etaSeconds)} · keep this tab open`
                  : "Uploading in the background — keep this tab open while it finishes."}
            </p>
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" asChild disabled={busy}>
            <Link to="/videos">Cancel</Link>
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={
              publishing || stage === "probing" || stage === "saving" || !file || !auth.user
            }
            className="create-pink"
          >
            {publishing || stage === "saving" ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <Upload className="mr-2 size-4" />
            )}
            {publishing || stage === "saving"
              ? "Publishing…"
              : uploading
                ? `Publish (${Math.round(progress)}%)`
                : "Publish"}
          </Button>
        </div>
      </div>
      {upgradePlan && (
        <Suspense fallback={null}>
          <PaymentSheet
            plan={upgradePlan}
            billing="monthly"
            handle={auth.handle}
            userId={auth.user?.id}
            sub={qualityEntitlement.sub}
            onClose={() => setUpgradePlan(null)}
            onSignIn={auth.signIn}
          />
        </Suspense>
      )}
    </div>
  );
}
