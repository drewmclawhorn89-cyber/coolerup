import { useCallback, useEffect, useRef, useState } from "react";
import {
  BadgeCheck,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  Heart,
  Loader2,
  Pause,
  Play,
  Send,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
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
import { formatCount } from "@/lib/loop";
import { haptic } from "@/lib/prefs";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_STORY_REPLY_LENGTH, sendStoryReply } from "@/lib/storyReplies";

const IMAGE_MS = 5000;
const HOLD_TO_PAUSE_MS = 220;

export function StoryViewer({
  stories,
  isOwn,
  authorAvatar,
  hasNextUser,
  hasPrevUser,
  onNextUser,
  onPrevUser,
  onClose,
  onDeleted,
  onLikeChange,
  onViewChange,
  onOpenPost,
  onOpenProfile,
}: {
  stories: Story[];
  isOwn: boolean;
  authorAvatar?: string | null;
  hasNextUser?: boolean;
  hasPrevUser?: boolean;
  onNextUser?: () => void;
  onPrevUser?: () => void;
  onClose: () => void;
  onDeleted: (id: string) => void;
  /** Lets the parent keep its story list in sync with the new like count. */
  onLikeChange?: (storyId: string, liked: boolean, count: number) => void;
  /** Lets the parent keep its story list in sync with the latest view count. */
  onViewChange?: (storyId: string, viewsCount: number) => void;
  /** Optional router navigation handler when a viewer taps the shared post card. */
  onOpenPost?: (meta: SharedPostStoryMeta) => void;
  /** Optional router navigation handler when the author taps a viewer row or header author. */
  onOpenProfile?: (handle: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const auth = useAuth();
  const [reply, setReply] = useState("");
  const [replyFocused, setReplyFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewersByStory, setViewersByStory] = useState<Record<string, StoryViewerEntry[]>>({});
  const [viewersLoading, setViewersLoading] = useState(false);
  const [viewersError, setViewersError] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [holdingPause, setHoldingPause] = useState(false);
  const [muted, setMuted] = useState(false);
  const [reactionBurst, setReactionBurst] = useState<string | null>(null);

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
    replyFocused || reply.length > 0 || sending || viewersOpen || userPaused || holdingPause;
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
    fetchLikedStoryIds()
      .then(setLikedIds)
      .catch(() => {});
  }, []);

  const loadViewers = useCallback(
    async (storyId: string, showSpinner = false) => {
      if (!isOwn || !storyId) return;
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
    [isOwn],
  );

  // Mark seen locally for story ring state & record server view for visitors.
  useEffect(() => {
    if (!story?.id) return;
    markStorySeen(story.id);
    if (isOwn || !auth.user) return;
    if (recordedViewsRef.current.has(story.id)) return;
    recordedViewsRef.current.add(story.id);
    void recordStoryView(story.id);
  }, [story?.id, isOwn, auth.user]);

  // Preload viewers once per story for the author so mini-avatars and live count appear without re-fetch loops.
  useEffect(() => {
    if (!story?.id || !isOwn) return;
    if (preloadedViewersRef.current.has(story.id)) return;
    preloadedViewersRef.current.add(story.id);
    void loadViewers(story.id, false);
  }, [story?.id, isOwn, loadViewers]);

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

  // Keep the timer/keyboard callbacks pointed at the freshest `next` without
  // restarting them on every render.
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

  // TikTok behaviour: tapping the left edge rewinds the current story, and on
  // the very first story it moves to the previous creator (if in tray) or restarts.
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

  // Images advance on a wall-clock timer that can be paused and resumed, and
  // the progress bar is driven by the same clock so it always matches.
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
  }, [story?.id]);

  // Arrow keys mirror the tap zones; Space toggles pause; Escape closes viewers first, then story.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (viewersOpen) setViewersOpen(false);
        else onClose();
        return;
      }
      if (viewersOpen || replyFocused) return;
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
  }, [prev, onClose, viewersOpen, replyFocused]);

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
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Story link copied");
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

      try {
        await setStoryLiked(target, nextLiked);
      } catch {
        // Roll back the optimistic UI.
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
    [counts, likedIds, onLikeChange],
  );

  async function remove() {
    if (!story) return;
    try {
      await deleteStory(story.id);
      onDeleted(story.id);
      setIndex((i) => Math.max(0, Math.min(i, stories.length - 2)));
    } catch {
      toast.error("Couldn't delete story");
    }
  }

  const startHold = () => {
    if (viewersOpen || replyFocused) return;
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
  const initial = (story.username[0] ?? "?").toUpperCase();
  const hideChrome = holdingPause;

  return (
    <div
      className="fixed inset-0 z-50 flex select-none items-center justify-center bg-black"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
      onTouchStart={(event) => {
        if (!isOwn || viewersOpen || event.touches.length !== 1) return;
        const touch = event.touches[0];
        if (!touch) return;
        touchStartRef.current = { x: touch.clientX, y: touch.clientY };
      }}
      onTouchEnd={(event) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (!start || !isOwn || viewersOpen) return;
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
      {/* Progress bars */}
      {!hideChrome && (
        <div
          className="absolute inset-x-2 z-30 flex gap-1"
          style={{ top: "calc(env(safe-area-inset-top) + 8px)" }}
        >
          {stories.map((s, i) => {
            const width = i < index ? 100 : i === index ? progress * 100 : 0;
            return (
              <div
                key={s.id}
                data-testid="story-progress"
                data-active={i === index ? "true" : "false"}
                className="h-1 flex-1 overflow-hidden rounded bg-white/30"
              >
                <div className="h-full bg-white" style={{ width: `${width}%` }} />
              </div>
            );
          })}
        </div>
      )}

      {/* TikTok-style Story Header */}
      {!hideChrome && (
        <header
          className="absolute inset-x-3 z-30 flex items-center justify-between gap-2"
          style={{ top: "calc(env(safe-area-inset-top) + 20px)" }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (onOpenProfile) {
                onClose();
                onOpenProfile(story.username);
              }
            }}
            className="flex min-w-0 items-center gap-2.5 text-left"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#fe2c55] to-[#7a1bff] text-xs font-bold text-white ring-1 ring-white/40">
              {authorAvatar ? (
                <img src={authorAvatar} alt="" className="h-full w-full object-cover" />
              ) : (
                initial
              )}
            </span>
            <span className="min-w-0 truncate text-sm font-semibold text-white drop-shadow">
              @{story.username}
              {storyTime && <span className="ml-1.5 font-normal text-white/75">· {storyTime}</span>}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            {story.media_type === "video" && (
              <button
                type="button"
                aria-label={muted ? "Unmute story" : "Mute story"}
                onClick={(e) => {
                  e.stopPropagation();
                  setMuted((m) => !m);
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition hover:bg-black/60"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            )}

            <button
              type="button"
              aria-label={userPaused ? "Play story" : "Pause story"}
              onClick={(e) => {
                e.stopPropagation();
                setUserPaused((p) => !p);
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition hover:bg-black/60"
            >
              {userPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>

            <button
              type="button"
              aria-label="Share story"
              onClick={(e) => {
                e.stopPropagation();
                void shareCurrentStory();
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition hover:bg-black/60"
            >
              <Share2 className="h-4 w-4" />
            </button>

            {isOwn && src && (
              <button
                type="button"
                aria-label="Save story"
                onClick={(e) => {
                  e.stopPropagation();
                  void saveCurrentStory();
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition hover:bg-black/60"
              >
                <Download className="h-4 w-4" />
              </button>
            )}

            {isOwn && (
              <button
                type="button"
                aria-label="Delete story"
                onClick={(e) => {
                  e.stopPropagation();
                  void remove();
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition hover:bg-black/60"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              aria-label="Close story"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm transition hover:bg-black/60"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>
      )}

      {/* Media Stage */}
      {src &&
        (postMeta ? (
          <div className="relative flex h-full w-full flex-col items-center justify-center px-6 py-16">
            {/* Ambient backdrop matching TikTok's video-to-story frame */}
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
            {styleMeta?.bg === "blur" &&
              (story.media_type === "video" ? (
                <video
                  src={src}
                  muted
                  autoPlay
                  loop
                  playsInline
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-45 blur-2xl brightness-50"
                />
              ) : (
                <img
                  src={src}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-45 blur-2xl brightness-50"
                />
              ))}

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
                className="relative z-10 max-h-dvh w-full object-contain"
              />
            ) : (
              <img
                key={story.id}
                src={src}
                alt="Story"
                style={filterCss ? { filter: filterCss } : undefined}
                onDoubleClick={() => void toggleLike(story)}
                className="relative z-10 max-h-dvh w-full object-contain"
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
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
        >
          <Heart className="heart-pop h-28 w-28 fill-primary text-primary drop-shadow-[0_0_24px_rgba(255,45,85,0.8)]" />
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
        className={`absolute inset-x-1/3 bottom-28 top-16 z-20 ${
          viewersOpen ? "pointer-events-none" : ""
        }`}
      />

      {/* Tap zones sit above the media but below the header, reply form, views button, and like button,
          so tapping the sides always moves between stories without stealing bottom-bar taps. */}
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
        className={`absolute bottom-28 left-0 top-16 z-20 w-1/3 ${
          viewersOpen ? "pointer-events-none" : ""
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
        className={`absolute bottom-28 right-0 top-16 z-20 w-1/3 ${
          viewersOpen ? "pointer-events-none" : ""
        }`}
      />

      {!hideChrome &&
        (isOwn ? (
          <button
            type="button"
            aria-label="View story viewers"
            onClick={(e) => {
              e.stopPropagation();
              setViewersOpen(true);
              void loadViewers(story.id, viewersByStory[story.id] === undefined);
            }}
            className="absolute bottom-[calc(env(safe-area-inset-bottom)+24px)] left-3 z-30 flex items-center gap-2 rounded-full bg-black/50 px-3 py-2 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-black/65 active:scale-95"
          >
            {viewersList.length > 0 ? (
              <span className="flex -space-x-2" aria-hidden="true">
                {viewersList.slice(0, 3).map((viewer) => {
                  const vInitial = (viewer.handle[0] ?? "?").toUpperCase();
                  return (
                    <span
                      key={viewer.viewer_id}
                      className="flex h-6 w-6 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[#fe2c55] to-[#7a1bff] text-[10px] font-bold text-white ring-2 ring-black/80"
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
            ) : (
              <Eye className="h-4 w-4 text-white/90" aria-hidden="true" />
            )}
            <span>{viewsCount === 1 ? "1 view" : `${formatCount(viewsCount)} views`}</span>
            <ChevronUp className="h-3.5 w-3.5 text-white/75" aria-hidden="true" />
          </button>
        ) : (
          <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+18px)] left-3 right-20 z-30 flex flex-col gap-1.5">
            {auth.user && (
              <div
                aria-label="Quick reactions"
                className="flex items-center justify-between gap-1 rounded-full bg-black/45 px-2.5 py-1 backdrop-blur-md"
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
                    className="flex h-8 w-8 items-center justify-center rounded-full text-lg transition hover:bg-white/15 active:scale-125 disabled:opacity-50"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submitReply();
              }}
              className="flex min-w-0 items-center gap-2 rounded-md bg-background p-1.5"
            >
              {auth.user ? (
                <>
                  <Input
                    aria-label="Reply to story"
                    placeholder="Reply to story…"
                    value={reply}
                    maxLength={MAX_STORY_REPLY_LENGTH}
                    disabled={sending}
                    onChange={(event) => setReply(event.target.value)}
                    onFocus={() => setReplyFocused(true)}
                    onBlur={() => setReplyFocused(false)}
                    className="min-w-0 flex-1"
                  />
                  <Button
                    type="submit"
                    variant="ghost"
                    size="icon"
                    aria-label="Send story reply"
                    disabled={sending || !reply.trim()}
                  >
                    {sending ? (
                      <Loader2 className="size-5 animate-spin" />
                    ) : (
                      <Send className="size-5" />
                    )}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  onClick={() => auth.signIn()}
                >
                  Sign in to reply
                </Button>
              )}
            </form>
          </div>
        ))}

      {/* Like control — above the tap zones so it never skips the story. */}
      {!hideChrome && (
        <div
          className="absolute right-3 z-30 flex flex-col items-center gap-1"
          style={{ bottom: "calc(env(safe-area-inset-bottom) + 20px)" }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void toggleLike(story);
            }}
            aria-label={liked ? "Unlike story" : "Like story"}
            aria-pressed={liked}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-black/40 backdrop-blur-sm transition active:scale-90"
          >
            <Heart
              className={`h-7 w-7 transition ${liked ? "fill-primary text-primary" : "text-white"}`}
            />
          </button>
          <span className={`text-[12px] font-bold ${liked ? "text-primary" : "text-white"}`}>
            {formatCount(count)}
          </span>
        </div>
      )}

      {isOwn && viewersOpen && (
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
