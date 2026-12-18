/**
 * TikTok-style Video Templates engine, curated presets, custom template CRUD
 * persistence (Supabase `profiles.links._video_templates` + localStorage cache),
 * and multi-slot video/photo assembly via ffmpeg.wasm.
 */

import { refreshProfile } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { checkCustomizationTextSafety } from "@/lib/profileCustomization";
import { loadFfmpeg, type FfmpegLike } from "@/lib/videoCompression";
import {
  getResolutionPreset,
  readCaptureResolution,
  type CaptureResolutionId,
} from "@/lib/videoQuality";
import {
  MIN_TRIM_SECONDS,
  buildFfmpegVideoFilters,
  createDefaultEditOptions,
  editVideoFile,
  renderOverlaysToPng,
  type PlaybackSpeed,
  type TextOverlayStyle,
  type TrimProgress,
  type VideoEditOptions,
  type VideoStickerOverlay,
  type VideoTextOverlay,
} from "@/lib/videoEdit";

export const VIDEO_TEMPLATES_KEY = "_video_templates";
export const COOLERUP_TEMPLATES_CHANGED_EVENT = "coolerup-video-templates-changed";
export const MAX_CUSTOM_TEMPLATES = 24;
export const MAX_TEMPLATE_SLOTS = 8;

export type TemplateCategory =
  "trending" | "beat_sync" | "photo_dump" | "aesthetic" | "story" | "custom";

export type SlotTransition = "cut" | "fade" | "flash" | "zoom";

export type TemplateSlot = {
  id: string;
  label: string;
  /** Duration in seconds (0.6 – 15). */
  durationSeconds: number;
  transition: SlotTransition;
};

export type VideoTemplate = {
  id: string;
  name: string;
  description: string;
  category: TemplateCategory;
  soundTitle: string;
  accentGradient: string;
  slots: TemplateSlot[];
  filterId: string;
  speed: PlaybackSpeed;
  brightness: number;
  contrast: number;
  saturation: number;
  rotation: 0 | 90 | 180 | 270;
  flipHorizontal: boolean;
  originalVolume: number;
  textOverlays: VideoTextOverlay[];
  stickerOverlays: VideoStickerOverlay[];
  isCustom?: boolean | undefined;
  authorHandle?: string | undefined;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
};

export const TEMPLATE_CATEGORY_TABS: ReadonlyArray<{
  id: "all" | TemplateCategory;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "trending", label: "Trending" },
  { id: "beat_sync", label: "Beat Sync" },
  { id: "photo_dump", label: "Photo Dump" },
  { id: "aesthetic", label: "Aesthetic" },
  { id: "story", label: "Story" },
  { id: "custom", label: "My Templates" },
];

export const BUILTIN_VIDEO_TEMPLATES: VideoTemplate[] = [
  {
    id: "builtin-beat-sync-4",
    name: "Beat Sync Drops",
    description: "Snappy 4-clip montage timed to fast drum hits with high-pop color.",
    category: "beat_sync",
    soundTitle: "Bass Drop Pulse",
    accentGradient: "from-[#fe2c55] via-rose-500 to-amber-400",
    slots: [
      { id: "bs-1", label: "Intro hook", durationSeconds: 1.8, transition: "cut" },
      { id: "bs-2", label: "Beat hit 1", durationSeconds: 1.4, transition: "flash" },
      { id: "bs-3", label: "Beat hit 2", durationSeconds: 1.4, transition: "zoom" },
      { id: "bs-4", label: "Finale shot", durationSeconds: 2.4, transition: "fade" },
    ],
    filterId: "pop",
    speed: 1,
    brightness: 0.04,
    contrast: 1.1,
    saturation: 1.25,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [
      {
        id: "bs-txt-1",
        text: "WAIT FOR THE DROP",
        xPercent: 50,
        yPercent: 22,
        color: "#FFFFFF",
        style: "box",
        fontScale: 1.05,
      },
    ],
    stickerOverlays: [{ id: "bs-stk-1", emoji: "⚡", xPercent: 82, yPercent: 22, scale: 1 }],
  },
  {
    id: "builtin-photo-dump-5",
    name: "Weekend Photo Dump",
    description: "Turn 5 favorite photos or clips into an effortless recap reel.",
    category: "photo_dump",
    soundTitle: "Sunday Sunbeams",
    accentGradient: "from-amber-400 via-orange-500 to-pink-500",
    slots: [
      { id: "pd-1", label: "Cover moment", durationSeconds: 1.8, transition: "fade" },
      { id: "pd-2", label: "Clip 2", durationSeconds: 1.2, transition: "cut" },
      { id: "pd-3", label: "Clip 3", durationSeconds: 1.2, transition: "cut" },
      { id: "pd-4", label: "Clip 4", durationSeconds: 1.2, transition: "cut" },
      { id: "pd-5", label: "Closing frame", durationSeconds: 2.0, transition: "fade" },
    ],
    filterId: "warm",
    speed: 1,
    brightness: 0.05,
    contrast: 1.04,
    saturation: 1.12,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [
      {
        id: "pd-txt-1",
        text: "Core memories lately",
        xPercent: 50,
        yPercent: 78,
        color: "#FFFFFF",
        style: "classic",
        fontScale: 1.05,
      },
    ],
    stickerOverlays: [{ id: "pd-stk-1", emoji: "✨", xPercent: 18, yPercent: 20, scale: 1 }],
  },
  {
    id: "builtin-trending-pov",
    name: "POV Storyteller",
    description: "Punchy single-clip or 2-clip POV setup with bold headline box.",
    category: "trending",
    soundTitle: "Main Character Edit",
    accentGradient: "from-[#25f4ee] via-sky-500 to-indigo-600",
    slots: [
      { id: "pov-1", label: "Setup", durationSeconds: 3.0, transition: "cut" },
      { id: "pov-2", label: "Reaction", durationSeconds: 3.5, transition: "zoom" },
    ],
    filterId: "vivid",
    speed: 1,
    brightness: 0.02,
    contrast: 1.08,
    saturation: 1.15,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [
      {
        id: "pov-txt-1",
        text: "POV: you finally locked in",
        xPercent: 50,
        yPercent: 24,
        color: "#000000",
        style: "box",
        fontScale: 1,
      },
    ],
    stickerOverlays: [],
  },
  {
    id: "builtin-retro-vhs",
    name: "90s Retro Film",
    description: "Faded analog warmth with outline caption and gentle pacing.",
    category: "aesthetic",
    soundTitle: "Cassette Nostalgia",
    accentGradient: "from-stone-500 via-amber-700 to-zinc-900",
    slots: [
      { id: "vhs-1", label: "Scene 1", durationSeconds: 2.5, transition: "fade" },
      { id: "vhs-2", label: "Scene 2", durationSeconds: 2.5, transition: "fade" },
      { id: "vhs-3", label: "Scene 3", durationSeconds: 3.0, transition: "fade" },
    ],
    filterId: "vintage",
    speed: 1,
    brightness: 0.04,
    contrast: 0.94,
    saturation: 0.9,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [
      {
        id: "vhs-txt-1",
        text: "REC ● 1998",
        xPercent: 28,
        yPercent: 16,
        color: "#FACC15",
        style: "outline",
        fontScale: 0.9,
      },
    ],
    stickerOverlays: [],
  },
  {
    id: "builtin-neon-hype",
    name: "Nightlife Neon",
    description: "Electric cyan glow, 1.5x kinetic energy, and crisp neon title.",
    category: "trending",
    soundTitle: "Midnight Drive",
    accentGradient: "from-fuchsia-600 via-[#fe2c55] to-[#25f4ee]",
    slots: [
      { id: "nh-1", label: "Walk in", durationSeconds: 1.6, transition: "flash" },
      { id: "nh-2", label: "Lights", durationSeconds: 1.6, transition: "cut" },
      { id: "nh-3", label: "Crowd / vibe", durationSeconds: 2.2, transition: "zoom" },
    ],
    filterId: "cool",
    speed: 1.5,
    brightness: 0,
    contrast: 1.15,
    saturation: 1.3,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [
      {
        id: "nh-txt-1",
        text: "AFTER HOURS",
        xPercent: 50,
        yPercent: 25,
        color: "#25F4EE",
        style: "neon",
        fontScale: 1.15,
      },
    ],
    stickerOverlays: [{ id: "nh-stk-1", emoji: "🔥", xPercent: 80, yPercent: 75, scale: 1.1 }],
  },
  {
    id: "builtin-flash-cuts",
    name: "Split-Second Cuts",
    description: "6 ultra-fast 0.8s flashes built for outfits, transitions, or trips.",
    category: "beat_sync",
    soundTitle: "Rapid Shutter",
    accentGradient: "from-rose-500 via-fuchsia-500 to-violet-600",
    slots: [
      { id: "fc-1", label: "Snap 1", durationSeconds: 0.9, transition: "flash" },
      { id: "fc-2", label: "Snap 2", durationSeconds: 0.9, transition: "cut" },
      { id: "fc-3", label: "Snap 3", durationSeconds: 0.9, transition: "flash" },
      { id: "fc-4", label: "Snap 4", durationSeconds: 0.9, transition: "cut" },
      { id: "fc-5", label: "Snap 5", durationSeconds: 0.9, transition: "flash" },
      { id: "fc-6", label: "Big reveal", durationSeconds: 2.5, transition: "zoom" },
    ],
    filterId: "vivid",
    speed: 1,
    brightness: 0.02,
    contrast: 1.12,
    saturation: 1.2,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 0,
    textOverlays: [
      {
        id: "fc-txt-1",
        text: "Pick your favorite",
        xPercent: 50,
        yPercent: 80,
        color: "#FFFFFF",
        style: "outline",
        fontScale: 1,
      },
    ],
    stickerOverlays: [],
  },
  {
    id: "builtin-noir-cinematic",
    name: "Cinema Noir",
    description: "Dramatic monochrome look with slow-mo 0.5x polish for storytelling.",
    category: "story",
    soundTitle: "Late Night Piano",
    accentGradient: "from-zinc-600 via-zinc-800 to-black",
    slots: [
      { id: "nc-1", label: "Opening frame", durationSeconds: 3.0, transition: "fade" },
      { id: "nc-2", label: "Detail shot", durationSeconds: 3.0, transition: "fade" },
    ],
    filterId: "noir",
    speed: 0.5,
    brightness: -0.02,
    contrast: 1.25,
    saturation: 0.2,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [
      {
        id: "nc-txt-1",
        text: "Chapter One.",
        xPercent: 50,
        yPercent: 50,
        color: "#FFFFFF",
        style: "classic",
        fontScale: 1.15,
      },
    ],
    stickerOverlays: [],
  },
  {
    id: "builtin-cozy-holiday",
    name: "Cozy Holiday Reel",
    description: "Warm golden highlights for festive moments, gifts, and lights.",
    category: "aesthetic",
    soundTitle: "Winter Glow",
    accentGradient: "from-emerald-500 via-teal-600 to-rose-600",
    slots: [
      { id: "ch-1", label: "Lights / tree", durationSeconds: 2.2, transition: "fade" },
      { id: "ch-2", label: "Friends & family", durationSeconds: 2.2, transition: "cut" },
      { id: "ch-3", label: "Favorite gift", durationSeconds: 2.6, transition: "fade" },
    ],
    filterId: "warm",
    speed: 1,
    brightness: 0.06,
    contrast: 1.05,
    saturation: 1.15,
    rotation: 0,
    flipHorizontal: false,
    originalVolume: 1,
    textOverlays: [
      {
        id: "ch-txt-1",
        text: "Holiday season ❤️",
        xPercent: 50,
        yPercent: 20,
        color: "#FE2C55",
        style: "box",
        fontScale: 1,
      },
    ],
    stickerOverlays: [{ id: "ch-stk-1", emoji: "🎄", xPercent: 82, yPercent: 82, scale: 1.1 }],
  },
];

function cleanStr(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function clampNum(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeSpeed(raw: unknown): PlaybackSpeed {
  if (raw === 0.5 || raw === 1 || raw === 1.5 || raw === 2 || raw === 3) return raw;
  return 1;
}

function normalizeRotation(raw: unknown): 0 | 90 | 180 | 270 {
  if (raw === 0 || raw === 90 || raw === 180 || raw === 270) return raw;
  return 0;
}

function normalizeTextStyle(raw: unknown): TextOverlayStyle {
  if (raw === "classic" || raw === "box" || raw === "outline" || raw === "neon") return raw;
  return "box";
}

function normalizeTransition(raw: unknown): SlotTransition {
  if (raw === "cut" || raw === "fade" || raw === "flash" || raw === "zoom") return raw;
  return "cut";
}

function normalizeCategory(raw: unknown): TemplateCategory {
  if (
    raw === "trending" ||
    raw === "beat_sync" ||
    raw === "photo_dump" ||
    raw === "aesthetic" ||
    raw === "story" ||
    raw === "custom"
  ) {
    return raw;
  }
  return "custom";
}

export function totalTemplateDuration(template: Pick<VideoTemplate, "slots">): number {
  const sum = template.slots.reduce((acc, s) => acc + Math.max(0.6, s.durationSeconds), 0);
  return Math.round(sum * 10) / 10;
}

function makeFreshId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function normalizeVideoTemplate(raw: unknown): VideoTemplate | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const name = cleanStr(obj["name"], 60);
  if (!name) return null;

  const rawSlots = Array.isArray(obj["slots"]) ? obj["slots"] : [];
  const slots: TemplateSlot[] = [];
  for (let i = 0; i < rawSlots.length && slots.length < MAX_TEMPLATE_SLOTS; i++) {
    const slotObj = rawSlots[i];
    if (!slotObj || typeof slotObj !== "object") continue;
    const s = slotObj as Record<string, unknown>;
    slots.push({
      id: cleanStr(s["id"], 48) || `slot-${i + 1}`,
      label: cleanStr(s["label"], 36) || `Clip ${i + 1}`,
      durationSeconds: Math.round(clampNum(s["durationSeconds"], 0.6, 15, 2) * 10) / 10,
      transition: normalizeTransition(s["transition"]),
    });
  }
  if (slots.length === 0) {
    slots.push({ id: "slot-1", label: "Clip 1", durationSeconds: 3, transition: "cut" });
  }

  const rawTexts = Array.isArray(obj["textOverlays"]) ? obj["textOverlays"] : [];
  const textOverlays: VideoTextOverlay[] = [];
  for (let i = 0; i < rawTexts.length && textOverlays.length < 8; i++) {
    const tObj = rawTexts[i];
    if (!tObj || typeof tObj !== "object") continue;
    const t = tObj as Record<string, unknown>;
    const text = typeof t["text"] === "string" ? t["text"].trim().slice(0, 80) : "";
    if (!text) continue;
    textOverlays.push({
      id: cleanStr(t["id"], 48) || `txt-${i + 1}`,
      text,
      xPercent: clampNum(t["xPercent"], 8, 92, 50),
      yPercent: clampNum(t["yPercent"], 10, 90, 30),
      color: cleanStr(t["color"], 24) || "#FFFFFF",
      style: normalizeTextStyle(t["style"]),
      fontScale: clampNum(t["fontScale"], 0.75, 1.5, 1),
    });
  }

  const rawStickers = Array.isArray(obj["stickerOverlays"]) ? obj["stickerOverlays"] : [];
  const stickerOverlays: VideoStickerOverlay[] = [];
  for (let i = 0; i < rawStickers.length && stickerOverlays.length < 8; i++) {
    const sObj = rawStickers[i];
    if (!sObj || typeof sObj !== "object") continue;
    const s = sObj as Record<string, unknown>;
    const emoji = cleanStr(s["emoji"], 16);
    if (!emoji) continue;
    stickerOverlays.push({
      id: cleanStr(s["id"], 48) || `stk-${i + 1}`,
      emoji,
      xPercent: clampNum(s["xPercent"], 8, 92, 50),
      yPercent: clampNum(s["yPercent"], 10, 90, 45),
      scale: clampNum(s["scale"], 0.75, 1.6, 1),
    });
  }

  return {
    id: cleanStr(obj["id"], 64) || makeFreshId("tpl"),
    name,
    description: cleanStr(obj["description"], 140) || "Custom video edit template",
    category: normalizeCategory(obj["category"]),
    soundTitle: cleanStr(obj["soundTitle"], 60) || "Original sound",
    accentGradient:
      cleanStr(obj["accentGradient"], 80) || "from-[#fe2c55] via-rose-500 to-amber-500",
    slots,
    filterId: cleanStr(obj["filterId"], 24) || "none",
    speed: normalizeSpeed(obj["speed"]),
    brightness: clampNum(obj["brightness"], -0.3, 0.3, 0),
    contrast: clampNum(obj["contrast"], 0.7, 1.4, 1),
    saturation: clampNum(obj["saturation"], 0, 2, 1),
    rotation: normalizeRotation(obj["rotation"]),
    flipHorizontal: Boolean(obj["flipHorizontal"]),
    originalVolume: clampNum(obj["originalVolume"], 0, 1, 1),
    textOverlays,
    stickerOverlays,
    isCustom: obj["isCustom"] !== false,
    authorHandle: cleanStr(obj["authorHandle"], 40) || undefined,
    createdAt: cleanStr(obj["createdAt"], 40) || undefined,
    updatedAt: cleanStr(obj["updatedAt"], 40) || undefined,
  };
}

export function validateVideoTemplate(
  input: VideoTemplate,
): { valid: true; data: VideoTemplate } | { valid: false; error: string } {
  const normalized = normalizeVideoTemplate(input);
  if (!normalized) {
    return { valid: false, error: "Give your template a name." };
  }
  const checks: Array<[string, string]> = [
    [normalized.name, "template name"],
    [normalized.description, "template description"],
    [normalized.soundTitle, "sound title"],
  ];
  for (const slot of normalized.slots) {
    checks.push([slot.label, "clip slot label"]);
  }
  for (const txt of normalized.textOverlays) {
    checks.push([txt.text, "overlay text"]);
  }
  for (const [val, label] of checks) {
    const res = checkCustomizationTextSafety(val, label);
    if (!res.safe) {
      return { valid: false, error: res.reason ?? `Invalid ${label}` };
    }
  }
  return { valid: true, data: normalized };
}

/**
 * Apply any template's look, speed, overlays, and pacing directly onto an existing clip's
 * `VideoEditOptions`. Text and sticker IDs are cloned so editing overlays afterwards is safe.
 */
export function applyTemplateToEditOptions(
  template: VideoTemplate,
  currentDurationSeconds = 0,
): VideoEditOptions {
  const base = createDefaultEditOptions(currentDurationSeconds);
  const templateLen = totalTemplateDuration(template);
  const endSeconds =
    currentDurationSeconds > MIN_TRIM_SECONDS
      ? Math.min(currentDurationSeconds, Math.max(MIN_TRIM_SECONDS, templateLen))
      : currentDurationSeconds;

  return {
    ...base,
    startSeconds: 0,
    endSeconds: endSeconds > 0 ? endSeconds : currentDurationSeconds,
    durationSeconds: currentDurationSeconds,
    speed: template.speed,
    filterId: template.filterId,
    brightness: template.brightness,
    contrast: template.contrast,
    saturation: template.saturation,
    rotation: template.rotation,
    flipHorizontal: template.flipHorizontal,
    originalVolume: template.originalVolume,
    textOverlays: template.textOverlays.map((t, idx) => ({
      ...t,
      id: makeFreshId(`tpl-txt-${idx}`),
    })),
    stickerOverlays: template.stickerOverlays.map((s, idx) => ({
      ...s,
      id: makeFreshId(`tpl-stk-${idx}`),
    })),
  };
}

/**
 * Convert the creator's current `TikTokVideoEditor` settings into a reusable `VideoTemplate`.
 */
export function createTemplateFromEditOptions(params: {
  name: string;
  description?: string | undefined;
  category?: TemplateCategory | undefined;
  soundTitle?: string | undefined;
  slots?: TemplateSlot[] | undefined;
  options: VideoEditOptions;
  existingId?: string | undefined;
  authorHandle?: string | undefined;
}): VideoTemplate {
  const clipLen = Math.max(
    1,
    Math.min(
      15,
      Math.round(
        (params.options.endSeconds > params.options.startSeconds
          ? params.options.endSeconds - params.options.startSeconds
          : params.options.durationSeconds || 3) * 10,
      ) / 10,
    ),
  );

  const slots: TemplateSlot[] =
    params.slots && params.slots.length > 0
      ? params.slots
      : [{ id: "slot-1", label: "Main clip", durationSeconds: clipLen, transition: "cut" }];

  return {
    id: params.existingId || makeFreshId("custom-tpl"),
    name: params.name.trim() || "My Template",
    description:
      params.description?.trim() ||
      `Saved ${params.options.filterId !== "none" ? `${params.options.filterId} ` : ""}edit preset (${params.options.speed}x)`,
    category: params.category ?? "custom",
    soundTitle: params.soundTitle?.trim() || "Original sound",
    accentGradient: "from-[#fe2c55] via-pink-500 to-[#25f4ee]",
    slots,
    filterId: params.options.filterId,
    speed: params.options.speed,
    brightness: params.options.brightness,
    contrast: params.options.contrast,
    saturation: params.options.saturation,
    rotation: params.options.rotation,
    flipHorizontal: params.options.flipHorizontal,
    originalVolume: params.options.originalVolume,
    textOverlays: params.options.textOverlays.map((t) => ({ ...t })),
    stickerOverlays: params.options.stickerOverlays.map((s) => ({ ...s })),
    isCustom: true,
    authorHandle: params.authorHandle,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function localStorageKey(userId?: string | null): string {
  return `coolerup:video-templates:${userId || "guest"}`;
}

export function extractVideoTemplatesFromLinks(links: unknown): VideoTemplate[] {
  if (!links || typeof links !== "object" || Array.isArray(links)) return [];
  const raw = (links as Record<string, unknown>)[VIDEO_TEMPLATES_KEY];
  if (!Array.isArray(raw)) return [];
  const out: VideoTemplate[] = [];
  for (const item of raw) {
    const normalized = normalizeVideoTemplate(item);
    if (normalized) out.push({ ...normalized, isCustom: true });
    if (out.length >= MAX_CUSTOM_TEMPLATES) break;
  }
  return out;
}

export function loadLocalCustomTemplates(userId?: string | null): VideoTemplate[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(localStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeVideoTemplate(item))
      .filter((x): x is VideoTemplate => Boolean(x))
      .map((x) => ({ ...x, isCustom: true }))
      .slice(0, MAX_CUSTOM_TEMPLATES);
  } catch {
    return [];
  }
}

function saveLocalCustomTemplates(userId: string | null | undefined, items: VideoTemplate[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      localStorageKey(userId),
      JSON.stringify(items.slice(0, MAX_CUSTOM_TEMPLATES)),
    );
  } catch {
    /* ignore storage quota failures */
  }
}

export function mergeCustomTemplateLists(
  remote: VideoTemplate[],
  local: VideoTemplate[],
): VideoTemplate[] {
  const byId = new Map<string, VideoTemplate>();
  for (const item of local) byId.set(item.id, { ...item, isCustom: true });
  for (const item of remote) byId.set(item.id, { ...item, isCustom: true });
  return Array.from(byId.values()).slice(0, MAX_CUSTOM_TEMPLATES);
}

async function persistTemplatesToSupabase(
  userId: string,
  items: VideoTemplate[],
): Promise<{ ok: boolean; error?: string }> {
  const { data: row, error: readError } = await supabase
    .from("profiles")
    .select("links")
    .eq("id", userId)
    .maybeSingle();

  if (readError) {
    return { ok: false, error: readError.message };
  }

  const existingLinks =
    row?.links && typeof row.links === "object" && !Array.isArray(row.links)
      ? (row.links as Record<string, unknown>)
      : {};

  const nextLinks: Record<string, unknown> = {
    ...existingLinks,
    [VIDEO_TEMPLATES_KEY]: items.slice(0, MAX_CUSTOM_TEMPLATES),
  };

  const { error: updateError } = await supabase
    .from("profiles")
    .update({ links: nextLinks as never })
    .eq("id", userId);

  if (updateError) {
    return { ok: false, error: updateError.message };
  }

  refreshProfile();
  return { ok: true };
}

function broadcastTemplatesChanged(userId: string | null | undefined, items: VideoTemplate[]) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(COOLERUP_TEMPLATES_CHANGED_EVENT, {
      detail: { userId: userId ?? null, items },
    }),
  );
}

export async function saveCustomTemplate(
  userId: string | null | undefined,
  input: VideoTemplate,
  existingLinks?: unknown,
): Promise<{ ok: boolean; data?: VideoTemplate; items?: VideoTemplate[]; error?: string }> {
  const validation = validateVideoTemplate({
    ...input,
    isCustom: true,
    updatedAt: new Date().toISOString(),
  });
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  const cleanTemplate: VideoTemplate = {
    ...validation.data,
    isCustom: true,
    createdAt: validation.data.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const currentLocal = loadLocalCustomTemplates(userId);
  const currentRemote = extractVideoTemplatesFromLinks(existingLinks);
  const merged = mergeCustomTemplateLists(currentRemote, currentLocal);
  const withoutOld = merged.filter((t) => t.id !== cleanTemplate.id);
  const nextList = [cleanTemplate, ...withoutOld].slice(0, MAX_CUSTOM_TEMPLATES);

  saveLocalCustomTemplates(userId, nextList);

  if (userId) {
    const res = await persistTemplatesToSupabase(userId, nextList);
    if (!res.ok) {
      return { ok: false, error: res.error ?? "Couldn't save template" };
    }
  }

  broadcastTemplatesChanged(userId, nextList);
  return { ok: true, data: cleanTemplate, items: nextList };
}

export async function deleteCustomTemplate(
  userId: string | null | undefined,
  templateId: string,
  existingLinks?: unknown,
): Promise<{ ok: boolean; items: VideoTemplate[]; error?: string }> {
  const currentLocal = loadLocalCustomTemplates(userId);
  const currentRemote = extractVideoTemplatesFromLinks(existingLinks);
  const merged = mergeCustomTemplateLists(currentRemote, currentLocal);
  const nextList = merged.filter((t) => t.id !== templateId);

  saveLocalCustomTemplates(userId, nextList);

  if (userId) {
    const res = await persistTemplatesToSupabase(userId, nextList);
    if (!res.ok) {
      return { ok: false, items: merged, error: res.error ?? "Couldn't delete template" };
    }
  }

  broadcastTemplatesChanged(userId, nextList);
  return { ok: true, items: nextList };
}

function extensionOf(name: string, fallback = ".mp4"): string {
  const match = /\.[a-z0-9]+$/i.exec(name);
  return match ? match[0].toLowerCase() : fallback;
}

function isImageFile(file: File): boolean {
  return (
    file.type.startsWith("image/") ||
    (!file.type.startsWith("video/") && /\.(png|jpe?g|webp|gif|heic|bmp)$/i.test(file.name))
  );
}

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }
  const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error("Couldn't read clip bytes"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read clip bytes"));
    reader.readAsArrayBuffer(file);
  });
  return new Uint8Array(buf);
}

/**
 * Assemble 1 or more video/photo slot files using a `VideoTemplate` (plus any
 * live user tweaks from `optionsOverride`) into a portrait MP4 reel up to 4K / 8K.
 */
export async function assembleTemplateVideo(params: {
  template: VideoTemplate;
  slotFiles: Array<File | null>;
  optionsOverride?: VideoEditOptions | undefined;
  exportResolution?: CaptureResolutionId | undefined;
  onProgress: (progress: TrimProgress) => void;
}): Promise<File> {
  const { template, slotFiles, optionsOverride, onProgress } = params;
  const targetRes: CaptureResolutionId = params.exportResolution ?? readCaptureResolution();
  const preset = getResolutionPreset(targetRes);
  const outW = preset.portraitWidth;
  const outH = preset.portraitHeight;

  const filledEntries = template.slots
    .map((slot, idx) => ({ slot, file: slotFiles[idx] ?? null }))
    .filter((entry): entry is { slot: TemplateSlot; file: File } => entry.file !== null);

  const firstEntry = filledEntries[0];
  if (!firstEntry) {
    throw new Error("Add at least one video or photo to export this template.");
  }

  const effectiveOptions: VideoEditOptions = optionsOverride ?? {
    ...createDefaultEditOptions(totalTemplateDuration(template)),
    speed: template.speed,
    filterId: template.filterId,
    brightness: template.brightness,
    contrast: template.contrast,
    saturation: template.saturation,
    rotation: template.rotation,
    flipHorizontal: template.flipHorizontal,
    originalVolume: template.originalVolume,
    textOverlays: template.textOverlays,
    stickerOverlays: template.stickerOverlays,
  };

  // Fast path: 1 video clip -> delegate straight to `editVideoFile` so original audio stays crisp.
  if (filledEntries.length === 1 && !isImageFile(firstEntry.file)) {
    const clipDur = Math.max(MIN_TRIM_SECONDS, firstEntry.slot.durationSeconds);
    const resolvedExport =
      effectiveOptions.exportResolution && effectiveOptions.exportResolution !== "original"
        ? effectiveOptions.exportResolution
        : targetRes;
    return editVideoFile(
      firstEntry.file,
      {
        ...effectiveOptions,
        exportResolution: resolvedExport,
        startSeconds: 0,
        endSeconds: effectiveOptions.endSeconds > 0 ? effectiveOptions.endSeconds : clipDur,
        durationSeconds:
          effectiveOptions.durationSeconds > 0 ? effectiveOptions.durationSeconds : clipDur,
      },
      onProgress,
    );
  }

  let ffmpeg: FfmpegLike | null = null;
  let handler: ((e: { progress: number; time: number }) => void) | null = null;

  const stamp = Date.now();
  const inputNames: string[] = [];
  const overlayName = `tpl_ov_${stamp}.png`;
  const outName = `tpl_out_${stamp}.mp4`;
  let hasOverlay = false;

  try {
    onProgress({ percent: 0, stage: "Loading template studio" });
    ffmpeg = await loadFfmpeg();

    onProgress({ percent: 5, stage: "Preparing clips & photos" });
    const args: string[] = [];
    const filterChains: string[] = [];

    for (let i = 0; i < filledEntries.length; i++) {
      const entry = filledEntries[i];
      if (!entry) continue;
      const { slot, file } = entry;
      const dur = Math.max(0.6, slot.durationSeconds).toFixed(2);
      const isImg = isImageFile(file);
      const inName = `tpl_in_${stamp}_${i}${extensionOf(file.name, isImg ? ".jpg" : ".mp4")}`;
      inputNames.push(inName);
      const bytes = await readFileBytes(file);
      await ffmpeg.writeFile(inName, bytes);

      if (isImg) {
        args.push("-loop", "1", "-t", dur, "-i", inName);
      } else {
        args.push("-ss", "0", "-t", dur, "-i", inName);
      }

      const transitionFilters: string[] = [];
      if (slot.transition === "fade") {
        transitionFilters.push("fade=t=in:st=0:d=0.25");
      } else if (slot.transition === "flash") {
        transitionFilters.push("fade=t=in:st=0:d=0.14:c=white");
      }

      const normChain = [
        `scale=${outW}:${outH}:force_original_aspect_ratio=increase`,
        `crop=${outW}:${outH}`,
        "setsar=1",
        "fps=30",
        "format=yuv420p",
        ...transitionFilters,
      ].join(",");

      filterChains.push(`[${i}:v]${normChain}[v${i}]`);
    }

    const overlayPng = await renderOverlaysToPng(
      effectiveOptions.textOverlays,
      effectiveOptions.stickerOverlays,
      outW,
      outH,
    );
    if (overlayPng) {
      await ffmpeg.writeFile(overlayName, overlayPng);
      hasOverlay = true;
      args.push("-i", overlayName);
    }

    handler = ({ progress }) => {
      const ratio = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
      onProgress({ percent: 10 + Math.round(ratio * 85), stage: "Rendering template" });
    };
    ffmpeg.on("progress", handler);

    const concatInputs = filledEntries.map((_, i) => `[v${i}]`).join("");
    filterChains.push(`${concatInputs}concat=n=${filledEntries.length}:v=1:a=0[vcat]`);

    const styleFilters = buildFfmpegVideoFilters({
      ...effectiveOptions,
      exportResolution: "original",
    });
    if (styleFilters.length > 0) {
      filterChains.push(`[vcat]${styleFilters.join(",")}[vstyled]`);
    } else {
      filterChains.push("[vcat]null[vstyled]");
    }

    if (hasOverlay) {
      const ovIndex = filledEntries.length;
      filterChains.push(`[vstyled][${ovIndex}:v]overlay=0:0:shortest=1[vout]`);
    } else {
      filterChains.push("[vstyled]null[vout]");
    }

    args.push(
      "-filter_complex",
      filterChains.join(";"),
      "-map",
      "[vout]",
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      String(preset.crf),
      "-maxrate",
      preset.maxrate,
      "-bufsize",
      preset.bufsize,
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outName,
    );

    const code = await ffmpeg.exec(args);
    if (code !== 0) throw new Error(`Template render failed (code ${code})`);

    onProgress({ percent: 97, stage: "Finalizing reel" });
    const data = await ffmpeg.readFile(outName);
    if (typeof data === "string") throw new Error("ffmpeg returned no video data");

    const copy = new Uint8Array(data.length);
    copy.set(data);
    const slug =
      template.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "template";

    onProgress({ percent: 100, stage: "Done" });
    return new File([copy], `${slug}-template.mp4`, { type: "video/mp4" });
  } finally {
    if (ffmpeg) {
      if (handler) {
        try {
          ffmpeg.off("progress", handler);
        } catch {
          /* ignore */
        }
      }
      for (const name of inputNames) {
        await ffmpeg.deleteFile(name).catch(() => {});
      }
      if (hasOverlay) {
        await ffmpeg.deleteFile(overlayName).catch(() => {});
      }
      await ffmpeg.deleteFile(outName).catch(() => {});
    }
  }
}
