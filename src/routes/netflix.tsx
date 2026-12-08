import { createFileRoute, Link } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Film,
  Play,
  Plus,
  Search,
  Trash2,
  Tv,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { YouTubeEmbed } from "@/components/YouTubeEmbed";
import {
  NETFLIX_CATALOG,
  NETFLIX_CATEGORIES,
  filterNetflixItems,
  netflixThumbnailUrl,
  readCustomNetflixItems,
  readMyList,
  saveCustomNetflixItems,
  saveMyList,
  type NetflixCategory,
  type NetflixItem,
} from "@/lib/netflix";

const AddNetflixModal = lazy(() =>
  import("@/components/AddNetflixModal").then((m) => ({ default: m.AddNetflixModal })),
);

export const Route = createFileRoute("/netflix")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Netflix — Coolerup" },
      {
        name: "description",
        content: "Browse Netflix shows and movies, play official trailers, and manage your My List on Coolerup.",
      },
      { property: "og:title", content: "Netflix — Coolerup" },
      {
        property: "og:description",
        content: "Browse Netflix shows and movies, play official trailers, and manage your My List on Coolerup.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerloop.app/netflix" }],
  }),
  component: NetflixPage,
});

function NetflixPage() {
  const [category, setCategory] = useState<NetflixCategory>("All");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [customItems, setCustomItems] = useState<NetflixItem[]>([]);
  const [myList, setMyList] = useState<string[]>([]);
  const [activeItem, setActiveItem] = useState<NetflixItem | null>(null);
  const [addingOpen, setAddingOpen] = useState(false);

  useEffect(() => {
    setMyList(readMyList());
    setCustomItems(readCustomNetflixItems());
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setSearch(searchInput.trim()), 200);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!activeItem) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActiveItem(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeItem]);

  const myListSet = useMemo(() => new Set(myList), [myList]);

  const allItems = useMemo(() => {
    const seen = new Set<string>();
    const combined: NetflixItem[] = [];
    for (const item of [...customItems, ...NETFLIX_CATALOG]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      combined.push(item);
    }
    return combined;
  }, [customItems]);

  const filtered = useMemo(
    () => filterNetflixItems(allItems, category, search, myListSet),
    [allItems, category, search, myListSet],
  );

  const featured = category === "All" && !search ? NETFLIX_CATALOG[0] ?? null : null;

  const toggleMyList = (item: NetflixItem) => {
    setMyList((prev) => {
      const exists = prev.includes(item.id);
      const next = exists ? prev.filter((id) => id !== item.id) : [item.id, ...prev];
      saveMyList(next);
      toast.success(exists ? `Removed "${item.title}" from My List` : `Added "${item.title}" to My List`);
      return next;
    });
  };

  const handleAddCustom = (item: NetflixItem) => {
    setCustomItems((prev) => {
      const next = [item, ...prev.filter((existing) => existing.id !== item.id)];
      saveCustomNetflixItems(next);
      return next;
    });
    setMyList((prev) => {
      if (prev.includes(item.id)) return prev;
      const next = [item.id, ...prev];
      saveMyList(next);
      return next;
    });
  };

  const removeCustom = (item: NetflixItem) => {
    setCustomItems((prev) => {
      const next = prev.filter((x) => x.id !== item.id);
      saveCustomNetflixItems(next);
      return next;
    });
    setMyList((prev) => {
      const next = prev.filter((id) => id !== item.id);
      saveMyList(next);
      return next;
    });
    if (activeItem?.id === item.id) setActiveItem(null);
    toast.success(`Removed "${item.title}"`);
  };

  return (
    <div className="min-h-dvh bg-background text-white">
      <div className="mx-auto w-full max-w-6xl px-3 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[calc(env(safe-area-inset-top)+0.75rem)]">
        {/* Top Header */}
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#E50914] text-lg font-black tracking-tighter text-white">
              N
            </span>
            <div>
              <h1 className="text-xl font-black tracking-tight text-white">Netflix</h1>
              <p className="text-[11px] text-white/55">Shows, Movies &amp; Trailers</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="https://www.netflix.com"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden items-center gap-1.5 rounded-full border border-white/20 px-3 py-1.5 text-xs font-semibold text-white sm:inline-flex"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open Netflix
            </a>
            <button
              type="button"
              onClick={() => setAddingOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#E50914] px-3.5 py-2 text-xs font-bold text-white"
            >
              <Plus className="h-4 w-4" /> Add Netflix
            </button>
          </div>
        </div>

        {/* Sticky Search & Category Bar */}
        <div className="sticky top-0 z-20 -mx-3 bg-background/95 px-3 pb-2 pt-[max(0.25rem,env(safe-area-inset-top))] backdrop-blur">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearch(searchInput.trim());
            }}
            className="flex items-center gap-2"
          >
            <Link
              to="/"
              aria-label="Back to feed"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-white/60" />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search shows, movies, genres…"
                aria-label="Search Netflix titles"
                className="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-white/45 sm:text-sm"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    setSearch("");
                  }}
                  aria-label="Clear search"
                  className="shrink-0 text-white/60"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </form>

          {/* Category chips */}
          <div className="-mx-3 mt-2.5 flex gap-2 overflow-x-auto px-3 pb-1 no-scrollbar">
            {NETFLIX_CATEGORIES.map((c) => {
              const active = category === c;
              const label = c === "My List" && myList.length > 0 ? `${c} (${myList.length})` : c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c)}
                  aria-pressed={active}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-semibold ${
                    active ? "bg-[#E50914] text-white" : "border border-white/15 bg-white/5 text-white/85"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Featured Hero Banner */}
        {featured && (
          <section className="relative mt-3 overflow-hidden rounded-2xl border border-white/10 bg-zinc-950">
            <div className="relative aspect-[16/9] max-h-[360px] w-full overflow-hidden">
              {netflixThumbnailUrl(featured) && (
                <img
                  src={netflixThumbnailUrl(featured) ?? ""}
                  alt={featured.title}
                  className="h-full w-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/65 to-black/15" />
              <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2.5 p-4 sm:p-6">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white/90">
                  <span className="rounded bg-[#E50914] px-1.5 py-0.5 text-[10px] font-black">
                    N SERIES
                  </span>
                  <span>{featured.year}</span>
                  <span>•</span>
                  <span>{featured.rating}</span>
                  <span>•</span>
                  <span>{featured.runtime}</span>
                </div>
                <h2 className="text-2xl font-black tracking-tight text-white sm:text-4xl">
                  {featured.title}
                </h2>
                <p className="line-clamp-2 max-w-2xl text-xs text-white/80 sm:text-sm">
                  {featured.synopsis}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveItem(featured)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-black sm:text-sm"
                  >
                    <Play className="h-4 w-4 fill-current" /> Play Trailer
                  </button>
                  <a
                    href={featured.netflixUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#E50914] px-4 py-2 text-xs font-bold text-white sm:text-sm"
                  >
                    <ExternalLink className="h-4 w-4" /> Watch on Netflix
                  </a>
                  <button
                    type="button"
                    onClick={() => toggleMyList(featured)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/30 bg-black/60 px-4 py-2 text-xs font-semibold text-white sm:text-sm"
                  >
                    {myListSet.has(featured.id) ? (
                      <>
                        <Check className="h-4 w-4" /> In My List
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" /> My List
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Section heading */}
        <div className="mt-5 flex items-center justify-between">
          <h2 className="text-base font-bold text-white">
            {search
              ? `Results for "${search}"`
              : category === "All"
                ? "Popular on Netflix"
                : category}
          </h2>
          <span className="text-xs text-white/50">
            {filtered.length} {filtered.length === 1 ? "title" : "titles"}
          </span>
        </div>

        {/* Title Grid */}
        {filtered.length === 0 ? (
          <div className="mt-6 flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-white/5 px-6 py-16 text-center">
            <Tv className="h-9 w-9 text-white/45" />
            <p className="mt-3 text-sm font-bold text-white">
              {category === "My List" ? "Your My List is empty" : "No titles match your search"}
            </p>
            <p className="mt-1 max-w-xs text-xs text-white/55">
              {category === "My List"
                ? "Tap + My List on any show or movie, or add your own Netflix link."
                : "Try another title or add a Netflix link directly."}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCategory("All");
                  setSearchInput("");
                  setSearch("");
                }}
                className="rounded-full border border-white/25 px-4 py-2 text-xs font-semibold text-white"
              >
                Browse all titles
              </button>
              <button
                type="button"
                onClick={() => setAddingOpen(true)}
                className="rounded-full bg-[#E50914] px-4 py-2 text-xs font-bold text-white"
              >
                Add Netflix link
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {filtered.map((item) => {
              const thumb = netflixThumbnailUrl(item);
              const inList = myListSet.has(item.id);
              return (
                <div
                  key={item.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-white/10 bg-zinc-950"
                >
                  <button
                    type="button"
                    onClick={() => setActiveItem(item)}
                    className="relative aspect-video w-full overflow-hidden bg-zinc-900 text-left"
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={item.title}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-zinc-900">
                        {item.type === "Movie" ? (
                          <Film className="h-8 w-8 text-white/35" />
                        ) : (
                          <Tv className="h-8 w-8 text-white/35" />
                        )}
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25" />
                    <span className="absolute left-2 top-2 rounded bg-[#E50914] px-1.5 py-0.5 text-[10px] font-black tracking-tight text-white">
                      N
                    </span>
                    <span className="absolute right-2 top-2 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white/90">
                      {item.type}
                    </span>
                    <span className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-white text-black">
                      <Play className="h-4 w-4 fill-current" />
                    </span>
                  </button>

                  <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                    <div>
                      <button
                        type="button"
                        onClick={() => setActiveItem(item)}
                        className="line-clamp-1 text-left text-sm font-bold text-white"
                      >
                        {item.title}
                      </button>
                      <p className="mt-0.5 text-[11px] text-white/55">
                        {item.year} • {item.rating} • {item.runtime}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-1">
                      <a
                        href={item.netflixUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-full bg-[#E50914] px-2.5 py-1.5 text-[11px] font-bold text-white"
                      >
                        <ExternalLink className="h-3 w-3" /> Watch
                      </a>
                      <button
                        type="button"
                        onClick={() => toggleMyList(item)}
                        aria-label={inList ? "Remove from My List" : "Add to My List"}
                        title={inList ? "In My List" : "Add to My List"}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/5 text-white"
                      >
                        {inList ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </button>
                      {item.custom && (
                        <button
                          type="button"
                          onClick={() => removeCustom(item)}
                          aria-label={`Delete ${item.title}`}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/5 text-white/75"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* In-App Watch & Details Modal */}
      {activeItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeItem.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 backdrop-blur-sm"
          onClick={() => setActiveItem(null)}
        >
          <div
            className="flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-background text-white"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal top bar with guaranteed working Close button */}
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#E50914] text-xs font-black text-white">
                  N
                </span>
                <span className="truncate text-sm font-bold text-white">{activeItem.title}</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveItem(null)}
                aria-label="Close"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
              {/* Official Trailer Player */}
              {activeItem.trailerId ? (
                <div className="aspect-video w-full bg-black">
                  <YouTubeEmbed
                    videoId={activeItem.trailerId}
                    title={`${activeItem.title} — Official Trailer`}
                    onFirstPlay={() => {}}
                    onWatchThreshold={() => {}}
                  />
                </div>
              ) : (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 bg-zinc-950 px-6 text-center">
                  <Tv className="h-10 w-10 text-white/40" />
                  <p className="text-sm font-semibold text-white/80">No trailer attached</p>
                  <p className="text-xs text-white/50">
                    Tap Watch Full on Netflix below to open this title directly.
                  </p>
                </div>
              )}

              {/* Details & Actions */}
              <div className="space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-white/70">
                  <span className="rounded bg-[#E50914] px-2 py-0.5 text-[11px] font-bold text-white">
                    {activeItem.type}
                  </span>
                  <span>{activeItem.year}</span>
                  <span>•</span>
                  <span className="rounded border border-white/25 px-1.5 py-0.5 text-[11px] font-semibold">
                    {activeItem.rating}
                  </span>
                  <span>•</span>
                  <span>{activeItem.runtime}</span>
                </div>

                <p className="text-sm leading-relaxed text-white/85">{activeItem.synopsis}</p>

                <div className="flex flex-wrap gap-1.5">
                  {activeItem.categories.map((cat) => (
                    <span
                      key={cat}
                      className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[11px] text-white/75"
                    >
                      {cat}
                    </span>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={activeItem.netflixUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#E50914] px-5 py-2.5 text-xs font-bold text-white sm:text-sm"
                  >
                    <ExternalLink className="h-4 w-4" /> Watch Full on Netflix
                  </a>
                  <button
                    type="button"
                    onClick={() => toggleMyList(activeItem)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/5 px-4 py-2.5 text-xs font-semibold text-white sm:text-sm"
                  >
                    {myListSet.has(activeItem.id) ? (
                      <>
                        <Check className="h-4 w-4" /> In My List
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" /> Add to My List
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {addingOpen && (
        <Suspense fallback={null}>
          <AddNetflixModal
            open={addingOpen}
            onClose={() => setAddingOpen(false)}
            onAdded={handleAddCustom}
          />
        </Suspense>
      )}
    </div>
  );
}
