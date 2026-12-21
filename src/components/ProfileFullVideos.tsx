import { useInfiniteQuery } from "@tanstack/react-query";
import { listFullVideos } from "@/lib/fullVideos";
import { FullVideoCard } from "@/components/FullVideoCard";
import { FullVideoGridSkeleton } from "@/components/Skeletons";
import { Button } from "@/components/ui/button";
import { ChevronDown, Loader2, RotateCcw } from "lucide-react";

const PAGE_SIZE = 12;

export function ProfileFullVideos({
  authorId,
  viewerId,
}: {
  authorId: string;
  viewerId: string | null;
}) {
  const query = useInfiniteQuery({
    queryKey: ["profile-full-videos", authorId, viewerId],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listFullVideos({ authorId, offset: pageParam, limit: PAGE_SIZE }),
    getNextPageParam: (lastPage, _pages, lastOffset) =>
      lastPage.length === PAGE_SIZE ? lastOffset + PAGE_SIZE : undefined,
  });
  const videos = query.data?.pages.flat() ?? [];

  if (!query.isPending && !query.isError && videos.length === 0)
    return <p className="py-10 text-center text-sm text-muted-foreground">No full videos yet.</p>;

  return (
    <section aria-label="Full-length videos" className="my-5 border-b border-border pb-5">
      <h2 className="mb-3 text-base font-semibold text-foreground">Full-length videos</h2>
      {query.isPending ? (
        <FullVideoGridSkeleton count={4} />
      ) : (
        <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3">
          {videos.map((video) => (
            <FullVideoCard key={video.id} video={video} />
          ))}
        </div>
      )}
      {query.isError && (
        <div className="mt-3 flex items-center gap-3 text-sm text-muted-foreground">
          <p>Couldn't load videos.</p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            <RotateCcw className="size-4" /> Retry
          </Button>
        </div>
      )}
      {query.hasNextPage && (
        <Button
          variant="ghost"
          className="mt-3 w-full"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <ChevronDown className="size-4" />
          )}
          More videos
        </Button>
      )}
    </section>
  );
}
