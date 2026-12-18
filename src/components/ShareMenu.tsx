import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CircleFadingPlus,
  Download,
  Flag,
  Gauge,
  Link2,
  Lock,
  Pencil,
  Repeat2,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { safeCopyText } from "@/lib/browserSafe";
import { closeBottomSheetOverlay, openBottomSheetOverlay } from "@/lib/commentsOverlay";
import { deleteVideo, formatCount, resolveVideoUrl, type Video } from "@/lib/loop";
import { publicUrl } from "@/lib/siteIdentity";
import { validatePostForStory } from "@/lib/stories";
import { formatBytes, getSaved, removeOffline, saveOffline } from "@/lib/offline";
import { useOfflineUnlocked } from "@/lib/subscriptions";
import { OfflinePaywallDialog } from "@/components/OfflinePaywallDialog";
import { EditVideoDialog } from "@/components/EditVideoDialog";
import { ShareToStoryDialog } from "@/components/ShareToStoryDialog";
import { DownloadingOverlay } from "@/components/DownloadingOverlay";
import {
  downloadExtension,
  prepareWatermarkedFile,
  resolveSavedExternalWatermark,
  saveFileToDisk,
  watermarkCause,
} from "@/lib/watermark";

export function ShareMenu({
  video,
  onClose,
  onShared,
  onDeleted,
  qualityLabel,
  onOpenQuality,
  onReport,
  onEdited,
  reposted,
  repostCount,
  onToggleRepost,
  muted,
  onToggleMute,
}: {
  video: Video;
  onClose: () => void;
  onShared: () => void;
  onDeleted?: () => void;
  qualityLabel?: string;
  onOpenQuality?: () => void;
  /** Opens the report flow. Report lives here now instead of on the action rail. */
  onReport?: (() => void) | undefined;
  /** Patch the card in place after the owner edits the clip or its details. */
  onEdited?:
    | ((next: {
        caption: string;
        username?: string;
        sound_id?: string | null;
        sound_name?: string | null;
        is_paid?: boolean;
        price_cents?: number | null;
        kid_safe?: boolean;
        kid_age_group?: string;
        video_url?: string;
      }) => void)
    | undefined;
  /** Has the signed-in viewer already reposted this video? */
  reposted?: boolean;
  /** Total reposts, shown next to the label. */
  repostCount?: number;
  /** Repost / un-repost. Omitted where reposting isn't wired up for this surface. */
  onToggleRepost?: (() => void) | undefined;
  /** Current mute state of the video/feed. */
  muted?: boolean;
  /** Toggle mute/unmute for the video/feed. */
  onToggleMute?: (() => void) | undefined;
}) {
  const [savedSize, setSavedSize] = useState<number | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const auth = useAuth();
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [storyComposerOpen, setStoryComposerOpen] = useState(false);
  // Offline mode is a paid feature — no trial, no downloads without a plan.
  const offlineUnlocked = useOfflineUnlocked(auth.handle);
  const isOwner = !!auth.user && !!auth.handle && auth.handle === video.username;
  const storyEligibility = validatePostForStory(video);
  const url =
    typeof window !== "undefined" && window.location?.origin
      ? `${window.location.origin}/v/${encodeURIComponent(video.id)}`
      : publicUrl(`/v/${encodeURIComponent(video.id)}`);

  useEffect(() => {
    getSaved(video.id)
      .then((s) => setSavedSize(s?.size ?? null))
      .catch(() => {});
  }, [video.id]);

  const save = async () => {
    // Paid subscribers only — nothing is downloaded for anyone else.
    if (!offlineUnlocked) {
      setPaywallOpen(true);
      return;
    }
    setProgress(0);
    try {
      const size = await saveOffline(video, setProgress);
      setSavedSize(size);
      toast.success("Saved for offline viewing");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Couldn't save this video. Check your connection.",
      );
    } finally {
      setProgress(null);
    }
  };

  const remove = async () => {
    await removeOffline(video.id);
    setSavedSize(null);
    toast.success("Removed from offline");
  };

  const deleteMine = async () => {
    if (!window.confirm("Delete this video? This can't be undone.")) return;
    try {
      await deleteVideo(video);
      toast.success("Video deleted");
      onDeleted?.();
      onClose();
    } catch {
      toast.error("Couldn't delete this video.");
    }
  };

  const download = async () => {
    if (downloading) return;
    if (!isOwner && video.user_id) {
      const { settingsFor } = await import("@/lib/accountSettings");
      const owner = (await settingsFor([video.user_id])).get(video.user_id);
      if (owner?.["allow-download"] === "false") {
        toast.error("This creator turned off downloads for their videos.");
        return;
      }
    }
    setDownloading(true);
    try {
      const src = await resolveVideoUrl(video.video_url);
      if (!src) throw new Error("No video URL");
      const resp = await fetch(src);
      if (!resp.ok) throw new Error("Network response was not ok");
      const blob = await resp.blob();
      const ext = downloadExtension(src, blob);
      const filename = `${video.id}.${ext}`;

      // 5-step download check: original_source -> external video_url -> has_external_watermark -> owner -> 1 mark.
      const file = await prepareWatermarkedFile({
        blob,
        username: video.poster_username ?? video.username,
        filename,
        hasExternalWatermark: resolveSavedExternalWatermark(video),
        originalSource: video.original_source,
        videoUrl: video.video_url,
        resolvedUrl: src,
        sourceUrl: video.source_url,
        sourceProvider: video.source_provider,
        isTiktok: video.is_tiktok,
        tiktokId: video.tiktok_id,
        ownerUserId: video.user_id,
        viewerUserId: auth.user?.id,
        viewerHandle: auth.handle,
      });

      // On phones, the share sheet is the way to save to the camera roll / Files.
      const isTouch =
        typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
      if (isTouch && navigator.canShare?.({ files: [file] })) {
        try {
          setDownloading(false);
          await navigator.share({ files: [file] });
          toast.success("Saved to camera roll", { duration: 2000 });
          onShared();
          return;
        } catch (e) {
          if (e instanceof Error && e.name === "AbortError") {
            return;
          }
        }
      }

      saveFileToDisk(file);
      setDownloading(false);
      toast.success("Saved to camera roll", { duration: 2000 });
      onShared();
    } catch (err) {
      console.error("Download failed:", watermarkCause(err) || err);
      setDownloading(false);
      toast.error("Couldn't download. Try again.");
    } finally {
      setDownloading(false);
    }
  };

  const openStoryComposer = () => {
    if (!storyEligibility.ok) {
      toast.error(storyEligibility.reason);
      return;
    }
    if (!auth.user) {
      toast.error("Sign in to share to your story");
      void auth.signIn();
      return;
    }
    setStoryComposerOpen(true);
  };

  // Bottom-sheet registration so the mobile bottom nav hides while the sheet is
  // up (same store Comments and Quality use).
  useEffect(() => {
    openBottomSheetOverlay();
    return () => closeBottomSheetOverlay();
  }, []);

  const circle =
    "flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-white/10 text-white";
  const tile = "flex w-full min-w-0 flex-col items-center justify-start gap-2 text-center";
  const label = "min-h-[2rem] w-full text-center text-xs leading-tight text-white/80";

  const sheet = (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm"
      onClick={onClose}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Share"
    >
      <aside
        className="sheet-up fixed bottom-0 left-0 w-screen rounded-t-2xl bg-background px-4 pt-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-white sm:px-5"
        style={{
          backgroundColor: "var(--background)",
          paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto w-full max-w-md space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-white">Share</h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white"
            >
              <X size={18} />
            </button>
          </div>

          {/* 4x2 action grid. Row 2 columns 3 & 4 stay as explicit blank spacers
              so Report never drifts to the right for non-owners. */}
          <div className="grid grid-cols-4 gap-x-2 gap-y-4 sm:gap-x-3">
            <button
              type="button"
              className={`col-start-1 row-start-1 ${tile}`}
              onClick={async () => {
                if (navigator.share) {
                  try {
                    await navigator.share({ title: "CoolerUp", url });
                    onShared();
                  } catch {
                    /* user dismissed the share sheet - not an error */
                  }
                } else {
                  const ok = await safeCopyText(url);
                  if (ok) toast.success("Link copied");
                  else toast.error("Couldn't copy the link");
                }
              }}
            >
              <div className={circle}>
                <Share2 size={22} />
              </div>
              <span className={label}>Share</span>
            </button>

            <button
              type="button"
              className={`col-start-2 row-start-1 ${tile}`}
              onClick={async () => {
                const ok = await safeCopyText(url);
                if (ok) {
                  toast.success("Link copied");
                  onShared();
                } else {
                  toast.error("Couldn't copy the link");
                }
              }}
            >
              <div className={circle}>
                <Link2 size={22} />
              </div>
              <span className={label}>Copy link</span>
            </button>

            <button type="button" className={`col-start-3 row-start-1 ${tile}`} onClick={download}>
              <div className={circle}>
                <Download size={22} />
              </div>
              <span className={label}>Download</span>
            </button>

            <button
              type="button"
              className={`col-start-4 row-start-1 ${tile}`}
              onClick={async () => {
                // Keep the explicit save action separate (fourth slot) in case users want offline saving.
                if (savedSize) {
                  await remove();
                } else {
                  await save();
                }
              }}
            >
              <div className={`${circle} ${offlineUnlocked || savedSize ? "" : "opacity-60"}`}>
                {savedSize ? (
                  <Trash2 size={22} />
                ) : offlineUnlocked ? (
                  <Check size={22} />
                ) : (
                  <Lock size={22} />
                )}
              </div>
              <span className={label}>
                {savedSize
                  ? `Remove (${formatBytes(savedSize)})`
                  : offlineUnlocked
                    ? "Save offline"
                    : "Offline · Paid"}
              </span>
            </button>

            {onOpenQuality ? (
              <button
                type="button"
                className={`col-start-1 row-start-2 ${tile}`}
                onClick={onOpenQuality}
              >
                <div className={circle}>
                  <Gauge size={22} />
                </div>
                <span className={label}>Quality{qualityLabel ? ` · ${qualityLabel}` : ""}</span>
              </button>
            ) : (
              <div aria-hidden="true" className="col-start-1 row-start-2" />
            )}

            {onReport ? (
              <button
                type="button"
                className={`col-start-2 row-start-2 ${tile}`}
                onClick={() => {
                  onClose();
                  onReport();
                }}
              >
                <div className={circle}>
                  <Flag size={22} />
                </div>
                <span className={label}>Report</span>
              </button>
            ) : (
              <div aria-hidden="true" className="col-start-2 row-start-2" />
            )}

            <div aria-hidden="true" className="col-start-3 row-start-2" />
            <div aria-hidden="true" className="col-start-4 row-start-2" />
          </div>

          {/* Secondary actions live outside the core grid so the 4x2 layout stays
              fixed no matter which of them are wired up on a surface. */}
          <div className="grid grid-cols-4 gap-x-2 gap-y-4 sm:gap-x-3">
            <button
              type="button"
              className={`${tile} ${!storyEligibility.ok ? "opacity-50" : ""}`}
              aria-disabled={!storyEligibility.ok}
              onClick={openStoryComposer}
            >
              <div className={circle}>
                <CircleFadingPlus size={22} className="text-white" />
              </div>
              <span className={label}>Add to story</span>
            </button>

            {/* MUTE / UNMUTE — inside Share while keeping the video picture clean */}
            {onToggleMute && (
              <button
                type="button"
                className={tile}
                aria-pressed={!!muted}
                aria-label={muted ? "Unmute" : "Mute"}
                onClick={onToggleMute}
              >
                <div className={`${circle} ${muted ? "bg-yellow-400/20" : ""}`}>
                  {muted ? (
                    <VolumeX size={22} className="text-yellow-400" />
                  ) : (
                    <Volume2 size={22} className="text-white" />
                  )}
                </div>
                <span className={label}>{muted ? "Unmute" : "Mute"}</span>
              </button>
            )}

            {/* REPOST — the same action the ❤️ long-press sheet offers, now
                reachable straight from Share. Yellow once it's posted. */}
            {onToggleRepost && (
              <button
                type="button"
                className={tile}
                aria-pressed={!!reposted}
                onClick={() => {
                  onToggleRepost();
                  onClose();
                }}
              >
                <div className={`${circle} ${reposted ? "bg-yellow-400/20" : ""}`}>
                  <Repeat2 size={22} className={reposted ? "text-yellow-400" : "text-white"} />
                </div>
                <span className={label}>
                  {reposted ? "Remove repost" : "Repost"}
                  {repostCount ? ` · ${formatCount(repostCount)}` : ""}
                </span>
              </button>
            )}

            {/* EDIT — owner-only. Opens the trim/caption editor for this Short. */}
            {isOwner && (
              <button type="button" className={tile} onClick={() => setEditing(true)}>
                <div className={circle}>
                  <Pencil size={22} />
                </div>
                <span className={label}>Edit</span>
              </button>
            )}

            {isOwner && (
              <button type="button" className={tile} onClick={deleteMine}>
                <div className={`${circle} bg-red-600`}>
                  <Trash2 size={22} />
                </div>
                <span className="min-h-[2rem] w-full text-center text-xs leading-tight text-red-400">
                  Delete
                </span>
              </button>
            )}
          </div>
        </div>

        {progress !== null && (
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
            <div className="h-full bg-white transition-all" style={{ width: `${progress}%` }} />
          </div>
        )}

        <OfflinePaywallDialog open={paywallOpen} onClose={() => setPaywallOpen(false)} />

        {/* Stop clicks inside the editor from reaching the sheet's backdrop
          handler, which would unmount the editor mid-edit. */}
        <div onClick={(e) => e.stopPropagation()}>
          <EditVideoDialog
            video={video}
            open={editing}
            onClose={() => setEditing(false)}
            onSaved={(next) => {
              onEdited?.(next);
              setEditing(false);
              onClose();
            }}
          />
        </div>

        <DownloadingOverlay open={downloading} />

        <ShareToStoryDialog
          open={storyComposerOpen}
          post={video}
          kind="short"
          onClose={() => setStoryComposerOpen(false)}
          onPosted={() => {
            onShared();
            onClose();
          }}
        />
      </aside>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(sheet, document.body);
  }
  return sheet;
}
