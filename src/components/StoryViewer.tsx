import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Heart, Loader2, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  deleteStory,
  fetchLikedStoryIds,
  resolveStoryUrl,
  setStoryLiked,
  type Story,
} from "@/lib/stories";
import {
  parseStoryPostMeta,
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

export function StoryViewer({
  stories,
  isOwn,
  onClose,
  onDeleted,
  onLikeChange,
  onOpenPost,
}: {
  stories: Story[];
  isOwn: boolean;
  onClose: () => void;
  onDeleted: (id: string) => void;
  /** Lets the parent keep its story list in sync with the new like count. */
  onLikeChange?: (storyId: string, liked: boolean, count: number) => void;
  /** Optional router navigation handler when a viewer taps the shared post card. */
  onOpenPost?: (meta: SharedPostStoryMeta) => void;
}) {
  const [index, setIndex] = useState(0);
  const auth = useAuth();
  const [reply, setReply] = useState("");
  const [replyFocused, setReplyFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const paused = replyFocused || reply.length > 0 || sending;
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
  }, [story?.id]);

  const next = useCallback(
    () => (index + 1 < stories.length ? setIndex(index + 1) : onClose()),
    [index, stories.length, onClose],
  );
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
  // the very first story it simply starts that story over.
  const prev = useCallback(() => {
    if (index === 0) {
      restart();
      return;
    }
    setIndex((i) => Math.max(0, i - 1));
  }, [index, restart]);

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
    if (paused) video.pause();
    else void video.play().catch(() => {});
  }, [paused, src]);

  useEffect(() => {
    setReply("");
    setReplyFocused(false);
  }, [story?.id]);

  // Arrow keys mirror the tap zones; Escape closes, like every other overlay.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        nextRef.current();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        prev();
      } else if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, onClose]);

  async function submitReply() {
    if (!story || sending) return;
    if (!auth.user || !auth.handle) {
      auth.signIn();
      return;
    }
    setSending(true);
    try {
      const result = await sendStoryReply(story, { id: auth.user.id, handle: auth.handle }, reply);
      if (!result.ok) {
        toast.error(result.error || "Couldn't send reply");
        return;
      }
      setReply("");
      toast.success("Reply sent to their inbox");
    } catch {
      toast.error("Couldn't send reply. Try again.");
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    if (!story) onClose();
  }, [story]);

  useEffect(
    () => () => {
      if (burstTimer.current) clearTimeout(burstTimer.current);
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

  if (!story) return null;

  const { postMeta } = parseStoryPostMeta(story.media_url);
  const postHref = postMeta ? storyOriginalPostHref(postMeta) : null;
  const liked = likedIds.has(story.id);
  const count = counts[story.id] ?? story.likes_count ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      <div
        className="absolute inset-x-2 z-20 flex gap-1"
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
      <button
        aria-label="Close story"
        onClick={onClose}
        className="absolute right-3 z-30 text-white"
        style={{ top: "calc(env(safe-area-inset-top) + 20px)" }}
      >
        <X />
      </button>
      {isOwn && (
        <button
          aria-label="Delete story"
          onClick={remove}
          className="absolute left-3 z-30 text-white"
          style={{ top: "calc(env(safe-area-inset-top) + 20px)" }}
        >
          <Trash2 className="h-5 w-5" />
        </button>
      )}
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

            {postHref && (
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
        ) : story.media_type === "video" ? (
          <video
            ref={videoRef}
            key={story.id}
            src={src}
            autoPlay
            playsInline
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
            className="max-h-dvh w-full object-contain"
          />
        ) : (
          <img
            key={story.id}
            src={src}
            alt="Story"
            onDoubleClick={() => void toggleLike(story)}
            className="max-h-dvh w-full object-contain"
          />
        ))}

      {burst && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
        >
          <Heart className="heart-pop h-28 w-28 fill-primary text-primary drop-shadow-[0_0_24px_rgba(255,45,85,0.8)]" />
        </div>
      )}

      {/* Tap zones sit above the media but below the reply form and like button,
          so tapping the sides always moves between stories. */}
      <button
        type="button"
        aria-label="Previous"
        onClick={prev}
        className="absolute inset-y-16 left-0 z-20 w-1/3"
      />
      <button
        type="button"
        aria-label="Next"
        onClick={next}
        className="absolute inset-y-16 right-0 z-20 w-1/3"
      />

      {!isOwn && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitReply();
          }}
          className="absolute bottom-[calc(env(safe-area-inset-bottom)+24px)] left-3 right-20 z-30 flex min-w-0 items-center gap-2 rounded-md bg-background p-2"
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
            <Button type="button" variant="ghost" className="w-full" onClick={() => auth.signIn()}>
              Sign in to reply
            </Button>
          )}
        </form>
      )}

      {/* Like control — above the tap zones so it never skips the story. */}
      <div
        className="absolute right-3 z-30 flex flex-col items-center gap-1"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 24px)" }}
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
    </div>
  );
}
