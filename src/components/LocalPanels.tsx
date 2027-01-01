import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  Bookmark,
  Check,
  ChevronRight,
  Film,
  Globe,
  Heart,
  Layers,
  Lock,
  MessageCircle,
  Music,
  Palette,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  Settings,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { setAutoNextEnabled, useAutoNext } from "@/lib/autoNext";
import { readBool, readPref, writePref } from "@/lib/prefs";
import {
  LOCAL_UPLOAD_QUOTA_LABEL,
  cleanLocalVideoTitle,
  computeLocalStorageUsage,
  formatLocalAddedTime,
  formatLocalBytes,
  type LocalAudioTrack,
  type LocalCollection,
  type LocalComment,
  type LocalNoteMessage,
  type LocalNotification,
  type LocalProfile,
  type LocalStory,
  type LocalVideo,
  type LocalVideoMetaMap,
} from "@/lib/localVideos";

function useLocalObjectUrl(blob: Blob | null): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!blob) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

/* ------------------------------------------------------------------------- */
/* Comments Bottom Sheet                                                     */
/* ------------------------------------------------------------------------- */
export function LocalCommentsSheet({
  open,
  videoTitle,
  comments,
  handle,
  onClose,
  onAddComment,
  onToggleCommentLike,
  onDeleteComment,
}: {
  open: boolean;
  videoTitle: string;
  comments: LocalComment[];
  handle: string;
  onClose: () => void;
  onAddComment: (text: string) => void;
  onToggleCommentLike: (commentId: string) => void;
  onDeleteComment: (commentId: string) => void;
}) {
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  if (!open) return null;

  const submit = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAddComment(trimmed);
    setDraft("");
  };

  const sheet = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Comments"
      className="fixed inset-0 z-[95] flex items-end justify-center md:items-center"
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label="Close comments"
        onClick={onClose}
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
      />
      <div className="sheet-up relative flex max-h-[78dvh] w-full max-w-[430px] flex-col rounded-t-2xl bg-[#161618] text-white shadow-2xl md:max-w-md md:rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold tabular-nums">
              {comments.length} {comments.length === 1 ? "comment" : "comments"}
            </h3>
            <p className="truncate text-xs text-white/55">{videoTitle}</p>
          </div>
          <button
            type="button"
            aria-label="Close comments"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {comments.length === 0 ? (
            <div className="py-10 text-center text-sm text-white/55">
              No comments yet. Leave a local comment or timestamp note below.
            </div>
          ) : (
            comments.map((c) => (
              <div key={c.id} className="flex items-start gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-bold uppercase text-white">
                  {c.author[0] ?? "D"}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="font-semibold text-white/90">@{c.author}</span>
                    <span className="text-white/45">· {formatLocalAddedTime(c.createdAt)}</span>
                  </div>
                  <p className="mt-0.5 break-words text-sm text-white">{c.text}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={c.liked ? "Unlike comment" : "Like comment"}
                    onClick={() => onToggleCommentLike(c.id)}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-white/60 hover:text-white"
                  >
                    <Heart className={`size-4 ${c.liked ? "fill-[#fe2c55] text-[#fe2c55]" : ""}`} />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete comment"
                    onClick={() => onDeleteComment(c.id)}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-white/40 hover:text-white"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="border-t border-white/10 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/70 px-3 py-1.5">
            <span className="text-xs font-semibold text-white/50">@{handle}</span>
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, 300))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="Add comment…"
              className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/40 outline-none"
            />
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={submit}
              aria-label="Post comment"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#fe2c55] text-white disabled:opacity-40"
            >
              <Send className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" && document.body
    ? createPortal(sheet, document.body)
    : sheet;
}

/* ------------------------------------------------------------------------- */
/* Inbox View (Stories Tray + Local Notifications)                           */
/* ------------------------------------------------------------------------- */
export function LocalInboxView({
  profile,
  stories,
  notifications,
  onOpenStoryCreator,
  onDeleteStory,
  onMarkAllRead,
  onOpenMessages,
  onJumpToVideo,
}: {
  profile: LocalProfile;
  stories: LocalStory[];
  notifications: LocalNotification[];
  onOpenStoryCreator: () => void;
  onDeleteStory: (id: string) => void;
  onMarkAllRead: () => void;
  onOpenMessages: () => void;
  onJumpToVideo: (videoId: string) => void;
}) {
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [storyViewerIdx, setStoryViewerIdx] = useState<number | null>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const shown = filter === "unread" ? notifications.filter((n) => !n.read) : notifications;

  const activeStory = storyViewerIdx !== null ? (stories[storyViewerIdx] ?? null) : null;

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
      <div className="sticky top-0 z-10 border-b border-white/10 bg-background/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div>
            <h2 className="font-display text-xl font-bold text-white sm:text-2xl">Inbox</h2>
            <p className="mt-0.5 text-xs tabular-nums text-white/60">
              {notifications.length === 0
                ? "Your device activity & stories"
                : `${notifications.length} event${notifications.length === 1 ? "" : "s"}${
                    unreadCount > 0 ? ` · ${unreadCount} unread` : ""
                  }`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 rounded-full border-white/15 bg-white/[0.04] px-3 text-xs font-semibold text-white hover:bg-white/10"
              onClick={() => setFilter((f) => (f === "all" ? "unread" : "all"))}
            >
              {filter === "all" ? "Unread only" : "Show all"}
            </Button>
            {unreadCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 rounded-full px-3 text-xs font-semibold text-white/80 hover:bg-white/10 hover:text-white"
                onClick={onMarkAllRead}
              >
                Mark all read
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={onOpenMessages}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              Messages
            </Button>
          </div>
        </div>
      </div>

      {/* Stories Tray */}
      <section aria-label="Stories" className="border-b border-white/10 bg-background/80">
        <div className="no-scrollbar mx-auto flex max-w-2xl items-start gap-3.5 overflow-x-auto px-4 py-3 touch-pan-x sm:px-6">
          <div className="flex w-[68px] shrink-0 flex-col items-center gap-1.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  if (stories.length > 0) setStoryViewerIdx(0);
                  else onOpenStoryCreator();
                }}
                aria-label={stories.length > 0 ? "View your story" : "Create story"}
                className={`flex h-16 w-16 items-center justify-center rounded-full p-[2.5px] transition active:scale-95 ${
                  stories.length > 0
                    ? "bg-gradient-to-tr from-[#fe2c55] via-pink-500 to-cyan-400"
                    : "border border-white/20 bg-zinc-900"
                }`}
              >
                <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full border-2 border-background bg-zinc-800 text-lg font-bold uppercase text-white">
                  {profile.avatarUrl ? (
                    <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    (profile.handle[0] ?? "D")
                  )}
                </span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenStoryCreator();
                }}
                aria-label="Add to your story"
                className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground shadow"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <span className="w-full truncate text-center text-[11px] font-medium text-white/85">
              {stories.length > 0 ? "Your story" : "Create"}
            </span>
          </div>

          {stories.map((st, idx) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStoryViewerIdx(idx)}
              className="flex w-[68px] shrink-0 flex-col items-center gap-1.5"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-tr from-[#fe2c55] via-pink-500 to-cyan-400 p-[2.5px]">
                <span className="h-full w-full overflow-hidden rounded-full border-2 border-background bg-zinc-900">
                  <img
                    src={st.dataUrl}
                    alt={st.caption || "Story"}
                    className="h-full w-full object-cover"
                  />
                </span>
              </span>
              <span className="w-full truncate text-center text-[11px] font-medium text-white/80">
                {st.caption || formatLocalAddedTime(st.createdAt)}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Activity Feed */}
      <div className="mx-auto w-full max-w-2xl space-y-2.5 px-4 pt-4 sm:px-6">
        {shown.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-card p-5 text-center text-sm text-white/65">
            {filter === "unread"
              ? "No unread notifications"
              : "Like, comment, repost, or add videos to see activity here."}
          </div>
        ) : (
          shown.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                if (n.videoId) onJumpToVideo(n.videoId);
              }}
              className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                n.read
                  ? "border-white/10 bg-white/[0.02] hover:bg-white/[0.05]"
                  : "border-white/20 bg-white/[0.07] hover:bg-white/[0.1]"
              }`}
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">
                <Bell className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-white">{n.text}</p>
                <p className="mt-0.5 text-xs text-white/55">
                  @{n.actor} · {formatLocalAddedTime(n.createdAt)}
                </p>
              </div>
              {n.videoId && <ChevronRight className="size-4 shrink-0 text-white/40" />}
            </button>
          ))
        )}
      </div>

      {/* Tap-left/right Story Viewer */}
      {activeStory && storyViewerIdx !== null && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-black text-white">
          <div className="flex gap-1 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            {stories.map((st, idx) => (
              <div key={st.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
                <div className={`h-full bg-white ${idx <= storyViewerIdx ? "w-full" : "w-0"}`} />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold">@{activeStory.author}</span>
              <span className="text-white/60">· {formatLocalAddedTime(activeStory.createdAt)}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Delete story"
                onClick={() => {
                  onDeleteStory(activeStory.id);
                  setStoryViewerIdx(null);
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-[#fe2c55]"
              >
                <Trash2 className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Close story"
                onClick={() => setStoryViewerIdx(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          <div
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const xRatio = (e.clientX - rect.left) / rect.width;
              if (xRatio < 0.33) {
                setStoryViewerIdx((idx) => (idx && idx > 0 ? idx - 1 : 0));
              } else if (storyViewerIdx + 1 < stories.length) {
                setStoryViewerIdx(storyViewerIdx + 1);
              } else {
                setStoryViewerIdx(null);
              }
            }}
          >
            <img
              src={activeStory.dataUrl}
              alt={activeStory.caption || "Local story"}
              className="max-h-full max-w-full object-contain"
            />
            {activeStory.caption && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-6 pb-[max(2rem,env(safe-area-inset-bottom))] text-center text-sm font-medium text-white">
                {activeStory.caption}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Music View                                                                */
/* ------------------------------------------------------------------------- */
export function LocalMusicView({
  tracks,
  onAddTrack,
  onRemoveTrack,
  onAttachTrackToCurrent,
}: {
  tracks: LocalAudioTrack[];
  onAddTrack: () => void;
  onRemoveTrack: (id: string) => void;
  onAttachTrackToCurrent?: (track: LocalAudioTrack) => void;
}) {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const activeTrack = tracks.find((t) => t.id === playingId) ?? null;
  const audioUrl = useLocalObjectUrl(activeTrack?.blob ?? null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    el.play().catch(() => {});
  }, [audioUrl]);

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-10">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl text-white">Device Music</h2>
            <p className="text-xs text-white/60">
              Play MP3, WAV, or M4A tracks stored on this device or attach them to videos.
            </p>
          </div>
          <Button
            type="button"
            onClick={onAddTrack}
            className="rounded-full create-pink px-5 font-bold shadow-[0_10px_30px_-10px_#ec4899]"
          >
            <Plus className="size-4" /> Add music
          </Button>
        </div>

        {activeTrack && audioUrl && (
          <div className="rounded-2xl border border-white/15 bg-white/[0.04] p-4">
            <p className="truncate text-sm font-bold text-white">
              Now playing: {cleanLocalVideoTitle(activeTrack.name)}
            </p>
            <audio
              ref={audioRef}
              src={audioUrl}
              controls
              className="mt-3 w-full"
              onEnded={() => setPlayingId(null)}
            />
          </div>
        )}

        {tracks.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-8 text-center">
            <Music className="mx-auto size-10 text-white/40" />
            <p className="mt-3 text-sm font-semibold text-white">No local music tracks yet</p>
            <p className="mt-1 text-xs text-white/60">
              Add MP3, WAV, or M4A files to listen or attach sounds to your clips.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {tracks.map((track) => {
              const isPlaying = playingId === track.id;
              return (
                <div
                  key={track.id}
                  className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3"
                >
                  <button
                    type="button"
                    aria-label={isPlaying ? "Pause track" : "Play track"}
                    onClick={() => setPlayingId(isPlaying ? null : track.id)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"
                  >
                    {isPlaying ? <Pause className="size-5" /> : <Play className="size-5" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white">
                      {cleanLocalVideoTitle(track.name)}
                    </p>
                    <p className="text-xs tabular-nums text-white/55">
                      {formatLocalBytes(track.blob.size)} · {formatLocalAddedTime(track.addedAt)}
                    </p>
                  </div>
                  {onAttachTrackToCurrent && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onAttachTrackToCurrent(track)}
                      className="rounded-full border-white/15 bg-white/5 text-xs text-white hover:bg-white/15"
                    >
                      Use sound
                    </Button>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove ${track.name}`}
                    onClick={() => onRemoveTrack(track.id)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/50 hover:bg-[#fe2c55]/20 hover:text-[#fe2c55]"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Videos Theater View                                                       */
/* ------------------------------------------------------------------------- */
export function LocalVideosTheaterView({
  items,
  metaMap,
  onAddMedia,
  onOpenInFeed,
}: {
  items: LocalVideo[];
  metaMap: LocalVideoMetaMap;
  onAddMedia: () => void;
  onOpenInFeed: (videoId: string) => void;
}) {
  const videosOnly = useMemo(() => items.filter((i) => i.kind !== "photo"), [items]);
  const [selectedId, setSelectedId] = useState<string | null>(videosOnly[0]?.id ?? null);
  const selected = videosOnly.find((v) => v.id === selectedId) ?? videosOnly[0] ?? null;
  const url = useLocalObjectUrl(selected?.blob ?? null);

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-10">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl text-white">Videos</h2>
            <p className="text-xs text-white/60">
              Widescreen &amp; full-controls player for your device clips
            </p>
          </div>
          <Button
            type="button"
            onClick={onAddMedia}
            className="rounded-full bg-white text-black hover:bg-white/90"
          >
            <Plus className="size-4" /> Add video
          </Button>
        </div>

        {selected && url ? (
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-black">
            <video
              key={url}
              src={url}
              controls
              playsInline
              className="aspect-video w-full bg-black"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-semibold text-white">
                  {metaMap[selected.id]?.caption?.trim() || cleanLocalVideoTitle(selected.name)}
                </p>
                <p className="text-xs tabular-nums text-white/55">
                  {formatLocalBytes(selected.blob.size)} · {formatLocalAddedTime(selected.addedAt)}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onOpenInFeed(selected.id)}
                className="rounded-full border-white/15 bg-white/5 text-white hover:bg-white/15"
              >
                Watch in feed
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-10 text-center text-sm text-white/60">
            No device videos yet.
          </div>
        )}

        {videosOnly.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {videosOnly.map((v) => {
              const active = selected?.id === v.id;
              const title = metaMap[v.id]?.caption?.trim() || cleanLocalVideoTitle(v.name);
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedId(v.id)}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-white/40 bg-white/10"
                      : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"
                  }`}
                >
                  <div className="flex h-12 w-16 shrink-0 items-center justify-center rounded-lg bg-black text-white/75">
                    <Play className="size-4 fill-current" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white">{title}</p>
                    <p className="text-xs tabular-nums text-white/55">
                      {formatLocalBytes(v.blob.size)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Messages View (Local Notes & Creator Threads)                             */
/* ------------------------------------------------------------------------- */
export function LocalMessagesView({
  profile,
  messages,
  follows,
  onSendMessage,
}: {
  profile: LocalProfile;
  messages: LocalNoteMessage[];
  follows: string[];
  onSendMessage: (toHandle: string, text: string) => void;
}) {
  const handles = useMemo(
    () => Array.from(new Set([profile.handle, ...follows])),
    [follows, profile.handle],
  );
  const [selectedHandle, setSelectedHandle] = useState(handles[0] ?? profile.handle);
  const [draft, setDraft] = useState("");

  const thread = messages.filter((m) => m.toHandle === selectedHandle);

  return (
    <div className="no-scrollbar flex min-h-0 flex-1 flex-col bg-background pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
      <div className="border-b border-white/10 px-4 py-3 md:px-8">
        <h2 className="font-display text-xl text-white">Local Messages &amp; Notes</h2>
        <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto">
          {handles.map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => setSelectedHandle(h)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                selectedHandle === h
                  ? "bg-white text-black"
                  : "bg-white/10 text-white/75 hover:bg-white/20"
              }`}
            >
              @{h}
            </button>
          ))}
        </div>
      </div>

      <div className="no-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4 md:px-8">
        {thread.length === 0 ? (
          <p className="py-12 text-center text-sm text-white/55">
            Save quick notes, scripts, or reminders in this thread for @{selectedHandle}.
          </p>
        ) : (
          thread.map((msg) => (
            <div
              key={msg.id}
              className="ml-auto max-w-md rounded-2xl bg-[#2563EB] px-4 py-2.5 text-sm text-white"
            >
              <p>{msg.text}</p>
              <p className="mt-1 text-[10px] text-white/75">
                {formatLocalAddedTime(msg.createdAt)}
              </p>
            </div>
          ))
        )}
      </div>

      <div className="border-t border-white/10 p-3 md:px-8">
        <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black px-3 py-1.5">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 500))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && draft.trim()) {
                onSendMessage(selectedHandle, draft);
                setDraft("");
              }
            }}
            placeholder={`Note to @${selectedHandle}…`}
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/40 outline-none"
          />
          <Button
            type="button"
            size="sm"
            disabled={!draft.trim()}
            onClick={() => {
              onSendMessage(selectedHandle, draft);
              setDraft("");
            }}
            className="rounded-full bg-white text-black hover:bg-white/90"
          >
            Send
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Shop / Themes & Groups / Collections Views                                */
/* ------------------------------------------------------------------------- */
const THEME_SWATCHES = [
  { id: "dark", label: "Classic Black", color: "#000000" },
  { id: "blue", label: "Coolerup Blue", color: "#2563EB" },
  { id: "pink", label: "Neon Pink", color: "#EC4899" },
  { id: "red", label: "Crimson Red", color: "#DC2626" },
  { id: "green", label: "Emerald Green", color: "#16A34A" },
  { id: "purple", label: "Royal Purple", color: "#9333EA" },
  { id: "orange", label: "Sunset Orange", color: "#EA580C" },
] as const;

export function LocalShopView() {
  const [activeTheme, setActiveTheme] = useState(() => readPref("theme", "dark"));

  const pickTheme = (id: string) => {
    writePref("theme", id);
    setActiveTheme(id);
    toast.success("Theme updated");
  };

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h2 className="font-display text-2xl text-white">Local Shop &amp; Themes</h2>
          <p className="text-xs text-white/60">
            Free device-only appearance packs and Coolerup color themes.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {THEME_SWATCHES.map((sw) => {
            const selected = activeTheme === sw.id;
            return (
              <button
                key={sw.id}
                type="button"
                onClick={() => pickTheme(sw.id)}
                className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition ${
                  selected
                    ? "border-white bg-white/10"
                    : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"
                }`}
              >
                <span
                  className="h-10 w-10 shrink-0 rounded-full border border-white/25"
                  style={{ backgroundColor: sw.color }}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-white">{sw.label}</p>
                  <p className="text-xs text-white/55">Free local pack</p>
                </div>
                {selected && <Check className="size-5 text-white" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function LocalGroupsView({
  collections,
  items,
  onSaveCollection,
  onPlayVideo,
}: {
  collections: LocalCollection[];
  items: LocalVideo[];
  onSaveCollection: (name: string, description: string, videoIds: string[]) => void;
  onPlayVideo: (videoId: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-10">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl text-white">Local Groups &amp; Playlists</h2>
            <p className="text-xs text-white/60">Organize device clips into playlists.</p>
          </div>
          <Button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="rounded-full bg-white text-black hover:bg-white/90"
          >
            <Plus className="size-4" /> New playlist
          </Button>
        </div>

        {creating && (
          <div className="space-y-3 rounded-2xl border border-white/15 bg-white/[0.04] p-4">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Playlist name"
              className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-sm text-white outline-none"
            />
            <input
              type="text"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Description (optional)"
              className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-sm text-white outline-none"
            />
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
              {items.map((v) => {
                const picked = selectedIds.includes(v.id);
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() =>
                      setSelectedIds((prev) =>
                        picked ? prev.filter((id) => id !== v.id) : [...prev, v.id],
                      )
                    }
                    className={`rounded-full px-3 py-1 text-xs font-medium ${
                      picked ? "bg-white text-black" : "bg-white/10 text-white/80"
                    }`}
                  >
                    {cleanLocalVideoTitle(v.name)}
                  </button>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setCreating(false)} className="text-white/75">
                Cancel
              </Button>
              <Button
                onClick={() => {
                  onSaveCollection(name, desc, selectedIds);
                  setCreating(false);
                  setName("");
                  setDesc("");
                  setSelectedIds([]);
                }}
                className="bg-white text-black hover:bg-white/90"
              >
                Save playlist
              </Button>
            </div>
          </div>
        )}

        {collections.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-8 text-center">
            <Users className="mx-auto size-10 text-white/40" />
            <p className="mt-3 text-sm font-semibold text-white">No local playlists yet</p>
            <p className="mt-1 text-xs text-white/60">Create a playlist to group clips together.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {collections.map((col) => (
              <div
                key={col.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-white">{col.name}</p>
                  {col.description && <p className="text-xs text-white/60">{col.description}</p>}
                  <p className="mt-1 text-xs tabular-nums text-white/50">
                    {col.videoIds.length} clips
                  </p>
                </div>
                {col.videoIds[0] && (
                  <Button
                    size="sm"
                    onClick={() => onPlayVideo(col.videoIds[0]!)}
                    className="rounded-full bg-white text-black hover:bg-white/90"
                  >
                    Play
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Profile View (Videos / Saved / Liked / Private tabs)                      */
/* ------------------------------------------------------------------------- */
export function LocalProfileView({
  profile,
  items,
  metaMap,
  follows,
  onSaveProfile,
  onOpenInFeed,
  onEditItem,
  onRemoveItem,
  onOpenSettings,
}: {
  profile: LocalProfile;
  items: LocalVideo[];
  metaMap: LocalVideoMetaMap;
  follows: string[];
  onSaveProfile: (patch: Partial<LocalProfile>) => void;
  onOpenInFeed: (videoId: string) => void;
  onEditItem: (item: LocalVideo) => void;
  onRemoveItem: (item: LocalVideo) => void;
  onOpenSettings: () => void;
}) {
  const [subTab, setSubTab] = useState<"videos" | "saved" | "liked" | "private">("videos");
  const [editing, setEditing] = useState(false);
  const [handleDraft, setHandleDraft] = useState(profile.handle);
  const [nameDraft, setNameDraft] = useState(profile.displayName);
  const [bioDraft, setBioDraft] = useState(profile.bio);

  const likesCount = items.filter((i) => metaMap[i.id]?.liked).length;
  const shown = useMemo(
    () =>
      [...items]
        .sort((a, b) => b.addedAt - a.addedAt)
        .filter((i) => {
          const meta = metaMap[i.id];
          const isPriv = Boolean(meta?.isPrivate ?? i.isPrivate);
          if (subTab === "private") return isPriv;
          if (subTab === "saved") return Boolean(meta?.saved);
          if (subTab === "liked") return Boolean(meta?.liked);
          return !isPriv;
        }),
    [items, metaMap, subTab],
  );

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-10">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-2 border-white/20 bg-primary font-display text-3xl uppercase text-primary-foreground">
            {profile.avatarUrl ? (
              <img src={profile.avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              (profile.handle[0] ?? "D")
            )}
          </div>
          <h2 className="mt-3 font-display text-xl text-white">{profile.displayName}</h2>
          <p className="text-sm text-white/65">@{profile.handle}</p>
          {profile.bio && <p className="mt-2 max-w-md text-sm text-white/80">{profile.bio}</p>}

          <div className="mt-4 flex items-center gap-6 text-center">
            <div>
              <p className="text-base font-bold tabular-nums text-white">{follows.length}</p>
              <p className="text-xs text-white/55">Following</p>
            </div>
            <div>
              <p className="text-base font-bold tabular-nums text-white">{items.length}</p>
              <p className="text-xs text-white/55">Clips</p>
            </div>
            <div>
              <p className="text-base font-bold tabular-nums text-white">{likesCount}</p>
              <p className="text-xs text-white/55">Likes</p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setHandleDraft(profile.handle);
                setNameDraft(profile.displayName);
                setBioDraft(profile.bio);
                setEditing(true);
              }}
              className="rounded-xl border-white/20 bg-white/5 text-white hover:bg-white/10"
            >
              <Pencil className="size-3.5" /> Edit profile
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenSettings}
              className="rounded-xl border-white/20 bg-white/5 text-white hover:bg-white/10"
            >
              <Settings className="size-3.5" /> Settings
            </Button>
            <Link
              to="/"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/20 bg-white/5 px-3 text-xs font-semibold text-white hover:bg-white/10"
            >
              <Globe className="size-3.5" /> Online
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-4 border-b border-white/10">
          {(
            [
              { id: "videos", label: "Videos", icon: Layers },
              { id: "saved", label: "Saved", icon: Bookmark },
              { id: "liked", label: "Liked", icon: Heart },
              { id: "private", label: "Private", icon: Lock },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`flex items-center justify-center gap-1.5 border-b-2 py-2.5 text-xs font-semibold transition ${
                  active
                    ? "border-white text-white"
                    : "border-transparent text-white/55 hover:text-white"
                }`}
              >
                <Icon className="size-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {shown.length === 0 ? (
          <div className="py-12 text-center text-sm text-white/55">No clips in {subTab} yet.</div>
        ) : (
          <div className="grid grid-cols-3 gap-1 sm:gap-2 md:grid-cols-4">
            {shown.map((item) => {
              const title = metaMap[item.id]?.caption?.trim() || cleanLocalVideoTitle(item.name);
              return (
                <LocalProfileGridTile
                  key={item.id}
                  item={item}
                  title={title}
                  onOpen={() => onOpenInFeed(item.id)}
                  onEdit={() => onEditItem(item)}
                  onRemove={() => onRemoveItem(item)}
                />
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="border-white/15 bg-zinc-950 text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Edit device profile</DialogTitle>
            <DialogDescription className="text-xs text-white/60">
              Saved only in this browser.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <input
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Display name"
              className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-sm text-white outline-none"
            />
            <div className="flex items-center rounded-xl border border-white/15 bg-black px-3 py-2">
              <span className="text-sm font-bold text-white/50">@</span>
              <input
                type="text"
                value={handleDraft}
                onChange={(e) => setHandleDraft(e.target.value.slice(0, 24))}
                placeholder="device"
                className="min-w-0 flex-1 bg-transparent pl-1 text-sm text-white outline-none"
              />
            </div>
            <textarea
              rows={3}
              value={bioDraft}
              onChange={(e) => setBioDraft(e.target.value.slice(0, 200))}
              placeholder="Bio"
              className="w-full resize-none rounded-xl border border-white/15 bg-black px-3 py-2 text-sm text-white outline-none"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEditing(false)} className="text-white/75">
                Cancel
              </Button>
              <Button
                onClick={() => {
                  onSaveProfile({
                    displayName: nameDraft,
                    handle: handleDraft,
                    bio: bioDraft,
                  });
                  setEditing(false);
                  toast.success("Profile updated");
                }}
                className="bg-white text-black hover:bg-white/90"
              >
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LocalProfileGridTile({
  item,
  title,
  onOpen,
  onEdit,
  onRemove,
}: {
  item: LocalVideo;
  title: string;
  onOpen: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const url = useLocalObjectUrl(item.blob);
  const isPhoto = item.kind === "photo" || item.blob.type.startsWith("image/");

  return (
    <div className="group relative aspect-[9/16] overflow-hidden rounded-xl border border-white/10 bg-zinc-950">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${title}`}
        className="block h-full w-full text-left"
      >
        {url ? (
          isPhoto ? (
            <img src={url} alt={title} className="h-full w-full object-cover" />
          ) : (
            <video
              src={url}
              muted
              playsInline
              preload="metadata"
              className="h-full w-full object-cover"
            />
          )
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-zinc-900">
            <Film className="size-6 text-white/30" />
          </div>
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent p-2 pt-8">
          <p className="line-clamp-2 text-xs font-semibold text-white">{title}</p>
        </div>
      </button>
      <div className="absolute right-1.5 top-1.5 flex items-center gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100">
        <button
          type="button"
          aria-label={`Edit ${title}`}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
          className="flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur"
        >
          <Pencil className="size-3" />
        </button>
        <button
          type="button"
          aria-label={`Remove ${title}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur hover:bg-[#fe2c55]"
        >
          <Trash2 className="size-3" />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Settings View                                                             */
/* ------------------------------------------------------------------------- */
export function LocalSettingsView({
  totalCount,
  totalBytes,
  onClearAll,
}: {
  totalCount: number;
  totalBytes: number;
  onClearAll: () => Promise<void>;
}) {
  const autoNext = useAutoNext();
  const [haptics, setHaptics] = useState(() => readBool("haptics", true));
  const [reduceMotion, setReduceMotion] = useState(() => readBool("reduce-motion", false));
  const [theme, setTheme] = useState(() => readPref("theme", "dark"));
  const [confirmClear, setConfirmClear] = useState(false);

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-10">
      <div className="mx-auto max-w-2xl space-y-6">
        <div>
          <h2 className="font-display text-2xl text-white">Local Settings</h2>
          <p className="text-xs text-white/60">Playback, theme, and device storage preferences.</p>
        </div>

        <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.03]">
          <button
            type="button"
            onClick={() => setAutoNextEnabled(!autoNext)}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left"
          >
            <div>
              <p className="text-sm font-semibold text-white">Auto-advance feed</p>
              <p className="text-xs text-white/55">
                Automatically scroll to next clip when finished
              </p>
            </div>
            <span className="text-xs font-bold text-white">{autoNext ? "On" : "Off"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !haptics;
              writePref("haptics", String(next));
              setHaptics(next);
            }}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left"
          >
            <div>
              <p className="text-sm font-semibold text-white">Haptic feedback</p>
              <p className="text-xs text-white/55">Subtle vibration on likes and long presses</p>
            </div>
            <span className="text-xs font-bold text-white">{haptics ? "On" : "Off"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !reduceMotion;
              writePref("reduce-motion", String(next));
              setReduceMotion(next);
            }}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left"
          >
            <div>
              <p className="text-sm font-semibold text-white">Reduce motion</p>
              <p className="text-xs text-white/55">Minimize animations across screens</p>
            </div>
            <span className="text-xs font-bold text-white">{reduceMotion ? "On" : "Off"}</span>
          </button>
        </div>

        <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Palette className="size-4" />
            <span>App theme</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {THEME_SWATCHES.map((sw) => (
              <button
                key={sw.id}
                type="button"
                onClick={() => {
                  writePref("theme", sw.id);
                  setTheme(sw.id);
                }}
                className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  theme === sw.id
                    ? "border-white bg-white/15 text-white"
                    : "border-white/15 bg-black/40 text-white/75"
                }`}
              >
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: sw.color }} />
                <span>{sw.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          {(() => {
            const usage = computeLocalStorageUsage(totalBytes);
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      Browser storage ({LOCAL_UPLOAD_QUOTA_LABEL} local limit)
                    </p>
                    <p className="text-xs tabular-nums text-white/60">
                      {totalCount} clips · {formatLocalBytes(usage.usedBytes)} of{" "}
                      {LOCAL_UPLOAD_QUOTA_LABEL} used ({formatLocalBytes(usage.remainingBytes)}{" "}
                      remaining)
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={totalCount === 0 && totalBytes === 0}
                    onClick={() => setConfirmClear(true)}
                    className="border-[#fe2c55]/40 text-[#fe2c55] hover:bg-[#fe2c55]/15"
                  >
                    Clear local library
                  </Button>
                </div>
                <div
                  role="progressbar"
                  aria-label="Local browser storage usage"
                  aria-valuenow={usage.percentUsed}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2 w-full overflow-hidden rounded-full bg-white/10"
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      usage.percentUsed >= 95
                        ? "bg-[#fe2c55]"
                        : usage.percentUsed >= 75
                          ? "bg-amber-400"
                          : "bg-emerald-400"
                    }`}
                    style={{ width: `${usage.percentUsed}%` }}
                  />
                </div>
              </>
            );
          })()}
        </div>

        <Link
          to="/"
          className="flex items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/5 py-3 text-sm font-bold text-white transition hover:bg-white/10"
        >
          <Globe className="size-4" /> Return to online Coolerup
        </Link>
      </div>

      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent className="border-white/15 bg-zinc-950 text-white sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Clear local library?</DialogTitle>
            <DialogDescription className="text-xs text-white/65">
              This removes all clips, comments, stories, and music from this browser. Original files
              on your device are never deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="ghost"
              onClick={() => setConfirmClear(false)}
              className="text-white/75"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirmClear(false);
                void onClearAll();
              }}
              className="bg-[#fe2c55] text-white hover:bg-[#fe2c55]/90"
            >
              Clear all
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
