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

  const sheet = (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm"
      onClick={onClose}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Share video"
    >
      <div
        className="sheet-up w-full max-w-md space-y-5 rounded-t-2xl bg-zinc-900 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-white">Share</h3>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-zinc-800 flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-4 pt-2">
          <button
            className="flex flex-col items-center gap-2"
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
            <div className="w-14 h-14 rounded-full bg-zinc-800 flex items-center justify-center">
              <Share2 size={22} />
            </div>
            <span className="text-xs text-zinc-300">Share</span>
          </button>

          <button
            type="button"
            className={`flex flex-col items-center gap-2 ${
              !storyEligibility.ok ? "opacity-50" : ""
            }`}
            aria-disabled={!storyEligibility.ok}
            onClick={openStoryComposer}
          >
            <div className="w-14 h-14 rounded-full bg-zinc-800 flex items-center justify-center">
              <CircleFadingPlus size={22} className="text-white" />
            </div>
            <span className="text-xs text-zinc-300 text-center leading-tight">Add to story</span>
          </button>

          {/* MUTE / UNMUTE — inside Share while keeping the video picture clean */}
          {onToggleMute && (
            <button
              type="button"
              className="flex flex-col items-center gap-2"
              aria-pressed={!!muted}
              aria-label={muted ? "Unmute" : "Mute"}
              onClick={onToggleMute}
            >
              <div
                className={`w-14 h-14 rounded-full flex items-center justify-center ${
                  muted ? "bg-yellow-400/20" : "bg-zinc-800"
                }`}
              >
                {muted ? (
                  <VolumeX size={22} className="text-yellow-400" />
                ) : (
                  <Volume2 size={22} className="text-white" />
                )}
              </div>
              <span className="text-xs text-zinc-300">{muted ? "Unmute" : "Mute"}</span>
            </button>
          )}

          {/* REPOST — the same action the ❤️ long-press sheet offers, now
              reachable straight from Share. Yellow once it's posted. */}
          {onToggleRepost && (
            <button
              className="flex flex-col items-center gap-2"
              aria-pressed={!!reposted}
              onClick={() => {
                onToggleRepost();
                onClose();
              }}
            >
              <div
                className={`w-14 h-14 rounded-full flex items-center justify-center ${
                  reposted ? "bg-yellow-400/20" : "bg-zinc-800"
                }`}
              >
                <Repeat2 size={22} className={reposted ? "text-yellow-400" : "text-white"} />
              </div>
              <span className="text-xs text-zinc-300">
                {reposted ? "Remove repost" : "Repost"}
                {repostCount ? ` · ${formatCount(repostCount)}` : ""}
              </span>
            </button>
          )}

          {/* EDIT — owner-only. Opens the trim/caption editor for this Short. */}
          {isOwner && (
            <button className="flex flex-col items-center gap-2" onClick={() => setEditing(true)}>
              <div className="w-14 h-14 rounded-full bg-zinc-800 flex items-center justify-center">
                <Pencil size={22} />
              </div>
              <span className="text-xs text-zinc-300">Edit</span>
            </button>
          )}

          <button
            className="flex flex-col items-center gap-2"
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
            <div className="w-14 h-14 rounded-full bg-zinc-800 flex items-center justify-center">
              <Link2 size={22} />
            </div>
            <span className="text-xs text-zinc-300">Copy link</span>
          </button>

          <button className="flex flex-col items-center gap-2" onClick={download}>
            <div className="w-14 h-14 rounded-full bg-zinc-800 flex items-center justify-center">
              <Download size={22} />
            </div>
            <span className="text-xs text-zinc-300">Download</span>
          </button>

          <button
            className="flex flex-col items-center gap-2"
            onClick={async () => {
              // Keep the explicit save action separate (fourth slot) in case users want offline saving.
              if (savedSize) {
                await remove();
              } else {
                await save();
              }
            }}
          >
            <div
              className={`w-14 h-14 rounded-full flex items-center justify-center ${
                offlineUnlocked || savedSize ? "bg-zinc-800" : "bg-zinc-800/60"
              }`}
            >
              {savedSize ? (
                <Trash2 size={22} />
              ) : offlineUnlocked ? (
                <Check size={22} />
              ) : (
                <Lock size={22} />
              )}
            </div>
            <span className="text-xs text-zinc-300">
              {savedSize
                ? `Remove (${formatBytes(savedSize)})`
                : offlineUnlocked
                  ? "Save offline"
                  : "Offline · Paid"}
            </span>
          </button>

          {onOpenQuality && (
            <button className="flex flex-col items-center gap-2" onClick={onOpenQuality}>
              <div className="w-14 h-14 rounded-full bg-zinc-800 flex items-center justify-center">
                <Gauge size={22} />
              </div>
              <span className="text-xs text-zinc-300">
                Quality{qualityLabel ? ` · ${qualityLabel}` : ""}
              </span>
            </button>
          )}

          {isOwner && (
            <button className="flex flex-col items-center gap-2" onClick={deleteMine}>
              <div className="w-14 h-14 rounded-full bg-red-600 flex items-center justify-center">
                <Trash2 size={22} />
              </div>
              <span className="text-xs text-red-400">Delete</span>
            </button>
          )}

          {/* REPORT — moved off the video rail and into the share sheet */}
          {onReport && (
            <button
              className="flex flex-col items-center gap-2"
              onClick={() => {
                onClose();
                onReport();
              }}
            >
              <div className="w-14 h-14 rounded-full bg-zinc-800 flex items-center justify-center">
                <Flag size={22} />
              </div>
              <span className="text-xs text-zinc-300">Report</span>
            </button>
          )}
        </div>

        {progress !== null && (
          <div className="w-full bg-zinc-800 h-2 rounded-full overflow-hidden">
            <div className="h-full bg-white transition-all" style={{ width: `${progress}%` }} />
          </div>
        )}

        <div className="break-all pt-2 text-center text-xs text-zinc-500">{url}</div>
      </div>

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
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(sheet, document.body);
  }
  return sheet;
}
