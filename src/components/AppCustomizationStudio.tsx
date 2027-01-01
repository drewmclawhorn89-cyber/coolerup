import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  LayoutGrid,
  Monitor,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Type,
  Video as VideoIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  ALL_BOTTOM_NAV_META,
  ALL_SIDEBAR_NAV_META,
  ALL_TOP_TAB_META,
  APP_CUSTOMIZATION_PRESETS,
  moveTabItem,
  useCustomizationActions,
  type ActionRailSide,
  type ActionRailSize,
  type AppCustomization,
  type BottomNavId,
  type BottomNavPosition,
  type CornerStyleId,
  type DefaultFeedTabId,
  type FontStyleId,
  type NavSurfaceStyle,
  type SidebarNavId,
  type SidebarPosition,
  type TopTabId,
  type TopTabsPosition,
  type VideoFitDefault,
} from "@/lib/appCustomization";
import { readPref, writePref } from "@/lib/prefs";
import { ThemePicker } from "@/components/ThemePicker";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";

type StudioCategory = "all" | "tabs" | "colors" | "type" | "player" | "presets";

const STUDIO_TABS: { id: StudioCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "tabs", label: "Tabs & Layout" },
  { id: "colors", label: "Colors" },
  { id: "type", label: "Fonts & Shape" },
  { id: "player", label: "Video Feed" },
  { id: "presets", label: "Presets" },
];

const QUICK_ACCENT_SWATCHES = [
  "#fe2c55",
  "#25f4ee",
  "#22d3ee",
  "#3b82f6",
  "#a855f7",
  "#10b981",
  "#f59e0b",
  "#ffffff",
];

const QUICK_BG_SWATCHES = [
  "#000000",
  "#09090b",
  "#070b14",
  "#111827",
  "#14100d",
  "#0d1b1e",
  "#1a0b1c",
];

function SegmentedChoice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="grid gap-1.5 rounded-xl border border-white/10 bg-black/40 p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
              active
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-white/70 hover:bg-white/10 hover:text-white"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function LiveLayoutMiniPreview({ custom }: { custom: AppCustomization }) {
  const bg = custom.customBgColor || "#09090b";
  const accent = custom.customAccentColor || "#fe2c55";
  const surface = custom.customSurfaceColor || "rgba(255,255,255,0.08)";
  const text = custom.customTextColor || "#ffffff";
  const radius =
    custom.cornerStyle === "sharp"
      ? "4px"
      : custom.cornerStyle === "rounded"
        ? "14px"
        : custom.cornerStyle === "pill"
          ? "18px"
          : "10px";

  const visibleTopTabs = custom.topTabOrder
    .filter((id) => !custom.hiddenTopTabs.includes(id) && !custom.moreTopTabs.includes(id))
    .slice(0, 4);
  const visibleBottomTabs = custom.bottomNavOrder.filter(
    (id) => !custom.hiddenBottomTabs.includes(id),
  );

  const feedBar =
    custom.topTabsPosition === "hidden" ? null : (
      <div
        className="flex items-center justify-center gap-2 border-white/10 px-2 py-1.5 text-[9px] font-bold"
        style={{ backgroundColor: surface, color: text }}
      >
        {visibleTopTabs.length > 0 ? (
          visibleTopTabs.map((id, i) => (
            <span
              key={id}
              style={
                i === 0
                  ? { color: accent, borderBottom: `1.5px solid ${accent}` }
                  : { opacity: 0.7 }
              }
            >
              {ALL_TOP_TAB_META.find((t) => t.id === id)?.label ?? id}
            </span>
          ))
        ) : (
          <span style={{ opacity: 0.6 }}>More</span>
        )}
      </div>
    );

  const phoneNav =
    custom.bottomNavPosition === "hidden" ? null : (
      <div
        className="flex items-center justify-around border-white/10 px-1 py-1.5 text-[8px] font-semibold"
        style={{ backgroundColor: surface, color: text }}
      >
        {visibleBottomTabs.slice(0, 7).map((id) => (
          <span
            key={id}
            className="truncate px-0.5"
            style={id === "create" ? { color: accent, fontWeight: 800 } : { opacity: 0.8 }}
          >
            {id === "create"
              ? "+"
              : custom.showBottomNavLabels
                ? (ALL_BOTTOM_NAV_META.find((b) => b.id === id)?.label ?? id)
                : "•"}
          </span>
        ))}
      </div>
    );

  return (
    <div
      data-testid="customization-live-preview"
      className="rounded-2xl border border-white/15 bg-white/[0.03] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-white/60">
            Live Layout Preview
          </p>
          <p className="text-sm font-semibold text-white">
            {custom.appTitle.trim() || "coolerup"} · {custom.topTabsPosition} feed tabs ·{" "}
            {custom.bottomNavPosition} phone bar · {custom.sidebarPosition} desktop sidebar
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-white/65">
          <Smartphone className="h-3.5 w-3.5" />
          <span>Phone &amp;</span>
          <Monitor className="h-3.5 w-3.5" />
          <span>Desktop sync live</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* Phone preview */}
        <div
          className="mx-auto flex h-56 w-full max-w-[230px] flex-col overflow-hidden border border-white/20 shadow-xl"
          style={{ backgroundColor: bg, borderRadius: radius, color: text }}
        >
          {custom.topTabsPosition === "top" && feedBar}
          {custom.bottomNavPosition === "top" && phoneNav}

          <div className="relative flex-1 bg-gradient-to-b from-white/[0.06] to-black/50 p-2.5">
            <div
              className={`absolute bottom-3 flex flex-col gap-1.5 ${
                custom.actionRailSide === "left" ? "left-2" : "right-2"
              }`}
            >
              <span
                className="h-4 w-4 rounded-full border border-white"
                style={{ backgroundColor: accent }}
              />
              <span className="h-3 w-3 rounded-full bg-white/80" />
              <span className="h-3 w-3 rounded-full bg-white/80" />
            </div>
            {custom.showCaptions && (
              <div
                className={`absolute bottom-3 max-w-[70%] space-y-1 text-[9px] ${
                  custom.actionRailSide === "left" ? "right-2 text-right" : "left-2 text-left"
                }`}
              >
                <p className="font-bold">@creator</p>
                <p className="opacity-75">Custom layout active</p>
                {custom.showSoundBar && <p className="opacity-60">♪ Original sound</p>}
              </div>
            )}
          </div>

          {custom.topTabsPosition === "bottom" && feedBar}
          {custom.bottomNavPosition === "bottom" && phoneNav}
        </div>

        {/* Desktop preview */}
        <div
          className="flex h-56 w-full overflow-hidden border border-white/20 shadow-xl"
          style={{ backgroundColor: bg, borderRadius: radius, color: text }}
        >
          {custom.sidebarPosition === "left" && (
            <div
              className="flex w-20 shrink-0 flex-col justify-between border-r border-white/10 p-2 text-[8px]"
              style={{ backgroundColor: surface }}
            >
              <span className="truncate font-bold">{custom.appTitle.trim() || "coolerup"}.</span>
              <div className="space-y-1 opacity-80">
                {custom.sidebarOrder
                  .filter((id) => !custom.hiddenSidebarItems.includes(id))
                  .slice(0, 5)
                  .map((id) => (
                    <div key={id} className="truncate">
                      {ALL_SIDEBAR_NAV_META.find((s) => s.id === id)?.label ?? id}
                    </div>
                  ))}
              </div>
              <span
                className="rounded-full py-0.5 text-center font-bold text-white"
                style={{ backgroundColor: accent }}
              >
                +
              </span>
            </div>
          )}

          <div className="flex min-w-0 flex-1 flex-col">
            {custom.topTabsPosition === "top" && feedBar}
            <div className="flex flex-1 items-center justify-center p-3">
              <div
                className="relative h-full w-24 border border-white/15 bg-black/50 p-2"
                style={{ borderRadius: radius }}
              >
                <div
                  className={`absolute bottom-2 flex flex-col gap-1 ${
                    custom.actionRailSide === "left" ? "left-1.5" : "right-1.5"
                  }`}
                >
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: accent }} />
                  <span className="h-2.5 w-2.5 rounded-full bg-white/80" />
                </div>
              </div>
            </div>
            {custom.topTabsPosition === "bottom" && feedBar}
          </div>

          {custom.sidebarPosition === "right" && (
            <div
              className="flex w-20 shrink-0 flex-col justify-between border-l border-white/10 p-2 text-[8px]"
              style={{ backgroundColor: surface }}
            >
              <span className="truncate font-bold">{custom.appTitle.trim() || "coolerup"}.</span>
              <div className="space-y-1 opacity-80">
                {custom.sidebarOrder
                  .filter((id) => !custom.hiddenSidebarItems.includes(id))
                  .slice(0, 5)
                  .map((id) => (
                    <div key={id} className="truncate">
                      {ALL_SIDEBAR_NAV_META.find((s) => s.id === id)?.label ?? id}
                    </div>
                  ))}
              </div>
              <span
                className="rounded-full py-0.5 text-center font-bold text-white"
                style={{ backgroundColor: accent }}
              >
                +
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AppCustomizationStudio({ compact = false }: { compact?: boolean }) {
  const { custom, update, reset } = useCustomizationActions();
  const [section, setSection] = useState<StudioCategory>("all");
  const [theme, setTheme] = useState(() => readPref("theme", "dark"));

  const show = (id: Exclude<StudioCategory, "all">) => section === "all" || section === id;

  const cardClass = "rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4";
  const rowClass =
    "flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5";

  const handleThemePreset = (nextTheme: string) => {
    setTheme(nextTheme);
    writePref("theme", nextTheme);
    update({
      customBgColor: "",
      customSurfaceColor: "",
      customAccentColor: "",
      customTextColor: "",
    });
    toast.success(`Theme set to ${nextTheme}`);
  };

  const toggleTopTabHidden = (id: TopTabId) => {
    update((prev) => {
      const hidden = prev.hiddenTopTabs.includes(id);
      const nextHidden = hidden
        ? prev.hiddenTopTabs.filter((x) => x !== id)
        : [...prev.hiddenTopTabs, id];
      return { hiddenTopTabs: nextHidden };
    });
  };

  const toggleTopTabInMore = (id: TopTabId) => {
    update((prev) => {
      const inMore = prev.moreTopTabs.includes(id);
      return {
        moreTopTabs: inMore ? prev.moreTopTabs.filter((x) => x !== id) : [...prev.moreTopTabs, id],
      };
    });
  };

  const toggleBottomTabHidden = (id: BottomNavId) => {
    update((prev) => {
      const currentlyHidden = prev.hiddenBottomTabs.includes(id);
      if (!currentlyHidden && prev.bottomNavOrder.length - prev.hiddenBottomTabs.length <= 1) {
        toast.error("Keep at least one tab visible or hide the entire phone bar.");
        return {};
      }
      return {
        hiddenBottomTabs: currentlyHidden
          ? prev.hiddenBottomTabs.filter((x) => x !== id)
          : [...prev.hiddenBottomTabs, id],
      };
    });
  };

  const toggleSidebarItemHidden = (id: SidebarNavId) => {
    update((prev) => {
      const hidden = prev.hiddenSidebarItems.includes(id);
      return {
        hiddenSidebarItems: hidden
          ? prev.hiddenSidebarItems.filter((x) => x !== id)
          : [...prev.hiddenSidebarItems, id],
      };
    });
  };

  const handleResetAll = () => {
    reset();
    writePref("theme", "dark");
    setTheme("dark");
    toast.success("All customizations & tab placements reset to default");
  };

  return (
    <div className="space-y-5">
      <LiveLayoutMiniPreview custom={custom} />

      {!compact && (
        <div
          role="tablist"
          aria-label="Customization categories"
          className="no-scrollbar flex gap-2 overflow-x-auto pb-1"
        >
          {STUDIO_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={section === t.id}
              onClick={() => setSection(t.id)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                section === t.id
                  ? "bg-white text-black"
                  : "border border-white/15 bg-white/[0.04] text-white/75 hover:bg-white/10 hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* 1. Curated Presets */}
      {show("presets") && (
        <section aria-label="Customization presets" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <div>
                <h2 className="text-base font-semibold text-white">
                  One-Tap Layout &amp; Style Presets
                </h2>
                <p className="text-xs text-white/60">
                  Instantly apply a curated layout or customize every control individually below.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleResetAll}
              className="gap-1.5 border-white/20 bg-white/5 text-xs text-white hover:bg-white/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Everything
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {APP_CUSTOMIZATION_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  update(preset.patch);
                  toast.success(`Applied "${preset.name}"`);
                }}
                className="flex flex-col gap-2 rounded-xl border border-white/10 bg-black/40 p-3.5 text-left transition hover:border-primary/60 hover:bg-white/[0.07]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white">{preset.name}</span>
                  <span className="flex items-center gap-1" aria-hidden>
                    {preset.swatch.map((hex) => (
                      <span
                        key={hex}
                        className="h-3.5 w-3.5 rounded-full border border-white/25"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </span>
                </div>
                <p className="text-xs text-white/60">{preset.description}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 2. Tab Placement & Ordering */}
      {show("tabs") && (
        <section aria-label="Tab placement and ordering" className="space-y-4">
          {/* Feed Tabs Bar */}
          <div className={cardClass}>
            <div className="flex items-center gap-2">
              <LayoutGrid className="h-4 w-4 text-primary" />
              <div>
                <h2 className="text-base font-semibold text-white">
                  Feed Tabs Placement &amp; Order
                </h2>
                <p className="text-xs text-white/60">
                  Move the feed tabs strip to the top, dock it at the bottom, or hide it. Promote
                  any tab out of More or reorder them in any sequence.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-white/75">
                  Feed Tabs Bar Position
                </label>
                <SegmentedChoice<TopTabsPosition>
                  label="Feed Tabs Bar Position"
                  value={custom.topTabsPosition}
                  options={[
                    { id: "top", label: "Top" },
                    { id: "bottom", label: "Bottom" },
                    { id: "hidden", label: "Hidden" },
                  ]}
                  onChange={(topTabsPosition) => update({ topTabsPosition })}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="default-feed-tab-select"
                  className="text-xs font-semibold text-white/75"
                >
                  Starting Feed Tab
                </label>
                <select
                  id="default-feed-tab-select"
                  value={custom.defaultFeedTab}
                  onChange={(e) => update({ defaultFeedTab: e.target.value as DefaultFeedTabId })}
                  className="h-[38px] w-full rounded-xl border border-white/15 bg-black/50 px-3 text-sm text-white outline-none focus:border-white/40"
                >
                  <option value="foryou">For You</option>
                  <option value="home">Home</option>
                  <option value="following">Following</option>
                  <option value="explore">Explore</option>
                  <option value="live">LIVE</option>
                  <option value="marketplace">Marketplace</option>
                  <option value="groups">Groups</option>
                  <option value="dating">Dating</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-white/50">
                Reorder, Pin to Bar, or Move to More
              </p>
              <div className="space-y-1.5">
                {custom.topTabOrder.map((id, idx) => {
                  const meta = ALL_TOP_TAB_META.find((t) => t.id === id);
                  const hidden = custom.hiddenTopTabs.includes(id);
                  const inMore = custom.moreTopTabs.includes(id);
                  return (
                    <div
                      key={id}
                      data-testid={`top-tab-row-${id}`}
                      className={`${rowClass} ${hidden ? "opacity-55" : ""}`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">
                          {meta?.label ?? id}
                        </p>
                        <p className="truncate text-[11px] text-white/55">{meta?.description}</p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleTopTabInMore(id)}
                          aria-label={`Place ${meta?.label ?? id} in ${inMore ? "Main Bar" : "More"}`}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                            inMore
                              ? "border-white/15 bg-white/5 text-white/75 hover:bg-white/15"
                              : "border-primary/50 bg-primary/20 text-white"
                          }`}
                        >
                          {inMore ? "In More" : "In Bar"}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            update((prev) => ({
                              topTabOrder: moveTabItem(prev.topTabOrder, id, -1),
                            }))
                          }
                          disabled={idx === 0}
                          aria-label={`Move ${meta?.label ?? id} up`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15 disabled:opacity-25"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            update((prev) => ({
                              topTabOrder: moveTabItem(prev.topTabOrder, id, 1),
                            }))
                          }
                          disabled={idx === custom.topTabOrder.length - 1}
                          aria-label={`Move ${meta?.label ?? id} down`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15 disabled:opacity-25"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => toggleTopTabHidden(id)}
                          aria-label={`${hidden ? "Show" : "Hide"} ${meta?.label ?? id} tab`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15"
                        >
                          {hidden ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Phone Navigation Bar */}
          <div className={cardClass}>
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-primary" />
              <div>
                <h2 className="text-base font-semibold text-white">Phone Navigation Tabs</h2>
                <p className="text-xs text-white/60">
                  Put the main mobile tabs at the bottom, dock them at the top, or reorder/hide any
                  button.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-white/75">Phone Bar Position</label>
              <SegmentedChoice<BottomNavPosition>
                label="Phone Bar Position"
                value={custom.bottomNavPosition}
                options={[
                  { id: "bottom", label: "Bottom" },
                  { id: "top", label: "Top" },
                  { id: "hidden", label: "Hidden" },
                ]}
                onChange={(bottomNavPosition) => update({ bottomNavPosition })}
              />
            </div>

            <div className={rowClass}>
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">Show Tab Text Labels</p>
                <p className="text-xs text-white/60">Hide text under icons for a cleaner bar</p>
              </div>
              <Switch
                checked={custom.showBottomNavLabels}
                onCheckedChange={(showBottomNavLabels) => update({ showBottomNavLabels })}
                aria-label="Show Tab Text Labels"
              />
            </div>

            <div className="space-y-1.5">
              {custom.bottomNavOrder.map((id, idx) => {
                const meta = ALL_BOTTOM_NAV_META.find((t) => t.id === id);
                const hidden = custom.hiddenBottomTabs.includes(id);
                return (
                  <div
                    key={id}
                    data-testid={`bottom-tab-row-${id}`}
                    className={`${rowClass} ${hidden ? "opacity-55" : ""}`}
                  >
                    <span className="truncate text-sm font-semibold text-white">
                      {meta?.label ?? id}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          update((prev) => ({
                            bottomNavOrder: moveTabItem(prev.bottomNavOrder, id, -1),
                          }))
                        }
                        disabled={idx === 0}
                        aria-label={`Move ${meta?.label ?? id} left/up`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15 disabled:opacity-25"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          update((prev) => ({
                            bottomNavOrder: moveTabItem(prev.bottomNavOrder, id, 1),
                          }))
                        }
                        disabled={idx === custom.bottomNavOrder.length - 1}
                        aria-label={`Move ${meta?.label ?? id} right/down`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15 disabled:opacity-25"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleBottomTabHidden(id)}
                        aria-label={`${hidden ? "Show" : "Hide"} ${meta?.label ?? id} phone tab`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15"
                      >
                        {hidden ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Desktop Sidebar */}
          <div className={cardClass}>
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-primary" />
              <div>
                <h2 className="text-base font-semibold text-white">Desktop Sidebar &amp; Panels</h2>
                <p className="text-xs text-white/60">
                  Move the desktop navigation sidebar to the left, right, or hide it completely.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-white/75">Sidebar Position</label>
              <SegmentedChoice<SidebarPosition>
                label="Sidebar Position"
                value={custom.sidebarPosition}
                options={[
                  { id: "left", label: "Left Side" },
                  { id: "right", label: "Right Side" },
                  { id: "hidden", label: "Hidden" },
                ]}
                onChange={(sidebarPosition) => update({ sidebarPosition })}
              />
            </div>

            <div className={rowClass}>
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">
                  Show &ldquo;Share yours&rdquo; Info Card
                </p>
                <p className="text-xs text-white/60">Right-hand desktop card beside the video</p>
              </div>
              <Switch
                checked={custom.showRightPanel}
                onCheckedChange={(showRightPanel) => update({ showRightPanel })}
                aria-label="Show right promo card"
              />
            </div>

            <div className="space-y-1.5">
              {custom.sidebarOrder.map((id, idx) => {
                const meta = ALL_SIDEBAR_NAV_META.find((s) => s.id === id);
                const hidden = custom.hiddenSidebarItems.includes(id);
                return (
                  <div key={id} className={`${rowClass} ${hidden ? "opacity-55" : ""}`}>
                    <span className="truncate text-sm font-semibold text-white">
                      {meta?.label ?? id}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          update((prev) => ({
                            sidebarOrder: moveTabItem(prev.sidebarOrder, id, -1),
                          }))
                        }
                        disabled={idx === 0}
                        aria-label={`Move ${meta?.label ?? id} sidebar item up`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15 disabled:opacity-25"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          update((prev) => ({
                            sidebarOrder: moveTabItem(prev.sidebarOrder, id, 1),
                          }))
                        }
                        disabled={idx === custom.sidebarOrder.length - 1}
                        aria-label={`Move ${meta?.label ?? id} sidebar item down`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15 disabled:opacity-25"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSidebarItemHidden(id)}
                        aria-label={`${hidden ? "Show" : "Hide"} ${meta?.label ?? id} sidebar item`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white transition hover:bg-white/15"
                      >
                        {hidden ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* 3. Colors, Themes & Surface */}
      {show("colors") && (
        <section aria-label="Colors and theme customization" className={cardClass}>
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-primary" />
            <div>
              <h2 className="text-base font-semibold text-white">
                Colors, Theme &amp; Bar Surface
              </h2>
              <p className="text-xs text-white/60">
                Choose a theme preset or dial in exact custom colors for backgrounds, accents,
                cards, and text.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-white/75">Quick Theme Presets</p>
            <ThemePicker theme={theme} changeTheme={handleThemePreset} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Custom Background */}
            <div className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="custom-bg-color" className="text-xs font-semibold text-white">
                  Custom Background
                </label>
                {custom.customBgColor && (
                  <button
                    type="button"
                    onClick={() => update({ customBgColor: "" })}
                    className="text-[11px] font-semibold text-white/60 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="custom-bg-color"
                  type="color"
                  value={custom.customBgColor || "#000000"}
                  onChange={(e) => update({ customBgColor: e.target.value })}
                  className="h-9 w-12 cursor-pointer rounded-lg border border-white/20 bg-transparent"
                />
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_BG_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Set background ${hex}`}
                      onClick={() => update({ customBgColor: hex })}
                      className={`h-6 w-6 rounded-full border ${
                        custom.customBgColor === hex
                          ? "border-white ring-2 ring-white/50"
                          : "border-white/25"
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Custom Accent */}
            <div className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="custom-accent-color" className="text-xs font-semibold text-white">
                  Custom Accent / Highlight
                </label>
                {custom.customAccentColor && (
                  <button
                    type="button"
                    onClick={() => update({ customAccentColor: "" })}
                    className="text-[11px] font-semibold text-white/60 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="custom-accent-color"
                  type="color"
                  value={custom.customAccentColor || "#fe2c55"}
                  onChange={(e) => update({ customAccentColor: e.target.value })}
                  className="h-9 w-12 cursor-pointer rounded-lg border border-white/20 bg-transparent"
                />
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Set accent ${hex}`}
                      onClick={() => update({ customAccentColor: hex })}
                      className={`h-6 w-6 rounded-full border ${
                        custom.customAccentColor === hex
                          ? "border-white ring-2 ring-white/50"
                          : "border-white/25"
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Custom Surface */}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/30 p-3">
              <div>
                <label
                  htmlFor="custom-surface-color"
                  className="block text-xs font-semibold text-white"
                >
                  Card &amp; Menu Surface
                </label>
                <span className="text-[11px] text-white/55">
                  {custom.customSurfaceColor || "Theme default"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {custom.customSurfaceColor && (
                  <button
                    type="button"
                    onClick={() => update({ customSurfaceColor: "" })}
                    className="text-[11px] font-semibold text-white/60 hover:text-white"
                  >
                    Clear
                  </button>
                )}
                <input
                  id="custom-surface-color"
                  type="color"
                  value={custom.customSurfaceColor || "#18181b"}
                  onChange={(e) => update({ customSurfaceColor: e.target.value })}
                  className="h-8 w-10 cursor-pointer rounded-lg border border-white/20 bg-transparent"
                />
              </div>
            </div>

            {/* Custom Text Color */}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/30 p-3">
              <div>
                <label
                  htmlFor="custom-text-color"
                  className="block text-xs font-semibold text-white"
                >
                  Text Color
                </label>
                <span className="text-[11px] text-white/55">
                  {custom.customTextColor || "Theme default"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {custom.customTextColor && (
                  <button
                    type="button"
                    onClick={() => update({ customTextColor: "" })}
                    className="text-[11px] font-semibold text-white/60 hover:text-white"
                  >
                    Clear
                  </button>
                )}
                <input
                  id="custom-text-color"
                  type="color"
                  value={custom.customTextColor || "#ffffff"}
                  onChange={(e) => update({ customTextColor: e.target.value })}
                  className="h-8 w-10 cursor-pointer rounded-lg border border-white/20 bg-transparent"
                />
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-white/75">Navigation Bar Surface</label>
            <SegmentedChoice<NavSurfaceStyle>
              label="Navigation Bar Surface"
              value={custom.navSurfaceStyle}
              options={[
                { id: "solid", label: "Solid Black" },
                { id: "translucent", label: "Translucent" },
                { id: "glass", label: "Frosted Glass" },
              ]}
              onChange={(navSurfaceStyle) => update({ navSurfaceStyle })}
            />
          </div>
        </section>
      )}

      {/* 4. Typography, Scale & Corners */}
      {show("type") && (
        <section aria-label="Typography and shape customization" className={cardClass}>
          <div className="flex items-center gap-2">
            <Type className="h-4 w-4 text-primary" />
            <div>
              <h2 className="text-base font-semibold text-white">
                Typography, Scale &amp; Corners
              </h2>
              <p className="text-xs text-white/60">
                Change fonts, resize text app-wide, tighten spacing, or pick sharp vs. pill corners.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-white/75">Font Style</label>
            <SegmentedChoice<FontStyleId>
              label="Font Style"
              value={custom.fontStyle}
              options={[
                { id: "default", label: "Classic" },
                { id: "modern", label: "Modern" },
                { id: "editorial", label: "Editorial" },
                { id: "rounded", label: "Rounded" },
                { id: "mono", label: "Mono" },
              ]}
              onChange={(fontStyle) => update({ fontStyle })}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-white/75">Text Size</label>
              <SegmentedChoice<string>
                label="Text Size"
                value={String(custom.fontScale)}
                options={[
                  { id: "0.9", label: "90%" },
                  { id: "1", label: "100%" },
                  { id: "1.1", label: "110%" },
                  { id: "1.2", label: "120%" },
                ]}
                onChange={(v) => update({ fontScale: Number(v) })}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-white/75">Corner Roundness</label>
              <SegmentedChoice<CornerStyleId>
                label="Corner Roundness"
                value={custom.cornerStyle}
                options={[
                  { id: "sharp", label: "Sharp" },
                  { id: "balanced", label: "Balanced" },
                  { id: "rounded", label: "Rounded" },
                  { id: "pill", label: "Pill" },
                ]}
                onChange={(cornerStyle) => update({ cornerStyle })}
              />
            </div>
          </div>

          <div className={rowClass}>
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">Compact Spacing</p>
              <p className="text-xs text-white/60">
                Tighter sidebar and navigation bar height for more content space
              </p>
            </div>
            <Switch
              checked={custom.compactSpacing}
              onCheckedChange={(compactSpacing) => update({ compactSpacing })}
              aria-label="Compact Spacing"
            />
          </div>
        </section>
      )}

      {/* 5. Video Feed & Player */}
      {show("player") && (
        <section aria-label="Video player customization" className={cardClass}>
          <div className="flex items-center gap-2">
            <VideoIcon className="h-4 w-4 text-primary" />
            <div>
              <h2 className="text-base font-semibold text-white">
                Video Feed &amp; Overlay Controls
              </h2>
              <p className="text-xs text-white/60">
                Flip the action rail for left-handed control, adjust button size, set default zoom,
                and hide any overlay elements.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-white/75">Action Rail Side</label>
              <SegmentedChoice<ActionRailSide>
                label="Action Rail Side"
                value={custom.actionRailSide}
                options={[
                  { id: "right", label: "Right" },
                  { id: "left", label: "Left" },
                ]}
                onChange={(actionRailSide) => update({ actionRailSide })}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-white/75">Button Size</label>
              <SegmentedChoice<ActionRailSize>
                label="Action Rail Button Size"
                value={custom.actionRailSize}
                options={[
                  { id: "compact", label: "Compact" },
                  { id: "normal", label: "Normal" },
                  { id: "large", label: "Large" },
                ]}
                onChange={(actionRailSize) => update({ actionRailSize })}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-white/75">Default Screen Fit</label>
              <SegmentedChoice<VideoFitDefault>
                label="Default Screen Fit"
                value={custom.defaultVideoFit}
                options={[
                  { id: "auto", label: "Auto" },
                  { id: "cover", label: "Fill" },
                  { id: "contain", label: "Fit" },
                ]}
                onChange={(defaultVideoFit) => update({ defaultVideoFit })}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className={rowClass}>
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">Show Captions &amp; Handles</p>
                <p className="text-xs text-white/60">Creator name and description over videos</p>
              </div>
              <Switch
                checked={custom.showCaptions}
                onCheckedChange={(showCaptions) => update({ showCaptions })}
                aria-label="Show Captions and Handles"
              />
            </div>

            <div className={rowClass}>
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">Show Like &amp; Comment Counts</p>
                <p className="text-xs text-white/60">Numeric counters beneath action icons</p>
              </div>
              <Switch
                checked={custom.showActionCounts}
                onCheckedChange={(showActionCounts) => update({ showActionCounts })}
                aria-label="Show Like and Comment Counts"
              />
            </div>

            <div className={rowClass}>
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">Show Sound Bar</p>
                <p className="text-xs text-white/60">Song ticker pill under captions</p>
              </div>
              <Switch
                checked={custom.showSoundBar}
                onCheckedChange={(showSoundBar) => update({ showSoundBar })}
                aria-label="Show Sound Bar"
              />
            </div>

            <div className={rowClass}>
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">Show Follow (+) Badge</p>
                <p className="text-xs text-white/60">
                  Quick follow button attached to creator avatar
                </p>
              </div>
              <Switch
                checked={custom.showFollowOnCard}
                onCheckedChange={(showFollowOnCard) => update({ showFollowOnCard })}
                aria-label="Show Follow Badge"
              />
            </div>
          </div>
        </section>
      )}

      {/* 6. Custom App Name & Tagline */}
      {(section === "all" || section === "presets") && (
        <section aria-label="Custom app branding" className={cardClass}>
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-primary" />
            <div>
              <h2 className="text-base font-semibold text-white">App Name &amp; Tagline</h2>
              <p className="text-xs text-white/60">
                Personalize the sidebar brand title and subtitle shown on this device.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="custom-app-title" className="text-xs font-semibold text-white/75">
                Custom App Name
              </label>
              <input
                id="custom-app-title"
                type="text"
                maxLength={24}
                placeholder="coolerup"
                value={custom.appTitle}
                onChange={(e) => update({ appTitle: e.target.value })}
                className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white placeholder:text-white/35 outline-none focus:border-white/40"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="custom-app-tagline" className="text-xs font-semibold text-white/75">
                Custom Tagline
              </label>
              <input
                id="custom-app-tagline"
                type="text"
                maxLength={48}
                placeholder="A LITTLE MORE YOU"
                value={custom.appTagline}
                onChange={(e) => update({ appTagline: e.target.value })}
                className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white placeholder:text-white/35 outline-none focus:border-white/40"
              />
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
