import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { SearchBar } from "@/components/SearchBar";
import { SearchResults } from "@/components/SearchResults";
import { TrendingSearches } from "@/components/TrendingSearches";
import { VideoCard } from "@/components/VideoCard";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { followUser, unfollowUser } from "@/lib/follow";
import {
  cancelFollowRequest,
  FOLLOW_REQUESTS_CHANGED_EVENT,
  getFollowRelationMap,
} from "@/lib/privateAccount";
import { fetchMyLikes } from "@/lib/loop";
import type { Video } from "@/lib/loop";
import { useLiveDirectory } from "@/lib/liveDirectory";
import { isLiteMode, useNetwork } from "@/lib/network";
import { preloadModeFor } from "@/lib/feedPaging";
import {
  SEARCH_PAGE_SIZE,
  filterLiveHosts,
  isSearchable,
  normalizeQuery,
  searchHashtags,
  searchSounds,
  searchUsers,
  searchVideos,
  suggestedUsers,
  useDebouncedValue,
  useSearchHistory,
  type SearchResultsBundle,
  type SearchTab,
  type SearchUser,
} from "@/lib/search";

export const Route = createFileRoute("/search")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Search — Coolerup" },
      {
        name: "description",
        content:
          "Search Coolerup for videos, creators, sounds, hashtags and LIVE streams — all in one place.",
      },
      { property: "og:title", content: "Search \u2014 Coolerup" },
      {
        property: "og:description",
        content:
          "Search Coolerup for videos, creators, sounds, hashtags and LIVE streams \u2014 all in one place.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerup.lovable.app/search" }],
  }),
  component: SearchPage,
});

const EMPTY: SearchResultsBundle = { videos: [], users: [], sounds: [], hashtags: [] };

function SearchPage() {
  const auth = useAuth();
  const navigate = useNavigate();

  const net = useNetwork();
  const lite = isLiteMode(net);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<SearchTab>("top");
  const [results, setResults] = useState<SearchResultsBundle>(EMPTY);
  const [hasMore, setHasMore] = useState<{ videos: boolean; users: boolean; sounds: boolean }>({
    videos: false,
    users: false,
    sounds: false,
  });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const [suggestions, setSuggestions] = useState<SearchUser[]>([]);
  const [following, setFollowing] = useState<Set<string>>(new Set());
  const [requested, setRequested] = useState<Set<string>>(new Set());

  // Full-screen video viewer opened from a result tile.
  const [viewIndex, setViewIndex] = useState<number | null>(null);
  const [activeViewIndex, setActiveViewIndex] = useState(0);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [muted, setMuted] = useState(false);
  const viewerRef = useRef<HTMLDivElement>(null);

  const debounced = useDebouncedValue(query, 300);
  const term = normalizeQuery(debounced);
  const searching = isSearchable(term);

  const history = useSearchHistory(auth.user?.id ?? null);

  const { hosts } = useLiveDirectory({ enabled: searching, key: auth.user?.id ?? null });
  const liveHosts = useMemo(
    () => (searching ? filterLiveHosts(hosts, term) : []),
    [hosts, searching, term],
  );

  // "You may like" people, loaded once.
  useEffect(() => {
    let alive = true;
    void suggestedUsers(6).then((rows) => {
      if (alive) setSuggestions(rows);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Who the viewer already follows or has requested, so the Follow buttons start correct.
  useEffect(() => {
    const userId = auth.user?.id;
    if (!userId) {
      setFollowing(new Set());
      setRequested(new Set());
      return;
    }
    let alive = true;
    const loadRelations = () => {
      void getFollowRelationMap(userId).then((map) => {
        if (!alive) return;
        setFollowing(map.following);
        setRequested(map.requested);
      });
    };
    loadRelations();
    window.addEventListener(FOLLOW_REQUESTS_CHANGED_EVENT, loadRelations);
    return () => {
      alive = false;
      window.removeEventListener(FOLLOW_REQUESTS_CHANGED_EVENT, loadRelations);
    };
  }, [auth.user?.id]);

  // Fetch initial 10 results per category so phones and slow networks stay fast.
  useEffect(() => {
    if (!searching) {
      setResults(EMPTY);
      setHasMore({ videos: false, users: false, sounds: false });
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    void Promise.all([
      searchVideos(term, SEARCH_PAGE_SIZE, 0),
      searchUsers(term, SEARCH_PAGE_SIZE, 0),
      searchSounds(term, SEARCH_PAGE_SIZE, 0),
      searchHashtags(term, SEARCH_PAGE_SIZE),
    ])
      .then(([videos, users, sounds, hashtags]) => {
        if (!alive) return;
        setResults({ videos, users, sounds, hashtags });
        setHasMore({
          videos: videos.length === SEARCH_PAGE_SIZE,
          users: users.length === SEARCH_PAGE_SIZE,
          sounds: sounds.length === SEARCH_PAGE_SIZE,
        });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [searching, term]);

  const loadMoreSearch = useCallback(
    async (targetTab?: SearchTab) => {
      const active = targetTab ?? tab;
      if (!searching || loading || loadingMoreRef.current) return;
      if (active !== "videos" && active !== "users" && active !== "sounds") return;
      if (!hasMore[active]) return;
      loadingMoreRef.current = true;
      setLoadingMore(true);
      try {
        if (active === "videos") {
          const next = await searchVideos(term, SEARCH_PAGE_SIZE, results.videos.length);
          setResults((prev) => {
            const seen = new Set(prev.videos.map((v) => v.id));
            return { ...prev, videos: [...prev.videos, ...next.filter((v) => !seen.has(v.id))] };
          });
          setHasMore((prev) => ({ ...prev, videos: next.length === SEARCH_PAGE_SIZE }));
        } else if (active === "users") {
          const next = await searchUsers(term, SEARCH_PAGE_SIZE, results.users.length);
          setResults((prev) => {
            const seen = new Set(prev.users.map((u) => u.id));
            return { ...prev, users: [...prev.users, ...next.filter((u) => !seen.has(u.id))] };
          });
          setHasMore((prev) => ({ ...prev, users: next.length === SEARCH_PAGE_SIZE }));
        } else {
          const next = await searchSounds(term, SEARCH_PAGE_SIZE, results.sounds.length);
          setResults((prev) => {
            const seen = new Set(prev.sounds.map((s) => s.id));
            return { ...prev, sounds: [...prev.sounds, ...next.filter((s) => !seen.has(s.id))] };
          });
          setHasMore((prev) => ({ ...prev, sounds: next.length === SEARCH_PAGE_SIZE }));
        }
      } finally {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    },
    [
      searching,
      loading,
      tab,
      hasMore,
      term,
      results.videos.length,
      results.users.length,
      results.sounds.length,
    ],
  );

  // Likes for the viewer.
  useEffect(() => {
    void fetchMyLikes()
      .then(setLikedIds)
      .catch(() => {});
  }, [viewIndex !== null]);

  const viewerScrollTimerRef = useRef<number | null>(null);
  // Scroll the viewer to the tapped tile.
  useEffect(() => {
    if (viewIndex === null) return;
    setActiveViewIndex(viewIndex);
    const el = viewerRef.current;
    const child = el?.children[viewIndex] as HTMLElement | undefined;
    if (el && child) el.scrollTop = child.offsetTop;
    return () => {
      if (viewerScrollTimerRef.current !== null) {
        window.clearTimeout(viewerScrollTimerRef.current);
        viewerScrollTimerRef.current = null;
      }
    };
  }, [viewIndex]);

  const recordSearch = useCallback(
    (value: string) => {
      const clean = normalizeQuery(value);
      if (!clean) return;
      setQuery(clean);
      setTab("top");
      void history.add(clean);
    },
    [history],
  );

  const pick = useCallback(
    (value: string) => {
      recordSearch(value);
    },
    [recordSearch],
  );

  const back = useCallback(() => {
    if (window.history.length > 1) window.history.back();
    else void navigate({ to: "/" });
  }, [navigate]);

  const openVideo = useCallback(
    (video: Video) => {
      const index = results.videos.findIndex((row) => row.id === video.id);
      setViewIndex(index >= 0 ? index : 0);
    },
    [results.videos],
  );

  const openUser = useCallback(
    (user: SearchUser) => {
      void navigate({ to: "/u/$username", params: { username: user.handle } });
    },
    [navigate],
  );

  const openSound = useCallback(
    (sound: { id: string }) => {
      void navigate({ to: "/sound/$soundId", params: { soundId: sound.id } });
    },
    [navigate],
  );

  const openHashtag = useCallback(
    (tag: string) => {
      recordSearch(`#${tag}`);
      setTab("hashtags");
    },
    [recordSearch],
  );

  const watchLive = useCallback(
    (host: { userId: string; username: string }) => {
      void navigate({
        to: "/live",
        search: { host: host.userId, name: host.username },
      });
    },
    [navigate],
  );

  const toggleFollow = useCallback(
    async (user: SearchUser) => {
      if (!auth.user || !auth.handle) {
        void auth.signIn();
        return;
      }
      const key = user.handle.toLowerCase();
      if (following.has(key)) {
        setFollowing((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        const result = await unfollowUser({
          followerId: auth.user.id,
          followingUsername: user.handle,
        });
        if (!result.ok) {
          setFollowing((prev) => new Set(prev).add(key));
        }
        return;
      }
      if (requested.has(key)) {
        setRequested((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        const result = await cancelFollowRequest(auth.user.id, user.handle);
        if (!result.ok) {
          setRequested((prev) => new Set(prev).add(key));
        }
        return;
      }

      const result = await followUser({
        followerId: auth.user.id,
        followerUsername: auth.handle,
        followingUsername: user.handle,
      });
      if (!result.ok) return;
      if (result.status === "requested") {
        setRequested((prev) => new Set(prev).add(key));
      } else {
        setFollowing((prev) => new Set(prev).add(key));
      }
    },
    [auth, following, requested],
  );

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-black text-white">
      <SearchBar
        value={query}
        onChange={setQuery}
        onSubmit={recordSearch}
        onBack={back}
        autoFocus
      />

      {!searching ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <TrendingSearches
            recent={history.recent}
            suggestions={suggestions}
            onPick={pick}
            onDeleteRecent={(value) => void history.remove(value)}
            onClearRecent={() => void history.clear()}
          />
        </div>
      ) : (
        <SearchResults
          query={term}
          tab={tab}
          onTabChange={setTab}
          results={results}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={
            tab === "videos"
              ? hasMore.videos
              : tab === "users"
                ? hasMore.users
                : tab === "sounds"
                  ? hasMore.sounds
                  : false
          }
          onLoadMore={() => void loadMoreSearch()}
          liveHosts={liveHosts}
          onOpenVideo={openVideo}
          onOpenUser={openUser}
          onOpenSound={openSound}
          onOpenHashtag={openHashtag}
          onWatchLive={watchLive}
          following={following}
          requested={requested}
          onToggleFollow={(user) => void toggleFollow(user)}
          isSignedIn={Boolean(auth.user)}
        />
      )}

      {viewIndex !== null && results.videos.length > 0 && (
        <div className="fixed inset-0 z-40 bg-black">
          <button
            type="button"
            onClick={() => setViewIndex(null)}
            aria-label="Close viewer"
            className="absolute left-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-50 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white"
          >
            <X className="h-5 w-5" />
          </button>
          <div
            ref={viewerRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              const vh = el.clientHeight || window.innerHeight || 1;
              const nextIdx = Math.max(0, Math.round(el.scrollTop / vh));
              const commit = () => {
                viewerScrollTimerRef.current = null;
                const h = el.clientHeight || window.innerHeight || 1;
                const settled = Math.max(0, Math.round(el.scrollTop / h));
                setActiveViewIndex((cur) => (cur === settled ? cur : settled));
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
              if (
                hasMore.videos &&
                el.scrollHeight - el.scrollTop - el.clientHeight < el.clientHeight * 2
              ) {
                void loadMoreSearch("videos");
              }
            }}
            className="h-dvh snap-y snap-mandatory overflow-y-scroll overscroll-contain [overflow-anchor:none]"
          >
            {results.videos.map((video, idx) => {
              const preloadMode = preloadModeFor(idx, activeViewIndex, { lite });
              return (
                <div
                  key={video.id}
                  data-feed-slot="true"
                  className="h-dvh snap-start snap-always"
                >
                  <VideoCard
                    video={video}
                    liked={likedIds.has(video.id)}
                    muted={muted}
                    preloadMode={preloadMode}
                    nestedSnap
                    onToggleMute={() => setMuted((value) => !value)}
                    onLikeChange={(videoId, on) =>
                      setLikedIds((prev) => {
                        const next = new Set(prev);
                        if (on) next.add(videoId);
                        else next.delete(videoId);
                        return next;
                      })
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </main>
  );
}
