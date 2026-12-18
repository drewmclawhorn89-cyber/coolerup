import { findItem, useEquipped } from "@/lib/shop";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  ArrowLeft,
  Bookmark,
  Clock,
  Eye,
  EyeOff,
  Grid3x3,
  Film,
  Sticker,
  Heart,
  Lock,
  MessageCircle,
  Pencil,
  Plus,
  Repeat2,
  UserRoundPlus,
  UserRoundCheck,
  Wallet,
  X,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { BANNED_TEXT, useIsBanned } from "@/lib/safety";
import {
  EditProfileDialog,
  LINK_FIELDS,
  normalizeLink,
  resolveAvatarUrl,
} from "@/components/EditProfileDialog";
import {
  fetchMyLikes,
  formatCount,
  isImageUrl,
  parseCaption,
  resolveVideoUrl,
  type Video,
} from "@/lib/loop";
import {
  EMPTY_PROFILE_COUNTS,
  PROFILE_PAGE_SIZE,
  fetchLikedVideosPage,
  fetchProfileCounts,
  fetchProfileVideosPage,
  fetchRepostedVideosPage,
  fetchSavedVideosPage,
  type ProfileCounts,
} from "@/lib/profile";
import { ProfileCover } from "@/components/ProfileCover";
import { isVideoCoverUrl } from "@/lib/profileCover";
import { ProfileStats } from "@/components/ProfileStats";
import { ProfileFullVideos } from "@/components/ProfileFullVideos";
import { ProfileGifs } from "@/components/ProfileGifs";
import { MemberPosts } from "@/components/MemberPosts";
import { CreatorSubscribeButton } from "@/components/CreatorSubscribeButton";
import { ProfileBackgroundLayer } from "@/components/ProfileBackgroundLayer";
import { ProfileSongPlayer } from "@/components/ProfileSongPlayer";
import { TopFriendsRow } from "@/components/TopFriendsRow";
import { FacebookProfileAddonsDialog } from "@/components/FacebookProfileAddonsDialog";
import { FacebookProfileAddonsSection } from "@/components/FacebookProfileAddonsSection";
import {
  extractFacebookPageAddons,
  FACEBOOK_PAGE_ADDONS_CHANGED_EVENT,
  FACEBOOK_PAGE_ADDONS_KEY,
  type FacebookPageAddons,
} from "@/lib/facebookProfileAddons";
import {
  bioFontClassName,
  createDefaultCustomization,
  fetchProfileCustomization,
  fetchTopFriendProfiles,
  getContrastTextForAccent,
  getReadableProfileTextColor,
  needsContrastOverlay,
  normalizeHexColor,
  PROFILE_CUSTOMIZATION_CHANGED_EVENT,
  type ProfileCustomization,
  type TopFriendProfile,
} from "@/lib/profileCustomization";
import { useProfileMediaCounts } from "@/lib/profileMediaCounts";
import { canSeeProfileSection } from "@/lib/profileVisibility";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { TikTokProfileCard } from "@/components/TikTokProfileCard";
import { VideoCard } from "@/components/VideoCard";
import { StoryViewer } from "@/components/StoryViewer";
import { StoryCreatorDialog } from "@/components/StoryCreatorDialog";
import { HighlightsRow } from "@/components/HighlightsRow";
import {
  fetchStories,
  getSeenStoryIds,
  STORIES_CHANGED_EVENT,
  STORY_SEEN_EVENT,
  type Story,
} from "@/lib/stories";
import { useChristmasMode } from "@/lib/christmas";
import { toast } from "sonner";
import { followUser, unfollowUser } from "@/lib/follow";
import { areProfileFriends, profileFollowsViewer } from "@/lib/profileFriendship";
import { notifyUser } from "@/lib/notify";
import {
  cancelFollowRequest,
  canViewAccountContent,
  fetchLockedPrivateFollowerCount,
  FOLLOW_REQUESTS_CHANGED_EVENT,
  getFollowRelation,
  PRIVATE_ACCOUNT_CHANGED_EVENT,
  removeFollower,
  type FollowRelationStatus,
} from "@/lib/privateAccount";
import type { Profile as ProfileRow } from "@/hooks/useAuth";
import { OnlineDot, OnlineStatusSubtitle } from "@/components/OnlineStatusBadge";
import { normalizePresenceHandle, useOnlineStatus, useOnlineStatuses } from "@/lib/onlineStatus";
import { ReportButton } from "@/components/ReportButton";
import { PaidVideoGate } from "@/components/PaidVideoGate";
import { PAID_GOLD } from "@/components/PaidVideoFields";
import {
  formatPriceCents,
  useMyPaidVideos,
  usePurchasedVideos,
  useVideoOwnership,
  type PaidVideoKind,
} from "@/lib/paidVideos";
import { useCompressedThumbnail } from "@/lib/thumbnailCache";
import { isLiteMode, useNetwork } from "@/lib/network";
import { preloadModeFor } from "@/lib/feedPaging";
import { planById, useSubscription } from "@/lib/subscriptions";
import { useTrial } from "@/lib/trial";
import { FeedLoadingSpinner } from "@/components/FeedLoadingSpinner";
import { ListRowSkeleton, VideoGridSkeleton } from "@/components/Skeletons";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { getPublicProfileSummary } from "@/lib/publicProfile.functions";
import { profileSearchHead } from "@/lib/profileSeo";

const publicProfileOptions = (handle: string) =>
  queryOptions({
    queryKey: ["public-profile-search", handle],
    queryFn: async () => {
      try {
        return (await getPublicProfileSummary({ data: handle })) ?? null;
      } catch {
        return null;
      }
    },
    staleTime: 0,
  });

const FOLLOW_PAGE_SIZE = 10;

export const Route = createFileRoute("/u/$username")({
  staticData: { sitemap: true },
  validateSearch: (search: Record<string, unknown>): { video?: string } => ({
    ...(typeof search["video"] === "string" && search["video"].trim()
      ? { video: search["video"].trim() }
      : {}),
  }),
  loader: async ({ params, context }) => {
    try {
      return await context.queryClient.ensureQueryData(publicProfileOptions(params.username));
    } catch {
      return null;
    }
  },
  head: ({ params, loaderData }) => profileSearchHead(params.username, loaderData ?? null),
  errorComponent: ({ reset }) => (
    <div className="flex min-h-screen w-full flex-col items-center justify-center bg-background px-4 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-foreground">
      <p role="alert" className="text-center text-base font-semibold">
        Unable to load this profile. Please try again.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button type="button" onClick={() => reset()}>
          Try again
        </Button>
        <Button asChild variant="outline">
          <Link to="/">Go home</Link>
        </Button>
      </div>
    </div>
  ),
  notFoundComponent: () => (
    <div className="flex min-h-screen w-full flex-col items-center justify-center bg-background px-4 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-foreground">
      <p className="text-base font-semibold">Profile not found.</p>
      <div className="mt-4">
        <Button asChild variant="outline">
          <Link to="/">Go home</Link>
        </Button>
      </div>
    </div>
  ),
  component: Profile,
});

function Thumb({ url, caption, mature }: { url: string; caption: string; mature?: boolean }) {
  const [src, setSrc] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const isImage = isImageUrl(url);
  const compressed = useCompressedThumbnail(isImage && src ? src : null, { maxDim: 240 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const obs = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setNear(true);
          obs.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let alive = true;
    resolveVideoUrl(url).then((u) => {
      if (alive) setSrc(u);
    });
    return () => {
      alive = false;
    };
  }, [url, near]);
  if (!src) return <div ref={boxRef} className="h-full w-full bg-zinc-900" />;
  // A grid tile is just a preview, so an 18+ post is blurred here and the lock
  // badge is drawn over it. Nothing full-size is ever shown from the grid.
  const blurClass = mature ? "scale-110 blur-xl" : "";
  return isImage ? (
    <img
      src={compressed ?? src}
      alt={caption}
      loading="lazy"
      decoding="async"
      className={`h-full w-full object-cover ${blurClass}`}
    />
  ) : (
    <video
      src={`${src}#t=0.5`}
      muted
      playsInline
      preload="metadata"
      className={`h-full w-full object-cover ${blurClass}`}
    />
  );
}

function FollowAvatarImg({ avatar, alt }: { avatar: string; alt: string }) {
  const compressed = useCompressedThumbnail(avatar, { maxDim: 120 });
  return (
    <img
      src={compressed ?? avatar}
      alt={alt}
      loading="lazy"
      decoding="async"
      className="h-full w-full object-cover"
    />
  );
}

type FollowingUser = {
  handle: string;
  display_name: string | null;
  avatar: string | null;
};

type TabKey =
  "videos" | "private" | "full_videos" | "gifs" | "members" | "reposts" | "liked" | "saved";

/** Each media format has its own profile tab. */
const TABS = [
  { key: "videos", label: "Videos", icon: Grid3x3 },
  // Owner-only: their own private posts get a shelf of their own instead of
  // sitting mixed into the public Videos grid.
  { key: "private", label: "Private videos", icon: EyeOff },
  { key: "full_videos", label: "Full videos", icon: Film },
  { key: "gifs", label: "GIFs & stickers", icon: Sticker },
  { key: "members", label: "Members", icon: Lock },
  { key: "reposts", label: "Reposts", icon: Repeat2 },
  { key: "liked", label: "Liked videos", icon: Heart },
  { key: "saved", label: "Saved videos", icon: Bookmark },
] as const;

/* -------------------------------------------------------------------------- */
/*  Paid video shelves                                                        */
/* -------------------------------------------------------------------------- */

/** One card on either shelf, normalised from the two different row shapes. */
type ShelfItem = {
  id: string;
  kind: PaidVideoKind;
  title: string;
  thumbnailUrl: string | null;
  videoUrl: string;
  priceCents: number;
  subtitle?: string | undefined;
};

/**
 * A single shelf card. Long form opens the real watch page; short form opens a
 * small in-page player, because short videos have no page of their own.
 */
function PaidShelfCard({ item, onOpen }: { item: ShelfItem; onOpen: (item: ShelfItem) => void }) {
  const owned = useVideoOwnership(item.id, item.kind, true);
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    resolveVideoUrl(item.videoUrl)
      .then((u) => {
        if (alive) setSrc(u);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.videoUrl]);

  const inner = (
    <>
      <div className="absolute inset-0 bg-secondary">
        {src ? (
          <video
            src={src}
            muted
            playsInline
            preload="metadata"
            className="h-full w-full object-cover"
          />
        ) : null}
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-1.5 pb-1.5 pt-6">
        <p className="line-clamp-2 text-[11px] font-semibold leading-tight text-white">
          {item.title || "Paid video"}
        </p>
        {item.subtitle && (
          <p className="mt-0.5 truncate text-[10px] text-white/60">{item.subtitle}</p>
        )}
      </div>
      <span
        className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold leading-none"
        style={{ backgroundColor: "rgba(0,0,0,0.78)", color: PAID_GOLD }}
      >
        <span aria-hidden>{owned ? "✓" : "🔒"}</span>
        {owned ? "Unlocked" : formatPriceCents(item.priceCents)}
      </span>
    </>
  );

  if (item.kind === "full") {
    return (
      <Link
        to="/watch/$id"
        params={{ id: item.id }}
        className="group relative aspect-[3/4] w-32 shrink-0 overflow-hidden rounded-lg bg-secondary"
        aria-label={`Open ${item.title || "paid video"}`}
      >
        {inner}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className="group relative aspect-[3/4] w-32 shrink-0 overflow-hidden rounded-lg bg-secondary"
      aria-label={`Play ${item.title || "paid video"}`}
    >
      {inner}
    </button>
  );
}

/** A titled horizontal shelf with an honest empty state. */
function PaidShelf({
  title,
  hint,
  empty,
  items,
  loading,
  onOpen,
}: {
  title: string;
  hint?: string;
  empty: string;
  items: ShelfItem[];
  loading: boolean;
  onOpen: (item: ShelfItem) => void;
}) {
  return (
    <section className="rounded-2xl border border-border p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <span aria-hidden style={{ color: PAID_GOLD }}>
            🔒
          </span>
          {title}
        </h2>
        {items.length > 0 && (
          <span className="text-xs tabular-nums text-muted-foreground">{items.length}</span>
        )}
      </div>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
      {loading ? (
        <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1">
          {items.map((item) => (
            <PaidShelfCard key={`${item.kind}:${item.id}`} item={item} onOpen={onOpen} />
          ))}
        </div>
      )}
    </section>
  );
}

function Profile() {
  const { username } = Route.useParams();
  const { video: requestedVideoId } = Route.useSearch();
  const { data: publicSummary } = useSuspenseQuery(publicProfileOptions(username));
  const navigate = useNavigate();
  const openedVideoParamRef = useRef<string | null>(null);
  // A banned account keeps no public profile: no grid, no counts, no videos.
  const banned = useIsBanned(username);
  const auth = useAuth();
  // Red/green ring instead of the usual pink gradient, Nov 15 2026 -> Jan 1 2027.
  const christmas = useChristmasMode();
  const net = useNetwork();
  const lite = isLiteMode(net);
  const [counts, setCounts] = useState<ProfileCounts | null>(null);
  const [videos, setVideos] = useState<Video[] | null>(null);
  const [privateVideos, setPrivateVideos] = useState<Video[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [viewerActiveIndex, setViewerActiveIndex] = useState(0);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [fbAddonsOpen, setFbAddonsOpen] = useState(false);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [muted, setMuted] = useState(false);
  const [tab, setTab] = useState<TabKey>("videos");
  const [saved, setSaved] = useState<Video[]>([]);
  const [reposts, setReposts] = useState<Video[]>([]);
  const [likedVideos, setLikedVideos] = useState<Video[] | null>(null);
  const [likedLoading, setLikedLoading] = useState(false);
  /** Whether another page exists per tab (drives infinite scroll). */
  const [hasMore, setHasMore] = useState<Record<TabKey, boolean>>({
    videos: true,
    private: true,
    full_videos: false,
    gifs: false,
    members: false,
    reposts: true,
    liked: true,
    saved: true,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  /** Bumped after the viewer closes so a tab can refresh its first page. */
  const [reloadKey, setReloadKey] = useState(0);
  const viewer = useRef<HTMLDivElement>(null);
  const [stories, setStories] = useState<Story[]>([]);
  const [storyOpen, setStoryOpen] = useState(false);
  const [storyCreatorOpen, setStoryCreatorOpen] = useState(false);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [seenStoryIds, setSeenStoryIds] = useState<Set<string>>(() => getSeenStoryIds());
  const [followStatus, setFollowStatus] = useState<FollowRelationStatus>("none");
  const [followsViewer, setFollowsViewer] = useState(false);
  const friends = areProfileFriends(followStatus, followsViewer);
  const following = followStatus === "following";
  const [followBusy, setFollowBusy] = useState(false);
  const [lockedFollowerCount, setLockedFollowerCount] = useState<number | null>(null);
  const [removingFollower, setRemovingFollower] = useState<string | null>(null);
  const [followingOpen, setFollowingOpen] = useState(false);
  const [followingUsers, setFollowingUsers] = useState<FollowingUser[] | null>(null);
  const [followingHasMore, setFollowingHasMore] = useState(false);
  const [followingLoadingMore, setFollowingLoadingMore] = useState(false);
  const followingOffsetRef = useRef(0);
  const followingLoadingRef = useRef(false);
  const followingScrollRef = useRef<HTMLDivElement | null>(null);
  const followingSentinelRef = useRef<HTMLDivElement | null>(null);
  const [followersOpen, setFollowersOpen] = useState(false);
  const [followersUsers, setFollowersUsers] = useState<FollowingUser[] | null>(null);
  const [followersHasMore, setFollowersHasMore] = useState(false);
  const [followersLoadingMore, setFollowersLoadingMore] = useState(false);
  const followersOffsetRef = useRef(0);
  const followersLoadingRef = useRef(false);
  const followersScrollRef = useRef<HTMLDivElement | null>(null);
  const followersSentinelRef = useRef<HTMLDivElement | null>(null);

  const [followersSentinelRefCurrent] = useState(null);
  void followersSentinelRefCurrent;
  const [customization, setCustomization] = useState<ProfileCustomization>(() =>
    createDefaultCustomization(""),
  );
  const [topFriendProfiles, setTopFriendProfiles] = useState<TopFriendProfile[]>([]);
  const [profileSongPlaying, setProfileSongPlaying] = useState(false);

  const equipped = useEquipped(username);
  const isOwn = !!auth.handle && auth.handle === username;
  const activeCustomization = useMemo(
    () =>
      !isOwn && customization.is_public === false
        ? createDefaultCustomization(profile?.id ?? "")
        : customization,
    [customization, isOwn, profile?.id],
  );
  // The owner's plan is read from the account, so it follows them to a new
  // phone. Other viewers see nothing here.
  const mySubscription = useSubscription(isOwn ? auth.handle : null);
  const myTrial = useTrial(isOwn ? auth.handle : null);
  /** Paid shelves are private: they only ever load for your own profile. */
  const myPaid = useMyPaidVideos(isOwn ? (profile?.id ?? null) : null);
  const purchased = usePurchasedVideos(isOwn ? (auth.user?.id ?? null) : null);
  const [paidPreview, setPaidPreview] = useState<ShelfItem | null>(null);
  const [paidPreviewSrc, setPaidPreviewSrc] = useState("");
  useEffect(() => {
    if (!paidPreview) {
      setPaidPreviewSrc("");
      return;
    }
    let alive = true;
    resolveVideoUrl(paidPreview.videoUrl)
      .then((u) => {
        if (alive) setPaidPreviewSrc(u);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [paidPreview]);
  const showLiked = profile?.show_liked !== false;
  const canSeeShortVideos = canSeeProfileSection(profile?.profile_visibility, "videos", isOwn);
  const canSeeReposts = canSeeProfileSection(profile?.profile_visibility, "reposts", isOwn);
  const isLockedPrivate = !canViewAccountContent({
    isPrivate: profile?.is_private,
    isOwn,
    isFollowing: followStatus === "following",
  });
  const canSeeLiked = !isLockedPrivate && (showLiked || isOwn);
  const fbPageAddons = useMemo(
    () => extractFacebookPageAddons(profile?.links ?? (isOwn ? auth.profile?.links : null)),
    [profile?.links, isOwn, auth.profile?.links],
  );
  const mediaCounts = useProfileMediaCounts(
    profile?.id ?? null,
    !isLockedPrivate && canSeeProfileSection(profile?.profile_visibility, "full_videos", isOwn),
    !isLockedPrivate && canSeeProfileSection(profile?.profile_visibility, "gifs", isOwn),
  );
  const profilePresence = useOnlineStatus(username);
  const dialogHandles = useMemo(
    () => [
      ...(followingUsers ?? []).map((u) => u.handle),
      ...(followersUsers ?? []).map((u) => u.handle),
    ],
    [followingUsers, followersUsers],
  );
  const dialogPresence = useOnlineStatuses(dialogHandles);

  useEffect(() => {
    if (!username || !auth.user || isOwn) {
      setFollowStatus("none");
      setFollowsViewer(false);
      return;
    }
    let active = true;
    setFollowStatus("none");
    setFollowsViewer(false);
    const refreshRelation = () => {
      void Promise.all([
        getFollowRelation(auth.user?.id, username),
        profileFollowsViewer(profile?.id ?? null, auth.handle ?? null),
      ])
        .then(([status, reverse]) => {
          if (!active) return;
          setFollowStatus(status);
          setFollowsViewer(reverse);
        })
        .catch(() => {
          if (active) setFollowsViewer(false);
        });
    };
    refreshRelation();
    window.addEventListener(FOLLOW_REQUESTS_CHANGED_EVENT, refreshRelation);
    window.addEventListener(PRIVATE_ACCOUNT_CHANGED_EVENT, refreshRelation);
    window.addEventListener("focus", refreshRelation);
    return () => {
      active = false;
      window.removeEventListener(FOLLOW_REQUESTS_CHANGED_EVENT, refreshRelation);
      window.removeEventListener(PRIVATE_ACCOUNT_CHANGED_EVENT, refreshRelation);
      window.removeEventListener("focus", refreshRelation);
    };
  }, [username, auth.user?.id, auth.handle, profile?.id, isOwn]);

  async function toggleProfileFollow() {
    if (followBusy || isOwn || !username) return;
    if (!auth.user) {
      await auth.signIn();
      return;
    }
    if (!auth.handle) {
      toast.error("Complete your profile before following accounts");
      return;
    }
    const prev = followStatus;
    setFollowBusy(true);
    if (prev === "following") {
      setFollowStatus("none");
      const result = await unfollowUser({ followerId: auth.user.id, followingUsername: username });
      if (!result.ok) {
        setFollowStatus(prev);
        toast.error(result.error || "Couldn't update follow");
      }
    } else if (prev === "requested") {
      setFollowStatus("none");
      const result = await cancelFollowRequest(auth.user.id, username);
      if (!result.ok) {
        setFollowStatus(prev);
        toast.error(result.error || "Couldn't cancel follow request");
      } else {
        toast.success("Follow request cancelled");
      }
    } else {
      const targetPrivate = Boolean(profile?.is_private);
      setFollowStatus(targetPrivate ? "requested" : "following");
      const result = await followUser({
        followerId: auth.user.id,
        followerUsername: auth.handle,
        followingUsername: username,
      });
      if (!result.ok) {
        setFollowStatus(prev);
        toast.error(result.error || "Couldn't update follow");
      } else {
        const nextStatus: FollowRelationStatus =
          result.status === "requested" ? "requested" : "following";
        setFollowStatus(nextStatus);
        if (nextStatus === "requested") {
          toast.success(`Requested to follow @${username}`);
        } else if (profile?.id) {
          void notifyUser({
            targetUserId: profile.id,
            actorUserId: auth.user.id,
            type: "follow",
            text: `@${auth.handle} started following you`,
            url: `/u/${auth.handle}`,
            title: "New follower",
          });
        }
      }
    }
    setFollowBusy(false);
  }

  const hydrateFollowProfiles = useCallback(async (handles: string[]): Promise<FollowingUser[]> => {
    const unique = Array.from(new Set(handles.filter(Boolean)));
    if (unique.length === 0) return [];
    const { data: profiles } = await supabase
      .from("profiles")
      .select("handle, display_name, avatar_url")
      .in("handle", unique);
    const byHandle = new Map((profiles ?? []).map((p) => [p.handle, p]));
    return Promise.all(
      unique.map(async (handle) => {
        const p = byHandle.get(handle);
        return {
          handle,
          display_name: p?.display_name ?? null,
          avatar: await resolveAvatarUrl(p?.avatar_url),
        } as FollowingUser;
      }),
    );
  }, []);

  const loadFollowingPage = useCallback(
    async (append: boolean) => {
      if (!username || followingLoadingRef.current) return;
      if (isLockedPrivate) {
        setFollowingUsers([]);
        setFollowingHasMore(false);
        return;
      }
      if (append && !followingHasMore) return;
      followingLoadingRef.current = true;
      if (append) setFollowingLoadingMore(true);
      try {
        const offset = append ? followingOffsetRef.current : 0;
        const { data: rows } = await supabase
          .from("follows")
          .select("following_username")
          .eq("follower_username", username)
          .order("created_at", { ascending: false })
          .range(offset, offset + FOLLOW_PAGE_SIZE - 1);
        const rawHandles = (rows ?? []).map((r) => r.following_username).filter(Boolean);
        followingOffsetRef.current = offset + rawHandles.length;
        setFollowingHasMore(rawHandles.length === FOLLOW_PAGE_SIZE);
        const list = await hydrateFollowProfiles(rawHandles);
        setFollowingUsers((prev) => {
          if (!append) return list;
          const cur = prev ?? [];
          const seen = new Set(cur.map((u) => u.handle));
          return [...cur, ...list.filter((u) => !seen.has(u.handle))];
        });
      } finally {
        followingLoadingRef.current = false;
        setFollowingLoadingMore(false);
      }
    },
    [username, followingHasMore, hydrateFollowProfiles, isLockedPrivate],
  );

  useEffect(() => {
    if (!followingOpen || !username) return;
    followingOffsetRef.current = 0;
    setFollowingHasMore(false);
    setFollowingUsers(null);
    void loadFollowingPage(false);
  }, [followingOpen, username, isLockedPrivate]);

  useEffect(() => {
    const root = followingScrollRef.current;
    const sentinel = followingSentinelRef.current;
    if (
      !followingOpen ||
      !root ||
      !sentinel ||
      !followingHasMore ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadFollowingPage(true);
      },
      { root, rootMargin: "100px" },
    );
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [followingOpen, followingHasMore, followingUsers?.length, loadFollowingPage]);

  const loadFollowersPage = useCallback(
    async (append: boolean) => {
      if (!username || followersLoadingRef.current) return;
      if (isLockedPrivate) {
        setFollowersUsers([]);
        setFollowersHasMore(false);
        return;
      }
      if (append && !followersHasMore) return;
      followersLoadingRef.current = true;
      if (append) setFollowersLoadingMore(true);
      try {
        const offset = append ? followersOffsetRef.current : 0;
        const { data: rows } = await supabase
          .from("follows")
          .select("follower_username")
          .eq("following_username", username)
          .order("created_at", { ascending: false })
          .range(offset, offset + FOLLOW_PAGE_SIZE - 1);
        const rawHandles = (rows ?? []).map((r) => r.follower_username).filter(Boolean);
        followersOffsetRef.current = offset + rawHandles.length;
        setFollowersHasMore(rawHandles.length === FOLLOW_PAGE_SIZE);
        const list = await hydrateFollowProfiles(rawHandles);
        setFollowersUsers((prev) => {
          if (!append) return list;
          const cur = prev ?? [];
          const seen = new Set(cur.map((u) => u.handle));
          return [...cur, ...list.filter((u) => !seen.has(u.handle))];
        });
      } finally {
        followersLoadingRef.current = false;
        setFollowersLoadingMore(false);
      }
    },
    [username, followersHasMore, hydrateFollowProfiles, isLockedPrivate],
  );

  useEffect(() => {
    if (!followersOpen || !username) return;
    followersOffsetRef.current = 0;
    setFollowersHasMore(false);
    setFollowersUsers(null);
    void loadFollowersPage(false);
  }, [followersOpen, username, isLockedPrivate]);

  useEffect(() => {
    const root = followersScrollRef.current;
    const sentinel = followersSentinelRef.current;
    if (
      !followersOpen ||
      !root ||
      !sentinel ||
      !followersHasMore ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadFollowersPage(true);
      },
      { root, rootMargin: "100px" },
    );
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [followersOpen, followersHasMore, followersUsers?.length, loadFollowersPage]);

  useEffect(() => {
    if (!username) return;
    let alive = true;
    const loadProfile = async () => {
      try {
        const cols =
          "id, handle, username, display_name, bio, avatar_url, cover_url, cover_hidden, cover_deleted_at, links, created_at, onboarding_complete, show_liked, profile_visibility, is_admin, is_private, allow_messages_from_everyone";
        const initial = await supabase
          .from("profiles")
          .select(cols)
          .eq("handle", username)
          .maybeSingle();
        let data = initial.data;
        if (!initial.error && !data) {
          const ci = await supabase
            .from("profiles")
            .select(cols)
            .ilike("handle", username)
            .maybeSingle();
          data = ci.data;
        }
        if (initial.error) {
          // Graceful fallback if the remote DB hasn't applied the latest columns yet.
          const legacy = await supabase
            .from("profiles")
            .select(
              "id, handle, username, display_name, bio, avatar_url, links, created_at, onboarding_complete, show_liked, is_admin",
            )
            .eq("handle", username)
            .maybeSingle();
          data = legacy.data as typeof data;
        }
        if (!alive) return;
        const row = (data as ProfileRow | null) ?? null;
        setProfile(row);
        try {
          const url = await resolveAvatarUrl(row?.avatar_url);
          if (alive) setAvatar(url);
        } catch {
          if (alive) setAvatar(null);
        }
      } catch {
        if (!alive) return;
        setProfile(null);
        setAvatar(null);
      }
    };
    void loadProfile();
    const onPrivChange = () => void loadProfile();
    const onFbAddonsChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ userId?: string; data?: FacebookPageAddons }>).detail;
      if (detail?.data) {
        setProfile((prev) => {
          if (!prev || (detail.userId && prev.id !== detail.userId)) return prev;
          const prevLinks =
            prev.links && typeof prev.links === "object"
              ? (prev.links as Record<string, unknown>)
              : {};
          return {
            ...prev,
            links: {
              ...prevLinks,
              [FACEBOOK_PAGE_ADDONS_KEY]: detail.data,
            } as unknown as Record<string, string>,
          };
        });
      }
      void loadProfile();
    };
    window.addEventListener(PRIVATE_ACCOUNT_CHANGED_EVENT, onPrivChange);
    window.addEventListener(FACEBOOK_PAGE_ADDONS_CHANGED_EVENT, onFbAddonsChange);
    return () => {
      alive = false;
      window.removeEventListener(PRIVATE_ACCOUNT_CHANGED_EVENT, onPrivChange);
      window.removeEventListener(FACEBOOK_PAGE_ADDONS_CHANGED_EVENT, onFbAddonsChange);
    };
  }, [
    username,
    auth.profile?.avatar_url,
    auth.profile?.cover_url,
    auth.profile?.cover_hidden,
    auth.profile?.display_name,
    auth.profile?.bio,
    auth.profile?.is_private,
    auth.profile?.links,
  ]);

  // Keep cover banner & profile header synced immediately for visitors when owner updates it.
  useEffect(() => {
    const profileId = profile?.id;
    if (!profileId || typeof supabase.channel !== "function") return;
    const ch = supabase
      .channel(`profile-banner:${profileId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${profileId}` },
        (payload) => {
          const next = payload.new as Partial<ProfileRow> | undefined;
          if (!next) return;
          setProfile((prev) =>
            prev
              ? {
                  ...prev,
                  ...(next.cover_url !== undefined ? { cover_url: next.cover_url } : {}),
                  ...(next.cover_hidden !== undefined ? { cover_hidden: next.cover_hidden } : {}),
                  ...(next.display_name !== undefined ? { display_name: next.display_name } : {}),
                  ...(next.bio !== undefined ? { bio: next.bio } : {}),
                }
              : prev,
          );
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [profile?.id]);

  useEffect(() => {
    const pid = profile?.id;
    if (!pid) {
      setCustomization(createDefaultCustomization(""));
      return;
    }
    let alive = true;
    const loadCustomization = () => {
      void fetchProfileCustomization(pid).then((next) => {
        if (alive) setCustomization(next);
      });
    };
    loadCustomization();
    const onCustomChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ userId?: string; data?: ProfileCustomization }>).detail;
      if (detail?.userId === pid && detail.data) {
        setCustomization(detail.data);
      } else {
        loadCustomization();
      }
    };
    window.addEventListener(PROFILE_CUSTOMIZATION_CHANGED_EVENT, onCustomChange);
    const ch =
      typeof supabase.channel === "function"
        ? supabase
            .channel(`profile-customization:${pid}`)
            .on(
              "postgres_changes",
              {
                event: "*",
                schema: "public",
                table: "profile_customization",
                filter: `user_id=eq.${pid}`,
              },
              () => {
                loadCustomization();
              },
            )
            .subscribe()
        : null;
    return () => {
      alive = false;
      window.removeEventListener(PROFILE_CUSTOMIZATION_CHANGED_EVENT, onCustomChange);
      if (ch) void supabase.removeChannel(ch);
    };
  }, [profile?.id]);

  useEffect(() => {
    if (
      isLockedPrivate ||
      !activeCustomization.show_top_friends ||
      activeCustomization.top_friends.length === 0
    ) {
      setTopFriendProfiles([]);
      return;
    }
    let alive = true;
    void fetchTopFriendProfiles(activeCustomization.top_friends).then((rows) => {
      if (alive) setTopFriendProfiles(rows);
    });
    return () => {
      alive = false;
    };
  }, [isLockedPrivate, activeCustomization.show_top_friends, activeCustomization.top_friends]);

  // Exact totals for every profile number. `count: "exact"` ignores the 1000
  // row response cap that used to freeze counts at "1000".
  useEffect(() => {
    if (!username) return;
    let alive = true;
    setCounts(null);
    fetchProfileCounts(profile?.id ?? "", username)
      .then((next) => {
        if (!alive) return;
        setCounts(next);
      })
      .catch(() => {
        if (alive) setCounts(EMPTY_PROFILE_COUNTS);
      });
    return () => {
      alive = false;
    };
  }, [username, profile?.id, reloadKey, followStatus]);

  useEffect(() => {
    if (!username || !isLockedPrivate) {
      setLockedFollowerCount(null);
      return;
    }
    let alive = true;
    void fetchLockedPrivateFollowerCount(username).then((count) => {
      if (alive) setLockedFollowerCount(count);
    });
    return () => {
      alive = false;
    };
  }, [username, isLockedPrivate, reloadKey]);

  // Re-read the exact counts when the tab regains focus, so a device that was
  // showing a stale cached number (the old "1000" cap) snaps to the same total
  // every other device sees.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") setReloadKey((k) => k + 1);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    if (!username) return;
    const load = () => {
      fetchStories(username)
        .then(setStories)
        .catch(() => setStories([]));
    };
    load();
    const onStoriesChanged = (event: Event) => {
      const target = (event as CustomEvent<{ username?: string | null }>).detail?.username;
      if (!target || target.toLowerCase() === username.toLowerCase()) {
        load();
      }
    };
    window.addEventListener(STORIES_CHANGED_EVENT, onStoriesChanged);
    return () => window.removeEventListener(STORIES_CHANGED_EVENT, onStoriesChanged);
  }, [username]);

  useEffect(() => {
    const syncSeen = () => setSeenStoryIds(getSeenStoryIds());
    window.addEventListener(STORY_SEEN_EVENT, syncSeen);
    return () => window.removeEventListener(STORY_SEEN_EVENT, syncSeen);
  }, []);

  // --- Paged grids ---------------------------------------------------------
  // Every tab loads 30 cards at a time via `.range()`, so a creator with 1,500
  // videos keeps scrolling past the old 1000-row ceiling instead of stopping.

  const loadPage = useCallback(
    async (key: TabKey, offset: number): Promise<{ rows: Video[]; hasMore: boolean }> => {
      if (!username || isLockedPrivate) return { rows: [], hasMore: false };
      if ((key === "videos" && !canSeeShortVideos) || (key === "reposts" && !canSeeReposts))
        return { rows: [], hasMore: false };
      if (key === "videos")
        return fetchProfileVideosPage(username, offset, PROFILE_PAGE_SIZE, profile?.id, "public");
      // The Private tab is the owner's own shelf — nobody else can ever load it.
      if (key === "private") {
        if (!isOwn) return { rows: [], hasMore: false };
        return fetchProfileVideosPage(username, offset, PROFILE_PAGE_SIZE, profile?.id, "private");
      }
      if (!profile?.id) return { rows: [], hasMore: false };
      if (key === "liked") {
        if (!canSeeLiked) return { rows: [], hasMore: false };
        return fetchLikedVideosPage(profile.id, offset, PROFILE_PAGE_SIZE);
      }
      // Vault/Saved is private: only the owner ever reads it.
      if (key === "saved") {
        if (!isOwn) return { rows: [], hasMore: false };
        return fetchSavedVideosPage(profile.id, offset, PROFILE_PAGE_SIZE);
      }
      return fetchRepostedVideosPage(profile.id, offset, PROFILE_PAGE_SIZE);
    },
    [username, profile?.id, canSeeLiked, isOwn, isLockedPrivate, canSeeShortVideos, canSeeReposts],
  );

  const applyRows = useCallback((key: TabKey, rows: Video[], replace: boolean) => {
    const merge = (prev: Video[] | null) => {
      const base = replace ? [] : (prev ?? []);
      const seen = new Set(base.map((v) => v.id));
      return [...base, ...rows.filter((r) => !seen.has(r.id))];
    };
    if (key === "videos") setVideos(merge);
    else if (key === "private") setPrivateVideos(merge);
    else if (key === "liked") setLikedVideos(merge);
    else if (key === "saved") setSaved(merge);
    else setReposts(merge);
  }, []);

  // First page for the active tab (and after the viewer closes, so un-likes and
  // deletes are reflected).
  useEffect(() => {
    if (!username) return;
    if (tab === "full_videos" || tab === "gifs" || tab === "members") {
      setOpen(null);
      setLoadingMore(false);
      return;
    }
    let alive = true;
    setOpen(null);
    setLoadingMore(true);
    if (tab === "liked") setLikedLoading(true);
    loadPage(tab, 0)
      .then(({ rows, hasMore: more }) => {
        if (!alive) return;
        applyRows(tab, rows, true);
        setHasMore((prev) => ({ ...prev, [tab]: more }));
      })
      .catch(() => {
        if (!alive) return;
        applyRows(tab, [], true);
        setHasMore((prev) => ({ ...prev, [tab]: false }));
      })
      .finally(() => {
        if (!alive) return;
        setLoadingMore(false);
        setLikedLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tab, username, profile?.id, reloadKey, loadPage, applyRows]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore[tab]) return;
    const current =
      tab === "videos"
        ? videos
        : tab === "private"
          ? privateVideos
          : tab === "liked"
            ? likedVideos
            : tab === "saved"
              ? saved
              : reposts;
    const offset = current?.length ?? 0;
    const key = tab;
    setLoadingMore(true);
    try {
      const { rows, hasMore: more } = await loadPage(key, offset);
      applyRows(key, rows, false);
      setHasMore((prev) => ({ ...prev, [key]: more }));
    } catch {
      setHasMore((prev) => ({ ...prev, [key]: false }));
    } finally {
      setLoadingMore(false);
    }
  }, [
    loadingMore,
    hasMore,
    tab,
    videos,
    privateVideos,
    likedVideos,
    saved,
    reposts,
    loadPage,
    applyRows,
  ]);

  useEffect(() => {
    fetchMyLikes()
      .then(setLikedIds)
      .catch(() => {});
  }, [open !== null]);
  // Switching tabs always starts the grid from the top.
  useEffect(() => {
    setOpen(null);
  }, [tab]);
  // Vault/Saved is owner-only, so a non-owner can never be left on that tab.
  useEffect(() => {
    if ((tab === "saved" || tab === "private") && !isOwn) setTab("videos");
  }, [tab, isOwn]);
  const viewerScrollTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (open === null) return;
    setViewerActiveIndex(open);
    const el = viewer.current;
    if (el) el.scrollTop = open * el.clientHeight;
    return () => {
      if (viewerScrollTimerRef.current !== null) {
        window.clearTimeout(viewerScrollTimerRef.current);
        viewerScrollTimerRef.current = null;
      }
    };
  }, [open]);

  useEffect(() => {
    if (!requestedVideoId || !videos || tab !== "videos") return;
    if (openedVideoParamRef.current === requestedVideoId) return;
    const idx = videos.findIndex((v) => v.id === requestedVideoId);
    if (idx !== -1) {
      openedVideoParamRef.current = requestedVideoId;
      setOpen(idx);
    }
  }, [requestedVideoId, videos, tab]);

  // Single source of truth. The header stats and the tab labels both read these
  // exact count-query values — never `array.length`, which is only one page and
  // used to freeze at 1000. Header formats compact, tabs stay exact, but the
  // underlying number is the same variable.
  const videoCount = isLockedPrivate || !canSeeShortVideos ? 0 : (counts?.videos ?? 0);
  // Private posts are counted separately and only ever for the owner.
  const privateVideoCount = isOwn && !isLockedPrivate ? (counts?.privateVideos ?? 0) : 0;
  // Liked tab is private when the owner hides it — don't leak the number either.
  const likesGivenCount = isLockedPrivate ? 0 : canSeeLiked ? (counts?.likes ?? 0) : 0;
  const likesReceivedCount = isLockedPrivate ? 0 : (counts?.likesReceived ?? 0);
  const repostsCount = isLockedPrivate || !canSeeReposts ? 0 : (counts?.reposts ?? 0);
  // Vault/Saved is private, like TikTok: owner sees their real total, everyone
  // else gets 0 and no tab at all.
  const savedCount = isOwn ? (counts?.saved ?? 0) : 0;
  const followerDisplayCount = isLockedPrivate
    ? Math.max(counts?.followers ?? 0, lockedFollowerCount ?? 0)
    : (counts?.followers ?? 0);
  const statCounts: ProfileCounts | null = counts
    ? {
        ...counts,
        followers: followerDisplayCount,
        following: isLockedPrivate ? 0 : counts.following,
        videos: videoCount,
        privateVideos: privateVideoCount,
        likes: likesGivenCount,
        likesReceived: likesReceivedCount,
        reposts: repostsCount,
        saved: savedCount,
      }
    : lockedFollowerCount !== null
      ? {
          ...EMPTY_PROFILE_COUNTS,
          followers: lockedFollowerCount,
        }
      : null;
  const shownVideos = isLockedPrivate
    ? []
    : tab === "private"
      ? privateVideos
      : tab === "saved"
        ? saved
        : tab === "reposts"
          ? reposts
          : tab === "liked"
            ? canSeeLiked
              ? (likedVideos ?? [])
              : []
            : videos;
  const displayName = profile?.display_name || publicSummary?.display_name || username;
  const shownBio = profile ? profile.bio : publicSummary?.bio;
  const rawAvatar = avatar;
  const shownAvatar = useCompressedThumbnail(rawAvatar, { maxDim: 200 }) ?? rawAvatar;
  const total = shownVideos?.length ?? 0;
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore[tab] || loadingMore || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) void loadMore();
      },
      { rootMargin: "400px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore, tab, loadingMore, loadMore, total]);

  if (banned && !isOwn) {
    return (
      <div className="min-h-dvh w-full bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-white">
        <div className="mx-auto max-w-4xl px-4 pt-4">
          <Link to="/" className="inline-flex items-center gap-2 text-sm text-white">
            <ArrowLeft className="h-4 w-4" /> Home
          </Link>
          <div className="flex flex-col items-center gap-3 py-24 text-center">
            <Lock className="h-10 w-10 text-white/75" />
            <h1 className="text-xl font-semibold text-white">{BANNED_TEXT}</h1>
            <p className="max-w-sm text-sm text-white/75">
              @{username} can&apos;t be shown on Coolerup right now.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const effectiveCoverHidden = Boolean(
    profile?.cover_hidden ??
    (isOwn ? (auth.profile?.cover_hidden ?? auth.user?.user_metadata?.["cover_hidden"]) : false),
  );
  const effectiveCoverUrl = effectiveCoverHidden
    ? null
    : (activeCustomization.banner_image_url ??
      profile?.cover_url ??
      (isOwn
        ? (auth.profile?.cover_url ??
          (typeof auth.user?.user_metadata?.["cover_url"] === "string"
            ? auth.user.user_metadata["cover_url"]
            : null))
        : null));

  const hasCustomBackground = activeCustomization.background_type !== "default";
  const hasMediaBackground =
    activeCustomization.background_type === "image" ||
    activeCustomization.background_type === "video";
  const hasCustomText = activeCustomization.text_color.toLowerCase() !== "#ffffff";
  const hasCustomAccent =
    activeCustomization.accent_color.toLowerCase() !== "#fe2c55" ||
    Boolean(activeCustomization.updated_at && hasCustomBackground);
  const readableTextColor =
    hasCustomBackground || hasCustomText
      ? getReadableProfileTextColor(activeCustomization)
      : undefined;
  const accentColor = normalizeHexColor(activeCustomization.accent_color, "#fe2c55");
  const followAccentText = getContrastTextForAccent(accentColor);
  const showReadabilityPanel = needsContrastOverlay(activeCustomization);
  const isMySpaceLayout = activeCustomization.layout_style === "myspace" && !isLockedPrivate;
  const hasTopFriendsAbove = Boolean(
    activeCustomization.show_top_friends && topFriendProfiles.length > 0 && !isLockedPrivate,
  );

  const hasVideoCover = Boolean(effectiveCoverUrl && isVideoCoverUrl(effectiveCoverUrl));

  return (
    <div
      className={`relative min-h-dvh w-full overflow-x-hidden pb-[calc(2rem+env(safe-area-inset-bottom))] ${
        hasCustomBackground
          ? "bg-transparent [text-shadow:0_1px_3px_rgba(0,0,0,0.85)]"
          : "bg-background"
      } text-white`}
      style={readableTextColor ? { color: readableTextColor } : undefined}
    >
      {hasCustomBackground && (
        <ProfileBackgroundLayer
          customization={activeCustomization}
          externalMuted={
            open !== null || storyOpen || storyCreatorOpen || highlightOpen || profileSongPlaying
          }
          stackBelowCoverSound={hasVideoCover}
        />
      )}

      <div className="relative z-10">
        <ProfileCover
          userId={profile?.id ?? (isOwn ? auth.user?.id : null)}
          username={username}
          displayName={displayName}
          coverUrl={effectiveCoverUrl}
          coverHidden={effectiveCoverHidden}
          isOwn={isOwn}
          onCoverChanged={(nextRawUrl, nextHidden) =>
            setProfile((prev) =>
              prev ? { ...prev, cover_url: nextRawUrl, cover_hidden: nextHidden } : prev,
            )
          }
        />

        <div className={`mx-auto px-4 ${isMySpaceLayout ? "max-w-5xl" : "max-w-4xl"}`}>
          {hasTopFriendsAbove && (
            <div className="pt-4">
              <TopFriendsRow
                friends={topFriendProfiles}
                accentColor={accentColor}
                textColor={readableTextColor ?? "#ffffff"}
                needsDarkPanel={showReadabilityPanel}
                hasMediaBackground={hasMediaBackground}
              />
            </div>
          )}

          <div
            className={
              isMySpaceLayout
                ? "mt-3 lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-6"
                : hasTopFriendsAbove
                  ? "mt-3"
                  : ""
            }
          >
            <div
              className={`flex flex-col items-start gap-3 pb-6 text-left ${
                isMySpaceLayout
                  ? `rounded-2xl border p-4 lg:sticky lg:top-4 ${
                      hasMediaBackground
                        ? "bg-black/15"
                        : showReadabilityPanel
                          ? "bg-black/45"
                          : "bg-black/20"
                    }`
                  : hasMediaBackground
                    ? `rounded-2xl bg-black/15 px-4 pb-6 ${hasTopFriendsAbove ? "pt-4" : ""}`
                    : showReadabilityPanel
                      ? `rounded-2xl bg-black/45 px-4 pb-6 ${hasTopFriendsAbove ? "pt-4" : ""}`
                      : ""
              }`}
              style={
                isMySpaceLayout
                  ? { borderColor: hasCustomAccent ? `${accentColor}55` : "rgba(255,255,255,0.15)" }
                  : undefined
              }
            >
              <div className={`relative z-10 ${hasTopFriendsAbove ? "mt-0" : "-mt-[50px]"}`}>
                <button
                  type="button"
                  disabled={stories.length === 0}
                  onClick={() => setStoryOpen(true)}
                  aria-label={stories.length ? "View story" : "Profile photo"}
                  className={`rounded-full border-[3px] border-white bg-background ${
                    christmas
                      ? "christmas-ring p-0.5"
                      : stories.length
                        ? isOwn || stories.some((s) => !seenStoryIds.has(s.id))
                          ? "bg-gradient-to-tr from-[#fe2c55] via-pink-500 to-cyan-400 p-0.5"
                          : "bg-gradient-to-tr from-zinc-500 to-zinc-600 p-0.5"
                        : ""
                  }`}
                >
                  <div
                    className={`flex h-[100px] w-[100px] items-center justify-center overflow-hidden rounded-full bg-primary ${findItem(equipped.top)?.className ?? ""} text-4xl uppercase text-primary-foreground`}
                  >
                    {shownAvatar ? (
                      <img
                        src={shownAvatar}
                        alt={displayName}
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      username?.[0]
                    )}
                  </div>
                </button>
                <OnlineDot
                  visible={profilePresence.visible && profilePresence.isOnline}
                  size="lg"
                  className={isOwn ? "absolute bottom-1 left-1" : "absolute bottom-1 right-1"}
                />
                {isOwn && (
                  <button
                    type="button"
                    onClick={() => setStoryCreatorOpen(true)}
                    aria-label="Add to your story"
                    className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-primary text-primary-foreground"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="min-w-0 max-w-full">
                <h1
                  className={`flex flex-wrap items-center gap-2 break-words text-2xl font-bold text-white ${findItem(equipped.name)?.className ?? ""}`}
                  style={readableTextColor ? { color: readableTextColor } : undefined}
                >
                  {findItem(equipped.top)?.emoji} {displayName}
                </h1>
                <p
                  className={`flex flex-wrap items-center gap-1.5 text-sm ${
                    readableTextColor ? "opacity-80" : "text-white/75"
                  }`}
                  style={readableTextColor ? { color: readableTextColor } : undefined}
                >
                  <span>@{username}</span>
                  <VerifiedBadge username={username} />
                </p>
                {activeCustomization.profile_song_name && (
                  <p
                    data-testid="profile-song-title"
                    className="mt-1 truncate text-xs font-semibold"
                    style={{
                      color: hasCustomAccent ? accentColor : (readableTextColor ?? "#ffffff"),
                    }}
                  >
                    ♫ {activeCustomization.profile_song_name}
                  </p>
                )}
                {activeCustomization.profile_song_url && (
                  <div className="pt-2">
                    <ProfileSongPlayer
                      songUrl={activeCustomization.profile_song_url}
                      songName={activeCustomization.profile_song_name || "Profile Song"}
                      accentColor={accentColor}
                      textColor={readableTextColor ?? "#ffffff"}
                      onPlayingChange={setProfileSongPlaying}
                    />
                  </div>
                )}
                {isOwn &&
                  (mySubscription?.status === "active" || (myTrial.active && myTrial.planId)) && (
                    <p className="mt-1 flex justify-start">
                      <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-xs font-medium">
                        {mySubscription?.status === "active"
                          ? `${
                              mySubscription.isLifetime
                                ? "Lifetime"
                                : (planById(mySubscription.planId)?.label ?? mySubscription.planId)
                            } plan${mySubscription.source === "trial" ? " · Free trial" : ""}`
                          : `${planById(myTrial.planId)?.label ?? myTrial.planId} plan · Free trial`}
                      </span>
                    </p>
                  )}
                {profilePresence.visible && !profilePresence.isOnline && (
                  <div className="mt-0.5 flex justify-start">
                    <OnlineStatusSubtitle status={profilePresence} />
                  </div>
                )}
              </div>
              {shownBio && (
                <p
                  className={`max-w-lg break-words text-sm ${
                    readableTextColor ? "" : "text-white/80"
                  } ${bioFontClassName(activeCustomization.bio_font)}`}
                  style={readableTextColor ? { color: readableTextColor } : undefined}
                >
                  {shownBio}
                </p>
              )}
              {profile?.links && Object.keys(profile.links).length > 0 && (
                <div className="flex flex-wrap justify-start gap-2">
                  {LINK_FIELDS.filter(
                    (f) => profile.links?.[f.key] && normalizeLink(profile.links[f.key] as string),
                  ).map((f) => (
                    <a
                      key={f.key}
                      href={normalizeLink(profile.links![f.key] as string)!}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-white"
                      style={
                        hasCustomAccent || readableTextColor
                          ? {
                              borderColor: hasCustomAccent ? accentColor : undefined,
                              color: hasCustomAccent ? accentColor : readableTextColor,
                            }
                          : undefined
                      }
                    >
                      {f.label}
                    </a>
                  ))}
                </div>
              )}
              {!isOwn && auth.ready && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    onClick={() => void toggleProfileFollow()}
                    disabled={followBusy}
                    className="min-w-36 rounded-full bg-white font-bold text-black"
                    style={
                      hasCustomAccent
                        ? { backgroundColor: accentColor, color: followAccentText }
                        : undefined
                    }
                    aria-pressed={followStatus !== "none"}
                  >
                    {followStatus === "following" ? (
                      <>
                        <UserRoundCheck className="mr-2 h-4 w-4" />{" "}
                        {friends ? "Friends" : "Following"}
                      </>
                    ) : followStatus === "requested" ? (
                      <>
                        <Clock className="mr-2 h-4 w-4" /> Requested
                      </>
                    ) : (
                      <>
                        <UserRoundPlus className="mr-2 h-4 w-4" /> Follow
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      void navigate({ to: "/messages", search: { user: username } as never })
                    }
                    className="rounded-full border-white/25 bg-black/20 font-bold text-white"
                    style={
                      hasCustomAccent || readableTextColor
                        ? {
                            borderColor: hasCustomAccent ? `${accentColor}99` : undefined,
                            color: readableTextColor ?? "#ffffff",
                          }
                        : undefined
                    }
                  >
                    <MessageCircle className="mr-2 h-4 w-4" /> Message
                  </Button>
                  <ReportButton
                    username={username}
                    target="profile"
                    targetUrl={typeof window !== "undefined" ? window.location.href : null}
                    targetText={
                      profile?.bio?.trim() || profile?.display_name?.trim() || `@${username}`
                    }
                    thumbnailUrl={avatar}
                    className="rounded-full border border-border p-2 text-white/80"
                    iconClassName="h-4 w-4"
                  />
                </div>
              )}
              {isOwn && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setEditing(true)}
                    className="border-white/25 bg-transparent text-white"
                    style={
                      hasCustomAccent || readableTextColor
                        ? {
                            borderColor: hasCustomAccent ? accentColor : undefined,
                            color: readableTextColor ?? "#ffffff",
                          }
                        : undefined
                    }
                  >
                    <Pencil className="mr-2 h-3.5 w-3.5" /> Edit profile
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setFbAddonsOpen(true)}
                    className="border-white/25 bg-transparent text-white"
                    style={
                      hasCustomAccent || readableTextColor
                        ? {
                            borderColor: hasCustomAccent ? accentColor : undefined,
                            color: readableTextColor ?? "#ffffff",
                          }
                        : undefined
                    }
                  >
                    <Plus className="mr-1.5 h-3.5 w-3.5" /> Add to page
                  </Button>
                  <Link
                    to="/wallet"
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-white/25 bg-black/30 px-3 py-1 text-sm font-medium text-white"
                    style={
                      hasCustomAccent || readableTextColor
                        ? {
                            borderColor: hasCustomAccent ? accentColor : undefined,
                            color: readableTextColor ?? "#ffffff",
                          }
                        : undefined
                    }
                  >
                    <Wallet className="h-3.5 w-3.5" /> Balance
                  </Link>
                  <Link
                    to="/settings"
                    className="inline-flex min-h-[32px] items-center rounded-md border border-white/25 bg-white px-3 py-1 text-sm font-medium text-black"
                  >
                    Settings
                  </Link>
                </div>
              )}
              <ProfileStats
                counts={statCounts}
                username={username}
                align="start"
                textColor={readableTextColor}
                onOpenFollowers={() => setFollowersOpen(true)}
                onOpenFollowing={() => setFollowingOpen(true)}
              />
              <HighlightsRow
                username={username}
                isOwn={isOwn}
                isLockedPrivate={isLockedPrivate}
                authorAvatar={shownAvatar}
                onViewerOpenChange={setHighlightOpen}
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
                onOpenProfile={(handle) => {
                  void navigate({ to: "/u/$username", params: { username: handle } });
                }}
              />
              <FacebookProfileAddonsSection
                addons={fbPageAddons}
                isOwn={isOwn}
                isLockedPrivate={isLockedPrivate}
                accentColor={accentColor}
                textColor={readableTextColor}
                needsDarkPanel={showReadabilityPanel}
                hasMediaBackground={hasMediaBackground}
                onEdit={() => setFbAddonsOpen(true)}
              />
              {isOwn && <TikTokProfileCard username={username} />}
              {profile?.id && (
                <CreatorSubscribeButton creatorId={profile.id} username={username} isOwn={isOwn} />
              )}
            </div>

            <div className="min-w-0">
              <div
                role="tablist"
                aria-label="Profile posts"
                className={`mt-4 grid w-full border-b border-border ${
                  isOwn ? "grid-cols-8" : "grid-cols-6"
                }`}
                style={hasCustomAccent ? { borderColor: `${accentColor}44` } : undefined}
              >
                {TABS.filter((t) => (t.key !== "saved" && t.key !== "private") || isOwn).map(
                  (t) => {
                    const active = tab === t.key;
                    const Icon = t.icon;
                    // Exact totals — the very same variables the header uses, so the
                    // top stat and the tab can never disagree.
                    const n =
                      t.key === "videos"
                        ? videoCount
                        : t.key === "private"
                          ? privateVideoCount
                          : t.key === "reposts"
                            ? repostsCount
                            : t.key === "liked"
                              ? likesGivenCount
                              : t.key === "saved"
                                ? savedCount
                                : t.key === "full_videos"
                                  ? mediaCounts.full
                                  : t.key === "gifs"
                                    ? mediaCounts.gifs
                                    : null;
                    return (
                      <Button
                        variant="ghost"
                        key={t.key}
                        type="button"
                        onClick={() => setTab(t.key)}
                        aria-label={t.label}
                        aria-selected={active}
                        role="tab"
                        title={t.label}
                        className={`h-14 w-full min-w-0 flex-col gap-0.5 rounded-none border-b-2 px-0.5 py-1 text-foreground ${
                          active ? "border-foreground font-bold" : "border-transparent"
                        }`}
                        style={{
                          ...(readableTextColor ? { color: readableTextColor } : {}),
                          ...(active && hasCustomAccent
                            ? { borderColor: accentColor, color: accentColor }
                            : {}),
                        }}
                      >
                        <Icon
                          className={`h-[18px] w-[18px] shrink-0 sm:h-5 sm:w-5 ${
                            active && t.key === "liked" ? "fill-current" : ""
                          }`}
                        />
                        <span className="max-w-full truncate text-[10px] font-bold leading-tight tracking-tight tabular-nums sm:text-xs sm:tracking-normal">
                          {t.key === "members"
                            ? "Members"
                            : t.key === "private"
                              ? "Private"
                              : t.key === "full_videos" || t.key === "gifs"
                                ? (n ?? "–")
                                : counts === null
                                  ? "–"
                                  : n}
                        </span>
                      </Button>
                    );
                  },
                )}
              </div>

              {isLockedPrivate ? (
                <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-secondary">
                    <Lock className="h-7 w-7 text-muted-foreground" />
                  </span>
                  <p className="text-base font-bold text-white">This account is private</p>
                  <p className="max-w-xs text-sm text-white/70">Follow to see their videos</p>
                </div>
              ) : (tab === "videos" && !canSeeShortVideos) ||
                (tab === "reposts" && !canSeeReposts) ||
                (tab === "full_videos" &&
                  !canSeeProfileSection(profile?.profile_visibility, "full_videos", isOwn)) ||
                (tab === "gifs" &&
                  !canSeeProfileSection(profile?.profile_visibility, "gifs", isOwn)) ? (
                <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-muted-foreground">
                  <Lock className="size-7" />
                  <p>These posts are private on this profile.</p>
                </div>
              ) : tab === "members" ? (
                profile?.id && <MemberPosts creatorId={profile.id} isOwn={isOwn} />
              ) : tab === "full_videos" ? (
                profile?.id && (
                  <ProfileFullVideos
                    key={profile.id}
                    authorId={profile.id}
                    viewerId={auth.user?.id ?? null}
                  />
                )
              ) : tab === "gifs" ? (
                profile?.id && <ProfileGifs key={`gifs-${profile.id}`} authorId={profile.id} />
              ) : tab === "liked" && !canSeeLiked ? (
                <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-secondary">
                    <Lock className="h-7 w-7 text-muted-foreground" />
                  </span>
                  <p className="text-base font-bold">This user's liked videos are private</p>
                  <p className="max-w-xs text-sm text-muted-foreground">
                    Videos liked by @{username} are hidden by their privacy settings.
                  </p>
                </div>
              ) : tab === "liked" && likedLoading && likedVideos === null ? (
                <VideoGridSkeleton count={6} />
              ) : tab === "liked" && likesGivenCount === 0 ? (
                <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-secondary">
                    <Heart className="h-7 w-7 text-muted-foreground" />
                  </span>
                  <p className="text-base font-bold">
                    {isOwn ? "No liked videos yet" : "This user has no liked videos"}
                  </p>
                  <p className="max-w-xs text-sm text-muted-foreground">
                    {isOwn
                      ? "Videos you like will appear here."
                      : `Videos @${username} likes will appear here.`}
                  </p>
                </div>
              ) : tab === "private" && counts !== null && privateVideoCount === 0 ? (
                <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-secondary">
                    <EyeOff className="h-7 w-7 text-muted-foreground" />
                  </span>
                  <p className="text-base font-bold">No private videos</p>
                  <p className="max-w-xs text-sm text-muted-foreground">
                    Posts you mark Private live here. Only you can see them.
                  </p>
                </div>
              ) : tab === "saved" && savedCount === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No saved videos yet.
                </p>
              ) : tab === "reposts" && repostsCount === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">No reposts yet.</p>
              ) : shownVideos === null ? (
                <VideoGridSkeleton count={6} />
              ) : (
                <div className="grid grid-cols-3 gap-1">
                  {shownVideos.map((v, i) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setOpen(i)}
                      className="group relative aspect-[3/4] overflow-hidden bg-secondary"
                      aria-label={`Open video by @${v.username}`}
                    >
                      <Thumb
                        url={v.video_url}
                        caption={parseCaption(v.caption || "").text}
                        mature={Boolean(v.is_mature)}
                      />
                      <div
                        data-testid={`profile-grid-views-${v.id}`}
                        aria-label={`${formatCount(v.views_count ?? 0)} views`}
                        className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/75 to-transparent px-1.5 pb-1.5 pt-5 text-[11px] font-bold text-white drop-shadow"
                      >
                        <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span className="tabular-nums">{formatCount(v.views_count ?? 0)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {tab === "liked" && isOwn && !showLiked && (
                <p className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                  <EyeOff className="h-3.5 w-3.5" /> Only you can see your liked videos
                </p>
              )}
              {hasMore[tab] && <div ref={sentinel} className="h-10" />}
              {loadingMore && shownVideos !== null && <FeedLoadingSpinner />}

              {isOwn && (
                <div className="mt-5 space-y-3 px-1">
                  <PaidShelf
                    title="My Paid Videos"
                    hint="You keep 80% of every unlock."
                    empty="No paid videos yet. Turn on “Make this video Paid” when you upload."
                    loading={myPaid.loading}
                    items={myPaid.videos.map((v) => ({
                      id: v.id,
                      kind: v.kind,
                      title: v.title,
                      thumbnailUrl: v.thumbnailUrl,
                      videoUrl: v.videoUrl,
                      priceCents: v.priceCents,
                    }))}
                    onOpen={setPaidPreview}
                  />
                  <PaidShelf
                    title="Purchased Videos"
                    empty="You haven't unlocked any paid videos yet."
                    loading={purchased.loading}
                    items={purchased.videos.map((v) => ({
                      id: v.videoId,
                      kind: v.kind,
                      title: v.caption || "Paid video",
                      thumbnailUrl: v.thumbnailUrl,
                      videoUrl: v.videoUrl,
                      priceCents: v.amountCents,
                      subtitle: v.username ? `@${v.username}` : undefined,
                    }))}
                    onOpen={setPaidPreview}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <Dialog open={paidPreview !== null} onOpenChange={(o) => !o && setPaidPreview(null)}>
        <DialogContent className="max-w-md border-white/10 bg-black p-0 text-white">
          <DialogHeader className="px-4 pb-1 pt-4">
            <DialogTitle className="text-sm font-bold text-white">
              {paidPreview?.title || "Paid video"}
            </DialogTitle>
          </DialogHeader>
          {paidPreview && (
            <div className="relative aspect-[9/16] w-full overflow-hidden bg-black">
              <video
                src={paidPreviewSrc}
                controls
                playsInline
                className="h-full w-full object-contain"
              />
              <PaidVideoGate
                videoId={paidPreview.id}
                kind={paidPreview.kind}
                priceCents={paidPreview.priceCents}
                title={paidPreview.title}
                thumbnailUrl={paidPreview.thumbnailUrl}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {open !== null && shownVideos && (
        <div className="fixed inset-0 z-40 bg-black">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              setOpen(null);
              setReloadKey((k) => k + 1);
            }}
            className="absolute left-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-50 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white"
          >
            <X />
          </Button>
          <div
            ref={viewer}
            className="h-dvh snap-y snap-mandatory overflow-y-scroll overscroll-contain [overflow-anchor:none]"
            onScroll={(e) => {
              const el = e.currentTarget;
              const vh = el.clientHeight || window.innerHeight || 1;
              const nextIdx = Math.max(0, Math.round(el.scrollTop / vh));
              const commit = () => {
                viewerScrollTimerRef.current = null;
                const h = el.clientHeight || window.innerHeight || 1;
                const settled = Math.max(0, Math.round(el.scrollTop / h));
                setViewerActiveIndex((cur) => (cur === settled ? cur : settled));
              };
              if (viewerScrollTimerRef.current !== null) {
                window.clearTimeout(viewerScrollTimerRef.current);
                viewerScrollTimerRef.current = null;
              }
              if (Math.abs(el.scrollTop - nextIdx * vh) <= 2) {
                commit();
              } else {
                viewerScrollTimerRef.current = window.setTimeout(commit, 140);
              }
              // Near the last loaded card? Pull the next page so the viewer can
              // keep swiping through every video, not just the first 10.
              if (el.scrollHeight - el.scrollTop - el.clientHeight < el.clientHeight * 2) {
                void loadMore();
              }
            }}
          >
            {shownVideos.map((v, i) => {
              const preloadMode = preloadModeFor(i, viewerActiveIndex, { lite });
              return (
                <div key={v.id} data-feed-slot="true" className="h-dvh snap-start snap-always">
                  <VideoCard
                    video={v}
                    liked={likedIds.has(v.id)}
                    muted={muted}
                    preloadMode={preloadMode}
                    nestedSnap
                    onToggleMute={() => setMuted((m) => !m)}
                    onLikeChange={(on) =>
                      setLikedIds((prev) => {
                        const n = new Set(prev);
                        if (on) n.add(v.id);
                        else n.delete(v.id);
                        return n;
                      })
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {storyOpen && stories.length > 0 && (
        <StoryViewer
          stories={stories}
          isOwn={isOwn}
          authorAvatar={shownAvatar}
          authorName={displayName}
          onAddStory={
            isOwn
              ? () => {
                  setStoryOpen(false);
                  setStoryCreatorOpen(true);
                }
              : undefined
          }
          onClose={() => setStoryOpen(false)}
          onDeleted={(id) => setStories((p) => p.filter((s) => s.id !== id))}
          onLikeChange={(id, _liked, count) =>
            setStories((p) => p.map((s) => (s.id === id ? { ...s, likes_count: count } : s)))
          }
          onViewChange={(id, viewsCount) =>
            setStories((p) =>
              p.some((s) => s.id === id && (s.views_count ?? 0) !== viewsCount)
                ? p.map((s) => (s.id === id ? { ...s, views_count: viewsCount } : s))
                : p,
            )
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
          onOpenProfile={(handle) => {
            setStoryOpen(false);
            void navigate({ to: "/u/$username", params: { username: handle } });
          }}
        />
      )}

      {isOwn && (
        <StoryCreatorDialog
          open={storyCreatorOpen}
          username={username}
          onClose={() => setStoryCreatorOpen(false)}
          onPosted={() => {
            void fetchStories(username)
              .then(setStories)
              .catch(() => {});
          }}
        />
      )}

      {isOwn && <EditProfileDialog open={editing} onOpenChange={setEditing} />}

      {isOwn && (profile?.id || auth.user?.id) && (
        <FacebookProfileAddonsDialog
          open={fbAddonsOpen}
          onOpenChange={setFbAddonsOpen}
          userId={profile?.id ?? auth.user!.id}
          initialAddons={fbPageAddons}
          onSaved={(next) => {
            setProfile((prev) => {
              if (!prev) return prev;
              const prevLinks =
                prev.links && typeof prev.links === "object"
                  ? (prev.links as Record<string, unknown>)
                  : {};
              return {
                ...prev,
                links: {
                  ...prevLinks,
                  [FACEBOOK_PAGE_ADDONS_KEY]: next,
                } as unknown as Record<string, string>,
              };
            });
          }}
        />
      )}

      <Dialog open={followingOpen} onOpenChange={setFollowingOpen}>
        <DialogContent className="max-h-[80dvh] max-w-md overflow-hidden">
          <DialogHeader>
            <DialogTitle>Following</DialogTitle>
          </DialogHeader>
          <div
            ref={followingScrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (
                followingHasMore &&
                !followingLoadingMore &&
                el.scrollTop + el.clientHeight >= el.scrollHeight - 80
              ) {
                void loadFollowingPage(true);
              }
            }}
            className="-mx-6 max-h-[60dvh] overflow-y-auto px-6"
          >
            {isLockedPrivate ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center">
                <Lock className="h-6 w-6 text-muted-foreground" />
                <p className="text-sm font-semibold">This account is private</p>
                <p className="text-xs text-muted-foreground">Follow to see their videos</p>
              </div>
            ) : followingUsers === null ? (
              <ListRowSkeleton count={5} />
            ) : followingUsers.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                @{username} isn't following anyone yet.
              </p>
            ) : (
              <>
                <ul className="divide-y">
                  {followingUsers.map((u) => {
                    const st = dialogPresence[normalizePresenceHandle(u.handle)] ?? {
                      visible: false,
                      isOnline: false,
                      statusText: null,
                    };
                    return (
                      <li key={u.handle}>
                        <Link
                          to="/u/$username"
                          params={{ username: u.handle }}
                          onClick={() => setFollowingOpen(false)}
                          className="flex items-center gap-3 py-3"
                        >
                          <div className="relative shrink-0">
                            <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-primary text-sm uppercase text-primary-foreground">
                              {u.avatar ? (
                                <FollowAvatarImg
                                  avatar={u.avatar}
                                  alt={u.display_name || u.handle}
                                />
                              ) : (
                                u.handle[0]
                              )}
                            </div>
                            <OnlineDot
                              visible={st.visible && st.isOnline}
                              size="md"
                              className="absolute bottom-0 right-0"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">
                              {u.display_name || u.handle}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">@{u.handle}</p>
                            {st.visible && !st.isOnline && st.statusText && (
                              <OnlineStatusSubtitle status={st} className="block truncate" />
                            )}
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                {followingHasMore && (
                  <div ref={followingSentinelRef} className="h-3 w-full" aria-hidden="true" />
                )}
                {followingLoadingMore && <ListRowSkeleton count={2} />}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={followersOpen} onOpenChange={setFollowersOpen}>
        <DialogContent className="max-h-[80dvh] max-w-md overflow-hidden">
          <DialogHeader>
            <DialogTitle>Followers</DialogTitle>
          </DialogHeader>
          <div
            ref={followersScrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (
                followersHasMore &&
                !followersLoadingMore &&
                el.scrollTop + el.clientHeight >= el.scrollHeight - 80
              ) {
                void loadFollowersPage(true);
              }
            }}
            className="-mx-6 max-h-[60dvh] overflow-y-auto px-6"
          >
            {isLockedPrivate ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center">
                <Lock className="h-6 w-6 text-muted-foreground" />
                <p className="text-sm font-semibold">This account is private</p>
                <p className="text-xs text-muted-foreground">Follow to see their videos</p>
              </div>
            ) : followersUsers === null ? (
              <ListRowSkeleton count={5} />
            ) : followersUsers.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {followerDisplayCount > 0
                  ? `@${username} has ${followerDisplayCount.toLocaleString()} followers.`
                  : `@${username} doesn't have any followers yet.`}
              </p>
            ) : (
              <>
                <ul className="divide-y">
                  {followersUsers.map((u) => {
                    const st = dialogPresence[normalizePresenceHandle(u.handle)] ?? {
                      visible: false,
                      isOnline: false,
                      statusText: null,
                    };
                    return (
                      <li key={u.handle} className="flex items-center justify-between gap-2">
                        <Link
                          to="/u/$username"
                          params={{ username: u.handle }}
                          onClick={() => setFollowersOpen(false)}
                          className="flex min-w-0 flex-1 items-center gap-3 py-3"
                        >
                          <div className="relative shrink-0">
                            <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-primary text-sm uppercase text-primary-foreground">
                              {u.avatar ? (
                                <FollowAvatarImg
                                  avatar={u.avatar}
                                  alt={u.display_name || u.handle}
                                />
                              ) : (
                                u.handle[0]
                              )}
                            </div>
                            <OnlineDot
                              visible={st.visible && st.isOnline}
                              size="md"
                              className="absolute bottom-0 right-0"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">
                              {u.display_name || u.handle}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">@{u.handle}</p>
                            {st.visible && !st.isOnline && st.statusText && (
                              <OnlineStatusSubtitle status={st} className="block truncate" />
                            )}
                          </div>
                        </Link>
                        {isOwn && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={removingFollower === u.handle}
                            onClick={async () => {
                              setRemovingFollower(u.handle);
                              const res = await removeFollower({
                                ownerHandle: username,
                                followerUsername: u.handle,
                              });
                              setRemovingFollower(null);
                              if (!res.ok) {
                                toast.error(res.error ?? "Couldn't remove follower");
                                return;
                              }
                              setFollowersUsers((prev) =>
                                prev ? prev.filter((item) => item.handle !== u.handle) : prev,
                              );
                              setCounts((prev) =>
                                prev
                                  ? { ...prev, followers: Math.max(0, prev.followers - 1) }
                                  : prev,
                              );
                              toast.success(`Removed @${u.handle}`);
                            }}
                            className="shrink-0 border-white/25 text-xs"
                          >
                            {removingFollower === u.handle ? "..." : "Remove"}
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {followersHasMore && (
                  <div ref={followersSentinelRef} className="h-3 w-full" aria-hidden="true" />
                )}
                {followersLoadingMore && <ListRowSkeleton count={2} />}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
