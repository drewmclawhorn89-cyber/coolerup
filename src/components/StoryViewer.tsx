import { useCallback, useEffect, useRef, useState } from "react";
import {
  BadgeCheck,
  Download,
  ExternalLink,
  Eye,
  Heart,
  Loader2,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  Share2,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { safeCopyText } from "@/lib/browserSafe";
import {
  deleteStory,
  fetchLikedStoryIds,
  fetchStoryViewers,
  formatStoryViewTime,
  markStorySeen,
  recordStoryView,
  resolveStoryUrl,
  setStoryLiked,
  STORY_QUICK_REACTIONS,
  type Story,
  type StoryViewerEntry,
} from "@/lib/stories";
import {
  parseStoryPostMeta,
  parseStoryStyleMeta,
  stickerClasses,
  stickerPositionClass,
  storyFilterCss,
  storyOriginalPostHref,
  type SharedPostStoryMeta,
} from "@/lib/storyPostMeta";
import { AddToHighlightSheet } from "@/components/HighlightDialogs";
import { MAX_HIGHLIGHT_TITLE_LENGTH } from "@/lib/storyHighlights";
import { formatCount } from "@/lib/loop";
import { haptic } from "@/lib/prefs";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_STORY_REPLY_LENGTH, sendStoryReply } from "@/lib/storyReplies";

const IMAGE_MS = 5000;
const HOLD_TO_PAUSE_MS = 220;

function HighlightCircleStarIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.5" />
      <path
        d="M12 7.2l1.35 2.75 3.05.44-2.2 2.15.52 3.03L12 14.13l-2.72 1.44.52-3.03-2.2-2.15 3.05-.44L12 7.2z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

export function StoryViewer({
  stories,
  isOwn,
  authorAvatar,
  authorName,
  highlightInfo,
  hasNextUser,
  hasPrevUser,
  onNextUser,
  onPrevUser,
  onAddStory,
  onAddMoreToHighlight,
  onRemoveHighlightItem,
  onRenameHighlight,
  onDeleteHighlight,
  onClose,
  onDeleted,
  onLikeChange,
  onViewChange,
  onOpenPost,
  onOpenProfile,
}: {
  stories: Story[];
  isOwn: boolean;
  authorAvatar?: string | null | undefined;
  authorName?: string | null;
  highlightInfo?: { id: string; title: string } | null;
  hasNextUser?: boolean;
  hasPrevUser?: boolean;
  onNextUser?: () => void;
  onPrevUser?: () => void;
  onAddStory?: (() => void) | undefined;
  onAddMoreToHighlight?: (() => void) | undefined;
  onRemoveHighlightItem?: ((itemId: string) => Promise<void> | void) | undefined;
  onRenameHighlight?: ((title: string) => Promise<void> | void) | undefined;
  onDeleteHighlight?: (() => Promise<void> | void) | undefined;
  onClose: () => void;
  onDeleted: (id: string) => void;
  /** Lets the parent keep its story list in sync with the new like count. */
  onLikeChange?: (storyId: string, liked: boolean, count: number) => void;
  /** Lets the parent keep its story list in sync with the latest view count. */
  onViewChange?: (storyId: string, viewsCount: number) => void;
  /** Optional router navigation handler when a viewer taps the shared post card. */
  onOpenPost?: ((meta: SharedPostStoryMeta) => void) | undefined;
  /** Optional router navigation handler when the author taps a viewer row or header author. */
  onOpenProfile?: ((handle: string) => void) | undefined;
}) {
  const [index, setIndex] = useState(0);
  const auth = useAuth();
  const [reply, setReply] = useState("");
  const [replyFocused, setReplyFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [highlightSheetOpen, setHighlightSheetOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState(highlightInfo?.title ?? "");
  const [viewersByStory, setViewersByStory] = useState<Record<string, StoryViewerEntry[]>>({});
  const [viewersLoading, setViewersLoading] = useState(false);
  const [viewersError, setViewersError] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [holdingPause, setHoldingPause] = useState(false);
  const [muted, setMuted] = useState(false);
  const [reactionBurst, setReactionBurst] = useState<string | null>(null);

  const isHighlight = Boolean(highlightInfo);
  const recordedViewsRef = useRef<Set<string>>(new Set());
  const preloadedViewersRef = useRef<Set<string>>(new Set());
  const reportedViewCountsRef = useRef<Record<string, number>>({});
  const onViewChangeRef = useRef(onViewChange);
  useEffect(() => {
    onViewChangeRef.current = onViewChange;
  }, [onViewChange]);

  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTriggeredRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const paused =
    replyFocused ||
    reply.length > 0 ||
    sending ||
    viewersOpen ||
    optionsOpen ||
    highlightSheetOpen ||
    renameOpen ||
    userPaused ||
    holdingPause;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState("");
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [burst, setBurst] = useState(false);
  const burstTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 0 → 1 progress of the story currently on screen. */
  const [progress, setProgress] = useState(0);
  const progressRef = useRef(0);
  const story = stories[index];

  useEffect(() => {
    if (isHighlight) return;
    fetchLikedStoryIds()
      .then(setLikedIds)
      .catch(() => {});
  }, [isHighlight]);

  const loadViewers = useCallback(
    async (storyId: string, showSpinner = false) => {
      if (!isOwn || !storyId || isHighlight) return;
      if (showSpinner) setViewersLoading(true);
      setViewersError(false);
      try {
        const list = await fetchStoryViewers(storyId);
        setViewersByStory((prev) => ({ ...prev, [storyId]: list }));
        if (reportedViewCountsRef.current[storyId] !== list.length) {
          reportedViewCountsRef.current[storyId] = list.length;
          onViewChangeRef.current?.(storyId, list.length);
        }
      } catch {
        if (showSpinner) setViewersError(true);
      } finally {
        if (showSpinner) setViewersLoading(false);
      }
    },
    [isOwn, isHighlight],
  );

  // Mark seen locally for story ring state & record server view for visitors.
  useEffect(() => {
    if (!story?.id || isHighlight) return;
    markStorySeen(story.id);
    if (isOwn || !auth.user) return;
    if (recordedViewsRef.current.has(story.id)) return;
    recordedViewsRef.current.add(story.id);
    void recordStoryView(story.id);
  }, [story?.id, isOwn, isHighlight, auth.user]);

  // Preload viewers once per story for the author so mini-avatars and live count appear without re-fetch loops.
  useEffect(() => {
    if (!story?.id || !isOwn || isHighlight) return;
    if (preloadedViewersRef.current.has(story.id)) return;
    preloadedViewersRef.current.add(story.id);
    void loadViewers(story.id, false);
  }, [story?.id, isOwn, isHighlight, loadViewers]);

  // Seed counts from the rows we were handed, then keep them local.
  useEffect(() => {
    setCounts((prev) => {
      const next = { ...prev };
      for (const s of stories) {
        if (next[s.id] === undefined) next[s.id] = s.likes_count ?? 0;
      }
      return next;
    });
  }, [stories]);

  useEffect(() => {
    if (!story) return;
    let alive = true;
    setSrc("");
    const parsedStyle = parseStoryStyleMeta(story.media_url);
    setMuted(Boolean(parsedStyle?.muted));
    resolveStoryUrl(story.media_url).then((u) => {
      if (alive) setSrc(u);
    });
    return () => {
      alive = false;
    };
  }, [story?.id]);

  // Every new story starts from zero progress.
  useEffect(() => {
    progressRef.current = 0;
    setProgress(0);
    setUserPaused(false);
  }, [story?.id]);

  const next = useCallback(() => {
    if (index + 1 < stories.length) {
      setIndex(index + 1);
    } else if (onNextUser && hasNextUser !== false) {
      onNextUser();
    } else {
      onClose();
    }
  }, [index, stories.length, onNextUser, hasNextUser, onClose]);

  const nextRef = useRef(next);
  useEffect(() => {
    nextRef.current = next;
  }, [next]);

  const restart = useCallback(() => {
    progressRef.current = 0;
    setProgress(0);
    const video = videoRef.current;
    if (video) {
      try {
        video.currentTime = 0;
      } catch {
        // Some browsers refuse a seek before metadata is ready; harmless.
      }
      if (!paused) void video.play().catch(() => {});
    }
  }, [paused]);

  const prev = useCallback(() => {
    if (index === 0) {
      if (onPrevUser && hasPrevUser) {
        onPrevUser();
        return;
      }
      restart();
      return;
    }
    setIndex((i) => Math.max(0, i - 1));
  }, [index, onPrevUser, hasPrevUser, restart]);

  useEffect(() => {
    if (!story || !src || story.media_type === "video" || paused) return;
    const startedAt = performance.now() - progressRef.current * IMAGE_MS;
    let frame = 0;
    const tick = (now: number) => {
      const ratio = Math.min(1, (now - startedAt) / IMAGE_MS);
      progressRef.current = ratio;
      setProgress(ratio);
      if (ratio >= 1) {
        nextRef.current();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [story?.id, story?.media_type, src, paused]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    if (paused) video.pause();
    else void video.play().catch(() => {});
  }, [paused, muted, src]);

  useEffect(() => {
    setReply("");
    setReplyFocused(false);
    setViewersOpen(false);
    setOptionsOpen(false);
    setHighlightSheetOpen(false);
    setRenameOpen(false);
  }, [story?.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (renameOpen) setRenameOpen(false);
        else if (highlightSheetOpen) setHighlightSheetOpen(false);
        else if (optionsOpen) setOptionsOpen(false);
        else if (viewersOpen) setViewersOpen(false);
        else onClose();
        return;
      }
      if (viewersOpen || optionsOpen || highlightSheetOpen || renameOpen || replyFocused) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        nextRef.current();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        prev();
      } else if (event.key === " ") {
        event.preventDefault();
        setUserPaused((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, onClose, viewersOpen, optionsOpen, highlightSheetOpen, renameOpen, replyFocused]);

  async function submitReply(customMessage?: string) {
    if (!story || sending) return;
    if (!auth.user || !auth.handle) {
      auth.signIn();
      return;
    }
    const textToSend = customMessage ?? reply;
    setSending(true);
    try {
      const result = await sendStoryReply(
        story,
        { id: auth.user.id, handle: auth.handle },
        textToSend,
      );
      if (!result.ok) {
        toast.error(result.error || "Couldn't send reply");
        return;
      }
      if (!customMessage) setReply("");
      toast.success(customMessage ? "Reaction sent" : "Reply sent to their inbox");
    } catch {
      toast.error("Couldn't send reply. Try again.");
    } finally {
      setSending(false);
    }
  }

  function triggerQuickReaction(emoji: string) {
    haptic();
    setReactionBurst(emoji);
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = setTimeout(() => setReactionBurst(null), 850);
    void submitReply(`Reacted ${emoji} to your story`);
  }

  async function shareCurrentStory() {
    if (!story) return;
    const shareUrl = `${globalThis.location?.origin ?? ""}/u/${encodeURIComponent(story.username)}`;
    const shareData = {
      title: `@${story.username}'s story on Coolerup`,
      text: `Check out @${story.username}'s story on Coolerup`,
      url: shareUrl,
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
        return;
      }
      const ok = await safeCopyText(shareUrl);
      if (ok) toast.success("Story link copied");
      else toast.error("Couldn't copy story link");
    } catch {
      /* user cancelled share */
    }
  }

  async function saveCurrentStory() {
    if (!story || !src) return;
    try {
      const res = await fetch(src);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `coolerup-story-${story.username}.${story.media_type === "video" ? "mp4" : "jpg"}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      toast.success("Story saved");
    } catch {
      toast.error("Couldn't save story right now");
    }
  }

  useEffect(() => {
    if (!story) onClose();
  }, [story]);

  useEffect(
    () => () => {
      if (burstTimer.current) clearTimeout(burstTimer.current);
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    },
    [],
  );

  const toggleLike = useCallback(
    async (target: Story) => {
      const wasLiked = likedIds.has(target.id);
      const nextLiked = !wasLiked;
      const base = counts[target.id] ?? target.likes_count ?? 0;
      const nextCount = Math.max(0, base + (nextLiked ? 1 : -1));

      haptic();
      setLikedIds((prev) => {
        const n = new Set(prev);
        if (nextLiked) n.add(target.id);
        else n.delete(target.id);
        return n;
      });
      setCounts((prev) => ({ ...prev, [target.id]: nextCount }));
      onLikeChange?.(target.id, nextLiked, nextCount);

      if (nextLiked) {
        setBurst(true);
        if (burstTimer.current) clearTimeout(burstTimer.current);
        burstTimer.current = setTimeout(() => setBurst(false), 650);
      }

      if (isHighlight) return;

      try {
        await setStoryLiked(target, nextLiked);
      } catch {
        setLikedIds((prev) => {
          const n = new Set(prev);
          if (nextLiked) n.delete(target.id);
          else n.add(target.id);
          return n;
        });
        setCounts((prev) => ({ ...prev, [target.id]: base }));
        onLikeChange?.(target.id, wasLiked, base);
        toast.error("Couldn't update like");
      }
    },
    [counts, likedIds, isHighlight, onLikeChange],
  );

  async function remove() {
    if (!story) return;
    try {
      setOptionsOpen(false);
      await deleteStory(story.id);
      onDeleted(story.id);
      setIndex((i) => Math.max(0, Math.min(i, stories.length - 2)));
    } catch {
      toast.error("Couldn't delete story");
    }
  }

  async function removeFromHighlight() {
    if (!story || !onRemoveHighlightItem) return;
    try {
      setOptionsOpen(false);
      await onRemoveHighlightItem(story.id);
      setIndex((i) => Math.max(0, Math.min(i, stories.length - 2)));
    } catch {
      toast.error("Couldn't remove from highlight");
    }
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onRenameHighlight || !renameDraft.trim()) return;
    try {
      await onRenameHighlight(renameDraft);
      setRenameOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't rename highlight");
    }
  }

  const startHold = () => {
    if (viewersOpen || optionsOpen || highlightSheetOpen || renameOpen || replyFocused) return;
    holdTriggeredRef.current = false;
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(() => {
      holdTriggeredRef.current = true;
      setHoldingPause(true);
    }, HOLD_TO_PAUSE_MS);
  };

  const endHold = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdingPause) setHoldingPause(false);
  };

  if (!story) return null;

  const { postMeta } = parseStoryPostMeta(story.media_url);
  const styleMeta = parseStoryStyleMeta(story.media_url);
  const filterCss = storyFilterCss(styleMeta?.filter);
  const postHref = postMeta ? storyOriginalPostHref(postMeta) : null;
  const liked = likedIds.has(story.id);
  const count = counts[story.id] ?? story.likes_count ?? 0;
  const viewers = viewersByStory[story.id];
  const viewersList = viewers ?? [];
  const viewsCount = viewers ? viewers.length : (story.views_count ?? 0);
  const storyTime = formatStoryViewTime(story.created_at);
  const displayTitle = authorName?.trim() || `@${story.username}`;
  const initial = (story.username[0] ?? "?").toUpperCase();
  const hideChrome = holdingPause;
  const usesContain = styleMeta?.bg === "gradient" || styleMeta?.bg === "black";

  return (
    <div
      className="fixed inset-0 z-50 flex select-none flex-col bg-black"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
      onTouchStart={(event) => {
        if (
          !isOwn ||
          isHighlight ||
          viewersOpen ||
          optionsOpen ||
          highlightSheetOpen ||
          event.touches.length !== 1
        ) {
          return;
        }
        const touch = event.touches[0];
        if (!touch) return;
        touchStartRef.current = { x: touch.clientX, y: touch.clientY };
      }}
      onTouchEnd={(event) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (!start || !isOwn || isHighlight || viewersOpen || optionsOpen || highlightSheetOpen) {
          return;
        }
        const touch = event.changedTouches[0];
        if (!touch) return;
        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;
        if (dy < -55 && Math.abs(dy) > Math.abs(dx) * 1.5) {
          setViewersOpen(true);
          void loadViewers(story.id, viewersByStory[story.id] === undefined);
        }
      }}
    >
      {/* Rounded TikTok-style Story Media Frame */}
      <div className="relative min-h-0 w-full flex-1 overflow-hidden rounded-[20px] bg-zinc-950 sm:mx-auto sm:max-w-[430px]">
        {/* Top dark vignette so progress bars & header are always readable */}
        {!hideChrome && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-20 h-28 bg-gradient-to-b from-black/65 via-black/20 to-transparent"
          />
        )}

        {/* Segmented Progress Bars */}
        {!hideChrome && (
          <div className="absolute inset-x-2.5 top-2.5 z-30 flex gap-1">
            {stories.map((s, i) => {
              const width = i < index ? 100 : i === index ? progress * 100 : 0;
              return (
                <div
                  key={s.id}
                  data-testid="story-progress"
                  data-active={i === index ? "true" : "false"}
                  className="h-[2.5px] flex-1 overflow-hidden rounded-full bg-white/35"
                >
                  <div className="h-full bg-white" style={{ width: `${width}%` }} />
                </div>
              );
            })}
          </div>
        )}

        {/* TikTok Story Header: Avatar (+ cyan add badge), Name · Time, X close */}
        {!hideChrome && (
          <header className="absolute inset-x-3 top-5 z-30 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onOpenProfile) {
                      onClose();
                      onOpenProfile(story.username);
                    }
                  }}
                  aria-label={`View @${story.username}'s profile`}
                  className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#fe2c55] to-[#7a1bff] text-xs font-bold text-white ring-1 ring-white/40"
                >
                  {authorAvatar ? (
                    <img src={authorAvatar} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initial
                  )}
                </button>
                {isOwn && !isHighlight && onAddStory && (
                  <button
                    type="button"
                    aria-label="Add to story"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddStory();
                    }}
                    className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#20d5ec] text-white ring-2 ring-black/60"
                  >
                    <Plus className="h-2.5 w-2.5 stroke-[3]" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onOpenProfile) {
                    onClose();
                    onOpenProfile(story.username);
                  }
                }}
                className="min-w-0 truncate text-left text-[15px] font-semibold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
              >
                <span>{displayTitle}</span>
                {storyTime && (
                  <span className="ml-1.5 font-normal text-white/80">· {storyTime}</span>
                )}
              </button>
            </div>

            <button
              type="button"
              aria-label="Close story"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] transition hover:bg-black/30"
            >
              <X className="h-6 w-6" />
            </button>
          </header>
        )}

        {/* Media Stage */}
        {src &&
          (postMeta ? (
            <div className="relative flex h-full w-full flex-col items-center justify-center px-6 py-16">
              <div className="pointer-events-none absolute inset-0 overflow-hidden bg-black">
                {postMeta.bg === "gradient" ? (
                  <div className="h-full w-full bg-gradient-to-b from-zinc-800 via-zinc-950 to-black" />
                ) : postMeta.bg === "black" ? (
                  <div className="h-full w-full bg-black" />
                ) : story.media_type === "video" ? (
                  <video
                    src={src}
                    muted
                    autoPlay
                    loop
                    playsInline
                    aria-hidden="true"
                    className="h-full w-full scale-125 object-cover opacity-55 blur-2xl brightness-50"
                  />
                ) : (
                  <img
                    src={src}
                    alt=""
                    aria-hidden="true"
                    className="h-full w-full scale-125 object-cover opacity-55 blur-2xl brightness-50"
                  />
                )}
              </div>

              <div className="relative z-10 aspect-[9/15] max-h-[66dvh] w-full max-w-[300px] overflow-hidden rounded-2xl border border-white/15 bg-zinc-900 shadow-2xl">
                {story.media_type === "video" ? (
                  <video
                    ref={videoRef}
                    key={story.id}
                    src={src}
                    autoPlay
                    playsInline
                    muted={muted}
                    onEnded={() => {
                      if (!paused) next();
                    }}
                    onTimeUpdate={(event) => {
                      const video = event.currentTarget;
                      if (!video.duration || !Number.isFinite(video.duration)) return;
                      const ratio = Math.min(1, video.currentTime / video.duration);
                      progressRef.current = ratio;
                      setProgress(ratio);
                    }}
                    onDoubleClick={() => void toggleLike(story)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <img
                    key={story.id}
                    src={src}
                    alt="Story"
                    onDoubleClick={() => void toggleLike(story)}
                    className="h-full w-full object-cover"
                  />
                )}

                <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent px-3.5 pt-3 pb-6">
                  <p className="truncate text-xs font-semibold text-white drop-shadow">
                    @{postMeta.author}
                  </p>
                </div>

                {postMeta.caption && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3.5 pt-8 pb-3.5">
                    <p className="line-clamp-2 text-xs leading-snug text-white/95 drop-shadow">
                      {postMeta.caption}
                    </p>
                  </div>
                )}
              </div>

              {postMeta.note && (
                <p className="relative z-10 mt-3 max-w-[300px] rounded-xl bg-black/65 px-3.5 py-2 text-center text-sm font-semibold text-white shadow-lg backdrop-blur-sm">
                  {postMeta.note}
                </p>
              )}

              {postHref && !hideChrome && (
                <a
                  href={postHref}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (onOpenPost) {
                      event.preventDefault();
                      onClose();
                      onOpenPost(postMeta);
                    } else {
                      onClose();
                    }
                  }}
                  className="relative z-30 mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-white/25 active:scale-95"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Watch @{postMeta.author}&apos;s post</span>
                </a>
              )}
            </div>
          ) : (
            <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
              {styleMeta?.bg === "gradient" && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-b from-zinc-800 via-zinc-950 to-black"
                />
              )}

              {story.media_type === "video" ? (
                <video
                  ref={videoRef}
                  key={story.id}
                  src={src}
                  autoPlay
                  playsInline
                  muted={muted}
                  style={filterCss ? { filter: filterCss } : undefined}
                  onEnded={() => {
                    if (!paused) next();
                  }}
                  onTimeUpdate={(event) => {
                    const video = event.currentTarget;
                    if (!video.duration || !Number.isFinite(video.duration)) return;
                    const ratio = Math.min(1, video.currentTime / video.duration);
                    progressRef.current = ratio;
                    setProgress(ratio);
                  }}
                  onDoubleClick={() => void toggleLike(story)}
                  className={`relative z-10 h-full w-full ${
                    usesContain ? "object-contain" : "object-cover"
                  }`}
                />
              ) : (
                <img
                  key={story.id}
                  src={src}
                  alt="Story"
                  style={filterCss ? { filter: filterCss } : undefined}
                  onDoubleClick={() => void toggleLike(story)}
                  className={`relative z-10 h-full w-full ${
                    usesContain ? "object-contain" : "object-cover"
                  }`}
                />
              )}

              {styleMeta?.text && (
                <p
                  data-testid="story-text-sticker"
                  className={`pointer-events-none absolute inset-x-6 z-20 mx-auto max-w-[320px] text-center text-xl leading-snug ${stickerPositionClass(
                    styleMeta.textPos,
                  )} ${stickerClasses(styleMeta)}`}
                >
                  {styleMeta.text}
                </p>
              )}
            </div>
          ))}

        {burst && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
          >
            <Heart className="heart-pop h-24 w-24 fill-white/95 text-white drop-shadow-[0_0_24px_rgba(255,255,255,0.65)]" />
          </div>
        )}

        {reactionBurst && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
          >
            <span className="heart-pop text-7xl drop-shadow-[0_4px_20px_rgba(0,0,0,0.7)]">
              {reactionBurst}
            </span>
          </div>
        )}

        {/* Hold-to-pause center zone */}
        <div
          aria-hidden="true"
          onPointerDown={startHold}
          onPointerUp={endHold}
          onPointerCancel={endHold}
          onPointerLeave={endHold}
          className={`absolute inset-x-1/3 bottom-4 top-16 z-20 ${
            viewersOpen || optionsOpen || highlightSheetOpen || renameOpen
              ? "pointer-events-none"
              : ""
          }`}
        />

        {/* Side tap zones strictly inside the rounded media card */}
        <button
          type="button"
          aria-label="Previous"
          onPointerDown={startHold}
          onPointerUp={endHold}
          onPointerCancel={endHold}
          onPointerLeave={endHold}
          onClick={() => {
            if (holdTriggeredRef.current) {
              holdTriggeredRef.current = false;
              return;
            }
            prev();
          }}
          className={`absolute bottom-4 left-0 top-16 z-20 w-1/3 ${
            viewersOpen || optionsOpen || highlightSheetOpen || renameOpen
              ? "pointer-events-none"
              : ""
          }`}
        />
        <button
          type="button"
          aria-label="Next"
          onPointerDown={startHold}
          onPointerUp={endHold}
          onPointerCancel={endHold}
          onPointerLeave={endHold}
          onClick={() => {
            if (holdTriggeredRef.current) {
              holdTriggeredRef.current = false;
              return;
            }
            next();
          }}
          className={`absolute bottom-4 right-0 top-16 z-20 w-1/3 ${
            viewersOpen || optionsOpen || highlightSheetOpen || renameOpen
              ? "pointer-events-none"
              : ""
          }`}
        />
      </div>

      {/* Solid Black TikTok Bottom Bar — sits cleanly below the story media frame */}
      {!hideChrome && (
        <footer className="w-full shrink-0 bg-black px-4 py-2.5 sm:mx-auto sm:max-w-[430px]">
          {isOwn ? (
            <div className="flex min-h-[44px] items-center justify-between gap-3">
              {isHighlight ? (
                <div className="flex min-w-0 items-center gap-2 text-[14px] font-medium text-white/85">
                  <Sparkles className="h-4 w-4 shrink-0 text-white/75" aria-hidden="true" />
                  <span className="truncate">
                    {highlightInfo?.title} · {index + 1} / {stories.length}
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label="View story viewers"
                  onClick={(e) => {
                    e.stopPropagation();
                    setViewersOpen(true);
                    void loadViewers(story.id, viewersByStory[story.id] === undefined);
                  }}
                  className="flex min-h-[40px] items-center gap-2 text-left text-[15px] font-medium text-white/90 transition hover:text-white active:scale-95"
                >
                  {viewersList.length > 0 && (
                    <span className="flex -space-x-2" aria-hidden="true">
                      {viewersList.slice(0, 3).map((viewer) => {
                        const vInitial = (viewer.handle[0] ?? "?").toUpperCase();
                        return (
                          <span
                            key={viewer.viewer_id}
                            className="flex h-6 w-6 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#fe2c55] to-[#7a1bff] text-[10px] font-bold text-white ring-2 ring-black"
                          >
                            {viewer.avatar_url ? (
                              <img
                                src={viewer.avatar_url}
                                alt=""
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              vInitial
                            )}
                          </span>
                        );
                      })}
                    </span>
                  )}
                  <span>Viewers</span>
                  <span className="text-xs text-white/60">
                    · {viewsCount === 1 ? "1 view" : `${formatCount(viewsCount)} views`}
                  </span>
                </button>
              )}

              <div className="flex items-center gap-1">
                {story.media_type === "video" && (
                  <button
                    type="button"
                    aria-label={muted ? "Unmute story" : "Mute story"}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMuted((m) => !m);
                    }}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10"
                  >
                    {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                  </button>
                )}

                <button
                  type="button"
                  aria-label={userPaused ? "Play story" : "Pause story"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setUserPaused((p) => !p);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10"
                >
                  {userPaused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
                </button>

                {!isHighlight && (
                  <button
                    type="button"
                    aria-label="Add to highlights"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHighlightSheetOpen(true);
                    }}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-white transition hover:bg-white/10 active:scale-95"
                  >
                    <HighlightCircleStarIcon className="h-5 w-5" />
                  </button>
                )}

                <button
                  type="button"
                  aria-label="Story options"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOptionsOpen(true);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-white transition hover:bg-white/10"
                >
                  <MoreHorizontal className="h-6 w-6" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {auth.user && !isHighlight && (
                <div
                  aria-label="Quick reactions"
                  className="flex items-center justify-between px-1"
                >
                  {STORY_QUICK_REACTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      aria-label={`React ${emoji}`}
                      disabled={sending}
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerQuickReaction(emoji);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-lg transition hover:bg-white/10 active:scale-125 disabled:opacity-50"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                {!isHighlight ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void submitReply();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/15 bg-zinc-900 px-3 py-1"
                  >
                    {auth.user ? (
                      <>
                        <Input
                          aria-label="Reply to story"
                          placeholder="Send message..."
                          value={reply}
                          maxLength={MAX_STORY_REPLY_LENGTH}
                          disabled={sending}
                          onChange={(event) => setReply(event.target.value)}
                          onFocus={() => setReplyFocused(true)}
                          onBlur={() => setReplyFocused(false)}
                          className="h-8 min-w-0 flex-1 border-0 bg-transparent px-1 text-sm text-white placeholder:text-zinc-400 focus-visible:ring-0"
                        />
                        <Button
                          type="submit"
                          variant="ghost"
                          size="icon"
                          aria-label="Send story reply"
                          disabled={sending || !reply.trim()}
                          className="h-8 w-8 text-white"
                        >
                          {sending ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Send className="size-4" />
                          )}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-8 w-full text-sm text-white"
                        onClick={() => auth.signIn()}
                      >
                        Sign in to reply
                      </Button>
                    )}
                  </form>
                ) : (
                  <div className="min-w-0 flex-1 truncate text-sm font-medium text-white/75">
                    {highlightInfo?.title} · {index + 1} / {stories.length}
                  </div>
                )}

                {story.media_type === "video" && (
                  <button
                    type="button"
                    aria-label={muted ? "Unmute story" : "Mute story"}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMuted((m) => !m);
                    }}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10"
                  >
                    {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                  </button>
                )}

                <button
                  type="button"
                  aria-label={userPaused ? "Play story" : "Pause story"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setUserPaused((p) => !p);
                  }}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10"
                >
                  {userPaused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
                </button>

                {!isHighlight && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleLike(story);
                    }}
                    aria-label={liked ? "Unlike story" : "Like story"}
                    aria-pressed={liked}
                    className="flex h-10 shrink-0 items-center gap-1 rounded-full px-1.5 text-white transition hover:bg-white/10 active:scale-90"
                  >
                    <Heart
                      className={`h-6 w-6 transition ${
                        liked ? "fill-primary text-primary" : "text-white"
                      }`}
                    />
                    {count > 0 && (
                      <span
                        className={`text-xs font-bold ${liked ? "text-primary" : "text-white/85"}`}
                      >
                        {formatCount(count)}
                      </span>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  aria-label="Share story"
                  onClick={(e) => {
                    e.stopPropagation();
                    void shareCurrentStory();
                  }}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white transition hover:bg-white/10"
                >
                  <Share2 className="h-5 w-5" />
                </button>
              </div>
            </div>
          )}
        </footer>
      )}

      {/* Owner Story Options Sheet (...) */}
      {isOwn && optionsOpen && (
        <div
          className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 backdrop-blur-[1px]"
          onClick={(e) => {
            e.stopPropagation();
            setOptionsOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Story options"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-t-2xl border-t border-white/10 bg-zinc-950 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 text-white shadow-2xl"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25" />
            <div className="space-y-1">
              {!isHighlight && (
                <button
                  type="button"
                  onClick={() => {
                    setOptionsOpen(false);
                    setHighlightSheetOpen(true);
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  <HighlightCircleStarIcon className="h-5 w-5 text-white/80" />
                  <span>Add to highlights</span>
                </button>
              )}

              {isHighlight && onAddMoreToHighlight && (
                <button
                  type="button"
                  onClick={() => {
                    setOptionsOpen(false);
                    onAddMoreToHighlight();
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  <Plus className="h-5 w-5 text-white/80" />
                  <span>Add stories to highlight</span>
                </button>
              )}

              {isHighlight && onRenameHighlight && (
                <button
                  type="button"
                  onClick={() => {
                    setOptionsOpen(false);
                    setRenameDraft(highlightInfo?.title ?? "");
                    setRenameOpen(true);
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  <Pencil className="h-5 w-5 text-white/80" />
                  <span>Rename highlight</span>
                </button>
              )}

              {src && (
                <button
                  type="button"
                  aria-label="Save story"
                  onClick={() => {
                    setOptionsOpen(false);
                    void saveCurrentStory();
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  <Download className="h-5 w-5 text-white/80" />
                  <span>Save {story.media_type === "video" ? "video" : "photo"}</span>
                </button>
              )}

              <button
                type="button"
                aria-label="Share story"
                onClick={() => {
                  setOptionsOpen(false);
                  void shareCurrentStory();
                }}
                className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-white transition hover:bg-white/10"
              >
                <Share2 className="h-5 w-5 text-white/80" />
                <span>Share {isHighlight ? "highlight" : "story"}</span>
              </button>

              {isHighlight && onRemoveHighlightItem && (
                <button
                  type="button"
                  aria-label="Remove from highlight"
                  onClick={() => void removeFromHighlight()}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-amber-300 transition hover:bg-amber-500/10"
                >
                  <Trash2 className="h-5 w-5" />
                  <span>Remove from highlight</span>
                </button>
              )}

              {isHighlight && onDeleteHighlight ? (
                <button
                  type="button"
                  aria-label="Delete highlight"
                  onClick={() => {
                    setOptionsOpen(false);
                    void onDeleteHighlight();
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-red-400 transition hover:bg-red-500/10"
                >
                  <Trash2 className="h-5 w-5" />
                  <span>Delete highlight</span>
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="Delete story"
                  onClick={() => void remove()}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-red-400 transition hover:bg-red-500/10"
                >
                  <Trash2 className="h-5 w-5" />
                  <span>Delete story</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Rename Highlight Inline Sheet */}
      {isOwn && isHighlight && renameOpen && (
        <div
          className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 backdrop-blur-[1px]"
          onClick={(e) => {
            e.stopPropagation();
            setRenameOpen(false);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Rename highlight"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleRenameSubmit(e)}
            className="w-full max-w-lg space-y-3 rounded-t-2xl border-t border-white/10 bg-zinc-950 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-4 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold">Rename highlight</span>
              <button
                type="button"
                aria-label="Close rename dialog"
                onClick={() => setRenameOpen(false)}
                className="rounded-full p-1 text-white/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <Input
              aria-label="Highlight name"
              value={renameDraft}
              maxLength={MAX_HIGHLIGHT_TITLE_LENGTH}
              autoFocus
              onChange={(e) => setRenameDraft(e.target.value)}
              className="border-white/15 bg-zinc-900 text-white"
            />
            <Button type="submit" disabled={!renameDraft.trim()} className="w-full rounded-full">
              Save title
            </Button>
          </form>
        </div>
      )}

      {/* Owner Add to Highlights Picker Sheet */}
      {isOwn && !isHighlight && (
        <AddToHighlightSheet
          open={highlightSheetOpen}
          story={story}
          username={story.username}
          onClose={() => setHighlightSheetOpen(false)}
        />
      )}

      {/* Owner Story Viewers Sheet */}
      {isOwn && !isHighlight && viewersOpen && (
        <div
          className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 backdrop-blur-[1px]"
          onClick={(e) => {
            e.stopPropagation();
            setViewersOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Story viewers"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[65dvh] w-full max-w-lg flex-col rounded-t-2xl border-t border-white/10 bg-zinc-950 text-white shadow-2xl"
          >
            <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/25" />
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-white/80" aria-hidden="true" />
                <span className="text-sm font-bold">
                  {viewsCount === 1 ? "1 view" : `${formatCount(viewsCount)} views`}
                </span>
              </div>
              <button
                type="button"
                aria-label="Close viewers"
                onClick={() => setViewersOpen(false)}
                className="rounded-full p-1 text-white/70 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="min-h-[180px] flex-1 overflow-y-auto px-2 py-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              {viewersLoading && viewersList.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-white/60">
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>Loading viewers…</span>
                </div>
              ) : viewersError && viewersList.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center gap-3 px-4 text-center text-sm text-white/70">
                  <span>Couldn&apos;t load viewers right now.</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void loadViewers(story.id, true)}
                  >
                    Try again
                  </Button>
                </div>
              ) : viewersList.length === 0 ? (
                <div className="flex h-44 flex-col items-center justify-center gap-2 px-6 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-white/60">
                    <Eye className="h-5 w-5" />
                  </div>
                  <p className="text-sm font-semibold text-white">No views yet</p>
                  <p className="text-xs text-white/60">
                    People who view your story will show up here.
                  </p>
                </div>
              ) : (
                <ul className="space-y-0.5">
                  {viewersList.map((viewer) => {
                    const vInitial = (viewer.handle[0] ?? "?").toUpperCase();
                    const when = formatStoryViewTime(viewer.viewed_at);
                    return (
                      <li key={viewer.viewer_id}>
                        <button
                          type="button"
                          onClick={() => {
                            setViewersOpen(false);
                            if (onOpenProfile) {
                              onClose();
                              onOpenProfile(viewer.handle);
                            }
                          }}
                          className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-white/5 active:bg-white/10"
                        >
                          <div className="relative h-11 w-11 shrink-0">
                            <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#fe2c55] to-[#7a1bff] text-sm font-black text-white">
                              {viewer.avatar_url ? (
                                <img
                                  src={viewer.avatar_url}
                                  alt=""
                                  className="h-full w-full object-cover"
                                  loading="lazy"
                                />
                              ) : (
                                vInitial
                              )}
                            </div>
                            {viewer.liked && (
                              <span
                                title="Liked your story"
                                className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary ring-2 ring-zinc-950"
                              >
                                <Heart className="h-2.5 w-2.5 fill-white text-white" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span className="truncate text-sm font-semibold text-white">
                                {viewer.display_name ?? `@${viewer.handle}`}
                              </span>
                              {viewer.verified && (
                                <BadgeCheck
                                  aria-label="Verified account"
                                  className="h-3.5 w-3.5 shrink-0 fill-sky-500 text-zinc-950"
                                />
                              )}
                            </div>
                            <p className="truncate text-xs text-white/60">
                              @{viewer.handle}
                              {when ? ` · ${when}` : ""}
                            </p>
                          </div>
                          {viewer.liked && (
                            <Heart
                              aria-label="Liked story"
                              className="h-4 w-4 shrink-0 fill-primary text-primary"
                            />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
