import { lazy, Suspense, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Loader2, Lock, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { deleteGif, listOwnProfileGifs, type GifRow } from "@/lib/gif";
import { listPublicGifPage } from "@/lib/gifPages";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const EditGifStudio = lazy(() =>
  import("@/components/EditGifStudio").then((m) => ({ default: m.EditGifStudio })),
);

const PAGE_SIZE = 12;

export function ProfileGifs({ authorId }: { authorId: string }) {
  const { user } = useAuth();
  const isOwn = Boolean(user && user.id === authorId);
  const queryClient = useQueryClient();

  const [preview, setPreview] = useState<GifRow | null>(null);
  const [editing, setEditing] = useState<GifRow | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const query = useInfiniteQuery({
    queryKey: ["profile-public-gifs", authorId, isOwn ? "own" : "public"],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      isOwn
        ? listOwnProfileGifs(authorId, PAGE_SIZE, pageParam)
        : listPublicGifPage("", pageParam, PAGE_SIZE, authorId),
    getNextPageParam: (lastPage, _pages, lastOffset) =>
      lastPage.length === PAGE_SIZE ? lastOffset + PAGE_SIZE : undefined,
  });

  const gifs = query.data?.pages.flat() ?? [];

  const refreshProfileGifs = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["profile-public-gifs", authorId] }),
      queryClient.invalidateQueries({ queryKey: ["profile-gif-total", authorId] }),
    ]);
  };

  const handleDelete = async (gif: GifRow) => {
    if (!window.confirm("Delete this GIF? It will disappear from comments and LIVE chat.")) return;
    setDeletingId(gif.id);
    try {
      await deleteGif(gif);
      setPreview(null);
      toast.success("GIF deleted");
      await refreshProfileGifs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't delete that GIF.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section aria-label="GIFs and stickers" className="my-5 border-b border-border pb-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">GIFs &amp; stickers</h2>
        {isOwn && (
          <Link
            to="/make-gif"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary/80 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" /> Make GIF
          </Link>
        )}
      </div>

      {!query.isPending && !query.isError && gifs.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No GIFs or stickers yet.</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {query.isPending
            ? Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="aspect-square animate-pulse rounded-md bg-secondary" />
              ))
            : gifs.map((gif) => (
                <div key={gif.id} className="group relative flex flex-col gap-1">
                  <Button
                    variant="ghost"
                    aria-label={`Preview ${gif.title || "GIF"}`}
                    onClick={() => setPreview(gif)}
                    className="h-auto min-w-0 flex-col gap-1 p-0"
                  >
                    <img
                      src={gif.gif_url}
                      alt={gif.title}
                      loading="lazy"
                      className="aspect-square w-full rounded-md bg-secondary object-contain"
                    />
                    <span className="flex w-full items-center gap-1 truncate text-xs text-muted-foreground">
                      {!gif.is_public && <Lock className="h-3 w-3 shrink-0" />}
                      <span className="truncate">{gif.title || "GIF"}</span>
                    </span>
                  </Button>

                  {isOwn && (
                    <button
                      type="button"
                      aria-label={`Edit ${gif.title || "GIF"}`}
                      onClick={() => setEditing(gif)}
                      className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-white shadow transition hover:bg-black sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
        </div>
      )}

      {query.isError && (
        <div className="mt-3 flex items-center gap-3 text-sm text-muted-foreground">
          <p>Couldn't load GIFs.</p>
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
          )}{" "}
          More GIFs
        </Button>
      )}

      {/* Preview Dialog with Edit & Delete for the owner */}
      <Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {!preview?.is_public && <Lock className="h-4 w-4 text-muted-foreground" />}
              <span className="truncate">{preview?.title || "GIF"}</span>
            </DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="space-y-3">
              <img
                src={preview.gif_url}
                alt={preview.title}
                className="aspect-square w-full rounded-xl bg-black object-contain"
              />
              {isOwn && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    className="flex-1 gap-1.5"
                    onClick={() => {
                      const target = preview;
                      setPreview(null);
                      setEditing(target);
                    }}
                  >
                    <Pencil className="h-4 w-4" /> Edit GIF
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={deletingId === preview.id}
                    onClick={() => void handleDelete(preview)}
                    className="gap-1.5"
                  >
                    {deletingId === preview.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                    Delete
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Live GIF Editor Dialog */}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[calc(100dvh-1.5rem)] max-w-lg overflow-hidden p-0">
          {editing && (
            <Suspense
              fallback={
                <div className="flex h-64 items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              }
            >
              <EditGifStudio
                gif={editing}
                expand
                onSaved={(updated, mode) => {
                  queryClient.setQueriesData<{ pages: GifRow[][]; pageParams: number[] }>(
                    { queryKey: ["profile-public-gifs", authorId] },
                    (prev) => {
                      if (!prev) return prev;
                      if (mode === "copy") {
                        const [first = [], ...rest] = prev.pages;
                        return { ...prev, pages: [[updated, ...first], ...rest] };
                      }
                      return {
                        ...prev,
                        pages: prev.pages.map((page) =>
                          page.map((item) => (item.id === updated.id ? updated : item)),
                        ),
                      };
                    },
                  );
                  setEditing(null);
                  void refreshProfileGifs();
                }}
                onClose={() => setEditing(null)}
              />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
