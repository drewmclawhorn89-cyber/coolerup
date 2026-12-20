import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Clapperboard,
  Edit3,
  Film,
  ImagePlus,
  LayoutTemplate,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSafeOptionalAuth } from "@/hooks/useSafeAuth";
import { planById, useQualityEntitlement, type Plan } from "@/lib/subscriptions";
import { CAMERA_FILTERS } from "@/lib/filters";
import {
  PLAYBACK_SPEEDS,
  buildCssFilterString,
  createDefaultEditOptions,
  type PlaybackSpeed,
  type TextOverlayStyle,
  type TrimProgress,
  type VideoEditOptions,
  type VideoStickerOverlay,
  type VideoTextOverlay,
} from "@/lib/videoEdit";
import {
  CAPTURE_RESOLUTION_OPTIONS,
  clampCaptureResolution,
  readCaptureResolution,
  type CaptureResolutionId,
} from "@/lib/videoQuality";

const PaymentSheet = lazy(() =>
  import("./PaymentSheet").then((m) => ({ default: m.PaymentSheet })),
);
import {
  BUILTIN_VIDEO_TEMPLATES,
  COOLERUP_TEMPLATES_CHANGED_EVENT,
  MAX_TEMPLATE_SLOTS,
  TEMPLATE_CATEGORY_TABS,
  assembleTemplateVideo,
  deleteCustomTemplate,
  extractVideoTemplatesFromLinks,
  loadLocalCustomTemplates,
  mergeCustomTemplateLists,
  saveCustomTemplate,
  totalTemplateDuration,
  type SlotTransition,
  type TemplateCategory,
  type TemplateSlot,
  type VideoTemplate,
} from "@/lib/videoTemplates";

type StudioView = "browse" | "use" | "create";

const TEXT_COLORS = ["#FFFFFF", "#000000", "#FE2C55", "#25F4EE", "#FACC15", "#22C55E", "#A855F7"];
const STICKER_OPTIONS = ["🔥", "❤️", "😂", "✨", "💯", "🎵", "👑", "⚡", "🎉", "🫶"];
const TRANSITION_OPTIONS: { id: SlotTransition; label: string }[] = [
  { id: "cut", label: "Cut" },
  { id: "fade", label: "Fade" },
  { id: "flash", label: "Flash" },
  { id: "zoom", label: "Zoom" },
];
const TEXT_STYLE_OPTIONS: { id: TextOverlayStyle; label: string }[] = [
  { id: "classic", label: "Classic" },
  { id: "box", label: "Highlight" },
  { id: "outline", label: "Outline" },
  { id: "neon", label: "Neon" },
];

function createEmptyCustomTemplate(authorHandle?: string | null): VideoTemplate {
  return {
    id: "",
    name: "",
    description: "",
    category: "custom",
    soundTitle: "Original sound",
    accentGradient: "from-[#fe2c55] via-rose-500 to-[#25f4ee]",
    slots: [
      { id: "slot-1", label: "Opening hook", durationSeconds: 2.0, transition: "cut" },
      { id: "slot-2", label: "Beat drop", durationSeconds: 2.0, transition: "flash" },
      { id: "slot-3", label: "Closing frame", durationSeconds: 2.5, transition: "fade" },
    ],
    filterId: "vivid",
    speed: 1,
    brightness: 0,
    contrast: 1,
    saturation: 1,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [],
    stickerOverlays: [],
    isCustom: true,
    authorHandle: authorHandle ?? undefined,
  };
}

function overlayTextStyle(item: VideoTextOverlay): React.CSSProperties {
  const base: React.CSSProperties = {
    fontSize: `${Math.round(16 * item.fontScale)}px`,
    lineHeight: 1.2,
    fontWeight: 800,
    whiteSpace: "pre-wrap",
    textAlign: "center",
  };
  if (item.style === "box") {
    const isDark = item.color.toLowerCase() === "#000000";
    return {
      ...base,
      backgroundColor: isDark ? "#ffffff" : item.color,
      color:
        isDark || item.color === "#FFFFFF" || item.color === "#FACC15" || item.color === "#25F4EE"
          ? "#000000"
          : "#ffffff",
      padding: "4px 10px",
      borderRadius: "8px",
    };
  }
  if (item.style === "outline") {
    return {
      ...base,
      color: item.color,
      textShadow:
        "-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000",
    };
  }
  if (item.style === "neon") {
    return {
      ...base,
      color: "#ffffff",
      textShadow: `0 0 8px ${item.color}, 0 0 18px ${item.color}`,
    };
  }
  return {
    ...base,
    color: item.color,
    textShadow: "0 2px 6px rgba(0,0,0,0.9)",
  };
}

function makeFreshId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function isImageFile(file: File | null): boolean {
  if (!file) return false;
  return (
    file.type.startsWith("image/") ||
    (!file.type.startsWith("video/") && /\.(png|jpe?g|webp|gif|heic|bmp)$/i.test(file.name))
  );
}

export function TikTokTemplateStudio({
  open,
  onClose,
  onExported,
  userId,
  authorHandle,
  profileLinks,
  initialView = "browse",
  initialFiles,
}: {
  open: boolean;
  onClose: () => void;
  onExported: (file: File, template: VideoTemplate) => void;
  userId?: string | null | undefined;
  authorHandle?: string | null | undefined;
  profileLinks?: unknown;
  initialView?: StudioView | undefined;
  initialFiles?: File[] | undefined;
}) {
  const [view, setView] = useState<StudioView>(initialView);
  const [category, setCategory] = useState<"all" | TemplateCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [customTemplates, setCustomTemplates] = useState<VideoTemplate[]>(() =>
    mergeCustomTemplateLists(
      extractVideoTemplatesFromLinks(profileLinks),
      loadLocalCustomTemplates(userId),
    ),
  );

  // Active template being used ("use" view)
  const [activeTemplate, setActiveTemplate] = useState<VideoTemplate | null>(null);
  const [slotFiles, setSlotFiles] = useState<Array<File | null>>([]);
  const [slotUrls, setSlotUrls] = useState<Array<string | null>>([]);
  const [editOptions, setEditOptions] = useState<VideoEditOptions>(() =>
    createDefaultEditOptions(0),
  );
  const [activeSlotIdx, setActiveSlotIdx] = useState(0);
  const [playingPreview, setPlayingPreview] = useState(true);
  const [useSubTab, setUseSubTab] = useState<"clips" | "style" | "text">("clips");
  const optAuth = useSafeOptionalAuth();
  const effectiveHandle = authorHandle ?? optAuth?.handle ?? null;
  const gateQuality = Boolean(optAuth || authorHandle);
  const qualityEntitlement = useQualityEntitlement(effectiveHandle);
  const [upgradePlan, setUpgradePlan] = useState<Plan | null>(null);
  const [newOverlayText, setNewOverlayText] = useState("");
  const [exportResolution, setExportResolution] = useState<CaptureResolutionId>(() =>
    gateQuality
      ? clampCaptureResolution(readCaptureResolution(), qualityEntitlement.maxQuality)
      : readCaptureResolution(),
  );
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<TrimProgress | null>(null);
  const multiInputRef = useRef<HTMLInputElement | null>(null);

  // Create / edit custom template builder ("create" view)
  const [draftTemplate, setDraftTemplate] = useState<VideoTemplate>(() =>
    createEmptyCustomTemplate(authorHandle),
  );
  const [builderTextDraft, setBuilderTextDraft] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);

  useEffect(() => {
    setCustomTemplates(
      mergeCustomTemplateLists(
        extractVideoTemplatesFromLinks(profileLinks),
        loadLocalCustomTemplates(userId),
      ),
    );
  }, [userId, profileLinks]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ userId?: string | null; items?: VideoTemplate[] }>).detail;
      if (detail?.items && (!detail.userId || detail.userId === userId)) {
        setCustomTemplates(detail.items);
      }
    };
    window.addEventListener(COOLERUP_TEMPLATES_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(COOLERUP_TEMPLATES_CHANGED_EVENT, onChanged);
  }, [userId]);

  useEffect(() => {
    if (!open) return;
    setView(initialView);
    setExporting(false);
    setProgress(null);
  }, [open, initialView]);

  // Clean object URLs whenever `slotFiles` changes or modal unmounts.
  useEffect(() => {
    const urls = slotFiles.map((f) => (f ? URL.createObjectURL(f) : null));
    setSlotUrls(urls);
    return () => {
      for (const u of urls) {
        if (u) URL.revokeObjectURL(u);
      }
    };
  }, [slotFiles]);

  // Auto-advance slot preview timer when playing in "use" mode.
  useEffect(() => {
    if (!open || view !== "use" || !activeTemplate || !playingPreview) return;
    const currentSlot = activeTemplate.slots[activeSlotIdx];
    const durMs = Math.max(600, Math.round((currentSlot?.durationSeconds ?? 2) * 1000));
    const timer = window.setTimeout(() => {
      setActiveSlotIdx((prev) => (prev + 1) % activeTemplate.slots.length);
    }, durMs);
    return () => window.clearTimeout(timer);
  }, [open, view, activeTemplate, activeSlotIdx, playingPreview]);

  const allTemplates = useMemo(
    () => [...customTemplates, ...BUILTIN_VIDEO_TEMPLATES],
    [customTemplates],
  );

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTemplates.filter((tpl) => {
      if (category === "custom" && !tpl.isCustom) return false;
      if (category !== "all" && category !== "custom" && tpl.category !== category) return false;
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.soundTitle.toLowerCase().includes(q)
      );
    });
  }, [allTemplates, category, searchQuery]);

  if (!open) return null;

  function openUseTemplate(tpl: VideoTemplate, prefilled?: File[]) {
    setActiveTemplate(tpl);
    const nextSlots = tpl.slots.map((_, idx) => prefilled?.[idx] ?? null);
    setSlotFiles(nextSlots);
    setEditOptions({
      ...createDefaultEditOptions(totalTemplateDuration(tpl)),
      speed: tpl.speed,
      filterId: tpl.filterId,
      brightness: tpl.brightness,
      contrast: tpl.contrast,
      saturation: tpl.saturation,
      rotation: tpl.rotation,
      flipHorizontal: tpl.flipHorizontal,
      originalVolume: tpl.originalVolume,
      textOverlays: tpl.textOverlays.map((t, idx) => ({ ...t, id: makeFreshId(`use-txt-${idx}`) })),
      stickerOverlays: tpl.stickerOverlays.map((s, idx) => ({
        ...s,
        id: makeFreshId(`use-stk-${idx}`),
      })),
    });
    setActiveSlotIdx(0);
    setPlayingPreview(true);
    setUseSubTab("clips");
    setExportResolution(readCaptureResolution());
    setView("use");
  }

  function openCreateTemplate(existing?: VideoTemplate) {
    if (existing) {
      setDraftTemplate({
        ...existing,
        slots: existing.slots.map((s) => ({ ...s })),
        textOverlays: existing.textOverlays.map((t) => ({ ...t })),
        stickerOverlays: existing.stickerOverlays.map((s) => ({ ...s })),
      });
    } else {
      setDraftTemplate(createEmptyCustomTemplate(authorHandle));
    }
    setBuilderTextDraft("");
    setView("create");
  }

  function handleMultiSlotUpload(fileList: FileList | null) {
    if (!fileList || !activeTemplate) return;
    const valid = Array.from(fileList).filter(
      (f) => f.type.startsWith("video/") || f.type.startsWith("image/"),
    );
    if (valid.length === 0) {
      toast.error("Choose video or photo files");
      return;
    }
    setSlotFiles((prev) => {
      const next = [...prev];
      let cursor = 0;
      for (let i = 0; i < activeTemplate.slots.length && cursor < valid.length; i++) {
        const picked = valid[cursor];
        if (!next[i] && picked) {
          next[i] = picked;
          cursor += 1;
        }
      }
      // If every slot was already filled, replace from slot 0.
      if (cursor === 0) {
        for (let i = 0; i < activeTemplate.slots.length && i < valid.length; i++) {
          next[i] = valid[i] ?? null;
        }
      }
      return next;
    });
    setActiveSlotIdx(0);
  }

  function setSingleSlotFile(index: number, file: File | null) {
    if (!file) return;
    if (!file.type.startsWith("video/") && !file.type.startsWith("image/")) {
      toast.error("Pick a video or photo");
      return;
    }
    setSlotFiles((prev) => prev.map((f, idx) => (idx === index ? file : f)));
    setActiveSlotIdx(index);
  }

  function swapSlotFiles(fromIdx: number, toIdx: number) {
    if (!activeTemplate) return;
    if (toIdx < 0 || toIdx >= activeTemplate.slots.length) return;
    setSlotFiles((prev) => {
      const next = [...prev];
      const temp = next[fromIdx] ?? null;
      next[fromIdx] = next[toIdx] ?? null;
      next[toIdx] = temp;
      return next;
    });
    setActiveSlotIdx(toIdx);
  }

  async function handleExportTemplate() {
    if (!activeTemplate || exporting) return;
    const filledCount = slotFiles.filter(Boolean).length;
    if (filledCount === 0) {
      toast.error("Add at least 1 video or photo clip first");
      return;
    }
    setExporting(true);
    setProgress({ percent: 0, stage: "Starting template export" });
    try {
      const resolvedResolution = gateQuality
        ? clampCaptureResolution(exportResolution, qualityEntitlement.maxQuality)
        : exportResolution;
      const file = await assembleTemplateVideo({
        template: activeTemplate,
        slotFiles,
        optionsOverride: editOptions,
        exportResolution: resolvedResolution,
        onProgress: setProgress,
      });
      toast.success(`"${activeTemplate.name}" rendered! Ready to post.`);
      onExported(file, activeTemplate);
      onClose();
    } catch (err) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : "Couldn't render template");
    } finally {
      setExporting(false);
      setProgress(null);
    }
  }

  async function handleDeleteTemplate(id: string) {
    const res = await deleteCustomTemplate(userId, id, profileLinks);
    if (!res.ok) {
      toast.error(res.error ?? "Couldn't delete template");
      return;
    }
    setCustomTemplates(res.items);
    toast.success("Template deleted");
  }

  async function handleSaveBuilderTemplate() {
    if (savingTemplate) return;
    if (!draftTemplate.name.trim()) {
      toast.error("Give your template a name");
      return;
    }
    setSavingTemplate(true);
    try {
      const res = await saveCustomTemplate(
        userId,
        {
          ...draftTemplate,
          name: draftTemplate.name.trim(),
          description:
            draftTemplate.description.trim() ||
            `${draftTemplate.slots.length}-clip custom TikTok template`,
          authorHandle: authorHandle ?? undefined,
        },
        profileLinks,
      );
      if (!res.ok || !res.data) {
        toast.error(res.error ?? "Couldn't save template");
        return;
      }
      if (res.items) setCustomTemplates(res.items);
      toast.success(`Template "${res.data.name}" saved`);
      setView("browse");
      setCategory("custom");
    } finally {
      setSavingTemplate(false);
    }
  }

  function updateDraftSlot(idx: number, patch: Partial<TemplateSlot>) {
    setDraftTemplate((prev) => ({
      ...prev,
      slots: prev.slots.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  }

  function addDraftSlot() {
    if (draftTemplate.slots.length >= MAX_TEMPLATE_SLOTS) {
      toast.error(`Up to ${MAX_TEMPLATE_SLOTS} clips per template`);
      return;
    }
    const num = draftTemplate.slots.length + 1;
    setDraftTemplate((prev) => ({
      ...prev,
      slots: [
        ...prev.slots,
        { id: makeFreshId("slot"), label: `Clip ${num}`, durationSeconds: 2.0, transition: "cut" },
      ],
    }));
  }

  function removeDraftSlot(idx: number) {
    if (draftTemplate.slots.length <= 1) {
      toast.error("Keep at least 1 clip slot");
      return;
    }
    setDraftTemplate((prev) => ({
      ...prev,
      slots: prev.slots.filter((_, i) => i !== idx),
    }));
  }

  const activeFilterCss = buildCssFilterString(editOptions);
  const currentPreviewFile = slotFiles[activeSlotIdx] ?? null;
  const currentPreviewUrl = slotUrls[activeSlotIdx] ?? null;
  const filledCount = slotFiles.filter(Boolean).length;

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center overscroll-none sm:items-center">
      <button
        type="button"
        aria-label="Close templates studio"
        onClick={() => !exporting && !savingTemplate && onClose()}
        className="absolute inset-0 bg-black/80"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="TikTok Templates & Edits Studio"
        className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden overscroll-none rounded-t-2xl border border-white/15 bg-zinc-950 text-white shadow-2xl sm:rounded-2xl"
      >
        <header className="flex shrink-0 touch-none items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {view !== "browse" && (
              <button
                type="button"
                aria-label="Back to templates"
                disabled={exporting || savingTemplate}
                onClick={() => setView("browse")}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full hover:bg-white/10"
              >
                <ArrowLeft className="size-5" />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold">
                {view === "browse"
                  ? "Templates"
                  : view === "use"
                    ? activeTemplate?.name || "Use template"
                    : draftTemplate.id
                      ? "Edit template"
                      : "Create template"}
              </h2>
              <p className="truncate text-xs text-zinc-400">
                {view === "browse"
                  ? "Use curated TikTok templates or build your own."
                  : view === "use" && activeTemplate
                    ? `${activeTemplate.slots.length} clips · ${totalTemplateDuration(activeTemplate)}s · ${activeTemplate.soundTitle}`
                    : "Choose clip count, beat timing, transitions, filter & overlays."}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {view === "browse" && (
              <Button
                type="button"
                size="sm"
                onClick={() => openCreateTemplate()}
                className="min-h-[40px] whitespace-nowrap bg-[#fe2c55] px-3 text-xs font-bold text-white hover:bg-[#fe2c55]/90"
              >
                <Plus className="mr-1.5 size-4" />
                Create template
              </Button>
            )}
            <button
              type="button"
              aria-label="Close"
              onClick={() => !exporting && !savingTemplate && onClose()}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full hover:bg-white/10"
            >
              <X className="size-5" />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4">
          {view === "browse" && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-zinc-900 px-3">
                <Search className="size-4 shrink-0 text-zinc-400" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search templates by vibe, beat, or sound…"
                  className="h-11 w-full bg-transparent text-sm text-white outline-none placeholder:text-zinc-500"
                />
              </div>

              <div
                role="tablist"
                aria-label="Template categories"
                className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1"
              >
                {TEMPLATE_CATEGORY_TABS.map((tab) => {
                  const active = category === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setCategory(tab.id)}
                      className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition ${
                        active
                          ? "bg-white text-black"
                          : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {filteredTemplates.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-zinc-900/60 px-5 py-8 text-center">
                  <LayoutTemplate className="mx-auto mb-2 size-8 text-zinc-500" />
                  <p className="text-sm font-semibold text-white">No templates match yet</p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Create your own template to reuse your favorite cuts, filter, speed, and text.
                  </p>
                  <Button
                    type="button"
                    onClick={() => openCreateTemplate()}
                    className="mt-4 min-h-[44px] bg-[#2563EB] text-white hover:bg-[#2563EB]/90"
                  >
                    <Plus className="mr-1.5 size-4" />
                    Make a template
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {filteredTemplates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="flex flex-col justify-between gap-3 rounded-2xl border border-white/10 bg-zinc-900/80 p-3"
                    >
                      <div className="flex gap-3">
                        <div
                          className={`relative flex h-28 w-20 shrink-0 flex-col items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br ${tpl.accentGradient} p-2 text-center shadow-inner`}
                        >
                          <span className="line-clamp-2 text-[10px] font-extrabold leading-tight text-white drop-shadow">
                            {tpl.textOverlays[0]?.text || tpl.name}
                          </span>
                          {tpl.stickerOverlays[0] && (
                            <span className="mt-1 text-base leading-none">
                              {tpl.stickerOverlays[0].emoji}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-sm font-bold text-white">{tpl.name}</h3>
                          <p className="mt-0.5 truncate text-xs text-zinc-400">
                            {tpl.slots.length} clip{tpl.slots.length === 1 ? "" : "s"} ·{" "}
                            {totalTemplateDuration(tpl)}s · {tpl.speed}x
                          </p>
                          <p className="mt-0.5 truncate text-[11px] text-zinc-400">
                            {tpl.soundTitle}
                          </p>
                          <p className="mt-1.5 line-clamp-2 text-xs text-zinc-300">
                            {tpl.description}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        {tpl.isCustom ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Edit template ${tpl.name}`}
                              onClick={() => openCreateTemplate(tpl)}
                              className="flex min-h-[40px] items-center gap-1 rounded-lg bg-zinc-800 px-2.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-700"
                            >
                              <Edit3 className="size-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete template ${tpl.name}`}
                              onClick={() => void handleDeleteTemplate(tpl.id)}
                              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg bg-zinc-800 text-zinc-400 hover:bg-red-500/20 hover:text-red-400"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-zinc-400">
                            Filter: {tpl.filterId === "none" ? "Natural" : tpl.filterId}
                          </span>
                        )}

                        <Button
                          type="button"
                          onClick={() => openUseTemplate(tpl, initialFiles)}
                          className="ml-auto min-h-[40px] whitespace-nowrap bg-white px-3.5 text-xs font-bold text-black hover:bg-zinc-200"
                        >
                          Use template
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {view === "use" && activeTemplate && (
            <div className="space-y-4">
              {/* Multi-slot 9:16 Live Preview */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[200px_1fr]">
                <div className="relative mx-auto w-full max-w-[210px] overflow-hidden rounded-2xl border border-white/15 bg-black">
                  <div className="relative aspect-[9/16] w-full overflow-hidden bg-black">
                    {currentPreviewUrl ? (
                      isImageFile(currentPreviewFile) ? (
                        <img
                          src={currentPreviewUrl}
                          alt={`Slot ${activeSlotIdx + 1}`}
                          style={{
                            filter: activeFilterCss === "none" ? undefined : activeFilterCss,
                          }}
                          className="h-full w-full object-cover transition-[filter] duration-150"
                        />
                      ) : (
                        <video
                          key={currentPreviewUrl}
                          src={currentPreviewUrl}
                          autoPlay
                          loop
                          muted
                          playsInline
                          style={{
                            filter: activeFilterCss === "none" ? undefined : activeFilterCss,
                          }}
                          className="h-full w-full object-cover transition-[filter] duration-150"
                        />
                      )
                    ) : (
                      <div
                        className={`flex h-full w-full flex-col items-center justify-center bg-gradient-to-br ${activeTemplate.accentGradient} p-4 text-center opacity-85`}
                      >
                        <Film className="mb-2 size-8 text-white/90" />
                        <p className="text-xs font-bold text-white">
                          Slot {activeSlotIdx + 1}:{" "}
                          {activeTemplate.slots[activeSlotIdx]?.label ?? "Clip"}
                        </p>
                        <p className="mt-1 text-[11px] text-white/80">
                          {activeTemplate.slots[activeSlotIdx]?.durationSeconds ?? 2}s ·{" "}
                          {activeTemplate.slots[activeSlotIdx]?.transition ?? "cut"}
                        </p>
                      </div>
                    )}

                    {/* Top segmented slot timeline bars */}
                    <div className="absolute inset-x-2 top-2 flex gap-1">
                      {activeTemplate.slots.map((s, idx) => (
                        <button
                          key={s.id}
                          type="button"
                          aria-label={`Preview slot ${idx + 1}`}
                          onClick={() => setActiveSlotIdx(idx)}
                          className={`h-1 flex-1 rounded-full transition ${
                            idx === activeSlotIdx
                              ? "bg-white"
                              : slotFiles[idx]
                                ? "bg-white/55"
                                : "bg-white/20"
                          }`}
                        />
                      ))}
                    </div>

                    {editOptions.stickerOverlays.map((stk) => (
                      <span
                        key={stk.id}
                        style={{
                          left: `${stk.xPercent}%`,
                          top: `${stk.yPercent}%`,
                          transform: `translate(-50%, -50%) scale(${stk.scale})`,
                        }}
                        className="pointer-events-none absolute text-2xl leading-none"
                      >
                        {stk.emoji}
                      </span>
                    ))}

                    {editOptions.textOverlays.map((item) => (
                      <span
                        key={item.id}
                        style={{
                          left: `${item.xPercent}%`,
                          top: `${item.yPercent}%`,
                          transform: "translate(-50%, -50%)",
                          maxWidth: "86%",
                          ...overlayTextStyle(item),
                        }}
                        className="pointer-events-none absolute break-words"
                      >
                        {item.text}
                      </span>
                    ))}

                    <div className="absolute bottom-2 inset-x-2 flex items-center justify-between">
                      <span className="rounded-md bg-black/70 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
                        Clip {activeSlotIdx + 1} / {activeTemplate.slots.length}
                      </span>
                      <button
                        type="button"
                        aria-label={playingPreview ? "Pause slot preview" : "Play slot preview"}
                        onClick={() => setPlayingPreview((v) => !v)}
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white"
                      >
                        {playingPreview ? (
                          <Pause className="size-4" />
                        ) : (
                          <Play className="size-4 fill-white" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right panel: Slots + Style/Text customization */}
                <div className="flex min-w-0 flex-col gap-3">
                  <div className="flex gap-1 rounded-xl bg-zinc-900 p-1">
                    {(
                      [
                        {
                          id: "clips",
                          label: `Clips (${filledCount}/${activeTemplate.slots.length})`,
                        },
                        { id: "style", label: "Filter & Speed" },
                        { id: "text", label: "Text & Stickers" },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setUseSubTab(t.id)}
                        className={`min-h-[40px] flex-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold transition ${
                          useSubTab === t.id
                            ? "bg-white text-black"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {useSubTab === "clips" && (
                    <div className="space-y-2.5">
                      <input
                        ref={multiInputRef}
                        type="file"
                        multiple
                        accept="video/*,image/*"
                        className="hidden"
                        onChange={(e) => {
                          handleMultiSlotUpload(e.target.files);
                          e.target.value = "";
                        }}
                      />
                      <Button
                        type="button"
                        disabled={exporting}
                        onClick={() => multiInputRef.current?.click()}
                        className="min-h-[44px] w-full bg-[#2563EB] text-xs font-bold text-white hover:bg-[#2563EB]/90"
                      >
                        <Upload className="mr-2 size-4" />
                        Auto-fill slots from videos or photos
                      </Button>

                      <div className="max-h-60 space-y-2 overflow-y-auto overscroll-contain pr-1">
                        {activeTemplate.slots.map((slot, idx) => {
                          const f = slotFiles[idx] ?? null;
                          const isCurrent = idx === activeSlotIdx;
                          return (
                            <div
                              key={slot.id}
                              onClick={() => setActiveSlotIdx(idx)}
                              className={`flex items-center gap-2 rounded-xl border p-2 transition ${
                                isCurrent
                                  ? "border-[#fe2c55] bg-[#fe2c55]/10"
                                  : "border-white/10 bg-zinc-900"
                              }`}
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-xs font-bold tabular-nums text-white">
                                {idx + 1}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-semibold text-white">
                                  {f ? f.name : slot.label}
                                </p>
                                <p className="truncate text-[11px] text-zinc-400">
                                  {slot.durationSeconds}s · {slot.transition}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {idx > 0 && (
                                  <button
                                    type="button"
                                    aria-label={`Move clip ${idx + 1} up`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      swapSlotFiles(idx, idx - 1);
                                    }}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                                  >
                                    <ArrowUp className="size-3.5" />
                                  </button>
                                )}
                                {idx < activeTemplate.slots.length - 1 && (
                                  <button
                                    type="button"
                                    aria-label={`Move clip ${idx + 1} down`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      swapSlotFiles(idx, idx + 1);
                                    }}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                                  >
                                    <ArrowDown className="size-3.5" />
                                  </button>
                                )}
                                <label
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg bg-white/10 px-2.5 text-[11px] font-semibold text-white hover:bg-white/20"
                                >
                                  <ImagePlus className="size-3.5" />
                                  {f ? "Swap" : "Add"}
                                  <input
                                    type="file"
                                    accept="video/*,image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                      setSingleSlotFile(idx, e.target.files?.[0] ?? null);
                                      e.target.value = "";
                                    }}
                                  />
                                </label>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {useSubTab === "style" && (
                    <div className="space-y-3 rounded-xl border border-white/10 bg-zinc-900/70 p-3">
                      <div>
                        <p className="mb-1.5 text-xs font-semibold text-white">Filter preset</p>
                        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                          {CAMERA_FILTERS.map((f) => {
                            const active = editOptions.filterId === f.id;
                            return (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setEditOptions({ ...editOptions, filterId: f.id })}
                                className={`flex shrink-0 flex-col items-center gap-1 rounded-lg p-1.5 text-[11px] font-semibold ${
                                  active ? "bg-white text-black" : "bg-zinc-800 text-zinc-200"
                                }`}
                              >
                                <span
                                  style={{ filter: f.css === "none" ? undefined : f.css }}
                                  className="h-8 w-8 rounded-md bg-gradient-to-tr from-[#fe2c55] via-amber-400 to-[#25f4ee]"
                                />
                                {f.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <p className="mb-1.5 text-xs font-semibold text-white">Speed</p>
                        <div className="grid grid-cols-5 gap-1.5">
                          {PLAYBACK_SPEEDS.map((spd: PlaybackSpeed) => (
                            <button
                              key={spd}
                              type="button"
                              onClick={() => setEditOptions({ ...editOptions, speed: spd })}
                              className={`min-h-[38px] rounded-lg text-xs font-bold ${
                                editOptions.speed === spd
                                  ? "bg-white text-black"
                                  : "bg-zinc-800 text-zinc-200"
                              }`}
                            >
                              {spd}x
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {useSubTab === "text" && (
                    <div className="space-y-3 rounded-xl border border-white/10 bg-zinc-900/70 p-3">
                      <div className="flex gap-2">
                        <input
                          value={newOverlayText}
                          onChange={(e) => setNewOverlayText(e.target.value)}
                          maxLength={80}
                          placeholder="Add or replace caption text…"
                          className="min-w-0 flex-1 rounded-lg bg-zinc-800 px-3 py-2 text-xs text-white outline-none"
                        />
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            const txt = newOverlayText.trim();
                            if (!txt) return;
                            setEditOptions((prev) => ({
                              ...prev,
                              textOverlays: [
                                ...prev.textOverlays,
                                {
                                  id: makeFreshId("txt"),
                                  text: txt,
                                  xPercent: 50,
                                  yPercent: Math.min(80, 26 + prev.textOverlays.length * 14),
                                  color: "#FFFFFF",
                                  style: "box",
                                  fontScale: 1,
                                },
                              ],
                            }));
                            setNewOverlayText("");
                          }}
                          className="shrink-0 bg-[#fe2c55] text-white"
                        >
                          Add
                        </Button>
                      </div>

                      {editOptions.textOverlays.length > 0 && (
                        <div className="space-y-2">
                          {editOptions.textOverlays.map((txt, idx) => (
                            <div key={txt.id} className="flex items-center gap-2">
                              <input
                                aria-label={`Template text ${idx + 1}`}
                                value={txt.text}
                                onChange={(e) =>
                                  setEditOptions((prev) => ({
                                    ...prev,
                                    textOverlays: prev.textOverlays.map((item) =>
                                      item.id === txt.id ? { ...item, text: e.target.value } : item,
                                    ),
                                  }))
                                }
                                maxLength={80}
                                className="min-w-0 flex-1 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs text-white outline-none"
                              />
                              <button
                                type="button"
                                aria-label="Remove text"
                                onClick={() =>
                                  setEditOptions((prev) => ({
                                    ...prev,
                                    textOverlays: prev.textOverlays.filter((t) => t.id !== txt.id),
                                  }))
                                }
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-red-500/20 hover:text-red-400"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div>
                        <p className="mb-1.5 text-xs font-semibold text-white">Stickers</p>
                        <div className="flex flex-wrap gap-1.5">
                          {STICKER_OPTIONS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() =>
                                setEditOptions((prev) => ({
                                  ...prev,
                                  stickerOverlays: [
                                    ...prev.stickerOverlays,
                                    {
                                      id: makeFreshId("stk"),
                                      emoji,
                                      xPercent: 25 + ((prev.stickerOverlays.length * 18) % 55),
                                      yPercent: 25 + ((prev.stickerOverlays.length * 12) % 50),
                                      scale: 1,
                                    },
                                  ],
                                }))
                              }
                              className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-800 text-lg hover:bg-zinc-700"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-zinc-900/70 px-3 py-2">
                <div>
                  <span className="text-xs font-semibold text-zinc-200">Export resolution</span>
                  {gateQuality && (!qualityEntitlement.has4k || !qualityEntitlement.has8k) && (
                    <p className="text-[10px] text-zinc-400">4K requires Pro · 8K requires VIP</p>
                  )}
                </div>
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label="Template export resolution"
                >
                  {CAPTURE_RESOLUTION_OPTIONS.map((opt) => {
                    const locked =
                      gateQuality &&
                      ((opt.id === "8k" && !qualityEntitlement.has8k) ||
                        (opt.id === "4k" && !qualityEntitlement.has4k));
                    const active = !locked && exportResolution === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={exporting}
                        aria-pressed={active}
                        onClick={() => {
                          if (locked) {
                            const target = planById(opt.id === "8k" ? "vip" : "pro");
                            if (target) setUpgradePlan(target);
                            else
                              toast.info(
                                opt.id === "8k"
                                  ? "8K Ultra HD is included with VIP."
                                  : "4K Ultra HD is included with Pro.",
                              );
                            return;
                          }
                          setExportResolution(opt.id);
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                          active
                            ? opt.id === "8k" || opt.id === "4k"
                              ? "bg-[#2563EB] text-white"
                              : "bg-white text-black"
                            : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white"
                        }`}
                      >
                        {opt.shortLabel}
                        {locked && <Lock className="size-2.5 text-amber-300" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {progress && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-300">
                    <span>{progress.stage}…</span>
                    <span className="tabular-nums">{progress.percent}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full bg-[#fe2c55] transition-all"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {view === "create" && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold text-zinc-300">
                  Template name
                  <input
                    value={draftTemplate.name}
                    onChange={(e) => setDraftTemplate({ ...draftTemplate, name: e.target.value })}
                    maxLength={60}
                    placeholder="e.g. Weekend Beat Cut"
                    className="mt-1 h-11 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 text-sm font-normal text-white outline-none focus:border-white/30"
                  />
                </label>

                <label className="text-xs font-semibold text-zinc-300">
                  Category
                  <select
                    value={draftTemplate.category}
                    onChange={(e) =>
                      setDraftTemplate({
                        ...draftTemplate,
                        category: e.target.value as TemplateCategory,
                      })
                    }
                    className="mt-1 h-11 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 text-sm font-normal text-white outline-none"
                  >
                    <option value="custom">My Templates</option>
                    <option value="trending">Trending</option>
                    <option value="beat_sync">Beat Sync</option>
                    <option value="photo_dump">Photo Dump</option>
                    <option value="aesthetic">Aesthetic</option>
                    <option value="story">Story</option>
                  </select>
                </label>

                <label className="text-xs font-semibold text-zinc-300 sm:col-span-2">
                  Description
                  <input
                    value={draftTemplate.description}
                    onChange={(e) =>
                      setDraftTemplate({ ...draftTemplate, description: e.target.value })
                    }
                    maxLength={140}
                    placeholder="What kind of videos or photos work best with this template?"
                    className="mt-1 h-11 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 text-sm font-normal text-white outline-none focus:border-white/30"
                  />
                </label>

                <label className="text-xs font-semibold text-zinc-300">
                  Suggested sound
                  <input
                    value={draftTemplate.soundTitle}
                    onChange={(e) =>
                      setDraftTemplate({ ...draftTemplate, soundTitle: e.target.value })
                    }
                    maxLength={60}
                    placeholder="Original sound or track vibe"
                    className="mt-1 h-11 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 text-sm font-normal text-white outline-none focus:border-white/30"
                  />
                </label>

                <label className="text-xs font-semibold text-zinc-300">
                  Default speed
                  <select
                    value={draftTemplate.speed}
                    onChange={(e) =>
                      setDraftTemplate({
                        ...draftTemplate,
                        speed: Number(e.target.value) as PlaybackSpeed,
                      })
                    }
                    className="mt-1 h-11 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 text-sm font-normal text-white outline-none"
                  >
                    {PLAYBACK_SPEEDS.map((spd) => (
                      <option key={spd} value={spd}>
                        {spd}x
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Clip Slots Timeline Builder */}
              <div className="space-y-2.5 rounded-2xl border border-white/10 bg-zinc-900/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-white">
                      Clip slots ({draftTemplate.slots.length} ·{" "}
                      {totalTemplateDuration(draftTemplate)}
                      s)
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      Set duration &amp; transition for every clip or photo slot.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    onClick={addDraftSlot}
                    className="min-h-[38px] bg-white text-xs font-bold text-black hover:bg-zinc-200"
                  >
                    <Plus className="mr-1 size-3.5" />
                    Add clip
                  </Button>
                </div>

                <div className="space-y-2">
                  {draftTemplate.slots.map((slot, idx) => (
                    <div
                      key={slot.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-zinc-950 p-2"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-zinc-800 text-xs font-bold tabular-nums">
                        {idx + 1}
                      </span>
                      <input
                        aria-label={`Slot ${idx + 1} label`}
                        value={slot.label}
                        onChange={(e) => updateDraftSlot(idx, { label: e.target.value })}
                        maxLength={36}
                        className="min-w-[110px] flex-1 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                      <label className="flex items-center gap-1 text-[11px] text-zinc-400">
                        Sec
                        <input
                          aria-label={`Slot ${idx + 1} duration`}
                          type="number"
                          min={0.6}
                          max={15}
                          step={0.2}
                          value={slot.durationSeconds}
                          onChange={(e) =>
                            updateDraftSlot(idx, {
                              durationSeconds: Math.min(
                                15,
                                Math.max(0.6, Number(e.target.value) || 1),
                              ),
                            })
                          }
                          className="w-16 rounded-lg bg-zinc-900 px-2 py-1.5 text-xs tabular-nums text-white outline-none"
                        />
                      </label>
                      <select
                        aria-label={`Slot ${idx + 1} transition`}
                        value={slot.transition}
                        onChange={(e) =>
                          updateDraftSlot(idx, { transition: e.target.value as SlotTransition })
                        }
                        className="rounded-lg bg-zinc-900 px-2 py-1.5 text-xs text-white outline-none"
                      >
                        {TRANSITION_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        aria-label={`Remove slot ${idx + 1}`}
                        onClick={() => removeDraftSlot(idx)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-red-500/20 hover:text-red-400"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Look & Overlay Prompts */}
              <div className="space-y-3 rounded-2xl border border-white/10 bg-zinc-900/70 p-3">
                <p className="text-xs font-bold text-white">Filter &amp; Text Overlays</p>
                <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                  {CAMERA_FILTERS.map((f) => {
                    const active = draftTemplate.filterId === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setDraftTemplate({ ...draftTemplate, filterId: f.id })}
                        className={`flex shrink-0 flex-col items-center gap-1 rounded-lg p-1.5 text-[11px] font-semibold ${
                          active ? "bg-white text-black" : "bg-zinc-800 text-zinc-200"
                        }`}
                      >
                        <span
                          style={{ filter: f.css === "none" ? undefined : f.css }}
                          className="h-8 w-8 rounded-md bg-gradient-to-tr from-[#fe2c55] via-amber-400 to-[#25f4ee]"
                        />
                        {f.name}
                      </button>
                    );
                  })}
                </div>

                <div className="flex gap-2">
                  <input
                    value={builderTextDraft}
                    onChange={(e) => setBuilderTextDraft(e.target.value)}
                    maxLength={80}
                    placeholder="Add template text overlay (e.g. POV: Day 1)…"
                    className="min-w-0 flex-1 rounded-lg bg-zinc-950 px-3 py-2 text-xs text-white outline-none"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const val = builderTextDraft.trim();
                      if (!val) return;
                      const nextText: VideoTextOverlay = {
                        id: makeFreshId("txt"),
                        text: val,
                        xPercent: 50,
                        yPercent: Math.min(78, 24 + draftTemplate.textOverlays.length * 16),
                        color: "#FFFFFF",
                        style: "box",
                        fontScale: 1,
                      };
                      setDraftTemplate((prev) => ({
                        ...prev,
                        textOverlays: [...prev.textOverlays, nextText],
                      }));
                      setBuilderTextDraft("");
                    }}
                    className="shrink-0 bg-[#fe2c55] text-white"
                  >
                    Add text
                  </Button>
                </div>

                {draftTemplate.textOverlays.map((txt, idx) => (
                  <div
                    key={txt.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-zinc-950 p-2"
                  >
                    <input
                      aria-label={`Builder overlay ${idx + 1}`}
                      value={txt.text}
                      onChange={(e) =>
                        setDraftTemplate((prev) => ({
                          ...prev,
                          textOverlays: prev.textOverlays.map((t) =>
                            t.id === txt.id ? { ...t, text: e.target.value } : t,
                          ),
                        }))
                      }
                      className="min-w-[140px] flex-1 rounded bg-zinc-900 px-2 py-1 text-xs text-white outline-none"
                    />
                    <select
                      aria-label="Text style"
                      value={txt.style}
                      onChange={(e) =>
                        setDraftTemplate((prev) => ({
                          ...prev,
                          textOverlays: prev.textOverlays.map((t) =>
                            t.id === txt.id
                              ? { ...t, style: e.target.value as TextOverlayStyle }
                              : t,
                          ),
                        }))
                      }
                      className="rounded bg-zinc-900 px-2 py-1 text-xs text-white outline-none"
                    >
                      {TEXT_STYLE_OPTIONS.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1">
                      {TEXT_COLORS.slice(0, 5).map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Color ${hex}`}
                          onClick={() =>
                            setDraftTemplate((prev) => ({
                              ...prev,
                              textOverlays: prev.textOverlays.map((t) =>
                                t.id === txt.id ? { ...t, color: hex } : t,
                              ),
                            }))
                          }
                          style={{ backgroundColor: hex }}
                          className={`h-5 w-5 rounded-full border ${
                            txt.color === hex ? "ring-2 ring-[#fe2c55]" : "border-white/30"
                          }`}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      aria-label="Delete overlay text"
                      onClick={() =>
                        setDraftTemplate((prev) => ({
                          ...prev,
                          textOverlays: prev.textOverlays.filter((t) => t.id !== txt.id),
                        }))
                      }
                      className="flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:text-red-400"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] text-zinc-400">Stickers:</span>
                  {STICKER_OPTIONS.map((emoji) => {
                    const has = draftTemplate.stickerOverlays.some((s) => s.emoji === emoji);
                    return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() =>
                          setDraftTemplate((prev) => {
                            if (has) {
                              return {
                                ...prev,
                                stickerOverlays: prev.stickerOverlays.filter(
                                  (s) => s.emoji !== emoji,
                                ),
                              };
                            }
                            const nextStk: VideoStickerOverlay = {
                              id: makeFreshId("stk"),
                              emoji,
                              xPercent: 80,
                              yPercent: Math.min(82, 22 + prev.stickerOverlays.length * 16),
                              scale: 1,
                            };
                            return {
                              ...prev,
                              stickerOverlays: [...prev.stickerOverlays, nextStk],
                            };
                          })
                        }
                        className={`flex h-9 w-9 items-center justify-center rounded-lg text-lg ${
                          has ? "bg-[#fe2c55]/25 ring-1 ring-[#fe2c55]" : "bg-zinc-800"
                        }`}
                      >
                        {emoji}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <footer className="flex shrink-0 touch-none items-center justify-end gap-2 border-t border-white/10 bg-zinc-950 px-4 py-3">
          {view === "browse" && (
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          )}

          {view === "use" && (
            <>
              <Button variant="ghost" onClick={() => setView("browse")} disabled={exporting}>
                Back
              </Button>
              <Button
                onClick={() => void handleExportTemplate()}
                disabled={exporting || filledCount === 0}
                className="min-h-[44px] bg-[#fe2c55] px-5 font-bold text-white hover:bg-[#fe2c55]/90"
              >
                {exporting ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Exporting…
                  </>
                ) : (
                  <>
                    <Clapperboard className="mr-2 size-4" />
                    Export &amp; post
                  </>
                )}
              </Button>
            </>
          )}

          {view === "create" && (
            <>
              <Button variant="ghost" onClick={() => setView("browse")} disabled={savingTemplate}>
                Cancel
              </Button>
              <Button
                onClick={() => void handleSaveBuilderTemplate()}
                disabled={savingTemplate}
                className="min-h-[44px] bg-[#2563EB] px-5 font-bold text-white hover:bg-[#2563EB]/90"
              >
                {savingTemplate ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-2 size-4" />
                    Save template
                  </>
                )}
              </Button>
            </>
          )}
        </footer>
      </div>
      {upgradePlan && (
        <Suspense fallback={null}>
          <PaymentSheet
            plan={upgradePlan}
            billing="monthly"
            handle={effectiveHandle}
            userId={userId ?? optAuth?.user?.id}
            sub={qualityEntitlement.sub}
            onClose={() => setUpgradePlan(null)}
            onSignIn={optAuth?.signIn}
          />
        </Suspense>
      )}
    </div>
  );
}
