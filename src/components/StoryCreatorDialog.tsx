import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { closeBottomSheetOverlay, openBottomSheetOverlay } from "@/lib/commentsOverlay";
import {
  postStory,
  storyFilterCss,
  type StoryBackdropStyle,
  type StoryFilterStyle,
  type StoryStyleMeta,
  type StoryTextColor,
  type StoryTextPosition,
  type StoryTextStyle,
} from "@/lib/stories";
import { stickerClasses, stickerPositionClass } from "@/lib/storyPostMeta";

type SlideItem = {
  id: string;
  file: File;
  url: string;
  mediaType: "image" | "video";
  style: StoryStyleMeta;
};

const BACKDROP_CYCLE: StoryBackdropStyle[] = ["blur", "gradient", "black"];
const BACKDROP_LABELS: Record<StoryBackdropStyle, string> = {
  blur: "Blurred",
  gradient: "Gradient",
  black: "Black",
};

const FILTER_OPTIONS: { id: StoryFilterStyle; label: string }[] = [
  { id: "none", label: "Original" },
  { id: "warm", label: "Warm" },
  { id: "cool", label: "Cool" },
  { id: "bw", label: "B&W" },
  { id: "vivid", label: "Vivid" },
];

const TEXT_STYLES: { id: StoryTextStyle; label: string }[] = [
  { id: "classic", label: "Classic" },
  { id: "boxed", label: "Box" },
  { id: "neon", label: "Neon" },
];

const TEXT_POSITIONS: { id: StoryTextPosition; label: string }[] = [
  { id: "top", label: "Top" },
  { id: "center", label: "Center" },
  { id: "bottom", label: "Bottom" },
];

const TEXT_COLORS: { id: StoryTextColor; label: string; swatch: string }[] = [
  { id: "white", label: "White", swatch: "bg-white" },
  { id: "black", label: "Black", swatch: "bg-zinc-900 border border-white/40" },
  { id: "pink", label: "Pink", swatch: "bg-[#fe2c55]" },
  { id: "cyan", label: "Cyan", swatch: "bg-cyan-400" },
  { id: "yellow", label: "Yellow", swatch: "bg-amber-300" },
];

function createDefaultStyle(): StoryStyleMeta {
  return {
    text: "",
    textStyle: "classic",
    textPos: "center",
    textColor: "white",
    filter: "none",
    bg: "blur",
    muted: false,
  };
}

export function StoryCreatorDialog({
  open,
  username,
  initialFiles,
  onClose,
  onPosted,
}: {
  open: boolean;
  username?: string | null;
  initialFiles?: File[] | null;
  onClose: () => void;
  onPosted?: () => void;
}) {
  const auth = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const slidesRef = useRef<SlideItem[]>([]);
  const [slides, setSlides] = useState<SlideItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [editingText, setEditingText] = useState(false);
  const [filterTrayOpen, setFilterTrayOpen] = useState(false);
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    slidesRef.current = slides;
  }, [slides]);

  useEffect(() => {
    if (!open) return;
    openBottomSheetOverlay();
    return () => closeBottomSheetOverlay();
  }, [open]);

  const addFiles = (picked: FileList | File[] | null | undefined) => {
    const valid = Array.from(picked ?? []).filter(
      (file) => file.type.startsWith("image/") || file.type.startsWith("video/"),
    );
    if (valid.length === 0) {
      if (picked && Array.from(picked).length > 0) {
        toast.error("Pick a photo or video");
      }
      return;
    }
    const created: SlideItem[] = valid.map((file) => ({
      id:
        globalThis.crypto?.randomUUID?.() ??
        `slide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      url: URL.createObjectURL(file),
      mediaType: file.type.startsWith("video/") ? "video" : "image",
      style: createDefaultStyle(),
    }));
    setSlides((prev) => {
      const next = [...prev, ...created];
      setActiveIndex(prev.length);
      return next;
    });
  };

  useEffect(() => {
    if (!open) {
      for (const s of slidesRef.current) URL.revokeObjectURL(s.url);
      setSlides([]);
      setActiveIndex(0);
      setEditingText(false);
      setFilterTrayOpen(false);
      return;
    }
    if (initialFiles && initialFiles.length > 0) {
      addFiles(initialFiles);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(
    () => () => {
      for (const s of slidesRef.current) URL.revokeObjectURL(s.url);
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !posting) {
        if (editingText) setEditingText(false);
        else if (filterTrayOpen) setFilterTrayOpen(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, posting, editingText, filterTrayOpen, onClose]);

  if (!open) return null;

  const activeSlide = slides[activeIndex] ?? null;
  const activeStyle = activeSlide?.style ?? createDefaultStyle();

  const updateActiveStyle = (patch: Partial<StoryStyleMeta>) => {
    if (!activeSlide) return;
    setSlides((prev) =>
      prev.map((slide, idx) =>
        idx === activeIndex ? { ...slide, style: { ...slide.style, ...patch } } : slide,
      ),
    );
  };

  const removeSlide = (idx: number) => {
    setSlides((prev) => {
      const target = prev[idx];
      if (target) URL.revokeObjectURL(target.url);
      const next = prev.filter((_, i) => i !== idx);
      setActiveIndex((cur) => Math.max(0, Math.min(cur, next.length - 1)));
      return next;
    });
  };

  const handlePublish = async () => {
    if (posting || slides.length === 0) return;
    const handle = (username ?? auth.handle ?? auth.profile?.handle ?? "").trim();
    if (!auth.user || !handle) {
      toast.error("Sign in to post a story");
      auth.signIn();
      return;
    }
    setPosting(true);
    try {
      for (const slide of slides) {
        await postStory(slide.file, handle, slide.style);
      }
      toast.success(slides.length > 1 ? `${slides.length} stories added` : "Added to your story");
      onPosted?.();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't post story");
    } finally {
      setPosting(false);
    }
  };

  const cycleBackdrop = () => {
    const cur = activeStyle.bg ?? "blur";
    const next = BACKDROP_CYCLE[(BACKDROP_CYCLE.indexOf(cur) + 1) % BACKDROP_CYCLE.length]!;
    updateActiveStyle({ bg: next });
  };

  const filterCss = storyFilterCss(activeStyle.filter);

  const content = (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/95 backdrop-blur-md sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Create story"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-black text-white sm:h-[min(860px,92dvh)] sm:max-w-[420px] sm:rounded-3xl sm:border sm:border-white/15 sm:shadow-2xl">
        {/* Ambient backdrop */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden bg-black">
          {activeSlide && activeStyle.bg === "blur" ? (
            activeSlide.mediaType === "image" ? (
              <img
                src={activeSlide.url}
                alt=""
                aria-hidden="true"
                className="h-full w-full scale-125 object-cover opacity-55 blur-2xl brightness-50"
              />
            ) : (
              <video
                src={activeSlide.url}
                muted
                autoPlay
                loop
                playsInline
                aria-hidden="true"
                className="h-full w-full scale-125 object-cover opacity-55 blur-2xl brightness-50"
              />
            )
          ) : activeStyle.bg === "gradient" ? (
            <div className="h-full w-full bg-gradient-to-b from-zinc-800 via-zinc-950 to-black" />
          ) : (
            <div className="h-full w-full bg-black" />
          )}
        </div>

        {/* Top controls */}
        <header
          className="relative z-20 flex items-center justify-between gap-2 px-4 pb-2"
          style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={posting}
            aria-label="Close story creator"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-95 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>

          {activeSlide && (
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setFilterTrayOpen(false);
                  setEditingText((v) => !v);
                }}
                aria-label="Add text to story"
                aria-pressed={editingText}
                className={`flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur-md transition active:scale-95 ${
                  editingText || activeStyle.text?.trim()
                    ? "bg-white text-black"
                    : "bg-black/45 text-white"
                }`}
              >
                <Type className="h-4 w-4" />
                <span>Aa</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setEditingText(false);
                  setFilterTrayOpen((v) => !v);
                }}
                aria-label="Story filters"
                aria-pressed={filterTrayOpen}
                className={`flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur-md transition active:scale-95 ${
                  filterTrayOpen || (activeStyle.filter && activeStyle.filter !== "none")
                    ? "bg-white text-black"
                    : "bg-black/45 text-white"
                }`}
              >
                <Sparkles className="h-4 w-4" />
                <span>Filters</span>
              </button>

              <button
                type="button"
                onClick={cycleBackdrop}
                aria-label={`Backdrop: ${BACKDROP_LABELS[activeStyle.bg ?? "blur"]}`}
                className="flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-full bg-black/45 px-3 text-xs font-semibold text-white backdrop-blur-md transition active:scale-95"
              >
                <Layers className="h-4 w-4" />
                <span className="hidden xs:inline">
                  {BACKDROP_LABELS[activeStyle.bg ?? "blur"]}
                </span>
              </button>

              {activeSlide.mediaType === "video" && (
                <button
                  type="button"
                  onClick={() => updateActiveStyle({ muted: !activeStyle.muted })}
                  aria-label={activeStyle.muted ? "Unmute story audio" : "Mute story audio"}
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-95"
                >
                  {activeStyle.muted ? (
                    <VolumeX className="h-5 w-5" />
                  ) : (
                    <Volume2 className="h-5 w-5" />
                  )}
                </button>
              )}
            </div>
          )}
        </header>

        {/* Preview Stage or Empty Picker */}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-2">
          {activeSlide ? (
            <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl">
              {activeSlide.mediaType === "image" ? (
                <img
                  src={activeSlide.url}
                  alt="Story preview"
                  style={filterCss ? { filter: filterCss } : undefined}
                  className="max-h-full w-full rounded-2xl object-contain"
                />
              ) : (
                <video
                  key={activeSlide.id}
                  src={activeSlide.url}
                  autoPlay
                  loop
                  playsInline
                  muted={Boolean(activeStyle.muted)}
                  style={filterCss ? { filter: filterCss } : undefined}
                  className="max-h-full w-full rounded-2xl object-contain"
                />
              )}

              {activeStyle.text?.trim() && !editingText && (
                <button
                  type="button"
                  onClick={() => setEditingText(true)}
                  className={`absolute inset-x-6 z-20 mx-auto max-w-[300px] text-center text-lg leading-snug ${stickerPositionClass(
                    activeStyle.textPos,
                  )} ${stickerClasses(activeStyle)}`}
                >
                  {activeStyle.text.trim()}
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full max-w-[300px] flex-col items-center justify-center gap-3 rounded-3xl border border-dashed border-white/25 bg-white/5 px-6 py-12 text-center transition hover:bg-white/10 active:scale-[0.99]"
            >
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/20 text-primary">
                <ImagePlus className="h-8 w-8" />
              </div>
              <div>
                <p className="text-base font-bold text-white">Add photos or videos</p>
                <p className="mt-1 text-xs text-white/65">
                  Add text, filters, and music-ready clips that disappear in 24h
                </p>
              </div>
              <span className="mt-1 inline-flex min-h-[44px] items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground">
                Select media
              </span>
            </button>
          )}
        </div>

        {/* Inline Filter Strip */}
        {activeSlide && filterTrayOpen && (
          <div className="relative z-30 mx-4 mb-2 flex items-center gap-2 overflow-x-auto rounded-2xl border border-white/15 bg-zinc-900/95 p-2 backdrop-blur-md no-scrollbar">
            {FILTER_OPTIONS.map((opt) => {
              const selected = (activeStyle.filter ?? "none") === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateActiveStyle({ filter: opt.id })}
                  className={`flex min-h-[40px] shrink-0 items-center rounded-xl px-3.5 text-xs font-semibold transition ${
                    selected
                      ? "bg-primary text-primary-foreground"
                      : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Inline Text Sticker Editor */}
        {activeSlide && editingText && (
          <div className="relative z-30 mx-4 mb-2 space-y-2.5 rounded-2xl border border-white/15 bg-zinc-900/95 p-3 shadow-xl backdrop-blur-md">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={activeStyle.text ?? ""}
                onChange={(e) => updateActiveStyle({ text: e.target.value })}
                maxLength={120}
                autoFocus
                placeholder="Type something..."
                aria-label="Story text sticker"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setEditingText(false);
                  }
                }}
                className="min-h-[40px] flex-1 bg-transparent px-2 text-sm text-white placeholder:text-zinc-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setEditingText(false)}
                aria-label="Done editing text"
                className="flex h-10 items-center gap-1 rounded-xl bg-white px-3 text-xs font-semibold text-black"
              >
                <Check className="h-4 w-4" />
                Done
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {TEXT_STYLES.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => updateActiveStyle({ textStyle: st.id })}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                      (activeStyle.textStyle ?? "classic") === st.id
                        ? "bg-white text-black"
                        : "bg-white/10 text-white/80"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                {TEXT_POSITIONS.map((pos) => (
                  <button
                    key={pos.id}
                    type="button"
                    onClick={() => updateActiveStyle({ textPos: pos.id })}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                      (activeStyle.textPos ?? "center") === pos.id
                        ? "bg-white text-black"
                        : "bg-white/10 text-white/80"
                    }`}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {TEXT_COLORS.map((col) => {
                const selected = (activeStyle.textColor ?? "white") === col.id;
                return (
                  <button
                    key={col.id}
                    type="button"
                    aria-label={`Text color ${col.label}`}
                    onClick={() => updateActiveStyle({ textColor: col.id })}
                    className={`h-7 w-7 rounded-full transition ${col.swatch} ${
                      selected ? "ring-2 ring-primary ring-offset-2 ring-offset-zinc-900" : ""
                    }`}
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* Multi-slide strip */}
        {slides.length > 0 && (
          <div className="relative z-20 flex items-center gap-2 overflow-x-auto px-4 pb-2 no-scrollbar">
            {slides.map((slide, idx) => (
              <div key={slide.id} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={`Select slide ${idx + 1}`}
                  className={`h-14 w-11 overflow-hidden rounded-lg border-2 transition ${
                    idx === activeIndex ? "border-primary" : "border-white/20 opacity-70"
                  }`}
                >
                  {slide.mediaType === "image" ? (
                    <img src={slide.url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <video src={slide.url} muted className="h-full w-full object-cover" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => removeSlide(idx)}
                  aria-label={`Remove slide ${idx + 1}`}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-white ring-1 ring-white/25"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Add more slides"
              className="flex h-14 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-white/30 bg-white/5 text-white/80 hover:bg-white/10"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />

        {/* Bottom CTA */}
        <footer
          className="relative z-20 flex items-center gap-3 bg-gradient-to-t from-black via-black/85 to-transparent px-4 pt-3"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
        >
          <button
            type="button"
            onClick={() => void handlePublish()}
            disabled={posting || slides.length === 0}
            className="flex h-12 w-full items-center justify-center gap-2.5 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-lg transition active:scale-[0.98] disabled:opacity-50"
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
            <span>
              {posting
                ? "Posting to story..."
                : slides.length > 1
                  ? `Add ${slides.length} to your story`
                  : "Add to your story"}
            </span>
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
