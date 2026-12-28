import { createFileRoute, Link } from "@tanstack/react-router";
import {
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
  Bookmark,
  Check,
  Download,
  Film,
  Gauge,
  Globe,
  Heart,
  Home,
  LayoutGrid,
  Music,
  Pencil,
  Play,
  Plus,
  Search,
  Share2,
  Trash2,
  Upload,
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
import { SoundBar } from "@/components/SoundBar";
import { FeedLoadingSpinner } from "@/components/FeedLoadingSpinner";
import { scrollToNextFeedCard, setAutoNextEnabled, useAutoNext } from "@/lib/autoNext";
import { computeVideoMediaLayout } from "@/lib/videoFit";
import { haptic } from "@/lib/prefs";
import {
  addLocalVideo,
  cleanLocalVideoTitle,
  formatLocalAddedTime,
  formatLocalBytes,
  listLocalVideos,
  readAllLocalMeta,
  readLocalHandle,
  removeLocalVideo,
  updateLocalVideoMeta,
  writeLocalHandle,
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
        content: "Watch videos from your device in a full-screen feed. Nothing is uploaded.",
      },
      { property: "og:title", content: "Local mode — Coolerup" },
      {
        property: "og:description",
        content: "A separate device-only video feed. Nothing leaves this device.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: LocalPage,
});

type LocalTab = "foryou" | "saved" | "liked" | "library";

const LOCAL_TABS: {
  id: LocalTab;
  label: string;
  title: string;
  subtitle: string;
}[] = [
  {
    id: "foryou",
    label: "For You",
    title: "For You",
    subtitle: "Your device videos in a full-screen vertical feed",
  },
  {
    id: "saved",
    label: "Saved",
    title: "Saved",
    subtitle: "Bookmarked clips from this device",
  },
  {
    id: "liked",
    label: "Liked",
    title: "Liked",
    subtitle: "Everything you've hearted on this device",
  },
  {
    id: "library",
    label: "Library",
    title: "Library",
    subtitle: "Browse, rename, or manage clips stored in this browser",
  },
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
    return () => {
      URL.revokeObjectURL(next);
    };
  }, [blob, enabled]);
  return url;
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

function SoundDisc({ spinning, muted }: { spinning: boolean; muted: boolean }) {
  return (
    <span
      className={`relative flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-zinc-700 via-zinc-900 to-black p-2 shadow-[0_4px_16px_rgba(0,0,0,0.65)] ring-1 ring-white/15 ${
        spinning ? "animate-spin-slow" : ""
      }`}
    >
      <span className="pointer-events-none absolute inset-[3px] rounded-full border border-white/10" />
      <span className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-zinc-800">
        {muted ? (
          <VolumeX className="h-4 w-4 text-white/80 drop-shadow" />
        ) : (
          <Music className="h-4 w-4 text-white drop-shadow" />
        )}
      </span>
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
}: {
  children: React.ReactNode;
  label: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  pressed?: boolean;
  activeClass?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={pressed}
      className="flex min-w-[44px] min-h-[44px] touch-manipulation select-none flex-col items-center justify-center bg-transparent p-0 focus-visible:outline-none"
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

function LocalPage() {
  const [items, setItems] = useState<LocalVideo[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<LocalTab>("foryou");
  const [metaMap, setMetaMap] = useState<LocalVideoMetaMap>(() => readAllLocalMeta());
  const [handle, setHandle] = useState(() => readLocalHandle());
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [activeIndex, setActiveIndex] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draggingFiles, setDraggingFiles] = useState(false);

  const [editingVideo, setEditingVideo] = useState<LocalVideo | null>(null);
  const [editCaption, setEditCaption] = useState("");
  const [editNote, setEditNote] = useState("");

  const [editingHandleOpen, setEditingHandleOpen] = useState(false);
  const [handleDraft, setHandleDraft] = useState("");

  const [confirmRemoveItem, setConfirmRemoveItem] = useState<LocalVideo | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollSettleTimerRef = useRef<number | null>(null);
  const wheelLockUntilRef = useRef(0);
  const autoNext = useAutoNext();

  useEffect(() => {
    let active = true;
    void listLocalVideos()
      .then((rows) => {
        if (active) setItems(rows);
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

  const totalBytes = useMemo(() => items.reduce((sum, item) => sum + item.blob.size, 0), [items]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      const meta = metaMap[item.id];
      if (tab === "saved" && !meta?.saved) return false;
      if (tab === "liked" && !meta?.liked) return false;
      if (!q) return true;
      const caption = (meta?.caption ?? cleanLocalVideoTitle(item.name)).toLowerCase();
      const note = (meta?.note ?? "").toLowerCase();
      return item.name.toLowerCase().includes(q) || caption.includes(q) || note.includes(q);
    });
  }, [items, metaMap, query, tab]);

  const isFeedTab = tab === "foryou" || tab === "saved" || tab === "liked";

  useEffect(() => {
    setActiveIndex((prev) => {
      if (filteredItems.length === 0) return 0;
      return Math.min(prev, filteredItems.length - 1);
    });
  }, [filteredItems.length]);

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

  const importFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setBusy(true);
      setError("");
      let addedCount = 0;
      let firstError = "";
      for (const file of files) {
        try {
          await addLocalVideo(file);
          addedCount += 1;
        } catch (e) {
          if (!firstError) {
            firstError = e instanceof Error ? e.message : "Couldn't add this video.";
          }
        }
      }
      try {
        const refreshed = await listLocalVideos();
        setItems(refreshed);
        if (addedCount > 0) {
          toast.success(
            addedCount === 1
              ? "Added video to your device feed"
              : `Added ${addedCount} videos to your device feed`,
          );
          if (tab !== "library") {
            setTab("foryou");
            setQuery("");
            scrollToFeedIndex(0, "auto");
          }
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
    [scrollToFeedIndex, tab],
  );

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((m) => !m);
  }, []);

  const handleAutoMute = useCallback(() => {
    setMuted(true);
  }, []);

  const handleToggleLike = useCallback((item: LocalVideo) => {
    haptic();
    setMetaMap((prev) => {
      const nextLiked = !prev[item.id]?.liked;
      return updateLocalVideoMeta(item.id, { liked: nextLiked });
    });
  }, []);

  const handleEnsureLiked = useCallback((item: LocalVideo) => {
    haptic();
    setMetaMap((prev) => {
      if (prev[item.id]?.liked) return prev;
      return updateLocalVideoMeta(item.id, { liked: true });
    });
  }, []);

  const handleToggleSave = useCallback((item: LocalVideo) => {
    haptic();
    setMetaMap((prev) => {
      const nextSaved = !prev[item.id]?.saved;
      toast.success(nextSaved ? "Saved to your device tab" : "Removed from Saved");
      return updateLocalVideoMeta(item.id, { saved: nextSaved });
    });
  }, []);

  const openEditor = useCallback(
    (item: LocalVideo) => {
      const meta = metaMap[item.id];
      setEditingVideo(item);
      setEditCaption(meta?.caption ?? cleanLocalVideoTitle(item.name));
      setEditNote(meta?.note ?? "");
    },
    [metaMap],
  );

  const saveEditor = useCallback(() => {
    if (!editingVideo) return;
    const defaultTitle = cleanLocalVideoTitle(editingVideo.name);
    const trimmedCaption = editCaption.trim();
    const nextMap = updateLocalVideoMeta(editingVideo.id, {
      caption:
        trimmedCaption && trimmedCaption !== defaultTitle
          ? trimmedCaption
          : trimmedCaption || defaultTitle,
      note: editNote.trim(),
    });
    setMetaMap(nextMap);
    setEditingVideo(null);
    toast.success("Updated video details");
  }, [editCaption, editNote, editingVideo]);

  const confirmDelete = useCallback(async () => {
    if (!confirmRemoveItem) return;
    const target = confirmRemoveItem;
    setConfirmRemoveItem(null);
    setBusy(true);
    setError("");
    try {
      await removeLocalVideo(target.id);
      setItems((rows) => rows.filter((row) => row.id !== target.id));
      setMetaMap(readAllLocalMeta());
      toast.success("Removed from local library");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Couldn't remove this video.";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }, [confirmRemoveItem]);

  const commitScrollIndex = useCallback(
    (el: HTMLDivElement) => {
      if (el.clientHeight <= 0 || filteredItems.length === 0) return;
      const idx = Math.max(
        0,
        Math.min(filteredItems.length - 1, Math.round(el.scrollTop / el.clientHeight)),
      );
      setActiveIndex((prev) => (prev === idx ? prev : idx));
    },
    [filteredItems.length],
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
      if (el.clientHeight <= 0 || filteredItems.length <= 1) return;
      e.preventDefault();
      const now = performance.now();
      if (now < wheelLockUntilRef.current) return;
      wheelLockUntilRef.current = now + 320;
      const current = Math.round(el.scrollTop / el.clientHeight);
      const next = Math.max(
        0,
        Math.min(filteredItems.length - 1, current + (e.deltaY > 0 ? 1 : -1)),
      );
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
  }, [commitScrollIndex, filteredItems.length, isFeedTab]);

  useEffect(() => {
    if (!isFeedTab || editingVideo || editingHandleOpen || confirmRemoveItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowDown" && filteredItems.length > 0) {
        e.preventDefault();
        const next = Math.min(filteredItems.length - 1, activeIndex + 1);
        scrollToFeedIndex(next, "smooth");
      } else if (e.key === "ArrowUp" && filteredItems.length > 0) {
        e.preventDefault();
        const prev = Math.max(0, activeIndex - 1);
        scrollToFeedIndex(prev, "smooth");
      } else if (e.key.toLowerCase() === "m") {
        setMuted((m) => !m);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeIndex,
    confirmRemoveItem,
    editingHandleOpen,
    editingVideo,
    filteredItems.length,
    isFeedTab,
    scrollToFeedIndex,
  ]);

  const activeMeta = LOCAL_TABS.find((entry) => entry.id === tab) ?? LOCAL_TABS[0]!;
  const currentTabTitle = query.trim() ? `Results for "${query.trim()}"` : activeMeta.title;
  const currentTabSub = query.trim()
    ? `${filteredItems.length} ${filteredItems.length === 1 ? "video" : "videos"} on this device`
    : activeMeta.subtitle;

  const topTabsClass = isFeedTab
    ? "mobile-topbar absolute inset-x-0 top-0 z-30 flex shrink-0 items-center gap-2 bg-gradient-to-b from-black/75 via-black/30 to-transparent px-3 pb-4 pt-[max(0.5rem,env(safe-area-inset-top))] md:relative md:inset-x-auto md:top-auto md:border-b md:border-white/10 md:bg-background md:bg-none md:px-6 md:pb-2 md:pt-2"
    : "mobile-topbar relative z-30 flex shrink-0 items-center gap-2 border-b border-white/10 bg-background px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-2 md:pt-2";

  const onDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingFiles(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) void importFiles(files);
  };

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
      <input
        ref={fileInputRef}
        id="local-video-files"
        type="file"
        accept="video/*,.mp4,.mov,.webm,.m4v"
        multiple
        disabled={!ready || busy}
        className="sr-only"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length > 0) void importFiles(files);
        }}
      />

      {/* Desktop Left Sidebar matching Home Feed */}
      <aside className="hidden w-64 shrink-0 flex-col gap-5 border-r border-white/10 bg-sidebar p-5 md:flex">
        <div className="px-1">
          <Link to="/" className="block">
            <h1 className="font-display text-3xl tracking-tight text-white">
              coolerup<span className="text-white">.</span>
            </h1>
          </Link>
          <p className="mt-1 text-[10px] font-semibold tracking-[0.28em] text-muted-foreground">
            DEVICE FEED
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen((v) => !v)}
          className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-left transition hover:border-white/20 hover:bg-white/[0.08]"
        >
          <Search className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">
            {query.trim() ? query.trim() : "Search device videos"}
          </span>
        </button>

        <nav aria-label="Local navigation" className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => selectTab("foryou")}
            aria-current={tab === "foryou" ? "page" : undefined}
            className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition ${
              tab === "foryou"
                ? "bg-white/10 font-bold text-white"
                : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
            }`}
          >
            <Home className="h-4 w-4 shrink-0" />
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span className="truncate">For You</span>
              {items.length > 0 && (
                <span className="text-xs font-semibold tabular-nums text-white/50">
                  {items.length}
                </span>
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={() => selectTab("saved")}
            aria-current={tab === "saved" ? "page" : undefined}
            className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition ${
              tab === "saved"
                ? "bg-white/10 font-bold text-white"
                : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
            }`}
          >
            <Bookmark className="h-4 w-4 shrink-0" />
            <span className="truncate">Saved</span>
          </button>

          <button
            type="button"
            onClick={() => selectTab("liked")}
            aria-current={tab === "liked" ? "page" : undefined}
            className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition ${
              tab === "liked"
                ? "bg-white/10 font-bold text-white"
                : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
            }`}
          >
            <Heart className="h-4 w-4 shrink-0" />
            <span className="truncate">Liked</span>
          </button>

          <button
            type="button"
            onClick={() => selectTab("library")}
            aria-current={tab === "library" ? "page" : undefined}
            className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition ${
              tab === "library"
                ? "bg-white/10 font-bold text-white"
                : "font-medium text-white/65 hover:bg-white/[0.05] hover:text-white"
            }`}
          >
            <LayoutGrid className="h-4 w-4 shrink-0" />
            <span className="truncate">Library</span>
          </button>
        </nav>

        <div className="border-t border-white/10 pt-3">
          <p className="mb-1.5 px-3.5 text-[11px] font-semibold tracking-wide text-muted-foreground">
            Switch
          </p>
          <div className="flex flex-col gap-1">
            <Link
              to="/"
              className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium text-white/75 transition hover:bg-white/[0.05] hover:text-white"
            >
              <ArrowLeft className="h-4 w-4 shrink-0" />
              <span>Return to online</span>
            </Link>
          </div>
        </div>

        <button
          type="button"
          onClick={openFilePicker}
          disabled={!ready || busy}
          className="flex items-center justify-center gap-2 rounded-full create-pink py-3 font-bold shadow-[0_10px_30px_-10px_#ec4899] transition hover:opacity-95 disabled:opacity-50"
        >
          <Plus className="h-5 w-5" /> {busy ? "Adding…" : "Add videos"}
        </button>

        <div className="mt-auto flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] p-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary font-display text-sm uppercase text-primary-foreground">
            {handle[0] ?? "D"}
          </div>
          <div className="min-w-0 flex-1 text-xs">
            <p className="truncate font-bold text-white">@{handle}</p>
            <p className="truncate tabular-nums text-muted-foreground">
              {items.length} clips · {formatLocalBytes(totalBytes)}
            </p>
          </div>
          <button
            type="button"
            aria-label="Edit local handle"
            onClick={() => {
              setHandleDraft(handle);
              setEditingHandleOpen(true);
            }}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-white/10 hover:text-white"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        </div>
      </aside>

      {/* Main Feed Column */}
      <main className="relative flex h-[100dvh] w-full min-w-0 flex-1 flex-col overflow-hidden bg-black md:h-auto md:bg-transparent">
        <header className="hidden shrink-0 px-10 pb-2 pt-6 md:block">
          <h2 className="break-words font-display text-3xl">{currentTabTitle}</h2>
          <p className="text-sm text-muted-foreground">{currentTabSub}</p>
        </header>

        <div className="relative flex min-h-0 flex-1 flex-col bg-black md:bg-background">
          {/* Top Bar */}
          <div className={topTabsClass}>
            <Link
              to="/"
              aria-label="Return to online app"
              className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-black/45 px-2.5 text-xs font-semibold text-white backdrop-blur-sm transition hover:bg-black/65 md:hidden"
            >
              <Globe className="size-3.5" />
              <span className="whitespace-nowrap">Online</span>
            </Link>

            <div className="no-scrollbar flex min-w-0 flex-1 items-center justify-center gap-4 overflow-x-auto px-1 md:justify-start md:gap-5">
              {LOCAL_TABS.map((item) => {
                const isActive = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    aria-current={isActive ? "page" : undefined}
                    className={`relative shrink-0 whitespace-nowrap border-b-0 py-1.5 text-[15px] [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] transition-colors md:border-b-2 md:py-1 md:text-[13px] md:[text-shadow:none] ${
                      isActive
                        ? "border-white font-bold text-white"
                        : "border-transparent font-medium text-white/70 hover:text-white"
                    }`}
                  >
                    {item.label}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -bottom-0.5 left-1/2 h-[2.5px] w-7 -translate-x-1/2 rounded-full bg-white md:hidden"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label={searchOpen ? "Close search" : "Search device videos"}
                onClick={() => setSearchOpen((v) => !v)}
                className="flex h-9 w-9 items-center justify-center text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] transition hover:opacity-80"
              >
                {searchOpen ? <X className="size-5" /> : <Search className="size-[21px]" />}
              </button>
            </div>
          </div>

          {/* Expandable Search Bar */}
          {searchOpen && (
            <div className="relative z-30 shrink-0 border-b border-white/10 bg-black/95 px-3 py-2 pt-[calc(max(0.5rem,env(safe-area-inset-top))+2.75rem)] backdrop-blur md:px-6 md:pt-2">
              <div className="mx-auto flex max-w-xl items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5">
                <Search className="size-4 shrink-0 text-white/60" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by title, filename, or note…"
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

          {/* Feed or 3-Column Library Grid */}
          {tab === "library" ? (
            <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pb-[calc(5.25rem+env(safe-area-inset-bottom))] pt-3 md:px-6 md:pb-8">
              {!ready ? (
                <FeedLoadingSpinner
                  label="Opening device library"
                  className="h-full"
                  spinnerClassName="h-7 w-7"
                />
              ) : filteredItems.length === 0 ? (
                <LocalEmptyState
                  tab={tab}
                  hasAnyItems={items.length > 0}
                  hasQuery={Boolean(query.trim())}
                  busy={busy}
                  onAdd={openFilePicker}
                  onClearQuery={() => setQuery("")}
                  onShowAll={() => selectTab("foryou")}
                />
              ) : (
                <div className="mx-auto max-w-5xl space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-white/65">
                    <span className="tabular-nums">
                      {filteredItems.length} {filteredItems.length === 1 ? "video" : "videos"} ·{" "}
                      {formatLocalBytes(
                        filteredItems.reduce((sum, item) => sum + item.blob.size, 0),
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={openFilePicker}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 font-semibold text-white transition hover:bg-white/20"
                    >
                      <Plus className="size-3.5" /> Add more
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1 sm:gap-2 md:grid-cols-4 lg:grid-cols-5">
                    {filteredItems.map((item, idx) => {
                      const meta = metaMap[item.id];
                      const title = meta?.caption?.trim() || cleanLocalVideoTitle(item.name);
                      return (
                        <LocalLibraryTile
                          key={item.id}
                          item={item}
                          title={title}
                          liked={Boolean(meta?.liked)}
                          saved={Boolean(meta?.saved)}
                          onOpen={() => {
                            setTab("foryou");
                            scrollToFeedIndex(idx, "auto");
                          }}
                          onEdit={() => openEditor(item)}
                          onRemove={() => setConfirmRemoveItem(item)}
                        />
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div
              ref={feedScrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.clientHeight <= 0 || filteredItems.length === 0) return;
                const nearestIdx = Math.max(
                  0,
                  Math.min(filteredItems.length - 1, Math.round(el.scrollTop / el.clientHeight)),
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
                }, 120);
              }}
              className="no-scrollbar min-h-0 flex-1 snap-y snap-mandatory overflow-y-scroll overscroll-contain [overflow-anchor:none]"
            >
              {!ready ? (
                <FeedLoadingSpinner
                  label="Opening device library"
                  className="h-full bg-black"
                  spinnerClassName="h-7 w-7"
                />
              ) : filteredItems.length === 0 ? (
                <LocalEmptyState
                  tab={tab}
                  hasAnyItems={items.length > 0}
                  hasQuery={Boolean(query.trim())}
                  busy={busy}
                  onAdd={openFilePicker}
                  onClearQuery={() => setQuery("")}
                  onShowAll={() => selectTab("foryou")}
                />
              ) : (
                filteredItems.map((item, idx) => {
                  const meta = metaMap[item.id];
                  return (
                    <div
                      key={item.id}
                      data-feed-slot="true"
                      data-video-id={item.id}
                      className="h-full w-full shrink-0 snap-start snap-always"
                    >
                      {Math.abs(idx - activeIndex) <= 3 ? (
                        <LocalVideoCard
                          item={item}
                          handle={handle}
                          caption={meta?.caption?.trim() || cleanLocalVideoTitle(item.name)}
                          note={meta?.note ?? ""}
                          liked={Boolean(meta?.liked)}
                          saved={Boolean(meta?.saved)}
                          muted={muted}
                          playbackRate={playbackRate}
                          autoNext={autoNext}
                          isCardActive={idx === activeIndex}
                          shouldLoad={Math.abs(idx - activeIndex) <= 1}
                          onToggleMute={handleToggleMute}
                          onAutoMute={handleAutoMute}
                          onToggleLike={() => handleToggleLike(item)}
                          onEnsureLiked={() => handleEnsureLiked(item)}
                          onToggleSave={() => handleToggleSave(item)}
                          onOpenEditor={() => openEditor(item)}
                          onEditHandle={() => {
                            setHandleDraft(handle);
                            setEditingHandleOpen(true);
                          }}
                          onChangeSpeed={setPlaybackRate}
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

        {/* Mobile Bottom Navigation Bar matching Home Feed */}
        <nav
          aria-label="Phone navigation"
          className={`mobile-bottom-nav grid w-full grid-cols-5 place-items-center gap-0 rounded-none border-0 px-0 md:hidden ${
            isFeedTab
              ? "absolute inset-x-0 bottom-0 z-30 border-t border-white/10 bg-black"
              : "shrink-0 border-t border-white/10 bg-background/95 backdrop-blur"
          }`}
        >
          <Button
            variant="ghost"
            onClick={() => selectTab("foryou")}
            aria-current={tab === "foryou" ? "page" : undefined}
            className={`h-14 min-w-0 flex-col gap-0.5 rounded-none px-0 text-[10px] transition-colors ${
              tab === "foryou"
                ? "font-semibold text-white"
                : "font-medium text-white/60 hover:text-white"
            }`}
          >
            <HomeNavIcon active={tab === "foryou"} />
            Home
          </Button>

          <Button
            variant="ghost"
            onClick={() => selectTab("saved")}
            aria-current={tab === "saved" ? "page" : undefined}
            className={`h-14 min-w-0 flex-col gap-0.5 rounded-none px-0 text-[10px] transition-colors ${
              tab === "saved"
                ? "font-semibold text-white"
                : "font-medium text-white/60 hover:text-white"
            }`}
          >
            <Bookmark className="h-[22px] w-[22px]" />
            Saved
          </Button>

          <Button
            aria-label="Add device videos"
            disabled={!ready || busy}
            onClick={openFilePicker}
            className="m-auto h-8 w-11 rounded-[9px] bg-[#2563EB] px-0 text-white shadow-[0_4px_14px_rgba(37,99,235,0.45)] [&_svg]:size-6"
          >
            <Plus strokeWidth={2.75} />
          </Button>

          <Button
            variant="ghost"
            onClick={() => selectTab("library")}
            aria-current={tab === "library" ? "page" : undefined}
            className={`h-14 min-w-0 flex-col gap-0.5 rounded-none px-0 text-[10px] transition-colors ${
              tab === "library"
                ? "font-semibold text-white"
                : "font-medium text-white/60 hover:text-white"
            }`}
          >
            <LayoutGrid className="h-[22px] w-[22px]" />
            Library
          </Button>

          <Link
            to="/"
            aria-label="Online"
            className="flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-none px-0 text-[10px] font-medium text-white/75 transition-colors hover:text-white [&_svg]:size-[22px]"
          >
            <Globe />
            Online
          </Link>
        </nav>
      </main>

      {/* Desktop Right Aside matching Home Feed */}
      <aside className="hidden w-72 shrink-0 flex-col justify-center border-l border-white/10 p-6 xl:flex">
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-7">
          <p className="font-display text-3xl leading-[0.98]">
            DEVICE FEED.
            <br />
            <span className="text-primary">ALWAYS READY.</span>
          </p>
          <p className="mt-4 text-sm text-muted-foreground">
            Saved in this browser on your device. Nothing leaves your phone or computer.
          </p>
          <button
            type="button"
            onClick={openFilePicker}
            disabled={!ready || busy}
            className="mt-6 w-full rounded-full border border-primary/80 py-2.5 text-sm font-bold text-primary transition hover:bg-primary hover:text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Adding…" : "Add videos"}
          </button>
          <div className="mt-4 flex items-center justify-center gap-4 text-xs text-muted-foreground">
            <Link to="/" className="underline-offset-4 hover:text-foreground hover:underline">
              Return to online app
            </Link>
          </div>
        </div>
      </aside>

      {/* Drag & Drop Fullscreen Overlay */}
      {draggingFiles && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 backdrop-blur-sm"
        >
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-white">
            <Upload className="size-8" />
          </div>
          <p className="font-display text-xl text-white">Drop videos to add to device feed</p>
          <p className="text-xs text-white/65">MP4, MOV, WebM — stored locally only</p>
        </div>
      )}

      {/* Edit Video Details / Notes Dialog */}
      <Dialog open={Boolean(editingVideo)} onOpenChange={(open) => !open && setEditingVideo(null)}>
        <DialogContent className="border-white/15 bg-zinc-950 text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Video details</DialogTitle>
            <DialogDescription className="text-xs text-white/60">
              Saved only in this browser. The original file is never changed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="local-edit-caption" className="text-xs font-semibold text-white/80">
                Title / Caption
              </label>
              <input
                id="local-edit-caption"
                type="text"
                value={editCaption}
                onChange={(e) => setEditCaption(e.target.value.slice(0, 140))}
                placeholder="Give this clip a title…"
                className="w-full rounded-xl border border-white/15 bg-black px-3 py-2.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/40"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="local-edit-note" className="text-xs font-semibold text-white/80">
                Personal notes
              </label>
              <textarea
                id="local-edit-note"
                rows={3}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value.slice(0, 500))}
                placeholder="Add timestamps, reminders, or notes…"
                className="w-full resize-none rounded-xl border border-white/15 bg-black px-3 py-2.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/40"
              />
            </div>
            {editingVideo && (
              <p className="text-xs tabular-nums text-white/50">
                {editingVideo.name} · {formatLocalBytes(editingVideo.blob.size)}
              </p>
            )}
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

      {/* Edit Local Creator Handle Dialog */}
      <Dialog open={editingHandleOpen} onOpenChange={setEditingHandleOpen}>
        <DialogContent className="border-white/15 bg-zinc-950 text-white sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Device handle</DialogTitle>
            <DialogDescription className="text-xs text-white/60">
              Customize the handle shown on your local video cards.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center rounded-xl border border-white/15 bg-black px-3 py-2">
              <span className="text-sm font-bold text-white/50">@</span>
              <input
                type="text"
                value={handleDraft}
                onChange={(e) => setHandleDraft(e.target.value.slice(0, 24))}
                placeholder="device"
                className="min-w-0 flex-1 bg-transparent pl-1 text-sm text-white outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setEditingHandleOpen(false)}
                className="text-white/75"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setHandle(writeLocalHandle(handleDraft));
                  setEditingHandleOpen(false);
                  toast.success("Updated device handle");
                }}
                className="bg-white text-black hover:bg-white/90"
              >
                Save
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Remove Video Confirmation Dialog */}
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

function LocalEmptyState({
  tab,
  hasAnyItems,
  hasQuery,
  busy,
  onAdd,
  onClearQuery,
  onShowAll,
}: {
  tab: LocalTab;
  hasAnyItems: boolean;
  hasQuery: boolean;
  busy: boolean;
  onAdd: () => void;
  onClearQuery: () => void;
  onShowAll: () => void;
}) {
  const message = hasQuery
    ? "No matching device videos."
    : tab === "saved" && hasAnyItems
      ? "No saved clips yet. Tap the bookmark icon on any video."
      : tab === "liked" && hasAnyItems
        ? "No liked clips yet. Double-tap a video or tap the heart."
        : "Add videos from your phone or computer to watch in a full-screen feed. Nothing leaves your device.";

  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center text-white">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-white">
        <Film className="size-8" />
      </div>
      <h3 className="mt-4 font-display text-2xl">
        {hasQuery
          ? "No matches"
          : hasAnyItems && tab !== "foryou"
            ? `Nothing in ${tab === "saved" ? "Saved" : "Liked"}`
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
        ) : hasAnyItems && tab !== "foryou" && tab !== "library" ? (
          <Button
            type="button"
            onClick={onShowAll}
            className="rounded-full bg-white px-6 text-black hover:bg-white/90"
          >
            Back to For You
          </Button>
        ) : (
          <Button
            type="button"
            disabled={busy}
            onClick={onAdd}
            className="rounded-full create-pink px-6 font-bold shadow-[0_10px_30px_-10px_#ec4899] hover:opacity-95"
          >
            <Plus className="size-4" /> Add device videos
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

function LocalLibraryTile({
  item,
  title,
  liked,
  saved,
  onOpen,
  onEdit,
  onRemove,
}: {
  item: LocalVideo;
  title: string;
  liked: boolean;
  saved: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const url = useBlobUrl(item.blob, true);

  return (
    <div className="group relative aspect-[9/16] overflow-hidden rounded-xl border border-white/10 bg-zinc-950">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Play ${title}`}
        className="block h-full w-full text-left"
      >
        {url ? (
          <video
            src={url}
            muted
            playsInline
            preload="metadata"
            className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-zinc-900">
            <Film className="size-6 text-white/30" />
          </div>
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-2 pt-8">
          <p className="line-clamp-2 text-xs font-semibold leading-snug text-white">{title}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums text-white/65">
            <span>{formatLocalBytes(item.blob.size)}</span>
            {liked && <Heart className="size-3 fill-[#FE2C55] text-[#FE2C55]" aria-hidden />}
            {saved && <Bookmark className="size-3 fill-yellow-400 text-yellow-400" aria-hidden />}
          </p>
        </div>
      </button>

      <div className="absolute right-1.5 top-1.5 flex items-center gap-1 opacity-100 md:opacity-0 md:transition-opacity md:group-hover:opacity-100">
        <button
          type="button"
          aria-label={`Edit ${title}`}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm transition hover:bg-black/85"
        >
          <Pencil className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`Remove ${title}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm transition hover:bg-[#FE2C55]"
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

function LocalVideoCard({
  item,
  handle,
  caption,
  note,
  liked,
  saved,
  muted,
  playbackRate,
  autoNext,
  isCardActive,
  shouldLoad,
  onToggleMute,
  onAutoMute,
  onToggleLike,
  onEnsureLiked,
  onToggleSave,
  onOpenEditor,
  onEditHandle,
  onChangeSpeed,
  onToggleAutoNext,
  onRemove,
}: {
  item: LocalVideo;
  handle: string;
  caption: string;
  note: string;
  liked: boolean;
  saved: boolean;
  muted: boolean;
  playbackRate: number;
  autoNext: boolean;
  isCardActive: boolean;
  shouldLoad: boolean;
  onToggleMute: () => void;
  onAutoMute: () => void;
  onToggleLike: () => void;
  onEnsureLiked: () => void;
  onToggleSave: () => void;
  onOpenEditor: () => void;
  onEditHandle: () => void;
  onChangeSpeed: (rate: number) => void;
  onToggleAutoNext: () => void;
  onRemove: () => void;
}) {
  const src = useBlobUrl(item.blob, shouldLoad);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const longPressRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [burst, setBurst] = useState(false);
  const [likeBurstBtn, setLikeBurstBtn] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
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

  const mediaLayout = useMemo(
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
  const mediaFitClass = mediaLayout.fit === "contain" ? "object-contain" : "object-cover";

  const playSafely = useCallback(
    (el: HTMLVideoElement) => {
      el.muted = muted;
      el.playbackRate = playbackRate;
      claimLocalPlayback(el);
      const p = el.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          if (!muted) {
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
    [muted, onAutoMute, playbackRate],
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = muted;
    if (!muted && el.volume === 0) el.volume = 1;
  }, [muted]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (isCardActive && src) {
      playSafely(el);
    } else {
      el.pause();
      releaseLocalPlayback(el);
    }
  }, [isCardActive, playSafely, src]);

  useEffect(() => {
    const el = videoRef.current;
    return () => {
      releaseLocalPlayback(el);
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
      if (longPressRef.current !== null) window.clearTimeout(longPressRef.current);
    };
  }, []);

  useEffect(() => {
    if (!showOptions) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowOptions(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showOptions]);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      playSafely(el);
    } else {
      el.pause();
    }
  };

  const triggerBurst = () => {
    setBurst(true);
    setLikeBurstBtn(true);
    window.setTimeout(() => setBurst(false), 650);
    window.setTimeout(() => setLikeBurstBtn(false), 450);
    onEnsureLiked();
  };

  const handleVideoTap = () => {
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

  const handleShareFile = async () => {
    const file = new File([item.blob], item.name, {
      type: item.blob.type || "video/mp4",
    });
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      (!navigator.canShare || navigator.canShare({ files: [file] }))
    ) {
      try {
        await navigator.share({ files: [file], title: caption });
        setShowOptions(false);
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
    setShowOptions(false);
    toast.success("Downloaded copy from device library");
  };

  const postedLabel = formatLocalAddedTime(item.addedAt);

  return (
    <section className="feed-card relative h-full w-full bg-transparent md:flex md:items-center md:justify-center md:bg-transparent md:py-4">
      <div className="relative flex h-full w-full items-end md:h-auto md:w-auto md:gap-4">
        <div className="flex h-full min-w-0 flex-1 flex-col md:h-auto md:flex-none md:gap-3">
          <div
            ref={cardRef}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse" && e.button !== 0) return;
              pointerStartRef.current = { x: e.clientX, y: e.clientY };
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = window.setTimeout(() => {
                suppressClickRef.current = true;
                haptic();
                setShowOptions(true);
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
            onPointerCancel={() => {
              pointerStartRef.current = null;
              if (longPressRef.current) window.clearTimeout(longPressRef.current);
              longPressRef.current = null;
            }}
            className={`relative h-full w-full overflow-hidden bg-black md:rounded-2xl md:bg-card ${
              mediaLayout.isLandscape
                ? "md:aspect-video md:h-auto md:max-h-[calc(100dvh-11rem)] md:w-[min(78vw,820px)]"
                : "md:aspect-[9/16] md:h-[calc(100dvh-11rem)] md:max-h-[760px] md:w-auto"
            }`}
          >
            {src && !loadError && (
              <video
                ref={videoRef}
                src={src}
                autoPlay={isCardActive}
                loop={!autoNext}
                muted={muted}
                playsInline
                preload={isCardActive ? "auto" : "metadata"}
                disableRemotePlayback
                onClick={handleVideoTap}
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
                }}
                onPause={(e) => {
                  releaseLocalPlayback(e.currentTarget);
                  setPlaying(false);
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

            {loadError && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black px-6 text-center text-white">
                <p className="text-sm font-semibold">This browser can't play {item.name}</p>
                <p className="text-xs text-white/60">Try an MP4 or WebM file.</p>
                <button
                  type="button"
                  onClick={onRemove}
                  className="mt-2 rounded-full bg-white/15 px-4 py-1.5 text-xs font-semibold hover:bg-white/25"
                >
                  Remove clip
                </button>
              </div>
            )}

            {!playing && !loadError && src && (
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

            {/* Bottom-left metadata stack matching online VideoCard */}
            <div className="video-caption pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-1 pb-[calc(5rem+env(safe-area-inset-bottom))] pl-3 pr-[90px] pt-16 md:pb-3 md:pr-3">
              <div className="flex min-w-0 max-w-[calc(100vw-90px)] items-center gap-1.5 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] md:max-w-full">
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditHandle();
                  }}
                  className="poster-handle pointer-events-auto min-w-0 truncate text-[15px] font-bold leading-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
                >
                  @{handle}
                </button>
                <span className="shrink-0 whitespace-nowrap text-[12px] font-medium leading-tight text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                  • {postedLabel}
                </span>
              </div>

              <div className="max-w-[calc(100vw-90px)] md:max-w-full">
                <p className="line-clamp-3 break-words text-sm leading-snug text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
                  {caption}
                </p>
                {note.trim() && (
                  <p className="mt-0.5 line-clamp-2 break-words text-xs leading-snug text-white/75 [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
                    {note.trim()}
                  </p>
                )}
              </div>

              <SoundBar
                title={`Original sound - @${handle}`}
                creatorUsername={handle}
                onOpenSound={onToggleMute}
              />
            </div>

            {/* Bottom Progress Scrubber */}
            <div
              onClick={seek}
              className="group/scrub absolute inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 h-3 cursor-pointer md:bottom-0"
            >
              <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/25 transition-all group-hover/scrub:h-1">
                <div ref={progressRef} className="h-full bg-white" style={{ width: "0%" }} />
              </div>
            </div>
          </div>
        </div>

        {/* Right-side vertical TikTok-style action rail */}
        <div className="absolute bottom-[calc(4.65rem+env(safe-area-inset-bottom))] right-2.5 z-20 flex flex-col items-center gap-3.5 md:static md:mb-10">
          <button
            type="button"
            onClick={onEditHandle}
            aria-label={`Edit @${handle}`}
            className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-primary font-display text-base uppercase text-primary-foreground shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
          >
            {handle[0] ?? "D"}
          </button>

          <RailButton
            label={liked ? "1" : "0"}
            ariaLabel={liked ? "Unlike video" : "Like video"}
            pressed={liked}
            activeClass="text-[#fe2c55]"
            onClick={(e) => {
              e.stopPropagation();
              setLikeBurstBtn(true);
              window.setTimeout(() => setLikeBurstBtn(false), 450);
              onToggleLike();
            }}
          >
            <Heart
              className={`h-8 w-8 [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))] ${
                liked ? "fill-[#fe2c55] text-[#fe2c55]" : "fill-white text-white"
              } ${liked && likeBurstBtn ? "heart-pop-btn" : ""}`}
            />
          </RailButton>

          <RailButton
            label={note.trim() ? "Note" : "Edit"}
            ariaLabel="Edit caption and notes"
            onClick={(e) => {
              e.stopPropagation();
              onOpenEditor();
            }}
          >
            <TikTokCommentIcon className="h-8 w-8 [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))]" />
          </RailButton>

          <RailButton
            label={saved ? "Saved" : ""}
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

          <RailButton
            label="Share"
            ariaLabel="Video options and share"
            onClick={(e) => {
              e.stopPropagation();
              setShowOptions(true);
            }}
          >
            <TikTokShareIcon className="h-8 w-8 text-white [filter:drop-shadow(0_2px_6px_rgba(0,0,0,0.45))]" />
          </RailButton>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMute();
            }}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            className="flex flex-col items-center bg-transparent p-0 focus-visible:outline-none"
          >
            <SoundDisc spinning={playing && !muted} muted={muted} />
            <span className="mt-0.5 block h-[13px] w-[72px] truncate text-center text-[10px] font-bold leading-[13px] text-white drop-shadow">
              {muted ? "Muted" : `${playbackRate === 1 ? "Sound" : `${playbackRate}x`}`}
            </span>
          </button>
        </div>
      </div>

      {/* Options / Share Bottom Sheet */}
      {showOptions &&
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
                aria-label="Close options"
                onClick={() => setShowOptions(false)}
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
                    onToggleMute();
                    setShowOptions(false);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  {muted ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                  <span>{muted ? "Unmute sound" : "Mute sound"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowOptions(false);
                    onOpenEditor();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Pencil className="h-5 w-5" />
                  <span>Edit caption &amp; notes</span>
                </button>

                <div className="px-3 py-2.5">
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

                <button
                  type="button"
                  onClick={onToggleAutoNext}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Check className={`h-5 w-5 ${autoNext ? "text-emerald-400" : "text-white/30"}`} />
                  <span>Auto-advance to next video</span>
                  <span className="ml-auto text-xs font-bold text-white/55">
                    {autoNext ? "On" : "Off"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleShareFile()}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold hover:bg-white/10"
                >
                  <Share2 className="h-5 w-5" />
                  <span>Share video file</span>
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
                    setShowOptions(false);
                    onRemove();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] font-semibold text-[#FE2C55] hover:bg-[#FE2C55]/10"
                >
                  <Trash2 className="h-5 w-5" />
                  <span>Remove from library</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowOptions(false)}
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
