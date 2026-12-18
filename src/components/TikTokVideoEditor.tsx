import { useEffect, useRef, useState } from "react";
import {
  FlipHorizontal2,
  Gauge,
  Loader2,
  Music,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CAMERA_FILTERS } from "@/lib/filters";
import {
  MIN_TRIM_SECONDS,
  PLAYBACK_SPEEDS,
  buildCssFilterString,
  createDefaultEditOptions,
  editVideoFile,
  hasPixelOrTimingEdits,
  isTrimmed,
  type PlaybackSpeed,
  type TextOverlayStyle,
  type TrimProgress,
  type VideoEditOptions,
  type VideoStickerOverlay,
  type VideoTextOverlay,
} from "@/lib/videoEdit";

export type EditorToolTab = "trim" | "speed" | "filters" | "text" | "stickers" | "audio";

const TEXT_COLORS = ["#FFFFFF", "#000000", "#FE2C55", "#25F4EE", "#FACC15", "#22C55E", "#A855F7"];

const TEXT_STYLES: { id: TextOverlayStyle; label: string }[] = [
  { id: "classic", label: "Classic" },
  { id: "box", label: "Highlight" },
  { id: "outline", label: "Outline" },
  { id: "neon", label: "Neon" },
];

const STICKER_PALETTE = ["🔥", "❤️", "😂", "✨", "💯", "🎵", "👑", "⚡", "🎉", "🫶", "😎", "🎄"];

function formatEditTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function overlayTextClasses(item: VideoTextOverlay): React.CSSProperties {
  const base: React.CSSProperties = {
    fontSize: `${Math.round(18 * item.fontScale)}px`,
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

export function TikTokVideoEditor({
  previewSrc,
  options,
  onChange,
  disabled = false,
  onOpenSoundPicker,
  soundLabel,
}: {
  previewSrc: string;
  options: VideoEditOptions;
  onChange: (next: VideoEditOptions) => void;
  disabled?: boolean | undefined;
  onOpenSoundPicker?: (() => void) | undefined;
  soundLabel?: string | undefined;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [activeTool, setActiveTool] = useState<EditorToolTab>("trim");
  const [playing, setPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  const dragRef = useRef<{ kind: "text" | "sticker"; id: string } | null>(null);

  const selectedText = options.textOverlays.find((t) => t.id === selectedTextId) ?? null;
  const selectedSticker = options.stickerOverlays.find((s) => s.id === selectedStickerId) ?? null;

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = options.speed;
  }, [options.speed, previewSrc]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.volume = Math.min(1, Math.max(0, options.originalVolume));
    vid.muted = options.originalVolume <= 0.01;
  }, [options.originalVolume, previewSrc]);

  const duration = options.durationSeconds;
  const trimStart = options.startSeconds;
  const trimEnd = options.endSeconds > 0 ? options.endSeconds : duration;
  const trimmed = isTrimmed(options);
  const trimmedLength = Math.max(0, trimEnd - trimStart);

  function seekTo(seconds: number) {
    const el = videoRef.current;
    if (!el) return;
    try {
      el.currentTime = seconds;
      setCurrentTime(seconds);
    } catch {
      /* metadata not ready yet */
    }
  }

  function togglePlay() {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
      setPlaying(true);
    } else {
      el.pause();
      setPlaying(false);
    }
  }

  function updateStageDrag(clientX: number, clientY: number) {
    const active = dragRef.current;
    const stage = stageRef.current;
    if (!active || !stage || disabled) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPercent = Math.min(92, Math.max(8, ((clientX - rect.left) / rect.width) * 100));
    const yPercent = Math.min(90, Math.max(10, ((clientY - rect.top) / rect.height) * 100));
    if (active.kind === "text") {
      onChange({
        ...options,
        textOverlays: options.textOverlays.map((t) =>
          t.id === active.id ? { ...t, xPercent, yPercent } : t,
        ),
      });
    } else {
      onChange({
        ...options,
        stickerOverlays: options.stickerOverlays.map((s) =>
          s.id === active.id ? { ...s, xPercent, yPercent } : s,
        ),
      });
    }
  }

  function addTextOverlay() {
    const clean = draftText.trim() || "Tap to edit text";
    const item: VideoTextOverlay = {
      id: makeId("txt"),
      text: clean,
      xPercent: 50,
      yPercent: Math.min(78, 35 + options.textOverlays.length * 10),
      color: "#FFFFFF",
      style: "box",
      fontScale: 1,
    };
    onChange({ ...options, textOverlays: [...options.textOverlays, item] });
    setSelectedTextId(item.id);
    setSelectedStickerId(null);
    setDraftText("");
  }

  function updateSelectedText(patch: Partial<VideoTextOverlay>) {
    if (!selectedTextId) return;
    onChange({
      ...options,
      textOverlays: options.textOverlays.map((t) =>
        t.id === selectedTextId ? { ...t, ...patch } : t,
      ),
    });
  }

  function removeSelectedText() {
    if (!selectedTextId) return;
    onChange({
      ...options,
      textOverlays: options.textOverlays.filter((t) => t.id !== selectedTextId),
    });
    setSelectedTextId(null);
  }

  function addSticker(emoji: string) {
    const item: VideoStickerOverlay = {
      id: makeId("stk"),
      emoji,
      xPercent: 50,
      yPercent: 45,
      scale: 1,
    };
    onChange({ ...options, stickerOverlays: [...options.stickerOverlays, item] });
    setSelectedStickerId(item.id);
    setSelectedTextId(null);
  }

  function removeSelectedSticker() {
    if (!selectedStickerId) return;
    onChange({
      ...options,
      stickerOverlays: options.stickerOverlays.filter((s) => s.id !== selectedStickerId),
    });
    setSelectedStickerId(null);
  }

  const cssFilter = buildCssFilterString(options);
  const transformCss = [
    options.flipHorizontal ? "scaleX(-1)" : "",
    options.rotation !== 0 ? `rotate(${options.rotation}deg)` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const activeCount = [
    trimmed ? "Trim" : null,
    options.speed !== 1 ? `${options.speed}x` : null,
    options.filterId !== "none" ? options.filterId : null,
    options.rotation !== 0 || options.flipHorizontal ? "Transform" : null,
    options.textOverlays.length > 0 ? `${options.textOverlays.length} Text` : null,
    options.stickerOverlays.length > 0 ? `${options.stickerOverlays.length} Sticker` : null,
    options.originalVolume < 0.98
      ? options.originalVolume <= 0.01
        ? "Muted"
        : `${Math.round(options.originalVolume * 100)}% Vol`
      : null,
  ].filter(Boolean);

  const tools: { id: EditorToolTab; label: string; icon: React.ReactNode }[] = [
    { id: "trim", label: "Edit", icon: <Scissors className="size-4" /> },
    { id: "speed", label: "Speed", icon: <Gauge className="size-4" /> },
    { id: "filters", label: "Filters", icon: <SlidersHorizontal className="size-4" /> },
    { id: "text", label: "Text", icon: <Type className="size-4" /> },
    { id: "stickers", label: "Stickers", icon: <Smile className="size-4" /> },
    { id: "audio", label: "Audio", icon: <Volume2 className="size-4" /> },
  ];

  const startPct = duration > 0 ? (trimStart / duration) * 100 : 0;
  const endPct = duration > 0 ? (trimEnd / duration) * 100 : 100;
  const playPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div className="flex flex-col gap-3">
      {/* Live 9:16 TikTok-style preview stage with draggable text & stickers */}
      <div className="relative mx-auto w-full max-w-[240px] overflow-hidden rounded-xl border border-white/10 bg-black shadow-lg">
        <div
          ref={stageRef}
          onPointerMove={(e) => updateStageDrag(e.clientX, e.clientY)}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerLeave={() => {
            dragRef.current = null;
          }}
          className="relative aspect-[9/16] w-full select-none overflow-hidden bg-black"
        >
          <video
            ref={videoRef}
            src={previewSrc || undefined}
            autoPlay
            loop
            playsInline
            preload="metadata"
            onClick={togglePlay}
            style={{
              filter: cssFilter === "none" ? undefined : cssFilter,
              transform: transformCss || undefined,
            }}
            className="h-full w-full cursor-pointer object-cover transition-[filter,transform] duration-150"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) {
                if (options.durationSeconds <= 0 || Math.abs(options.durationSeconds - d) > 0.2) {
                  onChange({
                    ...options,
                    durationSeconds: d,
                    startSeconds: 0,
                    endSeconds: d,
                  });
                }
              }
              e.currentTarget.playbackRate = options.speed;
              e.currentTarget.volume = Math.min(1, Math.max(0, options.originalVolume));
              e.currentTarget.muted = options.originalVolume <= 0.01;
            }}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              setCurrentTime(t);
              if (trimEnd > trimStart + 0.2 && t >= trimEnd) {
                e.currentTarget.currentTime = trimStart;
              }
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          />

          {/* Draggable Sticker Overlays */}
          {options.stickerOverlays.map((stk) => {
            const isSel = stk.id === selectedStickerId;
            return (
              <button
                key={stk.id}
                type="button"
                aria-label={`Move sticker ${stk.emoji}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  dragRef.current = { kind: "sticker", id: stk.id };
                  setSelectedStickerId(stk.id);
                  setSelectedTextId(null);
                  setActiveTool("stickers");
                }}
                style={{
                  left: `${stk.xPercent}%`,
                  top: `${stk.yPercent}%`,
                  transform: `translate(-50%, -50%) scale(${stk.scale})`,
                }}
                className={`absolute cursor-grab touch-none text-3xl leading-none active:cursor-grabbing ${
                  isSel ? "rounded-lg ring-2 ring-[#25F4EE]" : ""
                }`}
              >
                {stk.emoji}
              </button>
            );
          })}

          {/* Draggable Text Overlays */}
          {options.textOverlays.map((item) => {
            const isSel = item.id === selectedTextId;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={`Edit text: ${item.text}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  dragRef.current = { kind: "text", id: item.id };
                  setSelectedTextId(item.id);
                  setSelectedStickerId(null);
                  setActiveTool("text");
                }}
                style={{
                  left: `${item.xPercent}%`,
                  top: `${item.yPercent}%`,
                  transform: "translate(-50%, -50%)",
                  maxWidth: "86%",
                  ...overlayTextClasses(item),
                }}
                className={`absolute cursor-grab touch-none break-words active:cursor-grabbing ${
                  isSel ? "ring-2 ring-[#fe2c55] ring-offset-1 ring-offset-black/40" : ""
                }`}
              >
                {item.text}
              </button>
            );
          })}

          {/* Play/Pause badge */}
          <button
            type="button"
            aria-label={playing ? "Pause preview" : "Play preview"}
            onClick={togglePlay}
            className="absolute bottom-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition hover:bg-black/80"
          >
            {playing ? <Pause className="size-4" /> : <Play className="size-4 fill-white" />}
          </button>

          {/* Timecode badge */}
          <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-md bg-black/60 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white backdrop-blur-sm">
            {formatEditTime(currentTime)} / {formatEditTime(duration)}
          </span>
        </div>
      </div>

      {/* Active edits summary & Reset */}
      {activeCount.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/70 px-3 py-1.5 text-[11px]">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <Sparkles className="size-3.5 text-[#fe2c55]" />
            Active edits: {activeCount.join(" · ")}
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              onChange(createDefaultEditOptions(duration));
              setSelectedTextId(null);
              setSelectedStickerId(null);
            }}
            className="flex items-center gap-1 font-semibold text-primary hover:underline disabled:opacity-50"
          >
            <RotateCcw className="size-3" /> Reset all
          </button>
        </div>
      )}

      {/* TikTok Studio Tool Bar */}
      <div
        role="tablist"
        aria-label="Video editor tools"
        className="grid grid-cols-6 gap-1 rounded-xl bg-secondary p-1"
      >
        {tools.map((t) => {
          const active = activeTool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTool(t.id)}
              disabled={disabled}
              className={`flex flex-col items-center justify-center gap-1 rounded-lg py-2 text-[11px] font-semibold transition ${
                active
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Tool Panel */}
      <div className="rounded-xl border border-border bg-secondary/35 p-3">
        {activeTool === "trim" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <Scissors className="size-3.5" /> Trim &amp; Transform
              </span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {trimmed ? `${formatEditTime(trimmedLength)} selected` : "Full length"}
              </span>
            </div>

            {/* Visual Timeline Bar */}
            <div className="relative h-6 w-full overflow-hidden rounded-md bg-zinc-900/90">
              <div
                className="absolute inset-y-0 border-x-2 border-[#fe2c55] bg-[#fe2c55]/25"
                style={{ left: `${startPct}%`, width: `${Math.max(2, endPct - startPct)}%` }}
              />
              <div
                className="absolute inset-y-0 w-0.5 bg-white shadow"
                style={{ left: `${playPct}%` }}
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <label htmlFor="trim-start">Start</label>
                  <span className="tabular-nums">{formatEditTime(trimStart)}</span>
                </div>
                <input
                  id="trim-start"
                  type="range"
                  min={0}
                  max={Math.max(0, duration)}
                  step={0.1}
                  value={trimStart}
                  disabled={!duration || disabled}
                  onChange={(e) => {
                    const v = Math.min(Number(e.target.value), trimEnd - MIN_TRIM_SECONDS);
                    onChange({ ...options, startSeconds: Math.max(0, v) });
                    seekTo(v);
                  }}
                  className="w-full accent-[#fe2c55]"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <label htmlFor="trim-end">End</label>
                  <span className="tabular-nums">{formatEditTime(trimEnd)}</span>
                </div>
                <input
                  id="trim-end"
                  type="range"
                  min={0}
                  max={Math.max(0, duration)}
                  step={0.1}
                  value={trimEnd}
                  disabled={!duration || disabled}
                  onChange={(e) => {
                    const v = Math.max(Number(e.target.value), trimStart + MIN_TRIM_SECONDS);
                    onChange({ ...options, endSeconds: Math.min(duration, v) });
                    seekTo(v);
                  }}
                  className="w-full accent-[#fe2c55]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...options,
                    rotation: ((options.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                  })
                }
                className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold hover:bg-accent disabled:opacity-50"
              >
                <RotateCw className="size-3.5" />
                Rotate ({options.rotation}°)
              </button>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={options.flipHorizontal}
                onClick={() => onChange({ ...options, flipHorizontal: !options.flipHorizontal })}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                  options.flipHorizontal
                    ? "bg-[#fe2c55] text-white"
                    : "bg-secondary hover:bg-accent"
                }`}
              >
                <FlipHorizontal2 className="size-3.5" />
                Mirror Flip
              </button>
              {trimmed && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange({ ...options, startSeconds: 0, endSeconds: duration });
                    seekTo(0);
                  }}
                  className="ml-auto text-[11px] font-medium text-primary hover:underline"
                >
                  Reset trim
                </button>
              )}
            </div>
          </div>
        )}

        {activeTool === "speed" && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Playback speed</span>
              <span className="text-[11px] text-muted-foreground">{options.speed}x</span>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {PLAYBACK_SPEEDS.map((spd: PlaybackSpeed) => {
                const active = options.speed === spd;
                return (
                  <button
                    key={spd}
                    type="button"
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() => onChange({ ...options, speed: spd })}
                    className={`rounded-lg py-2 text-xs font-bold transition ${
                      active
                        ? "bg-white text-black shadow"
                        : "bg-secondary text-foreground hover:bg-accent"
                    }`}
                  >
                    {spd}x
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Preview updates live and syncs audio tempo on export.
            </p>
          </div>
        )}

        {activeTool === "filters" && (
          <div className="space-y-3">
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
              {CAMERA_FILTERS.map((f) => {
                const active = options.filterId === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() => onChange({ ...options, filterId: f.id })}
                    className={`flex shrink-0 flex-col items-center gap-1 rounded-lg p-1.5 text-[11px] font-semibold transition ${
                      active ? "bg-white text-black" : "bg-secondary text-foreground"
                    }`}
                  >
                    <span
                      style={{ filter: f.css === "none" ? undefined : f.css }}
                      className="h-9 w-9 rounded-md bg-gradient-to-tr from-[#fe2c55] via-amber-400 to-[#25f4ee]"
                    />
                    {f.name}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="space-y-1 text-[11px]">
                <span className="flex justify-between text-muted-foreground">
                  <span>Brightness</span>
                  <span className="tabular-nums">{Math.round(options.brightness * 100)}</span>
                </span>
                <input
                  type="range"
                  min={-0.3}
                  max={0.3}
                  step={0.02}
                  value={options.brightness}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...options, brightness: Number(e.target.value) })}
                  className="w-full accent-white"
                />
              </label>
              <label className="space-y-1 text-[11px]">
                <span className="flex justify-between text-muted-foreground">
                  <span>Contrast</span>
                  <span className="tabular-nums">{options.contrast.toFixed(2)}x</span>
                </span>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.02}
                  value={options.contrast}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...options, contrast: Number(e.target.value) })}
                  className="w-full accent-white"
                />
              </label>
              <label className="space-y-1 text-[11px]">
                <span className="flex justify-between text-muted-foreground">
                  <span>Saturation</span>
                  <span className="tabular-nums">{options.saturation.toFixed(2)}x</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={options.saturation}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...options, saturation: Number(e.target.value) })}
                  className="w-full accent-white"
                />
              </label>
            </div>
          </div>
        )}

        {activeTool === "text" && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addTextOverlay();
                  }
                }}
                maxLength={80}
                placeholder="Type text to place on video…"
                disabled={disabled}
                className="min-w-0 flex-1 rounded-lg bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
              />
              <Button
                type="button"
                size="sm"
                disabled={disabled}
                onClick={addTextOverlay}
                className="shrink-0 bg-[#fe2c55] text-white"
              >
                Add text
              </Button>
            </div>

            {selectedText ? (
              <div className="space-y-2.5 rounded-lg bg-background/60 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <input
                    aria-label="Selected text content"
                    value={selectedText.text}
                    onChange={(e) => updateSelectedText({ text: e.target.value })}
                    maxLength={80}
                    disabled={disabled}
                    className="min-w-0 flex-1 rounded-md bg-secondary px-2.5 py-1.5 text-xs font-semibold outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Delete selected text"
                    onClick={removeSelectedText}
                    disabled={disabled}
                    className="rounded-md p-1.5 text-destructive hover:bg-destructive/15"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {TEXT_STYLES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => updateSelectedText({ style: st.id })}
                      disabled={disabled}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                        selectedText.style === st.id
                          ? "bg-white text-black"
                          : "bg-secondary text-muted-foreground"
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {TEXT_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Text color ${hex}`}
                        onClick={() => updateSelectedText({ color: hex })}
                        disabled={disabled}
                        style={{ backgroundColor: hex }}
                        className={`h-5 w-5 rounded-full border ${
                          selectedText.color === hex
                            ? "scale-110 border-white ring-2 ring-[#fe2c55]"
                            : "border-white/30"
                        }`}
                      />
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    Size
                    <input
                      type="range"
                      min={0.75}
                      max={1.5}
                      step={0.05}
                      value={selectedText.fontScale}
                      disabled={disabled}
                      onChange={(e) => updateSelectedText({ fontScale: Number(e.target.value) })}
                      className="w-20 accent-[#fe2c55]"
                    />
                  </label>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Add text above, then drag it anywhere directly on the video preview.
              </p>
            )}
          </div>
        )}

        {activeTool === "stickers" && (
          <div className="space-y-3">
            <div className="grid grid-cols-6 gap-2">
              {STICKER_PALETTE.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  disabled={disabled}
                  onClick={() => addSticker(emoji)}
                  className="flex h-10 items-center justify-center rounded-lg bg-secondary text-xl transition hover:bg-accent"
                >
                  {emoji}
                </button>
              ))}
            </div>
            {selectedSticker ? (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-background/60 px-3 py-2 text-xs">
                <span className="text-lg">{selectedSticker.emoji}</span>
                <label className="flex flex-1 items-center gap-2 text-[11px] text-muted-foreground">
                  Size
                  <input
                    type="range"
                    min={0.75}
                    max={1.6}
                    step={0.05}
                    value={selectedSticker.scale}
                    disabled={disabled}
                    onChange={(e) =>
                      onChange({
                        ...options,
                        stickerOverlays: options.stickerOverlays.map((s) =>
                          s.id === selectedSticker.id ? { ...s, scale: Number(e.target.value) } : s,
                        ),
                      })
                    }
                    className="w-full accent-[#25F4EE]"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Delete selected sticker"
                  onClick={removeSelectedSticker}
                  disabled={disabled}
                  className="rounded-md p-1.5 text-destructive hover:bg-destructive/15"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Tap any sticker to drop it on the video, then drag to move it.
              </p>
            )}
          </div>
        )}

        {activeTool === "audio" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                {options.originalVolume <= 0.01 ? (
                  <VolumeX className="size-4 text-[#fe2c55]" />
                ) : (
                  <Volume2 className="size-4" />
                )}
                Original video sound
              </span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {Math.round(options.originalVolume * 100)}%
              </span>
            </div>
            <input
              aria-label="Original video sound volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={options.originalVolume}
              disabled={disabled}
              onChange={(e) => onChange({ ...options, originalVolume: Number(e.target.value) })}
              className="w-full accent-[#fe2c55]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...options,
                    originalVolume: options.originalVolume <= 0.01 ? 1 : 0,
                  })
                }
                className="rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold hover:bg-accent"
              >
                {options.originalVolume <= 0.01 ? "Unmute original" : "Mute original"}
              </button>
              {onOpenSoundPicker && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onOpenSoundPicker}
                  className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold hover:bg-accent"
                >
                  <Music className="size-3.5 text-[#fe2c55]" />
                  {soundLabel || "Add / change sound"}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Full modal wrapper around `TikTokVideoEditor` used by UploadDialog and RecordDialog
 * before a clip is posted, returning a freshly rendered edited `File`.
 */
export function TikTokVideoEditorModal({
  open,
  file,
  onClose,
  onApply,
  onOpenSoundPicker,
  soundLabel,
}: {
  open: boolean;
  file: File | null;
  onClose: () => void;
  onApply: (editedFile: File) => void;
  onOpenSoundPicker?: (() => void) | undefined;
  soundLabel?: string | undefined;
}) {
  const [previewSrc, setPreviewSrc] = useState("");
  const [options, setOptions] = useState<VideoEditOptions>(() => createDefaultEditOptions(0));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<TrimProgress | null>(null);

  useEffect(() => {
    if (!open || !file) return;
    const url = URL.createObjectURL(file);
    setPreviewSrc(url);
    setOptions(createDefaultEditOptions(0));
    setBusy(false);
    setProgress(null);
    return () => URL.revokeObjectURL(url);
  }, [open, file]);

  if (!open || !file) return null;

  const dirty = hasPixelOrTimingEdits(options);

  async function handleApply() {
    if (!file || busy) return;
    if (!dirty) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      const nextFile = await editVideoFile(file, options, setProgress);
      onApply(nextFile);
      toast.success("Video edits applied");
      onClose();
    } catch (err) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : "Couldn't apply edits. Try again.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label="Close video studio"
        onClick={() => !busy && onClose()}
        className="absolute inset-0 bg-black/75"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Video editing studio"
        className="relative flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-background text-foreground shadow-2xl sm:rounded-2xl"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-base font-bold">Edit clip</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={() => !busy && onClose()}
            className="rounded-full p-1.5 hover:bg-muted"
          >
            <X className="size-5" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <TikTokVideoEditor
            previewSrc={previewSrc}
            options={options}
            onChange={setOptions}
            disabled={busy}
            onOpenSoundPicker={onOpenSoundPicker}
            soundLabel={soundLabel}
          />
          {progress && (
            <div className="mt-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{progress.stage}…</span>
                <span>{progress.percent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-[#fe2c55] transition-all"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void handleApply()} disabled={busy}>
            {busy ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                Exporting…
              </>
            ) : dirty ? (
              "Apply edits"
            ) : (
              "Done"
            )}
          </Button>
        </footer>
      </div>
    </div>
  );
}
