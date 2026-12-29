import {
  getNewestUpdate,
  getOldestUpdate,
  getUpdatesOldestFirst,
  type AppUpdateEntry,
} from "@/lib/appUpdates";
import type { PublicSiteStats } from "@/lib/siteStats.server";

/** Public links must never advertise a preview or alternate deployment origin. */
export const SITE_URL = "https://coolerup.lovable.app";
export const SITE_TITLE = "Coolerup — Watch Videos, Discover Creators & Share Your World";
export const SITE_DESCRIPTION =
  "Watch short videos and full-length videos, discover creators, shop user listings after reaching 100 followers, try 4K and 8K subscriptions with no payment required, enjoy music, and share your world on Coolerup.";

export function publicUrl(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new Error("Public links require an app-relative path");
  }
  return new URL(path, SITE_URL).href;
}

/** Canonical public Coolerup profile URL for sharing on Facebook, bios, and other apps. */
export function profileShareUrl(handle: string): string {
  const clean = handle.trim().replace(/^@+/, "");
  if (!clean) return publicUrl("/");
  return publicUrl(`/u/${encodeURIComponent(clean)}`);
}

export function buildInteractionStats(stats?: PublicSiteStats | null) {
  return [
    {
      "@type": "InteractionCounter",
      interactionType: "https://schema.org/ActiveAction",
      name: "People on Coolerup right now",
      userInteractionCount: stats?.activeUsersNow ?? 0,
    },
    {
      "@type": "InteractionCounter",
      interactionType: "https://schema.org/ViewAction",
      name: "Total people who have been on Coolerup",
      userInteractionCount: stats?.totalPeopleVisited ?? 0,
    },
    {
      "@type": "InteractionCounter",
      interactionType: "https://schema.org/JoinAction",
      name: "Registered creators on Coolerup",
      userInteractionCount: stats?.registeredAccounts ?? 0,
    },
  ];
}

export function buildSiteSchema(stats?: PublicSiteStats | null) {
  const oldest = getOldestUpdate();
  const newest = getNewestUpdate();

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: `${SITE_URL}/`,
        name: "Coolerup",
        description: SITE_DESCRIPTION,
        inLanguage: "en",
        datePublished: oldest.releasedAt,
        dateModified: newest.releasedAt,
      },
      {
        "@type": "WebApplication",
        "@id": `${SITE_URL}/#app`,
        name: "Coolerup",
        url: `${SITE_URL}/`,
        description: SITE_DESCRIPTION,
        applicationCategory: "SocialNetworkingApplication",
        operatingSystem: "Web, Android, iOS",
        softwareVersion: newest.version,
        datePublished: oldest.releasedAt,
        dateModified: newest.releasedAt,
        releaseNotes: `${SITE_URL}/updates`,
        mainEntityOfPage: `${SITE_URL}/updates`,
        author: { "@type": "Person", name: "Drew McLawhorn", url: `${SITE_URL}/about` },
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        interactionStatistic: buildInteractionStats(stats),
      },
    ],
  };
}

export function buildUpdatesJsonLd(
  stats?: PublicSiteStats | null,
  updates: readonly AppUpdateEntry[] = getUpdatesOldestFirst(),
) {
  const oldest = getOldestUpdate();
  const newest = getNewestUpdate();

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": `${SITE_URL}/updates#page`,
        url: `${SITE_URL}/updates`,
        name: "Coolerup Updates & Live Community Stats",
        description: `Live active users (${stats?.activeUsersNow ?? 0}), total visitors (${stats?.totalPeopleVisited ?? 0}), oldest release (${oldest.releasedAt}), and newest update (${newest.releasedAt}).`,
        datePublished: oldest.releasedAt,
        dateModified: newest.releasedAt,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        about: { "@id": `${SITE_URL}/#app` },
      },
      {
        "@type": "WebApplication",
        "@id": `${SITE_URL}/#app`,
        name: "Coolerup",
        url: `${SITE_URL}/`,
        applicationCategory: "SocialNetworkingApplication",
        operatingSystem: "Web, Android, iOS",
        softwareVersion: newest.version,
        datePublished: oldest.releasedAt,
        dateModified: newest.releasedAt,
        releaseNotes: `${SITE_URL}/updates`,
        interactionStatistic: buildInteractionStats(stats),
      },
      {
        "@type": "ItemList",
        "@id": `${SITE_URL}/updates#timeline`,
        name: "Coolerup Updates Timeline (Oldest to Newest)",
        itemListOrder: "https://schema.org/ItemListOrderAscending",
        numberOfItems: updates.length,
        itemListElement: updates.map((entry, idx) => ({
          "@type": "ListItem",
          position: idx + 1,
          url: `${SITE_URL}/updates#update-${entry.id}`,
          item: {
            "@type": "SoftwareApplication",
            name: `Coolerup v${entry.version} — ${entry.title}`,
            softwareVersion: entry.version,
            datePublished: entry.releasedAt,
            description: entry.summary,
            applicationCategory: "SocialNetworkingApplication",
            operatingSystem: "Web, Android, iOS",
            url: `${SITE_URL}/updates#update-${entry.id}`,
          },
        })),
      },
    ],
  };
}

export const SITE_SCHEMA = buildSiteSchema();
