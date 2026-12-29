import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  Check,
  CornerDownRight,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  Pencil,
  Play,
  Repeat2,
  Share2,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { OfflinePaywallDialog } from "@/components/OfflinePaywallDialog";
import { YouTubePlayer } from "@/components/YouTubePlayer";
import { YouTubeEmbed } from "@/components/YouTubeEmbed";
import { FacebookPlayer } from "@/components/FacebookPlayer";
import { normalizeFacebookVideoUrl } from "@/lib/facebook";
import { ReportButton } from "@/components/ReportButton";
import { UserAvatar } from "@/components/UserAvatar";
import { captureVideoScreenshot, resolveSafeHttpUrl } from "@/lib/reportScreenshot";
import { FullVideoCard } from "@/components/FullVideoCard";
import { PaidVideoGate } from "@/components/PaidVideoGate";
import { useVideoOwnership } from "@/lib/paidVideos";
import { MATURE_LABEL, useMatureGate } from "@/lib/matureVideos";
import { PreRollAd } from "@/components/PreRollAd";
import { CreatorPreRollAd } from "@/components/CreatorPreRollAd";
import { isFacebookFullVideo, isYouTubeFullVideo, videoPreRollKind } from "@/lib/creatorVideoAds";
import { takePreRoll } from "@/lib/adBreaks";
import { hasAdFreeAccess, usePlanEntitlementSync } from "@/lib/subscriptions";
import { GifGridSkeleton, ListRowSkeleton } from "@/components/Skeletons";
import { useYouTubeDurations, withYouTubeDurations } from "@/lib/useYouTubeDurations";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { getPendingVideo } from "@/lib/pendingUploads";
import { useFullVideoSave } from "@/lib/savedFullVideos";
import { useFullVideoOffline } from "@/lib/useFullVideoOffline";
import { formatBytes } from "@/lib/offline";
import { fetchVideoById } from "@/lib/loop";
import { recordWatchHistory } from "@/lib/watchHistory";
import {
  addComment,
  deleteFullVideo,
  finalizeFullVideo,
  formatViews,
  getFullVideo,
  getMyReaction,
  getReactionCounts,
  incrementFullVideoViews,
  isShortFormFullVideo,
  listComments,
  listRelatedVideos,
  resolveFullVideoUrl,
  setReaction,
  storageObjectSize,
  STORAGE_PREFIX,
  timeAgo,
  toggleCommentLike,
  type FullVideo,
  type FullVideoComment,
  type Reaction,
} from "@/lib/fullVideos";
import { followUser, unfollowUser } from "@/lib/follow";
import {
  cancelFollowRequest,
  getFollowRelation,
  isVideoOwnerPrivateAndLocked,
  type FollowRelationStatus,
} from "@/lib/privateAccount";

const AgeVerificationDialog = lazy(() =>
  import("@/components/AgeVerificationDialog").then((m) => ({ default: m.AgeVerificationDialog })),
);
const EditFullVideoDialog = lazy(() =>
  import("@/components/EditFullVideoDialog").then((m) => ({ default: m.EditFullVideoDialog })),
);
const FullVideoShareMenu = lazy(() =>
  import("@/components/FullVideoShareMenu").then((m) => ({ default: m.FullVideoShareMenu })),
);
const GifPicker = lazy(() =>
  import("@/components/GifPicker").then((m) => ({ default: m.GifPicker })),
);
const WATCH_COMMENTS_PAGE_SIZE = 10;

export const Route = createFileRoute("/watch/$id")({
  staticData: { sitemap: true },
  head: ({ params }) => ({
    links: [
      { rel: "canonical", href: `https://coolerup.lovable.app/watch/${encodeURIComponent(params.id)}` },
    ],
    meta: [
      {
        property: "og:url",
        content: `https://coolerup.lovable.app/watch/${encodeURIComponent(params.id)}`,
      },
      { title: "Watch — Coolerup" },
      { name: "description", content: "Watch full-length videos on Coolerup." },
      { property: "og:title", content: "Watch — Coolerup" },
      {
        property: "og:description",
        content: "Watch full-length videos on Coolerup.",
      },
      { property: "og:type", content: "video.other" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: WatchPage,
});

function WatchPage() {
  const { id } = useParams({ from: "/watch/$id" });
  const auth = useAuth();
  const navigate = useNavigate();
  usePlanEntitlementSync(auth.handle);
  const adFree = hasAdFreeAccess(auth.handle);
  const playerWrapRef = useRef<HTMLDivElement>(null);

  // A video opened from the Videos tab plays a short ad first. The note is read
  // after mount so the server render and the first client render agree, and it
  // is read only once per video: the note is consumed on the way out, so a
  // second read (dev's double effect run) would silently cancel the ad.
  const [preRoll, setPreRoll] = useState(false);
  const [adChecked, setAdChecked] = useState(false);
  const adCheckedFor = useRef<string | null>(null);
  useEffect(() => {
    if (adCheckedFor.current !== id) {
      adCheckedFor.current = id;
      setPreRoll(takePreRoll(id));
      setAdChecked(true);
      setPlayerMuted(false);
    }
    // Account plan sync can finish after the marker is read.
    if (adFree) setPreRoll(false);
  }, [id, adFree]);

  const [video, setVideo] = useState<FullVideo | null>(null);
  const [related, setRelated] = useState<FullVideo[]>([]);
  const [src, setSrc] = useState("");
  const [poster, setPoster] = useState("");
  const [renditions, setRenditions] = useState<{
    "8k"?: string | null;
    "4k"?: string | null;
    "1080p"?: string | null;
    "720p"?: string | null;
    "480p"?: string | null;
  }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [likes, setLikes] = useState(0);
  const [dislikes, setDislikes] = useState(0);
  const [myReaction, setMyReaction] = useState<Reaction | null>(null);

  const [followStatus, setFollowStatus] = useState<FollowRelationStatus>("none");
  const [privateLocked, setPrivateLocked] = useState(false);
  // Saved state lives in a shared store, so a video saved here shows the same
  // yellow button on the /videos grid and in the "Up next" rail.
  const { saved, toggle: toggleSave } = useFullVideoSave(video?.id ?? id);
  // Offline download state is shared with the /videos grid badge and share sheet.
  const offline = useFullVideoOffline(video ?? ({ id } as FullVideo));
  const [editing, setEditing] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [playerMuted, setPlayerMuted] = useState(false);

  const [comments, setComments] = useState<FullVideoComment[]>([]);
  const [commentsHasMore, setCommentsHasMore] = useState(false);
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);
  const commentsSentinelRef = useRef<HTMLDivElement | null>(null);
  const commentsLoadingMoreRef = useRef(false);
  const [commentText, setCommentText] = useState("");
  const [commentGif, setCommentGif] = useState<string | null>(null);
  const [commentGifCredit, setCommentGifCredit] = useState<string | null>(null);
  const [showGifs, setShowGifs] = useState(false);
  const [posting, setPosting] = useState(false);
  /** The comment being answered; null means a fresh top-level comment. */
  const [replyTo, setReplyTo] = useState<FullVideoComment | null>(null);

  const viewCounted = useRef(false);

  // The rail reuses the grid card, so YouTube picks there need the same
  // backfilled duration badge the /videos grid gets.
  const applyRelatedDurations = useCallback((durations: Record<string, number>) => {
    setRelated((list) => withYouTubeDurations(list, durations));
  }, []);
  useYouTubeDurations(related, applyRelatedDurations);

  /* ---------------- load video ---------------- */

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    viewCounted.current = false;

    void (async () => {
      try {
        const row = await getFullVideo(id);
        if (!alive) return;
        if (!row) {
          const shortMatch = await fetchVideoById(id).catch(() => null);
          if (!alive) return;
          if (shortMatch?.video || shortMatch?.privateLocked) {
            void navigate({ to: "/v/$id", params: { id }, replace: true });
            return;
          }
          setError("That video could not be found.");
          setLoading(false);
          return;
        }
        setVideo(row);

        const locked = await isVideoOwnerPrivateAndLocked(row.id, auth.user?.id, "full_videos");
        if (!alive) return;
        setPrivateLocked(locked);
        if (locked) {
          setSrc("");
          setPoster("");
          setComments([]);
          setCommentsHasMore(false);
          setLoading(false);
          return;
        }

        // Still uploading? If this tab did the upload we have the file on
        // disk, so play that instead of waiting for the object to exist.
        const local = row.status === "processing" ? getPendingVideo(row.id) : undefined;

        const [main, thumb, uhd8k, uhd4k, hd, sd, low] = await Promise.all([
          resolveFullVideoUrl(row.video_url),
          resolveFullVideoUrl(row.thumbnail_url),
          resolveFullVideoUrl(row.video_8k_url ?? row.video_url),
          resolveFullVideoUrl(row.video_4k_url ?? row.video_url),
          resolveFullVideoUrl(row.video_1080_url),
          resolveFullVideoUrl(row.video_720_url),
          resolveFullVideoUrl(row.video_480_url),
        ]);
        if (!alive) return;
        const localOrMain = local ? local.objectUrl : main;
        setSrc(localOrMain);
        setPoster(local?.thumbUrl ?? thumb);
        setRenditions({
          "8k": uhd8k || localOrMain || null,
          "4k": uhd4k || localOrMain || null,
          "1080p": hd || null,
          "720p": sd || null,
          "480p": low || null,
        });

        const [counts, relatedRows] = await Promise.all([
          getReactionCounts(row.id),
          listRelatedVideos(row),
        ]);
        if (!alive) return;
        setLikes(counts.likes);
        setDislikes(counts.dislikes);
        setRelated(relatedRows);

        if (auth.user) {
          const mine = await getMyReaction(row.id, auth.user.id);
          if (alive) setMyReaction(mine);
        }

        const rows = await listComments(row.id, auth.user?.id ?? null, {
          limit: WATCH_COMMENTS_PAGE_SIZE,
          offset: 0,
        });
        if (alive) {
          setComments(rows);
          setCommentsHasMore(rows.length === WATCH_COMMENTS_PAGE_SIZE);
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "Could not load this video.");
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [id, auth.user]);

  const loadMoreComments = useCallback(async () => {
    if (!video?.id || commentsLoadingMoreRef.current || !commentsHasMore) return;
    commentsLoadingMoreRef.current = true;
    setLoadingMoreComments(true);
    try {
      const nextRows = await listComments(video.id, auth.user?.id ?? null, {
        limit: WATCH_COMMENTS_PAGE_SIZE,
        offset: comments.length,
      });
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...nextRows.filter((c) => !seen.has(c.id))];
      });
      setCommentsHasMore(nextRows.length === WATCH_COMMENTS_PAGE_SIZE);
    } catch {
      // keep existing comments if loading more fails
    } finally {
      commentsLoadingMoreRef.current = false;
      setLoadingMoreComments(false);
    }
  }, [video?.id, auth.user?.id, commentsHasMore, comments.length]);

  useEffect(() => {
    const el = commentsSentinelRef.current;
    if (!el || !commentsHasMore || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadMoreComments();
      },
      { rootMargin: "160px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [commentsHasMore, loadMoreComments, comments.length]);

  /* ---------------- poll while the upload finishes ---------------- */

  useEffect(() => {
    if (video?.status !== "processing") return;
    let alive = true;

    /** Swap the player over to the real object once it is playable. */
    const adopt = async (row: FullVideo) => {
      const [main, thumb] = await Promise.all([
        resolveFullVideoUrl(row.video_url),
        resolveFullVideoUrl(row.thumbnail_url),
      ]);
      if (!alive) return;
      setVideo(row);
      setSrc(main);
      setPoster(thumb);
    };

    const tick = async () => {
      try {
        const row = await getFullVideo(video.id);
        if (!alive || !row) return;

        if (row.status === "ready") {
          await adopt(row);
          return;
        }
        if (row.status === "failed") {
          setVideo(row);
          return;
        }

        // Still `processing`, and this browser isn't the one uploading. The
        // bytes may have landed while the row never got flipped to `ready`
        // (tab closed at 99%, the finalize call failed, etc). Compare what is
        // actually in storage against the expected size and finish the job.
        if (getPendingVideo(row.id)) return;
        if (row.video_url.startsWith(STORAGE_PREFIX)) {
          const path = row.video_url.slice(STORAGE_PREFIX.length);
          const size = await storageObjectSize(path);
          const expected = row.expected_bytes ?? 0;
          if (size && size > 0 && (expected === 0 || size >= expected)) {
            await finalizeFullVideo(row.id, {
              videoUrl: row.video_url,
              thumbnailUrl: row.thumbnail_url,
            });
            const healed = await getFullVideo(row.id);
            if (healed) await adopt(healed);
          }
        }
      } catch {
        // Keep polling; a transient failure is not worth surfacing here.
      }
    };

    void tick();
    const timer = setInterval(() => void tick(), 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [video?.status, video?.id]);

  const recordWatchedVideo = useCallback(() => {
    if (!auth.user?.id || !video) return;
    const isYt = Boolean(video.is_youtube && video.youtube_id);
    const isTt = Boolean(video.is_tiktok && video.tiktok_id);
    const isFb = isFacebookFullVideo(video);
    const ytThumb = isYt
      ? `https://i.ytimg.com/vi/${encodeURIComponent(video.youtube_id!)}/hqdefault.jpg`
      : "";
    void recordWatchHistory(auth.user.id, {
      videoId: video.id,
      source: isYt ? "youtube" : isTt ? "tiktok" : "videos",
      title: video.title,
      creator: video.username,
      thumbnailUrl: poster || video.thumbnail_url || ytThumb,
      videoUrl: video.video_url,
      sourceUrl: isYt
        ? `https://www.youtube.com/watch?v=${encodeURIComponent(video.youtube_id!)}`
        : isTt || isFb
          ? video.video_url
          : "",
      watchRouteId: video.id,
      youtubeId: isYt ? (video.youtube_id ?? "") : "",
    });
  }, [auth.user?.id, poster, video]);

  /* ---------------- subscription / follow state ---------------- */

  useEffect(() => {
    if (!auth.user || !video) {
      setFollowStatus("none");
      return;
    }
    let alive = true;
    void getFollowRelation(auth.user.id, video.username).then((status) => {
      if (alive) setFollowStatus(status);
    });
    return () => {
      alive = false;
    };
  }, [auth.user, video]);

  /* ---------------- actions ---------------- */

  /** Only the uploader can rename, re-tag or delete their own video. */
  const isOwner = !!auth.user && !!video && video.user_id === auth.user.id;

  /* ---------------- paid videos ---------------- */

  /** A paid video is only "paid" once it has a real price attached. */
  const isPaid = Boolean(video?.is_paid) && (video?.price_cents ?? 0) > 0;
  const paidOwned = useVideoOwnership(video?.id ?? null, "full", isPaid);
  /** The uploader always sees their own video; buyers see it once they've paid. */
  const showPaidLock = isPaid && !isOwner && !paidOwned;

  /* ---------------- 18+ mature videos ---------------- */

  // The creator's 18+ flag plus the viewer's account birthday. Under-18
  // accounts are blocked outright; adults unlock with one tap. No camera.
  const matureGate = useMatureGate(video);
  const [matureUnlocked, setMatureUnlocked] = useState(false);
  const [ageDialogOpen, setAgeDialogOpen] = useState(false);
  const matureLocked = matureGate.mature && (!matureUnlocked || !matureGate.allowed);

  /**
   * True when the row exists but the bytes are still in flight AND this browser
   * isn't the one holding the file — i.e. a stranger who has nothing to play.
   * The uploader keeps their local-copy player, so they never see this.
   */
  const waitingForUpload = video?.status === "processing" && !getPendingVideo(video.id);

  /**
   * The upload died. Only the owner can do anything about it. Also true when
   * the row is stuck on `processing` but carries an error — that happens on a
   * database that hasn't had `upload_recovery_sql.sql` run, where the `failed`
   * status is rejected and only the reason is stored.
   */
  const uploadFailed =
    video?.status === "failed" || (video?.status === "processing" && !!video?.upload_error);

  /** Finished uploading, but there is still no playable source. */
  const unplayable = !waitingForUpload && !uploadFailed && !!video && !src;

  async function removeFailed() {
    if (!video || !auth.user) return;
    try {
      await deleteFullVideo(video.id, auth.user.id);
      toast.success("Removed.");
      void navigate({ to: "/videos" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove this video.");
    }
  }

  const countView = useCallback(() => {
    if (!video || viewCounted.current) return;
    viewCounted.current = true;
    if (auth.user?.id && video.user_id && auth.user.id === video.user_id) return;
    void incrementFullVideoViews(video.id).then((saved) => {
      if (saved) setVideo((v) => (v?.id === video.id ? { ...v, views: Number(v.views) + 1 } : v));
    });
  }, [auth.user?.id, video]);

  const react = async (next: Reaction) => {
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    if (!video) return;
    const target = myReaction === next ? null : next;

    // Optimistic update, then reconcile.
    const prev = { likes, dislikes, mine: myReaction };
    setMyReaction(target);
    setLikes((n) => n + (target === "like" ? 1 : 0) - (prev.mine === "like" ? 1 : 0));
    setDislikes((n) => n + (target === "dislike" ? 1 : 0) - (prev.mine === "dislike" ? 1 : 0));

    try {
      await setReaction(video.id, auth.user.id, target);
    } catch {
      setLikes(prev.likes);
      setDislikes(prev.dislikes);
      setMyReaction(prev.mine);
      toast.error("Could not save your reaction.");
    }
  };

  const toggleSubscribe = async () => {
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    if (!video) return;
    const handle = auth.handle ?? auth.name ?? "you";

    if (followStatus === "following") {
      setFollowStatus("none");
      const res = await unfollowUser({
        followerId: auth.user.id,
        followingUsername: video.username,
      });
      if (!res.ok) {
        setFollowStatus("following");
        toast.error(res.error ?? "Could not unfollow.");
      }
      return;
    }

    if (followStatus === "requested") {
      setFollowStatus("none");
      const res = await cancelFollowRequest(auth.user.id, video.username);
      if (!res.ok) {
        setFollowStatus("requested");
        toast.error(res.error ?? "Could not cancel request.");
      }
      return;
    }

    const res = await followUser({
      followerId: auth.user.id,
      followerUsername: handle,
      followingUsername: video.username,
    });
    if (!res.ok) {
      toast.error(res.error ?? "Could not follow.");
      return;
    }
    if (res.status === "requested") {
      setFollowStatus("requested");
      toast.success("Follow request sent");
    } else {
      setFollowStatus("following");
      setPrivateLocked(false);
    }
  };

  const repost = () => {
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    toast.success("Reposted");
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    const body = commentText.trim();
    if ((!body && !commentGif) || !video) return;

    setPosting(true);
    try {
      // Replies to a reply attach to the same top-level comment, so a thread
      // never nests deeper than one level.
      const parentId = replyTo ? (replyTo.parent_id ?? replyTo.id) : null;
      const row = await addComment(
        video.id,
        auth.user.id,
        auth.handle ?? auth.name ?? "you",
        body,
        parentId,
        commentGif,
        commentGifCredit,
      );
      setComments((c) => [row, ...c]);
      setCommentText("");
      setCommentGif(null);
      setCommentGifCredit(null);
      setShowGifs(false);
      setReplyTo(null);
    } catch {
      toast.error("Could not post your comment.");
    } finally {
      setPosting(false);
    }
  };

  /** Optimistically flip a comment's like, then settle on the server value. */
  const likeComment = async (comment: FullVideoComment) => {
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    const nextLiked = !comment.liked_by_me;
    setComments((list) =>
      list.map((c) =>
        c.id === comment.id
          ? { ...c, liked_by_me: nextLiked, like_count: c.like_count + (nextLiked ? 1 : -1) }
          : c,
      ),
    );
    try {
      const result = await toggleCommentLike(comment.id, auth.user.id, comment.liked_by_me);
      setComments((list) =>
        list.map((c) =>
          c.id === comment.id
            ? { ...c, liked_by_me: result.liked, like_count: result.like_count }
            : c,
        ),
      );
    } catch {
      // Put it back the way it was.
      setComments((list) =>
        list.map((c) =>
          c.id === comment.id
            ? { ...c, liked_by_me: comment.liked_by_me, like_count: comment.like_count }
            : c,
        ),
      );
      toast.error("Could not save your like.");
    }
  };

  /* ---------------- render ---------------- */

  if (loading) {
    return (
      <div
        role="status"
        aria-label="Loading video"
        className="min-h-dvh w-full bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-white"
      >
        <div className="mx-auto w-full max-w-6xl space-y-4 px-3 py-4 text-white">
          <div className="aspect-video w-full animate-pulse rounded-xl bg-white/10" />
          <div className="h-5 w-2/3 animate-pulse rounded bg-white/10" />
          <ListRowSkeleton count={3} />
        </div>
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="min-h-dvh w-full bg-background px-4 py-16 text-center text-white">
        <p className="text-base font-semibold">{error ?? "Video not found"}</p>
        <Link to="/videos" className="mt-4 inline-block text-sm underline">
          Browse videos
        </Link>
      </div>
    );
  }

  const isFacebook = isFacebookFullVideo(video);
  const facebookUrl = isFacebook
    ? (normalizeFacebookVideoUrl(video.facebook_url ?? video.video_url) ?? video.video_url)
    : null;
  const preRollKind = videoPreRollKind(
    preRoll,
    adFree || isShortFormFullVideo(video),
    video.ad_video_url,
    isYouTubeFullVideo(video) || isFacebook,
  );

  return (
    <div className="mx-auto w-full max-w-6xl px-0 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)] sm:px-3">
      <div className="flex items-center gap-2 px-3 py-2">
        <Link to="/videos" aria-label="Back to videos" className="rounded-full p-1 text-white">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <span className="text-sm font-semibold">Watch</span>
      </div>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-6">
        <div className="min-w-0">
          <div ref={playerWrapRef} className="relative">
            {!adChecked ? null : preRollKind !== "none" &&
              !privateLocked &&
              !matureLocked &&
              !showPaidLock ? (
              preRollKind === "creator" && video.ad_video_url ? (
                <CreatorPreRollAd
                  key={`${id}:${video.ad_video_url}`}
                  adUrl={video.ad_video_url}
                  onDone={() => setPreRoll(false)}
                />
              ) : (
                <PreRollAd onDone={() => setPreRoll(false)} />
              )
            ) : privateLocked ? (
              <div className="mx-3 mt-2 flex aspect-video flex-col items-center justify-center gap-3 rounded-xl border border-white/15 bg-black text-center text-white sm:mx-0">
                <span className="flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-white/10">
                  <Lock className="h-6 w-6" />
                </span>
                <div className="px-6">
                  <p className="text-base font-bold">This account is private</p>
                  <p className="mt-1 text-sm text-white/75">Follow to see their videos</p>
                </div>
              </div>
            ) : matureLocked ? (
              <div className="relative mx-3 mt-2 aspect-video overflow-hidden rounded-xl bg-black text-center sm:mx-0">
                {poster && (
                  <img
                    src={poster}
                    alt=""
                    aria-hidden
                    className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl"
                  />
                )}
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 px-6">
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/70 text-2xl">
                    🔒
                  </span>
                  <p className="text-base font-bold" style={{ color: "#fff" }}>
                    {MATURE_LABEL}
                  </p>
                  {matureGate.allowed ? (
                    <>
                      <p className="max-w-sm text-xs" style={{ color: "rgba(255,255,255,0.75)" }}>
                        This video is for adults. Your ID is verified.
                      </p>
                      <button
                        type="button"
                        onClick={() => setMatureUnlocked(true)}
                        className="rounded-full px-5 py-2 text-sm font-bold"
                        style={{ backgroundColor: "#fff", color: "#000" }}
                      >
                        Watch 18+ video
                      </button>
                    </>
                  ) : matureGate.needsVerification ? (
                    <>
                      <p className="max-w-sm text-sm font-semibold" style={{ color: "#fff" }}>
                        {matureGate.blockedMessage}
                      </p>
                      <button
                        type="button"
                        onClick={() => setAgeDialogOpen(true)}
                        className="rounded-full px-5 py-2 text-sm font-bold"
                        style={{ backgroundColor: "#FE2C55", color: "#fff" }}
                      >
                        Verify my ID
                      </button>
                    </>
                  ) : matureGate.needsBirthday ? (
                    <>
                      <p className="max-w-sm text-sm font-semibold" style={{ color: "#fff" }}>
                        {matureGate.blockedMessage}
                      </p>
                      <Link
                        to="/settings"
                        className="rounded-full px-5 py-2 text-sm font-bold"
                        style={{ backgroundColor: "#fff", color: "#000" }}
                      >
                        Open Settings
                      </Link>
                    </>
                  ) : (
                    <p className="max-w-sm text-sm font-semibold" style={{ color: "#FE2C55" }}>
                      {matureGate.blockedMessage ?? MATURE_LABEL}
                    </p>
                  )}
                </div>
                {ageDialogOpen && (
                  <Suspense fallback={null}>
                    <AgeVerificationDialog
                      open={ageDialogOpen}
                      onOpenChange={setAgeDialogOpen}
                      onSubmitted={() => setAgeDialogOpen(false)}
                    />
                  </Suspense>
                )}
              </div>
            ) : waitingForUpload ? (
              // The object isn't in storage yet, so there is nothing to play.
              // Show an honest placeholder instead of a dead player; the poll
              // above swaps this out the moment the upload finishes.
              <div className="mx-3 mt-2 flex aspect-video flex-col items-center justify-center gap-3 rounded-xl bg-muted text-center sm:mx-0">
                <Loader2 className="size-7 animate-spin text-muted-foreground" />
                <div className="px-6">
                  <p className="text-sm font-semibold">This video is still uploading</p>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    It'll start playing here on its own — no need to refresh.
                  </p>
                </div>
              </div>
            ) : uploadFailed ? (
              <div className="mx-3 mt-2 flex aspect-video flex-col items-center justify-center gap-3 rounded-xl bg-muted text-center sm:mx-0">
                <div className="px-6">
                  <p className="text-sm font-semibold">This upload didn't finish</p>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    {isOwner
                      ? (video.upload_error ?? "The file never finished uploading.")
                      : "The owner can re-upload it."}
                  </p>
                  {isOwner && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void navigate({ to: "/upload-full" })}
                        className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
                      >
                        Upload again
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeFailed()}
                        className="rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-secondary-foreground"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : unplayable ? (
              <div className="mx-3 mt-2 flex aspect-video flex-col items-center justify-center gap-3 rounded-xl bg-muted text-center sm:mx-0">
                <div className="px-6">
                  <p className="text-sm font-semibold">This video can't be played</p>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    {isOwner
                      ? "The file isn't in storage. Upload it again to fix this."
                      : "The file is missing from storage."}
                  </p>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => void navigate({ to: "/upload-full" })}
                      className="mt-4 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
                    >
                      Upload again
                    </button>
                  )}
                </div>
              </div>
            ) : video.is_tiktok && video.tiktok_id ? (
              <div className="mx-3 mt-2 sm:mx-0">
                {/* TikTok provenance, same rule as YouTube: we embed the original
                  and never rehost the file. */}
                <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-card px-3 py-2 text-white">
                  <span className="flex items-center gap-1.5 text-[13px] font-bold">
                    <Play className="size-4 fill-current" /> TikTok
                  </span>
                  <span className="text-[12px] opacity-90">
                    Playing from @{video.tiktok_author || video.username}
                  </span>
                </div>

                <div className="flex justify-center">
                  <div className="aspect-[9/16] w-full max-w-[420px] overflow-hidden bg-black sm:rounded-lg">
                    <iframe
                      className="h-full w-full"
                      title={video.title}
                      src={`https://www.tiktok.com/player/v1/${encodeURIComponent(video.tiktok_id)}?autoplay=1&loop=1&music_info=0&description=0&rel=0&native_context_menu=0`}
                      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                      referrerPolicy="strict-origin-when-cross-origin"
                      allowFullScreen
                    />
                  </div>
                </div>

                <a
                  href={video.video_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:opacity-90"
                >
                  <Play className="size-4 fill-current" />
                  Watch on TikTok
                  <ExternalLink className="size-3.5" />
                </a>
              </div>
            ) : video.is_youtube && video.youtube_id ? (
              <div className="aspect-video w-full overflow-hidden bg-background sm:rounded-xl">
                <YouTubeEmbed
                  key={video.id}
                  videoId={video.youtube_id}
                  title={video.title}
                  onFirstPlay={countView}
                  onWatchThreshold={recordWatchedVideo}
                />
              </div>
            ) : isFacebook && facebookUrl ? (
              <div className="mx-3 mt-2 sm:mx-0">
                <div className="overflow-hidden bg-black sm:rounded-xl">
                  <FacebookPlayer
                    key={video.id}
                    url={facebookUrl}
                    title={video.title}
                    onFirstPlay={countView}
                    onWatchThreshold={recordWatchedVideo}
                  />
                </div>
                <a
                  href={facebookUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-secondary px-4 py-2 text-sm font-semibold text-secondary-foreground transition hover:opacity-90"
                >
                  <Play className="size-4 fill-current" />
                  Watch on Facebook
                  <ExternalLink className="size-3.5" />
                </a>
              </div>
            ) : (
              <YouTubePlayer
                key={video.id}
                src={src}
                poster={poster || undefined}
                sources={renditions}
                onFirstPlay={countView}
                onWatchThreshold={recordWatchedVideo}
                onMutedChange={setPlayerMuted}
                className="sm:rounded-xl"
              />
            )}

            {showPaidLock && (
              <PaidVideoGate
                videoId={video.id}
                kind="full"
                priceCents={video.price_cents ?? 0}
                title={video.title}
                thumbnailUrl={poster || null}
              />
            )}
          </div>

          {video.status === "processing" && (
            <div className="mx-3 mt-3 flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
              <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />
              <span>
                {isOwner
                  ? "Still uploading — you're watching your local copy. It'll be available to everyone the moment it finishes."
                  : "This video is still being uploaded by its owner. This page updates automatically."}
              </span>
            </div>
          )}

          <div className="px-3 pt-3">
            <h1 className="text-[17px] font-bold leading-snug">{video.title}</h1>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
              <Link
                to="/u/$username"
                params={{ username: video.username }}
                className="flex min-w-0 items-center gap-2"
              >
                <UserAvatar
                  username={video.username}
                  userId={video.user_id}
                  className="h-9 w-9 bg-primary text-sm font-bold text-primary-foreground"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">@{video.username}</span>
                  <span className="block text-[12px] text-muted-foreground">
                    {formatViews(video.views)} · {timeAgo(video.created_at)}
                  </span>
                </span>
              </Link>

              {!isOwner && (
                <button
                  type="button"
                  onClick={() => void toggleSubscribe()}
                  className="shrink-0 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black"
                >
                  {followStatus === "following" ? (
                    <span className="flex items-center gap-1">
                      <Check className="h-4 w-4" /> Following
                    </span>
                  ) : followStatus === "requested" ? (
                    "Requested"
                  ) : (
                    "Follow"
                  )}
                </button>
              )}
            </div>

            {/* Action row */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="flex items-center overflow-hidden rounded-full bg-secondary">
                <button
                  type="button"
                  onClick={() => void react("like")}
                  aria-pressed={myReaction === "like"}
                  className={`flex items-center gap-1.5 px-3 py-2 text-sm font-semibold ${
                    myReaction === "like" ? "text-red-500" : "text-secondary-foreground"
                  }`}
                >
                  <ThumbsUp className={`h-4 w-4 ${myReaction === "like" ? "fill-current" : ""}`} />
                  {likes > 0 && likes}
                </button>
                <span className="h-5 w-px bg-border" />
                <button
                  type="button"
                  onClick={() => void react("dislike")}
                  aria-pressed={myReaction === "dislike"}
                  className={`flex items-center gap-1.5 px-3 py-2 text-sm font-semibold ${
                    myReaction === "dislike" ? "text-red-500" : "text-secondary-foreground"
                  }`}
                >
                  <ThumbsDown
                    className={`h-4 w-4 ${myReaction === "dislike" ? "fill-current" : ""}`}
                  />
                  {dislikes > 0 && dislikes}
                </button>
              </div>

              {isOwner && (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-2 text-sm font-semibold text-secondary-foreground"
                >
                  <Pencil className="h-4 w-4" /> Edit
                </button>
              )}
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-2 text-sm font-semibold text-secondary-foreground"
              >
                <Share2 className="h-4 w-4" /> Share
              </button>
              <ReportButton
                username={video.username}
                videoId={video.id}
                target="full_video"
                targetUrl={typeof window !== "undefined" ? window.location.href : null}
                targetText={video.title}
                thumbnailUrl={
                  resolveSafeHttpUrl(poster) ??
                  resolveSafeHttpUrl(video.thumbnail_url) ??
                  (video.is_youtube && video.youtube_id
                    ? `https://i.ytimg.com/vi/${encodeURIComponent(video.youtube_id)}/hqdefault.jpg`
                    : null)
                }
                getScreenshot={() =>
                  captureVideoScreenshot(
                    playerWrapRef.current?.querySelector<HTMLVideoElement>("video") ?? null,
                  )
                }
                label="Report"
                className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-2 text-sm font-semibold text-secondary-foreground transition-colors hover:text-[#FE2C55]"
                iconClassName="h-4 w-4"
              />
              <button
                type="button"
                onClick={toggleSave}
                aria-pressed={saved}
                className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold transition ${
                  saved ? "bg-yellow-400 text-black" : "bg-secondary text-secondary-foreground"
                }`}
              >
                <Bookmark className={`h-4 w-4 ${saved ? "fill-current" : ""}`} />
                {saved ? "Saved" : "Save"}
              </button>
              <button
                type="button"
                onClick={() => void offline.toggle()}
                disabled={
                  offline.progress !== null || video.is_youtube || video.is_tiktok || isFacebook
                }
                aria-pressed={offline.isSaved}
                aria-label={
                  offline.isSaved
                    ? `Remove from offline${offline.savedSize ? ` (${formatBytes(offline.savedSize)})` : ""}`
                    : "Download for offline"
                }
                className={`flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold transition disabled:opacity-80 ${
                  offline.isSaved
                    ? "bg-emerald-600 text-white"
                    : "bg-secondary text-secondary-foreground"
                }`}
              >
                {offline.progress !== null ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : offline.isSaved ? (
                  <Check className="h-4 w-4" />
                ) : offline.offlineUnlocked ? (
                  <Download className="h-4 w-4" />
                ) : (
                  <Lock className="h-4 w-4" />
                )}
                {offline.progress !== null
                  ? `Saving ${offline.progress}%`
                  : offline.isSaved
                    ? "Offline"
                    : offline.offlineUnlocked
                      ? "Download"
                      : "Offline"}
              </button>
              <button
                type="button"
                onClick={repost}
                className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-2 text-sm font-semibold text-secondary-foreground"
              >
                <Repeat2 className="h-4 w-4" /> Repost
              </button>
            </div>

            {video.description && (
              <div className="mt-3 rounded-xl bg-secondary p-3">
                <p className="whitespace-pre-wrap text-sm text-secondary-foreground">
                  {video.description}
                </p>
                {video.tags?.length > 0 && (
                  <p className="mt-2 text-[12px] text-muted-foreground">
                    {video.tags.map((t) => `#${t}`).join(" ")}
                  </p>
                )}
              </div>
            )}

            {/* Comments — a list below the player, not an overlay. */}
            <section className="mt-5">
              {privateLocked ? (
                <div className="rounded-xl border border-white/15 bg-secondary/40 p-6 text-center">
                  <p className="text-sm font-bold">This account is private</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Follow @{video.username} to see comments.
                  </p>
                </div>
              ) : (
                <>
                  <h2 className="text-sm font-bold">{comments.length} Comments</h2>

                  {commentGif && (
                    <div className="relative mt-2 inline-block">
                      <img src={commentGif} alt="Selected GIF" className="max-h-32 rounded-lg" />
                      {commentGifCredit && (
                        <p className="mt-1 text-[10px] font-semibold text-muted-foreground">
                          Made by {commentGifCredit}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setCommentGif(null);
                          setCommentGifCredit(null);
                        }}
                        aria-label="Remove GIF"
                        className="absolute right-1 top-1 rounded-full bg-background/80 p-1"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                  {showGifs && (
                    <Suspense
                      fallback={<GifGridSkeleton className="mt-2 rounded-xl bg-secondary/40 p-3" />}
                    >
                      <GifPicker
                        className="mt-2 rounded-xl bg-secondary/40"
                        onPick={(url, meta) => {
                          setCommentGif(url);
                          setCommentGifCredit(meta?.username ? `@${meta.username}` : null);
                          setShowGifs(false);
                        }}
                        onClose={() => setShowGifs(false)}
                      />
                    </Suspense>
                  )}
                  <form onSubmit={submitComment} className="mt-2 flex items-start gap-2">
                    <input
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder={
                        replyTo
                          ? `Reply to @${replyTo.username}…`
                          : auth.user
                            ? "Add a comment…"
                            : "Sign in to comment"
                      }
                      aria-label="Add a comment"
                      className="min-w-0 flex-1 border-b bg-transparent pb-1 text-sm outline-none focus:border-foreground"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGifs((v) => !v)}
                      aria-pressed={showGifs}
                      className="rounded-full bg-secondary px-3 py-1.5 text-sm font-semibold"
                    >
                      GIF
                    </button>
                    <button
                      type="submit"
                      disabled={(!commentText.trim() && !commentGif) || posting}
                      className="rounded-full bg-secondary px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
                    >
                      {posting ? "Posting…" : replyTo ? "Reply" : "Comment"}
                    </button>
                  </form>

                  {replyTo && (
                    <div className="mt-1.5 flex items-center justify-between text-[12px] text-muted-foreground">
                      <span>Replying to @{replyTo.username}</span>
                      <button
                        type="button"
                        onClick={() => setReplyTo(null)}
                        aria-label="Cancel reply"
                        className="flex items-center gap-0.5 font-semibold hover:text-foreground"
                      >
                        <X className="h-3 w-3" /> Cancel
                      </button>
                    </div>
                  )}

                  <ul className="mt-4 space-y-4">
                    {comments
                      .filter((c) => !c.parent_id)
                      .map((c) => (
                        <li key={c.id}>
                          <CommentRow
                            comment={c}
                            videoId={video.id}
                            onReply={() => setReplyTo(c)}
                            onLike={() => void likeComment(c)}
                          />
                          {comments
                            .filter((r) => r.parent_id === c.id)
                            .slice()
                            .reverse()
                            .map((r) => (
                              <div key={r.id} className="mt-3 pl-10">
                                <CommentRow
                                  comment={r}
                                  videoId={video.id}
                                  onReply={() => setReplyTo(r)}
                                  onLike={() => void likeComment(r)}
                                />
                              </div>
                            ))}
                        </li>
                      ))}
                    {comments.length === 0 && (
                      <li className="text-sm text-muted-foreground">
                        No comments yet. Start the conversation.
                      </li>
                    )}
                  </ul>
                  {commentsHasMore && (
                    <div
                      ref={commentsSentinelRef}
                      className="mt-3 flex flex-col items-center gap-2"
                    >
                      {loadingMoreComments ? (
                        <ListRowSkeleton count={2} />
                      ) : (
                        <button
                          type="button"
                          onClick={() => void loadMoreComments()}
                          className="rounded-full bg-secondary px-4 py-1.5 text-xs font-semibold text-secondary-foreground"
                        >
                          Load more comments
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        </div>

        {/* Up Next rail */}
        <aside className="mt-6 px-3 lg:mt-0">
          <h2 className="mb-2 text-sm font-bold">Up next</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
            {related.map((v) => (
              <FullVideoCard key={v.id} video={v} />
            ))}
            {related.length === 0 && (
              <p className="text-sm text-muted-foreground">No related videos yet.</p>
            )}
          </div>
        </aside>
      </div>

      {video && shareOpen && (
        <Suspense fallback={null}>
          <FullVideoShareMenu
            video={video}
            muted={playerMuted}
            onToggleMute={
              !video.is_youtube &&
              !video.is_tiktok &&
              !isFacebook &&
              !privateLocked &&
              !matureLocked &&
              !waitingForUpload &&
              !uploadFailed &&
              !unplayable
                ? () => {
                    const el = playerWrapRef.current?.querySelector<HTMLVideoElement>("video");
                    if (!el) return;
                    el.muted = !el.muted;
                    setPlayerMuted(el.muted);
                  }
                : undefined
            }
            onClose={() => setShareOpen(false)}
          />
        </Suspense>
      )}

      <OfflinePaywallDialog open={offline.paywallOpen} onClose={offline.closePaywall} />

      {video && auth.user && editing && (
        <Suspense fallback={null}>
          <EditFullVideoDialog
            video={video}
            userId={auth.user.id}
            open={editing}
            onClose={() => setEditing(false)}
            onSaved={setVideo}
            onDeleted={() => void navigate({ to: "/videos" })}
          />
        </Suspense>
      )}
    </div>
  );
}

/** One comment or reply, with a like toggle and a reply affordance. */
function CommentRow({
  comment,
  videoId,
  onReply,
  onLike,
}: {
  comment: FullVideoComment;
  videoId: string;
  onReply: () => void;
  onLike: () => void;
}) {
  return (
    <div className="flex gap-2">
      <UserAvatar
        username={comment.username}
        userId={comment.user_id}
        className="h-8 w-8 bg-muted text-xs font-bold"
      />
      <div className="min-w-0">
        <p className="text-[12px] font-semibold">
          @{comment.username}{" "}
          <span className="font-normal text-muted-foreground">{timeAgo(comment.created_at)}</span>
        </p>
        {comment.body && <p className="whitespace-pre-wrap break-words text-sm">{comment.body}</p>}
        {comment.gif_url && (
          <>
            <img
              src={comment.gif_url}
              alt="GIF"
              loading="lazy"
              className="mt-1 max-h-40 rounded-lg"
            />
            {comment.gif_credit && (
              <p className="mt-0.5 text-[10px] font-semibold text-muted-foreground">
                Made by {comment.gif_credit}
              </p>
            )}
          </>
        )}

        <div className="mt-1 flex items-center gap-3">
          <button
            type="button"
            onClick={onLike}
            aria-pressed={comment.liked_by_me}
            aria-label={comment.liked_by_me ? "Unlike comment" : "Like comment"}
            className={`flex items-center gap-1 text-[12px] font-semibold transition ${
              comment.liked_by_me ? "text-red-500" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <ThumbsUp className={`h-3.5 w-3.5 ${comment.liked_by_me ? "fill-current" : ""}`} />
            {comment.like_count > 0 ? comment.like_count : "Like"}
          </button>

          <button
            type="button"
            onClick={onReply}
            className="flex items-center gap-1 text-[12px] font-semibold text-muted-foreground hover:text-foreground"
          >
            <CornerDownRight className="h-3.5 w-3.5" /> Reply
          </button>

          <ReportButton
            username={comment.username}
            videoId={videoId}
            commentId={comment.id}
            target="comment"
            targetUrl={typeof window !== "undefined" ? window.location.href : null}
            targetText={comment.body?.trim() || (comment.gif_url ? "[GIF comment]" : null)}
            thumbnailUrl={comment.gif_url}
            className="flex items-center gap-1 text-[12px] font-semibold text-muted-foreground hover:text-[#FE2C55]"
            label="Report"
          />
        </div>
      </div>
    </div>
  );
}
