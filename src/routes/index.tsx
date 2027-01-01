import { buildSiteSchema, SITE_TITLE, SITE_DESCRIPTION, publicUrl } from "@/lib/siteIdentity";
import { getPublicSiteStatsFn } from "@/lib/siteStats.functions";
import type { PublicSiteStats } from "@/lib/siteStats.server";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Compass,
  ChevronDown,
  Download,
  Ellipsis,
  Facebook,
  Gift,
  Globe,
  Heart,
  Home,
  LogOut,
  MessageCircle,
  MapPin,
  Music,
  Play,
  Plus,
  Radio,
  Search,
  Settings,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  User,
  Users,
  Video as VideoIcon,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProfileBannerBackdrop } from "@/components/ProfileCover";
import { UserAvatar } from "@/components/UserAvatar";
import { VideoCard } from "@/components/VideoCard";
import { SantaHat } from "@/components/SantaHat";
import { ChristmasLights } from "@/components/ChristmasLights";
import { ChristmasCountdown } from "@/components/ChristmasCountdown";
import { NewYearsCountdown } from "@/components/NewYearsCountdown";
import { LiveNowList } from "@/components/LiveNowList";
import { useLiveDirectory, type LiveHost } from "@/lib/liveDirectory";
import { goLiveGateMessage, useGoLiveEligibility } from "@/lib/liveEligibility";
import { OnboardingBanner, useOnboardingGuard } from "@/components/OnboardingBanner";
import { useChristmasMode } from "@/lib/christmas";
import { isChristmasTestOwner } from "@/lib/christmas-test";
import { isChristmasBannerVisible, useChristmasLiveClock } from "@/lib/christmasLive";
import { isNewYearsBannerVisible } from "@/lib/newYears";
import { useChristmasCodesSeason } from "@/lib/christmas-codes";
import { matchesKeyword, readBool } from "@/lib/prefs";
import { SHOW_MATURE_PREF } from "@/lib/matureVideos";
import { useLocalModeAvailable } from "@/lib/localModeSunset";
import {
  readAppCustomization,
  resolveBottomNavLayout,
  resolveTopTabsConfig,
  useAppCustomization,
  type TopTabsPosition,
} from "@/lib/appCustomization";
// Heavy, interaction-only surfaces are split out so the initial feed bundle stays small.
const UploadDialog = lazy(() =>
  import("@/components/UploadDialog").then((m) => ({ default: m.UploadDialog })),
);
const SubscriptionsPanel = lazy(() =>
  import("@/components/SubscriptionsPanel").then((m) => ({ default: m.SubscriptionsPanel })),
);
const ShopPanel = lazy(() =>
  import("@/components/ShopPanel").then((m) => ({ default: m.ShopPanel })),
);
const Marketplace = lazy(() =>
  import("@/components/Marketplace").then((m) => ({ default: m.Marketplace })),
);
const GroupsPanel = lazy(() =>
  import("@/components/GroupsPanel").then((m) => ({ default: m.GroupsPanel })),
);
const DatingPanel = lazy(() =>
  import("@/components/DatingPanel").then((m) => ({ default: m.DatingPanel })),
);
// Facebook runs through Coolerup's own proxy, so its feed, Watch and Reels all
// play inside the tab instead of bouncing out to another app.
const FacebookPanel = lazy(() =>
  import("@/components/FacebookPanel").then((m) => ({ default: m.FacebookPanel })),
);
const ChristmasCodesPanel = lazy(() =>
  import("@/components/ChristmasCodesPanel").then((m) => ({ default: m.ChristmasCodesPanel })),
);
const LiveStreamDialog = lazy(() =>
  import("@/components/LiveStreamDialog").then((m) => ({ default: m.LiveStreamDialog })),
);
const RecordDialog = lazy(() =>
  import("@/components/RecordDialog").then((m) => ({ default: m.RecordDialog })),
);
const PhotoDialog = lazy(() =>
  import("@/components/PhotoDialog").then((m) => ({ default: m.PhotoDialog })),
);
const StoryCreatorDialog = lazy(() =>
  import("@/components/StoryCreatorDialog").then((m) => ({ default: m.StoryCreatorDialog })),
);
const TikTokTemplateStudio = lazy(() =>
  import("@/components/TikTokTemplateStudio").then((m) => ({ default: m.TikTokTemplateStudio })),
);
import { StoriesTray } from "@/components/StoriesTray";
import {
  fetchMyLikes,
  fetchRepostsByHandles,
  fetchVideoCounts,
  fetchVideos,
  fetchVideosByHandles,
  isVideoInFeedOrder,
  parseCaption,
  prewarmVideoUrls,
  resetFeedOrder,
  type Video,
} from "@/lib/loop";
import { listSaved, onOfflineChange } from "@/lib/offline";
import { readFeedCache, shuffleCachedFeed, writeFeedCache } from "@/lib/feed-cache";
import {
  feedPageSize,
  isLiteMode,
  useLowDataMode,
  useNetwork,
  useSignalStatus,
} from "@/lib/network";
import { preloadModeFor } from "@/lib/feedPaging";
import { FeedLoadingSpinner } from "@/components/FeedLoadingSpinner";
import { useCompressedThumbnail } from "@/lib/thumbnailCache";
import { InboxSkeleton, ListRowSkeleton, PanelSkeleton } from "@/components/Skeletons";
import { isBannedAuthor, useBannedHandles, useBlocked } from "@/lib/safety";
import { fetchRepostAttribution, REPOST_EVENT } from "@/lib/reposts";
import { useAuth } from "@/hooks/useAuth";
import { mutualFriendHandles } from "@/lib/profileFriendship";
import { useViewerIsUk } from "@/lib/countryTestMode";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { InboxNotificationCard } from "@/components/InboxNotificationCard";
import {
  hydrateNotificationActors,
  hydrateNotificationVideos,
  parseCommentNotification,
  parseFollowHandle,
  type HighlightCommentTarget,
  type InboxActor,
  type NotificationRow,
} from "@/lib/inboxNotifications";
import {
  fetchPendingFollowRequests,
  FOLLOW_REQUESTS_CHANGED_EVENT,
  respondToFollowRequest,
  type FollowRequestRow,
} from "@/lib/privateAccount";
import { useCommentsSheetOpen } from "@/lib/commentsOverlay";
import { usePlanEntitlementSync } from "@/lib/subscriptions";

export const Route = createFileRoute("/")({
  staticData: { sitemap: true },
  staleTime: 60_000,
  loader: async () => {
    try {
      return await Promise.race<PublicSiteStats | null>([
        getPublicSiteStatsFn(),
        new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
    } catch {
      return null;
    }
  },
  head: () => ({
    meta: [
      { title: SITE_TITLE },
      { name: "description", content: SITE_DESCRIPTION },
      { name: "author", content: "Drew McLawhorn" },
      { name: "robots", content: "index, follow, max-image-preview:large" },
      { property: "og:title", content: SITE_TITLE },
      { property: "og:description", content: SITE_DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:url", content: publicUrl("/") },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: SITE_TITLE },
      { name: "twitter:description", content: SITE_DESCRIPTION },
    ],
    links: [{ rel: "canonical", href: publicUrl("/") }],
  }),
  component: Index,
});

type Tab =
  | "foryou"
  | "explore"
  | "following"
  | "friends"
  | "liked"
  | "saved"
  | "inbox"
  | "subscriptions"
  | "shop";
type FeedTab =
  | "home"
  | "following"
  | "foryou"
  | "explore"
  | "marketplace"
  | "groups"
  | "dating"
  | "facebook"
  | "live"
  | "codes";
type NotificationFilter = "all" | "unread";

// One entry in the home-menu "top tabs" strip.
type TopTabItem = {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  active: boolean;
  /** When set, this tab opens a menu of these tabs instead. */
  children?: TopTabItem[];
};

type TopTabsCtx = {
  items: TopTabItem[];
  christmas: boolean;
  position?: TopTabsPosition;
  onSearch: () => void;
  onLive?: () => void;
};

function LiveTvIcon({ active }: { active?: boolean }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={`size-[26px] ${active ? "text-[#fe2c55]" : "text-white"}`}
    >
      <path
        d="M9.5 4.5L13.5 8.5M18.5 4.5L14.5 8.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <rect x="3.5" y="8.5" width="21" height="15" rx="4" stroke="currentColor" strokeWidth="2" />
      <text
        x="14"
        y="18.2"
        textAnchor="middle"
        fill="currentColor"
        fontSize="7.4"
        fontWeight="800"
        letterSpacing="0.4"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        LIVE
      </text>
    </svg>
  );
}

function HomeNavIcon({ active }: { active: boolean }) {
  if (active) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[22px] w-[22px]">
        <path
          d="M12 2.8c-.45 0-.9.16-1.26.47L3.4 9.54A1.75 1.75 0 0 0 2.8 10.87V19.5A1.75 1.75 0 0 0 4.55 21.25H9.6c.41 0 .75-.34.75-.75v-4.9c0-.41.34-.75.75-.75h1.8c.41 0 .75.34.75.75v4.9c0 .41.34.75.75.75h5.05a1.75 1.75 0 0 0 1.75-1.75v-8.63c0-.51-.22-1-.6-1.33l-7.34-6.27A1.95 1.95 0 0 0 12 2.8Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  return <Home className="h-[22px] w-[22px]" />;
}

function InboxNavIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-[22px] w-[22px]">
      <path
        d="M5 4.25h14A2.75 2.75 0 0 1 21.75 7v8.5A2.75 2.75 0 0 1 19 18.25H9.8l-4.05 2.95c-.55.4-1.3.01-1.3-.67v-2.3A2.75 2.75 0 0 1 2.25 15.5V7A2.75 2.75 0 0 1 5 4.25Z"
        fill={active ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 11.25h7"
        stroke={active ? "#000000" : "currentColor"}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

// The top-tabs bar lives at module scope on purpose. When it was declared inside
// `Index` it got a brand-new component identity on every render, so React tore
// the strip down and rebuilt it — resetting its horizontal scroll position to 0
// on every state change. That made the arrow buttons look dead: they scrolled,
// then the strip remounted and snapped back. Keeping it stable fixes that.
function TopTabs({ className = "", ctx }: { className?: string; ctx: TopTabsCtx }) {
  const { items, christmas, position = "top", onSearch, onLive } = ctx;
  const stripRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [ends, setEnds] = useState({ atStart: true, atEnd: false });

  const measure = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const max = strip.scrollWidth - strip.clientWidth;
    const atStart = strip.scrollLeft <= 2;
    const atEnd = strip.scrollLeft >= max - 2;
    setEnds((prev) =>
      prev.atStart === atStart && prev.atEnd === atEnd ? prev : { atStart, atEnd },
    );
  }, []);

  // Re-measure on mount, on resize, and whenever the tab list changes.
  useEffect(() => {
    measure();
    const strip = stripRef.current;
    if (!strip || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [measure, items.length]);

  // Scroll one whole tab per arrow press. Pixel deltas used to fight the strip
  // and land between tabs; stepping tab-to-tab is predictable and always reaches
  // the end.
  const step = (direction: "left" | "right") => {
    const strip = stripRef.current;
    if (!strip) return;
    const stripRect = strip.getBoundingClientRect();
    const positions = btnRefs.current
      .map((btn) => {
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        return { left: r.left - stripRect.left + strip.scrollLeft, width: r.width };
      })
      .filter((p): p is { left: number; width: number } => p !== null);
    if (positions.length === 0) return;

    const viewLeft = strip.scrollLeft;
    // The tab currently sitting at the left edge.
    let current = 0;
    for (let i = 0; i < positions.length; i += 1) {
      if ((positions[i]?.left ?? Infinity) <= viewLeft + 8) current = i;
    }

    const targetIndex = direction === "right" ? current + 1 : current - 1;
    if (targetIndex < 0) {
      strip.scrollTo({ left: 0, behavior: "smooth" });
      return;
    }
    if (targetIndex >= positions.length) {
      strip.scrollTo({ left: strip.scrollWidth, behavior: "smooth" });
      return;
    }
    const target = positions[targetIndex];
    if (!target) return;
    strip.scrollTo({ left: Math.max(0, target.left - 4), behavior: "smooth" });
  };

  // Keep the active tab in view when the selection changes.
  const activeIndex = items.findIndex((item) => item.active);
  useEffect(() => {
    const strip = stripRef.current;
    const btn = activeIndex >= 0 ? btnRefs.current[activeIndex] : null;
    if (!strip || !btn) return;
    const stripRect = strip.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const fullyVisible = btnRect.left >= stripRect.left - 1 && btnRect.right <= stripRect.right + 1;
    if (fullyVisible) return;
    const start = btnRect.left - stripRect.left + strip.scrollLeft;
    const target = start - (strip.clientWidth - btnRect.width) / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
  }, [activeIndex, items.length]);

  const arrowClass =
    "flex h-6 w-5 shrink-0 items-center justify-center rounded-full text-white/75 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] transition hover:text-white disabled:pointer-events-none disabled:opacity-20";
  const mask = ends.atEnd
    ? undefined
    : "linear-gradient(to right, black 0, black calc(100% - 20px), transparent 100%)";

  if (position === "hidden") return null;

  return (
    <div className={`${className} ${christmas ? "christmas-tabs" : ""}`}>
      {christmas && position === "top" && <ChristmasLights />}
      {onLive && (
        <button
          type="button"
          onClick={onLive}
          aria-label="Watch LIVE"
          title="LIVE"
          className="mr-0.5 flex h-8 w-8 shrink-0 items-center justify-center drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] transition hover:opacity-80"
        >
          <LiveTvIcon
            active={items.some((item) =>
              item.children?.some((child) => child.key === "live" && child.active),
            )}
          />
        </button>
      )}
      <button
        type="button"
        onClick={() => step("left")}
        disabled={ends.atStart}
        aria-label="Show earlier tabs"
        className={arrowClass}
      >
        <ChevronLeft className="size-4" />
      </button>
      <div
        ref={stripRef}
        onScroll={measure}
        style={{ maskImage: mask, WebkitMaskImage: mask }}
        className="no-scrollbar flex min-w-0 flex-1 items-center gap-3.5 overflow-x-auto px-1 touch-pan-x"
      >
        {items.map((item, index) =>
          item.children ? (
            <DropdownMenu key={item.key}>
              <DropdownMenuTrigger asChild>
                <button
                  ref={(node) => {
                    btnRefs.current[index] = node;
                  }}
                  type="button"
                  aria-current={item.active ? "page" : undefined}
                  className={`relative flex shrink-0 items-center gap-1 whitespace-nowrap border-b-0 py-1.5 text-[15px] [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] transition-colors md:border-b-2 md:py-1 md:text-[13px] md:[text-shadow:none] ${
                    item.active
                      ? "border-white font-bold text-white"
                      : "border-transparent font-medium text-white/70 hover:text-white"
                  }`}
                >
                  {item.icon}
                  {item.children.find((c) => c.active)?.label ?? item.label}
                  <ChevronDown className="size-3.5" />
                  {item.active && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-0.5 left-1/2 h-[2.5px] w-7 -translate-x-1/2 rounded-full bg-white md:hidden"
                    />
                  )}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                {item.children.map((child) => (
                  <DropdownMenuItem
                    key={child.key}
                    onSelect={child.onClick}
                    className={child.active ? "font-bold" : ""}
                  >
                    {child.icon}
                    {child.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <button
              key={item.key}
              ref={(node) => {
                btnRefs.current[index] = node;
              }}
              type="button"
              onClick={item.onClick}
              aria-current={item.active ? "page" : undefined}
              className={`relative flex shrink-0 items-center gap-1 whitespace-nowrap border-b-0 py-1.5 text-[15px] [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] transition-colors md:border-b-2 md:py-1 md:text-[13px] md:[text-shadow:none] ${
                item.active
                  ? "border-white font-bold text-white"
                  : "border-transparent font-medium text-white/70 hover:text-white"
              }`}
            >
              {item.icon}
              {item.label}
              {item.active && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-0.5 left-1/2 h-[2.5px] w-7 -translate-x-1/2 rounded-full bg-white md:hidden"
                />
              )}
            </button>
          ),
        )}
      </div>
      <button
        type="button"
        onClick={() => step("right")}
        disabled={ends.atEnd}
        aria-label="Show later tabs"
        className={arrowClass}
      >
        <ChevronRight className="size-4" />
      </button>
      {/* Search stays beside the tabs on phones without overlapping them. */}
      <div className="ml-0.5 flex shrink-0 items-center gap-1 md:hidden">
        <button
          type="button"
          aria-label="Search videos"
          onClick={onSearch}
          className="flex h-8 w-8 items-center justify-center text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] transition hover:opacity-80"
        >
          <Search className="size-[22px] stroke-[2.25]" />
        </button>
      </div>
    </div>
  );
}

/** How many notifications to fetch per page in Inbox (with unlimited pagination). */
const INBOX_PAGE_SIZE = 50;

/** How long a feed request may stay pending before we show the retry state. */
const FEED_LOAD_TIMEOUT_MS = 20_000;

const NAV: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: "foryou", label: "Home", icon: Home },
  { id: "explore", label: "Explore", icon: Users },
  { id: "following", label: "Following", icon: Users },
  { id: "shop", label: "Shop", icon: ShoppingBag },
  { id: "inbox", label: "Inbox", icon: Bell },
];

const HEADERS: Record<Tab, [string, string]> = {
  foryou: ["For You", "A fresh perspective with every scroll"],
  explore: ["Explore", "Most loved right now"],
  following: ["Following", "Creators you keep coming back to"],
  friends: ["Friends", "Videos from people you're friends with"],
  liked: ["Liked", "Everything you've hearted"],
  saved: ["Offline", "Watch anytime, even without a connection"],
  inbox: ["Inbox", "All your notifications"],
  subscriptions: ["Subscriptions", "Paid plans and perks"],
  shop: ["Shop", "Coolerup subscription gift cards & profile unlocks"],
};

function Index() {
  const homeSiteStats = Route.useLoaderData() as PublicSiteStats | null;
  const homeJsonLd = useMemo(
    () => (homeSiteStats ? JSON.stringify(buildSiteSchema(homeSiteStats)) : null),
    [homeSiteStats],
  );
  const auth = useAuth();
  usePlanEntitlementSync(auth.handle);
  const navigate = useNavigate();
  const me = auth.handle;
  const net = useNetwork();
  const lowData = useLowDataMode();
  const lite = isLiteMode(net);
  const avatarThumb = useCompressedThumbnail(auth.avatar, { maxDim: 120 });
  // Incomplete accounts can still browse, but posting/liking opens a modal.
  const guardOnboarding = useOnboardingGuard();
  const showOnboardingBanner =
    !!auth.user && auth.onboarding.ready && auth.onboarding.needsOnboarding;
  // Nov 15 2026 -> Jan 1 2027 only. False today (Nov 1 2026), true on its own
  // once the window opens, and false again after it closes.
  const christmas = useChristmasMode();
  const christmasNow = useChristmasLiveClock();
  const [christmasClockReady, setChristmasClockReady] = useState(false);
  useEffect(() => setChristmasClockReady(true), []);
  // The "Codes" tab is seasonal: on Nov 15 - Jan 1, off the rest of the year.
  // It re-appears by itself every Christmas with no deploy and no flag.
  const codesSeason = useChristmasCodesSeason();
  const localModeAvailable = useLocalModeAvailable();
  // Facebook tab is UK-only (including @drewmclawhorn3 UK test mode).
  const { ready: ukRegionReady, isUk } = useViewerIsUk();
  // The one Christmas banner. Before Nov 15 it counts down to the update; from
  // Nov 15 until the stage closes it points at Christmas Live. After the event
  // it stays hidden until Nov 1, so no next-year countdown appears early.
  const showCountdown = christmasClockReady && isChristmasBannerVisible(christmasNow);
  // New Year's countdown — only visible Dec 30 through New Year's every year.
  const showNewYears = christmasClockReady && isNewYearsBannerVisible(christmasNow);

  // Ban enforcement now lives in <BanGate /> (mounted in __root.tsx), which
  // covers every route and shows a proper blocked screen instead of an alert.

  const [videos, setVideos] = useState<Video[] | null>(null);
  const [myPostCount, setMyPostCount] = useState(0);
  useEffect(() => {
    if (!me) {
      setMyPostCount(0);
      return;
    }
    supabase
      .from("videos")
      .select("id", { count: "exact", head: true })
      .eq("username", me)
      .eq("hidden", false)
      .is("hidden_at", null)
      .then(({ count }) => setMyPostCount(count ?? 0));
  }, [me, videos]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saved, setSaved] = useState<Video[]>([]);
  const { online, reconnecting: signalReconnecting } = useSignalStatus();
  const [liked, setLiked] = useState<Set<string>>(new Set());
  const custom = useAppCustomization();
  const commentsSheetOpen = useCommentsSheetOpen();
  const [tab, setTab] = useState<Tab>(() => {
    const def = readAppCustomization().defaultFeedTab;
    return def === "following" || def === "explore" ? def : "foryou";
  });
  const [feedTab, setFeedTab] = useState<FeedTab>(() => readAppCustomization().defaultFeedTab);
  const [followingList, setFollowingList] = useState<string[]>([]);
  const [followerHandles, setFollowerHandles] = useState<string[]>([]);
  const [friendsFeed, setFriendsFeed] = useState<Video[]>([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [repostedFeed, setRepostedFeed] = useState<Video[]>([]);
  /** videoId -> handle of whoever reposted it, for the "@name reposted" label. */
  const [repostBy, setRepostBy] = useState<Map<string, string>>(new Map());
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [challengeHidden, setChallengeHidden] = useState(false);

  // Moderation: videos the user tapped "Not interested" on, plus blocked authors.
  const { blocked } = useBlocked();
  // Banned accounts lose their whole catalogue, even from a stale cached page.
  const bannedHandles = useBannedHandles();
  const [notInterested, setNotInterested] = useState<Set<string>>(() => new Set());

  // Apply deep links (?tab=..., ?feed=...) and dismissed challenge state after hydration.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wantedVideo = params.get("v") ?? params.get("video");
    if (wantedVideo && wantedVideo.trim()) {
      void navigate({ to: "/v/$id", params: { id: wantedVideo.trim() }, replace: true });
      return;
    }

    const wantedTab = params.get("tab");
    if (wantedTab === "subscriptions" || wantedTab === "shop") setTab(wantedTab);

    const wantedFeed = params.get("feed");
    if (wantedFeed === "shop") {
      setTab("shop");
    } else if (
      wantedFeed === "home" ||
      wantedFeed === "following" ||
      wantedFeed === "foryou" ||
      wantedFeed === "explore" ||
      wantedFeed === "marketplace" ||
      wantedFeed === "groups" ||
      wantedFeed === "dating" ||
      wantedFeed === "facebook" ||
      wantedFeed === "live"
    ) {
      setFeedTab(wantedFeed);
    }

    try {
      if (window.sessionStorage.getItem("loop-christmas-challenge-hidden") === "1") {
        setChallengeHidden(true);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const sync = () => {
      try {
        setNotInterested(
          new Set(JSON.parse(localStorage.getItem("loop-not-interested") || "[]") as string[]),
        );
      } catch {
        /* ignore */
      }
    };
    sync();
    window.addEventListener("loop-not-interested-changed", sync);
    return () => window.removeEventListener("loop-not-interested-changed", sync);
  }, []);

  // Load all saved video ids once instead of one query per card.
  useEffect(() => {
    if (!auth.user) {
      setSavedIds(new Set());
      return;
    }
    let active = true;
    supabase
      .from("saved_videos")
      .select("video_id")
      .eq("user_id", auth.user.id)
      .then(({ data }) => {
        if (active) setSavedIds(new Set((data ?? []).map((r) => r.video_id)));
      });
    return () => {
      active = false;
    };
  }, [auth.user?.id]);

  useEffect(() => {
    if (!auth.user) {
      setFollowingList([]);
      return;
    }
    supabase
      .from("follows")
      .select("following_username")
      .eq("follower_id", auth.user.id)
      .then(({ data }) => setFollowingList((data ?? []).map((r) => r.following_username)));
  }, [auth.user?.id]);

  useEffect(() => {
    if (!auth.user || !me) {
      setFollowerHandles([]);
      return;
    }
    let active = true;
    supabase
      .from("follows")
      .select("follower_username")
      .eq("following_username", me)
      .then(({ data }) => {
        if (active) setFollowerHandles((data ?? []).map((r) => r.follower_username));
      });
    return () => {
      active = false;
    };
  }, [auth.user?.id, me]);

  const friendsList = useMemo(
    () => mutualFriendHandles(followingList, followerHandles),
    [followingList, followerHandles],
  );

  useEffect(() => {
    if (!auth.user || friendsList.length === 0) {
      setFriendsFeed([]);
      setFriendsLoading(false);
      return;
    }
    if (tab !== "friends") return;
    let active = true;
    setFriendsLoading(true);
    fetchVideosByHandles(friendsList)
      .then((v) => {
        if (active) setFriendsFeed(v);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setFriendsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [auth.user?.id, friendsList, tab]);

  // Reposts by people you follow show up in the Following feed.
  useEffect(() => {
    if (!auth.user || followingList.length === 0) {
      setRepostedFeed([]);
      return;
    }
    let active = true;
    fetchRepostsByHandles(followingList)
      .then((v) => {
        if (active) setRepostedFeed(v);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [auth.user?.id, followingList]);
  const [query, setQuery] = useState("");
  const [photoOpen, setPhotoOpen] = useState(false);
  // Start muted so iPhone Safari & standalone PWA can autoplay immediately;
  // viewers unmute with one tap on the floating sound button.
  const [muted, setMuted] = useState(true);
  const handleAutoMute = useCallback(() => setMuted(true), []);
  const [brokenVideoIds, setBrokenVideoIds] = useState<Set<string>>(() => new Set());
  const videosCountRef = useRef(0);
  const shownRef = useRef<Video[]>([]);
  const activeVideoIndexRef = useRef(0);
  const handleBrokenVideo = useCallback((id: string) => {
    setBrokenVideoIds((prev) => {
      if (prev.has(id)) return prev;
      const removedIdx = shownRef.current.findIndex((item) => item.id === id);
      if (removedIdx !== -1 && removedIdx < activeVideoIndexRef.current) {
        const nextIdx = Math.max(0, activeVideoIndexRef.current - 1);
        activeVideoIndexRef.current = nextIdx;
        setActiveVideoIndex(nextIdx);
        const el = feedScrollRef.current;
        if (el && el.clientHeight > 0) {
          const targetTop = Math.max(0, el.scrollTop - el.clientHeight);
          requestAnimationFrame(() => {
            if (feedScrollRef.current) feedScrollRef.current.scrollTop = targetTop;
          });
        }
      }
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);
  const [uploading, setUploading] = useState(false);
  const [uploadFull, setUploadFull] = useState(false);
  const [uploadInitialFiles, setUploadInitialFiles] = useState<File[] | null>(null);
  const [recordingOpen, setRecordingOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [storyCreatorOpen, setStoryCreatorOpen] = useState(false);
  const [templateStudioOpen, setTemplateStudioOpen] = useState(false);
  /** Set when a viewer taps a card on the LIVE tab; opens that room. */
  const [liveWatchHost, setLiveWatchHost] = useState<LiveHost | null>(null);
  // Keep the create menu mounted after its first open. "Go live" closes the
  // menu before switching to the broadcast view, so unmounting here would
  // throw away the live-stream state and the broadcast screen would never show.
  const [createMenuMounted, setCreateMenuMounted] = useState(false);
  const liveEligibility = useGoLiveEligibility(auth.user?.id, me);
  const [error, setError] = useState(false);
  const errorRef = useRef(false);
  errorRef.current = error;
  const [userResults, setUserResults] = useState<
    { id: string; handle: string | null; display_name: string | null; avatar_url: string | null }[]
  >([]);

  useEffect(() => {
    if (createMenuOpen) setCreateMenuMounted(true);
  }, [createMenuOpen]);
  useEffect(() => {
    if (liveWatchHost) setCreateMenuMounted(true);
  }, [liveWatchHost]);

  useEffect(() => {
    const q = query
      .trim()
      .replace(/^@/, "")
      .replace(/[%,()]/g, "");
    if (!q) {
      setUserResults([]);
      return;
    }
    let active = true;
    const t = setTimeout(async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id, handle, display_name, avatar_url")
        .or(`handle.ilike.%${q}%,display_name.ilike.%${q}%`)
        .limit(8);
      if (active) setUserResults((data ?? []).filter((u) => u.handle));
    }, 250);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query]);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [followRequests, setFollowRequests] = useState<FollowRequestRow[]>([]);
  const [respondingRequestId, setRespondingRequestId] = useState<string | null>(null);
  const [notificationFilter, setNotificationFilter] = useState<NotificationFilter>("all");
  const [inboxVideos, setInboxVideos] = useState<Map<string, Video>>(() => new Map());
  const [inboxActors, setInboxActors] = useState<Map<string, InboxActor>>(() => new Map());
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxLoadingMore, setInboxLoadingMore] = useState(false);
  const [inboxHasMore, setInboxHasMore] = useState(true);
  const [inboxUnreadTotal, setInboxUnreadTotal] = useState<number | null>(null);
  const inboxOffsetRef = useRef(0);
  const inboxLoadingRef = useRef(false);
  const inboxHasMoreRef = useRef(true);
  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSettleTimerRef = useRef<number | null>(null);
  const wheelLockUntilRef = useRef(0);
  const [activeVideoIndex, setActiveVideoIndex] = useState(0);
  activeVideoIndexRef.current = activeVideoIndex;
  videosCountRef.current = videos?.length ?? 0;

  const commitFeedScrollIndex = useCallback((el: HTMLDivElement | null) => {
    if (!el || el.clientHeight <= 0) return;
    const count = shownRef.current.length;
    if (count === 0) return;
    const idx = Math.max(0, Math.min(count - 1, Math.round(el.scrollTop / el.clientHeight)));
    activeVideoIndexRef.current = idx;
    setActiveVideoIndex((prev) => (prev === idx ? prev : idx));
  }, []);

  useEffect(() => {
    activeVideoIndexRef.current = 0;
    setActiveVideoIndex(0);
    if (feedScrollRef.current) {
      feedScrollRef.current.scrollTop = 0;
    }
  }, [tab, feedTab]);

  useEffect(() => {
    return () => {
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
        scrollSettleTimerRef.current = null;
      }
    };
  }, []);
  const [inboxViewer, setInboxViewer] = useState<{
    video: Video;
    openComments: boolean;
    highlightComment?: HighlightCommentTarget | null;
  } | null>(null);

  // Ref guard (not just state) so two loads can never overlap: a stale
  // `loadingMore` closure used to let the sentinel append a page while the
  // first page was still in flight, which left the previous session's cached
  // order on screen instead of the fresh shuffle.
  const loadingRef = useRef(false);
  const seededFromCacheRef = useRef(false);

  const load = useCallback((pageNum = 0, append = false, preserveCachedHead = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoadingMore(true);

    // A request that never settles (dead network, stalled proxy, sleeping tab)
    // used to leave the feed stuck on "Loading your feed..." forever, with no
    // way out but a hard reload. Fail into the retry state instead; a late
    // success still wins because it clears `error` when it finally lands.
    let settled = false;
    const watchdog = setTimeout(() => {
      if (settled) return;
      loadingRef.current = false;
      setLoadingMore(false);
      setError(true);
    }, FEED_LOAD_TIMEOUT_MS);

    // With nothing cached to show, ask for a small opening batch first so the
    // first video appears without waiting for the whole shuffled library.
    fetchVideos(pageNum, feedPageSize(), {
      fastStart: pageNum === 0 && !append && !seededFromCacheRef.current,
    })
      .then((v: Video[]) => {
        if (!v || v.length === 0) {
          setHasMore(false);
          if (!append) {
            seededFromCacheRef.current = false;
            setVideos([]);
          }
        } else {
          if (append) {
            setVideos((prev) => {
              const cur = prev ?? [];
              const seen = new Set(cur.map((item) => item.id));
              return [...cur, ...v.filter((item) => !seen.has(item.id))];
            });
          } else {
            writeFeedCache(v);
            setVideos((prev) => {
              if (preserveCachedHead && seededFromCacheRef.current && prev && prev.length > 0) {
                const keepCount = Math.max(1, activeVideoIndexRef.current + 1);
                const kept = prev.slice(0, keepCount).filter((item) => isVideoInFeedOrder(item.id));
                if (kept.length > 0) {
                  const keptIds = new Set(kept.map((item) => item.id));
                  return [...kept, ...v.filter((item) => !keptIds.has(item.id))];
                }
              }
              return v;
            });
            seededFromCacheRef.current = false;
          }
          setPage(pageNum + 1);
        }
        setError(false);
      })
      .catch(() => setError(true))
      .finally(() => {
        settled = true;
        clearTimeout(watchdog);
        loadingRef.current = false;
        setLoadingMore(false);
      });
  }, []);

  const loadMore = useCallback(() => {
    // `page === 0` means the first page has not landed yet — never append
    // before it does or the cached order survives the refresh.
    if (!hasMore || loadingRef.current || page === 0) return;
    load(page, true);
  }, [hasMore, load, page]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) loadMore();
      },
      { threshold: 0.1 },
    );
    const el = document.getElementById("scroll-sentinel");
    if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [page, hasMore, loadingMore]);

  useEffect(() => {
    // Every visit gets a fresh mix: drop the previous shuffle before loading.
    resetFeedOrder();
    // Seed immediately from the local cache with a freshly shuffled opening
    // video so playback starts right away instead of stalling on a placeholder.
    const cached = readFeedCache();
    if (cached && cached.length > 0) {
      const mixed = shuffleCachedFeed(cached);
      void prewarmVideoUrls(
        mixed
          .filter((v) => !(v.is_tiktok && v.tiktok_id))
          .map((v) => v.video_url)
          .slice(0, 5),
      );
      seededFromCacheRef.current = true;
      setVideos((cur) => cur ?? mixed);
    }
    load(0, false, true);

    const refresh = () =>
      listSaved()
        .then((s) => {
          const vids = s.map((x) => x.video);
          setSaved(vids);
          // Saved rows are snapshots; pull live counters so a video liked or
          // reposted after saving doesn't keep showing 0 in the saved tab.
          if (!navigator.onLine || vids.length === 0) return;
          return fetchVideoCounts(vids.map((v) => v.id))
            .then((counts) =>
              setSaved((prev) =>
                prev.map((v) => {
                  const c = counts.get(v.id);
                  return c ? { ...v, ...c, reposts: c.reposts_count } : v;
                }),
              ),
            )
            .catch(() => {});
        })
        .catch(() => {});
    refresh();
    const off = onOfflineChange(refresh);
    const onBackOnline = () => {
      refresh();
      if (videosCountRef.current === 0 || errorRef.current) {
        setError(false);
        load(0, false, true);
      }
    };
    window.addEventListener("online", onBackOnline);
    return () => {
      off();
      window.removeEventListener("online", onBackOnline);
    };
  }, [load]);

  // "Every time you go in the app" — an installed PWA can stay mounted for
  // days, so a mount-only shuffle isn't enough. When the app comes back to the
  // foreground after being away for a while, drop the old order and re-mix the
  // whole library. Short tab hops are ignored so watching isn't interrupted.
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (!hiddenAt || Date.now() - hiddenAt < 5 * 60_000) return;
      hiddenAt = 0;
      if (!navigator.onLine) return;
      resetFeedOrder();
      setHasMore(true);
      setPage(0);
      load(0, false);
      activeVideoIndexRef.current = 0;
      setActiveVideoIndex(0);
      if (feedScrollRef.current) feedScrollRef.current.scrollTop = 0;
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [load]);

  const hydrateInboxRows = useCallback(async (rows: NotificationRow[]) => {
    const videoIds = rows.map((r) => r.video_id).filter((id): id is string => Boolean(id));
    const actorIds = rows.map((r) => r.actor_user_id).filter((id): id is string => Boolean(id));
    if (videoIds.length === 0 && actorIds.length === 0) return;
    const [videosMap, actorsMap] = await Promise.all([
      hydrateNotificationVideos(videoIds),
      hydrateNotificationActors(actorIds),
    ]);
    if (videosMap.size > 0) {
      setInboxVideos((prev) => {
        const next = new Map(prev);
        for (const [k, v] of videosMap) next.set(k, v);
        return next;
      });
    }
    if (actorsMap.size > 0) {
      setInboxActors((prev) => {
        const next = new Map(prev);
        for (const [k, v] of actorsMap) next.set(k, v);
        return next;
      });
    }
  }, []);

  const loadNotificationsPage = useCallback(
    async (append: boolean) => {
      if (!auth.user || inboxLoadingRef.current) return;
      if (append && !inboxHasMoreRef.current) return;
      inboxLoadingRef.current = true;
      if (append) setInboxLoadingMore(true);
      else setInboxLoading(true);
      try {
        const offset = append ? inboxOffsetRef.current : 0;
        const { data, error: fetchErr } = await supabase
          .from("notifications")
          .select("id, actor_user_id, target_user_id, text, type, video_id, created_at, read")
          .eq("target_user_id", auth.user.id)
          .order("created_at", { ascending: false })
          .range(offset, offset + INBOX_PAGE_SIZE - 1);
        if (fetchErr) return;
        const rows = (data ?? []) as NotificationRow[];
        inboxOffsetRef.current = offset + rows.length;
        const more = rows.length === INBOX_PAGE_SIZE;
        inboxHasMoreRef.current = more;
        setInboxHasMore(more);
        setNotifications((prev) => {
          if (!append) return rows;
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...rows.filter((r) => !seen.has(r.id))];
        });
        void hydrateInboxRows(rows);
      } finally {
        inboxLoadingRef.current = false;
        setInboxLoading(false);
        setInboxLoadingMore(false);
      }
    },
    [auth.user, hydrateInboxRows],
  );

  useEffect(() => {
    if (!auth.user) {
      setNotifications([]);
      setInboxVideos(new Map());
      setInboxActors(new Map());
      setInboxUnreadTotal(null);
      inboxOffsetRef.current = 0;
      inboxHasMoreRef.current = true;
      setInboxHasMore(true);
      return;
    }
    let mounted = true;
    inboxOffsetRef.current = 0;
    inboxHasMoreRef.current = true;
    setInboxHasMore(true);
    void loadNotificationsPage(false);

    // Accurate unread count even when older unread items sit past page 1.
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("target_user_id", auth.user.id)
      .eq("read", false)
      .then(({ count }) => {
        if (mounted && typeof count === "number") setInboxUnreadTotal(count);
      });

    const channel = supabase
      .channel(`notifications:user=${auth.user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `target_user_id=eq.${auth.user.id}`,
        },
        (payload) => {
          const inserted = payload.new as NotificationRow;
          setNotifications((cur) => [inserted, ...cur.filter((x) => x.id !== inserted.id)]);
          inboxOffsetRef.current += 1;
          if (!inserted.read) {
            setInboxUnreadTotal((c) => (c === null ? null : c + 1));
          }
          void hydrateInboxRows([inserted]);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notifications",
          filter: `target_user_id=eq.${auth.user.id}`,
        },
        (payload) => {
          const updated = payload.new as NotificationRow;
          setNotifications((cur) => cur.map((n) => (n.id === updated.id ? updated : n)));
        },
      )
      .subscribe();

    const onOnlineRefreshInbox = () => {
      void loadNotificationsPage(false);
      supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("target_user_id", auth.user!.id)
        .eq("read", false)
        .then(({ count }) => {
          if (mounted && typeof count === "number") setInboxUnreadTotal(count);
        });
    };
    window.addEventListener("online", onOnlineRefreshInbox);

    return () => {
      mounted = false;
      window.removeEventListener("online", onOnlineRefreshInbox);
      try {
        supabase.removeChannel(channel);
      } catch {
        /* teardown is best-effort; a dead socket must not break unmount */
      }
    };
  }, [auth.user?.id]);

  // Pending Follow Requests for private accounts (top of Inbox).
  useEffect(() => {
    const uid = auth.user?.id;
    if (!uid) {
      setFollowRequests([]);
      return;
    }
    let mounted = true;
    const loadRequests = () => {
      void fetchPendingFollowRequests(uid).then((rows) => {
        if (mounted) setFollowRequests(rows);
      });
    };
    loadRequests();
    window.addEventListener(FOLLOW_REQUESTS_CHANGED_EVENT, loadRequests);

    const reqChannel = supabase
      .channel(`follow-requests:target=${uid}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "follow_requests",
          filter: `target_id=eq.${uid}`,
        },
        () => loadRequests(),
      )
      .subscribe();

    window.addEventListener("online", loadRequests);

    return () => {
      mounted = false;
      window.removeEventListener(FOLLOW_REQUESTS_CHANGED_EVENT, loadRequests);
      window.removeEventListener("online", loadRequests);
      try {
        supabase.removeChannel(reqChannel);
      } catch {
        /* best-effort channel cleanup */
      }
    };
  }, [auth.user?.id]);

  // Observe Inbox bottom sentinel to load next page of notifications on scroll.
  useEffect(() => {
    if (tab !== "inbox" || !inboxHasMore || typeof IntersectionObserver === "undefined") return;
    const el = document.getElementById("inbox-scroll-sentinel");
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadNotificationsPage(true);
      },
      { threshold: 0.1 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [tab, inboxHasMore, notifications.length, loadNotificationsPage]);

  const loadedUnreadCount = notifications.filter((n) => !n.read).length;
  const unreadCount = Math.max(loadedUnreadCount, inboxUnreadTotal ?? loadedUnreadCount);

  const markRead = async (id: string) => {
    let wasUnread = false;
    setNotifications((n) =>
      n.map((x) => {
        if (x.id === id) {
          wasUnread = !x.read;
          return { ...x, read: true };
        }
        return x;
      }),
    );
    if (wasUnread) {
      setInboxUnreadTotal((c) => (c === null ? null : Math.max(0, c - 1)));
    }
    const { error } = await supabase.from("notifications").update({ read: true }).eq("id", id);
    if (error) {
      setNotifications((n) => n.map((x) => (x.id === id ? { ...x, read: false } : x)));
      if (wasUnread) {
        setInboxUnreadTotal((c) => (c === null ? null : c + 1));
      }
    }
  };

  const markAllRead = async () => {
    if (!auth.user) return;
    const { error } = await supabase
      .from("notifications")
      .update({ read: true })
      .eq("target_user_id", auth.user.id)
      .eq("read", false);
    if (error) return;
    setNotifications((n) => n.map((x) => ({ ...x, read: true })));
    setInboxUnreadTotal(0);
  };

  const handleRespondFollowRequest = async (req: FollowRequestRow, accept: boolean) => {
    setRespondingRequestId(req.id);
    const res = await respondToFollowRequest(req.id, accept);
    setRespondingRequestId(null);
    if (!res.ok) {
      toast.error(res.error ?? "Couldn't update follow request");
      return;
    }
    setFollowRequests((prev) => prev.filter((item) => item.id !== req.id));
    setNotifications((prev) =>
      prev.map((n) =>
        n.type === "follow_request" && n.actor_user_id === req.requester_id
          ? { ...n, read: true }
          : n,
      ),
    );
    toast.success(
      accept ? `Approved @${req.requester_username}` : `Declined @${req.requester_username}`,
    );
  };

  const handleNotificationClick = async (n: NotificationRow) => {
    if (!n.read) void markRead(n.id);
    const actor = n.actor_user_id ? inboxActors.get(n.actor_user_id) : undefined;

    if (n.type === "follow" || n.type === "follow_request") {
      let handle = parseFollowHandle(n.text, actor?.handle);
      if (!handle && n.actor_user_id) {
        const fetched = await hydrateNotificationActors([n.actor_user_id]);
        handle = fetched.get(n.actor_user_id)?.handle ?? null;
      }
      if (!handle) {
        toast.error("Couldn't find that user's profile");
        return;
      }
      void navigate({ to: "/u/$username", params: { username: handle } });
      return;
    }

    if (
      n.video_id &&
      (n.type === "like" || n.type === "comment" || n.type === "repost" || n.type === "gift")
    ) {
      let video = inboxVideos.get(n.video_id);
      if (!video) {
        const fetched = await hydrateNotificationVideos([n.video_id]);
        video = fetched.get(n.video_id);
        if (video) {
          setInboxVideos((prev) => {
            const next = new Map(prev);
            next.set(video!.id, video!);
            return next;
          });
        }
      }
      if (!video) {
        toast.error("Video is no longer available");
        return;
      }
      if (n.type === "comment") {
        const parsed = parseCommentNotification(n.text, actor?.handle);
        setInboxViewer({
          video,
          openComments: true,
          highlightComment: {
            username: parsed.username,
            bodyPrefix: parsed.bodyPrefix,
            createdAt: n.created_at,
          },
        });
      } else {
        setInboxViewer({ video, openComments: false });
      }
      return;
    }

    if (n.type === "message") {
      void navigate({ to: "/messages" });
    }
  };

  const filteredNotifications =
    notificationFilter === "unread" ? notifications.filter((n) => !n.read) : notifications;

  // Keep loading older pages when filtering by Unread if none of the loaded items are unread yet.
  useEffect(() => {
    if (
      tab === "inbox" &&
      notificationFilter === "unread" &&
      inboxHasMore &&
      !inboxLoading &&
      !inboxLoadingMore &&
      filteredNotifications.length === 0
    ) {
      void loadNotificationsPage(true);
    }
  }, [
    tab,
    notificationFilter,
    inboxHasMore,
    inboxLoading,
    inboxLoadingMore,
    filteredNotifications.length,
    loadNotificationsPage,
  ]);

  const hasFeedVideos = Boolean(videos && videos.length > 0);
  const offlineMode = !online || (error && !hasFeedVideos && saved.length > 0);
  const activeTab = offlineMode ? "saved" : tab;

  const shown = useMemo(() => {
    let list: Video[];
    if (activeTab === "saved") {
      list = saved;
    } else if (activeTab === "friends") {
      const friendSet = new Set(friendsList.map((h) => h.toLowerCase()));
      if (friendSet.size === 0) {
        list = [];
      } else {
        const merged = new Map<string, Video>();
        for (const v of friendsFeed) {
          if (friendSet.has(v.username.toLowerCase())) merged.set(v.id, v);
        }
        for (const v of videos ?? []) {
          if (friendSet.has(v.username.toLowerCase()) && !merged.has(v.id)) {
            merged.set(v.id, v);
          }
        }
        list = Array.from(merged.values()).sort(
          (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        );
      }
    } else {
      list = videos ?? [];
    }
    const q = query.trim().toLowerCase();
    if (q)
      list = list.filter(
        (v) =>
          parseCaption(v.caption).text.toLowerCase().includes(q) ||
          v.username.toLowerCase().includes(q),
      );
    // "Not interested" and blocked authors never come back in this browser.
    if (notInterested.size > 0) list = list.filter((v) => !notInterested.has(v.id));
    if (blocked.size > 0) list = list.filter((v) => !blocked.has(v.username));
    if (bannedHandles.size > 0)
      list = list.filter((v) => !isBannedAuthor(bannedHandles, v.username));
    // Settings > Privacy > "Show 18+ Videos". OFF hides every mature video
    // from every feed tab, including saved and following.
    if (!readBool(SHOW_MATURE_PREF, true)) list = list.filter((v) => !v.is_mature);
    if (activeTab === "explore") list = [...list].sort((a, b) => b.likes_count - a.likes_count);
    if (activeTab === "following") {
      const own = list.filter((v) => followingList.includes(v.username));
      const ids = new Set(own.map((v) => v.id));
      const extras = repostedFeed.filter(
        (v) =>
          !ids.has(v.id) &&
          (!q ||
            parseCaption(v.caption).text.toLowerCase().includes(q) ||
            v.username.toLowerCase().includes(q)),
      );
      list = [...extras, ...own];
    }
    if (activeTab === "foryou" && feedTab === "live") list = list.filter((v) => v.is_live);
    if (activeTab === "liked") list = list.filter((v) => liked.has(v.id));
    if (activeTab !== "saved") {
      list = list.filter((v) => v.username === me || !matchesKeyword(parseCaption(v.caption).text));
      if (readBool("restricted"))
        list = list.filter((v) => !/\b(nsfw|18\+|gore|explicit)\b/i.test(v.caption ?? ""));
    }
    // Skip broken/deleted storage URLs so the feed never stalls on a dead slot.
    if (activeTab !== "saved" && brokenVideoIds.size > 0) {
      list = list.filter((v) => !brokenVideoIds.has(v.id));
    }
    return list;
  }, [
    videos,
    saved,
    friendsFeed,
    friendsList,
    query,
    activeTab,
    liked,
    me,
    followingList,
    feedTab,
    repostedFeed,
    notInterested,
    blocked,
    bannedHandles,
    brokenVideoIds,
  ]);
  shownRef.current = shown;

  // If broken videos get skipped and the remaining buffer shrinks near the end
  // of the loaded batch, automatically fetch the next 10-video batch.
  useEffect(() => {
    if (
      activeTab === "saved" ||
      offlineMode ||
      query.trim() ||
      feedTab === "live" ||
      !hasMore ||
      page === 0 ||
      loadingRef.current
    ) {
      return;
    }
    if (
      (activeTab === "foryou" || activeTab === "explore") &&
      ((shown.length > 0 && shown.length - activeVideoIndex <= 3) ||
        (brokenVideoIds.size > 0 && shown.length === 0))
    ) {
      loadMore();
    }
  }, [
    activeTab,
    activeVideoIndex,
    brokenVideoIds.size,
    feedTab,
    hasMore,
    loadMore,
    offlineMode,
    page,
    query,
    shown.length,
  ]);

  // Who reposted what — one batched query per feed page. The label names a
  // person you follow when possible, otherwise the newest reposter.
  const shownIdsKey = useMemo(() => shown.map((v) => v.id).join(","), [shown]);
  useEffect(() => {
    if (!shownIdsKey) {
      setRepostBy(new Map());
      return;
    }
    let active = true;
    const ids = shownIdsKey.split(",");
    fetchRepostAttribution(ids, followingList)
      .then((map) => {
        if (active) setRepostBy(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [shownIdsKey, followingList]);

  // Reposting from a card updates the label immediately, without a refetch.
  useEffect(() => {
    const onRepost = (e: Event) => {
      const detail = (e as CustomEvent<{ videoId: string; handle: string | null }>).detail;
      if (!detail?.videoId) return;
      setRepostBy((prev) => {
        const next = new Map(prev);
        if (detail.handle) next.set(detail.videoId, detail.handle);
        else next.delete(detail.videoId);
        return next;
      });
    };
    window.addEventListener(REPOST_EVENT, onRepost);
    return () => window.removeEventListener(REPOST_EVENT, onRepost);
  }, []);

  // The LIVE top tab lists real broadcasters from the presence directory
  // (a `videos.is_live` row filter can't see people who are streaming now).
  const onLiveTab = activeTab === "foryou" && feedTab === "live" && !offlineMode;
  const { hosts: liveHosts } = useLiveDirectory({
    enabled: onLiveTab,
    key: auth.user?.id ?? null,
  });

  // The top tab bar is the home menu's primary navigation, so keep it on every
  // screen (feed, inbox, subscriptions, offline) and at every breakpoint.
  const showTopTabs = true;
  const topTab =
    activeTab === "subscriptions" || activeTab === "shop"
      ? activeTab
      : activeTab === "following" || activeTab === "explore" || activeTab === "friends"
        ? activeTab
        : activeTab === "inbox" || activeTab === "saved" || activeTab === "liked"
          ? activeTab
          : feedTab;
  const pickFeedTab = (t: FeedTab) => {
    setFeedTab(t);
    setTab(t === "following" || t === "explore" ? t : "foryou");
  };

  // If the season ends (or the tab is opened out of season via a stale link)
  // while "codes" is selected, fall back to the normal feed instead of showing
  // a tab that no longer exists in the bar.
  useEffect(() => {
    if (!codesSeason && feedTab === "codes") {
      setFeedTab("foryou");
      setTab("foryou");
    }
  }, [codesSeason, feedTab]);

  // Facebook tab is UK-only: if viewed outside the UK (or switched to US/Everywhere
  // in Test Mode), fall back cleanly to For You.
  useEffect(() => {
    if (ukRegionReady && !isUk && feedTab === "facebook") {
      setFeedTab("foryou");
      setTab("foryou");
    }
  }, [ukRegionReady, isUk, feedTab]);

  const allTopTabsByKey: Record<string, TopTabItem | undefined> = {
    home: {
      key: "home",
      label: "Home",
      onClick: () => pickFeedTab("home"),
      active: topTab === "home",
    },
    following: {
      key: "following",
      label: "Following",
      onClick: () => pickFeedTab("following"),
      active: topTab === "following",
    },
    foryou: {
      key: "foryou",
      label: "For You",
      onClick: () => pickFeedTab("foryou"),
      active: topTab === "foryou",
    },
    videos: {
      // Full-length videos live on their own YouTube-style page, not in the feed.
      key: "videos",
      label: "Videos",
      icon: <Play className="size-3.5 fill-current" />,
      onClick: () => void navigate({ to: "/videos" }),
      active: false,
    },
    music: {
      // Music lives on its own page so the song keeps playing while you browse.
      key: "music",
      label: "Music",
      icon: <Music className="size-3.5" />,
      onClick: () => void navigate({ to: "/music" }),
      active: false,
    },
    ...(localModeAvailable
      ? {
          local: {
            key: "local",
            label: "Local mode",
            icon: <WifiOff className="size-3.5" />,
            onClick: () => void navigate({ to: "/local" }),
            active: false,
          },
        }
      : {}),
    browser: {
      key: "browser",
      label: "Browser",
      icon: <Globe className="size-3.5" />,
      onClick: () => void navigate({ to: "/browser" }),
      active: false,
    },
    shop: {
      key: "shop",
      label: "Shop",
      icon: <ShoppingBag className="size-3.5" />,
      onClick: () => setTab("shop"),
      active: topTab === "shop",
    },
    ...(isUk
      ? {
          facebook: {
            key: "facebook",
            label: "Facebook",
            icon: <Facebook className="size-3.5" />,
            onClick: () => pickFeedTab("facebook"),
            active: topTab === "facebook",
          },
        }
      : {}),
    marketplace: {
      key: "marketplace",
      label: "Marketplace",
      icon: <Store className="size-3.5" />,
      onClick: () => pickFeedTab("marketplace"),
      active: topTab === "marketplace",
    },
    groups: {
      key: "groups",
      label: "Groups",
      icon: <Users className="size-3.5" />,
      onClick: () => pickFeedTab("groups"),
      active: topTab === "groups",
    },
    dating: {
      key: "dating",
      label: "Dating",
      icon: <Heart className="size-3.5" />,
      onClick: () => pickFeedTab("dating"),
      active: topTab === "dating",
    },
    live: {
      key: "live",
      label: "LIVE",
      icon: <Radio className="size-3.5" />,
      onClick: () => pickFeedTab("live"),
      active: topTab === "live",
    },
    ...(codesSeason
      ? {
          codes: {
            key: "codes",
            label: "Codes",
            icon: <Gift className="size-3.5" />,
            onClick: () => pickFeedTab("codes"),
            active: topTab === "codes",
          },
        }
      : {}),
    explore: {
      key: "explore",
      label: "Explore",
      icon: <Compass className="size-3.5" />,
      onClick: () => pickFeedTab("explore"),
      active: topTab === "explore",
    },
  };

  const { barItems: customizedBarTabs, moreItems: customizedMoreTabs } = resolveTopTabsConfig(
    allTopTabsByKey,
    custom,
  );
  const moreTabItems: TopTabItem[] = [
    ...customizedMoreTabs,
    {
      key: "customize",
      label: "Customize Tabs & App",
      icon: <SlidersHorizontal className="size-3.5" />,
      onClick: () => void navigate({ to: "/customize" }),
      active: false,
    },
  ];
  const topTabItems: TopTabItem[] = [
    ...customizedBarTabs,
    {
      key: "more",
      label: "More",
      icon: <Ellipsis className="size-3.5" />,
      onClick: () => {},
      active: moreTabItems.some((t) => t.active),
      children: moreTabItems,
    },
  ];

  // Props for the shared (module-level) top-tabs bar. Passing one object keeps
  // the seven render sites below tidy.
  const topTabsCtx: TopTabsCtx = {
    items: topTabItems,
    christmas,
    position: custom.topTabsPosition,
    onSearch: () => void navigate({ to: "/search" }),
    onLive: () => pickFeedTab("live"),
  };

  const isBottomFeedTabs = custom.topTabsPosition === "bottom";
  const hasBottomPhoneBar = custom.bottomNavPosition === "bottom" && !commentsSheetOpen;
  const hasTopPhoneBar = custom.bottomNavPosition === "top" && !commentsSheetOpen;

  // On the mobile video feed, the top tabs sit on top of the edge-to-edge
  // full-screen video (no black bar shrinking the frame). Users can also dock
  // the feed tab strip to the bottom or hide it completely.
  const topTabsFeedClass = isBottomFeedTabs
    ? `absolute inset-x-0 z-30 flex shrink-0 items-center gap-1 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2.5 pt-3 md:relative md:order-last md:inset-x-auto md:bottom-auto md:gap-2 md:border-t md:border-white/10 md:bg-background md:bg-none md:px-4 md:py-2 ${
        hasBottomPhoneBar
          ? "bottom-[calc(3.5rem+env(safe-area-inset-bottom))] pb-2"
          : "bottom-0 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      }`
    : "absolute inset-x-0 z-30 flex shrink-0 items-center gap-1 bg-gradient-to-b from-black/65 via-black/20 to-transparent px-2.5 pb-4 " +
      "md:relative md:inset-x-auto md:top-auto md:gap-2 md:border-b md:border-white/10 md:bg-background md:bg-none md:px-4 md:pb-2 md:pt-2 " +
      (hasTopPhoneBar
        ? "top-[calc(3.5rem+env(safe-area-inset-top))] pt-2"
        : christmas
          ? "top-0 pt-[calc(max(0.5rem,env(safe-area-inset-top))+0.65rem)]"
          : "top-0 pt-[max(0.5rem,env(safe-area-inset-top))]");
  const topTabsClass = isBottomFeedTabs
    ? "relative order-last z-30 flex shrink-0 items-center gap-1 border-t border-white/10 bg-background px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:gap-2 md:px-4 md:py-2"
    : "relative z-30 flex shrink-0 items-center gap-1 border-b border-white/10 bg-background px-2 pb-2 " +
      "md:gap-2 md:px-4 md:pb-2 md:pt-2 " +
      (hasTopPhoneBar
        ? "pt-2"
        : christmas
          ? "pt-[calc(max(0.5rem,env(safe-area-inset-top))+0.65rem)]"
          : "pt-[max(0.5rem,env(safe-area-inset-top))]");
  // Non-feed screens (Inbox, Subscriptions) use the same solid bar.
  const topTabsStaticClass = isBottomFeedTabs
    ? "relative order-last z-30 flex shrink-0 items-center gap-1 border-t border-white/10 bg-background px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:gap-2 md:px-4 md:py-2"
    : `relative z-30 flex shrink-0 items-center gap-1 border-b border-white/10 bg-background px-2 pb-2 ${
        hasTopPhoneBar ? "pt-2" : "pt-[calc(env(safe-area-inset-top)+0.5rem)]"
      } md:gap-2 md:px-4 md:pb-2 md:pt-2`;
  const isFeedView =
    !onLiveTab &&
    feedTab !== "codes" &&
    !(
      activeTab === "foryou" &&
      (feedTab === "marketplace" ||
        feedTab === "groups" ||
        feedTab === "dating" ||
        (isUk && feedTab === "facebook"))
    ) &&
    activeTab !== "subscriptions" &&
    activeTab !== "shop" &&
    activeTab !== "inbox";

  const activeFeedVideoId = shown[activeVideoIndex]?.id;

  const [title, sub] = query
    ? [`Results for "${query}"`, `${shown.length} videos`]
    : HEADERS[activeTab];

  // Stable callbacks so memoized VideoCards don't re-render on every feed update.
  const handleLikeChange = useCallback((videoId: string, on: boolean) => {
    setLiked((s) => {
      const n = new Set(s);
      if (on) n.add(videoId);
      else n.delete(videoId);
      return n;
    });
  }, []);

  // Keep the "liked" set in sync with the signed-in account. This runs when the
  // user signs in/out and whenever the app returns to the foreground, so likes
  // made on another device (or before a stale session) show as filled hearts.
  const authUserId = auth.user?.id;

  // Commit activeVideoIndex cleanly once scrolling finishes (scrollend) and
  // step exactly one video per desktop wheel gesture so snap-mandatory never
  // bounces short wheel ticks back to the previous video.
  useEffect(() => {
    if (!isFeedView) return;
    const el = feedScrollRef.current;
    if (!el) return;

    const onScrollEnd = () => {
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
        scrollSettleTimerRef.current = null;
      }
      commitFeedScrollIndex(el);
    };

    const hasScrollableAncestor = (start: EventTarget | null) => {
      let node = start instanceof HTMLElement ? start : null;
      while (node && node !== el) {
        if (
          node.getAttribute("role") === "dialog" ||
          node.hasAttribute("data-radix-popper-content-wrapper")
        ) {
          return true;
        }
        const style = window.getComputedStyle(node);
        const overflowY = style.overflowY;
        if (
          (overflowY === "auto" || overflowY === "scroll") &&
          node.scrollHeight > node.clientHeight + 2
        ) {
          return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const onWheel = (e: WheelEvent) => {
      if (commentsSheetOpen || e.ctrlKey || e.metaKey) return;
      if (hasScrollableAncestor(e.target)) return;
      if (Math.abs(e.deltaY) < 12 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const count = shownRef.current.length;
      if (count <= 1 || el.clientHeight <= 0) return;

      const now = Date.now();
      if (now < wheelLockUntilRef.current) {
        e.preventDefault();
        return;
      }

      const currentIdx = Math.max(
        0,
        Math.min(count - 1, Math.round(el.scrollTop / el.clientHeight)),
      );
      const nextIdx = Math.max(0, Math.min(count - 1, currentIdx + (e.deltaY > 0 ? 1 : -1)));
      if (nextIdx === currentIdx) return;

      e.preventDefault();
      wheelLockUntilRef.current = now + 420;
      el.scrollTo({ top: nextIdx * el.clientHeight, behavior: "smooth" });
    };

    el.addEventListener("scrollend", onScrollEnd);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("scrollend", onScrollEnd);
      el.removeEventListener("wheel", onWheel);
    };
  }, [isFeedView, commentsSheetOpen, commitFeedScrollIndex]);
  useEffect(() => {
    if (!authUserId) {
      setLiked(new Set());
      return;
    }
    let alive = true;
    const sync = () => {
      fetchMyLikes()
        .then((ids) => {
          if (alive) setLiked(ids);
        })
        .catch(() => {});
    };
    sync();
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [authUserId]);
  const handleToggleMute = useCallback(() => setMuted((m) => !m), []);
  const handleFollowChange = useCallback((username: string, following: boolean) => {
    setFollowingList((list) =>
      following
        ? list.includes(username)
          ? list
          : [...list, username]
        : list.filter((u) => u !== username),
    );
  }, []);
  const handleSavedChange = useCallback((videoId: string, saved: boolean) => {
    setSavedIds((prev) => {
      const n = new Set(prev);
      if (saved) n.add(videoId);
      else n.delete(videoId);
      return n;
    });
  }, []);

  const bottomNavLayout = resolveBottomNavLayout(custom);
  const sidebarNavMap = new Map(NAV.map((item) => [item.id, item] as const));
  const orderedSidebarIds = custom.sidebarOrder.filter(
    (id) => !custom.hiddenSidebarItems.includes(id),
  );

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-background">
      {custom.sidebarPosition !== "hidden" && (
        <aside
          className={`hidden w-64 shrink-0 flex-col gap-5 bg-sidebar p-5 md:flex ${
            custom.sidebarPosition === "right"
              ? "order-last border-l border-white/10"
              : "order-first border-r border-white/10"
          }`}
        >
          <div className="px-1">
            <h1 className="font-display text-3xl tracking-tight">
              {custom.appTitle.trim() || "coolerup"}
              <span className="relative inline-block text-white">
                .
                {christmas && (
                  <SantaHat className="pointer-events-none absolute -top-[0.62em] left-1/2 h-[0.7em] w-[0.8em] -translate-x-1/2 rotate-[8deg] drop-shadow-[0_2px_3px_rgba(0,0,0,0.45)]" />
                )}
              </span>
            </h1>
            <p className="mt-1 text-[10px] font-semibold tracking-[0.28em] text-muted-foreground">
              {custom.appTagline.trim() || "A LITTLE MORE YOU"}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void navigate({ to: "/search" })}
            className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-left transition hover:border-white/20 hover:bg-white/[0.08]"
          >
            <Search className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">Search videos</span>
          </button>

          <nav aria-label="Main navigation" className="flex flex-col gap-1">
            {orderedSidebarIds.map((sidebarId) => {
              if (sidebarId === "maps") {
                return (
                  <Link
                    key="maps"
                    to="/maps"
                    className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-white/65 transition hover:bg-white/[0.05] hover:text-white"
                  >
                    <MapPin className="size-4 shrink-0" />
                    Maps
                  </Link>
                );
              }
              const entry = sidebarNavMap.get(sidebarId);
              if (!entry) return null;
              const { id, label, icon: Icon } = entry;
              const isCurrent = activeTab === id && (id !== "foryou" || feedTab === "foryou");
              return (
                <button
                  key={id}
                  onClick={() => {
                    setTab(id);
                    if (id === "foryou") setFeedTab("foryou");
                  }}
                  aria-current={isCurrent ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition ${
                    isCurrent
                      ? "bg-white/10 font-bold text-white"
                      : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                    <span className="truncate">{label}</span>
                    {id === "inbox" && unreadCount > 0 && (
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1.5 text-[10px] font-bold tabular-nums text-black">
                        {unreadCount}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-white/10 pt-3">
            <p className="mb-1.5 px-3.5 text-[11px] font-semibold tracking-wide text-muted-foreground">
              Library
            </p>
            <div className="flex flex-col gap-1">
              <Link
                to="/videos"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white/65 transition hover:bg-white/[0.05] hover:text-white"
              >
                <Play className="h-4 w-4 shrink-0" />
                <span>Videos</span>
              </Link>
              <Link
                to="/music"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white/65 transition hover:bg-white/[0.05] hover:text-white"
              >
                <Music className="h-4 w-4 shrink-0" />
                <span>Music</span>
              </Link>
              <Link
                to="/messages"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white/65 transition hover:bg-white/[0.05] hover:text-white"
              >
                <MessageCircle className="h-4 w-4 shrink-0" />
                <span>Messages</span>
              </Link>
              <Link
                to="/customize"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white/65 transition hover:bg-white/[0.05] hover:text-white"
              >
                <SlidersHorizontal className="h-4 w-4 shrink-0" />
                <span>Customize</span>
              </Link>
              <Link
                to="/settings"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white/65 transition hover:bg-white/[0.05] hover:text-white"
              >
                <Settings className="h-4 w-4 shrink-0" />
                <span>Settings</span>
              </Link>
            </div>
          </div>

          <button
            onClick={() =>
              guardOnboarding(() => (auth.user ? setCreateMenuOpen(true) : auth.signIn()))
            }
            className="flex items-center justify-center gap-2 rounded-full create-pink py-3 font-bold shadow-[0_10px_30px_-10px_#ec4899] transition hover:opacity-95"
          >
            <Plus className="h-5 w-5" /> Create
          </button>

          {auth.ready && auth.user ? (
            <div className="mt-auto flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] p-2.5">
              {auth.handle ? (
                <Link
                  to="/u/$username"
                  params={{ username: auth.handle }}
                  className="flex min-w-0 flex-1 items-center gap-2.5"
                >
                  {avatarThumb || auth.avatar ? (
                    <img
                      src={avatarThumb || auth.avatar!}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-9 w-9 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary font-display text-sm uppercase text-primary-foreground">
                      {auth.name?.[0]}
                    </div>
                  )}
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="truncate font-bold text-white">{auth.name}</p>
                    <p className="truncate text-muted-foreground">@{auth.handle}</p>
                  </div>
                </Link>
              ) : (
                <div className="min-w-0 flex-1 text-xs">
                  <p className="truncate font-bold text-white">{auth.name}</p>
                  <p className="text-muted-foreground">Signed in</p>
                </div>
              )}
              <button
                onClick={auth.signOut}
                aria-label="Sign out"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-white/10 hover:text-white"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={auth.signIn}
              className="mt-auto flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-secondary p-3 font-bold transition hover:bg-white/15"
            >
              Sign in
            </button>
          )}
        </aside>
      )}

      <main className="order-2 relative flex h-[100dvh] w-full min-w-0 flex-1 flex-col overflow-hidden bg-background md:h-auto md:bg-transparent">
        {offlineMode && (
          <div className="flex shrink-0 items-center gap-2 bg-white/10 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-sm font-bold text-white md:px-10 md:py-2">
            <WifiOff className="h-4 w-4" /> You're offline — watching saved videos
          </div>
        )}

        {!offlineMode && signalReconnecting && (
          <div
            role="status"
            aria-live="polite"
            className="flex shrink-0 items-center gap-2 bg-amber-500/20 px-4 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] text-xs font-bold text-amber-100 md:px-10 md:py-1.5"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" /> Weak signal — reconnecting…
          </div>
        )}

        {!offlineMode && !signalReconnecting && lite && (
          <div className="flex shrink-0 items-center gap-2 bg-secondary px-4 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] text-xs font-bold text-muted-foreground md:px-10 md:py-1.5">
            <Wifi className="h-3.5 w-3.5" /> Lite mode — saving data on a slow connection
          </div>
        )}

        {/* Yellow onboarding banner — never blocks watching or Lite mode. */}
        {!offlineMode && <OnboardingBanner />}

        {/* Countdown to the Christmas update — sits above the top tabs. */}
        {!offlineMode && showCountdown && (
          <div className="shrink-0 bg-red-600 pt-[env(safe-area-inset-top)]">
            <ChristmasCountdown />
          </div>
        )}

        {/* New Year's countdown — only visible Dec 30 through New Year's every year. */}
        {showNewYears && (
          <div className="shrink-0 bg-zinc-950 pt-[env(safe-area-inset-top)]">
            <NewYearsCountdown />
          </div>
        )}

        {query.trim() && userResults.length > 0 && (
          <div className="shrink-0 border-b bg-sidebar px-4 py-3 md:px-10">
            <p className="mb-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">
              Users
            </p>
            <div className="flex flex-col gap-1">
              {userResults.map((u) => (
                <Link
                  key={u.id}
                  to="/u/$username"
                  params={{ username: u.handle! }}
                  className="flex items-center gap-3 rounded-xl px-2 py-2 transition"
                >
                  <UserAvatar
                    username={u.handle}
                    userId={u.id}
                    avatarUrl={u.avatar_url}
                    alt={u.display_name || u.handle!}
                    className="h-10 w-10 bg-secondary font-bold"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-bold">{u.display_name || u.handle}</span>
                    <span className="block truncate text-sm text-muted-foreground">
                      @{u.handle}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {onLiveTab ? (
          <div className="relative flex min-h-0 flex-1 flex-col bg-background">
            <TopTabs className={topTabsClass} ctx={topTabsCtx} />
            <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto pt-2">
              <LiveNowList
                hosts={liveHosts}
                onWatch={(host) => {
                  setLiveWatchHost(host);
                  setCreateMenuOpen(true);
                }}
                goLiveLocked={Boolean(
                  auth.user && !liveEligibility.loading && !liveEligibility.allowed,
                )}
                goLiveSubtitle={
                  auth.user && !liveEligibility.loading && !liveEligibility.allowed
                    ? `${liveEligibility.likesReceived.toLocaleString()} / 500 likes`
                    : null
                }
                onGoLive={() =>
                  guardOnboarding(() => {
                    setLiveWatchHost(null);
                    if (!auth.user) {
                      auth.signIn();
                      return;
                    }
                    if (liveEligibility.loading) {
                      toast("Checking your likes count…");
                      return;
                    }
                    if (!liveEligibility.allowed) {
                      toast.error(goLiveGateMessage(liveEligibility));
                      return;
                    }
                    setCreateMenuOpen(true);
                  })
                }
              />
            </div>
          </div>
        ) : feedTab === "codes" ? (
          <div className="relative flex min-h-0 flex-1 flex-col bg-background">
            <TopTabs className={topTabsClass} ctx={topTabsCtx} />
            <Suspense fallback={<PanelSkeleton />}>
              <ChristmasCodesPanel handle={me} onSignIn={auth.signIn} />
            </Suspense>
          </div>
        ) : activeTab === "foryou" && feedTab === "marketplace" && !offlineMode ? (
          <div className="relative flex min-h-0 flex-1 flex-col bg-background">
            <TopTabs className={topTabsClass} ctx={topTabsCtx} />
            <Suspense fallback={<PanelSkeleton />}>
              <Marketplace />
            </Suspense>
          </div>
        ) : activeTab === "shop" ? (
          <div className="flex min-h-0 flex-1 flex-col bg-background">
            <TopTabs className={topTabsStaticClass} ctx={topTabsCtx} />
            <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <Suspense fallback={<PanelSkeleton />}>
                <ShopPanel
                  handle={me}
                  userId={auth.user?.id}
                  posts={myPostCount}
                  onSignIn={auth.signIn}
                />
              </Suspense>
            </div>
          </div>
        ) : activeTab === "subscriptions" ? (
          <div className="flex min-h-0 flex-1 flex-col bg-background">
            <TopTabs className={topTabsStaticClass} ctx={topTabsCtx} />
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Suspense fallback={<PanelSkeleton />}>
                <SubscriptionsPanel handle={me} userId={auth.user?.id} onSignIn={auth.signIn} />
              </Suspense>
            </div>
          </div>
        ) : activeTab === "foryou" && feedTab === "groups" && !offlineMode ? (
          <div className="relative flex min-h-0 flex-1 flex-col bg-background">
            <TopTabs className={topTabsClass} ctx={topTabsCtx} />
            <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto pt-2">
              <Suspense fallback={<PanelSkeleton />}>
                <GroupsPanel />
              </Suspense>
            </div>
          </div>
        ) : activeTab === "foryou" && isUk && feedTab === "facebook" && !offlineMode ? (
          <div className="relative flex min-h-0 flex-1 flex-col bg-black">
            <TopTabs className={topTabsClass} ctx={topTabsCtx} />
            <Suspense fallback={<PanelSkeleton />}>
              <FacebookPanel />
            </Suspense>
          </div>
        ) : activeTab === "foryou" && feedTab === "dating" && !offlineMode ? (
          <div className="relative flex min-h-0 flex-1 flex-col bg-background">
            <TopTabs className={topTabsClass} ctx={topTabsCtx} />
            <Suspense fallback={<PanelSkeleton />}>
              <DatingPanel />
            </Suspense>
          </div>
        ) : activeTab === "inbox" ? (
          <div className="flex min-h-0 flex-1 flex-col bg-background text-white">
            <TopTabs className={topTabsStaticClass} ctx={topTabsCtx} />
            <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background">
              <div className="sticky top-0 z-10 border-b border-white/10 bg-background/95 backdrop-blur">
                <div className="mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
                  <div>
                    <h2 className="font-display text-xl font-bold text-white sm:text-2xl">Inbox</h2>
                    <p className="mt-0.5 text-xs text-white/60 tabular-nums">
                      {notifications.length === 0
                        ? "All your notifications in one place"
                        : `${notifications.length} notification${notifications.length === 1 ? "" : "s"}${
                            unreadCount > 0 ? ` · ${unreadCount} unread` : ""
                          }`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 rounded-full border-white/15 bg-white/[0.04] px-3 text-xs font-semibold text-white hover:bg-white/10"
                      onClick={() => setNotificationFilter((f) => (f === "all" ? "unread" : "all"))}
                    >
                      {notificationFilter === "all" ? "Unread only" : "Show all"}
                    </Button>
                    {unreadCount > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 rounded-full px-3 text-xs font-semibold text-white/80 hover:bg-white/10 hover:text-white"
                        onClick={markAllRead}
                      >
                        Mark all read
                      </Button>
                    )}
                    <Link
                      to="/messages"
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 text-xs font-semibold text-white transition hover:bg-white/20"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      Messages
                    </Link>
                  </div>
                </div>
              </div>

              <StoriesTray
                followingHandles={followingList}
                ownHandle={auth.handle}
                ownAvatar={auth.avatar}
                onOpenCreator={() =>
                  guardOnboarding(() => (auth.user ? setStoryCreatorOpen(true) : auth.signIn()))
                }
                onOpenProfile={(handle) =>
                  void navigate({ to: "/u/$username", params: { username: handle } })
                }
                onOpenPost={(meta) => {
                  if (meta.kind === "full") {
                    void navigate({ to: "/watch/$id", params: { id: meta.postId } });
                  } else {
                    void navigate({
                      to: "/u/$username",
                      params: { username: meta.author },
                      search: { video: meta.postId },
                    });
                  }
                }}
              />

              <div className="mx-auto w-full max-w-2xl space-y-3 px-6 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-6">
                {followRequests.length > 0 && (
                  <section
                    aria-label="Follow Requests"
                    className="mb-4 space-y-2 rounded-2xl border border-white/15 bg-card p-4"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-white">Follow Requests</h3>
                      <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-bold text-white">
                        {followRequests.length}
                      </span>
                    </div>
                    <div className="space-y-3">
                      {followRequests.map((req) => (
                        <div
                          key={req.id}
                          data-testid={`follow-request-card-${req.requester_username}`}
                          className="overflow-hidden rounded-xl border border-white/15 bg-background/60"
                        >
                          <div className="h-20 w-full overflow-hidden">
                            <ProfileBannerBackdrop
                              coverUrl={req.cover_url}
                              coverHidden={req.cover_hidden}
                              displayName={req.display_name || req.requester_username}
                              compact
                            />
                          </div>
                          <div className="flex items-center justify-between gap-3 px-3 pb-3 pt-2">
                            <Link
                              to="/u/$username"
                              params={{ username: req.requester_username }}
                              className="flex min-w-0 flex-1 items-center gap-3"
                            >
                              <UserAvatar
                                username={req.requester_username}
                                userId={req.requester_id}
                                avatarUrl={req.avatar_url}
                                alt={`@${req.requester_username}`}
                                className="-mt-7 h-12 w-12 border-2 border-white bg-primary text-sm font-bold text-primary-foreground shadow-md"
                              />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-bold text-white">
                                  @{req.requester_username}
                                </p>
                                {req.display_name && (
                                  <p className="truncate text-xs text-white/60">
                                    {req.display_name}
                                  </p>
                                )}
                              </div>
                            </Link>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                disabled={respondingRequestId === req.id}
                                onClick={() => void handleRespondFollowRequest(req, true)}
                                className="h-8 rounded-full bg-white px-3 text-xs font-bold text-black"
                              >
                                Approve
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={respondingRequestId === req.id}
                                onClick={() => void handleRespondFollowRequest(req, false)}
                                className="h-8 rounded-full border-white/25 bg-transparent px-3 text-xs font-semibold text-white"
                              >
                                Decline
                              </Button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {inboxLoading && notifications.length === 0 ? (
                  <InboxSkeleton count={5} />
                ) : filteredNotifications.length === 0 && followRequests.length === 0 ? (
                  notificationFilter === "unread" && inboxHasMore && inboxLoadingMore ? (
                    <InboxSkeleton count={3} />
                  ) : (
                    <div className="rounded-xl border bg-card p-4 text-sm text-card-foreground">
                      {notificationFilter === "unread"
                        ? "No unread notifications"
                        : "No notifications"}
                    </div>
                  )
                ) : (
                  filteredNotifications.map((n) => {
                    const matchedReq =
                      n.type === "follow_request" && n.actor_user_id
                        ? followRequests.find((r) => r.requester_id === n.actor_user_id)
                        : undefined;
                    return (
                      <InboxNotificationCard
                        key={n.id}
                        notification={n}
                        actor={n.actor_user_id ? inboxActors.get(n.actor_user_id) : undefined}
                        video={n.video_id ? inboxVideos.get(n.video_id) : undefined}
                        onSelect={(item) => void handleNotificationClick(item)}
                        pendingRequest={matchedReq}
                        responding={matchedReq ? respondingRequestId === matchedReq.id : false}
                        onRespondFollowRequest={(req, accept) =>
                          void handleRespondFollowRequest(req, accept)
                        }
                      />
                    );
                  })
                )}
                {inboxLoadingMore && <ListRowSkeleton count={2} />}
                {inboxHasMore && !inboxLoadingMore && notifications.length > 0 && (
                  <div className="flex justify-center pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="border-white/20 bg-transparent text-white"
                      onClick={() => void loadNotificationsPage(true)}
                    >
                      Load more notifications
                    </Button>
                  </div>
                )}
                <div id="inbox-scroll-sentinel" className="h-8 w-full" />
              </div>
            </div>
          </div>
        ) : (
          <>
            <header
              className={`shrink-0 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+5.75rem)] md:px-10 md:pb-2 md:pt-6 ${showTopTabs ? "hidden md:block" : ""}`}
            >
              <h2 className="break-words font-display text-base md:text-3xl">{title}</h2>
              <p className="hidden text-sm text-muted-foreground md:block">{sub}</p>
            </header>

            {christmas &&
              !challengeHidden &&
              activeTab === "foryou" &&
              feedTab === "foryou" &&
              !offlineMode &&
              !query.trim() && (
                <div className="christmas-banner relative mx-3 mb-2 flex shrink-0 items-center gap-2.5 rounded-2xl px-3 py-2.5 text-white shadow-lg md:mx-10">
                  <span className="text-2xl" aria-hidden>
                    🎄
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-bold leading-tight">
                      #CoolerupChristmas Challenge: Post Christmas video!
                    </p>
                    <p className="text-[11px] leading-tight text-white/80">
                      Nov 15 2026 – Jan 1 2027
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      guardOnboarding(() => (auth.user ? setRecordingOpen(true) : auth.signIn()))
                    }
                    className="shrink-0 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-black"
                  >
                    Post
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss Christmas challenge"
                    onClick={() => {
                      setChallengeHidden(true);
                      try {
                        window.sessionStorage.setItem("loop-christmas-challenge-hidden", "1");
                      } catch {
                        /* ignore */
                      }
                    }}
                    className="shrink-0 text-white/70"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

            <div className="relative flex min-h-0 flex-1 flex-col bg-background">
              <TopTabs className={topTabsFeedClass} ctx={topTabsCtx} />
              <div
                ref={feedScrollRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const count = shownRef.current.length;
                  if (el.clientHeight <= 0 || count === 0) return;
                  const exactPos = el.scrollTop / el.clientHeight;
                  const nearestIdx = Math.max(0, Math.min(count - 1, Math.round(exactPos)));
                  const distancePx = Math.abs(el.scrollTop - nearestIdx * el.clientHeight);
                  if (scrollSettleTimerRef.current !== null) {
                    window.clearTimeout(scrollSettleTimerRef.current);
                    scrollSettleTimerRef.current = null;
                  }
                  if (distancePx <= 2) {
                    commitFeedScrollIndex(el);
                    return;
                  }
                  scrollSettleTimerRef.current = window.setTimeout(() => {
                    scrollSettleTimerRef.current = null;
                    commitFeedScrollIndex(el);
                  }, 140);
                }}
                className="no-scrollbar min-h-0 flex-1 snap-y snap-mandatory overflow-y-scroll overscroll-contain [overflow-anchor:none]"
              >
                {error && !offlineMode && !(videos && videos.length > 0) && (
                  <div className="space-y-3 p-6 text-center">
                    <p className="text-sm text-muted-foreground">
                      {localModeAvailable
                        ? "Couldn't load videos. Refresh to try again, or watch your device videos in local mode."
                        : "Couldn't load videos. Refresh to try again."}
                    </p>
                    {localModeAvailable && (
                      <Link
                        to="/local"
                        className="inline-flex rounded-md border px-4 py-2 text-sm font-medium"
                      >
                        Open local mode
                      </Link>
                    )}
                  </div>
                )}
                {((!error && videos === null && activeTab !== "saved" && activeTab !== "friends") ||
                  (activeTab === "friends" && friendsLoading && shown.length === 0)) && (
                  <FeedLoadingSpinner
                    label={activeTab === "friends" ? "Loading friends' videos" : "Loading videos"}
                    className="h-full bg-black"
                    spinnerClassName="h-7 w-7"
                  />
                )}
                {(!error || offlineMode) &&
                  (videos || activeTab === "saved" || activeTab === "friends") &&
                  !(activeTab === "friends" && friendsLoading) &&
                  shown.length === 0 && (
                    <Empty
                      text={
                        activeTab === "saved"
                          ? "No saved videos yet. Tap Share → Save for offline on any video."
                          : activeTab === "foryou" && feedTab === "live"
                            ? "No LIVE now"
                            : activeTab === "following"
                              ? "Follow creators to see their videos here."
                              : activeTab === "friends"
                                ? !auth.user
                                  ? "Sign in and follow each other with friends to see their videos here."
                                  : friendsList.length === 0
                                    ? "Follow people who follow you back to see friends' videos here."
                                    : "No videos from your friends yet."
                                : "Nothing here yet."
                      }
                    />
                  )}
                {shown.map((v, idx) => (
                  <div
                    key={`${activeTab}-${v.id}`}
                    data-feed-slot="true"
                    data-video-id={v.id}
                    className="h-full w-full shrink-0 snap-start snap-always"
                  >
                    {Math.abs(idx - activeVideoIndex) <= 3 ? (
                      <VideoCard
                        video={v}
                        liked={liked.has(v.id)}
                        muted={muted}
                        onToggleMute={handleToggleMute}
                        onAutoMute={handleAutoMute}
                        onLikeChange={handleLikeChange}
                        isFollowing={followingList.includes(v.username)}
                        onFollowChange={handleFollowChange}
                        isSaved={savedIds.has(v.id)}
                        onSavedChange={handleSavedChange}
                        repostedBy={repostBy.get(v.id) ?? v.reposted_by ?? null}
                        posterUsername={v.poster_username ?? v.username}
                        preloadMode={preloadModeFor(idx, activeVideoIndex, { lite, lowData })}
                        onBrokenVideo={handleBrokenVideo}
                        overlayBottomNav={
                          custom.bottomNavPosition === "bottom" && !commentsSheetOpen
                        }
                        nestedSnap
                      />
                    ) : (
                      <div className="h-full w-full bg-black" aria-hidden="true" />
                    )}
                  </div>
                ))}
                {loadingMore && shown.length > 0 && <FeedLoadingSpinner />}
                <div id="scroll-sentinel" className="h-10 w-full" />
              </div>
            </div>
          </>
        )}

        {!commentsSheetOpen && (
          <nav
            aria-label="Phone navigation"
            style={
              bottomNavLayout.visibleCount !== 7
                ? {
                    gridTemplateColumns: `repeat(${bottomNavLayout.visibleCount}, minmax(0, 1fr))`,
                  }
                : undefined
            }
            className={`${custom.bottomNavPosition === "hidden" ? "hidden " : ""}mobile-bottom-nav grid w-full grid-cols-7 place-items-center gap-0 rounded-none border-0 px-0 md:hidden ${
              custom.bottomNavPosition === "top"
                ? isFeedView
                  ? "order-first shrink-0 border-b border-white/10 bg-black pt-[env(safe-area-inset-top)]"
                  : "order-first shrink-0 border-b border-white/10 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur"
                : isFeedView
                  ? "absolute inset-x-0 bottom-0 z-30 border-t border-white/10 bg-black"
                  : "shrink-0 border-t border-white/10 bg-background/95 backdrop-blur"
            }`}
          >
            {NAV.filter((n) => n.id === "foryou").map(({ id, label }) => {
              const isCurrent = activeTab === id;
              return (
                <Button
                  key={id}
                  variant="ghost"
                  style={{ order: bottomNavLayout.orderMap.home }}
                  onClick={() => {
                    setTab(id);
                    setFeedTab("foryou");
                  }}
                  aria-current={isCurrent ? "page" : undefined}
                  className={`${bottomNavLayout.hiddenSet.has("home") ? "hidden " : ""}h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[22px] ${
                    isCurrent
                      ? "font-semibold text-white"
                      : "font-medium text-white/60 hover:text-white"
                  }`}
                >
                  <HomeNavIcon active={isCurrent} />
                  {custom.showBottomNavLabels && label}
                </Button>
              );
            })}
            <Button
              variant="ghost"
              aria-label="Friends"
              style={{ order: bottomNavLayout.orderMap.friends }}
              onClick={() => {
                setTab("friends");
                setActiveVideoIndex(0);
                requestAnimationFrame(() => feedScrollRef.current?.scrollTo({ top: 0 }));
              }}
              aria-current={activeTab === "friends" ? "page" : undefined}
              className={`${bottomNavLayout.hiddenSet.has("friends") ? "hidden " : ""}h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[22px] ${
                activeTab === "friends"
                  ? "font-semibold text-white"
                  : "font-medium text-white/60 hover:text-white"
              }`}
            >
              <Users />
              {custom.showBottomNavLabels && "Friends"}
            </Button>
            <Link
              to="/search"
              aria-label="Search"
              style={{ order: bottomNavLayout.orderMap.search }}
              className={`${bottomNavLayout.hiddenSet.has("search") ? "hidden " : ""}flex h-14 w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none font-medium whitespace-nowrap text-white/60 transition-colors hover:text-white [&_svg]:size-[22px]`}
            >
              <Search />
              {custom.showBottomNavLabels && "Search"}
            </Link>
            <Button
              aria-label="Create video or go live"
              style={{ order: bottomNavLayout.orderMap.create }}
              onClick={() =>
                guardOnboarding(() => (auth.user ? setCreateMenuOpen(true) : auth.signIn()))
              }
              className={`${bottomNavLayout.hiddenSet.has("create") ? "hidden " : ""}m-auto h-8 w-11 rounded-[9px] create-split-accent px-0 text-white shadow-[0_4px_14px_var(--create-side-shadow)] [&_svg]:size-6`}
            >
              <Plus strokeWidth={2.75} />
            </Button>
            {NAV.filter((n) => n.id === "inbox").map(({ id, label }) => {
              const isCurrent = activeTab === id;
              return (
                <Fragment key={id}>
                  <Button
                    variant="ghost"
                    style={{ order: bottomNavLayout.orderMap.inbox }}
                    onClick={() => setTab(id)}
                    aria-current={isCurrent ? "page" : undefined}
                    className={`${bottomNavLayout.hiddenSet.has("inbox") ? "hidden " : ""}relative h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[22px] ${
                      isCurrent
                        ? "font-semibold text-white"
                        : "font-medium text-white/60 hover:text-white"
                    }`}
                  >
                    <span className="relative">
                      <InboxNavIcon active={isCurrent} />
                      {unreadCount > 0 && (
                        <span className="absolute -right-2 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#fe2c55] px-1 text-[9px] font-bold tabular-nums text-white">
                          {unreadCount > 99 ? "99+" : unreadCount}
                        </span>
                      )}
                    </span>
                    {custom.showBottomNavLabels && label}
                  </Button>
                </Fragment>
              );
            })}
            <Link
              to="/maps"
              aria-label="Maps"
              style={{ order: bottomNavLayout.orderMap.maps }}
              className={`${bottomNavLayout.hiddenSet.has("maps") ? "hidden " : ""}flex h-14 w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none font-medium whitespace-nowrap text-white/60 transition-colors hover:text-white [&_svg]:size-[22px]`}
            >
              <MapPin />
              {custom.showBottomNavLabels && "Maps"}
            </Link>
            {auth.user && auth.handle ? (
              <Link
                to="/u/$username"
                params={{ username: auth.handle }}
                aria-label="Profile"
                style={{ order: bottomNavLayout.orderMap.profile }}
                className={`${bottomNavLayout.hiddenSet.has("profile") ? "hidden " : ""}flex h-14 w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none font-medium whitespace-nowrap text-white/75 transition-colors hover:text-white [&_svg]:size-[22px]`}
              >
                <User />
                {custom.showBottomNavLabels && "Profile"}
              </Link>
            ) : (
              <Button
                variant="ghost"
                aria-label="Profile"
                style={{ order: bottomNavLayout.orderMap.profile }}
                onClick={() => auth.signIn()}
                className={`${bottomNavLayout.hiddenSet.has("profile") ? "hidden " : ""}h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none font-medium whitespace-nowrap text-white/75 transition-colors hover:text-white [&_svg]:size-[22px]`}
              >
                <User />
                {custom.showBottomNavLabels && "Profile"}
              </Button>
            )}
          </nav>
        )}
      </main>

      {custom.showRightPanel && (
        <aside
          className={`hidden w-72 shrink-0 flex-col justify-center p-6 xl:flex ${
            custom.sidebarPosition === "right"
              ? "order-1 border-r border-white/10"
              : "order-3 border-l border-white/10"
          }`}
        >
          {homeJsonLd && (
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: homeJsonLd }} />
          )}
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-7">
            <p className="font-display text-3xl leading-[0.98]">
              LESS PERFECT.
              <br />
              <span className="text-primary">MORE REAL.</span>
            </p>
            <p className="mt-4 text-sm text-muted-foreground">The world wants your point of view</p>
            <button
              onClick={() =>
                guardOnboarding(() => (auth.user ? setRecordingOpen(true) : auth.signIn()))
              }
              className="mt-6 w-full rounded-full border border-primary/80 py-2.5 text-sm font-bold text-primary transition hover:bg-primary hover:text-primary-foreground"
            >
              Share yours
            </button>
            <div className="mt-4 flex items-center justify-center gap-4 text-xs text-muted-foreground">
              <Link
                to="/updates"
                className="underline-offset-4 hover:text-foreground hover:underline"
              >
                Updates &amp; Stats
              </Link>
              <Link
                to="/about"
                className="underline-offset-4 hover:text-foreground hover:underline"
              >
                About
              </Link>
              <Link
                to="/customize"
                className="underline-offset-4 hover:text-foreground hover:underline"
              >
                Customize
              </Link>
            </div>
          </div>
        </aside>
      )}

      {createMenuMounted && (
        <Suspense fallback={null}>
          <LiveStreamDialog
            open={createMenuOpen}
            onOpenChange={(next) => {
              setCreateMenuOpen(next);
              if (!next) setLiveWatchHost(null);
            }}
            {...(auth.user?.id ? { userId: auth.user.id } : {})}
            username={auth.handle}
            {...(liveWatchHost
              ? { initialHost: { userId: liveWatchHost.userId, username: liveWatchHost.username } }
              : {})}
            onRecord={() => setRecordingOpen(true)}
            onPhoto={() => setPhotoOpen(true)}
            onUpload={() =>
              guardOnboarding(() => {
                setUploadInitialFiles(null);
                setUploadFull(false);
                setUploading(true);
              })
            }
            onTemplates={() => guardOnboarding(() => setTemplateStudioOpen(true))}
            onStory={() =>
              guardOnboarding(() => (auth.user ? setStoryCreatorOpen(true) : auth.signIn()))
            }
          />
        </Suspense>
      )}

      {templateStudioOpen && (
        <Suspense fallback={null}>
          <TikTokTemplateStudio
            open={templateStudioOpen}
            onClose={() => setTemplateStudioOpen(false)}
            userId={auth.user?.id}
            authorHandle={auth.handle}
            profileLinks={auth.profile?.links}
            onExported={(exportedFile) => {
              if (!auth.user) {
                toast.success("Sign in to post your template video");
                auth.signIn();
                return;
              }
              setUploadInitialFiles([exportedFile]);
              setUploadFull(false);
              setUploading(true);
            }}
          />
        </Suspense>
      )}

      {storyCreatorOpen && auth.user && (
        <Suspense fallback={null}>
          <StoryCreatorDialog
            open={storyCreatorOpen}
            username={auth.handle ?? auth.onboarding.username}
            onClose={() => setStoryCreatorOpen(false)}
          />
        </Suspense>
      )}

      {uploading && auth.user && (
        <Suspense fallback={null}>
          <UploadDialog
            defaultUsername={auth.handle ?? auth.onboarding.username ?? "user"}
            full={uploadFull}
            initialFiles={uploadInitialFiles ?? undefined}
            onClose={() => {
              setUploading(false);
              setUploadInitialFiles(null);
            }}
            onDone={() => {
              setUploading(false);
              setUploadInitialFiles(null);
              setTab("foryou");
              load();
            }}
          />
        </Suspense>
      )}

      {photoOpen && (
        <Suspense fallback={null}>
          <PhotoDialog
            open={photoOpen}
            onOpenChange={setPhotoOpen}
            username={auth.handle}
            onPosted={() => {
              setTab("foryou");
              load();
            }}
          />
        </Suspense>
      )}

      {recordingOpen && (
        <Suspense fallback={null}>
          <RecordDialog
            open={recordingOpen}
            onOpenChange={setRecordingOpen}
            username={auth.handle}
            onUploadInstead={() => setUploading(true)}
            onPosted={() => {
              setTab("foryou");
              load();
            }}
          />
        </Suspense>
      )}

      {inboxViewer && (
        <div className="fixed inset-0 z-40 bg-black">
          <button
            type="button"
            aria-label="Close video"
            onClick={() => setInboxViewer(null)}
            className="absolute left-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-50 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur"
          >
            <X className="h-5 w-5" />
          </button>
          <div className="h-dvh w-full">
            <VideoCard
              video={inboxViewer.video}
              liked={liked.has(inboxViewer.video.id)}
              muted={muted}
              onToggleMute={handleToggleMute}
              onLikeChange={handleLikeChange}
              isFollowing={followingList.includes(inboxViewer.video.username)}
              onFollowChange={handleFollowChange}
              isSaved={savedIds.has(inboxViewer.video.id)}
              onSavedChange={handleSavedChange}
              repostedBy={
                repostBy.get(inboxViewer.video.id) ?? inboxViewer.video.reposted_by ?? null
              }
              posterUsername={inboxViewer.video.poster_username ?? inboxViewer.video.username}
              initialShowComments={inboxViewer.openComments}
              highlightComment={inboxViewer.highlightComment ?? null}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex h-full items-center justify-center text-muted-foreground">{text}</div>
  );
}
