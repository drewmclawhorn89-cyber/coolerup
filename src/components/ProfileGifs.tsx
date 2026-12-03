import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { listPublicGifPage } from "@/lib/gifPages";
import type { GifRow } from "@/lib/gif";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChevronDown, Loader2, RotateCcw } from "lucide-react";

const PAGE_SIZE = 12;

export function ProfileGifs({ authorId }: { authorId: string }) {
  const [preview, setPreview] = useState<GifRow | null>(null);
  const query = useInfiniteQuery({
    queryKey: ["profile-public-gifs", authorId],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listPublicGifPage("", pageParam, PAGE_SIZE, authorId),
    getNextPageParam: (lastPage, _pages, lastOffset) =>
      lastPage.length === PAGE_SIZE ? lastOffset + PAGE_SIZE : undefined,
  });
  const gifs = query.data?.pages.flat() ?? [];
  if (!query.isPending && !query.isError && gifs.length === 0) return <p className="py-10 text-center text-sm text-muted-foreground">No GIFs or stickers yet.</p>;

  return (
    <section aria-label="GIFs and stickers" className="my-5 border-b border-border pb-5">
      <h2 className="mb-3 text-base font-semibold text-foreground">GIFs &amp; stickers</h2>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {query.isPending ? Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="aspect-square animate-pulse rounded-md bg-secondary" />
        )) : gifs.map((gif) => (
          <Button key={gif.id} variant="ghost" aria-label={`Preview ${gif.title || "GIF"}`}
            onClick={() => setPreview(gif)} className="h-auto min-w-0 flex-col gap-1 p-0">
            <img src={gif.gif_url} alt={gif.title} loading="lazy" className="aspect-square w-full rounded-md bg-secondary object-contain" />
            <span className="w-full truncate text-xs text-muted-foreground">{gif.title || "GIF"}</span>
          </Button>
        ))}
      </div>
      {query.isError && (
        <div className="mt-3 flex items-center gap-3 text-sm text-muted-foreground">
          <p>Couldn't load GIFs.</p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}><RotateCcw className="size-4" /> Retry</Button>
        </div>
      )}
      {query.hasNextPage && (
        <Button variant="ghost" className="mt-3 w-full" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {query.isFetchingNextPage ? <Loader2 className="size-4 animate-spin" /> : <ChevronDown className="size-4" />} More GIFs
        </Button>
      )}
      <Dialog open={preview !== null} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader><DialogTitle>{preview?.title || "GIF"}</DialogTitle></DialogHeader>
          {preview && <img src={preview.gif_url} alt={preview.title} className="aspect-square w-full object-contain" />}
        </DialogContent>
      </Dialog>
    </section>
  );
}