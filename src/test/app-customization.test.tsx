import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  APP_CUSTOMIZATION_PRESETS,
  DEFAULT_APP_CUSTOMIZATION,
  applyAppCustomization,
  moveTabItem,
  normalizeAppCustomization,
  readAppCustomization,
  resetAppCustomization,
  resolveBottomNavLayout,
  resolveTopTabsConfig,
  writeAppCustomization,
} from "@/lib/appCustomization";
import { AppCustomizationStudio } from "@/components/AppCustomizationStudio";

const readSource = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("AppCustomization state, validation & layout resolution", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAppCustomization();
    document.documentElement.removeAttribute("style");
    document.getElementById("app-customization-style")?.remove();
  });

  afterEach(() => {
    resetAppCustomization();
    window.localStorage.clear();
  });

  it("normalizes invalid values, expands 3-digit hex, and guarantees at least one phone tab stays visible", () => {
    const normalized = normalizeAppCustomization({
      topTabsPosition: "diagonal" as never,
      bottomNavPosition: "left" as never,
      sidebarPosition: "top" as never,
      customAccentColor: "#abc",
      customBgColor: "not-a-color",
      fontScale: 99,
      bottomNavOrder: ["profile", "home"],
      hiddenBottomTabs: ["home", "friends", "search", "create", "inbox", "maps", "profile"],
    });

    expect(normalized.topTabsPosition).toBe("top");
    expect(normalized.bottomNavPosition).toBe("bottom");
    expect(normalized.sidebarPosition).toBe("left");
    expect(normalized.customAccentColor).toBe("#aabbcc");
    expect(normalized.customBgColor).toBe("");
    expect(normalized.fontScale).toBe(1.25);
    expect(normalized.bottomNavOrder[0]).toBe("profile");
    expect(normalized.bottomNavOrder).toHaveLength(7);
    expect(normalized.hiddenBottomTabs).not.toContain("home");
    expect(normalized.hiddenBottomTabs).toHaveLength(6);
  });

  it("persists patches with writeAppCustomization and resets cleanly", () => {
    const updated = writeAppCustomization({
      topTabsPosition: "bottom",
      bottomNavPosition: "top",
      sidebarPosition: "right",
      actionRailSide: "left",
      appTitle: "MyCoolApp",
    });

    expect(updated.topTabsPosition).toBe("bottom");
    expect(readAppCustomization().appTitle).toBe("MyCoolApp");
    expect(readAppCustomization().actionRailSide).toBe("left");

    const reset = resetAppCustomization();
    expect(reset).toEqual(DEFAULT_APP_CUSTOMIZATION);
    expect(readAppCustomization()).toEqual(DEFAULT_APP_CUSTOMIZATION);
  });

  it("moves tab items cleanly within bounds", () => {
    const list = ["home", "following", "foryou"] as const;
    expect(moveTabItem(list, "following", -1)).toEqual(["following", "home", "foryou"]);
    expect(moveTabItem(list, "following", 1)).toEqual(["home", "foryou", "following"]);
    expect(moveTabItem(list, "home", -1)).toEqual(["home", "following", "foryou"]);
    expect(moveTabItem(list, "foryou", 1)).toEqual(["home", "following", "foryou"]);
  });

  it("resolves feed bar tabs, More tabs, and hidden tabs in exact custom order", () => {
    const items = {
      home: { key: "home", label: "Home" },
      following: { key: "following", label: "Following" },
      foryou: { key: "foryou", label: "For You" },
      explore: { key: "explore", label: "Explore" },
      shop: { key: "shop", label: "Shop" },
    };

    const resolved = resolveTopTabsConfig(items, {
      topTabOrder: ["explore", "foryou", "home", "shop", "following"],
      moreTopTabs: ["shop"],
      hiddenTopTabs: ["following"],
    });

    expect(resolved.barItems.map((i) => i.key)).toEqual(["explore", "foryou", "home"]);
    expect(resolved.moreItems.map((i) => i.key)).toEqual(["shop"]);
  });

  it("computes bottom navigation order map, hidden set, and visible count", () => {
    const layout = resolveBottomNavLayout({
      bottomNavOrder: ["profile", "home", "search", "create", "inbox", "friends", "maps"],
      hiddenBottomTabs: ["maps", "friends"],
    });

    expect(layout.orderMap.profile).toBe(0);
    expect(layout.orderMap.home).toBe(1);
    expect(layout.hiddenSet.has("maps")).toBe(true);
    expect(layout.hiddenSet.has("friends")).toBe(true);
    expect(layout.visibleCount).toBe(5);
  });

  it("applies custom CSS variables, typography, radius, compact density, and readable accent contrast", () => {
    applyAppCustomization({
      ...DEFAULT_APP_CUSTOMIZATION,
      cornerStyle: "pill",
      fontStyle: "mono",
      fontScale: 1.1,
      navSurfaceStyle: "glass",
      compactSpacing: true,
      customBgColor: "#070b14",
      customSurfaceColor: "#0f172a",
      customAccentColor: "#ffffff",
      customTextColor: "#f8fafc",
    });

    const root = document.documentElement;
    expect(root.style.getPropertyValue("--radius")).toBe("1.35rem");
    expect(root.style.getPropertyValue("--font-sans")).toContain("monospace");
    expect(root.style.getPropertyValue("--background")).toBe("#070b14");
    expect(root.style.getPropertyValue("--card")).toBe("#0f172a");
    expect(root.style.getPropertyValue("--primary")).toBe("#ffffff");
    expect(root.style.getPropertyValue("--primary-foreground")).toBe("#000000");
    expect(root.dataset.navSurface).toBe("glass");
    expect(root.dataset.compact).toBe("true");
    expect(root.style.fontSize).toBe("110%");
    expect(document.getElementById("app-customization-style")?.textContent).toContain(
      "backdrop-filter",
    );
  });
});

describe("AppCustomizationStudio UI controls & live preview", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAppCustomization();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetAppCustomization();
  });

  it("updates tab positions, sidebar side, presets, and reset through interactive controls", () => {
    render(<AppCustomizationStudio />);

    const preview = screen.getByTestId("customization-live-preview");
    expect(preview.textContent).toContain("top feed tabs");
    expect(preview.textContent).toContain("bottom phone bar");
    expect(preview.textContent).toContain("left desktop sidebar");

    const feedGroup = screen.getByRole("group", { name: "Feed Tabs Bar Position" });
    fireEvent.click(within(feedGroup).getByRole("button", { name: "Bottom" }));

    const phoneGroup = screen.getByRole("group", { name: "Phone Bar Position" });
    fireEvent.click(within(phoneGroup).getByRole("button", { name: "Top" }));

    const sidebarGroup = screen.getByRole("group", { name: "Sidebar Position" });
    fireEvent.click(within(sidebarGroup).getByRole("button", { name: "Right Side" }));

    fireEvent.click(screen.getByRole("button", { name: "Place Local mode in Main Bar" }));

    expect(preview.textContent).toContain("bottom feed tabs");
    expect(preview.textContent).toContain("top phone bar");
    expect(preview.textContent).toContain("right desktop sidebar");
    expect(readAppCustomization().topTabsPosition).toBe("bottom");
    expect(readAppCustomization().bottomNavPosition).toBe("top");
    expect(readAppCustomization().sidebarPosition).toBe("right");
    expect(readAppCustomization().moreTopTabs).not.toContain("local");

    const electricPreset = APP_CUSTOMIZATION_PRESETS.find((p) => p.id === "neon-cyber")!;
    fireEvent.click(screen.getByRole("button", { name: new RegExp(electricPreset.name) }));
    expect(readAppCustomization().customAccentColor).toBe("#22d3ee");
    expect(readAppCustomization().cornerStyle).toBe("pill");

    fireEvent.click(screen.getByRole("button", { name: /Reset Everything/i }));
    expect(readAppCustomization()).toEqual(DEFAULT_APP_CUSTOMIZATION);
  });
});

describe("App-wide wiring checks", () => {
  it("integrates customization hooks across feeds, player, prefs, and settings without TDZ errors", () => {
    const indexSrc = readSource("src/routes/index.tsx");
    expect(readSource("src/lib/prefs.ts")).toContain("applyAppCustomization");
    expect(indexSrc).toContain("useAppCustomization");
    expect(indexSrc).toContain("resolveTopTabsConfig");
    expect(indexSrc).toContain("resolveBottomNavLayout");
    expect(indexSrc.indexOf("const commentsSheetOpen = useCommentsSheetOpen();")).toBeLessThan(
      indexSrc.indexOf("const hasBottomPhoneBar"),
    );
    expect(readSource("src/routes/local.tsx")).toContain("useAppCustomization");
    expect(readSource("src/components/VideoCard.tsx")).toContain("actionRailSide");
    expect(readSource("src/routes/settings.tsx")).toContain('to="/customize"');
  });
});
