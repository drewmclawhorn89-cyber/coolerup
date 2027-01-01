import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Bell,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  Ellipsis,
  EyeOff,
  Film,
  Gauge,
  Globe,
  Heart,
  Home,
  Lock,
  MessageCircle,
  MapPin,
  Music,
  Pencil,
  Play,
  Plus,
  Radio,
  Repeat2,
  Search,
  Settings,
  Share2,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Upload,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SoundBar } from "@/components/SoundBar";
import { FeedLoadingSpinner } from "@/components/FeedLoadingSpinner";
import { LocalCreateModal } from "@/components/LocalCreateModal";
import { NewYearsCountdown } from "@/components/NewYearsCountdown";
import { isNewYearsBannerVisible, useNewYearsClock } from "@/lib/newYears";
import { useLocalModeAvailable } from "@/lib/localModeSunset";
import {
  LocalCommentsSheet,
  LocalGroupsView,
  LocalInboxView,
  LocalMessagesView,
  LocalMusicView,
  LocalProfileView,
  LocalSettingsView,
  LocalShopView,
  LocalVideosTheaterView,
} from "@/components/LocalPanels";
import { scrollToNextFeedCard, setAutoNextEnabled, useAutoNext } from "@/lib/autoNext";
import { computeVideoMediaLayout } from "@/lib/videoFit";
import { haptic } from "@/lib/prefs";
import {
  resolveBottomNavLayout,
  resolveTopTabsConfig,
  useAppCustomization,
  type TopTabsPosition,
} from "@/lib/appCustomization";
import {
  addLocalAudio,
  addLocalMediaFile,
  addLocalMessage,
  addLocalStory,
  cleanLocalVideoTitle,
  clearAllLocalMedia,
  filterAndOrderLocalFeed,
  formatLocalAddedTime,
  formatLocalBytes,
  listLocalAudio,
  listLocalVideos,
  markAllLocalNotificationsRead,
  normalizeLocalHandle,
  pushLocalNotification,
  readAllLocalMeta,
  readLocalCollections,
  readLocalFollows,
  readLocalMessages,
  readLocalNotifications,
  readLocalProfile,
  readLocalStories,
  removeLocalAudio,
  removeLocalStory,
  removeLocalVideo,
  saveLocalCollection,
  shuffleLocalFeed,
  toggleLocalFollow,
  updateLocalVideoMeta,
  writeLocalProfile,
  type LocalAudioTrack,
  type LocalCollection,
  type LocalComment,
  type LocalNoteMessage,
  type LocalNotification,
  type LocalProfile,
  type LocalStory,
  type LocalVideo,
  type LocalVideoMetaMap,
} from "@/lib/localVideos";

export const Route = createFileRoute("/local")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Local mode — Coolerup" },
      {
        name: "description",
        content: "Watch, create, and organize videos on your device. Nothing is uploaded.",
      },
      { property: "og:title", content: "Local mode — Coolerup" },
      {
        property: "og:description",
        content: "A full device-only Coolerup experience. Nothing leaves this device.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: LocalPage,
});

type LocalTab =
  | "home"
  | "foryou"
  | "explore"
  | "following"
  | "friends"
  | "saved"
  | "liked"
  | "videos"
  | "music"
  | "shop"
  | "groups"
  | "inbox"
  | "messages"
  | "profile"
  | "settings";

const HEADERS: Record<LocalTab, [string, string]> = {
  home: ["Home", "Your local mix on this device"],
  foryou: ["For You", "A fresh clip with every scroll"],
  explore: ["Explore", "Most loved on your device"],
  following: ["Following", "Device creators you follow"],
  friends: ["Friends", "Clips from friends on this device"],
  saved: ["Saved", "Bookmarked clips ready anytime"],
  liked: ["Liked", "Everything you've hearted"],
  videos: ["Videos", "Widescreen player & local library"],
  music: ["Music", "Device audio tracks & video sounds"],
  shop: ["Shop", "Free Coolerup themes & appearance packs"],
  groups: ["Groups", "Playlists & collections on this device"],
  inbox: ["Inbox", "Your stories & local activity"],
  messages: ["Messages", "Notes & creator threads on this device"],
  profile: ["Profile", "Your local profile & media grid"],
  settings: ["Settings", "Playback, themes & device storage"],
};

const SIDEBAR_NAV: { id: LocalTab; label: string; icon: typeof Home }[] = [
  { id: "foryou", label: "Home", icon: Home },
  { id: "explore", label: "Explore", icon: Users },
  { id: "following", label: "Following", icon: Users },
  { id: "shop", label: "Shop", icon: ShoppingBag },
  { id: "inbox", label: "Inbox", icon: Bell },
];

const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

let activeLocalVideoEl: HTMLVideoElement | null = null;
let lastLocalAutoMuteAt = 0;

function claimLocalPlayback(el: HTMLVideoElement) {
  if (activeLocalVideoEl && activeLocalVideoEl !== el) {
    try {
      activeLocalVideoEl.pause();
    } catch {
      /* ignore */
    }
  }
  activeLocalVideoEl = el;
}

function releaseLocalPlayback(el: HTMLVideoElement | null) {
  if (el && activeLocalVideoEl === el) {
    activeLocalVideoEl = null;
  }
}

function useBlobUrl(blob: Blob | null, enabled: boolean): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!blob || !enabled) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob, enabled]);
  return url;
}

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

function TikTokCommentIcon({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className={className}>
      <path
        d="M18 4C9.716 4 3 9.79 3 16.935c0 3.745 1.842 7.118 4.782 9.485-.193 1.72-.96 3.553-2.207 4.79-.34.337-.09.913.385.885 2.752-.163 5.71-1.087 7.64-2.435 1.38.397 2.863.61 4.4.61 8.284 0 15-5.79 15-12.935C33 9.79 26.284 4 18 4Z"
        fill="#ffffff"
      />
      <circle cx="11.75" cy="17" r="1.95" fill="#18181b" />
      <circle cx="18" cy="17" r="1.95" fill="#18181b" />
      <circle cx="24.25" cy="17" r="1.95" fill="#18181b" />
    </svg>
  );
}

function TikTokShareIcon({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" className={className}>
      <path
        d="M21.2 6.8c-.45-.44-1.22-.12-1.22.5v4.92C11.35 12.66 5.2 18.2 4.2 27.6c-.07.65.72.97 1.13.45 3.16-4.01 7.62-6.12 14.65-6.25v5.02c0 .63.77.95 1.22.51l11.24-10.02a.72.72 0 0 0 0-1.07L21.2 6.8Z"
        fill="currentColor"
      />
    </svg>
  );
}

function SoundDisc({ spinning, coverUrl }: { spinning?: boolean; coverUrl?: string | null }) {
  return (
    <span
      className={`relative flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-zinc-700 via-zinc-900 to-black p-2 shadow-[0_4px_16px_rgba(0,0,0,0.65)] ring-1 ring-white/15 ${
        spinning ? "animate-spin-slow" : ""
      }`}
    >
      <span className="pointer-events-none absolute inset-[3px] rounded-full border border-white/10" />
      <span className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-zinc-800">
        {coverUrl ? (
          <img src={coverUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <Music className="h-4 w-4 text-white drop-shadow" />
        )}
      </span>
    </span>
  );
}

function SoundRailLabel({ title }: { title: string }) {
  return (
    <span
      className="mt-0.5 block h-[13px] w-[72px] truncate text-center text-[10px] font-bold leading-[13px] text-white drop-shadow"
      aria-hidden
    >
      {title}
    </span>
  );
}

function RailButton({
  children,
  label,
  onClick,
  pressed,
  activeClass = "text-white",
  ariaLabel,
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  onContextMenu,
}: {
  children: React.ReactNode;
  label: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  pressed?: boolean;
  activeClass?: string;
  ariaLabel?: string;
  onPointerDown?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onContextMenu?: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerCancel}
      onContextMenu={onContextMenu}
      className="flex touch-manipulation select-none flex-col items-center bg-transparent p-0 focus-visible:outline-none"
    >
      <span className="flex items-center justify-center">{children}</span>
      <span
        className={`mt-0.5 block h-[14px] text-[12px] font-semibold tabular-nums leading-[14px] [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] ${
          pressed ? activeClass : "text-white"
        }`}
      >
        {label}
      </span>
    </button>
  );
}

type TopTabItem = {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  active: boolean;
  children?: TopTabItem[];
};

function LocalTopTabs({
  className = "",
  items,
  position = "top",
  onSearch,
  onLive,
}: {
  className?: string;
  items: TopTabItem[];
  position?: TopTabsPosition;
  onSearch: () => void;
  onLive: () => void;
}) {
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

  useEffect(() => {
    measure();
    const strip = stripRef.current;
    if (!strip || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [measure, items.length]);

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

  const arrowClass =
    "flex h-6 w-5 shrink-0 items-center justify-center rounded-full text-white/75 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] transition hover:text-white disabled:pointer-events-none disabled:opacity-20";
  const mask = ends.atEnd
    ? undefined
    : "linear-gradient(to right, black 0, black calc(100% - 20px), transparent 100%)";

  if (position === "hidden") return null;

  return (
    <div className={className}>
      <button
        type="button"
        onClick={onLive}
        aria-label="Open local LIVE studio"
        title="LIVE"
        className="mr-0.5 flex h-8 w-8 shrink-0 items-center justify-center drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] transition hover:opacity-80"
      >
        <LiveTvIcon />
      </button>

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

function renderCaptionParts(text: string, onHashtagClick: (tag: string) => void) {
  const parts = text.split(/(#[\w-]+)/g);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    part.startsWith("#") ? (
      <button
        key={idx}
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onHashtagClick(part);
        }}
        className="pointer-events-auto font-semibold text-white hover:underline"
      >
        {part}
      </button>
    ) : (
      part
    ),
  );
}

function LocalPage() {
  const available = useLocalModeAvailable();
  const navigate = Route.useNavigate();

  useEffect(() => {
    if (!available) {
      void navigate({ to: "/", replace: true });
    }
  }, [available, navigate]);

  if (!available) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-black px-6 text-center text-white">
        <div className="max-w-sm space-y-4">
          <h1 className="font-display text-2xl font-bold">Local mode has ended</h1>
          <p className="text-sm text-white/65">Local mode has been turned off.</p>
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:bg-white/90"
          >
            Go to Coolerup
          </Link>
        </div>
      </main>
    );
  }

  return <LocalPageActive />;
}

function LocalPageActive() {
  const navigate = Route.useNavigate();
  const custom = useAppCustomization();
  const [items, setItems] = useState<LocalVideo[]>([]);
  const [audioTracks, setAudioTracks] = useState<LocalAudioTrack[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [tab, setTab] = useState<LocalTab>("foryou");
  const [metaMap, setMetaMap] = useState<LocalVideoMetaMap>(() => readAllLocalMeta());
  const [profile, setProfile] = useState<LocalProfile>(() => readLocalProfile());
  const [follows, setFollows] = useState<string[]>(() => readLocalFollows());
  const [notifications, setNotifications] = useState<LocalNotification[]>(() =>
    readLocalNotifications(),
  );
  const [stories, setStories] = useState<LocalStory[]>(() => readLocalStories());
  const [messages, setMessages] = useState<LocalNoteMessage[]>(() => readLocalMessages());
  const [collections, setCollections] = useState<LocalCollection[]>(() => readLocalCollections());

  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [fitPreference, setFitPreference] = useState<"auto" | "cover" | "contain">("auto");
  const [activeIndex, setActiveIndex] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draggingFiles, setDraggingFiles] = useState(false);

  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [commentsTargetId, setCommentsTargetId] = useState<string | null>(null);
  const [soundPickerVideoId, setSoundPickerVideoId] = useState<string | null>(null);

  const [editingVideo, setEditingVideo] = useState<LocalVideo | null>(null);
  const [editCaption, setEditCaption] = useState("");
  const [editCreator, setEditCreator] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editPrivate, setEditPrivate] = useState(false);

  const [confirmRemoveItem, setConfirmRemoveItem] = useState<LocalVideo | null>(null);

  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSettleTimerRef = useRef<number | null>(null);
  const wheelLockUntilRef = useRef(0);
  const pendingJumpIdRef = useRef<string | null>(null);
  const autoNext = useAutoNext();
  const newYearsNow = useNewYearsClock();
  const [newYearsMounted, setNewYearsMounted] = useState(false);
  useEffect(() => setNewYearsMounted(true), []);
  const showNewYears = newYearsMounted && isNewYearsBannerVisible(newYearsNow);

  useEffect(() => {
    let active = true;
    Promise.all([listLocalVideos(), listLocalAudio()])
      .then(([vids, tracks]) => {
        if (!active) return;
        setItems(shuffleLocalFeed(vids));
        setAudioTracks(tracks);
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : "Couldn't open device storage.");
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Re-mix the local library when returning to the foreground after >= 5 min away,
  // matching online feed session re-shuffling behavior.
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (!hiddenAt || Date.now() - hiddenAt < 5 * 60_000) return;
      hiddenAt = 0;
      setItems((prev) => (prev.length > 1 ? shuffleLocalFeed(prev) : prev));
      setActiveIndex(0);
      if (feedScrollRef.current) feedScrollRef.current.scrollTop = 0;
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const totalBytes = useMemo(
    () =>
      items.reduce((sum, item) => sum + item.blob.size, 0) +
      audioTracks.reduce((sum, track) => sum + track.blob.size, 0),
    [audioTracks, items],
  );

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  const shown = useMemo(
    () =>
      filterAndOrderLocalFeed({
        items,
        metaMap,
        tab,
        follows,
        myHandle: profile.handle,
        query,
      }),
    [follows, items, metaMap, profile.handle, query, tab],
  );

  const isFeedTab =
    tab === "home" ||
    tab === "foryou" ||
    tab === "explore" ||
    tab === "following" ||
    tab === "friends" ||
    tab === "saved" ||
    tab === "liked";

  useEffect(() => {
    setActiveIndex((prev) => {
      if (shown.length === 0) return 0;
      return Math.min(prev, shown.length - 1);
    });
  }, [shown.length]);

  const scrollToFeedIndex = useCallback((idx: number, behavior: ScrollBehavior = "auto") => {
    setActiveIndex(idx);
    requestAnimationFrame(() => {
      const el = feedScrollRef.current;
      if (!el || el.clientHeight <= 0) return;
      el.scrollTo({ top: idx * el.clientHeight, behavior });
    });
  }, []);

  const selectTab = useCallback((next: LocalTab) => {
    setTab(next);
    setActiveIndex(0);
    requestAnimationFrame(() => {
      feedScrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
    });
  }, []);

  useEffect(() => {
    const targetId = pendingJumpIdRef.current;
    if (!targetId || tab !== "foryou" || query.trim() !== "") return;
    pendingJumpIdRef.current = null;
    const idx = shown.findIndex((x) => x.id === targetId);
    if (idx >= 0) scrollToFeedIndex(idx, "auto");
  }, [query, scrollToFeedIndex, shown, tab]);

  const jumpToVideoId = useCallback((videoId: string) => {
    pendingJumpIdRef.current = videoId;
    setTab("foryou");
    setQuery("");
  }, []);

  const pushNotif = useCallback((entry: Omit<LocalNotification, "id" | "createdAt" | "read">) => {
    setNotifications(pushLocalNotification(entry));
  }, []);

  const importMediaFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setBusy(true);
      setError("");
      let addedCount = 0;
      let firstError = "";
      let firstAddedId: string | undefined;
      for (const file of files) {
        try {
          const item = await addLocalMediaFile(file, { creator: profile.handle });
          addedCount += 1;
          if (!firstAddedId) firstAddedId = item.id;
        } catch (e) {
          if (!firstError) {
            firstError = e instanceof Error ? e.message : "Couldn't add this file.";
          }
        }
      }
      try {
        const refreshed = await listLocalVideos();
        setItems((prev) => {
          if (prev.length === 0) return shuffleLocalFeed(refreshed);
          const prevIds = new Set(prev.map((x) => x.id));
          const refreshedById = new Map(refreshed.map((x) => [x.id, x]));
          const newlyAdded = refreshed.filter((x) => !prevIds.has(x.id));
          const keptShuffled = prev
            .map((x) => refreshedById.get(x.id))
            .filter((x): x is LocalVideo => Boolean(x));
          return [...newlyAdded, ...keptShuffled];
        });
        if (addedCount > 0) {
          pushNotif({
            type: "upload",
            actor: profile.handle,
            text:
              addedCount === 1
                ? "Added a new clip to your device feed"
                : `Added ${addedCount} clips to your device feed`,
            ...(firstAddedId ? { videoId: firstAddedId } : {}),
          });
          toast.success(
            addedCount === 1
              ? "Added to your device feed"
              : `Added ${addedCount} clips to your device feed`,
          );
          setTab("foryou");
          setQuery("");
          scrollToFeedIndex(0, "auto");
        }
        if (firstError) {
          setError(firstError);
          toast.error(firstError);
        }
      } catch {
        setError("Couldn't read device storage.");
      } finally {
        setBusy(false);
      }
    },
    [profile.handle, pushNotif, scrollToFeedIndex],
  );

  const importAudioFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    let added = 0;
    for (const file of files) {
      try {
        await addLocalAudio(file);
        added += 1;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't add audio file");
      }
    }
    if (added > 0) {
      setAudioTracks(await listLocalAudio());
      toast.success(added === 1 ? "Added music track" : `Added ${added} music tracks`);
      setTab("music");
    }
  }, []);

  const handleToggleLike = useCallback(
    (item: LocalVideo) => {
      haptic();
      setMetaMap((prev) => {
        const cur = prev[item.id];
        const nextLiked = !cur?.liked;
        const baseCount = cur?.likesCount ?? (cur?.liked ? 1 : 0);
        const nextCount = Math.max(0, baseCount + (nextLiked ? 1 : -1));
        if (nextLiked) {
          pushNotif({
            type: "like",
            actor: profile.handle,
            text: `Liked "${cleanLocalVideoTitle(item.name)}"`,
            videoId: item.id,
          });
        }
        return updateLocalVideoMeta(item.id, { liked: nextLiked, likesCount: nextCount });
      });
    },
    [profile.handle, pushNotif],
  );

  const handleEnsureLiked = useCallback(
    (item: LocalVideo) => {
      haptic();
      setMetaMap((prev) => {
        const cur = prev[item.id];
        if (cur?.liked) return prev;
        const nextCount = Math.max(1, (cur?.likesCount ?? 0) + 1);
        pushNotif({
          type: "like",
          actor: profile.handle,
          text: `Liked "${cleanLocalVideoTitle(item.name)}"`,
          videoId: item.id,
        });
        return updateLocalVideoMeta(item.id, { liked: true, likesCount: nextCount });
      });
    },
    [profile.handle, pushNotif],
  );

  const handleToggleSave = useCallback((item: LocalVideo) => {
    haptic();
    setMetaMap((prev) => {
      const nextSaved = !prev[item.id]?.saved;
      toast.success(nextSaved ? "Saved to your profile & Saved tab" : "Removed from Saved");
      return updateLocalVideoMeta(item.id, { saved: nextSaved });
    });
  }, []);

  const handleToggleRepost = useCallback(
    (item: LocalVideo) => {
      haptic();
      setMetaMap((prev) => {
        const cur = prev[item.id];
        const nextReposted = !cur?.reposted;
        const base = cur?.repostCount ?? (cur?.reposted ? 1 : 0);
        const nextCount = Math.max(0, base + (nextReposted ? 1 : -1));
        if (nextReposted) {
          toast.success("Reposted on this device");
          pushNotif({
            type: "repost",
            actor: profile.handle,
            text: `Reposted "${cleanLocalVideoTitle(item.name)}"`,
            videoId: item.id,
          });
        } else {
          toast("Removed repost");
        }
        return updateLocalVideoMeta(item.id, {
          reposted: nextReposted,
          repostCount: nextCount,
        });
      });
    },
    [profile.handle, pushNotif],
  );

  const handleNotInterested = useCallback((item: LocalVideo) => {
    setMetaMap(updateLocalVideoMeta(item.id, { notInterested: true }));
    toast.success("Hidden from feed");
  }, []);

  const handleToggleFollow = useCallback(
    (creatorHandle: string) => {
      const normalized = normalizeLocalHandle(creatorHandle);
      const { follows: nextFollows, following } = toggleLocalFollow(normalized);
      setFollows(nextFollows);
      if (following) {
        pushNotif({
          type: "follow",
          actor: profile.handle,
          text: `Followed @${normalized}`,
        });
        toast.success(`Following @${normalized}`);
      } else {
        toast(`Unfollowed @${normalized}`);
      }
    },
    [profile.handle, pushNotif],
  );

  const openEditor = useCallback(
    (item: LocalVideo) => {
      const meta = metaMap[item.id];
      setEditingVideo(item);
      setEditCaption(meta?.caption ?? cleanLocalVideoTitle(item.name));
      setEditCreator(meta?.creator ?? item.creator ?? profile.handle);
      setEditNote(meta?.note ?? "");
      setEditPrivate(Boolean(meta?.isPrivate ?? item.isPrivate));
    },
    [metaMap, profile.handle],
  );

  const saveEditor = useCallback(() => {
    if (!editingVideo) return;
    const defaultTitle = cleanLocalVideoTitle(editingVideo.name);
    const trimmedCaption = editCaption.trim();
    const nextMap = updateLocalVideoMeta(editingVideo.id, {
      caption: trimmedCaption || defaultTitle,
      creator: normalizeLocalHandle(editCreator),
      note: editNote.trim(),
      isPrivate: editPrivate,
    });
    setMetaMap(nextMap);
    setEditingVideo(null);
    toast.success("Updated video details");
  }, [editCaption, editCreator, editNote, editPrivate, editingVideo]);

  const confirmDelete = useCallback(async () => {
    if (!confirmRemoveItem) return;
    const target = confirmRemoveItem;
    setConfirmRemoveItem(null);
    setBusy(true);
    try {
      await removeLocalVideo(target.id);
      setItems((rows) => rows.filter((row) => row.id !== target.id));
      setMetaMap(readAllLocalMeta());
      toast.success("Removed from local library");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Couldn't remove this clip.";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }, [confirmRemoveItem]);

  const commitScrollIndex = useCallback(
    (el: HTMLDivElement) => {
      if (el.clientHeight <= 0 || shown.length === 0) return;
      const idx = Math.max(
        0,
        Math.min(shown.length - 1, Math.round(el.scrollTop / el.clientHeight)),
      );
      setActiveIndex((prev) => (prev === idx ? prev : idx));
    },
    [shown.length],
  );

  useEffect(() => {
    if (!isFeedTab) return;
    const el = feedScrollRef.current;
    if (!el) return;

    const onScrollEnd = () => {
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
        scrollSettleTimerRef.current = null;
      }
      commitScrollIndex(el);
    };

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX) || Math.abs(e.deltaY) < 8) return;
      if (el.clientHeight <= 0 || shown.length <= 1) return;
      e.preventDefault();
      const now = performance.now();
      if (now < wheelLockUntilRef.current) return;
      wheelLockUntilRef.current = now + 320;
      const current = Math.round(el.scrollTop / el.clientHeight);
      const next = Math.max(0, Math.min(shown.length - 1, current + (e.deltaY > 0 ? 1 : -1)));
      if (next !== current) {
        el.scrollTo({ top: next * el.clientHeight, behavior: "smooth" });
        setActiveIndex(next);
      }
    };

    el.addEventListener("scrollend", onScrollEnd);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("scrollend", onScrollEnd);
      el.removeEventListener("wheel", onWheel);
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
        scrollSettleTimerRef.current = null;
      }
    };
  }, [commitScrollIndex, isFeedTab, shown.length]);

  useEffect(() => {
    if (!isFeedTab || createMenuOpen || commentsTargetId || editingVideo || confirmRemoveItem) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowDown" && shown.length > 0) {
        e.preventDefault();
        scrollToFeedIndex(Math.min(shown.length - 1, activeIndex + 1), "smooth");
      } else if (e.key === "ArrowUp" && shown.length > 0) {
        e.preventDefault();
        scrollToFeedIndex(Math.max(0, activeIndex - 1), "smooth");
      } else if (e.key.toLowerCase() === "m") {
        setMuted((m) => !m);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeIndex,
    commentsTargetId,
    confirmRemoveItem,
    createMenuOpen,
    editingVideo,
    isFeedTab,
    scrollToFeedIndex,
    shown.length,
  ]);

  const allLocalTopTabsByKey: Record<string, TopTabItem | undefined> = {
    home: { key: "home", label: "Home", onClick: () => selectTab("home"), active: tab === "home" },
    following: {
      key: "following",
      label: "Following",
      onClick: () => selectTab("following"),
      active: tab === "following",
    },
    foryou: {
      key: "foryou",
      label: "For You",
      onClick: () => selectTab("foryou"),
      active: tab === "foryou",
    },
    videos: {
      key: "videos",
      label: "Videos",
      icon: <Play className="size-3.5 fill-current" />,
      onClick: () => selectTab("videos"),
      active: tab === "videos",
    },
    music: {
      key: "music",
      label: "Music",
      icon: <Music className="size-3.5" />,
      onClick: () => selectTab("music"),
      active: tab === "music",
    },
    explore: {
      key: "explore",
      label: "Explore",
      icon: <Compass className="size-3.5" />,
      onClick: () => selectTab("explore"),
      active: tab === "explore",
    },
    groups: {
      key: "groups",
      label: "Groups",
      icon: <Users className="size-3.5" />,
      onClick: () => selectTab("groups"),
      active: tab === "groups",
    },
    shop: {
      key: "shop",
      label: "Shop",
      icon: <ShoppingBag className="size-3.5" />,
      onClick: () => selectTab("shop"),
      active: tab === "shop",
    },
  };

  const { barItems: customizedBarTabs, moreItems: customizedMoreTabs } = resolveTopTabsConfig(
    allLocalTopTabsByKey,
    custom,
  );

  const moreTabItems: TopTabItem[] = [
    {
      key: "online",
      label: "Online mode",
      icon: <Globe className="size-3.5" />,
      onClick: () => void navigate({ to: "/" }),
      active: false,
    },
    ...customizedMoreTabs,
    {
      key: "saved",
      label: "Saved",
      icon: <Bookmark className="size-3.5" />,
      onClick: () => selectTab("saved"),
      active: tab === "saved",
    },
    {
      key: "liked",
      label: "Liked",
      icon: <Heart className="size-3.5" />,
      onClick: () => selectTab("liked"),
      active: tab === "liked",
    },
    {
      key: "profile",
      label: "Profile",
      icon: <User className="size-3.5" />,
      onClick: () => selectTab("profile"),
      active: tab === "profile",
    },
    {
      key: "customize",
      label: "Customize Tabs & App",
      icon: <SlidersHorizontal className="size-3.5" />,
      onClick: () => void navigate({ to: "/customize" }),
      active: false,
    },
    {
      key: "settings",
      label: "Settings",
      icon: <Settings className="size-3.5" />,
      onClick: () => selectTab("settings"),
      active: tab === "settings",
    },
  ];

  const topTabItems: TopTabItem[] = [
    ...customizedBarTabs,
    {
      key: "more",
      label: "More",
      icon: <Ellipsis className="size-3.5" />,
      onClick: () => {},
      active: moreTabItems.some((item) => item.active),
      children: moreTabItems,
    },
  ];

  const isBottomFeedTabs = custom.topTabsPosition === "bottom";
  const hasBottomPhoneBar = custom.bottomNavPosition === "bottom" && !commentsTargetId;
  const hasTopPhoneBar = custom.bottomNavPosition === "top" && !commentsTargetId;

  const topTabsFeedClass = isBottomFeedTabs
    ? `absolute inset-x-0 z-30 flex shrink-0 items-center gap-1 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2.5 pt-3 md:relative md:order-last md:inset-x-auto md:bottom-auto md:gap-2 md:border-t md:border-white/10 md:bg-background md:bg-none md:px-4 md:py-2 ${
        hasBottomPhoneBar
          ? "bottom-[calc(3.5rem+env(safe-area-inset-bottom))] pb-2"
          : "bottom-0 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      }`
    : `absolute inset-x-0 z-30 flex shrink-0 items-center gap-1 bg-gradient-to-b from-black/65 via-black/20 to-transparent px-2.5 pb-4 md:relative md:inset-x-auto md:top-auto md:gap-2 md:border-b md:border-white/10 md:bg-background md:bg-none md:px-4 md:pb-2 md:pt-2 ${
        hasTopPhoneBar
          ? "top-[calc(3.5rem+env(safe-area-inset-top))] pt-2"
          : "top-0 pt-[max(0.5rem,env(safe-area-inset-top))]"
      }`;
  const topTabsStaticClass = isBottomFeedTabs
    ? "relative order-last z-30 flex shrink-0 items-center gap-1 border-t border-white/10 bg-background px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:gap-2 md:px-4 md:py-2"
    : `relative z-30 flex shrink-0 items-center gap-1 border-b border-white/10 bg-background px-2 pb-2 ${
        hasTopPhoneBar ? "pt-2" : "pt-[calc(env(safe-area-inset-top)+0.5rem)]"
      } md:gap-2 md:px-4 md:pb-2 md:pt-2`;

  const [headerTitle, headerSub] = query.trim()
    ? [`Results for "${query.trim()}"`, `${shown.length} clips`]
    : HEADERS[tab];

  const commentsTarget = commentsTargetId
    ? (items.find((x) => x.id === commentsTargetId) ?? null)
    : null;
  const commentsTargetMeta = commentsTarget ? metaMap[commentsTarget.id] : undefined;

  const soundPickerTarget = soundPickerVideoId
    ? (items.find((x) => x.id === soundPickerVideoId) ?? null)
    : null;

  const onDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingFiles(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) void importMediaFiles(files);
  };

  const bottomNavLayout = resolveBottomNavLayout(custom);
  const localSidebarMap = new Map(SIDEBAR_NAV.map((item) => [item.id, item] as const));
  const orderedSidebarIds = custom.sidebarOrder.filter(
    (id) => !custom.hiddenSidebarItems.includes(id),
  );

  return (
    <div
      className="flex h-[100dvh] w-full overflow-hidden bg-background text-foreground"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          if (!draggingFiles) setDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFiles(false);
      }}
      onDrop={onDropFiles}
    >
      {/* Desktop Left/Right Sidebar matching Home Feed */}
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
              <span className="text-white">.</span>
            </h1>
            <p className="mt-1 text-[10px] font-semibold tracking-[0.28em] text-muted-foreground">
              {custom.appTagline.trim() || "A LITTLE MORE YOU"}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-left transition hover:border-white/20 hover:bg-white/[0.08]"
          >
            <Search className="h-4 w-4 text-muted-foreground" />
            <span className="truncate text-sm text-muted-foreground">
              {query.trim() ? query.trim() : "Search videos"}
            </span>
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
              const entry = localSidebarMap.get(sidebarId as LocalTab);
              if (!entry) return null;
              const { id, label, icon: Icon } = entry;
              const isCurrent = tab === id || (id === "foryou" && tab === "home");
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectTab(id)}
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
              <button
                type="button"
                onClick={() => selectTab("videos")}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2 text-left text-sm transition ${
                  tab === "videos"
                    ? "bg-white/10 font-bold text-white"
                    : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                <Play className="h-4 w-4 shrink-0" />
                <span>Videos</span>
              </button>
              <button
                type="button"
                onClick={() => selectTab("music")}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2 text-left text-sm transition ${
                  tab === "music"
                    ? "bg-white/10 font-bold text-white"
                    : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                <Music className="h-4 w-4 shrink-0" />
                <span>Music</span>
              </button>
              <button
                type="button"
                onClick={() => selectTab("messages")}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2 text-left text-sm transition ${
                  tab === "messages"
                    ? "bg-white/10 font-bold text-white"
                    : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                <MessageCircle className="h-4 w-4 shrink-0" />
                <span>Messages</span>
              </button>
              <Link
                to="/customize"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white/65 transition hover:bg-white/[0.05] hover:text-white"
              >
                <SlidersHorizontal className="h-4 w-4 shrink-0" />
                <span>Customize</span>
              </Link>
              <button
                type="button"
                onClick={() => selectTab("settings")}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2 text-left text-sm transition ${
                  tab === "settings"
                    ? "bg-white/10 font-bold text-white"
                    : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                <Settings className="h-4 w-4 shrink-0" />
                <span>Settings</span>
              </button>
              <Link
                to="/"
                className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white/65 transition hover:bg-white/[0.05] hover:text-white"
              >
                <Globe className="h-4 w-4 shrink-0" />
                <span>Online mode</span>
              </Link>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setCreateMenuOpen(true)}
            className="flex items-center justify-center gap-2 rounded-full create-pink py-3 font-bold shadow-[0_10px_30px_-10px_#ec4899] transition hover:opacity-95"
          >
            <Plus className="h-5 w-5" /> Create
          </button>

          <div className="mt-auto flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] p-2.5">
            <button
              type="button"
              onClick={() => selectTab("profile")}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary font-display text-sm uppercase text-primary-foreground">
                {profile.handle[0] ?? "D"}
              </div>
              <div className="min-w-0 flex-1 text-xs">
                <p className="truncate font-bold text-white">{profile.displayName}</p>
                <p className="truncate text-muted-foreground">@{profile.handle}</p>
              </div>
            </button>
            <Link
              to="/"
              aria-label="Return to online"
              title="Return to online"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-white/10 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </div>
        </aside>
      )}

      {/* Main Column */}
      <main className="order-2 relative flex h-[100dvh] w-full min-w-0 flex-1 flex-col overflow-hidden bg-background md:h-auto md:bg-transparent">
        {showNewYears && (
          <div className="shrink-0 bg-zinc-950 pt-[env(safe-area-inset-top)]">
            <NewYearsCountdown />
          </div>
        )}

        {isFeedTab && (
          <header className="hidden shrink-0 px-10 pb-2 pt-6 md:block">
            <h2 className="break-words font-display text-3xl">{headerTitle}</h2>
            <p className="text-sm text-muted-foreground">{headerSub}</p>
          </header>
        )}

        <div className="relative flex min-h-0 flex-1 flex-col bg-background">
          <LocalTopTabs
            className={isFeedTab ? topTabsFeedClass : topTabsStaticClass}
            items={topTabItems}
            position={custom.topTabsPosition}
            onSearch={() => setSearchOpen((v) => !v)}
            onLive={() => setCreateMenuOpen(true)}
          />

          {searchOpen && (
            <div className="relative z-30 shrink-0 border-b border-white/10 bg-black/95 px-3 py-2 pt-[calc(max(0.5rem,env(safe-area-inset-top))+2.75rem)] backdrop-blur md:px-6 md:pt-2">
              <div className="mx-auto flex max-w-xl items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5">
                <Search className="size-4 shrink-0 text-white/60" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search captions, #hashtags, @creators, or filenames…"
                  autoFocus
                  className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/45 outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setQuery("")}
                    className="rounded-full p-1 text-white/60 hover:text-white"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="relative z-20 flex shrink-0 items-center justify-between gap-3 bg-red-500/20 px-4 py-2 text-xs font-medium text-red-100"
            >
              <span>{error}</span>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setError("")}
                className="shrink-0 text-red-100/80 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
          )}

          {/* Non-Feed Tab Views */}
          {tab === "inbox" ? (
            <LocalInboxView
              profile={profile}
              stories={stories}
              notifications={notifications}
              onOpenStoryCreator={() => setCreateMenuOpen(true)}
              onDeleteStory={(id) => setStories(removeLocalStory(id))}
              onMarkAllRead={() => setNotifications(markAllLocalNotificationsRead())}
              onOpenMessages={() => selectTab("messages")}
              onJumpToVideo={jumpToVideoId}
            />
          ) : tab === "music" ? (
            <LocalMusicView
              tracks={audioTracks}
              onAddTrack={() => setCreateMenuOpen(true)}
              onRemoveTrack={(id) => {
                void removeLocalAudio(id).then(async () => {
                  setAudioTracks(await listLocalAudio());
                  toast.success("Removed track");
                });
              }}
              {...(shown[activeIndex]
                ? {
                    onAttachTrackToCurrent: (track: LocalAudioTrack) => {
                      const vid = shown[activeIndex]!;
                      setMetaMap(updateLocalVideoMeta(vid.id, { soundId: track.id }));
                      toast.success(`Set sound to "${cleanLocalVideoTitle(track.name)}"`);
                      selectTab("foryou");
                    },
                  }
                : {})}
            />
          ) : tab === "videos" ? (
            <LocalVideosTheaterView
              items={items}
              metaMap={metaMap}
              onAddMedia={() => setCreateMenuOpen(true)}
              onOpenInFeed={jumpToVideoId}
            />
          ) : tab === "messages" ? (
            <LocalMessagesView
              profile={profile}
              messages={messages}
              follows={follows}
              onSendMessage={(toHandle, text) => setMessages(addLocalMessage(toHandle, text))}
            />
          ) : tab === "shop" ? (
            <LocalShopView />
          ) : tab === "groups" ? (
            <LocalGroupsView
              collections={collections}
              items={items}
              onSaveCollection={(name, desc, ids) => {
                setCollections(saveLocalCollection(name, desc, ids));
                toast.success("Playlist saved");
              }}
              onPlayVideo={jumpToVideoId}
            />
          ) : tab === "profile" ? (
            <LocalProfileView
              profile={profile}
              items={items}
              metaMap={metaMap}
              follows={follows}
              onSaveProfile={(patch) => setProfile(writeLocalProfile(patch))}
              onOpenInFeed={jumpToVideoId}
              onEditItem={openEditor}
              onRemoveItem={setConfirmRemoveItem}
              onOpenSettings={() => selectTab("settings")}
            />
          ) : tab === "settings" ? (
            <LocalSettingsView
              totalCount={items.length}
              totalBytes={totalBytes}
              onClearAll={async () => {
                await clearAllLocalMedia();
                setItems([]);
                setAudioTracks([]);
                setMetaMap({});
                setNotifications([]);
                setStories([]);
                setMessages([]);
                setCollections([]);
                toast.success("Local library cleared");
              }}
            />
          ) : (
            /* Vertical Snap Video Feed (Home / Following / For You / Explore / Saved / Liked) */
            <div
              ref={feedScrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.clientHeight <= 0 || shown.length === 0) return;
                const nearestIdx = Math.max(
                  0,
                  Math.min(shown.length - 1, Math.round(el.scrollTop / el.clientHeight)),
                );
                const distancePx = Math.abs(el.scrollTop - nearestIdx * el.clientHeight);
                if (scrollSettleTimerRef.current !== null) {
                  window.clearTimeout(scrollSettleTimerRef.current);
                  scrollSettleTimerRef.current = null;
                }
                if (distancePx <= 2) {
                  commitScrollIndex(el);
                  return;
                }
                scrollSettleTimerRef.current = window.setTimeout(() => {
                  scrollSettleTimerRef.current = null;
                  commitScrollIndex(el);
                }, 140);
              }}
              className="no-scrollbar min-h-0 flex-1 snap-y snap-mandatory overflow-y-scroll overscroll-contain [overflow-anchor:none]"
            >
              {!ready ? (
                <FeedLoadingSpinner
                  label="Loading clips"
                  className="h-full bg-black"
                  spinnerClassName="h-7 w-7"
                />
              ) : shown.length === 0 ? (
                <LocalEmptyFeed
                  tab={tab}
                  hasAnyItems={items.length > 0}
                  hasQuery={Boolean(query.trim())}
                  busy={busy}
                  onOpenCreate={() => setCreateMenuOpen(true)}
                  onClearQuery={() => setQuery("")}
                  onShowForYou={() => selectTab("foryou")}
                />
              ) : (
                shown.map((item, idx) => {
                  const meta = metaMap[item.id];
                  const creator = normalizeLocalHandle(
                    meta?.creator ?? item.creator ?? profile.handle,
                  );
                  const soundTrackId = meta?.soundId ?? item.soundId;
                  const soundTrack = soundTrackId
                    ? (audioTracks.find((t) => t.id === soundTrackId) ?? null)
                    : null;
                  return (
                    <div
                      key={`${tab}-${item.id}`}
                      data-feed-slot="true"
                      data-video-id={item.id}
                      className="h-full w-full shrink-0 snap-start snap-always"
                    >
                      {Math.abs(idx - activeIndex) <= 3 ? (
                        <LocalVideoCard
                          item={item}
                          creator={creator}
                          myHandle={profile.handle}
                          caption={meta?.caption?.trim() || cleanLocalVideoTitle(item.name)}
                          note={meta?.note ?? ""}
                          liked={Boolean(meta?.liked)}
                          likesCount={meta?.likesCount ?? (meta?.liked ? 1 : 0)}
                          saved={Boolean(meta?.saved)}
                          reposted={Boolean(meta?.reposted)}
                          repostCount={meta?.repostCount ?? (meta?.reposted ? 1 : 0)}
                          commentsCount={meta?.comments?.length ?? 0}
                          isFollowing={follows.includes(creator)}
                          soundTrack={soundTrack}
                          muted={muted}
                          playbackRate={playbackRate}
                          fitPreference={fitPreference}
                          autoNext={autoNext}
                          isCardActive={idx === activeIndex}
                          shouldLoad={Math.abs(idx - activeIndex) <= 1}
                          onToggleMute={() => setMuted((m) => !m)}
                          onAutoMute={() => setMuted(true)}
                          onToggleLike={() => handleToggleLike(item)}
                          onEnsureLiked={() => handleEnsureLiked(item)}
                          onToggleSave={() => handleToggleSave(item)}
                          onToggleRepost={() => handleToggleRepost(item)}
                          onNotInterested={() => handleNotInterested(item)}
                          onToggleFollow={() => handleToggleFollow(creator)}
                          onOpenComments={() => setCommentsTargetId(item.id)}
                          onOpenSoundPicker={() => setSoundPickerVideoId(item.id)}
                          onOpenEditor={() => openEditor(item)}
                          onOpenProfile={() => selectTab("profile")}
                          onHashtagClick={(tag) => {
                            setQuery(tag);
                            setSearchOpen(true);
                          }}
                          onChangeSpeed={setPlaybackRate}
                          onChangeFit={setFitPreference}
                          onToggleAutoNext={() => setAutoNextEnabled(!autoNext)}
                          onRemove={() => setConfirmRemoveItem(item)}
                        />
                      ) : (
                        <div className="h-full w-full bg-black" aria-hidden="true" />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Mobile Bottom/Top Navigation Bar matching Home Feed */}
        {!commentsTargetId && custom.bottomNavPosition !== "hidden" && (
          <nav
            aria-label="Phone navigation"
            style={
              bottomNavLayout.visibleCount !== 7
                ? {
                    gridTemplateColumns: `repeat(${bottomNavLayout.visibleCount}, minmax(0, 1fr))`,
                  }
                : undefined
            }
            className={`mobile-bottom-nav grid w-full grid-cols-7 place-items-center gap-0 rounded-none border-0 px-0 md:hidden ${
              custom.bottomNavPosition === "top"
                ? isFeedTab
                  ? "order-first shrink-0 border-b border-white/10 bg-black pt-[env(safe-area-inset-top)]"
                  : "order-first shrink-0 border-b border-white/10 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur"
                : isFeedTab
                  ? "absolute inset-x-0 bottom-0 z-30 border-t border-white/10 bg-black"
                  : "shrink-0 border-t border-white/10 bg-background/95 backdrop-blur"
            }`}
          >
            <Button
              variant="ghost"
              style={{ order: bottomNavLayout.orderMap.home }}
              onClick={() => selectTab("foryou")}
              aria-current={tab === "foryou" || tab === "home" ? "page" : undefined}
              className={`${bottomNavLayout.hiddenSet.has("home") ? "hidden " : ""}h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[22px] ${
                tab === "foryou" || tab === "home"
                  ? "font-semibold text-white"
                  : "font-medium text-white/60 hover:text-white"
              }`}
            >
              <HomeNavIcon active={tab === "foryou" || tab === "home"} />
              {custom.showBottomNavLabels && "Home"}
            </Button>

            <Button
              variant="ghost"
              aria-label="Friends"
              style={{ order: bottomNavLayout.orderMap.friends }}
              onClick={() => selectTab("friends")}
              aria-current={tab === "friends" ? "page" : undefined}
              className={`${bottomNavLayout.hiddenSet.has("friends") ? "hidden " : ""}h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[22px] ${
                tab === "friends"
                  ? "font-semibold text-white"
                  : "font-medium text-white/60 hover:text-white"
              }`}
            >
              <Users />
              {custom.showBottomNavLabels && "Friends"}
            </Button>

            <Button
              variant="ghost"
              aria-label="Search"
              style={{ order: bottomNavLayout.orderMap.search }}
              onClick={() => {
                if (!isFeedTab) {
                  setTab("foryou");
                  setSearchOpen(true);
                } else {
                  setSearchOpen((v) => !v);
                }
              }}
              aria-pressed={searchOpen}
              className={`${bottomNavLayout.hiddenSet.has("search") ? "hidden " : ""}h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[22px] ${
                searchOpen
                  ? "font-semibold text-white"
                  : "font-medium text-white/60 hover:text-white"
              }`}
            >
              <Search />
              {custom.showBottomNavLabels && "Search"}
            </Button>

            <Button
              aria-label="Create video or go live"
              disabled={!ready || busy}
              style={{ order: bottomNavLayout.orderMap.create }}
              onClick={() => setCreateMenuOpen(true)}
              className={`${bottomNavLayout.hiddenSet.has("create") ? "hidden " : ""}m-auto h-8 w-11 rounded-[9px] create-split-accent px-0 text-white shadow-[0_4px_14px_var(--create-side-shadow)] [&_svg]:size-6`}
            >
              <Plus strokeWidth={2.75} />
            </Button>

            <Fragment>
              <Button
                variant="ghost"
                style={{ order: bottomNavLayout.orderMap.inbox }}
                onClick={() => selectTab("inbox")}
                aria-current={tab === "inbox" ? "page" : undefined}
                className={`${bottomNavLayout.hiddenSet.has("inbox") ? "hidden " : ""}relative h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[22px] ${
                  tab === "inbox"
                    ? "font-semibold text-white"
                    : "font-medium text-white/60 hover:text-white"
                }`}
              >
                <span className="relative">
                  <InboxNavIcon active={tab === "inbox"} />
                  {unreadCount > 0 && (
                    <span className="absolute -right-2 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#fe2c55] px-1 text-[9px] font-bold tabular-nums text-white">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                </span>
                {custom.showBottomNavLabels && "Inbox"}
              </Button>
            </Fragment>

            <Link
              to="/maps"
              aria-label="Maps"
              style={{ order: bottomNavLayout.orderMap.maps }}
              className={`${bottomNavLayout.hiddenSet.has("maps") ? "hidden " : ""}flex h-14 w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none font-medium whitespace-nowrap text-white/60 transition-colors hover:text-white [&_svg]:size-[22px]`}
            >
              <MapPin />
              {custom.showBottomNavLabels && "Maps"}
            </Link>

            <Button
              variant="ghost"
              aria-label="Profile"
              style={{ order: bottomNavLayout.orderMap.profile }}
              onClick={() => selectTab("profile")}
              aria-current={tab === "profile" ? "page" : undefined}
              className={`${bottomNavLayout.hiddenSet.has("profile") ? "hidden " : ""}h-14 w-full min-w-0 flex-col gap-0.5 rounded-none px-0 py-0 text-[10px] leading-none whitespace-nowrap transition-colors [&_svg]:size-[22px] ${
                tab === "profile"
                  ? "font-semibold text-white"
                  : "font-medium text-white/75 hover:text-white"
              }`}
            >
              <User />
              {custom.showBottomNavLabels && "Profile"}
            </Button>
          </nav>
        )}
      </main>

      {/* Desktop Right Aside matching Home Feed */}
      {custom.showRightPanel && (
        <aside
          className={`hidden w-72 shrink-0 flex-col justify-center p-6 xl:flex ${
            custom.sidebarPosition === "right"
              ? "order-1 border-r border-white/10"
              : "order-3 border-l border-white/10"
          }`}
        >
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-7">
            <p className="font-display text-3xl leading-[0.98]">
              LESS PERFECT.
              <br />
              <span className="text-primary">MORE REAL.</span>
            </p>
            <p className="mt-4 text-sm text-muted-foreground">
              Saved in this browser on your device — {formatLocalBytes(totalBytes)} of 1 GB local
              upload space used
            </p>
            <button
              type="button"
              onClick={() => setCreateMenuOpen(true)}
              className="mt-6 w-full rounded-full border border-primary/80 py-2.5 text-sm font-bold text-primary transition hover:bg-primary hover:text-primary-foreground"
            >
              Share yours
            </button>
            <div className="mt-4 flex items-center justify-center gap-4 text-xs text-muted-foreground">
              <button
                type="button"
                onClick={() => selectTab("profile")}
                className="underline-offset-4 hover:text-foreground hover:underline"
              >
                Profile
              </button>
              <button
                type="button"
                onClick={() => selectTab("settings")}
                className="underline-offset-4 hover:text-foreground hover:underline"
              >
                Settings
              </button>
              <Link
                to="/customize"
                className="underline-offset-4 hover:text-foreground hover:underline"
              >
                Customize
              </Link>
              <Link to="/" className="underline-offset-4 hover:text-foreground hover:underline">
                Online
              </Link>
            </div>
          </div>
        </aside>
      )}

      {/* Drag & Drop Fullscreen Overlay */}
      {draggingFiles && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 backdrop-blur-sm"
        >
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-white">
            <Upload className="size-8" />
          </div>
          <p className="font-display text-xl text-white">Drop videos or photos to add</p>
          <p className="text-xs text-white/65">Up to 1 GB saved locally — never uploaded</p>
        </div>
      )}

      {/* Full Create Sheet (Record, Photo, Upload, Templates, Story, Music, Local LIVE) */}
      <LocalCreateModal
        open={createMenuOpen}
        onOpenChange={setCreateMenuOpen}
        handle={profile.handle}
        usedBytes={totalBytes}
        onImportMediaFiles={importMediaFiles}
        onImportAudioFiles={importAudioFiles}
        onCreateStory={(story) => {
          setStories(addLocalStory({ ...story, author: profile.handle }));
          pushNotif({
            type: "story",
            actor: profile.handle,
            text: "Posted a 24h local story",
          });
          toast.success("Added to your local story");
          selectTab("inbox");
        }}
      />

      {/* Comments Drawer */}
      <LocalCommentsSheet
        open={Boolean(commentsTarget)}
        videoTitle={
          commentsTarget
            ? commentsTargetMeta?.caption?.trim() || cleanLocalVideoTitle(commentsTarget.name)
            : ""
        }
        comments={commentsTargetMeta?.comments ?? []}
        handle={profile.handle}
        onClose={() => setCommentsTargetId(null)}
        onAddComment={(text) => {
          if (!commentsTarget) return;
          const nextComment: LocalComment = {
            id:
              typeof crypto !== "undefined" && crypto.randomUUID
                ? crypto.randomUUID()
                : `${Date.now()}`,
            author: profile.handle,
            text,
            createdAt: Date.now(),
          };
          const current = commentsTargetMeta?.comments ?? [];
          setMetaMap(
            updateLocalVideoMeta(commentsTarget.id, {
              comments: [nextComment, ...current],
            }),
          );
          pushNotif({
            type: "comment",
            actor: profile.handle,
            text: `Commented: "${text.slice(0, 60)}"`,
            videoId: commentsTarget.id,
          });
        }}
        onToggleCommentLike={(commentId) => {
          if (!commentsTarget) return;
          const current = commentsTargetMeta?.comments ?? [];
          setMetaMap(
            updateLocalVideoMeta(commentsTarget.id, {
              comments: current.map((c) => (c.id === commentId ? { ...c, liked: !c.liked } : c)),
            }),
          );
        }}
        onDeleteComment={(commentId) => {
          if (!commentsTarget) return;
          const current = commentsTargetMeta?.comments ?? [];
          setMetaMap(
            updateLocalVideoMeta(commentsTarget.id, {
              comments: current.filter((c) => c.id !== commentId),
            }),
          );
        }}
      />

      {/* Attach / Change Sound Sheet */}
      <Dialog
        open={Boolean(soundPickerTarget)}
        onOpenChange={(open) => !open && setSoundPickerVideoId(null)}
      >
        <DialogContent className="border-white/15 bg-zinc-950 text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Choose sound</DialogTitle>
            <DialogDescription className="text-xs text-white/60">
              Use original clip audio or pair a music track from your device.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                if (!soundPickerTarget) return;
                setMetaMap(updateLocalVideoMeta(soundPickerTarget.id, { soundId: "" }));
                setSoundPickerVideoId(null);
                toast.success("Using original audio");
              }}
              className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-left text-sm font-medium text-white hover:bg-white/10"
            >
              <span>Original sound</span>
              {soundPickerTarget &&
                !(metaMap[soundPickerTarget.id]?.soundId || soundPickerTarget.soundId) && (
                  <Check className="size-4 text-white" />
                )}
            </button>

            {audioTracks.map((track) => {
              const active =
                soundPickerTarget &&
                (metaMap[soundPickerTarget.id]?.soundId ?? soundPickerTarget.soundId) === track.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => {
                    if (!soundPickerTarget) return;
                    setMetaMap(updateLocalVideoMeta(soundPickerTarget.id, { soundId: track.id }));
                    setSoundPickerVideoId(null);
                    toast.success(`Paired "${cleanLocalVideoTitle(track.name)}"`);
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-left text-sm font-medium text-white hover:bg-white/10"
                >
                  <span className="truncate">{cleanLocalVideoTitle(track.name)}</span>
                  {active && <Check className="size-4 shrink-0 text-white" />}
                </button>
              );
            })}

            <div className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSoundPickerVideoId(null);
                  setCreateMenuOpen(true);
                }}
                className="w-full rounded-xl border-white/15 bg-white/5 text-white hover:bg-white/10"
              >
                <Plus className="size-4" /> Add new music track
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Video Details Dialog */}
      <Dialog open={Boolean(editingVideo)} onOpenChange={(open) => !open && setEditingVideo(null)}>
        <DialogContent className="border-white/15 bg-zinc-950 text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Edit clip</DialogTitle>
            <DialogDescription className="text-xs text-white/60">
              Saved only in this browser. The original file on your device is unchanged.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="space-y-1">
              <label htmlFor="local-edit-caption" className="text-xs font-semibold text-white/80">
                Caption (supports #hashtags)
              </label>
              <input
                id="local-edit-caption"
                type="text"
                value={editCaption}
                onChange={(e) => setEditCaption(e.target.value.slice(0, 160))}
                className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-sm text-white outline-none focus:border-white/40"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="local-edit-creator" className="text-xs font-semibold text-white/80">
                Creator handle
              </label>
              <div className="flex items-center rounded-xl border border-white/15 bg-black px-3 py-2">
                <span className="text-sm font-bold text-white/50">@</span>
                <input
                  id="local-edit-creator"
                  type="text"
                  value={editCreator}
                  onChange={(e) => setEditCreator(e.target.value.slice(0, 24))}
                  className="min-w-0 flex-1 bg-transparent pl-1 text-sm text-white outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="local-edit-note" className="text-xs font-semibold text-white/80">
                Personal notes
              </label>
              <textarea
                id="local-edit-note"
                rows={2}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value.slice(0, 500))}
                className="w-full resize-none rounded-xl border border-white/15 bg-black px-3 py-2 text-sm text-white outline-none focus:border-white/40"
              />
            </div>

            <button
              type="button"
              onClick={() => setEditPrivate((v) => !v)}
              className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-left text-sm"
            >
              <span className="flex items-center gap-2 font-medium text-white">
                <Lock className="size-4 text-white/70" /> Private (only in Profile → Private)
              </span>
              <span className="text-xs font-bold text-white">{editPrivate ? "On" : "Off"}</span>
            </button>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setEditingVideo(null)}
                className="text-white/75"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={saveEditor}
                className="bg-white text-black hover:bg-white/90"
              >
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Remove Clip Confirmation Dialog */}
      <Dialog
        open={Boolean(confirmRemoveItem)}
        onOpenChange={(open) => !open && setConfirmRemoveItem(null)}
      >
        <DialogContent className="border-white/15 bg-zinc-950 text-white sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Remove from device library?</DialogTitle>
            <DialogDescription className="text-xs text-white/65">
              {confirmRemoveItem ? (
                <>
                  Remove <span className="font-semibold text-white">{confirmRemoveItem.name}</span>{" "}
                  from Coolerup local mode? The original file on your device is not deleted.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmRemoveItem(null)}
              className="text-white/75"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void confirmDelete()}
              className="bg-[#FE2C55] text-white hover:bg-[#FE2C55]/90"
            >
              Remove
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LocalEmptyFeed({
  tab,
  hasAnyItems,
  hasQuery,
  busy,
  onOpenCreate,
  onClearQuery,
  onShowForYou,
}: {
  tab: LocalTab;
  hasAnyItems: boolean;
  hasQuery: boolean;
  busy: boolean;
  onOpenCreate: () => void;
  onClearQuery: () => void;
  onShowForYou: () => void;
}) {
  const message = hasQuery
    ? "No matching clips on this device."
    : tab === "saved" && hasAnyItems
      ? "No saved clips yet. Tap the bookmark on any video."
      : tab === "liked" && hasAnyItems
        ? "No liked clips yet. Double-tap any video or tap the heart."
        : (tab === "following" || tab === "friends") && hasAnyItems
          ? tab === "friends"
            ? "Follow a friend's badge (+) on any clip to see their videos here."
            : "Follow a creator badge (+) on any clip to see their videos here."
          : "Record, snap, upload, or create with templates right on this device. Nothing is uploaded.";

  return (
    <div className="flex h-full flex-col items-center justify-center bg-black px-6 text-center text-white">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-white">
        <Film className="size-8" />
      </div>
      <h3 className="mt-4 font-display text-2xl">
        {hasQuery
          ? "No matches"
          : hasAnyItems && tab !== "foryou" && tab !== "home"
            ? "Nothing here yet"
            : "Your device feed"}
      </h3>
      <p className="mt-2 max-w-xs text-sm text-white/65">{message}</p>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        {hasQuery ? (
          <Button
            type="button"
            onClick={onClearQuery}
            className="rounded-full bg-white px-6 text-black hover:bg-white/90"
          >
            Clear search
          </Button>
        ) : hasAnyItems && tab !== "foryou" && tab !== "home" ? (
          <Button
            type="button"
            onClick={onShowForYou}
            className="rounded-full bg-white px-6 text-black hover:bg-white/90"
          >
            Go to For You
          </Button>
        ) : (
          <Button
            type="button"
            disabled={busy}
            onClick={onOpenCreate}
            className="rounded-full create-pink px-6 font-bold shadow-[0_10px_30px_-10px_#ec4899] hover:opacity-95"
          >
            <Plus className="size-4" /> Create or add videos
          </Button>
        )}
      </div>

      <Link
        to="/"
        className="mt-5 text-xs font-medium text-white/55 underline-offset-4 transition hover:text-white hover:underline"
      >
        Return to online app
      </Link>
    </div>
  );
}

function LocalVideoCard({
  item,
  creator,
  myHandle,
  caption,
  note,
  liked,
  likesCount,
  saved,
  reposted,
  repostCount,
  commentsCount,
  isFollowing,
  soundTrack,
  muted,
  playbackRate,
  fitPreference,
  autoNext,
  isCardActive,
  shouldLoad,
  onToggleMute,
  onAutoMute,
  onToggleLike,
  onEnsureLiked,
  onToggleSave,
  onToggleRepost,
  onNotInterested,
  onToggleFollow,
  onOpenComments,
  onOpenSoundPicker,
  onOpenEditor,
  onOpenProfile,
  onHashtagClick,
  onChangeSpeed,
  onChangeFit,
  onToggleAutoNext,
  onRemove,
}: {
  item: LocalVideo;
  creator: string;
  myHandle: string;
  caption: string;
  note: string;
  liked: boolean;
  likesCount: number;
  saved: boolean;
  reposted: boolean;
  repostCount: number;
  commentsCount: number;
  isFollowing: boolean;
  soundTrack: LocalAudioTrack | null;
  muted: boolean;
  playbackRate: number;
  fitPreference: "auto" | "cover" | "contain";
  autoNext: boolean;
  isCardActive: boolean;
  shouldLoad: boolean;
  onToggleMute: () => void;
  onAutoMute: () => void;
  onToggleLike: () => void;
  onEnsureLiked: () => void;
  onToggleSave: () => void;
  onToggleRepost: () => void;
  onNotInterested: () => void;
  onToggleFollow: () => void;
  onOpenComments: () => void;
  onOpenSoundPicker: () => void;
  onOpenEditor: () => void;
  onOpenProfile: () => void;
  onHashtagClick: (tag: string) => void;
  onChangeSpeed: (rate: number) => void;
  onChangeFit: (fit: "auto" | "cover" | "contain") => void;
  onToggleAutoNext: () => void;
  onRemove: () => void;
}) {
  const custom = useAppCustomization();
  const isPhoto = item.kind === "photo" || item.blob.type.startsWith("image/");
  const src = useBlobUrl(item.blob, shouldLoad);
  const soundSrc = useBlobUrl(soundTrack?.blob ?? null, Boolean(soundTrack && shouldLoad));

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);

  const tapTimerRef = useRef<number | null>(null);
  const longPressRef = useRef<number | null>(null);
  const likePressRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);
  const likeSuppressRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [burst, setBurst] = useState(false);
  const [likeBurstBtn, setLikeBurstBtn] = useState(false);
  const [showLikeMenu, setShowLikeMenu] = useState(false);
  const [showQualitySheet, setShowQualitySheet] = useState(false);
  const [showShareSheet, setShowShareSheet] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [mediaSize, setMediaSize] = useState<{ width: number; height: number } | null>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setBoxSize({ width: el.clientWidth, height: el.clientHeight });
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const computedLayout = useMemo(
    () =>
      mediaSize
        ? computeVideoMediaLayout(
            mediaSize.width,
            mediaSize.height,
            boxSize?.width ?? 0,
            boxSize?.height ?? 0,
          )
        : { fit: "cover" as const, isLandscape: false },
    [boxSize?.height, boxSize?.width, mediaSize],
  );
  const effectiveFit =
    fitPreference === "auto"
      ? custom.defaultVideoFit === "auto"
        ? computedLayout.fit
        : custom.defaultVideoFit
      : fitPreference;
  const mediaFitClass = effectiveFit === "contain" ? "object-contain" : "object-cover";

  const hasBorrowedSound = Boolean(soundTrack && soundSrc);

  const syncBorrowedAudio = useCallback(
    (shouldPlay: boolean) => {
      const a = audioRef.current;
      if (!a || !hasBorrowedSound) return;
      if (!shouldPlay) {
        if (!a.paused) a.pause();
        return;
      }
      a.muted = muted;
      if (!muted && a.volume === 0) a.volume = 1;
      a.playbackRate = playbackRate;
      if (a.paused) {
        a.play().catch(() => {
          if (!muted) {
            a.muted = true;
            onAutoMute();
            void a.play().catch(() => {});
          }
        });
      }
    },
    [hasBorrowedSound, muted, onAutoMute, playbackRate],
  );

  const playSafely = useCallback(
    (el: HTMLVideoElement) => {
      el.muted = muted || hasBorrowedSound;
      el.playbackRate = playbackRate;
      claimLocalPlayback(el);
      const p = el.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          if (!muted && !hasBorrowedSound) {
            el.muted = true;
            if (Date.now() - lastLocalAutoMuteAt > 300) {
              lastLocalAutoMuteAt = Date.now();
              onAutoMute();
            }
            void el.play().catch(() => {});
          }
        });
      }
    },
    [hasBorrowedSound, muted, onAutoMute, playbackRate],
  );

  useEffect(() => {
    const el = videoRef.current;
    if (el) {
      el.muted = muted || hasBorrowedSound;
      if (!el.muted && el.volume === 0) el.volume = 1;
      el.playbackRate = playbackRate;
    }
    const a = audioRef.current;
    if (a) {
      a.muted = muted;
      if (!muted && a.volume === 0) a.volume = 1;
      a.playbackRate = playbackRate;
    }
  }, [hasBorrowedSound, muted, playbackRate]);

  useEffect(() => {
    const el = videoRef.current;
    if (isPhoto) {
      if (isCardActive && hasBorrowedSound) {
        syncBorrowedAudio(true);
        setPlaying(true);
      } else {
        syncBorrowedAudio(false);
        setPlaying(false);
      }
      return;
    }
    if (!el) return;
    if (isCardActive && src) {
      playSafely(el);
      if (hasBorrowedSound) syncBorrowedAudio(true);
    } else {
      el.pause();
      releaseLocalPlayback(el);
      syncBorrowedAudio(false);
    }
  }, [hasBorrowedSound, isCardActive, isPhoto, playSafely, src, syncBorrowedAudio]);

  useEffect(() => {
    const el = videoRef.current;
    return () => {
      releaseLocalPlayback(el);
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
      if (longPressRef.current !== null) window.clearTimeout(longPressRef.current);
      if (likePressRef.current !== null) window.clearTimeout(likePressRef.current);
    };
  }, []);

  useEffect(() => {
    if (!showLikeMenu && !showQualitySheet && !showShareSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowLikeMenu(false);
        setShowQualitySheet(false);
        setShowShareSheet(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showLikeMenu, showQualitySheet, showShareSheet]);

  const togglePlay = () => {
    if (isPhoto) {
      if (!hasBorrowedSound) return;
      const next = !playing;
      syncBorrowedAudio(next);
      setPlaying(next);
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      playSafely(el);
      if (hasBorrowedSound) syncBorrowedAudio(true);
    } else {
      el.pause();
      syncBorrowedAudio(false);
    }
  };

  const triggerBurst = () => {
    setBurst(true);
    setLikeBurstBtn(true);
    window.setTimeout(() => setBurst(false), 650);
    window.setTimeout(() => setLikeBurstBtn(false), 450);
    onEnsureLiked();
  };

  const handleMediaTap = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      triggerBurst();
      return;
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      togglePlay();
    }, 220);
  };

  const seek = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const el = videoRef.current;
    if (!el || !el.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    el.currentTime = ratio * el.duration;
  };

  const cancelLikePress = useCallback(() => {
    if (likePressRef.current) window.clearTimeout(likePressRef.current);
    likePressRef.current = null;
  }, []);

  const startLikePress = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (e.pointerType === "mouse" && e.button !== 0) return;
      cancelLikePress();
      likePressRef.current = window.setTimeout(() => {
        likePressRef.current = null;
        likeSuppressRef.current = true;
        haptic();
        setShowLikeMenu(true);
      }, 600);
    },
    [cancelLikePress],
  );

  const handleLikeClick = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (likeSuppressRef.current) {
        likeSuppressRef.current = false;
        return;
      }
      setLikeBurstBtn(true);
      window.setTimeout(() => setLikeBurstBtn(false), 450);
      onToggleLike();
    },
    [onToggleLike],
  );

  const handleShareFile = async () => {
    const file = new File([item.blob], item.name, {
      type: item.blob.type || (isPhoto ? "image/jpeg" : "video/mp4"),
    });
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      (!navigator.canShare || navigator.canShare({ files: [file] }))
    ) {
      try {
        await navigator.share({ files: [file], title: caption });
        setShowShareSheet(false);
        return;
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return;
      }
    }
    handleDownloadCopy();
  };

  const handleDownloadCopy = () => {
    const href = URL.createObjectURL(item.blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = item.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    setShowShareSheet(false);
    toast.success("Downloaded copy from device library");
  };

  const postedLabel = formatLocalAddedTime(item.addedAt);
  const soundTitle = soundTrack
    ? cleanLocalVideoTitle(soundTrack.name)
    : `Original sound - @${creator}`;

  return (
    <section className="feed-card relative h-full w-full bg-transparent md:flex md:items-center md:justify-center md:bg-transparent md:py-4">
      <div className="relative flex h-full w-full items-end md:h-auto md:w-auto md:gap-4">
        <div className="flex h-full min-w-0 flex-1 flex-col md:h-auto md:flex-none md:gap-3">
          {/* Card frame: long-press 500ms opens playback/quality sheet like VideoCard */}
          <div
            ref={cardRef}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse" && e.button !== 0) return;
              pointerStartRef.current = { x: e.clientX, y: e.clientY };
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = window.setTimeout(() => {
                suppressClickRef.current = true;
                haptic();
                setShowQualitySheet(true);
              }, 500);
            }}
            onPointerMove={(e) => {
              if (!longPressRef.current || !pointerStartRef.current) return;
              const dx = Math.abs(e.clientX - pointerStartRef.current.x);
              const dy = Math.abs(e.clientY - pointerStartRef.current.y);
              if (dx > 10 || dy > 10) {
                window.clearTimeout(longPressRef.current);
                longPressRef.current = null;
              }
            }}
            onPointerUp={() => {
              pointerStartRef.current = null;
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = null;
            }}
            onPointerLeave={() => {
              pointerStartRef.current = null;
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = null;
            }}
            onPointerCancel={() => {
              pointerStartRef.current = null;
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = null;
            }}
            className={`relative h-full w-full overflow-hidden bg-black md:rounded-2xl md:bg-card ${
              computedLayout.isLandscape
                ? "md:aspect-video md:h-auto md:max-h-[calc(100dvh-11rem)] md:w-[min(78vw,820px)]"
                : "md:aspect-[9/16] md:h-[calc(100dvh-11rem)] md:max-h-[760px] md:w-auto"
            }`}
          >
            {src && isPhoto && (
              <img
                src={src}
                alt={caption}
                onClick={handleMediaTap}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setMediaSize({ width: img.naturalWidth, height: img.naturalHeight });
                  }
                }}
                onError={() => setLoadError(true)}
                className={`absolute inset-0 h-full w-full cursor-pointer ${mediaFitClass}`}
              />
            )}

            {src && !isPhoto && !loadError && (
              <video
                ref={videoRef}
                src={src}
                autoPlay={isCardActive}
                loop={!autoNext}
                muted={muted || hasBorrowedSound}
                playsInline
                preload={isCardActive ? "auto" : "metadata"}
                disableRemotePlayback
                onClick={handleMediaTap}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  if (v.videoWidth > 0 && v.videoHeight > 0) {
                    setMediaSize({ width: v.videoWidth, height: v.videoHeight });
                  }
                  if (isCardActive && v.paused) playSafely(v);
                }}
                onPlay={(e) => {
                  claimLocalPlayback(e.currentTarget);
                  setPlaying(true);
                  if (hasBorrowedSound) syncBorrowedAudio(true);
                }}
                onPause={(e) => {
                  releaseLocalPlayback(e.currentTarget);
                  setPlaying(false);
                  syncBorrowedAudio(false);
                }}
                onEnded={(e) => {
                  releaseLocalPlayback(e.currentTarget);
                  if (autoNext) {
                    const v = e.currentTarget;
                    if (!scrollToNextFeedCard(v)) {
                      v.currentTime = 0;
                      playSafely(v);
                    }
                  }
                }}
                onTimeUpdate={(e) => {
                  const v = e.currentTarget;
                  if (v.duration && progressRef.current) {
                    progressRef.current.style.width = `${(v.currentTime / v.duration) * 100}%`;
                  }
                }}
                onError={() => setLoadError(true)}
                className={`absolute inset-0 h-full w-full cursor-pointer ${mediaFitClass}`}
              />
            )}

            {hasBorrowedSound && (
              <audio ref={audioRef} src={soundSrc} loop muted={muted} preload="auto" aria-hidden />
            )}

            {loadError && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black px-6 text-center text-white">
                <p className="text-sm font-semibold">This browser can't play {item.name}</p>
                <p className="text-xs text-white/60">Try an MP4, WebM, or JPG file.</p>
                <button
                  type="button"
                  onClick={onRemove}
                  className="mt-2 rounded-full bg-white/15 px-4 py-1.5 text-xs font-semibold hover:bg-white/25"
                >
                  Remove clip
                </button>
              </div>
            )}

            {!isPhoto && !playing && !loadError && src && (
              <button
                type="button"
                aria-label="Play video"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                className="absolute left-1/2 top-1/2 z-[6] flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition hover:scale-105"
              >
                <Play className="h-8 w-8 fill-current pl-0.5" />
              </button>
            )}

            {burst && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
              >
                <Heart className="heart-pop h-28 w-28 fill-[#FE2C55] text-[#FE2C55] drop-shadow-[0_0_24px_rgba(254,44,85,0.8)]" />
              </div>
            )}

            {/* Bottom metadata stack matching online VideoCard */}
            <div
              className={`video-caption pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-1 pt-16 md:items-start md:pb-3 md:pl-3 md:pr-3 md:text-left ${
                custom.actionRailSide === "left"
                  ? "items-end pl-[90px] pr-3 text-right"
                  : "pl-3 pr-[90px]"
              } ${
                custom.topTabsPosition === "bottom" && custom.bottomNavPosition === "bottom"
                  ? "pb-[calc(7.75rem+env(safe-area-inset-bottom))]"
                  : "pb-[calc(5rem+env(safe-area-inset-bottom))]"
              }`}
            >
              {custom.showCaptions && (
                <>
                  {reposted && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenProfile();
                      }}
                      className="repost-label pointer-events-auto flex max-w-[calc(100vw-90px)] items-center gap-1 text-[12px] font-semibold leading-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] md:max-w-full"
                    >
                      <Repeat2 className="h-[13px] w-[13px] shrink-0" aria-hidden />
                      <span className="truncate">@{myHandle} reposted</span>
                    </button>
                  )}

                  <div className="flex min-w-0 max-w-[calc(100vw-90px)] items-center gap-1.5 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] md:max-w-full">
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenProfile();
                      }}
                      className="poster-handle pointer-events-auto min-w-0 truncate text-[15px] font-bold leading-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
                    >
                      @{creator}
                    </button>
                    <span className="shrink-0 whitespace-nowrap text-[12px] font-medium leading-tight text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                      • {postedLabel}
                    </span>
                  </div>

                  <div className="max-w-[calc(100vw-90px)] md:max-w-full">
                    <p className="line-clamp-3 break-words text-sm leading-snug text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
                      {renderCaptionParts(caption, onHashtagClick)}
                    </p>
                    {note.trim() && (
                      <p className="mt-0.5 line-clamp-2 break-words text-xs leading-snug text-white/75 [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
                        {note.trim()}
                      </p>
                    )}
                  </div>
                </>
              )}

              {custom.showSoundBar && (
                <SoundBar
                  title={soundTitle}
                  creatorUsername={creator}
                  onOpenSound={onOpenSoundPicker}
                />
              )}
            </div>

            {/* Bottom Progress Scrubber */}
            {!isPhoto && (
              <div
                onClick={seek}
                className="group/scrub absolute inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 h-3 cursor-pointer md:bottom-0"
              >
                <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/25 transition-all group-hover/scrub:h-1">
                  <div ref={progressRef} className="h-full bg-white" style={{ width: "0%" }} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Vertical TikTok-style action rail (right or left) */}
        <div
          className={`absolute z-20 flex flex-col items-center gap-3.5 md:static md:mb-10 ${
            custom.actionRailSide === "left" ? "left-2.5 md:order-first" : "right-2.5"
          } ${
            custom.actionRailSize === "compact"
              ? "origin-bottom scale-90"
              : custom.actionRailSize === "large"
                ? "origin-bottom scale-110"
                : ""
          } ${
            custom.bottomNavPosition === "bottom"
              ? custom.topTabsPosition === "bottom"
                ? "bottom-[calc(7.4rem+env(safe-area-inset-bottom))]"
                : "bottom-[calc(4.65rem+env(safe-area-inset-bottom))]"
              : "bottom-[calc(3.25rem+env(safe-area-inset-bottom))]"
          }`}
        >
          {/* 1. Avatar + Follow Chin Badge */}
          <div className="flex flex-col items-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenProfile();
              }}
              aria-label={`View @${creator}'s profile`}
              className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-primary font-display text-base uppercase text-primary-foreground shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
            >
              {creator[0] ?? "D"}
            </button>
            {custom.showFollowOnCard && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFollow();
                }}
                aria-label={isFollowing ? `Unfollow @${creator}` : `Follow @${creator}`}
                aria-pressed={isFollowing}
                className="-mt-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[12px] font-bold leading-none text-black"
              >
                {isFollowing ? "✓" : "+"}
              </button>
            )}
          </div>

          {/* 2. Heart — tap to like, hold 600ms for Repost / Not interested */}
          <RailButton
            label={custom.showActionCounts ? String(likesCount) : ""}
            ariaLabel={liked ? "Unlike video" : "Like video"}
            pressed={liked}
            activeClass="text-[#fe2c55]"
            onClick={handleLikeClick}
            onPointerDown={startLikePress}
            onPointerUp={cancelLikePress}
            onPointerLeave={cancelLikePress}
            onPointerCancel={cancelLikePress}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Heart
              className={`h-8 w-8 [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))] ${
                liked ? "fill-[#fe2c55] text-[#fe2c55]" : "fill-white text-white"
              } ${liked && likeBurstBtn ? "heart-pop-btn" : ""}`}
            />
          </RailButton>

          {/* 3. Comment Drawer */}
          <RailButton
            label={custom.showActionCounts ? String(commentsCount) : ""}
            ariaLabel="Open comments"
            onClick={(e) => {
              e.stopPropagation();
              onOpenComments();
            }}
          >
            <TikTokCommentIcon className="h-8 w-8 [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))]" />
          </RailButton>

          {/* 4. Bookmark / Save */}
          <RailButton
            label={custom.showActionCounts && saved ? "Saved" : ""}
            ariaLabel={saved ? "Remove from Saved" : "Save video"}
            pressed={saved}
            activeClass="text-yellow-400"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave();
            }}
          >
            <Bookmark
              className={`h-8 w-8 [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))] ${
                saved ? "fill-yellow-400 text-yellow-400" : "fill-white text-white"
              }`}
            />
          </RailButton>

          {/* 5. Share & Options */}
          <RailButton
            label={custom.showActionCounts ? "Share" : ""}
            ariaLabel="Share and video options"
            onClick={(e) => {
              e.stopPropagation();
              setShowShareSheet(true);
            }}
          >
            <TikTokShareIcon className="h-8 w-8 text-white [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))]" />
          </RailButton>

          {/* 6. Spinning Sound Disc */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenSoundPicker();
            }}
            aria-label={`Open sound: ${soundTitle}`}
            title={soundTitle}
            className="flex flex-col items-center bg-transparent p-0 focus-visible:outline-none"
          >
            <SoundDisc spinning={playing} />
            {custom.showActionCounts && <SoundRailLabel title={soundTitle} />}
          </button>
        </div>
      </div>

      {/* Long-Press Heart Sheet: Repost / Not interested / Cancel */}
      {showLikeMenu &&
        (() => {
          const sheet = (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Video options"
              className="fixed inset-0 z-[90] flex items-end justify-center"
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setShowLikeMenu(false)}
                className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
              />
              <div className="sheet-up relative w-full max-w-[430px] rounded-t-2xl bg-[#1c1c1e] p-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] text-white shadow-2xl md:mb-6 md:max-w-sm md:rounded-2xl">
                <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" aria-hidden />
                <button
                  type="button"
                  onClick={() => {
                    setShowLikeMenu(false);
                    onToggleRepost();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-semibold"
                >
                  <Repeat2
                    className={`h-5 w-5 ${reposted ? "text-yellow-400" : "text-white"}`}
                    aria-hidden
                  />
                  <span>{reposted ? "Remove repost" : "Repost"}</span>
                  <span className="ml-auto text-xs font-bold tabular-nums text-white/50">
                    {repostCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowLikeMenu(false);
                    onNotInterested();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-semibold"
                >
                  <EyeOff className="h-5 w-5 text-white" aria-hidden />
                  <span>Not interested</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowLikeMenu(false)}
                  className="mt-1 w-full rounded-xl px-3 py-3 text-[15px] font-semibold text-white/70"
                >
                  Cancel
                </button>
              </div>
            </div>
          );
          return typeof document !== "undefined" && document.body
            ? createPortal(sheet, document.body)
            : sheet;
        })()}

      {/* Long-Press Playback / Quality Sheet */}
      {showQualitySheet &&
        (() => {
          const sheet = (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Playback settings"
              className="fixed inset-0 z-[90] flex items-end justify-center"
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label="Close playback settings"
                onClick={() => setShowQualitySheet(false)}
                className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
              />
              <div className="sheet-up relative w-full max-w-[430px] space-y-3 rounded-t-2xl bg-[#1c1c1e] p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] text-white shadow-2xl md:mb-6 md:max-w-sm md:rounded-2xl">
                <div className="mx-auto h-1 w-10 rounded-full bg-white/25" aria-hidden />
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-white/65">
                    <Gauge className="size-4" />
                    <span>Playback speed</span>
                  </div>
                  <div className="mt-2 grid grid-cols-6 gap-1">
                    {PLAYBACK_SPEEDS.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => onChangeSpeed(rate)}
                        className={`rounded-lg py-1.5 text-xs font-bold tabular-nums transition ${
                          playbackRate === rate
                            ? "bg-white text-black"
                            : "bg-white/10 text-white/80 hover:bg-white/20"
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold text-white/65">Screen fit</p>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    {(["auto", "cover", "contain"] as const).map((fit) => (
                      <button
                        key={fit}
                        type="button"
                        onClick={() => onChangeFit(fit)}
                        className={`rounded-lg py-1.5 text-xs font-semibold capitalize transition ${
                          fitPreference === fit
                            ? "bg-white text-black"
                            : "bg-white/10 text-white/80 hover:bg-white/20"
                        }`}
                      >
                        {fit === "cover" ? "Fill" : fit === "contain" ? "Fit" : "Auto"}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onToggleAutoNext();
                    setShowQualitySheet(false);
                  }}
                  className="flex w-full items-center justify-between rounded-xl bg-white/5 px-3 py-2.5 text-sm font-semibold"
                >
                  <span>Auto-scroll to next clip</span>
                  <span className="text-xs text-white/65">{autoNext ? "On" : "Off"}</span>
                </button>
              </div>
            </div>
          );
          return typeof document !== "undefined" && document.body
            ? createPortal(sheet, document.body)
            : sheet;
        })()}

      {/* Share & Options Bottom Sheet */}
      {showShareSheet &&
        (() => {
          const sheet = (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Share and video options"
              className="fixed inset-0 z-[90] flex items-end justify-center"
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label="Close options"
                onClick={() => setShowShareSheet(false)}
                className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
              />
              <div className="sheet-up relative w-full max-w-[430px] rounded-t-2xl bg-[#1c1c1e] p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] text-white shadow-2xl md:mb-6 md:max-w-sm md:rounded-2xl">
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25" aria-hidden />

                <div className="mb-2 border-b border-white/10 px-2 pb-2.5">
                  <p className="truncate text-sm font-semibold text-white">{caption}</p>
                  <p className="mt-0.5 text-xs tabular-nums text-white/55">
                    {item.name} · {formatLocalBytes(item.blob.size)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowShareSheet(false);
                    onToggleRepost();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Repeat2 className={`h-5 w-5 ${reposted ? "text-yellow-400" : "text-white"}`} />
                  <span>{reposted ? "Remove repost" : "Repost"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onToggleMute();
                    setShowShareSheet(false);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  {muted ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                  <span>{muted ? "Unmute sound" : "Mute sound"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowShareSheet(false);
                    setShowQualitySheet(true);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Gauge className="h-5 w-5" />
                  <span>Speed &amp; screen fit ({playbackRate}x)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowShareSheet(false);
                    onOpenSoundPicker();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Music className="h-5 w-5" />
                  <span>Change sound / music</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowShareSheet(false);
                    onOpenEditor();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Pencil className="h-5 w-5" />
                  <span>Edit caption, creator &amp; privacy</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleShareFile()}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Share2 className="h-5 w-5" />
                  <span>Share file</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadCopy}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Download className="h-5 w-5" />
                  <span>Download copy</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowShareSheet(false);
                    onRemove();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold text-[#FE2C55] hover:bg-[#FE2C55]/10"
                >
                  <Trash2 className="h-5 w-5" />
                  <span>Remove from library</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowShareSheet(false)}
                  className="mt-1 w-full rounded-xl px-3 py-2.5 text-[15px] font-semibold text-white/70 hover:bg-white/5"
                >
                  Cancel
                </button>
              </div>
            </div>
          );
          return typeof document !== "undefined" && document.body
            ? createPortal(sheet, document.body)
            : sheet;
        })()}
    </section>
  );
}
