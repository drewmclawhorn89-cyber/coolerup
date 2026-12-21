import { useCallback, useEffect, useState } from "react";
import { Plus, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { StoryViewer } from "@/components/StoryViewer";
import { CreateHighlightDialog } from "@/components/HighlightDialogs";
import {
  deleteHighlight,
  fetchProfileHighlights,
  HIGHLIGHTS_CHANGED_EVENT,
  highlightToStories,
  removeHighlightItem,
  renameHighlight,
  type StoryHighlight,
} from "@/lib/storyHighlights";
import { resolveStoryUrl, type SharedPostStoryMeta } from "@/lib/stories";

function HighlightBubbleThumb({ highlight }: { highlight: StoryHighlight }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const mediaType = highlight.items[0]?.media_type ?? "image";
  const rawCoverUrl = highlight.cover_url || highlight.items[0]?.media_url || "";

  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!rawCoverUrl) {
      setSrc("");
      return;
    }
    resolveStoryUrl(rawCoverUrl)
      .then((u) => {
        if (!alive) return;
        if (!u) {
          setSrc("");
          setFailed(true);
        } else {
          setSrc(u);
          setFailed(false);
        }
      })
      .catch(() => {
        if (alive) {
          setSrc("");
          setFailed(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [rawCoverUrl]);

  if (!src || failed) {
    return (
      <span className="flex h-full w-full items-center justify-center bg-zinc-900 text-white/60">
        <Sparkles className="h-5 w-5" />
      </span>
    );
  }

  if (mediaType === "video") {
    const videoSrc = src.includes("#") ? src : `${src}#t=0.5`;
    return (
      <video
        src={videoSrc}
        muted
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    );
  }
  return (
    <img
      src={src}
      alt={highlight.title}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  );
}

export function HighlightsRow({
  username,
  isOwn,
  isLockedPrivate,
  authorAvatar,
  textColor,
  onOpenPost,
  onOpenProfile,
  onViewerOpenChange,
}: {
  username: string;
  isOwn: boolean;
  isLockedPrivate?: boolean;
  authorAvatar?: string | null;
  textColor?: string | undefined;
  onOpenPost?: (meta: SharedPostStoryMeta) => void;
  onOpenProfile?: (handle: string) => void;
  onViewerOpenChange?: (open: boolean) => void;
}) {
  const [highlights, setHighlights] = useState<StoryHighlight[]>([]);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [addTarget, setAddTarget] = useState<{ id: string; title: string } | null>(null);

  const load = useCallback(async () => {
    if (!username || isLockedPrivate) {
      setHighlights([]);
      return;
    }
    try {
      const rows = await fetchProfileHighlights(username);
      setHighlights(rows);
    } catch {
      setHighlights([]);
    }
  }, [username, isLockedPrivate]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onChanged = (event: Event) => {
      const target = (event as CustomEvent<{ username?: string | null }>).detail?.username;
      if (!target || target.toLowerCase() === username.toLowerCase()) {
        void load();
      }
    };
    window.addEventListener(HIGHLIGHTS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(HIGHLIGHTS_CHANGED_EVENT, onChanged);
  }, [username, load]);

  const activeHighlight =
    activeHighlightId !== null
      ? (highlights.find((h) => h.id === activeHighlightId) ?? null)
      : null;

  useEffect(() => {
    onViewerOpenChange?.(Boolean(activeHighlight) || createOpen || Boolean(addTarget));
  }, [activeHighlight, createOpen, addTarget, onViewerOpenChange]);

  if (isLockedPrivate) return null;
  if (!isOwn && highlights.length === 0) return null;

  const activeIndex = activeHighlight
    ? highlights.findIndex((h) => h.id === activeHighlight.id)
    : -1;

  return (
    <>
      <section aria-label="Story highlights" className="w-full pt-2">
        <div className="no-scrollbar flex items-start gap-3.5 overflow-x-auto pb-1 touch-pan-x">
          {isOwn && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              aria-label="New highlight"
              className="flex w-[66px] shrink-0 flex-col items-center gap-1.5 transition active:scale-95"
            >
              <span
                className="flex h-16 w-16 items-center justify-center rounded-full border border-dashed border-white/35 bg-white/5 text-white/85"
                style={textColor ? { borderColor: textColor, color: textColor } : undefined}
              >
                <Plus className="h-6 w-6" />
              </span>
              <span
                className="w-full truncate text-center text-[11px] font-medium text-white/80"
                style={textColor ? { color: textColor, opacity: 0.85 } : undefined}
              >
                New
              </span>
            </button>
          )}

          {highlights.map((hl) => (
            <button
              key={hl.id}
              type="button"
              onClick={() => setActiveHighlightId(hl.id)}
              aria-label={`Open highlight ${hl.title}`}
              className="flex w-[66px] shrink-0 flex-col items-center gap-1.5 transition active:scale-95"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full border border-white/30 bg-zinc-900 p-[2px]">
                <span className="h-full w-full overflow-hidden rounded-full border border-black/70 bg-zinc-900">
                  <HighlightBubbleThumb highlight={hl} />
                </span>
              </span>
              <span
                className="w-full truncate text-center text-[11px] font-medium text-white/90"
                style={textColor ? { color: textColor } : undefined}
              >
                {hl.title}
              </span>
            </button>
          ))}
        </div>
      </section>

      {activeHighlight && activeHighlight.items.length > 0 && (
        <StoryViewer
          key={activeHighlight.id}
          stories={highlightToStories(activeHighlight)}
          isOwn={isOwn}
          authorAvatar={authorAvatar}
          authorName={activeHighlight.title}
          highlightInfo={{ id: activeHighlight.id, title: activeHighlight.title }}
          hasNextUser={activeIndex >= 0 && activeIndex + 1 < highlights.length}
          hasPrevUser={activeIndex > 0}
          onNextUser={() => {
            if (activeIndex >= 0 && activeIndex + 1 < highlights.length) {
              setActiveHighlightId(highlights[activeIndex + 1]!.id);
            } else {
              setActiveHighlightId(null);
            }
          }}
          onPrevUser={() => {
            if (activeIndex > 0) {
              setActiveHighlightId(highlights[activeIndex - 1]!.id);
            }
          }}
          onAddMoreToHighlight={
            isOwn
              ? () => {
                  const target = { id: activeHighlight.id, title: activeHighlight.title };
                  setActiveHighlightId(null);
                  setAddTarget(target);
                }
              : undefined
          }
          onRemoveHighlightItem={
            isOwn
              ? async (itemId) => {
                  await removeHighlightItem(activeHighlight.id, itemId);
                  setHighlights((prev) =>
                    prev
                      .map((h) =>
                        h.id === activeHighlight.id
                          ? { ...h, items: h.items.filter((i) => i.id !== itemId) }
                          : h,
                      )
                      .filter((h) => h.items.length > 0),
                  );
                  toast.success("Removed from highlight");
                }
              : undefined
          }
          onRenameHighlight={
            isOwn
              ? async (newTitle) => {
                  const clean = await renameHighlight(activeHighlight.id, newTitle);
                  setHighlights((prev) =>
                    prev.map((h) => (h.id === activeHighlight.id ? { ...h, title: clean } : h)),
                  );
                  toast.success("Highlight renamed");
                }
              : undefined
          }
          onDeleteHighlight={
            isOwn
              ? async () => {
                  await deleteHighlight(activeHighlight.id);
                  setHighlights((prev) => prev.filter((h) => h.id !== activeHighlight.id));
                  setActiveHighlightId(null);
                  toast.success("Highlight deleted");
                }
              : undefined
          }
          onClose={() => setActiveHighlightId(null)}
          onDeleted={() => {}}
          onOpenPost={onOpenPost}
          onOpenProfile={onOpenProfile}
        />
      )}

      {isOwn && (
        <CreateHighlightDialog
          open={createOpen || Boolean(addTarget)}
          username={username}
          targetHighlight={addTarget}
          onClose={() => {
            setCreateOpen(false);
            setAddTarget(null);
          }}
          onDone={() => {
            void load();
          }}
        />
      )}
    </>
  );
}
