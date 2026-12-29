// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_UPDATES,
  formatUpdateDate,
  getNewestUpdate,
  getOldestUpdate,
  getUpdatesNewestFirst,
  getUpdatesOldestFirst,
} from "@/lib/appUpdates";
import { buildSiteSchema, buildUpdatesJsonLd } from "@/lib/siteIdentity";
import {
  ACTIVE_VISITOR_WINDOW_MS,
  getPublicSiteStats,
  recordServerVisitorPing,
  resetSiteStatsForTests,
} from "@/lib/siteStats.server";
import { sitemapXML } from "@/lib/sitemap";
import { routeTree } from "@/routeTree.gen";

describe("Coolerup updates timeline & Google visibility", () => {
  it("identifies the oldest (launch) update and newest update deterministically", () => {
    const oldest = getOldestUpdate();
    const newest = getNewestUpdate();
    const asc = getUpdatesOldestFirst();
    const desc = getUpdatesNewestFirst();

    expect(oldest.releasedAt).toBe("2026-10-01");
    expect(oldest.version).toBe("1.0.0");
    expect(newest.releasedAt >= oldest.releasedAt).toBe(true);
    expect(newest.id).toBe(APP_UPDATES[APP_UPDATES.length - 1]?.id);
    expect(asc[0]?.id).toBe(oldest.id);
    expect(asc[asc.length - 1]?.id).toBe(newest.id);
    expect(desc[0]?.id).toBe(newest.id);
    expect(desc[desc.length - 1]?.id).toBe(oldest.id);
    expect(formatUpdateDate("2026-10-01")).toBe("Oct 1, 2026");
  });

  it("embeds active users, total visitors, oldest date, and newest date into Schema.org JSON-LD", () => {
    const stats = {
      activeUsersNow: 18,
      totalPeopleVisited: 4250,
      registeredAccounts: 310,
      measuredAt: "2026-12-18T12:00:00.000Z",
    };

    const siteSchema = buildSiteSchema(stats);
    const appNode = siteSchema["@graph"].find((n) => n["@type"] === "WebApplication") as {
      datePublished: string;
      dateModified: string;
      releaseNotes: string;
      interactionStatistic: Array<{ name: string; userInteractionCount: number }>;
    };
    expect(appNode.datePublished).toBe(getOldestUpdate().releasedAt);
    expect(appNode.dateModified).toBe(getNewestUpdate().releasedAt);
    expect(appNode.releaseNotes).toBe("https://coolerup.lovable.app/updates");
    expect(appNode.interactionStatistic).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "People on Coolerup right now",
          userInteractionCount: 18,
        }),
        expect.objectContaining({
          name: "Total people who have been on Coolerup",
          userInteractionCount: 4250,
        }),
      ]),
    );

    const updatesSchema = buildUpdatesJsonLd(stats);
    const listNode = updatesSchema["@graph"].find((n) => n["@type"] === "ItemList") as {
      numberOfItems: number;
      itemListOrder: string;
      itemListElement: Array<{ position: number; item: { datePublished: string } }>;
    };
    expect(listNode.numberOfItems).toBe(APP_UPDATES.length);
    expect(listNode.itemListOrder).toBe("https://schema.org/ItemListOrderAscending");
    expect(listNode.itemListElement[0]?.item.datePublished).toBe(getOldestUpdate().releasedAt);
    expect(listNode.itemListElement[listNode.itemListElement.length - 1]?.item.datePublished).toBe(
      getNewestUpdate().releasedAt,
    );
  });

  it("includes /updates in sitemap XML with lastmod timestamps", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/updates");
    expect(matches.at(-1)?.routeId).toBe("/updates");

    const xml = sitemapXML("https://coolerup.lovable.app", [
      { path: "/", lastmod: getNewestUpdate().releasedAt },
      { path: "/updates", lastmod: getNewestUpdate().releasedAt },
    ]);
    expect(xml).toContain("<loc>https://coolerup.lovable.app/updates</loc>");
    expect(xml).toContain(`<lastmod>${getNewestUpdate().releasedAt}</lastmod>`);
  });

  it("renders SSR counts and oldest-to-newest updates in /updates and /about routes", () => {
    const updatesSource = readFileSync(resolve("src/routes/updates.tsx"), "utf8");
    const aboutSource = readFileSync(resolve("src/routes/about.tsx"), "utf8");

    expect(updatesSource).toContain("getPublicSiteStatsFn");
    expect(updatesSource).toContain("On the app right now");
    expect(updatesSource).toContain("Have been on the app");
    expect(updatesSource).toContain("Oldest Update");
    expect(updatesSource).toContain("Newest Update");
    expect(updatesSource).toContain("application/ld+json");

    expect(aboutSource).toContain("getPublicSiteStatsFn");
    expect(aboutSource).toContain("People on the app right now");
    expect(aboutSource).toContain("People who have been on the app");
    expect(aboutSource).toContain('to="/updates"');
  });
});

describe("Live & cumulative visitor stats tracking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T12:00:00.000Z"));
    resetSiteStatsForTests();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    resetSiteStatsForTests();
  });

  it("counts active visitors within 5 minutes and preserves cumulative total after they leave", async () => {
    const s1 = await recordServerVisitorPing({ visitorId: "visitor_alpha_1", active: true });
    expect(s1.activeUsersNow).toBe(1);
    expect(s1.totalPeopleVisited).toBe(1);

    // Same visitor heartbeating again stays 1 active and 1 total.
    const s2 = await recordServerVisitorPing({ visitorId: "visitor_alpha_1", active: true });
    expect(s2.activeUsersNow).toBe(1);
    expect(s2.totalPeopleVisited).toBe(1);

    // Second unique visitor arrives.
    const s3 = await recordServerVisitorPing({ visitorId: "visitor_beta_2", active: true });
    expect(s3.activeUsersNow).toBe(2);
    expect(s3.totalPeopleVisited).toBe(2);

    // First visitor leaves explicitly.
    const s4 = await recordServerVisitorPing({ visitorId: "visitor_alpha_1", active: false });
    expect(s4.activeUsersNow).toBe(1);
    expect(s4.totalPeopleVisited).toBe(2);

    // Second visitor times out past 5 minutes; active drops to 0, cumulative stays 2.
    vi.advanceTimersByTime(ACTIVE_VISITOR_WINDOW_MS + 1000);
    const s5 = await getPublicSiteStats();
    expect(s5.activeUsersNow).toBe(0);
    expect(s5.totalPeopleVisited).toBe(2);
  });
});
