import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Layers, Loader2, Type, Volume2, VolumeX, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { isImageUrl, parseCaption } from "@/lib/loop";
import { closeBottomSheetOverlay, openBottomSheetOverlay } from "@/lib/commentsOverlay";
import {
  resolveStoryUrl,
  sanitizeStoryText,
  sharePostToStory,
  type ShareablePostToStory,
  type StoryBackdropStyle,
} from "@/lib/stories";

const BACKDROP_CYCLE: StoryBackdropStyle[] = ["blur", "gradient", "black"];
const BACKDROP_LABELS: Record<StoryBackdropStyle, string> = {
  blur: "Blurred",
  gradient: "Gradient",
  black: "Black",
};

export function ShareToStoryDialog({
  open,
  post,
  kind,
  onClose,
  onPosted,
}: {
  open: boolean;
  post: ShareablePostToStory;
  kind: "short" | "full";
  onClose: () => void;
  onPosted?: () => void;
}) {
  const auth = useAuth();
  const [src, setSrc] = useState("");
  const [muted, setMuted] = useState(false);
  const [bg, setBg] = useState<StoryBackdropStyle>("blur");
  const [note, setNote] = useState("");
  const [editingNote, setEditingNote] = useState(false);
  const [posting, setPosting] = useState(false);

  const isImage = isImageUrl(post.video_url);
  const author = (post.poster_username || post.username || "creator").replace(/^@+/, "");
  const rawCaption = post.title || (post.caption ? parseCaption(post.caption).text : "") || "";
  const cleanCaption = sanitizeStoryText(rawCaption, 120);

  useEffect(() => {
    if (!open) return;
    openBottomSheetOverlay();
    return () => closeBottomSheetOverlay();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setNote("");
    setEditingNote(false);
    setBg("blur");
    setMuted(false);

    let alive = true;
    resolveStoryUrl(post.video_url)
      .then((url) => {
        if (alive) setSrc(url);
      })
      .catch(() => {
        if (alive) setSrc("");
      });
    return () => {
      alive = false;
    };
  }, [open, post.video_url]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !posting) {
        if (editingNote) setEditingNote(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, posting, editingNote, onClose]);

  if (!open) return null;

  const cycleBackdrop = () => {
    setBg((cur) => BACKDROP_CYCLE[(BACKDROP_CYCLE.indexOf(cur) + 1) % BACKDROP_CYCLE.length]!);
  };

  const handlePublish = async () => {
    if (posting) return;
    if (!auth.user) {
      toast.error("Sign in to share to your story");
      void auth.signIn();
      return;
    }
    setPosting(true);
    try {
      await sharePostToStory(post, auth.handle ?? auth.profile?.handle, {
        kind,
        note: note.trim() || null,
        bg,
      });
      toast.success("Added to your story");
      onPosted?.();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't share to your story");
    } finally {
      setPosting(false);
    }
  };

  const content = (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/95 backdrop-blur-md sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share to story"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-black text-white sm:h-[min(860px,92dvh)] sm:max-w-[420px] sm:rounded-3xl sm:border sm:border-white/15 sm:shadow-2xl">
        {/* Ambient TikTok-style backdrop */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden bg-black">
          {bg === "blur" && src ? (
            isImage ? (
              <img
                src={src}
                alt=""
                aria-hidden="true"
                className="h-full w-full scale-125 object-cover opacity-55 blur-2xl brightness-50"
              />
            ) : (
              <video
                src={src}
                muted
                autoPlay
                loop
                playsInline
                aria-hidden="true"
                className="h-full w-full scale-125 object-cover opacity-55 blur-2xl brightness-50"
              />
            )
          ) : bg === "gradient" ? (
            <div className="h-full w-full bg-gradient-to-b from-zinc-800 via-zinc-950 to-black" />
          ) : (
            <div className="h-full w-full bg-black" />
          )}
        </div>

        {/* Top controls */}
        <header
          className="relative z-20 flex items-center justify-between px-4 pb-2"
          style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={posting}
            aria-label="Close story editor"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-95 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingNote((v) => !v)}
              aria-label="Add text to story"
              aria-pressed={editingNote}
              className={`flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur-md transition active:scale-95 ${
                editingNote || note.trim() ? "bg-white text-black" : "bg-black/45 text-white"
              }`}
            >
              <Type className="h-4 w-4" />
              <span>Text</span>
            </button>

            <button
              type="button"
              onClick={cycleBackdrop}
              aria-label={`Backdrop: ${BACKDROP_LABELS[bg]}`}
              className="flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-full bg-black/45 px-3 text-xs font-semibold text-white backdrop-blur-md transition active:scale-95"
            >
              <Layers className="h-4 w-4" />
              <span>{BACKDROP_LABELS[bg]}</span>
            </button>

            {!isImage && (
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? "Unmute preview" : "Mute preview"}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-95"
              >
                {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>
            )}
          </div>
        </header>

        {/* Centered TikTok-style shared post card */}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-3">
          <div className="relative aspect-[9/15] max-h-full w-full max-w-[290px] overflow-hidden rounded-2xl border border-white/15 bg-zinc-900 shadow-2xl">
            {src ? (
              isImage ? (
                <img
                  src={src}
                  alt={cleanCaption || `Post by @${author}`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <video
                  src={src}
                  autoPlay
                  loop
                  playsInline
                  muted={muted}
                  className="h-full w-full object-cover"
                />
              )
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-zinc-900 text-zinc-400">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            )}

            <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent px-3.5 pt-3 pb-6">
              <p className="truncate text-xs font-semibold text-white drop-shadow">@{author}</p>
            </div>

            {cleanCaption && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3.5 pt-8 pb-3.5">
                <p className="line-clamp-2 text-xs leading-snug text-white/95 drop-shadow">
                  {cleanCaption}
                </p>
              </div>
            )}
          </div>

          {note.trim() && !editingNote && (
            <button
              type="button"
              onClick={() => setEditingNote(true)}
              className="mt-3 max-w-[300px] rounded-xl bg-black/65 px-3.5 py-2 text-center text-sm font-semibold text-white shadow-lg backdrop-blur-sm"
            >
              {note.trim()}
            </button>
          )}
        </div>

        {/* Inline text editor overlay when active */}
        {editingNote && (
          <div className="relative z-30 mx-4 mb-3 flex items-center gap-2 rounded-2xl border border-white/15 bg-zinc-900/95 p-2 shadow-xl backdrop-blur-md">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={120}
              autoFocus
              placeholder="Add text to your story..."
              aria-label="Story text"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  setEditingNote(false);
                }
              }}
              className="min-h-[40px] flex-1 bg-transparent px-2 text-sm text-white placeholder:text-zinc-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setEditingNote(false)}
              aria-label="Done editing text"
              className="flex h-10 items-center gap-1 rounded-xl bg-white px-3 text-xs font-semibold text-black"
            >
              <Check className="h-4 w-4" />
              Done
            </button>
          </div>
        )}

        {/* Bottom CTA bar matching TikTok's "Your Story" action */}
        <footer
          className="relative z-20 flex items-center gap-3 bg-gradient-to-t from-black via-black/85 to-transparent px-4 pt-3"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
        >
          <button
            type="button"
            onClick={() => void handlePublish()}
            disabled={posting}
            className="flex h-12 w-full items-center justify-center gap-2.5 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-lg transition active:scale-[0.98] disabled:opacity-60"
          >
            {posting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : auth.avatar ? (
              <img
                src={auth.avatar}
                alt=""
                className="h-6 w-6 rounded-full border border-white/60 object-cover"
              />
            ) : null}
            <span>{posting ? "Posting to story..." : "Add to your story"}</span>
          </button>
        </footer>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(content, document.body);
  }
  return content;
}
