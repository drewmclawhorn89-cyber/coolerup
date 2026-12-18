export type AppUpdateCategory =
  "Launch" | "Video & Live" | "Community" | "Seasonal" | "Creator Tools" | "Reliability";

export type AppUpdateEntry = {
  id: string;
  version: string;
  releasedAt: string; // YYYY-MM-DD (ISO date)
  title: string;
  summary: string;
  category: AppUpdateCategory;
  highlights: readonly string[];
};

/**
 * Authoritative release timeline for Coolerup ordered from oldest launch (Oct 1, 2026)
 * through newest updates. Used by `/updates`, `/about`, Schema.org JSON-LD, and `/sitemap.xml`.
 */
export const APP_UPDATES: readonly AppUpdateEntry[] = [
  {
    id: "v1-0-0",
    version: "1.0.0",
    releasedAt: "2026-10-01",
    title: "Coolerup 1.0 Launch",
    summary:
      "Initial public launch of Coolerup by Drew McLawhorn (@drewmclawhorn3) featuring the vertical For You short-video feed, creator profiles, follows, likes, comments, sounds, and direct messages.",
    category: "Launch",
    highlights: [
      "Vertical For You and Following short-video feeds",
      "Creator profiles, avatars, handles, likes, comments, and direct messages",
      "Original audio sounds library and short clip publishing",
    ],
  },
  {
    id: "v1-3-0",
    version: "1.3.0",
    releasedAt: "2026-10-18",
    title: "Full-Length Videos, Watch History & Live Rooms",
    summary:
      "Added long-form video uploads, YouTube watch embeds, personal Watch History controls, and peer-to-peer Live streaming rooms.",
    category: "Video & Live",
    highlights: [
      "Full-length video uploads and dedicated watch pages (/watch/:id)",
      "Peer-to-peer Live video broadcasting with live chat and virtual gifts",
      "Account Watch History playback tracking with Save Watch History toggle",
    ],
  },
  {
    id: "v1-6-0",
    version: "1.6.0",
    releasedAt: "2026-11-01",
    title: "Stories, Groups, Marketplace & Offline Mode",
    summary:
      "Introduced 24-hour Stories and Highlights, community Groups, Marketplace listings, Coolerup Kids mode, and downloadable offline videos.",
    category: "Community",
    highlights: [
      "24-hour Stories with Highlights on creator profiles and story replies",
      "Community Groups and Marketplace discovery tabs",
      "Offline video caching and downloads manager",
    ],
  },
  {
    id: "v2-0-0",
    version: "2.0.0",
    releasedAt: "2026-11-15",
    title: "Christmas Update — Music + Browser",
    summary:
      "Seasonal Christmas Update introducing Full Songs in the Music tab, the built-in Coolerup Browser powered by Chromium, Background Play, falling snow, lights, and holiday gifts.",
    category: "Seasonal",
    highlights: [
      "Full Songs in Music tab with Background Play and mini-player dock",
      "Coolerup Browser with quick search, bookmarks, and browsing history",
      "Holiday mode with Santa hat badge, falling snow, lights, and Christmas Live countdown",
    ],
  },
  {
    id: "v2-1-0",
    version: "2.1.0",
    releasedAt: "2026-12-02",
    title: "Creator Memberships, Verification & Per-Video Privacy",
    summary:
      "Added per-video private posts, owner-only Private profile tabs, follower-gated creator memberships, verification badges, and automated safety moderation.",
    category: "Community",
    highlights: [
      "Per-video privacy toggles with dedicated owner-only Private tab",
      "Creator memberships, follower thresholds, and paid full-video gates",
      "Verified badges, GIF/sticker tabs, and searchable public profile metadata",
    ],
  },
  {
    id: "v2-2-0",
    version: "2.2.0",
    releasedAt: "2026-12-12",
    title: "Facebook-Style Profile Page Add-ons",
    summary:
      "Expanded creator profiles with lockable Facebook-style page add-ons including work, education, hometown, relationship status, featured links, and profile customization.",
    category: "Creator Tools",
    highlights: [
      "Add work history, school, hometown, current city, and relationship status to profiles",
      "Dedicated Add to Your Page panel with stable, non-draggable controls",
      "Custom profile themes, cover banners, Top Friends, and bio fonts",
    ],
  },
  {
    id: "v2-3-0",
    version: "2.3.0",
    releasedAt: "2026-12-16",
    title: "TikTok-Style Video Templates & Edit Studio",
    summary:
      "Launched reusable multi-clip video templates and an integrated editing studio so creators can apply templates or build and publish their own.",
    category: "Creator Tools",
    highlights: [
      "Browse and apply built-in or creator-made multi-slot video templates",
      "Edit individual clips with trims, speed, filters, transitions, stickers, and text overlays",
      "Create and save custom reusable templates right inside Coolerup",
    ],
  },
  {
    id: "v2-4-0",
    version: "2.4.0",
    releasedAt: "2026-12-18",
    title: "Signal-Loss Resilience, Live Stats & Update Timeline",
    summary:
      "Added a 12-second signal-loss grace window across feeds, Live streams, and AI voice calls, plus Google-crawlable live active user stats, cumulative visitor counts, and this chronological updates hub.",
    category: "Reliability",
    highlights: [
      "12-second weak-signal grace window with automatic WebRTC and feed recovery",
      "Public live active visitor count and total people visited metrics",
      "Google-discoverable oldest-to-newest release history (/updates & /sitemap.xml)",
    ],
  },
];

export function getUpdatesOldestFirst(): AppUpdateEntry[] {
  return [...APP_UPDATES].sort((a, b) => a.releasedAt.localeCompare(b.releasedAt));
}

export function getUpdatesNewestFirst(): AppUpdateEntry[] {
  return [...APP_UPDATES].sort((a, b) => b.releasedAt.localeCompare(a.releasedAt));
}

export function getOldestUpdate(): AppUpdateEntry {
  const ordered = getUpdatesOldestFirst();
  return ordered[0]!;
}

export function getNewestUpdate(): AppUpdateEntry {
  const ordered = getUpdatesNewestFirst();
  return ordered[0]!;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatUpdateDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const monthName = MONTHS[monthIdx];
  if (!Number.isFinite(year) || !Number.isFinite(day) || !monthName) return isoDate;
  return `${monthName} ${day}, ${year}`;
}
