import { useCallback, useEffect, useState } from "react";

export type TopTabId =
  | "home"
  | "following"
  | "foryou"
  | "videos"
  | "music"
  | "explore"
  | "groups"
  | "marketplace"
  | "shop"
  | "dating"
  | "browser"
  | "live"
  | "local";

export type DefaultFeedTabId =
  "home" | "following" | "foryou" | "explore" | "live" | "marketplace" | "groups" | "dating";

export type BottomNavId = "home" | "friends" | "search" | "create" | "inbox" | "maps" | "profile";

export type SidebarNavId = "foryou" | "explore" | "following" | "shop" | "inbox" | "maps";

export type TopTabsPosition = "top" | "bottom" | "hidden";
export type BottomNavPosition = "bottom" | "top" | "hidden";
export type SidebarPosition = "left" | "right" | "hidden";
export type NavSurfaceStyle = "solid" | "translucent" | "glass";
export type FontStyleId = "default" | "modern" | "editorial" | "rounded" | "mono";
export type CornerStyleId = "sharp" | "balanced" | "rounded" | "pill";
export type ActionRailSide = "right" | "left";
export type ActionRailSize = "compact" | "normal" | "large";
export type VideoFitDefault = "auto" | "cover" | "contain";

export type AppCustomization = {
  // Tab placement & order
  topTabsPosition: TopTabsPosition;
  topTabOrder: TopTabId[];
  moreTopTabs: TopTabId[];
  hiddenTopTabs: TopTabId[];
  defaultFeedTab: DefaultFeedTabId;

  bottomNavPosition: BottomNavPosition;
  bottomNavOrder: BottomNavId[];
  hiddenBottomTabs: BottomNavId[];
  showBottomNavLabels: boolean;

  sidebarPosition: SidebarPosition;
  sidebarOrder: SidebarNavId[];
  hiddenSidebarItems: SidebarNavId[];
  showRightPanel: boolean;

  // Colors & surfaces ("" = inherit theme preset)
  customBgColor: string;
  customAccentColor: string;
  customSurfaceColor: string;
  customTextColor: string;
  navSurfaceStyle: NavSurfaceStyle;

  // Typography & shape
  fontStyle: FontStyleId;
  fontScale: number;
  cornerStyle: CornerStyleId;
  compactSpacing: boolean;

  // Feed & video card controls
  actionRailSide: ActionRailSide;
  actionRailSize: ActionRailSize;
  showCaptions: boolean;
  showActionCounts: boolean;
  showSoundBar: boolean;
  showFollowOnCard: boolean;
  defaultVideoFit: VideoFitDefault;

  // Branding
  appTitle: string;
  appTagline: string;
};

export const APP_CUSTOMIZATION_STORAGE_KEY = "settings:app-customization";
export const APP_CUSTOMIZATION_EVENT = "loop-customization-changed";

export const ALL_TOP_TAB_META: { id: TopTabId; label: string; description: string }[] = [
  { id: "home", label: "Home", description: "Main curated mix" },
  { id: "following", label: "Following", description: "Creators you follow" },
  { id: "foryou", label: "For You", description: "Personalized feed" },
  { id: "videos", label: "Videos", description: "Full-length widescreen" },
  { id: "music", label: "Music", description: "Tracks & sound discovery" },
  { id: "explore", label: "Explore", description: "Trending topics & tags" },
  { id: "groups", label: "Groups", description: "Community spaces" },
  { id: "marketplace", label: "Marketplace", description: "Buy & sell items" },
  { id: "shop", label: "Shop", description: "Gifts & perks" },
  { id: "dating", label: "Dating", description: "Profiles & matches" },
  { id: "browser", label: "Browser", description: "Web links" },
  { id: "live", label: "LIVE", description: "Live broadcasts" },
  { id: "local", label: "Local mode", description: "Device-only media" },
];

export const ALL_BOTTOM_NAV_META: { id: BottomNavId; label: string; required?: boolean }[] = [
  { id: "home", label: "Home" },
  { id: "friends", label: "Friends" },
  { id: "search", label: "Search" },
  { id: "create", label: "Create (+)" },
  { id: "inbox", label: "Inbox" },
  { id: "maps", label: "Maps" },
  { id: "profile", label: "Profile" },
];

export const ALL_SIDEBAR_NAV_META: { id: SidebarNavId; label: string }[] = [
  { id: "foryou", label: "Home" },
  { id: "explore", label: "Explore" },
  { id: "following", label: "Following" },
  { id: "shop", label: "Shop" },
  { id: "inbox", label: "Inbox" },
  { id: "maps", label: "Maps" },
];

export const DEFAULT_APP_CUSTOMIZATION: AppCustomization = {
  topTabsPosition: "top",
  topTabOrder: [
    "home",
    "following",
    "foryou",
    "videos",
    "music",
    "local",
    "browser",
    "shop",
    "marketplace",
    "groups",
    "dating",
    "live",
    "explore",
  ],
  moreTopTabs: ["local", "browser", "shop", "marketplace", "groups", "dating", "live", "explore"],
  hiddenTopTabs: [],
  defaultFeedTab: "foryou",

  bottomNavPosition: "bottom",
  bottomNavOrder: ["home", "friends", "search", "create", "inbox", "maps", "profile"],
  hiddenBottomTabs: [],
  showBottomNavLabels: true,

  sidebarPosition: "left",
  sidebarOrder: ["foryou", "explore", "following", "shop", "inbox", "maps"],
  hiddenSidebarItems: [],
  showRightPanel: true,

  customBgColor: "",
  customAccentColor: "",
  customSurfaceColor: "",
  customTextColor: "",
  navSurfaceStyle: "solid",

  fontStyle: "default",
  fontScale: 1,
  cornerStyle: "balanced",
  compactSpacing: false,

  actionRailSide: "right",
  actionRailSize: "normal",
  showCaptions: true,
  showActionCounts: true,
  showSoundBar: true,
  showFollowOnCard: true,
  defaultVideoFit: "auto",

  appTitle: "",
  appTagline: "",
};

const VALID_TOP_TABS = new Set<TopTabId>(ALL_TOP_TAB_META.map((t) => t.id));
const VALID_BOTTOM_TABS = new Set<BottomNavId>(ALL_BOTTOM_NAV_META.map((t) => t.id));
const VALID_SIDEBAR_TABS = new Set<SidebarNavId>(ALL_SIDEBAR_NAV_META.map((t) => t.id));
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function sanitizeColor(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return "";
  if (trimmed.length === 4) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

function mergeOrder<T extends string>(raw: unknown, validSet: Set<T>, fallback: readonly T[]): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && validSet.has(item as T) && !seen.has(item as T)) {
        seen.add(item as T);
        out.push(item as T);
      }
    }
  }
  for (const item of fallback) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function sanitizeSubset<T extends string>(
  raw: unknown,
  validSet: Set<T>,
  fallback: readonly T[],
): T[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<T>();
  const out: T[] = [];
  for (const item of raw) {
    if (typeof item === "string" && validSet.has(item as T) && !seen.has(item as T)) {
      seen.add(item as T);
      out.push(item as T);
    }
  }
  return out;
}

export function normalizeAppCustomization(
  partial: Partial<AppCustomization> | null | undefined,
): AppCustomization {
  const p = partial ?? {};
  const topTabsPosition: TopTabsPosition =
    p.topTabsPosition === "bottom" || p.topTabsPosition === "hidden" ? p.topTabsPosition : "top";
  const bottomNavPosition: BottomNavPosition =
    p.bottomNavPosition === "top" || p.bottomNavPosition === "hidden"
      ? p.bottomNavPosition
      : "bottom";
  const sidebarPosition: SidebarPosition =
    p.sidebarPosition === "right" || p.sidebarPosition === "hidden" ? p.sidebarPosition : "left";
  const navSurfaceStyle: NavSurfaceStyle =
    p.navSurfaceStyle === "translucent" || p.navSurfaceStyle === "glass"
      ? p.navSurfaceStyle
      : "solid";
  const fontStyle: FontStyleId =
    p.fontStyle === "modern" ||
    p.fontStyle === "editorial" ||
    p.fontStyle === "rounded" ||
    p.fontStyle === "mono"
      ? p.fontStyle
      : "default";
  const fontScale =
    typeof p.fontScale === "number" && Number.isFinite(p.fontScale)
      ? Math.min(1.25, Math.max(0.85, Math.round(p.fontScale * 20) / 20))
      : 1;
  const cornerStyle: CornerStyleId =
    p.cornerStyle === "sharp" || p.cornerStyle === "rounded" || p.cornerStyle === "pill"
      ? p.cornerStyle
      : "balanced";
  const actionRailSide: ActionRailSide = p.actionRailSide === "left" ? "left" : "right";
  const actionRailSize: ActionRailSize =
    p.actionRailSize === "compact" || p.actionRailSize === "large" ? p.actionRailSize : "normal";
  const defaultVideoFit: VideoFitDefault =
    p.defaultVideoFit === "cover" || p.defaultVideoFit === "contain" ? p.defaultVideoFit : "auto";
  const defaultFeedTab: DefaultFeedTabId =
    p.defaultFeedTab === "home" ||
    p.defaultFeedTab === "following" ||
    p.defaultFeedTab === "explore" ||
    p.defaultFeedTab === "live" ||
    p.defaultFeedTab === "marketplace" ||
    p.defaultFeedTab === "groups" ||
    p.defaultFeedTab === "dating"
      ? p.defaultFeedTab
      : "foryou";

  const hiddenBottomTabs = sanitizeSubset(
    p.hiddenBottomTabs,
    VALID_BOTTOM_TABS,
    DEFAULT_APP_CUSTOMIZATION.hiddenBottomTabs,
  );
  // Guarantee at least one tab stays visible if phone bar isn't hidden
  if (hiddenBottomTabs.length >= ALL_BOTTOM_NAV_META.length) {
    hiddenBottomTabs.splice(hiddenBottomTabs.indexOf("home"), 1);
  }

  return {
    topTabsPosition,
    topTabOrder: mergeOrder(p.topTabOrder, VALID_TOP_TABS, DEFAULT_APP_CUSTOMIZATION.topTabOrder),
    moreTopTabs: sanitizeSubset(
      p.moreTopTabs,
      VALID_TOP_TABS,
      DEFAULT_APP_CUSTOMIZATION.moreTopTabs,
    ),
    hiddenTopTabs: sanitizeSubset(
      p.hiddenTopTabs,
      VALID_TOP_TABS,
      DEFAULT_APP_CUSTOMIZATION.hiddenTopTabs,
    ),
    defaultFeedTab,

    bottomNavPosition,
    bottomNavOrder: mergeOrder(
      p.bottomNavOrder,
      VALID_BOTTOM_TABS,
      DEFAULT_APP_CUSTOMIZATION.bottomNavOrder,
    ),
    hiddenBottomTabs,
    showBottomNavLabels:
      typeof p.showBottomNavLabels === "boolean"
        ? p.showBottomNavLabels
        : DEFAULT_APP_CUSTOMIZATION.showBottomNavLabels,

    sidebarPosition,
    sidebarOrder: mergeOrder(
      p.sidebarOrder,
      VALID_SIDEBAR_TABS,
      DEFAULT_APP_CUSTOMIZATION.sidebarOrder,
    ),
    hiddenSidebarItems: sanitizeSubset(
      p.hiddenSidebarItems,
      VALID_SIDEBAR_TABS,
      DEFAULT_APP_CUSTOMIZATION.hiddenSidebarItems,
    ),
    showRightPanel:
      typeof p.showRightPanel === "boolean"
        ? p.showRightPanel
        : DEFAULT_APP_CUSTOMIZATION.showRightPanel,

    customBgColor: sanitizeColor(p.customBgColor),
    customAccentColor: sanitizeColor(p.customAccentColor),
    customSurfaceColor: sanitizeColor(p.customSurfaceColor),
    customTextColor: sanitizeColor(p.customTextColor),
    navSurfaceStyle,

    fontStyle,
    fontScale,
    cornerStyle,
    compactSpacing: Boolean(p.compactSpacing),

    actionRailSide,
    actionRailSize,
    showCaptions: typeof p.showCaptions === "boolean" ? p.showCaptions : true,
    showActionCounts: typeof p.showActionCounts === "boolean" ? p.showActionCounts : true,
    showSoundBar: typeof p.showSoundBar === "boolean" ? p.showSoundBar : true,
    showFollowOnCard: typeof p.showFollowOnCard === "boolean" ? p.showFollowOnCard : true,
    defaultVideoFit,

    appTitle: typeof p.appTitle === "string" ? p.appTitle.slice(0, 24) : "",
    appTagline: typeof p.appTagline === "string" ? p.appTagline.slice(0, 48) : "",
  };
}

let cachedCustomization: AppCustomization | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (!e.key || e.key === APP_CUSTOMIZATION_STORAGE_KEY) {
      cachedCustomization = null;
      applyAppCustomization();
      window.dispatchEvent(new CustomEvent(APP_CUSTOMIZATION_EVENT));
    }
  });
}

export function readAppCustomization(): AppCustomization {
  if (cachedCustomization) return cachedCustomization;
  if (typeof window === "undefined") return DEFAULT_APP_CUSTOMIZATION;
  try {
    const raw = window.localStorage.getItem(APP_CUSTOMIZATION_STORAGE_KEY);
    if (!raw) {
      cachedCustomization = DEFAULT_APP_CUSTOMIZATION;
      return cachedCustomization;
    }
    const parsed = JSON.parse(raw) as Partial<AppCustomization>;
    cachedCustomization = normalizeAppCustomization(parsed);
    return cachedCustomization;
  } catch {
    cachedCustomization = DEFAULT_APP_CUSTOMIZATION;
    return cachedCustomization;
  }
}

export function writeAppCustomization(
  nextOrUpdater:
    | Partial<AppCustomization>
    | ((prev: AppCustomization) => Partial<AppCustomization> | AppCustomization),
): AppCustomization {
  const prev = readAppCustomization();
  const patch = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
  const merged = normalizeAppCustomization({ ...prev, ...patch });
  cachedCustomization = merged;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(APP_CUSTOMIZATION_STORAGE_KEY, JSON.stringify(merged));
    }
  } catch {
    /* ignore storage quota */
  }
  applyAppCustomization(merged);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(APP_CUSTOMIZATION_EVENT, { detail: merged }));
  }
  return merged;
}

export function resetAppCustomization(): AppCustomization {
  cachedCustomization = DEFAULT_APP_CUSTOMIZATION;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(APP_CUSTOMIZATION_STORAGE_KEY);
    }
  } catch {
    /* ignore */
  }
  applyAppCustomization(DEFAULT_APP_CUSTOMIZATION);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(APP_CUSTOMIZATION_EVENT, { detail: DEFAULT_APP_CUSTOMIZATION }),
    );
  }
  return DEFAULT_APP_CUSTOMIZATION;
}

export function useAppCustomization(): AppCustomization {
  const [state, setState] = useState<AppCustomization>(() => readAppCustomization());

  useEffect(() => {
    setState(readAppCustomization());
    const sync = () => setState(readAppCustomization());
    window.addEventListener(APP_CUSTOMIZATION_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(APP_CUSTOMIZATION_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return state;
}

export function moveTabItem<T>(list: readonly T[], item: T, delta: -1 | 1): T[] {
  const arr = [...list];
  const idx = arr.indexOf(item);
  if (idx < 0) return arr;
  const target = idx + delta;
  if (target < 0 || target >= arr.length) return arr;
  const [moved] = arr.splice(idx, 1);
  if (moved !== undefined) arr.splice(target, 0, moved);
  return arr;
}

export function resolveTopTabsConfig<T extends { key: string }>(
  allItemsByKey: Record<string, T | undefined>,
  customization: Pick<AppCustomization, "topTabOrder" | "moreTopTabs" | "hiddenTopTabs">,
): { barItems: T[]; moreItems: T[] } {
  const hidden = new Set<string>(customization.hiddenTopTabs);
  const inMore = new Set<string>(customization.moreTopTabs);
  const barItems: T[] = [];
  const moreItems: T[] = [];
  const seen = new Set<string>();

  for (const key of customization.topTabOrder) {
    seen.add(key);
    const item = allItemsByKey[key];
    if (!item || hidden.has(key)) continue;
    if (inMore.has(key)) moreItems.push(item);
    else barItems.push(item);
  }

  for (const [key, item] of Object.entries(allItemsByKey)) {
    if (!item || seen.has(key) || hidden.has(key)) continue;
    if (inMore.has(key)) moreItems.push(item);
    else barItems.push(item);
  }

  return { barItems, moreItems };
}

export function resolveBottomNavLayout(
  customization: Pick<AppCustomization, "bottomNavOrder" | "hiddenBottomTabs">,
): {
  orderMap: Record<BottomNavId, number>;
  hiddenSet: Set<BottomNavId>;
  visibleCount: number;
} {
  const hiddenSet = new Set<BottomNavId>(customization.hiddenBottomTabs);
  const orderMap = {} as Record<BottomNavId, number>;
  let visibleCount = 0;

  customization.bottomNavOrder.forEach((id, idx) => {
    orderMap[id] = idx;
    if (!hiddenSet.has(id)) visibleCount += 1;
  });

  for (const meta of ALL_BOTTOM_NAV_META) {
    if (orderMap[meta.id] === undefined) {
      orderMap[meta.id] = 99;
      if (!hiddenSet.has(meta.id)) visibleCount += 1;
    }
  }

  return {
    orderMap,
    hiddenSet,
    visibleCount: Math.max(1, visibleCount),
  };
}

function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return 0;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

const FONT_STACKS: Record<FontStyleId, { sans: string; display: string }> = {
  default: {
    sans: '"Manrope", system-ui, sans-serif',
    display: '"Archivo Black", system-ui, sans-serif',
  },
  modern: {
    sans: 'ui-sans-serif, "Inter", system-ui, -apple-system, sans-serif',
    display: 'ui-sans-serif, "Inter", system-ui, sans-serif',
  },
  editorial: {
    sans: 'Georgia, "Times New Roman", serif',
    display: 'Georgia, "Playfair Display", serif',
  },
  rounded: {
    sans: '"Nunito", "Quicksand", ui-rounded, system-ui, sans-serif',
    display: '"Fredoka", ui-rounded, system-ui, sans-serif',
  },
  mono: {
    sans: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
    display: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
  },
};

const CORNER_RADII: Record<CornerStyleId, string> = {
  sharp: "0.25rem",
  balanced: "0.625rem",
  rounded: "1rem",
  pill: "1.35rem",
};

export function applyAppCustomization(c: AppCustomization = readAppCustomization()): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;

  // Radius
  root.style.setProperty("--radius", CORNER_RADII[c.cornerStyle] ?? "0.625rem");

  // Typography & Scale
  const fonts = FONT_STACKS[c.fontStyle] ?? FONT_STACKS.default;
  root.style.setProperty("--font-sans", fonts.sans);
  root.style.setProperty("--font-display", fonts.display);

  let largeText = false;
  try {
    largeText = window.localStorage.getItem("settings:large-text") === "true";
  } catch {
    /* ignore */
  }
  const combinedScale = c.fontScale * (largeText ? 1.18 : 1);
  root.style.fontSize =
    Math.abs(combinedScale - 1) > 0.01 ? `${Math.round(combinedScale * 100)}%` : "";

  // Custom colors
  if (c.customBgColor) {
    root.style.setProperty("--background", c.customBgColor);
    root.style.setProperty("--sidebar", c.customSurfaceColor || c.customBgColor);
    root.style.backgroundColor = c.customBgColor;
    if (document.body) document.body.style.backgroundColor = c.customBgColor;
  }
  if (c.customSurfaceColor) {
    root.style.setProperty("--card", c.customSurfaceColor);
    root.style.setProperty("--popover", c.customSurfaceColor);
  }
  if (c.customAccentColor) {
    root.style.setProperty("--primary", c.customAccentColor);
    root.style.setProperty(
      "--primary-foreground",
      hexLuminance(c.customAccentColor) > 0.58 ? "#000000" : "#ffffff",
    );
    root.style.setProperty("--ring", c.customAccentColor);
  }
  if (c.customTextColor) {
    root.style.setProperty("--foreground", c.customTextColor);
    root.style.setProperty("--card-foreground", c.customTextColor);
    root.style.setProperty("--popover-foreground", c.customTextColor);
    root.style.setProperty("--sidebar-foreground", c.customTextColor);
  }

  // Attributes & style tag for surface glass/translucent and compact layout
  root.dataset.navSurface = c.navSurfaceStyle;
  root.dataset.compact = c.compactSpacing ? "true" : "false";
  root.dataset.fontStyle = c.fontStyle;
  root.dataset.cornerStyle = c.cornerStyle;

  let style = document.getElementById("app-customization-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "app-customization-style";
    document.head.appendChild(style);
  }
  style.textContent = [
    `body { font-family: ${fonts.sans}; }`,
    c.navSurfaceStyle === "glass"
      ? `.mobile-bottom-nav { background: rgba(12, 12, 15, 0.58) !important; backdrop-filter: blur(20px) saturate(160%); -webkit-backdrop-filter: blur(20px) saturate(160%); }`
      : c.navSurfaceStyle === "translucent"
        ? `.mobile-bottom-nav { background: rgba(0, 0, 0, 0.78) !important; backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); }`
        : "",
    c.compactSpacing
      ? `aside { padding: 0.9rem !important; gap: 0.75rem !important; } .mobile-bottom-nav button, .mobile-bottom-nav a { height: 3rem !important; }`
      : "",
    c.customTextColor ? `body { color: ${c.customTextColor}; }` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export type CustomizationPreset = {
  id: string;
  name: string;
  description: string;
  swatch: [string, string, string];
  patch: Partial<AppCustomization>;
};

export const APP_CUSTOMIZATION_PRESETS: CustomizationPreset[] = [
  {
    id: "classic",
    name: "Classic Default",
    description: "Standard Coolerup bars, spacing & palette",
    swatch: ["#000000", "#fe2c55", "#18181b"],
    patch: { ...DEFAULT_APP_CUSTOMIZATION },
  },
  {
    id: "one-handed",
    name: "One-Handed Bottom",
    description: "All feed & nav tabs docked at the bottom for easy thumb reach",
    swatch: ["#09090b", "#fe2c55", "#27272a"],
    patch: {
      topTabsPosition: "bottom",
      bottomNavPosition: "bottom",
      navSurfaceStyle: "glass",
      cornerStyle: "rounded",
      actionRailSize: "compact",
      showBottomNavLabels: true,
    },
  },
  {
    id: "left-handed",
    name: "Left-Handed Creator",
    description: "Action buttons on the left rail & desktop sidebar on the right",
    swatch: ["#09090b", "#38bdf8", "#18181b"],
    patch: {
      actionRailSide: "left",
      sidebarPosition: "right",
      topTabsPosition: "top",
      bottomNavPosition: "bottom",
      cornerStyle: "balanced",
    },
  },
  {
    id: "minimal-cinema",
    name: "Minimal Cinema",
    description: "Clean edge-to-edge player with hidden overlays & glass bars",
    swatch: ["#000000", "#ffffff", "#111111"],
    patch: {
      navSurfaceStyle: "glass",
      showCaptions: false,
      showActionCounts: false,
      showSoundBar: false,
      showBottomNavLabels: false,
      showRightPanel: false,
      defaultVideoFit: "cover",
    },
  },
  {
    id: "neon-cyber",
    name: "Electric Midnight",
    description: "Deep midnight slate, electric cyan accent, pill corners",
    swatch: ["#070b14", "#22d3ee", "#0f172a"],
    patch: {
      customBgColor: "#070b14",
      customSurfaceColor: "#0f172a",
      customAccentColor: "#22d3ee",
      customTextColor: "#f8fafc",
      navSurfaceStyle: "glass",
      fontStyle: "modern",
      cornerStyle: "pill",
    },
  },
  {
    id: "warm-editorial",
    name: "Warm Editorial",
    description: "Espresso surface, warm amber accent & serif typography",
    swatch: ["#14100d", "#f59e0b", "#211914"],
    patch: {
      customBgColor: "#14100d",
      customSurfaceColor: "#211914",
      customAccentColor: "#f59e0b",
      customTextColor: "#fef3c7",
      fontStyle: "editorial",
      cornerStyle: "rounded",
      navSurfaceStyle: "translucent",
    },
  },
];

export function useCustomizationActions() {
  const custom = useAppCustomization();
  const update = useCallback(
    (
      next:
        | Partial<AppCustomization>
        | ((prev: AppCustomization) => Partial<AppCustomization> | AppCustomization),
    ) => writeAppCustomization(next),
    [],
  );
  const reset = useCallback(() => resetAppCustomization(), []);
  return { custom, update, reset };
}
