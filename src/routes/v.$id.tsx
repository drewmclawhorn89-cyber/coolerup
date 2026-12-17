import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Home, Loader2, Lock } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { VideoCard } from "@/components/VideoCard";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { getFullVideo } from "@/lib/fullVideos";
import { fetchMyLikes, fetchVideoById, type Video } from "@/lib/loop";
import { fetchRepostAttribution, REPOST_EVENT } from "@/lib/reposts";
import { publicUrl } from "@/lib/siteIdentity";

export const Route = createFileRoute("/v/$id")({
  staticData: { sitemap: true },
  head: ({ params }) => ({
    links: [{ rel: "canonical", href: publicUrl(`/v/${encodeURIComponent(params.id)}`) }],
    meta: [
      { property: "og:url", content: publicUrl(`/v/${encodeURIComponent(params.id)}`) },
      { title: "Watch Video — Coolerup" },
      { name: "description", content: "Watch this video on Coolerup." },
      { property: "og:title", content: "Watch Video — Coolerup" },
      { property: "og:description", content: "Watch this video on Coolerup." },
      { property: "og:type", content: "video.other" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ShortVideoPage,
});

function ShortVideoPage() {
  const { id } = Route.useParams();
  const auth = useAuth();
  const navigate = useNavigate();

  const [video, setVideo] = useState<Video | null>(null);
  const [privateLocked, setPrivateLocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [liked, setLiked] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [repostedBy, setRepostedBy] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  const goBack = useCallback(() => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
      return;
    }
    void navigate({ to: "/" });
  }, [navigate]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setPrivateLocked(false);
    setVideo(null);
    setLiked(false);
    setIsFollowing(false);
    setIsSaved(false);
    setRepostedBy(null);

    void (async () => {
      try {
        const result = await fetchVideoById(id);
        if (!alive) return;

        if (result.privateLocked) {
          setPrivateLocked(true);
          setLoading(false);
          return;
        }

        if (!result.video) {
          // If the shared id belongs to a full-length video, jump straight to /watch/:id.
          const full = await getFullVideo(id).catch(() => null);
          if (!alive) return;
          if (full) {
            void navigate({ to: "/watch/$id", params: { id }, replace: true });
            return;
          }
          setError("Video not found.");
          setLoading(false);
          return;
        }

        const loaded = result.video;
        setVideo(loaded);
        setRepostedBy(loaded.reposted_by ?? null);

        const uid = auth.user?.id;
        let followingList: string[] = [];

        if (uid) {
          const [likesSet, followRes, savedRes, allFollowingRes] = await Promise.all([
            fetchMyLikes().catch(() => new Set<string>()),
            supabase
              .from("follows")
              .select("id")
              .eq("follower_id", uid)
              .eq("following_username", loaded.username)
              .limit(1)
              .maybeSingle(),
            supabase
              .from("saved_videos")
              .select("video_id")
              .eq("user_id", uid)
              .eq("video_id", loaded.id)
              .limit(1)
              .maybeSingle(),
            supabase.from("follows").select("following_username").eq("follower_id", uid),
          ]);
          if (!alive) return;
          setLiked(likesSet.has(loaded.id));
          setIsFollowing(Boolean(followRes.data));
          setIsSaved(Boolean(savedRes.data));
          followingList = (allFollowingRes.data ?? [])
            .map((r) => r.following_username)
            .filter(Boolean);
        }

        const attr = await fetchRepostAttribution([loaded.id], followingList).catch(
          () => new Map<string, string>(),
        );
        if (!alive) return;
        setRepostedBy(attr.get(loaded.id) ?? loaded.reposted_by ?? null);
      } catch (err) {
        if (alive) {
          setError(err instanceof Error ? err.message : "Could not load this video.");
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [id, auth.user?.id, navigate]);

  useEffect(() => {
    const onRepost = (e: Event) => {
      const detail = (e as CustomEvent<{ videoId: string; handle: string | null }>).detail;
      if (!detail || detail.videoId !== id) return;
      setRepostedBy(detail.handle ?? null);
    };
    window.addEventListener(REPOST_EVENT, onRepost);
    return () => window.removeEventListener(REPOST_EVENT, onRepost);
  }, [id]);

  const handleToggleMute = useCallback(() => setMuted((m) => !m), []);
  const handleAutoMute = useCallback(() => setMuted(true), []);
  const handleLikeChange = useCallback(
    (videoId: string, on: boolean) => {
      if (videoId === id) setLiked(on);
    },
    [id],
  );
  const handleFollowChange = useCallback((_username: string, following: boolean) => {
    setIsFollowing(following);
  }, []);
  const handleSavedChange = useCallback(
    (videoId: string, saved: boolean) => {
      if (videoId === id) setIsSaved(saved);
    },
    [id],
  );

  if (loading) {
    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-3 bg-black text-white">
        <Loader2 className="h-7 w-7 animate-spin text-white/80" />
        <p className="text-sm text-white/70">Loading video…</p>
      </div>
    );
  }

  if (privateLocked) {
    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-4 bg-black px-6 text-center text-white">
        <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-white/10">
          <Lock className="h-6 w-6 text-white" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold">This video is private</h1>
          <p className="max-w-sm text-sm text-white/70">
            Only the creator or approved followers can watch this video.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {!auth.user && <Button onClick={() => void auth.signIn()}>Sign in</Button>}
          <Button asChild variant="secondary">
            <Link to="/">Back to feed</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="flex h-dvh w-full flex-col items-center justify-center gap-4 bg-black px-6 text-center text-white">
        <div className="space-y-1">
          <h1 className="text-lg font-bold">Video not found</h1>
          <p className="max-w-sm text-sm text-white/70">
            {error && error !== "Video not found."
              ? error
              : "This video may have been removed or the link is no longer active."}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button asChild>
            <Link to="/">Back to feed</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link to="/videos">Browse videos</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-black">
      <div className="pointer-events-none absolute left-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-50 flex items-center gap-2">
        <button
          type="button"
          onClick={goBack}
          aria-label="Back"
          className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur transition hover:bg-black/80"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <Link
          to="/"
          aria-label="For You feed"
          className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur transition hover:bg-black/80"
        >
          <Home className="h-4 w-4" />
        </Link>
      </div>

      <div className="h-dvh w-full">
        <VideoCard
          video={video}
          liked={liked}
          muted={muted}
          onToggleMute={handleToggleMute}
          onAutoMute={handleAutoMute}
          onLikeChange={handleLikeChange}
          isFollowing={isFollowing}
          onFollowChange={handleFollowChange}
          isSaved={isSaved}
          onSavedChange={handleSavedChange}
          repostedBy={repostedBy}
          posterUsername={video.poster_username ?? video.username}
          preloadMode="active"
        />
      </div>
    </div>
  );
}
