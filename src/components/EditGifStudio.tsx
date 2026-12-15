import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CopyPlus,
  FlipHorizontal,
  Globe,
  Loader2,
  Lock,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Square,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { createGif, formatGifSize, updateGif, type GifRow, type GifSpeed } from "@/lib/gif";
import {
  GIF_FILTERS,
  GIF_STICKERS,
  GIF_TEXT_COLORS,
  buildEditedFrameSequence,
  computeOutputDimensions,
  decodeGifFile,
  defaultGifEditOptions,
  fetchAndDecodeGif,
  hasVisualChanges,
  paintEditedFrameToCanvas,
  reencodeEditedGif,
  type DecodedGif,
  type GifDirection,
  type GifEditOptions,
  type GifStickerCorner,
  type GifTextPosition,
  type GifTextSize,
} from "@/lib/gifEdit";

type EditTab = "text" | "clip" | "style" | "details";

export function EditGifStudio({
  gif,
  onSaved,
  onClose,
  expand = false,
  className = "",
}: {
  gif: GifRow;
  onSaved?: (updated: GifRow, mode: "updated" | "copy") => void;
  onClose?: () => void;
  expand?: boolean;
  className?: string;
}) {
  const { user, handle } = useAuth();
  const ownHandle = handle ?? user?.email?.split("@")[0] ?? gif.username ?? null;
  const isOwner = Boolean(user && gif.user_id === user.id);

  const [tab, setTab] = useState<EditTab>("text");
  const [title, setTitle] = useState(gif.title || "Untitled GIF");
  const [isPublic, setIsPublic] = useState(gif.is_public);
  const [decoded, setDecoded] = useState<DecodedGif | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [opts, setOpts] = useState<GifEditOptions>(() => defaultGifEditOptions(1));
  const [playing, setPlaying] = useState(true);
  const [framePos, setFramePos] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [replacedFile, setReplacedFile] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const srcCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(null);
    setTitle(gif.title || "Untitled GIF");
    setIsPublic(gif.is_public);
    setReplacedFile(false);

    void fetchAndDecodeGif(gif.gif_url)
      .then((res) => {
        if (!alive) return;
        setDecoded(res);
        setOpts(defaultGifEditOptions(res.frames.length));
        setFramePos(0);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(
          err instanceof Error ? err.message : "Couldn't decode this GIF for visual edits.",
        );
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [gif.id, gif.gif_url, gif.title, gif.is_public]);

  const sequence = useMemo(() => {
    if (!decoded) return [];
    return buildEditedFrameSequence(decoded.frames, opts);
  }, [decoded, opts]);

  const previewDims = useMemo(() => {
    if (!decoded) return { width: 320, height: 320 };
    return computeOutputDimensions(decoded.width, decoded.height, opts, 360);
  }, [decoded, opts]);

  const outputDurationSec = useMemo(
    () => sequence.reduce((sum, f) => sum + f.delayMs, 0) / 1000,
    [sequence],
  );

  // Paint the active frame whenever options or frame index changes.
  useEffect(() => {
    if (!decoded || sequence.length === 0) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!srcCanvasRef.current) {
      srcCanvasRef.current = document.createElement("canvas");
    }
    const srcCanvas = srcCanvasRef.current;
    srcCanvas.width = decoded.width;
    srcCanvas.height = decoded.height;
    const srcCtx = srcCanvas.getContext("2d");
    if (!srcCtx) return;

    const safeIdx = framePos % sequence.length;
    const frame = sequence[safeIdx];
    if (!frame) return;

    const imgData = srcCtx.createImageData(decoded.width, decoded.height);
    imgData.data.set(frame.pixels);
    srcCtx.putImageData(imgData, 0, 0);

    canvas.width = previewDims.width;
    canvas.height = previewDims.height;
    paintEditedFrameToCanvas(ctx, srcCanvas, previewDims.width, previewDims.height, opts);
  }, [decoded, sequence, framePos, previewDims, opts]);

  // Animate frames smoothly according to each frame's delay.
  useEffect(() => {
    if (!playing || sequence.length <= 1) return;
    const active = sequence[framePos % sequence.length];
    const delay = active?.delayMs ?? 80;
    const timer = window.setTimeout(() => {
      setFramePos((idx) => (idx + 1) % sequence.length);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [playing, sequence, framePos]);

  const onReplaceGifFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.type && file.type !== "image/gif" && !file.name.toLowerCase().endsWith(".gif")) {
      toast.error("Please pick a .gif file.");
      return;
    }
    try {
      const next = await decodeGifFile(file);
      setDecoded(next);
      setOpts(defaultGifEditOptions(next.frames.length));
      setFramePos(0);
      setReplacedFile(true);
      setLoadError(null);
      toast.success("Loaded new GIF frames — customize and save");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't read that GIF file.");
    }
  };

  const resetVisualEdits = () => {
    if (!decoded) return;
    setOpts(defaultGifEditOptions(decoded.frames.length));
    setFramePos(0);
  };

  const save = async (asCopy: boolean) => {
    if (!user) {
      toast.error("Sign in to edit your GIFs.");
      return;
    }
    const cleanTitle = title.trim().slice(0, 80) || "Untitled GIF";
    const needsReencode =
      decoded !== null && (replacedFile || asCopy || hasVisualChanges(opts, decoded.frames.length));

    setBusy(true);
    setProgress(needsReencode ? 5 : 60);
    setStage(needsReencode ? "Preparing frames" : "Saving details");

    try {
      let editedBlob: Blob | null = null;
      let sizeNote = "";

      if (needsReencode && decoded) {
        const result = await reencodeEditedGif(decoded, opts, (pct, label) => {
          setProgress(pct);
          setStage(label);
        });
        editedBlob = result.blob;
        sizeNote = ` · ${formatGifSize(result.blob.size)}`;
      }

      if (asCopy) {
        if (!editedBlob) {
          throw new Error("Could not prepare a copy of this GIF.");
        }
        setStage("Saving new copy");
        const created = await createGif({
          userId: user.id,
          username: ownHandle,
          blob: editedBlob,
          title: cleanTitle,
          isPublic,
          sourceVideoId: gif.source_video_id,
        });
        toast.success(`Saved new GIF copy${sizeNote}`);
        onSaved?.(created, "copy");
      } else {
        setStage("Updating GIF");
        const updated = await updateGif({
          gif,
          userId: user.id,
          username: ownHandle,
          title: cleanTitle,
          isPublic,
          blob: editedBlob,
        });
        toast.success(`GIF updated${sizeNote}`);
        onSaved?.(updated, "updated");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save your GIF edits.");
    } finally {
      setBusy(false);
    }
  };

  const maxFrameIdx = decoded ? Math.max(0, decoded.frames.length - 1) : 0;

  return (
    <div
      className={`flex min-h-0 flex-col bg-card text-foreground ${
        expand ? "min-h-0 flex-1" : "max-h-[min(80dvh,38rem)]"
      } ${className}`}
    >
      {/* Top header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full hover:bg-secondary"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">Edit GIF</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {decoded
              ? `${sequence.length} frames · ${outputDurationSec.toFixed(1)}s · ${previewDims.width}×${previewDims.height}`
              : "Name, visibility, trim, text & style"}
          </p>
        </div>
        {decoded && (
          <button
            type="button"
            onClick={resetVisualEdits}
            aria-label="Reset GIF edits"
            className="inline-flex min-h-[36px] items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close GIF editor"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full hover:bg-secondary"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Scrollable workspace */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 [-webkit-overflow-scrolling:touch]">
        {/* Live Canvas Preview */}
        <div className="relative mx-auto flex max-w-xs items-center justify-center overflow-hidden rounded-xl border border-border bg-black">
          {loading ? (
            <div className="flex h-48 w-full flex-col items-center justify-center gap-2 text-xs text-white/70">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Decoding GIF frames…</span>
            </div>
          ) : decoded ? (
            <canvas
              ref={previewCanvasRef}
              aria-label="Edited GIF preview"
              className="max-h-52 w-full object-contain"
            />
          ) : (
            <img
              src={gif.gif_url}
              alt={gif.title}
              referrerPolicy="no-referrer"
              className="max-h-52 w-full object-contain"
            />
          )}

          {decoded && sequence.length > 1 && (
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? "Pause GIF preview" : "Play GIF preview"}
              className="absolute bottom-2 left-2 inline-flex min-h-[32px] items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-bold text-white"
            >
              {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {playing ? "Pause" : "Play"}
            </button>
          )}

          {decoded && (
            <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-white">
              {(framePos % Math.max(1, sequence.length)) + 1}/{sequence.length}
            </span>
          )}
        </div>

        {loadError && (
          <p className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            {loadError} You can still edit the name, visibility, or upload a replacement GIF file.
          </p>
        )}

        {/* GIF Name — always visible so renaming works from any tab */}
        <div className="mt-3">
          <label htmlFor="gif-edit-title" className="text-xs font-semibold text-muted-foreground">
            GIF name
          </label>
          <input
            id="gif-edit-title"
            value={title}
            onChange={(e) => setTitle(e.target.value.slice(0, 80))}
            placeholder="Name your GIF"
            maxLength={80}
            className="mt-1 w-full rounded-xl border border-border bg-secondary/60 px-3.5 py-2 text-sm outline-none focus:border-primary"
          />
        </div>

        {/* Editor Tool Tabs */}
        <div className="mt-3 grid grid-cols-4 gap-1 rounded-xl bg-secondary/70 p-1 text-xs font-semibold">
          {(
            [
              { id: "text", label: "Text" },
              { id: "clip", label: "Clip" },
              { id: "style", label: "Style" },
              { id: "details", label: "Details" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-pressed={tab === t.id}
              className={`min-h-[38px] rounded-lg px-2 py-1.5 whitespace-nowrap shrink-0 transition-colors ${
                tab === t.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Text & Stickers */}
        {tab === "text" && (
          <div className="mt-3 space-y-3">
            <div>
              <label
                htmlFor="gif-edit-overlay-text"
                className="text-xs font-semibold text-muted-foreground"
              >
                Caption on GIF
              </label>
              <input
                id="gif-edit-overlay-text"
                value={opts.text}
                onChange={(e) => setOpts((cur) => ({ ...cur, text: e.target.value.slice(0, 80) }))}
                placeholder="Add text overlay…"
                className="mt-1 w-full rounded-xl border border-border bg-secondary/60 px-3.5 py-2.5 text-sm outline-none focus:border-primary"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="mb-1 text-[11px] font-semibold text-muted-foreground">Position</p>
                <div className="grid grid-cols-3 gap-1">
                  {(["top", "center", "bottom"] as GifTextPosition[]).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => setOpts((c) => ({ ...c, textPosition: pos }))}
                      className={`min-h-[36px] rounded-lg text-xs font-semibold capitalize ${
                        opts.textPosition === pos
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary text-foreground"
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1 text-[11px] font-semibold text-muted-foreground">Size</p>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "sm", label: "S" },
                      { id: "md", label: "M" },
                      { id: "lg", label: "L" },
                    ] as { id: GifTextSize; label: string }[]
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => setOpts((c) => ({ ...c, textSize: sz.id }))}
                      className={`min-h-[36px] rounded-lg text-xs font-semibold ${
                        opts.textSize === sz.id
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary text-foreground"
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <p className="mb-1 text-[11px] font-semibold text-muted-foreground">Text color</p>
              <div className="flex items-center gap-2">
                {GIF_TEXT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={`Color ${c.label}`}
                    onClick={() => setOpts((cur) => ({ ...cur, textColor: c.id }))}
                    className={`h-8 w-8 rounded-full border-2 transition ${
                      opts.textColor === c.id ? "scale-110 border-primary" : "border-white/25"
                    }`}
                    style={{ backgroundColor: c.id }}
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <p className="text-[11px] font-semibold text-muted-foreground">Sticker</p>
                {opts.sticker && (
                  <div className="flex gap-1">
                    {(
                      [
                        { id: "tl", label: "TL" },
                        { id: "tr", label: "TR" },
                        { id: "bl", label: "BL" },
                        { id: "br", label: "BR" },
                        { id: "center", label: "Mid" },
                      ] as { id: GifStickerCorner; label: string }[]
                    ).map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => setOpts((c) => ({ ...c, stickerCorner: pos.id }))}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          opts.stickerCorner === pos.id
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground"
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {GIF_STICKERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() =>
                      setOpts((cur) => ({ ...cur, sticker: cur.sticker === s ? null : s }))
                    }
                    aria-label={`Sticker ${s}`}
                    className={`min-h-[38px] min-w-[38px] rounded-lg text-lg ${
                      opts.sticker === s ? "bg-primary/20 ring-2 ring-primary" : "bg-secondary"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Trim, Speed & Loop Mode */}
        {tab === "clip" && (
          <div className="mt-3 space-y-3">
            {decoded && decoded.frames.length > 1 ? (
              <div className="space-y-2 rounded-xl border border-border bg-secondary/30 p-3">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Trim frames</span>
                  <span className="tabular-nums text-muted-foreground">
                    Frame {opts.startFrame + 1} – {opts.endFrame + 1} of {decoded.frames.length}
                  </span>
                </div>
                <label className="block space-y-1 text-[11px] text-muted-foreground">
                  <span>Start frame ({opts.startFrame + 1})</span>
                  <input
                    type="range"
                    min={0}
                    max={opts.endFrame}
                    step={1}
                    value={opts.startFrame}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setOpts((c) => ({ ...c, startFrame: Math.min(next, c.endFrame) }));
                      setFramePos(0);
                    }}
                    className="w-full accent-primary"
                    aria-label="Start frame"
                  />
                </label>
                <label className="block space-y-1 text-[11px] text-muted-foreground">
                  <span>End frame ({opts.endFrame + 1})</span>
                  <input
                    type="range"
                    min={opts.startFrame}
                    max={maxFrameIdx}
                    step={1}
                    value={opts.endFrame}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setOpts((c) => ({ ...c, endFrame: Math.max(next, c.startFrame) }));
                      setFramePos(0);
                    }}
                    className="w-full accent-primary"
                    aria-label="End frame"
                  />
                </label>
              </div>
            ) : (
              <p className="rounded-xl bg-secondary/50 p-3 text-xs text-muted-foreground">
                Single-frame GIF — add text, stickers, filters, or transforms.
              </p>
            )}

            <div>
              <p className="mb-1 text-[11px] font-semibold text-muted-foreground">Playback loop</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: "normal", label: "Normal" },
                    { id: "reverse", label: "Reverse" },
                    { id: "boomerang", label: "Boomerang" },
                  ] as { id: GifDirection; label: string }[]
                ).map((dir) => (
                  <button
                    key={dir.id}
                    type="button"
                    onClick={() => {
                      setOpts((c) => ({ ...c, direction: dir.id }));
                      setFramePos(0);
                    }}
                    className={`min-h-[40px] rounded-xl px-2 text-xs font-bold whitespace-nowrap ${
                      opts.direction === dir.id
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-foreground"
                    }`}
                  >
                    {dir.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1 text-[11px] font-semibold text-muted-foreground">Speed</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { value: 0.5 as GifSpeed, label: "0.5× Slow" },
                    { value: 1 as GifSpeed, label: "1× Normal" },
                    { value: 2 as GifSpeed, label: "2× Fast" },
                  ] as const
                ).map((sp) => (
                  <button
                    key={sp.label}
                    type="button"
                    onClick={() => setOpts((c) => ({ ...c, speed: sp.value }))}
                    className={`min-h-[40px] rounded-xl px-2 text-xs font-bold whitespace-nowrap ${
                      opts.speed === sp.value
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-foreground"
                    }`}
                  >
                    {sp.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Rotate, Flip, Crop & Filters */}
        {tab === "style" && (
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setOpts((c) => ({
                    ...c,
                    rotateDeg: ((c.rotateDeg + 90) % 360) as 0 | 90 | 180 | 270,
                  }))
                }
                className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-secondary px-2 text-xs font-bold whitespace-nowrap"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Rotate{opts.rotateDeg > 0 ? ` ${opts.rotateDeg}°` : ""}
              </button>
              <button
                type="button"
                onClick={() => setOpts((c) => ({ ...c, flipH: !c.flipH }))}
                aria-pressed={opts.flipH}
                className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold whitespace-nowrap ${
                  opts.flipH ? "bg-primary text-primary-foreground" : "bg-secondary"
                }`}
              >
                <FlipHorizontal className="h-3.5 w-3.5" /> Flip
              </button>
              <button
                type="button"
                onClick={() => setOpts((c) => ({ ...c, cropSquare: !c.cropSquare }))}
                aria-pressed={opts.cropSquare}
                className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold whitespace-nowrap ${
                  opts.cropSquare ? "bg-primary text-primary-foreground" : "bg-secondary"
                }`}
              >
                <Square className="h-3.5 w-3.5" /> 1:1 Crop
              </button>
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">Color filter</p>
              <div className="grid grid-cols-3 gap-1.5">
                {GIF_FILTERS.map((flt) => (
                  <button
                    key={flt.id}
                    type="button"
                    onClick={() => setOpts((c) => ({ ...c, filter: flt.id }))}
                    className={`min-h-[40px] rounded-xl px-2 text-xs font-bold whitespace-nowrap ${
                      opts.filter === flt.id
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-foreground"
                    }`}
                  >
                    {flt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab 4: Visibility & Replace GIF */}
        {tab === "details" && (
          <div className="mt-3 space-y-3">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted-foreground">
                Who can see &amp; use this GIF
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setIsPublic(true)}
                  aria-pressed={isPublic}
                  className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold whitespace-nowrap ${
                    isPublic
                      ? "border-primary bg-primary/15 text-foreground"
                      : "border-border bg-secondary/40 text-muted-foreground"
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" /> Public
                </button>
                <button
                  type="button"
                  onClick={() => setIsPublic(false)}
                  aria-pressed={!isPublic}
                  className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold whitespace-nowrap ${
                    !isPublic
                      ? "border-primary bg-primary/15 text-foreground"
                      : "border-border bg-secondary/40 text-muted-foreground"
                  }`}
                >
                  <Lock className="h-3.5 w-3.5" /> Private
                </button>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {isPublic
                  ? "Shown on your profile and searchable in Trending GIFs."
                  : "Hidden from public profiles and Trending — stays in your My GIFs library."}
              </p>
            </div>

            <div className="pt-1">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/gif"
                className="hidden"
                onChange={(e) => void onReplaceGifFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-border bg-secondary/40 px-3 text-xs font-bold hover:bg-secondary"
              >
                <Upload className="h-3.5 w-3.5" /> Replace with another GIF file
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Action Footer */}
      <div className="shrink-0 border-t border-border bg-card px-3 py-2.5">
        {busy ? (
          <div className="space-y-1.5 rounded-xl bg-secondary/60 p-2.5">
            <div className="flex items-center gap-2 text-xs font-bold">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>
                {stage || "Saving"} · {progress}%
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-background">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${Math.max(5, progress)}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {decoded && (
              <button
                type="button"
                onClick={() => void save(true)}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-secondary px-4 text-xs font-bold text-foreground hover:bg-secondary/80 whitespace-nowrap shrink-0"
              >
                <CopyPlus className="h-3.5 w-3.5" /> {isOwner ? "Save copy" : "Save remix"}
              </button>
            )}
            {isOwner && (
              <button
                type="button"
                onClick={() => void save(false)}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-bold text-primary-foreground hover:opacity-95 whitespace-nowrap"
              >
                <Check className="h-4 w-4" /> Save changes
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
