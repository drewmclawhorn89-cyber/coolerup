import {
  memo,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bookmark, Heart, Loader2, Music, Play, Repeat2, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  formatCount,
  formatPostedTime,
  invalidateResolvedVideoUrl,
  isImageUrl,
  parseCaption,
  resolveVideoUrl,
  songStreamUrl,
  type Video,
} from "@/lib/loop";
import { scrollToNextFeedCard, useAutoNext } from "@/lib/autoNext";
import { getSaved, hasKnownSavedOffline } from "@/lib/offline";
import { scheduleIdle } from "@/lib/performance";
import { SoundBar } from "@/components/SoundBar";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { PaidVideoGate } from "@/components/PaidVideoGate";
import { FREE_PREVIEW_SECONDS, useVideoOwnership } from "@/lib/paidVideos";
import {
  cacheSound,
  createSoundFromVideo,
  encodeSoundNameParam,
  getCachedSound,
  getSound,
  soundAudioUrl,
  soundTitleForVideo,
  type Sound,
} from "@/lib/sounds";
import { useAuth } from "@/hooks/useAuth";
import { recordVideoViewResult } from "@/lib/creatorFund";
import { requireOnboarding } from "@/lib/auth";
import { haptic, readBool } from "@/lib/prefs";
import { isLiteMode, useLowDataMode, useNetwork } from "@/lib/network";
import { observeIntersection } from "@/lib/observer";
import { useCompressedThumbnail } from "@/lib/thumbnailCache";
import { ListRowSkeleton, PanelSkeleton } from "@/components/Skeletons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { REPORT_REASONS, checkIfBanned, reportContent, type ReportReason } from "@/lib/moderation";
import { captureVideoScreenshot, resolveSafeHttpUrl } from "@/lib/reportScreenshot";
import { loadUserAvatar } from "@/lib/userAvatars";
import { notifyUser, profileIdForHandle } from "@/lib/notify";
import {
  isNotInterested,
  markNotInterested,
  notifyRepostChanged,
  repostVideo,
  unrepostVideo,
} from "@/lib/reposts";
import { followUser, unfollowUser } from "@/lib/follow";
import { cancelFollowRequest, getFollowRelation } from "@/lib/privateAccount";
import { useChristmasMode } from "@/lib/christmas";
import {
  QUALITY_OPTIONS,
  clampRenditionForEntitlement,
  resolveQualitySource,
  useVideoQuality,
} from "@/lib/videoQuality";
import { computeVideoMediaLayout } from "@/lib/videoFit";
import { useAppCustomization } from "@/lib/appCustomization";
import { QualitySelector } from "@/components/QualitySelector";
import { planById, useQualityEntitlement, type Plan } from "@/lib/subscriptions";
import { createWatchDurationTracker, recordWatchHistory } from "@/lib/watchHistory";
import { MATURE_LABEL, useMatureGate } from "@/lib/matureVideos";
import type { HighlightCommentTarget } from "@/lib/inboxNotifications";
import {
  isUnsupportedAudioError,
  postTikTokPlayerCommand,
  shouldAutoMuteOnPlayError,
  shouldUseBorrowedSoundOverlay,
  shouldUseBorrowedYouTubeSound,
  syncVideoAudioElement,
} from "@/lib/videoAudioSync";
import { youtubeClipStart, youtubeSongId } from "@/lib/youtubeSongs";
import {
  pauseYouTubeSoundOverlay,
  playYouTubeSoundOverlay,
  setYouTubeSoundOverlayMuted,
  setYouTubeSoundOverlayVisible,
  stopYouTubeSoundOverlay,
  useYouTubeSoundOverlay,
} from "@/lib/youtubeSoundOverlay";

const Comments = lazy(() => import("./Comments").then((m) => ({ default: m.Comments })));
const ShareMenu = lazy(() => import("./ShareMenu").then((m) => ({ default: m.ShareMenu })));
const ChristmasGiftSheet = lazy(() =>
  import("./ChristmasGiftSheet").then((m) => ({ default: m.ChristmasGiftSheet })),
);
const AgeVerificationDialog = lazy(() =>
  import("./AgeVerificationDialog").then((m) => ({ default: m.AgeVerificationDialog })),
);
const PaymentSheet = lazy(() =>
  import("./PaymentSheet").then((m) => ({ default: m.PaymentSheet })),
);

/** In-memory first-frame poster cache so videos show an image immediately while buffering. */
const videoPosterCache = new Map<string, string>();
/** Ensures strictly 1 feed video plays at a time across swipes/views. */
let currentlyPlayingVideo: HTMLVideoElement | null = null;
/** Debounces autoplay-blocked mute fallbacks so concurrent rejections never double-toggle. */
let lastAutoMuteAt = 0;

function claimActivePlayback(el: HTMLVideoElement) {
  if (currentlyPlayingVideo && currentlyPlayingVideo !== el) {
    try {
      currentlyPlayingVideo.pause();
    } catch {
      /* ignore */
    }
  }
  currentlyPlayingVideo = el;
}

function releaseActivePlayback(el: HTMLVideoElement | null) {
  if (el && currentlyPlayingVideo === el) {
    currentlyPlayingVideo = null;
  }
}

function captureVideoPoster(videoId: string, el: HTMLVideoElement): string | null {
  const existing = videoPosterCache.get(videoId);
  if (existing) return existing;
  if (typeof document === "undefined" || !el.videoWidth || !el.videoHeight) return null;
  try {
    const scale = Math.min(1, 480 / Math.max(el.videoWidth, el.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(el.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(el.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
    if (dataUrl && dataUrl.startsWith("data:image/")) {
      if (videoPosterCache.size >= 80) {
        const oldest = videoPosterCache.keys().next().value;
        if (oldest) videoPosterCache.delete(oldest);
      }
      videoPosterCache.set(videoId, dataUrl);
      return dataUrl;
    }
  } catch {
    /* cross-origin video without CORS headers cannot draw to canvas */
  }
  return null;
}

export type VideoCardProps = {
  video: Video;
  liked: boolean;
  muted: boolean;
  onToggleMute: () => void;
  /** Called when the browser's autoplay policy forces an initial mute fallback. */
  onAutoMute?: () => void;
  onLikeChange: (videoId: string, liked: boolean) => void;
  /** Batched from the feed when available; falls back to a per-card query. */
  isFollowing?: boolean;
  onFollowChange?: (username: string, following: boolean) => void;
  isSaved?: boolean;
  onSavedChange?: (videoId: string, saved: boolean) => void;
  /**
   * Handle of the person who reposted this video. Set by the Following feed so
   * the card can show "@name reposted" above the caption.
   */
  repostedBy?: string | null;
  /**
   * Handle of the account that actually uploaded the video (resolved from
   * `videos.user_id → profiles.handle`). Rendered big at the bottom-left over
   * the video, TikTok-style. Falls back to `video.username`.
   */
  posterUsername?: string | null;
  /** Opens the comments sheet immediately (used when tapping a comment notification). */
  initialShowComments?: boolean;
  /** Optional comment target to scroll to and highlight when Comments opens. */
  highlightComment?: HighlightCommentTarget | null;
  /** Feed controller hint: active, next (preload 2), or idle (unloaded). */
  preloadMode?: "active" | "next" | "idle";
  /** True when rendered behind the overlaid phone bottom nav on the main feed. */
  overlayBottomNav?: boolean;
  /** Called when video_url is missing, deleted, or unplayable so the feed can skip it cleanly. */
  onBrokenVideo?: (videoId: string) => void;
  /** True when the parent feed wrapper already owns snap-start snap-always. */
  nestedSnap?: boolean;
};

function VideoCardImpl({
  video,
  liked,
  muted,
  onToggleMute,
  onAutoMute,
  onLikeChange,
  isFollowing: isFollowingProp,
  onFollowChange,
  isSaved: isSavedProp,
  onSavedChange,
  repostedBy,
  posterUsername,
  initialShowComments = false,
  highlightComment = null,
  preloadMode,
  overlayBottomNav = false,
  onBrokenVideo,
  nestedSnap = false,
}: VideoCardProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  const [active, setActive] = useState(false);
  const [manualLoad, setManualLoad] = useState(false);
  const isNearOrActive =
    preloadMode === "active" || preloadMode === "next" || (!preloadMode && near) || manualLoad;
  const [src, setSrc] = useState("");
  const [posterSrc, setPosterSrc] = useState<string>(() => videoPosterCache.get(video.id) ?? "");
  const [showRetryPrompt, setShowRetryPrompt] = useState(false);
  const autoRetriedRef = useRef(false);
  const brokenReportedRef = useRef(false);
  const tearingDownRef = useRef(false);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const cancelPosterCaptureRef = useRef<(() => void) | null>(null);
  // Owner edits (new caption / re-cut file) patched in without refetching the
  // feed. Cleared whenever the card is recycled for a different video.
  const [edits, setEdits] = useState<{
    caption?: string;
    username?: string;
    sound_id?: string | null;
    sound_name?: string | null;
    is_paid?: boolean;
    price_cents?: number | null;
    video_url?: string;
  }>({});
  const [likes, setLikes] = useState(video.likes_count);
  const [comments, setComments] = useState(video.comments_count);
  const [shares, setShares] = useState(video.shares_count);
  const [reposted, setReposted] = useState(false);
  const [repostCount, setRepostCount] = useState(video.reposts ?? video.reposts_count ?? 0);
  // Long-press on the ❤️ opens a TikTok-style bottom sheet (Repost / Not
  // interested). 600ms hold; a shorter tap is a normal like.
  const [showLikeMenu, setShowLikeMenu] = useState(false);
  const likePressRef = useRef<number | null>(null);
  const likeSuppressRef = useRef(false);
  const [showComments, setShowComments] = useState(() => Boolean(initialShowComments));
  const [showShare, setShowShare] = useState(false);
  const [showGift, setShowGift] = useState(false);
  // Quality: shared preference (localStorage `video_quality`), plus the "..."
  // menu and the picker it opens.
  const { quality, setQuality } = useVideoQuality();
  const [showQuality, setShowQuality] = useState(false);
  const longPressRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  // Nov 15 2026 -> Jan 1 2027: Christmas heart + 🎁 gift button.
  const christmas = useChristmasMode();
  const [deleted, setDeleted] = useState(false);
  const [isSaved, setIsSaved] = useState(isSavedProp ?? false);
  const [burst, setBurst] = useState(false);
  const [isFollowing, setIsFollowing] = useState(isFollowingProp ?? false);
  const auth = useAuth();
  const myUsername = auth.handle;
  const qualityEntitlement = useQualityEntitlement(myUsername);
  const [upgradeQualityPlan, setUpgradeQualityPlan] = useState<Plan | null>(null);
  // 18+ Mature: the row flag plus the viewer's account birthday. The video is
  // blurred and locked until an adult taps to unlock it; under-18 accounts are
  // blocked outright. No camera or face scan is involved.
  const matureGate = useMatureGate(video);
  const [matureUnlocked, setMatureUnlocked] = useState(false);
  const [ageDialogOpen, setAgeDialogOpen] = useState(false);
  const matureLocked = matureGate.mature && (!matureUnlocked || !matureGate.allowed);
  const [rawAuthorAvatar, setRawAuthorAvatar] = useState<string | null>(null);
  const authorAvatar = useCompressedThumbnail(rawAuthorAvatar, { maxDim: 120 });
  const [fullImageLoaded, setFullImageLoaded] = useState(false);
  const [mediaSize, setMediaSize] = useState<{ width: number; height: number } | null>(null);
  const [cardBoxSize, setCardBoxSize] = useState<{ width: number; height: number } | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  // Playback position, so switching quality doesn't jump back to the start.
  const resumeRef = useRef(0);
  // Paid videos: the first FREE_PREVIEW_SECONDS play, then the lock appears.
  const isPaid =
    Boolean(edits.is_paid ?? video.is_paid) && (edits.price_cents ?? video.price_cents ?? 0) > 0;
  const paidOwned = useVideoOwnership(video.id, "short", isPaid);
  const [previewEnded, setPreviewEnded] = useState(false);
  // Video id whose view has already been reported this session.
  const viewRecordedRef = useRef<string | null>(null);
  const viewTimerRef = useRef<number | null>(null);
  const watchTrackerRef = useRef<ReturnType<typeof createWatchDurationTracker> | null>(null);
  const isOwnVideo = Boolean(
    (auth.user?.id && video.user_id && auth.user.id === video.user_id) ||
    (myUsername && video.username && myUsername.toLowerCase() === video.username.toLowerCase()),
  );
  const cancelPendingView = useCallback(() => {
    if (viewTimerRef.current !== null) {
      window.clearTimeout(viewTimerRef.current);
      viewTimerRef.current = null;
    }
  }, []);
  const scheduleViewCount = useCallback(
    (videoId: string) => {
      if (isOwnVideo || viewRecordedRef.current === videoId || viewTimerRef.current !== null) {
        return;
      }
      viewTimerRef.current = window.setTimeout(() => {
        viewTimerRef.current = null;
        if (viewRecordedRef.current === videoId || isOwnVideo) return;
        viewRecordedRef.current = videoId;
        void recordVideoViewResult(videoId);
      }, 2000);
    },
    [isOwnVideo],
  );
  useEffect(() => {
    resumeRef.current = 0;
    cancelPendingView();
    cancelPosterCaptureRef.current?.();
    cancelPosterCaptureRef.current = null;
    setPreviewEnded(false);
    setMatureUnlocked(false);
    setFullImageLoaded(false);
    setMediaSize(null);
    setEdits({});
    setShowComments(Boolean(initialShowComments));
    setPosterSrc(videoPosterCache.get(video.id) ?? "");
    setShowRetryPrompt(false);
    autoRetriedRef.current = false;
    brokenReportedRef.current = false;
    return () => {
      cancelPosterCaptureRef.current?.();
      cancelPosterCaptureRef.current = null;
    };
  }, [video.id, initialShowComments, cancelPendingView]);

  // The row as the card should render it: server data plus any in-session edit.
  const currentVideo = { ...video, ...edits };
  const isImage = isImageUrl(currentVideo.video_url);

  // The feed paints from a cached snapshot first, then swaps in fresh rows. The
  // card instance survives that swap (same React key), so `useState` keeps the
  // stale cached numbers — a video you liked could show a filled heart with a
  // "0" next to it. Re-sync whenever the incoming row's counters change.
  useEffect(() => {
    setLikes(video.likes_count ?? 0);
  }, [video.id, video.likes_count]);
  useEffect(() => {
    setComments(video.comments_count ?? 0);
  }, [video.id, video.comments_count]);
  useEffect(() => {
    setShares(video.shares_count ?? 0);
  }, [video.id, video.shares_count]);
  useEffect(() => {
    setRepostCount(video.reposts ?? video.reposts_count ?? 0);
  }, [video.id, video.reposts, video.reposts_count]);

  // --- sound ("Use this sound") --------------------------------------------
  const [sound, setSound] = useState<Sound | null>(
    () => (video.sound as Sound | undefined) ?? getCachedSound(video.sound_id),
  );
  const [soundSrc, setSoundSrc] = useState("");
  const [soundAudioFailed, setSoundAudioFailed] = useState(false);
  const soundAudioRef = useRef<HTMLAudioElement>(null);
  /** Identity of this card in the shared YouTube overlay player. */
  const overlayOwnerRef = useRef<string>("");
  if (!overlayOwnerRef.current) {
    overlayOwnerRef.current = `card-${video.id}-${Math.random().toString(36).slice(2, 8)}`;
  }
  const tiktokIframeRef = useRef<HTMLIFrameElement>(null);
  const soundId = video.sound_id ?? sound?.id ?? null;
  const navigate = useNavigate();
  const [soundBusy, setSoundBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const parsedForLabels = parseCaption(currentVideo.caption);
  const ownAutoTitle = soundTitleForVideo(currentVideo.caption, video.username);
  const isOwnOriginalSound = Boolean(
    sound &&
    (sound.original_video_id === video.id ||
      (sound.creator_username === video.username &&
        (sound.title === ownAutoTitle || sound.title === `Original sound - @${video.username}`))),
  );
  const isExternalVideo = Boolean(currentVideo.is_tiktok || currentVideo.source_provider);
  const rawPersistedSound = currentVideo.sound_name?.trim() || "";
  // Ignore accidental caption-only sound_name on Coolerup original recordings/uploads.
  const persistedSoundName =
    rawPersistedSound &&
    (isExternalVideo ||
      Boolean(soundId) ||
      Boolean(parsedForLabels.song) ||
      rawPersistedSound !== parsedForLabels.text.trim())
      ? rawPersistedSound
      : "";
  const posterHandle = edits.username ?? posterUsername ?? video.poster_username ?? video.username;
  const soundTitle = parsedForLabels.song
    ? parsedForLabels.song.artist
      ? `${parsedForLabels.song.title} · ${parsedForLabels.song.artist}`
      : parsedForLabels.song.title
    : persistedSoundName
      ? persistedSoundName
      : sound && (!isOwnOriginalSound || isExternalVideo) && sound.title?.trim()
        ? sound.title.trim()
        : isExternalVideo && (currentVideo.title?.trim() || parsedForLabels.text.trim())
          ? currentVideo.title?.trim() || parsedForLabels.text.trim()
          : `Original sound - @${posterHandle}`;

  // Navigate to the Sound Page for this sound (by sound_id or by encoded sound_name).
  const openSound = useCallback(async () => {
    if (soundId) {
      void navigate({ to: "/sound/$soundId", params: { soundId } });
      return;
    }
    if (isOwnVideo && !isImage) {
      setSoundBusy(true);
      try {
        const id = await createSoundFromVideo(video.id);
        if (id) {
          void navigate({ to: "/sound/$soundId", params: { soundId: id } });
          return;
        }
      } finally {
        setSoundBusy(false);
      }
    }
    void navigate({
      to: "/sound/$soundId",
      params: { soundId: encodeSoundNameParam(soundTitle) },
    });
  }, [soundId, isOwnVideo, isImage, video.id, soundTitle, navigate]);
  // A borrowed sound is overlaid on top of the video. The video's own original
  // sound is already in the file, so it doesn't need a second audio element.
  // Recordings made with a sound have it baked into the file ([[baked]]), so
  // they must not overlay it again.
  const soundBakedIn = parseCaption(currentVideo.caption).baked;
  // Only mute the <video> for a borrowed sound overlay when a distinct,
  // resolved, playable audio URL exists; otherwise keep the video's own audio.
  const hasBorrowedSound = shouldUseBorrowedSoundOverlay({
    sound,
    videoId: video.id,
    videoUrl: currentVideo.video_url,
    soundBakedIn,
    soundSrc,
    soundAudioFailed,
    isImage,
  });
  const hasBorrowedYouTubeSound = shouldUseBorrowedYouTubeSound({
    sound,
    soundBakedIn,
  });
  const borrowedYouTubeId = hasBorrowedYouTubeSound ? youtubeSongId(sound) : null;

  // Borrowed YouTube sounds are played by ONE shared overlay player
  // (`@/lib/youtubeSoundOverlay`) instead of an iframe living inside the card.
  // A 1px frame never starts on iOS, and the old fire-and-forget postMessage
  // commands were dropped before YouTube's player existed — which is why every
  // video that borrowed a YouTube sound played silently.
  const ytOverlay = useYouTubeSoundOverlay();
  const ytOverlayMine = Boolean(borrowedYouTubeId) && ytOverlay.videoId === borrowedYouTubeId;
  /** The player refused to start with sound (iOS / strict autoplay). */
  const ytOverlayBlocked = ytOverlayMine && ytOverlay.status === "blocked";
  /** YouTube can't play this one at all: fall back to the file's own audio. */
  const ytOverlayFailed = ytOverlayMine && ytOverlay.status === "error";
  const hasAnyBorrowedSound = hasBorrowedSound || (Boolean(borrowedYouTubeId) && !ytOverlayFailed);

  // --- moderation -----------------------------------------------------------
  const [isBanned, setIsBanned] = useState(false);
  const [notInterested, setNotInterested] = useState(() => isNotInterested(video.id));
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason | null>(null);
  const [reportDetails, setReportDetails] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);

  // Hide the card outright if the author is banned. The database already filters
  // these out of the feed, so this only matters for stale caches.
  useEffect(() => {
    if (!video.username || !isNearOrActive) return;
    let active = true;
    void checkIfBanned(video.username).then((banned) => {
      if (active && banned) setIsBanned(true);
    });
    return () => {
      active = false;
    };
  }, [video.username, isNearOrActive]);

  const submitReport = useCallback(async () => {
    if (!reportReason || submittingReport) return;
    if (!auth.user) {
      setShowReport(false);
      void auth.signIn();
      return;
    }
    setSubmittingReport(true);
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const captionSummary = parseCaption(currentVideo.caption).text.trim() || null;
      const isPhotoPost = isImageUrl(currentVideo.video_url);
      const screenshotDataUrl = !isPhotoPost ? captureVideoScreenshot(ref.current) : null;
      const thumbUrl = isPhotoPost
        ? (resolveSafeHttpUrl(src) ?? resolveSafeHttpUrl(currentVideo.video_url))
        : null;

      const result = await reportContent(video.id, video.username, reportReason, reportDetails, {
        targetType: "video",
        targetUrl: origin ? `${origin}/v/${video.id}` : null,
        targetText: captionSummary,
        thumbnailUrl: thumbUrl,
        screenshotDataUrl,
        reporterHandle: auth.handle ?? null,
      });
      if (!result.ok) {
        toast.error(result.error || "Couldn't send report");
        return;
      }
      setShowReport(false);
      setReportReason(null);
      setReportDetails("");
      if (result.duplicate) {
        toast.success("You already reported this - thanks");
      } else {
        toast.success("Report sent. Thanks for keeping Coolerup safe");
      }
    } finally {
      setSubmittingReport(false);
    }
  }, [
    auth,
    currentVideo.caption,
    currentVideo.video_url,
    reportDetails,
    reportReason,
    src,
    submittingReport,
    video.id,
    video.username,
  ]);

  // Read prefs once per mount instead of on every render.
  const net = useNetwork();
  const custom = useAppCustomization();
  const lowData = useLowDataMode();
  const autoNext = useAutoNext();
  const lite = isLiteMode(net);
  // What actually plays for the current selection, clamped to the user's 4K/8K
  // tier with a fallback to the original upload when no rendition exists.
  const qualitySource = resolveQualitySource(
    currentVideo,
    quality,
    net.effectiveType,
    lowData,
    net.downlink,
    qualityEntitlement.maxQuality,
  );
  const effectiveQuality =
    (quality === "8k" && !qualityEntitlement.has8k) ||
    (quality === "4k" && !qualityEntitlement.has4k)
      ? clampRenditionForEntitlement(quality, qualityEntitlement.maxQuality)
      : quality;
  const qualityLabel =
    effectiveQuality === "auto"
      ? lowData
        ? "Low Data (360p)"
        : "Auto"
      : (QUALITY_OPTIONS.find((o) => o.id === effectiveQuality)?.label ?? "Auto");
  const [autoplayPref] = useState(() => readBool("autoplay", true));
  const autoplay = !lowData && autoplayPref;

  useEffect(() => {
    const username = video.username;
    if (!username && !video.user_id) return;
    if (myUsername && username === myUsername && auth.avatar) {
      setRawAuthorAvatar(auth.avatar);
      return;
    }
    if (!isNearOrActive) return;
    let active = true;
    void loadUserAvatar({ userId: video.user_id, username }).then((url) => {
      if (active) setRawAuthorAvatar(url);
    });
    return () => {
      active = false;
    };
  }, [video.user_id, video.username, myUsername, auth.avatar, isNearOrActive]);

  // Load the sound row (feed rows embed it; profile grids don't).
  useEffect(() => {
    const activeSoundId = currentVideo.sound_id ?? null;
    if (!activeSoundId) {
      setSound(null);
      return;
    }
    if (video.sound && video.sound_id === activeSoundId) {
      const embedded = video.sound as Sound;
      cacheSound(embedded);
      setSound(embedded);
      return;
    }
    const cached = getCachedSound(activeSoundId);
    if (cached) {
      setSound(cached);
      return;
    }
    if (!isNearOrActive) return;
    let active = true;
    void getSound(activeSoundId).then((row) => {
      if (active) setSound(row);
    });
    return () => {
      active = false;
    };
  }, [currentVideo.sound_id, video.sound_id, video.sound, isNearOrActive]);

  // Resolve the audio source for a borrowed sound (handles storage: URLs).
  useEffect(() => {
    setSoundAudioFailed(false);
    if (!sound?.audio_url || sound.source === "youtube") {
      setSoundSrc("");
      return;
    }
    let active = true;
    void soundAudioUrl(sound).then((url) => {
      if (active) setSoundSrc(url);
    });
    return () => {
      active = false;
    };
  }, [sound?.id, sound?.audio_url, sound?.source]);

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const hasAnyBorrowedSoundRef = useRef(hasAnyBorrowedSound);
  hasAnyBorrowedSoundRef.current = hasAnyBorrowedSound;
  const onToggleMuteRef = useRef(onToggleMute);
  onToggleMuteRef.current = onToggleMute;
  const onAutoMuteRef = useRef(onAutoMute);
  onAutoMuteRef.current = onAutoMute;

  const setVideoRef = useCallback((el: HTMLVideoElement | null) => {
    ref.current = el;
    if (!el) return;
    const targetMuted = mutedRef.current || hasAnyBorrowedSoundRef.current;
    el.defaultMuted = targetMuted;
    syncVideoAudioElement(el, mutedRef.current, hasAnyBorrowedSoundRef.current);
  }, []);

  // Keep the overlay audio in step with the video (or play standalone on photos).
  // Uses refs for `muted` and `onToggleMute` so inline parent callbacks or mute
  // toggles never recreate `syncSound` and bounce the active <audio> effect.
  const syncSound = useCallback(
    (shouldPlay: boolean) => {
      const a = soundAudioRef.current;
      if (!a || !hasBorrowedSound) return;
      if (!shouldPlay) {
        if (!a.paused) a.pause();
        return;
      }
      const isMutedNow = mutedRef.current;
      const v = ref.current;
      try {
        if (!isImage && v && a.readyState > 0) {
          const duration = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
          const target = duration ? v.currentTime % duration : v.currentTime;
          if (Math.abs(a.currentTime - target) > 0.35) a.currentTime = target;
        }
        if (a.muted !== isMutedNow) a.muted = isMutedNow;
        if (!isMutedNow && a.volume === 0) a.volume = 1;
        if (!a.paused) return;
        const p = a.play();
        if (p && typeof p.catch === "function") {
          p.catch((err: unknown) => {
            if (isUnsupportedAudioError(err)) {
              setSoundAudioFailed(true);
              return;
            }
            if (!mutedRef.current && shouldAutoMuteOnPlayError(err)) {
              a.muted = true;
              if (Date.now() - lastAutoMuteAt > 300) {
                lastAutoMuteAt = Date.now();
                (onAutoMuteRef.current ?? onToggleMuteRef.current)();
              }
              void a.play().catch(() => {});
            }
          });
        }
      } catch {
        /* audio element not ready yet */
      }
    },
    [hasBorrowedSound, isImage],
  );

  // Keep batched props in sync when the parent learns the state later.
  useEffect(() => {
    if (isSavedProp !== undefined) setIsSaved(isSavedProp);
  }, [isSavedProp]);
  useEffect(() => {
    if (isFollowingProp !== undefined) setIsFollowing(isFollowingProp);
  }, [isFollowingProp]);

  // Fallback only when the parent doesn't provide batched state (e.g. profile page).
  useEffect(() => {
    if (isSavedProp !== undefined || !auth.user) return;
    let active = true;
    supabase
      .from("saved_videos")
      .select("video_id")
      .eq("user_id", auth.user.id)
      .eq("video_id", video.id)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setIsSaved(!!data);
      });
    return () => {
      active = false;
    };
  }, [auth.user?.id, video.id, isSavedProp]);

  // Has the signed-in user already reposted this video?
  useEffect(() => {
    if (!auth.user) {
      setReposted(false);
      return;
    }
    if (!isNearOrActive) return;
    let active = true;
    supabase
      .from("reposts")
      .select("id")
      .eq("video_id", video.id)
      .eq("user_id", auth.user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setReposted(!!data);
      });
    return () => {
      active = false;
    };
  }, [auth.user?.id, video.id, isNearOrActive]);

  useEffect(() => {
    if (
      isFollowingProp !== undefined ||
      !auth.user ||
      !myUsername ||
      video.username === myUsername ||
      !isNearOrActive
    )
      return;
    let active = true;
    supabase
      .from("follows")
      .select("id")
      .eq("follower_id", auth.user.id)
      .eq("following_username", video.username)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setIsFollowing(!!data);
      });
    return () => {
      active = false;
    };
  }, [video.username, auth.user?.id, myUsername, isFollowingProp, isNearOrActive]);

  const toggleSave = useCallback(
    async (e?: MouseEvent) => {
      e?.stopPropagation();
      if (!auth.user) {
        toast.error("Sign in to save videos");
        return;
      }
      const next = !isSaved;
      setIsSaved(next);
      onSavedChange?.(video.id, next);
      const { error } = next
        ? await supabase.from("saved_videos").insert({ user_id: auth.user.id, video_id: video.id })
        : await supabase
            .from("saved_videos")
            .delete()
            .eq("user_id", auth.user.id)
            .eq("video_id", video.id);
      // 23505 = already saved, which is fine
      if (error && error.code !== "23505") {
        console.error(error);
        setIsSaved(!next);
        onSavedChange?.(video.id, !next);
        toast.error(`Couldn't save: ${error.message}`);
        return;
      }
      toast.success(next ? "Saved to your profile" : "Removed from saved");
    },
    [auth.user, isSaved, onSavedChange, video.id],
  );

  // Ingested TikTok clips are not hosted by us: `video_url` is the canonical
  // share link and playback goes through TikTok's own embed player, so there is
  // no file to sign or stream and no <video> element to drive.
  const isTikTok = Boolean(video.is_tiktok && video.tiktok_id);
  const { text: captionText, song, full } = parseCaption(currentVideo.caption);
  const songRef = useRef<HTMLAudioElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [retry, setRetry] = useState(0);
  const [loadState, setLoadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const loadStateRef = useRef(loadState);
  loadStateRef.current = loadState;

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setCardBoxSize((prev) =>
          prev && prev.width === el.clientWidth && prev.height === el.clientHeight
            ? prev
            : { width: el.clientWidth, height: el.clientHeight },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [video.id]);

  const mediaLayout = computeVideoMediaLayout(
    mediaSize?.width ?? 0,
    mediaSize?.height ?? 0,
    cardBoxSize?.width ?? 0,
    cardBoxSize?.height ?? 0,
  );
  const effectiveMediaFit =
    custom.defaultVideoFit === "auto" ? mediaLayout.fit : custom.defaultVideoFit;
  const mediaFitClass = effectiveMediaFit === "contain" ? "object-contain" : "object-cover";

  const [followRequested, setFollowRequested] = useState(false);

  useEffect(() => {
    if (
      !auth.user ||
      !myUsername ||
      video.username === myUsername ||
      isFollowing ||
      !isNearOrActive
    ) {
      setFollowRequested(false);
      return;
    }
    let active = true;
    void getFollowRelation(auth.user.id, video.username).then((status) => {
      if (active) setFollowRequested(status === "requested");
    });
    return () => {
      active = false;
    };
  }, [auth.user?.id, myUsername, video.username, isFollowing, isNearOrActive]);

  const toggleFollow = useCallback(async () => {
    if (!auth.user || !myUsername) return auth.signIn();
    if (isFollowing) {
      setIsFollowing(false);
      onFollowChange?.(video.username, false);
      const result = await unfollowUser({
        followerId: auth.user.id,
        followingUsername: video.username,
      });
      if (!result.ok) {
        setIsFollowing(true);
        onFollowChange?.(video.username, true);
        toast.error("Couldn't update follow");
      }
      return;
    }
    if (followRequested) {
      setFollowRequested(false);
      const result = await cancelFollowRequest(auth.user.id, video.username);
      if (!result.ok) {
        setFollowRequested(true);
        toast.error("Couldn't cancel follow request");
      } else {
        toast.success("Follow request cancelled");
      }
      return;
    }

    const result = await followUser({
      followerId: auth.user.id,
      followerUsername: myUsername,
      followingUsername: video.username,
    });
    if (!result.ok) {
      toast.error(result.error || "Couldn't update follow");
      return;
    }
    if (result.status === "requested") {
      setFollowRequested(true);
      toast.success(`Requested to follow @${video.username}`);
    } else {
      setIsFollowing(true);
      onFollowChange?.(video.username, true);
      const ownerId = await profileIdForHandle(video.username);
      if (ownerId) {
        await notifyUser({
          targetUserId: ownerId,
          actorUserId: auth.user.id,
          type: "follow",
          text: `${myUsername} started following you`,
          url: `/u/${myUsername}`,
        });
      }
    }
  }, [
    auth.user,
    auth.signIn,
    isFollowing,
    followRequested,
    myUsername,
    onFollowChange,
    video.username,
  ]);

  // Single shared observer decides whether this card is close enough to load.
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    return observeIntersection(
      el,
      (e) => {
        setNear(!!e && e.isIntersecting);
        setActive(!!e && e.isIntersecting && e.intersectionRatio > 0.6);
      },
      { rootMargin: "50% 0px 50% 0px", threshold: [0, 0.6, 1] },
    );
  }, []);

  // Feed passes explicit preloadMode: only active card + next 1 card may load;
  // all offscreen cards unload cleanly. Standalone cards fall back to intersection.
  const shouldLoad =
    preloadMode === "active"
      ? true
      : preloadMode === "next"
        ? !lite && !lowData
        : preloadMode === "idle"
          ? manualLoad
          : lite
            ? active || manualLoad
            : near;

  const isCardActive = preloadMode ? preloadMode === "active" : active;

  // A card can fail to resolve its media while it is still off-screen (a
  // transient signing error, a dropped request). By the time the viewer scrolls
  // onto it the single auto-retry had already been spent, so the card stayed on
  // "Tap to retry" and looked broken. Give every activation one fresh automatic
  // attempt so arriving at a card always tries to play it.
  const wasActiveRef = useRef(false);
  useEffect(() => {
    if (isCardActive === wasActiveRef.current) return;
    wasActiveRef.current = isCardActive;
    if (!isCardActive) return;
    autoRetriedRef.current = false;
    setShowRetryPrompt(false);
    setLoadState((prev) => (prev === "error" ? "loading" : prev));
    setRetry((r) => (loadStateRef.current === "error" ? r + 1 : r));
  }, [isCardActive]);

  useEffect(() => {
    if (!isCardActive || matureLocked || (isPaid && !paidOwned)) {
      cancelPendingView();
      return;
    }
    if (isImage || isTikTok) {
      scheduleViewCount(video.id);
    }
    return () => cancelPendingView();
  }, [
    isCardActive,
    matureLocked,
    isPaid,
    paidOwned,
    isImage,
    isTikTok,
    video.id,
    cancelPendingView,
    scheduleViewCount,
  ]);

  // Use 1-hour cached compressed thumbnails for image posts; tap loads full res.
  const cachedPhotoSrc = useCompressedThumbnail(
    shouldLoad && isImage && !isTikTok ? src || qualitySource.url : null,
    {
      isVideo: false,
      fullRes: fullImageLoaded,
      enabled: shouldLoad && isImage && !isTikTok,
    },
  );

  const reportBrokenVideo = useCallback(() => {
    if (brokenReportedRef.current) return;
    brokenReportedRef.current = true;
    onBrokenVideo?.(video.id);
  }, [onBrokenVideo, video.id]);

  const playVideoSafely = useCallback(
    (el: HTMLVideoElement | null, overrideMuted?: boolean) => {
      if (!el || isImage || matureLocked) return;
      const desiredMuted = overrideMuted ?? muted;
      syncVideoAudioElement(el, desiredMuted, hasAnyBorrowedSound);
      claimActivePlayback(el);
      const p = el.play();
      if (p && typeof p.catch === "function") {
        p.catch((err: unknown) => {
          // Only fall back to muted autoplay on an actual browser autoplay
          // policy block (`NotAllowedError`), never on routine `AbortError`s.
          if (!el.muted && el.paused && shouldAutoMuteOnPlayError(err)) {
            el.muted = true;
            if (!desiredMuted && Date.now() - lastAutoMuteAt > 300) {
              lastAutoMuteAt = Date.now();
              (onAutoMuteRef.current ?? onToggleMuteRef.current)();
            }
            el.play().catch(() => {});
          }
        });
      }
    },
    [hasAnyBorrowedSound, isImage, matureLocked, muted],
  );

  const handleMuteToggle = useCallback(() => {
    const nextMuted = !muted;
    onToggleMute();
    const v = ref.current;
    if (v) {
      syncVideoAudioElement(v, nextMuted, hasAnyBorrowedSound);
      if (isCardActive && v.paused) playVideoSafely(v, nextMuted);
    }
    const sa = soundAudioRef.current;
    if (sa && hasBorrowedSound) {
      sa.muted = nextMuted;
      if (!nextMuted) {
        if (sa.volume === 0) sa.volume = 1;
        if (isCardActive && (isImage || (v && !v.paused))) {
          void sa.play().catch(() => {});
        }
      }
    }
    const songEl = songRef.current;
    if (songEl && song) {
      songEl.muted = nextMuted;
      if (!nextMuted && isCardActive) {
        if (songEl.volume === 0) songEl.volume = 1;
        void songEl.play().catch(() => {});
      }
    }
    if (borrowedYouTubeId && isCardActive) {
      setYouTubeSoundOverlayMuted(nextMuted, overlayOwnerRef.current);
    }
    if (isTikTok && isCardActive) {
      postTikTokPlayerCommand(tiktokIframeRef.current, nextMuted ? "mute" : "unMute");
    }
  }, [
    borrowedYouTubeId,
    hasAnyBorrowedSound,
    hasBorrowedSound,
    isCardActive,
    isImage,
    isTikTok,
    muted,
    onToggleMute,
    playVideoSafely,
    song,
  ]);

  // Strictly reconcile DOM muted/volume with React state so an earlier
  // autoplay fallback or borrowed-sound transition can never leave a card muted
  // while the speaker button shows unmuted.
  useEffect(() => {
    const v = ref.current;
    syncVideoAudioElement(v, muted, hasAnyBorrowedSound);
    const a = soundAudioRef.current;
    if (a) {
      if (a.muted !== muted) a.muted = muted;
      if (!muted && a.volume === 0) a.volume = 1;
    }
    const songEl = songRef.current;
    if (songEl) {
      if (songEl.muted !== muted) songEl.muted = muted;
      if (!muted && songEl.volume === 0) songEl.volume = 1;
    }
  }, [muted, hasAnyBorrowedSound, src]);

  // Drive the shared YouTube overlay player from this card's playback state.
  // `owner` keeps two cards from pausing each other's song.
  useEffect(() => {
    const owner = overlayOwnerRef.current;
    if (!borrowedYouTubeId) {
      stopYouTubeSoundOverlay(owner);
      return;
    }
    if (!isCardActive || matureLocked || (!isImage && !playing)) {
      pauseYouTubeSoundOverlay(owner);
      return;
    }
    void playYouTubeSoundOverlay({
      videoId: borrowedYouTubeId,
      owner,
      start: youtubeClipStart(sound?.id ?? borrowedYouTubeId),
      muted,
      volume: 100,
    });
  }, [borrowedYouTubeId, isCardActive, matureLocked, isImage, playing, muted, sound?.id]);

  // Never leave a borrowed song playing behind the next screen.
  useEffect(() => {
    const owner = overlayOwnerRef.current;
    return () => stopYouTubeSoundOverlay(owner);
  }, []);

  // Resume paused overlay audio cleanly when unmuted while the card is active
  // without pausing/restarting audio that is already playing smoothly.
  useEffect(() => {
    const a = soundAudioRef.current;
    if (
      !muted &&
      hasBorrowedSound &&
      isCardActive &&
      !matureLocked &&
      a &&
      a.paused &&
      (isImage || (ref.current && !ref.current.paused))
    ) {
      syncSound(true);
    }
  }, [muted, hasBorrowedSound, isCardActive, matureLocked, isImage, syncSound]);

  // If a borrowed <audio> overlay stalls or fails to buffer while the video is
  // actively playing unmuted, fall back to the video's native audio track.
  useEffect(() => {
    if (!hasBorrowedSound || muted || !isCardActive || isImage || matureLocked || !playing) {
      return;
    }
    const timer = window.setTimeout(() => {
      const a = soundAudioRef.current;
      const v = ref.current;
      if (!a || !v || v.paused) return;
      if (a.error || a.paused || a.readyState < 2) {
        setSoundAudioFailed(true);
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [hasBorrowedSound, muted, isCardActive, isImage, matureLocked, playing]);

  // Keep embedded TikTok players aligned with card visibility and mute state.
  useEffect(() => {
    if (!isTikTok || !shouldLoad || matureLocked) return;
    const syncTikTok = () => {
      const iframe = tiktokIframeRef.current;
      if (!iframe) return;
      if (isCardActive) {
        postTikTokPlayerCommand(iframe, muted ? "mute" : "unMute");
        postTikTokPlayerCommand(iframe, "play");
      } else {
        postTikTokPlayerCommand(iframe, "mute");
        postTikTokPlayerCommand(iframe, "pause");
      }
    };
    syncTikTok();
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== "https://www.tiktok.com") return;
      const iframe = tiktokIframeRef.current;
      if (!iframe || event.source !== iframe.contentWindow) return;
      const data = event.data as { "x-tiktok-player"?: boolean; type?: string } | null;
      if (data?.["x-tiktok-player"] && data.type === "onPlayerReady") {
        syncTikTok();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isTikTok, shouldLoad, isCardActive, matureLocked, muted]);

  // Drop a manually-started video once the card is well off screen so it stops
  // holding a network connection and memory.
  useEffect(() => {
    if (!near && preloadMode !== "active") setManualLoad(false);
  }, [near, preloadMode]);

  const resolvedKeyRef = useRef("");
  const resolvedSrcRef = useRef("");

  useEffect(() => {
    if (isTikTok) return;
    if (!shouldLoad) {
      resolvedKeyRef.current = "";
      resolvedSrcRef.current = "";
      tearingDownRef.current = true;
      const v = ref.current;
      if (v) {
        try {
          v.pause();
          releaseActivePlayback(v);
          v.removeAttribute("src");
          v.load();
        } catch {
          /* ignore */
        }
      }
      if (soundAudioRef.current) soundAudioRef.current.pause();
      if (songRef.current) songRef.current.pause();
      setPlaying(false);
      setSrc("");
      setShowRetryPrompt(false);
      setLoadState("idle");
      return;
    }
    tearingDownRef.current = false;

    const rawCandidate = typeof qualitySource.url === "string" ? qualitySource.url.trim() : "";
    if (!rawCandidate) {
      resolvedKeyRef.current = "";
      resolvedSrcRef.current = "";
      setSrc("");
      setLoadState("error");
      reportBrokenVideo();
      return;
    }

    const mediaKey = `${video.id}|${rawCandidate}|${retry}`;
    const alreadyReadyForKey =
      resolvedKeyRef.current === mediaKey &&
      Boolean(resolvedSrcRef.current) &&
      Boolean(ref.current && (ref.current.readyState >= 2 || !ref.current.paused));

    if (alreadyReadyForKey) {
      return;
    }
    resolvedKeyRef.current = mediaKey;

    let blobUrl = "";
    let alive = true;
    setLoadState("loading");
    const onlineAndKnownUnsaved =
      (typeof navigator === "undefined" || navigator.onLine !== false) &&
      (isSavedProp === false || hasKnownSavedOffline(video.id) === false);

    const applyResolvedSrc = (nextSrc: string) => {
      resolvedSrcRef.current = nextSrc;
      setSrc(nextSrc);
      const el = ref.current;
      if (el && el.getAttribute("src") === nextSrc && (el.readyState >= 2 || !el.paused)) {
        setLoadState("ready");
        setShowRetryPrompt(false);
      }
    };

    const isOfflineNow = () => typeof navigator !== "undefined" && navigator.onLine === false;

    const resolveOnline = async () => {
      const u = await resolveVideoUrl(rawCandidate);
      if (!alive) return;
      if (!u) {
        resolvedSrcRef.current = "";
        setSrc("");
        setLoadState("error");
        setShowRetryPrompt(true);
        if (!isOfflineNow()) reportBrokenVideo();
        return;
      }
      applyResolvedSrc(u);
    };

    if (onlineAndKnownUnsaved) {
      void resolveOnline().catch(() => {
        if (!alive) return;
        setLoadState("error");
        setShowRetryPrompt(true);
        if (!isOfflineNow()) reportBrokenVideo();
      });
    } else {
      getSaved(video.id)
        .catch(() => null)
        .then(async (saved) => {
          if (!alive) return;
          if (saved) {
            blobUrl = URL.createObjectURL(saved.blob);
            applyResolvedSrc(blobUrl);
            return;
          }
          await resolveOnline();
        })
        .catch(() => {
          if (!alive) return;
          setLoadState("error");
          setShowRetryPrompt(true);
          if (!isOfflineNow()) reportBrokenVideo();
        });
    }
    return () => {
      alive = false;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [video.id, qualitySource.url, shouldLoad, retry, isTikTok, isSavedProp, reportBrokenVideo]);

  // When the device regains signal after a transient drop, automatically retry
  // any card that stalled or errored while offline so playback resumes smoothly.
  useEffect(() => {
    if (loadState !== "error" && !showRetryPrompt) return;
    const handleOnlineRecover = () => {
      autoRetriedRef.current = false;
      setShowRetryPrompt(false);
      setLoadState("loading");
      invalidateResolvedVideoUrl(qualitySource.url);
      setRetry((r) => r + 1);
    };
    window.addEventListener("online", handleOnlineRecover);
    return () => window.removeEventListener("online", handleOnlineRecover);
  }, [loadState, showRetryPrompt, qualitySource.url]);

  // 3-second watchdog for active videos: if not ready within 3s and not
  // actively buffering, show "Tap to retry" and retry automatically once so
  // nothing hangs forever — without aborting an in-flight stream mid-buffer.
  useEffect(() => {
    if (isImage || isTikTok || !isCardActive || matureLocked || loadState !== "loading") return;
    let slowTimer: number | undefined;
    const triggerRetryOrError = () => {
      const el = ref.current;
      if (el && (el.readyState >= 2 || !el.paused)) {
        setLoadState("ready");
        setShowRetryPrompt(false);
        if (autoplay && el.paused) playVideoSafely(el);
        return;
      }
      setShowRetryPrompt(true);
      if (!autoRetriedRef.current) {
        autoRetriedRef.current = true;
        invalidateResolvedVideoUrl(qualitySource.url);
        setRetry((r) => r + 1);
      } else {
        setLoadState("error");
      }
    };
    const timer = window.setTimeout(() => {
      const el = ref.current;
      if (el && (el.readyState >= 2 || !el.paused)) {
        setLoadState("ready");
        setShowRetryPrompt(false);
        if (autoplay && el.paused) playVideoSafely(el);
        return;
      }
      if (
        src &&
        el &&
        !el.error &&
        (el.readyState >= 1 || el.networkState === HTMLMediaElement.NETWORK_LOADING)
      ) {
        if (autoplay && el.paused) playVideoSafely(el);
        slowTimer = window.setTimeout(triggerRetryOrError, 9000);
        return;
      }
      triggerRetryOrError();
    }, 3000);
    return () => {
      window.clearTimeout(timer);
      if (slowTimer !== undefined) window.clearTimeout(slowTimer);
    };
  }, [
    autoplay,
    isCardActive,
    isImage,
    isTikTok,
    loadState,
    matureLocked,
    playVideoSafely,
    qualitySource.url,
    retry,
    src,
  ]);

  // If the user tapped "play" on a card that wasn't auto-loading, start it once
  // the source is ready.
  useEffect(() => {
    if (!manualLoad || !src) return;
    playVideoSafely(ref.current);
  }, [manualLoad, playVideoSafely, src]);

  useEffect(() => {
    const el = ref.current;
    if (!el || isImage) return;
    if (el.readyState >= 2 || !el.paused) {
      setLoadState("ready");
      setShowRetryPrompt(false);
    }
    if (preloadMode) {
      if (preloadMode !== "active") {
        el.pause();
        releaseActivePlayback(el);
        if (soundAudioRef.current) soundAudioRef.current.pause();
        if (songRef.current) songRef.current.pause();
        return;
      }
      if (autoplay && !matureLocked && src) {
        playVideoSafely(el);
      }
      return;
    }
    return observeIntersection(
      el,
      (e) => {
        if (e && e.isIntersecting && e.intersectionRatio > 0.6) {
          if (autoplay && !matureLocked) playVideoSafely(el);
        } else {
          el.pause();
          releaseActivePlayback(el);
        }
      },
      { threshold: [0, 0.6, 1] },
    );
  }, [src, isImage, autoplay, matureLocked, preloadMode, playVideoSafely]);

  // A locked 18+ video must never keep playing, even if it started before the
  // gate settled (for example a cached row that arrived without the flag).
  useEffect(() => {
    if (matureLocked) {
      ref.current?.pause();
      soundAudioRef.current?.pause();
      songRef.current?.pause();
      releaseActivePlayback(ref.current);
    }
  }, [matureLocked]);

  useEffect(() => {
    const el = ref.current;
    return () => releaseActivePlayback(el);
  }, []);

  // Start/stop borrowed sound overlay for both videos and photos as the card
  // becomes active or enters/leaves the viewport.
  useEffect(() => {
    const el = cardRef.current;
    const a = soundAudioRef.current;
    if (!el || !a || !hasBorrowedSound || !soundSrc) return;
    if (preloadMode !== undefined) {
      if (preloadMode === "active" && !matureLocked) {
        if (isImage) {
          syncSound(true);
        } else if (ref.current && !ref.current.paused) {
          syncSound(true);
        }
      } else {
        a.pause();
      }
      return () => {
        a.pause();
      };
    }
    const stop = observeIntersection(
      el,
      (e) => {
        if (e && e.isIntersecting && e.intersectionRatio > 0.6 && !matureLocked) {
          if (isImage) {
            syncSound(true);
          } else if (ref.current && !ref.current.paused) {
            syncSound(true);
          }
        } else {
          a.pause();
        }
      },
      { threshold: [0, 0.6, 1] },
    );
    return () => {
      stop();
      a.pause();
    };
  }, [hasBorrowedSound, soundSrc, isImage, matureLocked, preloadMode, syncSound]);

  useEffect(() => {
    const el = cardRef.current;
    const a = songRef.current;
    if (!el || !a || !song) return;
    const playIfPaused = () => {
      if (a.paused) {
        if (a.currentTime > 0 && a.ended) a.currentTime = 0;
        a.muted = mutedRef.current;
        if (!mutedRef.current && a.volume === 0) a.volume = 1;
        a.play().catch(() => {});
      }
    };
    if (preloadMode !== undefined) {
      if (preloadMode === "active" && !matureLocked) {
        playIfPaused();
      } else if (!a.paused) {
        a.pause();
      }
      return () => {
        if (!a.paused) a.pause();
      };
    }
    const stop = observeIntersection(
      el,
      (e) => {
        if (e && e.isIntersecting && e.intersectionRatio > 0.6 && !matureLocked) {
          playIfPaused();
        } else if (!a.paused) {
          a.pause();
        }
      },
      { threshold: [0, 0.6, 1] },
    );
    return () => {
      stop();
      if (!a.paused) a.pause();
    };
  }, [song?.id, matureLocked, preloadMode]);

  const togglePlay = () => {
    // A long press opens the "..." menu; don't also pause/play the video.
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    // A locked 18+ video never plays from a tap. Tapping it offers the ID
    // check instead, so the lock can't be bypassed by tapping the frame.
    if (matureLocked) {
      if (matureGate.needsVerification) setAgeDialogOpen(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    if (el.paused) {
      syncVideoAudioElement(el, muted, hasBorrowedSound);
      claimActivePlayback(el);
      void el.play().catch(() => {});
      if (hasBorrowedSound) syncSound(true);
    } else {
      el.pause();
    }
  };

  const toggleLike = useCallback(async () => {
    // Incomplete profiles can browse, but liking requires username + birthday.
    if (auth.user && auth.onboarding.needsOnboarding) {
      requireOnboarding();
      return;
    }
    const next = !liked;
    haptic();
    onLikeChange(video.id, next);
    setLikes((n) => n + (next ? 1 : -1));
    if (next) {
      setBurst(true);
      setTimeout(() => setBurst(false), 650);
    }
    const authUser = auth.user;
    if (!authUser) {
      toast.error("Please log in to like");
      onLikeChange(video.id, !next);
      setLikes((n) => n + (next ? -1 : 1));
      return;
    }
    if (next) {
      const { error } = await supabase
        .from("likes")
        .insert({ video_id: video.id, user_id: authUser.id });
      // 23505 = this like already exists. That happens when the row was written
      // on another device or before `fetchMyLikes()` caught up, so the local
      // heart was still empty. Keep it filled instead of failing the tap.
      if (error && error.code !== "23505") {
        console.error(error);
        onLikeChange(video.id, false);
        setLikes((n) => Math.max(0, n - 1));
        toast.error("Couldn't save your like");
        return;
      }
      // Only notify the owner for a genuinely new like, so a stale local state
      // can't spam duplicate notifications.
      if (!error) {
        const ownerId = await profileIdForHandle(video.username);
        if (ownerId) {
          await notifyUser({
            targetUserId: ownerId,
            actorUserId: authUser.id,
            type: "like",
            videoId: video.id,
            text: `${myUsername ?? "Someone"} liked your video`,
            url: "/",
          });
        }
      }
    } else {
      const { error } = await supabase
        .from("likes")
        .delete()
        .eq("video_id", video.id)
        .eq("user_id", authUser.id);
      if (error) {
        console.error(error);
        onLikeChange(video.id, true);
        setLikes((n) => n + 1);
        toast.error("Couldn't remove your like");
      }
    }
  }, [auth.user, auth.onboarding.needsOnboarding, liked, onLikeChange, video.id, video.username]);

  const toggleRepost = useCallback(async () => {
    const authUser = auth.user;
    if (!authUser) {
      toast.error("Sign in to repost");
      auth.signIn();
      return;
    }
    const next = !reposted;
    haptic();
    setReposted(next);
    setRepostCount((c) => Math.max(0, next ? c + 1 : c - 1));
    if (next) toast.success("Reposted! Your followers can see this");
    // Show the "🔁 @you reposted" label on this video straight away.
    notifyRepostChanged(video.id, next ? (myUsername ?? null) : null);

    try {
      if (next) {
        const ok = await repostVideo(video.id, authUser.id);
        if (!ok) throw new Error("repost failed");
        const ownerId = await profileIdForHandle(video.username);
        if (ownerId) {
          await notifyUser({
            targetUserId: ownerId,
            actorUserId: authUser.id,
            type: "repost",
            videoId: video.id,
            text: `${myUsername ?? "Someone"} reposted your video`,
            url: "/",
          });
        }
      } else {
        const ok = await unrepostVideo(video.id, authUser.id);
        if (!ok) throw new Error("unrepost failed");
      }
    } catch {
      // Roll back the optimistic UI if the write failed.
      notifyRepostChanged(video.id, next ? null : (myUsername ?? null));
      setReposted(!next);
      setRepostCount((c) => Math.max(0, next ? c - 1 : c + 1));
      toast.error("Couldn't update repost");
    }
  }, [auth.user, auth.signIn, myUsername, reposted, video.id, video.username]);

  // --- long press on the ❤️ ------------------------------------------------
  // Hold for 600ms -> buzz + bottom sheet (Repost / Not interested).
  // Release sooner -> a normal like, handled by the button's onClick.
  const cancelLikePress = useCallback(() => {
    if (likePressRef.current) window.clearTimeout(likePressRef.current);
    likePressRef.current = null;
  }, []);

  const startLikePress = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      // Don't let the card's own long press (quality picker) fire as well.
      e.stopPropagation();
      if (e.pointerType === "mouse" && e.button !== 0) return;
      cancelLikePress();
      likePressRef.current = window.setTimeout(() => {
        likePressRef.current = null;
        likeSuppressRef.current = true;
        try {
          navigator.vibrate?.(50);
        } catch {
          /* vibration unsupported */
        }
        setShowLikeMenu(true);
      }, 600);
    },
    [cancelLikePress],
  );

  const handleLikeClick = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      // The long press already opened the sheet; swallow the click it produces.
      if (likeSuppressRef.current) {
        likeSuppressRef.current = false;
        return;
      }
      void toggleLike();
    },
    [toggleLike],
  );

  // Clear a pending timer if the card unmounts mid-press.
  useEffect(() => cancelLikePress, [cancelLikePress]);

  // Escape closes the sheet, like every other overlay in the app.
  useEffect(() => {
    if (!showLikeMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowLikeMenu(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showLikeMenu]);

  const hideVideo = useCallback(() => {
    markNotInterested(video.id);
    setNotInterested(true);
    setShowLikeMenu(false);
    toast.success("You'll see fewer videos like this");
  }, [video.id]);

  const onShared = useCallback(async () => {
    setShares((n) => n + 1);
    if (navigator.onLine) await supabase.rpc("increment_share", { _video_id: video.id });
  }, [video.id]);

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || !el.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    el.currentTime = ((e.clientX - rect.left) / rect.width) * el.duration;
  };

  // Who uploaded the video. Resolved from videos.user_id → profiles.handle by
  // the feed; `video.username` is the same value when the join isn't available.
  const poster = edits.username ?? posterUsername ?? video.poster_username ?? video.username;

  useEffect(() => {
    const uid = auth.user?.id;
    if (!uid || isImage) {
      watchTrackerRef.current = null;
      return;
    }
    const tracker = createWatchDurationTracker({
      onTrigger: () => {
        void recordWatchHistory(uid, {
          videoId: video.id,
          source: "foryou",
          title: captionText.trim() || `Video by @${poster}`,
          creator: poster,
          thumbnailUrl: "",
          videoUrl: currentVideo.video_url,
        });
      },
    });
    watchTrackerRef.current = tracker;
    if (ref.current && !ref.current.paused) {
      tracker.start();
    }
    return () => {
      tracker.dispose();
      if (watchTrackerRef.current === tracker) watchTrackerRef.current = null;
    };
  }, [auth.user?.id, video.id, currentVideo.video_url, captionText, poster, isImage]);

  if (deleted || isBanned || notInterested) return null;

  // Never label a creator's own repost of their own video — TikTok doesn't.
  const reposter = repostedBy && repostedBy !== video.username ? repostedBy : null;
  const postedLabel = formatPostedTime(currentVideo.created_at);

  return (
    <section
      className={
        nestedSnap
          ? "feed-card relative h-full w-full bg-transparent md:flex md:items-center md:justify-center md:bg-transparent md:py-4"
          : "feed-card relative h-full w-full snap-start snap-always bg-transparent md:flex md:items-center md:justify-center md:bg-transparent md:py-4"
      }
    >
      <div className="relative flex h-full w-full items-end md:h-auto md:w-auto md:gap-4">
        <div className="flex h-full min-w-0 flex-1 flex-col md:h-auto md:flex-none md:gap-3">
          <div
            ref={cardRef}
            onPointerDown={(e) => {
              // Long press anywhere on the video opens the quality picker, TikTok-style.
              if (e.pointerType === "mouse" && e.button !== 0) return;
              pointerStartRef.current = { x: e.clientX, y: e.clientY };
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = window.setTimeout(() => {
                suppressClickRef.current = true;
                setShowQuality(true);
                haptic();
              }, 500);
            }}
            onPointerMove={(e) => {
              if (!longPressRef.current || !pointerStartRef.current) return;
              const dx = Math.abs(e.clientX - pointerStartRef.current.x);
              const dy = Math.abs(e.clientY - pointerStartRef.current.y);
              if (dx > 10 || dy > 10) {
                window.clearTimeout(longPressRef.current);
                longPressRef.current = null;
              }
            }}
            onPointerUp={() => {
              pointerStartRef.current = null;
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = null;
            }}
            onPointerLeave={() => {
              pointerStartRef.current = null;
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = null;
            }}
            onPointerCancel={() => {
              pointerStartRef.current = null;
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = null;
            }}
            className={`relative h-full w-full overflow-hidden bg-black md:rounded-2xl md:bg-card ${
              mediaLayout.isLandscape
                ? "md:aspect-video md:h-auto md:max-h-[calc(100dvh-11rem)] md:w-[min(78vw,820px)]"
                : "md:aspect-[9/16] md:h-[calc(100dvh-11rem)] md:max-h-[760px] md:w-auto"
            }`}
          >
            {isTikTok && (
              <div
                className={`absolute inset-0 flex items-center justify-center bg-black ${
                  matureLocked ? "pointer-events-none scale-110 blur-2xl" : ""
                }`}
              >
                {shouldLoad && !matureLocked ? (
                  <iframe
                    ref={tiktokIframeRef}
                    src={`https://www.tiktok.com/player/v1/${encodeURIComponent(video.tiktok_id!)}?autoplay=1&loop=1&controls=0&progress_bar=0&play_button=0&volume_control=1&fullscreen_button=0&timestamp=0&music_info=0&description=0&rel=0&native_context_menu=0&closed_caption=0`}
                    title={captionText ? captionText.slice(0, 90) : `TikTok by @${video.username}`}
                    allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                    allowFullScreen
                    loading={isCardActive ? "eager" : "lazy"}
                    onLoad={() => {
                      const iframe = tiktokIframeRef.current;
                      if (!iframe) return;
                      if (isCardActive) {
                        postTikTokPlayerCommand(iframe, muted ? "mute" : "unMute");
                        postTikTokPlayerCommand(iframe, "play");
                      } else {
                        postTikTokPlayerCommand(iframe, "mute");
                        postTikTokPlayerCommand(iframe, "pause");
                      }
                    }}
                    className="h-full w-full border-0"
                  />
                ) : (
                  <span className="text-xs font-semibold text-white/60">@{video.username}</span>
                )}
              </div>
            )}
            {(cachedPhotoSrc || src) && isImage && !isTikTok && (
              <img
                src={cachedPhotoSrc || src}
                loading="lazy"
                decoding="async"
                alt={captionText || `Photo by @${video.username}`}
                ref={(el) => {
                  // A photo served from cache can finish decoding before React
                  // attaches `onLoad`, which would leave the spinner covering a
                  // perfectly good image. Trust the element's own state too.
                  if (el?.complete && el.naturalWidth > 0) {
                    setLoadState("ready");
                    setMediaSize((prev) =>
                      prev && prev.width === el.naturalWidth && prev.height === el.naturalHeight
                        ? prev
                        : { width: el.naturalWidth, height: el.naturalHeight },
                    );
                  }
                }}
                onClick={() => {
                  // A locked 18+ photo must not swap to full resolution on tap.
                  if (!fullImageLoaded && !matureLocked) setFullImageLoaded(true);
                }}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  setLoadState("ready");
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setMediaSize({ width: img.naturalWidth, height: img.naturalHeight });
                  }
                }}
                onError={() => setLoadState("error")}
                onDoubleClick={() => !liked && toggleLike()}
                className={`absolute inset-0 h-full w-full cursor-pointer ${mediaFitClass} ${
                  matureLocked ? "scale-110 blur-2xl" : ""
                }`}
              />
            )}
            {song && isImage && (
              <audio ref={songRef} src={songStreamUrl(song.id)} loop muted={muted} preload="none" />
            )}
            {/*
              A photo whose signed URL fails (or is still being signed) used to
              leave nothing on screen at all: the <img> only renders once a src
              exists, so a failure looked like an empty black card. Give photos
              the same spinner/retry affordance videos already have.
            */}
            {isImage && !isTikTok && loadState !== "ready" && (
              <div className="absolute inset-0 z-[6] flex flex-col items-center justify-center bg-black">
                {loadState === "error" ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      autoRetriedRef.current = false;
                      setLoadState("loading");
                      invalidateResolvedVideoUrl(qualitySource.url);
                      setRetry((r) => r + 1);
                    }}
                    className="relative z-10 rounded-full bg-black/65 px-5 py-2.5 text-sm font-bold text-white backdrop-blur-sm"
                  >
                    Tap to retry
                  </button>
                ) : (
                  <Loader2
                    className="h-8 w-8 animate-spin text-white/80"
                    aria-label="Loading photo"
                  />
                )}
              </div>
            )}
            {src && !isImage && !isTikTok && (
              <div className="absolute inset-0 h-full w-full bg-black">
                <video
                  ref={setVideoRef}
                  src={src}
                  poster={posterSrc || undefined}
                  autoPlay={isCardActive && autoplay && !matureLocked}
                  loop={!full && !autoNext}
                  controls={full}
                  muted={muted || hasAnyBorrowedSound}
                  playsInline
                  preload={shouldLoad && (!lowData || manualLoad) ? "auto" : "none"}
                  disableRemotePlayback
                  onClick={togglePlay}
                  onDoubleClick={() => !liked && toggleLike()}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    if (v.videoWidth > 0 && v.videoHeight > 0) {
                      setMediaSize({ width: v.videoWidth, height: v.videoHeight });
                    }
                    if (v.readyState >= 2) {
                      setLoadState("ready");
                      setShowRetryPrompt(false);
                    }
                    if (isCardActive && autoplay && !matureLocked && v.paused) {
                      playVideoSafely(v);
                    }
                  }}
                  onLoadedData={(e) => {
                    const v = e.currentTarget;
                    if (v.videoWidth > 0 && v.videoHeight > 0) {
                      setMediaSize({ width: v.videoWidth, height: v.videoHeight });
                    }
                    setLoadState("ready");
                    setShowRetryPrompt(false);
                    if (!posterSrc) {
                      cancelPosterCaptureRef.current?.();
                      cancelPosterCaptureRef.current = scheduleIdle(() => {
                        cancelPosterCaptureRef.current = null;
                        const captured = captureVideoPoster(video.id, v);
                        if (captured) setPosterSrc(captured);
                      }, 150);
                    }
                    if (resumeRef.current > 0.5 && Number.isFinite(v.duration)) {
                      v.currentTime = Math.min(resumeRef.current, v.duration - 0.25);
                    }
                    if (isCardActive && autoplay && !matureLocked && v.paused) {
                      playVideoSafely(v);
                    }
                  }}
                  onCanPlay={(e) => {
                    const v = e.currentTarget;
                    setLoadState("ready");
                    setShowRetryPrompt(false);
                    if (isCardActive && autoplay && !matureLocked && v.paused) {
                      playVideoSafely(v);
                    }
                  }}
                  onPlaying={(e) => {
                    const v = e.currentTarget;
                    setLoadState("ready");
                    setShowRetryPrompt(false);
                    syncVideoAudioElement(v, muted, hasAnyBorrowedSound);
                    claimActivePlayback(v);
                    if (hasBorrowedSound) syncSound(true);
                  }}
                  onVolumeChange={(e) => {
                    const v = e.currentTarget;
                    if (muted || hasAnyBorrowedSound) return;
                    if (v.volume === 0) v.volume = 1;
                    if (v.muted && !v.paused) {
                      v.muted = false;
                      if (v.paused) {
                        v.muted = true;
                        if (Date.now() - lastAutoMuteAt > 300) {
                          lastAutoMuteAt = Date.now();
                          (onAutoMuteRef.current ?? onToggleMuteRef.current)();
                        }
                        void v.play().catch(() => {});
                      }
                    }
                  }}
                  onWaiting={() => {
                    if (hasBorrowedSound) soundAudioRef.current?.pause();
                  }}
                  onError={(e) => {
                    if (
                      tearingDownRef.current ||
                      !shouldLoad ||
                      !src ||
                      !e.currentTarget.getAttribute("src")
                    ) {
                      return;
                    }
                    watchTrackerRef.current?.pause();
                    if (!autoRetriedRef.current) {
                      autoRetriedRef.current = true;
                      invalidateResolvedVideoUrl(qualitySource.url);
                      setRetry((r) => r + 1);
                      return;
                    }
                    setLoadState("error");
                    setShowRetryPrompt(true);
                    if (typeof navigator === "undefined" || navigator.onLine !== false) {
                      reportBrokenVideo();
                    }
                  }}
                  onPlay={(e) => {
                    claimActivePlayback(e.currentTarget);
                    setPlaying(true);
                    syncSound(true);
                    // Count a view once the video has actually played for two
                    // seconds. The creator's own views are never counted.
                    scheduleViewCount(video.id);
                    if (auth.user?.id) {
                      watchTrackerRef.current?.start();
                    }
                  }}
                  onPause={(e) => {
                    releaseActivePlayback(e.currentTarget);
                    cancelPendingView();
                    setPlaying(false);
                    syncSound(false);
                    watchTrackerRef.current?.pause();
                  }}
                  onEnded={(e) => {
                    releaseActivePlayback(e.currentTarget);
                    watchTrackerRef.current?.pause();
                    if (autoNext && !full) {
                      const v = e.currentTarget;
                      // At the end of the feed, keep looping like before.
                      if (!scrollToNextFeedCard(v)) {
                        v.currentTime = 0;
                        syncVideoAudioElement(v, muted, hasAnyBorrowedSound);
                        void v.play().catch(() => {});
                      }
                    }
                  }}
                  onSeeking={() => syncSound(true)}
                  onSeeked={() => syncSound(true)}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    if (v.readyState >= 2) {
                      setLoadState((prev) => (prev === "ready" ? prev : "ready"));
                      setShowRetryPrompt(false);
                    }
                    resumeRef.current = v.currentTime;
                    // Paid videos play the first 10 seconds, then stop and lock.
                    if (isPaid && !paidOwned && v.currentTime >= FREE_PREVIEW_SECONDS) {
                      v.pause();
                      setPreviewEnded(true);
                      return;
                    }
                    if (auth.user?.id && !v.paused) {
                      watchTrackerRef.current?.tick();
                    }
                    if (v.duration && progressRef.current) {
                      progressRef.current.style.width = `${(v.currentTime / v.duration) * 100}%`;
                    }
                    const a = soundAudioRef.current;
                    if (a && !a.paused && a.readyState > 0) {
                      const duration =
                        Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
                      const target = duration ? v.currentTime % duration : v.currentTime;
                      if (Math.abs(a.currentTime - target) > 0.45) a.currentTime = target;
                    }
                  }}
                  className={`absolute inset-0 h-full w-full cursor-pointer ${mediaFitClass} ${matureLocked ? "scale-110 blur-2xl" : ""}`}
                />
              </div>
            )}

            {/* No 18+ pill on the video itself — the lock overlay below carries
                the label when the viewer still needs to unlock it. */}
            {matureLocked && (
              <div
                className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/55 px-6 text-center"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/70 text-2xl">
                  🔒
                </span>
                <p className="text-base font-bold" style={{ color: "#fff" }}>
                  {MATURE_LABEL}
                </p>
                {matureGate.allowed ? (
                  <>
                    <p className="max-w-xs text-xs" style={{ color: "rgba(255,255,255,0.75)" }}>
                      This video is for adults. Your ID is verified.
                    </p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMatureUnlocked(true);
                        syncVideoAudioElement(ref.current, muted, hasBorrowedSound);
                        void ref.current?.play().catch(() => {});
                      }}
                      className="rounded-full px-5 py-2 text-sm font-bold"
                      style={{ backgroundColor: "#fff", color: "#000" }}
                    >
                      Watch 18+ video
                    </button>
                  </>
                ) : matureGate.needsVerification ? (
                  <>
                    <p className="max-w-xs text-sm font-semibold" style={{ color: "#fff" }}>
                      {matureGate.blockedMessage}
                    </p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAgeDialogOpen(true);
                      }}
                      className="rounded-full px-5 py-2 text-sm font-bold"
                      style={{ backgroundColor: "#FE2C55", color: "#fff" }}
                    >
                      Verify my ID
                    </button>
                  </>
                ) : matureGate.needsBirthday ? (
                  <>
                    <p className="max-w-xs text-sm font-semibold" style={{ color: "#fff" }}>
                      {matureGate.blockedMessage}
                    </p>
                    <Link
                      to="/settings"
                      onClick={(e) => e.stopPropagation()}
                      className="rounded-full px-5 py-2 text-sm font-bold"
                      style={{ backgroundColor: "#fff", color: "#000" }}
                    >
                      Open Settings
                    </Link>
                  </>
                ) : (
                  <p className="max-w-xs text-sm font-semibold" style={{ color: "#FE2C55" }}>
                    {matureGate.blockedMessage ?? MATURE_LABEL}
                  </p>
                )}
              </div>
            )}

            {ageDialogOpen && (
              <Suspense fallback={<PanelSkeleton />}>
                <AgeVerificationDialog
                  open={ageDialogOpen}
                  onOpenChange={setAgeDialogOpen}
                  onSubmitted={() => setAgeDialogOpen(false)}
                />
              </Suspense>
            )}

            {isPaid && !paidOwned && previewEnded && (
              <PaidVideoGate
                videoId={video.id}
                kind="short"
                priceCents={video.price_cents ?? 0}
                title={captionText ? captionText.slice(0, 80) : undefined}
                onUnlocked={() => {
                  setPreviewEnded(false);
                  syncVideoAudioElement(ref.current, muted, hasAnyBorrowedSound);
                  void ref.current?.play().catch(() => {});
                }}
              />
            )}

            {hasBorrowedSound && soundSrc && (
              <audio
                ref={soundAudioRef}
                src={soundSrc}
                loop
                muted={muted}
                preload={isNearOrActive ? "auto" : "none"}
                onCanPlay={(e) => {
                  if (
                    e.currentTarget.paused &&
                    isCardActive &&
                    !matureLocked &&
                    (isImage || (ref.current && !ref.current.paused))
                  ) {
                    syncSound(true);
                  }
                }}
                onError={() => setSoundAudioFailed(true)}
                aria-hidden
              />
            )}

            {/*
              Escape hatch for browsers that will not let a page start a
              cross-origin YouTube player with sound (iOS Safari, strict
              autoplay). The shared player is normally off-screen; this grows it
              into a small on-screen player so the viewer's tap lands inside
              YouTube's own frame, which is the one gesture YouTube always
              honours.
            */}
            {ytOverlayMine && (ytOverlayBlocked || ytOverlay.visible) && !matureLocked && (
              <button
                type="button"
                aria-label={ytOverlay.visible ? "Hide sound player" : "Tap to hear the sound"}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (ytOverlay.visible) {
                    setYouTubeSoundOverlayVisible(false);
                    return;
                  }
                  if (muted) onToggleMute();
                  setYouTubeSoundOverlayVisible(true);
                  if (borrowedYouTubeId) {
                    void playYouTubeSoundOverlay({
                      videoId: borrowedYouTubeId,
                      owner: overlayOwnerRef.current,
                      start: youtubeClipStart(sound?.id ?? borrowedYouTubeId),
                      muted: false,
                      volume: 100,
                    });
                  }
                }}
                className="absolute right-3 top-[calc(env(safe-area-inset-top)+6.5rem)] z-20 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm md:top-[3.25rem]"
              >
                {ytOverlay.visible ? (
                  <>
                    <VolumeX className="h-4 w-4" aria-hidden />
                    <span>Hide sound player</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-4 w-4" aria-hidden />
                    <span>Tap to hear the sound</span>
                  </>
                )}
              </button>
            )}

            {/*
              Some songs are not embeddable at all (YouTube error 150). Say so
              instead of leaving the viewer with a silent video and no clue.
            */}
            {ytOverlayFailed && !matureLocked && (
              <div
                aria-live="polite"
                className="absolute right-3 top-[calc(env(safe-area-inset-top)+6.5rem)] z-20 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1.5 text-xs font-semibold text-white/80 backdrop-blur-sm md:top-[3.25rem]"
              >
                <VolumeX className="h-4 w-4" aria-hidden />
                <span>Sound unavailable</span>
              </div>
            )}

            {!isImage && lowData && loadState === "ready" && !playing && !matureLocked && (
              <button
                type="button"
                aria-label="Play video"
                onClick={(e) => {
                  e.stopPropagation();
                  syncVideoAudioElement(ref.current, muted, hasAnyBorrowedSound);
                  void ref.current?.play().catch(() => {});
                  if (hasBorrowedSound) syncSound(true);
                }}
                className="absolute left-1/2 top-1/2 z-[6] flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur"
              >
                <Play className="h-8 w-8 fill-current" />
              </button>
            )}

            {!isImage && !isTikTok && (loadState !== "ready" || showRetryPrompt) && (
              <div className="absolute inset-0 z-[5] flex flex-col items-center justify-center bg-black">
                {posterSrc && (
                  <img
                    src={posterSrc}
                    alt=""
                    aria-hidden
                    className={`absolute inset-0 h-full w-full ${mediaFitClass}`}
                  />
                )}
                {loadState === "error" || showRetryPrompt ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      autoRetriedRef.current = false;
                      setShowRetryPrompt(false);
                      setLoadState("loading");
                      invalidateResolvedVideoUrl(qualitySource.url);
                      setRetry((r) => r + 1);
                    }}
                    className="relative z-10 flex flex-col items-center gap-2 rounded-full bg-black/65 px-5 py-2.5 text-sm font-bold text-white backdrop-blur-sm"
                  >
                    <span>Tap to retry</span>
                  </button>
                ) : loadState === "idle" ? (
                  <div className="relative z-10 flex flex-col items-center gap-2">
                    <button
                      type="button"
                      aria-label="Play video"
                      onClick={(e) => {
                        e.stopPropagation();
                        setManualLoad(true);
                      }}
                      className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur"
                    >
                      <Play className="h-7 w-7 fill-current" />
                    </button>
                  </div>
                ) : (
                  <div className="relative z-10 flex items-center justify-center">
                    <Loader2
                      className="h-8 w-8 animate-spin text-white/80"
                      aria-label="Loading video"
                    />
                  </div>
                )}
              </div>
            )}

            {burst && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
              >
                {christmas ? (
                  <span className="christmas-tree-pop text-[7rem] leading-none drop-shadow-[0_0_24px_rgba(46,204,85,0.8)]">
                    🎄
                  </span>
                ) : (
                  <Heart className="heart-pop h-28 w-28 fill-primary text-primary drop-shadow-[0_0_24px_rgba(255,45,85,0.8)]" />
                )}
              </div>
            )}

            {/* Bottom-left metadata stack pinned 12px from left and 12px above
                bottom nav, clear of right-side action rail (pr-[90px] on mobile,
                rail sits outside card on md+). Order top to bottom with 4px gap:
                1. @username + badge + • time ago
                2. Video Name / Caption (when non-empty)
                3. Sound (always last at the bottom) */}
            <div
              className={`video-caption pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-1 pt-16 md:items-start md:pl-3 md:pr-3 md:text-left ${
                custom.actionRailSide === "left"
                  ? "items-end pl-[90px] pr-3 text-right"
                  : "pl-3 pr-[90px]"
              } ${
                overlayBottomNav
                  ? "pb-[calc(5rem+env(safe-area-inset-bottom))]"
                  : "pb-[calc(12px+env(safe-area-inset-bottom))]"
              } ${custom.topTabsPosition === "bottom" && overlayBottomNav ? "pb-[calc(7.75rem+env(safe-area-inset-bottom))]" : ""}`}
            >
              {custom.showCaptions && (
                <>
                  {reposter && (
                    <Link
                      to="/u/$username"
                      params={{ username: reposter }}
                      aria-label={`View @${reposter}'s profile`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className="repost-label pointer-events-auto flex max-w-[calc(100vw-90px)] items-center gap-1 text-[12px] font-semibold leading-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] md:max-w-full"
                    >
                      <Repeat2 className="h-[13px] w-[13px] shrink-0" aria-hidden />
                      <span className="truncate">@{reposter} reposted</span>
                    </Link>
                  )}

                  {/* Line 1: @username + badge + • time ago */}
                  <div className="flex min-w-0 max-w-[calc(100vw-90px)] items-center gap-1.5 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] md:max-w-full">
                    <Link
                      to="/u/$username"
                      params={{ username: poster }}
                      aria-label={`View @${poster}'s profile`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className="poster-handle pointer-events-auto min-w-0 truncate text-[15px] font-bold leading-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
                    >
                      @{poster}
                    </Link>
                    <VerifiedBadge username={poster} showPlan={false} />
                    {postedLabel && (
                      <span
                        data-testid="video-card-posted-at"
                        className="shrink-0 whitespace-nowrap text-[12px] font-medium leading-tight text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
                      >
                        • {postedLabel}
                      </span>
                    )}
                  </div>

                  {/* Line 2: Video Name / Caption */}
                  {(() => {
                    const videoLabel = currentVideo.title?.trim() || captionText.trim();
                    if (!videoLabel) return null;
                    return (
                      <div
                        data-testid="video-card-caption"
                        className="max-w-[calc(100vw-90px)] md:max-w-full"
                      >
                        <p className="line-clamp-3 break-words text-sm leading-snug text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
                          {renderCaptionParts(videoLabel)}
                        </p>
                      </div>
                    );
                  })()}
                </>
              )}

              {/* Line 3: Sound — always last at the bottom */}
              {custom.showSoundBar && (
                <SoundBar
                  soundId={soundId}
                  title={soundTitle}
                  creatorUsername={sound?.creator_username ?? poster}
                  onOpenSound={!soundId ? () => void openSound() : undefined}
                />
              )}
            </div>
            {!isImage && (
              <div
                onClick={seek}
                className={`group/scrub absolute inset-x-0 h-3 cursor-pointer md:bottom-0 ${
                  overlayBottomNav
                    ? "bottom-[calc(3.5rem+env(safe-area-inset-bottom))]"
                    : "bottom-[env(safe-area-inset-bottom)]"
                }`}
              >
                <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/25 transition-all group-hover/scrub:h-1">
                  <div ref={progressRef} className="h-full bg-white" style={{ width: "0%" }} />
                </div>
              </div>
            )}
            {/* Quality badge — only when the user picked a quality by hand. */}
            {!isImage && qualitySource.badge && (
              <span
                className={`pointer-events-none absolute right-3 z-20 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-bold leading-tight text-white backdrop-blur md:bottom-3 ${
                  overlayBottomNav
                    ? "bottom-[calc(4.25rem+env(safe-area-inset-bottom))]"
                    : "bottom-3"
                }`}
              >
                {qualitySource.badge}
              </span>
            )}
          </div>
        </div>
        <div
          className={`absolute z-20 flex flex-col items-center gap-3.5 md:static md:mb-10 md:gap-3.5 ${
            custom.actionRailSide === "left" ? "left-2.5 md:order-first" : "right-2.5"
          } ${
            custom.actionRailSize === "compact"
              ? "origin-bottom scale-90"
              : custom.actionRailSize === "large"
                ? "origin-bottom scale-110"
                : ""
          } ${
            overlayBottomNav
              ? custom.topTabsPosition === "bottom"
                ? "bottom-[calc(7.4rem+env(safe-area-inset-bottom))]"
                : "bottom-[calc(4.65rem+env(safe-area-inset-bottom))]"
              : "bottom-[calc(3.25rem+env(safe-area-inset-bottom))]"
          }`}
        >
          {/* Avatar + follow badge — TikTok pins the + onto the avatar's chin. */}
          <div className="flex flex-col items-center">
            <Link
              to="/u/$username"
              params={{ username: video.username }}
              aria-label={`View @${video.username}'s profile`}
              className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-primary font-display text-base uppercase text-primary-foreground shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
            >
              {authorAvatar ? (
                <img
                  src={authorAvatar}
                  alt={`@${video.username}`}
                  onError={() => setRawAuthorAvatar(null)}
                  className="h-full w-full object-cover"
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                video.username[0]
              )}
            </Link>
            {custom.showFollowOnCard && video.username !== myUsername && (
              <button
                type="button"
                onClick={toggleFollow}
                aria-label={isFollowing ? "Unfollow" : followRequested ? "Requested" : "Follow"}
                aria-pressed={isFollowing || followRequested}
                className="-mt-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[12px] font-bold leading-none text-black"
              >
                {isFollowing ? "✓" : followRequested ? "⋯" : "+"}
              </button>
            )}
          </div>

          {/* LIKE — tap = like, hold 600ms = Repost / Not interested sheet */}
          <RailButton
            label={custom.showActionCounts ? formatCount(Math.max(likes ?? 0, liked ? 1 : 0)) : ""}
            onClick={handleLikeClick}
            pressed={liked}
            activeClass={christmas ? "text-[#2ecc55]" : "text-[#fe2c55]"}
            onPointerDown={startLikePress}
            onPointerUp={cancelLikePress}
            onPointerLeave={cancelLikePress}
            onPointerCancel={cancelLikePress}
            onContextMenu={(e) => e.preventDefault()}
          >
            {christmas && liked ? (
              <span
                className={`christmas-tree-pop flex h-8 w-8 items-center justify-center text-[28px] leading-none [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))] ${
                  burst ? "heart-pop-btn" : ""
                }`}
                aria-hidden
              >
                🎄
              </span>
            ) : (
              <Heart
                className={`h-8 w-8 [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))] ${
                  liked
                    ? christmas
                      ? "fill-[#2ecc55] text-[#2ecc55]"
                      : "fill-[#fe2c55] text-[#fe2c55]"
                    : "fill-white text-white"
                } ${liked && burst ? "heart-pop-btn" : ""}`}
              />
            )}
          </RailButton>

          {/* COMMENT */}
          <RailButton
            label={custom.showActionCounts ? formatCount(comments) : ""}
            onClick={() => setShowComments(true)}
          >
            <TikTokCommentIcon className="h-8 w-8 [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))]" />
          </RailButton>

          {/* Repost lives in the long-press sheet on the ❤️, not on the rail. */}

          {/* BOOKMARK — yellow once saved, so it reads as "on" at a glance */}
          <RailButton
            label={custom.showActionCounts && isSaved ? "Saved" : ""}
            onClick={(e) => void toggleSave(e)}
            pressed={isSaved}
            activeClass="text-yellow-400"
          >
            <Bookmark
              className={`h-8 w-8 [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))] ${
                isSaved ? "fill-yellow-400 text-yellow-400" : "fill-white text-white"
              }`}
            />
          </RailButton>

          {/* SHARE — Quality & Mute/Unmute live inside this sheet */}
          <RailButton
            label={custom.showActionCounts ? "Share" : ""}
            onClick={() => setShowShare(true)}
          >
            <TikTokShareIcon className="h-8 w-8 text-white [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))]" />
          </RailButton>

          {/* REPORT — lives inside the Share sheet now, not on the rail */}

          {/* SOUND — spinning record, sits with the other actions like TikTok */}
          {soundId ? (
            <Link
              to="/sound/$soundId"
              params={{ soundId }}
              aria-label={`Open sound: ${soundTitle}`}
              title={soundTitle}
              className="flex flex-col items-center"
            >
              <SoundDisc spinning={playing} coverUrl={authorAvatar} />
              {custom.showActionCounts && <SoundRailLabel title={soundTitle} />}
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void openSound()}
              disabled={soundBusy}
              aria-label={`Open sound: ${soundTitle}`}
              title={soundTitle}
              className="flex flex-col items-center bg-transparent p-0 focus-visible:outline-none"
            >
              <SoundDisc spinning={playing} busy={soundBusy} coverUrl={authorAvatar} />
              {custom.showActionCounts && <SoundRailLabel title={soundTitle} />}
            </button>
          )}

          {/* CHRISTMAS GIFT — Nov 15 2026 -> Jan 1 2027 only */}
          {christmas && (
            <RailButton label="Gift" onClick={() => setShowGift(true)}>
              <span className="text-[26px] leading-none drop-shadow-lg" aria-hidden>
                🎁
              </span>
            </RailButton>
          )}
        </div>
      </div>
      {/* Long-press sheet: portaled to body so `.feed-card` containment never clips it behind nav. */}
      {showLikeMenu &&
        (() => {
          const sheet = (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Video options"
              className="fixed inset-0 z-[90] flex items-end justify-center"
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setShowLikeMenu(false)}
                className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
              />
              <div className="sheet-up relative w-full max-w-[430px] rounded-t-2xl bg-[#1c1c1e] p-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] text-white shadow-2xl md:mb-6 md:max-w-sm md:rounded-2xl">
                <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" aria-hidden />
                <button
                  type="button"
                  onClick={() => {
                    setShowLikeMenu(false);
                    void toggleRepost();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-semibold"
                >
                  <Repeat2
                    className={`h-5 w-5 ${reposted ? "text-yellow-400" : "text-white"}`}
                    aria-hidden
                  />
                  <span>{reposted ? "Remove repost" : "Repost"}</span>
                  <span className="ml-auto text-xs font-bold text-white/50">
                    {formatCount(Math.max(repostCount ?? 0, reposted ? 1 : 0))}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={hideVideo}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-semibold"
                >
                  <span className="w-5 text-center text-lg leading-none" aria-hidden>
                    😒
                  </span>
                  <span>Not interested</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowLikeMenu(false)}
                  className="mt-1 w-full rounded-xl px-3 py-3 text-[15px] font-semibold text-white/70"
                >
                  Cancel
                </button>
              </div>
            </div>
          );
          return typeof document !== "undefined" && document.body
            ? createPortal(sheet, document.body)
            : sheet;
        })()}
      {showComments && (
        <Suspense fallback={null}>
          <Comments
            videoId={video.id}
            highlightComment={highlightComment}
            onClose={() => setShowComments(false)}
            onAdded={() => setComments((n) => n + 1)}
          />
        </Suspense>
      )}
      {showGift && (
        <Suspense fallback={<PanelSkeleton />}>
          <ChristmasGiftSheet
            open={showGift}
            onOpenChange={setShowGift}
            videoId={video.id}
            recipientHandle={video.username}
          />
        </Suspense>
      )}
      <QualitySelector
        open={showQuality}
        quality={quality}
        effectiveType={net.effectiveType}
        downlink={net.downlink}
        has4k={qualityEntitlement.has4k}
        has8k={qualityEntitlement.has8k}
        onUpgradeRequired={(planId) => {
          setShowQuality(false);
          const p = planById(planId === "8k" ? "8k" : "4k");
          if (p) setUpgradeQualityPlan(p);
        }}
        onSelect={(next) => {
          setQuality(next);
          toast.success(
            next === "auto"
              ? "Quality set to Auto"
              : `Quality set to ${QUALITY_OPTIONS.find((o) => o.id === next)?.label ?? next}`,
          );
        }}
        onClose={() => setShowQuality(false)}
      />
      {upgradeQualityPlan && (
        <Suspense fallback={null}>
          <PaymentSheet
            plan={upgradeQualityPlan}
            billing="monthly"
            handle={myUsername}
            userId={auth.user?.id}
            sub={qualityEntitlement.sub}
            onClose={() => setUpgradeQualityPlan(null)}
            onSignIn={auth.signIn}
          />
        </Suspense>
      )}
      {showShare && (
        <Suspense fallback={<PanelSkeleton />}>
          <ShareMenu
            video={video}
            qualityLabel={qualityLabel}
            reposted={reposted}
            repostCount={Math.max(repostCount ?? 0, reposted ? 1 : 0)}
            onToggleRepost={() => void toggleRepost()}
            muted={muted}
            onToggleMute={!matureLocked ? handleMuteToggle : undefined}
            onOpenQuality={() => {
              setShowShare(false);
              setShowQuality(true);
            }}
            onClose={() => setShowShare(false)}
            onShared={onShared}
            onReport={() => setShowReport(true)}
            onDeleted={() => setDeleted(true)}
            onEdited={(next) => setEdits((prev) => ({ ...prev, ...next }))}
          />
        </Suspense>
      )}

      <Dialog
        open={showReport}
        onOpenChange={(open) => {
          setShowReport(open);
          if (!open) {
            setReportReason(null);
            setReportDetails("");
          }
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto border-white/15 bg-black text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-white">Report this video</DialogTitle>
            <DialogDescription className="text-white/65">
              Tell us what&apos;s wrong with @{video.username}&apos;s video.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            {REPORT_REASONS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setReportReason(r.id)}
                className={`flex w-full items-start justify-between gap-3 rounded-lg border px-3 py-2.5 text-left text-white ${
                  reportReason === r.id
                    ? "border-[#FE2C55] bg-[#FE2C55]/15"
                    : "border-white/15 bg-black"
                }`}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-white">{r.label}</span>
                  <span className="block text-xs text-white/60">{r.hint}</span>
                </span>
                <span
                  className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    reportReason === r.id ? "border-[#FE2C55] bg-[#FE2C55]" : "border-white/40"
                  }`}
                >
                  {reportReason === r.id && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                </span>
              </button>
            ))}
          </div>

          <textarea
            value={reportDetails}
            onChange={(e) => setReportDetails(e.target.value.slice(0, 1000))}
            rows={3}
            placeholder="Add details (optional)"
            className="w-full resize-none rounded-lg border border-white/15 bg-black px-3 py-2 text-base text-white placeholder:text-white/40 outline-none focus:border-[#FE2C55] sm:text-sm"
          />

          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" className="text-white/80" onClick={() => setShowReport(false)}>
              Cancel
            </Button>
            <Button
              className="bg-[#FE2C55] text-white"
              onClick={() => void submitReport()}
              disabled={!reportReason || submittingReport}
            >
              {submittingReport ? "Sending..." : "Submit"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/**
 * Memoized: the feed re-renders on likes/mute changes and we don't want every
 * offscreen card to re-render with it.
 */
export const VideoCard = memo(VideoCardImpl);

function renderCaptionParts(text: string) {
  const parts = text.split(/(#[\w-]+)/g);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    part.startsWith("#") ? (
      <span key={idx} className="font-semibold text-white">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function TikTokCommentIcon({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className={className}>
      <path
        d="M18 4C9.716 4 3 9.79 3 16.935c0 3.745 1.842 7.118 4.782 9.485-.193 1.72-.96 3.553-2.207 4.79-.34.337-.09.913.385.885 2.752-.163 5.71-1.087 7.64-2.435 1.38.397 2.863.61 4.4.61 8.284 0 15-5.79 15-12.935C33 9.79 26.284 4 18 4Z"
        fill="#ffffff"
      />
      <circle cx="11.75" cy="17" r="1.95" fill="#18181b" />
      <circle cx="18" cy="17" r="1.95" fill="#18181b" />
      <circle cx="24.25" cy="17" r="1.95" fill="#18181b" />
    </svg>
  );
}

function TikTokShareIcon({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className={className}>
      <path
        d="M21.2 6.8c-.45-.44-1.22-.12-1.22.5v4.92C11.35 12.66 5.2 18.2 4.2 27.6c-.07.65.72.97 1.13.45 3.16-4.01 7.62-6.12 14.65-6.25v5.02c0 .63.77.95 1.22.51l11.24-10.02a.72.72 0 0 0 0-1.07L21.2 6.8Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** TikTok-style spinning record used for the sound action. */
function SoundDisc({
  spinning,
  busy,
  coverUrl,
}: {
  spinning?: boolean;
  busy?: boolean;
  coverUrl?: string | null;
}) {
  return (
    <span
      className={`relative flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-zinc-700 via-zinc-900 to-black p-2 shadow-[0_4px_16px_rgba(0,0,0,0.65)] ring-1 ring-white/15 ${
        spinning ? "animate-spin-slow" : ""
      } ${busy ? "animate-pulse opacity-70" : ""}`}
    >
      <span className="pointer-events-none absolute inset-[3px] rounded-full border border-white/10" />
      <span className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-zinc-800">
        {coverUrl ? (
          <img src={coverUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <Music className="h-4 w-4 text-white drop-shadow" />
        )}
      </span>
    </span>
  );
}

/**
 * Shows the sound name once under the spinning record and truncates long
 * titles with an ellipsis rather than duplicating short labels like "JJ".
 */
function SoundRailLabel({ title }: { title: string }) {
  return (
    <span
      className="mt-0.5 block h-[13px] w-[72px] truncate text-center text-[10px] font-bold leading-[13px] text-white drop-shadow"
      aria-hidden
    >
      {title}
    </span>
  );
}

function RailButton({
  children,
  label,
  onClick,
  pressed,
  activeClass = "text-white",
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  onContextMenu,
}: {
  children: React.ReactNode;
  label: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  pressed?: boolean;
  activeClass?: string;
  onPointerDown?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerCancel}
      onContextMenu={onContextMenu}
      className="flex touch-manipulation select-none flex-col items-center bg-transparent p-0 focus-visible:outline-none"
    >
      <span className="flex items-center justify-center">{children}</span>
      {/* Fixed height so an empty label (unsaved bookmark) keeps the same
          rhythm as the others — TikTok spaces all six icons evenly. */}
      <span
        className={`mt-0.5 block h-[14px] text-[12px] font-semibold tabular-nums leading-[14px] [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] ${
          pressed ? activeClass : "text-white"
        }`}
      >
        {label}
      </span>
    </button>
  );
}
