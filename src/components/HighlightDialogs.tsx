import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Film, ImagePlus, Loader2, Plus, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { closeBottomSheetOverlay, openBottomSheetOverlay } from "@/lib/commentsOverlay";
import { resolveStoryUrl, type Story } from "@/lib/stories";
import {
  addItemsToHighlight,
  createHighlight,
  fetchHighlightPickerStories,
  fetchOwnHighlights,
  fetchStoryHighlightIds,
  MAX_HIGHLIGHT_TITLE_LENGTH,
  toggleStoryInHighlight,
  type StoryHighlight,
} from "@/lib/storyHighlights";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function HighlightMiniCover({ highlight }: { highlight: StoryHighlight }) {
  const [src, setSrc] = useState("");
  const mediaType = highlight.items[0]?.media_type ?? "image";
  const rawCoverUrl = highlight.cover_url || highlight.items[0]?.media_url || "";

  useEffect(() => {
    let alive = true;
    if (!rawCoverUrl) {
      setSrc("");
      return;
    }
    resolveStoryUrl(rawCoverUrl)
      .then((u) => {
        if (alive) setSrc(u);
      })
      .catch(() => {
        if (alive) setSrc("");
      });
    return () => {
      alive = false;
    };
  }, [rawCoverUrl]);

  if (!src) {
    return (
      <span className="flex h-full w-full items-center justify-center bg-zinc-800 text-white/60">
        <Sparkles className="h-4 w-4" />
      </span>
    );
  }
  if (mediaType === "video") {
    return (
      <video
        src={`${src}#t=0.5`}
        muted
        playsInline
        preload="metadata"
        className="h-full w-full object-cover"
      />
    );
  }
  return <img src={src} alt="" className="h-full w-full object-cover" />;
}

function PickerStoryTile({
  story,
  order,
  onToggle,
}: {
  story: Story;
  order: number;
  onToggle: () => void;
}) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    let alive = true;
    resolveStoryUrl(story.media_url)
      .then((u) => {
        if (alive) setSrc(u);
      })
      .catch(() => {
        if (alive) setSrc("");
      });
    return () => {
      alive = false;
    };
  }, [story.id, story.media_url]);

  const selected = order > 0;

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={selected}
      aria-label={`Select story ${story.id}`}
      className={`relative aspect-[9/14] w-full overflow-hidden rounded-xl bg-zinc-900 transition ${
        selected
          ? "ring-2 ring-primary ring-offset-1 ring-offset-zinc-950"
          : "opacity-85 hover:opacity-100"
      }`}
    >
      {src ? (
        story.media_type === "video" ? (
          <video
            src={`${src}#t=0.5`}
            muted
            playsInline
            preload="metadata"
            className="h-full w-full object-cover"
          />
        ) : (
          <img src={src} alt="" className="h-full w-full object-cover" />
        )
      ) : (
        <div className="h-full w-full bg-zinc-800" />
      )}
      {story.media_type === "video" && (
        <span className="absolute bottom-1.5 left-1.5 rounded bg-black/60 p-1 text-white">
          <Film className="h-3 w-3" />
        </span>
      )}
      <span
        className={`absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
          selected
            ? "bg-primary text-primary-foreground"
            : "border border-white/70 bg-black/40 text-transparent"
        }`}
      >
        {selected ? order : ""}
      </span>
    </button>
  );
}

export function AddToHighlightSheet({
  open,
  story,
  username,
  onClose,
}: {
  open: boolean;
  story: Story;
  username: string;
  onClose: () => void;
}) {
  const [highlights, setHighlights] = useState<StoryHighlight[]>([]);
  const [includedIds, setIncludedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [creatingNew, setCreatingNew] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setCreatingNew(false);
    setNewTitle("");
    Promise.all([fetchOwnHighlights(), fetchStoryHighlightIds(story.id)])
      .then(([list, ids]) => {
        if (!alive) return;
        setHighlights(list);
        setIncludedIds(new Set(ids));
      })
      .catch(() => {
        if (!alive) return;
        setHighlights([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, story.id]);

  if (!open) return null;

  async function handleToggle(hl: StoryHighlight) {
    if (busyId) return;
    setBusyId(hl.id);
    try {
      const added = await toggleStoryInHighlight(hl.id, story);
      setIncludedIds((prev) => {
        const next = new Set(prev);
        if (added) next.add(hl.id);
        else next.delete(hl.id);
        return next;
      });
      toast.success(added ? `Added to "${hl.title}"` : `Removed from "${hl.title}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't update highlight");
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateNew(e: React.FormEvent) {
    e.preventDefault();
    if (busyId || !newTitle.trim()) return;
    setBusyId("new");
    try {
      const created = await createHighlight({
        username,
        title: newTitle,
        stories: [story],
      });
      setHighlights((prev) => [created, ...prev]);
      setIncludedIds((prev) => new Set([...prev, created.id]));
      setNewTitle("");
      setCreatingNew(false);
      toast.success(`Added to "${created.title}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't create highlight");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 backdrop-blur-[1px]"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add to highlights"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[70dvh] w-full max-w-lg flex-col rounded-t-2xl border-t border-white/10 bg-zinc-950 text-white shadow-2xl"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/25" />
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <span className="text-sm font-bold">Add to Highlights</span>
          <button
            type="button"
            aria-label="Close highlights picker"
            onClick={onClose}
            className="rounded-full p-1 text-white/70 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {!creatingNew ? (
            <button
              type="button"
              onClick={() => setCreatingNew(true)}
              className="mb-3 flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-dashed border-white/20 bg-white/5 px-3 py-2 text-left transition hover:bg-white/10"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/20 text-primary">
                <Plus className="h-5 w-5" />
              </span>
              <span className="text-sm font-semibold text-white">New highlight</span>
            </button>
          ) : (
            <form
              onSubmit={(e) => void handleCreateNew(e)}
              className="mb-3 flex items-center gap-2 rounded-xl border border-white/15 bg-zinc-900 p-2"
            >
              <Input
                aria-label="New highlight title"
                placeholder="Highlight name…"
                value={newTitle}
                maxLength={MAX_HIGHLIGHT_TITLE_LENGTH}
                autoFocus
                disabled={busyId === "new"}
                onChange={(e) => setNewTitle(e.target.value)}
                className="h-9 flex-1 border-0 bg-transparent text-sm text-white placeholder:text-zinc-400 focus-visible:ring-0"
              />
              <Button type="submit" size="sm" disabled={busyId === "new" || !newTitle.trim()}>
                {busyId === "new" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create"}
              </Button>
            </form>
          )}

          {loading ? (
            <div className="flex h-32 items-center justify-center text-white/60">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : highlights.length === 0 ? (
            <p className="py-6 text-center text-xs text-white/60">
              Save your favorite stories to keep them on your profile beyond 24 hours.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {highlights.map((hl) => {
                const included = includedIds.has(hl.id);
                const busy = busyId === hl.id;
                return (
                  <li key={hl.id}>
                    <button
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void handleToggle(hl)}
                      className="flex min-h-[56px] w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition hover:bg-white/5 disabled:opacity-60"
                    >
                      <span className="h-11 w-11 shrink-0 overflow-hidden rounded-full ring-1 ring-white/20">
                        <HighlightMiniCover highlight={hl} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-white">
                          {hl.title}
                        </span>
                        <span className="block text-xs text-white/60">
                          {hl.items.length} {hl.items.length === 1 ? "story" : "stories"}
                        </span>
                      </span>
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                          included
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-white/30 bg-transparent text-transparent"
                        }`}
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-white" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export function CreateHighlightDialog({
  open,
  username,
  targetHighlight,
  onClose,
  onDone,
}: {
  open: boolean;
  username: string;
  targetHighlight?: { id: string; title: string } | null;
  onClose: () => void;
  onDone?: (highlight?: StoryHighlight) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [pickerStories, setPickerStories] = useState<Story[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    openBottomSheetOverlay();
    return () => closeBottomSheetOverlay();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setTitle(targetHighlight?.title ?? "");
    setSelectedIds([]);
    setFiles([]);
    setLoading(true);
    fetchHighlightPickerStories(username)
      .then((list) => {
        if (alive) setPickerStories(list);
      })
      .catch(() => {
        if (alive) setPickerStories([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, username, targetHighlight?.id, targetHighlight?.title]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const isAddingToExisting = Boolean(targetHighlight);
  const totalSelected = selectedIds.length + files.length;

  function toggleStorySelection(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function handleAddFiles(picked: FileList | null) {
    const valid = Array.from(picked ?? []).filter(
      (f) =>
        (f.type.startsWith("image/") && f.type !== "image/svg+xml") || f.type.startsWith("video/"),
    );
    if (valid.length === 0) return;
    setFiles((prev) => [...prev, ...valid]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || totalSelected === 0) return;
    const selectedStories = selectedIds
      .map((id) => pickerStories.find((s) => s.id === id))
      .filter((s): s is Story => Boolean(s));

    setSaving(true);
    try {
      if (targetHighlight) {
        await addItemsToHighlight(targetHighlight.id, {
          stories: selectedStories,
          files,
        });
        toast.success(`Added to "${targetHighlight.title}"`);
        onDone?.();
      } else {
        const created = await createHighlight({
          username,
          title,
          stories: selectedStories,
          files,
        });
        toast.success(`Created "${created.title}"`);
        onDone?.(created);
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save highlight");
    } finally {
      setSaving(false);
    }
  }

  const content = (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/90 backdrop-blur-md sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isAddingToExisting ? "Add stories to highlight" : "Create highlight"}
      onClick={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex h-dvh w-full flex-col overflow-hidden bg-zinc-950 text-white sm:h-[min(760px,90dvh)] sm:max-w-[440px] sm:rounded-3xl sm:border sm:border-white/15 sm:shadow-2xl"
      >
        <header
          className="flex items-center justify-between border-b border-white/10 px-4 pb-3"
          style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
        >
          <h2 className="text-base font-bold">
            {isAddingToExisting ? `Add to "${targetHighlight?.title}"` : "New Highlight"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close highlight creator"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {!isAddingToExisting && (
            <div>
              <label
                htmlFor="highlight-title-input"
                className="mb-1.5 block text-xs font-semibold text-white/70"
              >
                Highlight title
              </label>
              <Input
                id="highlight-title-input"
                aria-label="Highlight title"
                placeholder="e.g. Summer 2026, Skate, Trips"
                value={title}
                maxLength={MAX_HIGHLIGHT_TITLE_LENGTH}
                onChange={(e) => setTitle(e.target.value)}
                className="border-white/15 bg-zinc-900 text-white placeholder:text-zinc-500"
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white/75">
              Select stories or upload media
            </span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/20"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>Upload</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              className="hidden"
              onChange={(e) => {
                handleAddFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </div>

          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((f, idx) => (
                <span
                  key={`${f.name}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary/20 px-3 py-1 text-xs font-medium text-white"
                >
                  <span className="max-w-[140px] truncate">{f.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-white/70 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {loading ? (
            <div className="flex h-40 items-center justify-center text-white/60">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : pickerStories.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/5 px-6 py-10 text-center">
              <p className="text-sm font-semibold text-white">No saved stories yet</p>
              <p className="mt-1 text-xs text-white/60">
                Upload photos or videos above to start this highlight.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {pickerStories.map((s) => (
                <PickerStoryTile
                  key={s.id}
                  story={s}
                  order={selectedIds.indexOf(s.id) + 1}
                  onToggle={() => toggleStorySelection(s.id)}
                />
              ))}
            </div>
          )}
        </div>

        <footer
          className="border-t border-white/10 px-4 pt-3"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
        >
          <Button
            type="submit"
            disabled={saving || totalSelected === 0 || (!isAddingToExisting && !title.trim())}
            className="h-12 w-full rounded-full text-sm font-semibold"
          >
            {saving ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : isAddingToExisting ? (
              `Add ${totalSelected || ""} to highlight`.trim()
            ) : (
              "Create highlight"
            )}
          </Button>
        </footer>
      </form>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(content, document.body);
  }
  return content;
}
