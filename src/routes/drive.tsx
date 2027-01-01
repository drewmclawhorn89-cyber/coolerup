import { createFileRoute, Link } from "@tanstack/react-router";
import type { User } from "firebase/auth";
import {
  ArrowLeft,
  Clock,
  Download,
  ExternalLink,
  FileAudio,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  LogOut,
  Pencil,
  Presentation,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  describeDriveActivity,
  downloadDriveFileBlob,
  DriveAuthError,
  driveFileCategory,
  type DriveAboutInfo,
  type DriveActivityItem,
  type DriveFileItem,
  type DriveFilter,
  createDriveFolder,
  deleteDriveFileForever,
  fetchDriveAbout,
  FOLDER_MIME_TYPE,
  formatDriveBytes,
  initDriveAuth,
  listDriveActivity,
  listDriveFiles,
  renameDriveFile,
  setDriveFileStarred,
  setDriveFileTrashed,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  uploadDriveFile,
} from "@/lib/googleDrive";
import { publicUrl } from "@/lib/siteIdentity";

export const Route = createFileRoute("/drive")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Google Drive — Coolerup" },
      {
        name: "description",
        content: "Connect your Google Drive to browse, search, upload, and manage your files.",
      },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Google Drive — Coolerup" },
      {
        property: "og:description",
        content: "Browse, upload, and organize your Google Drive files inside Coolerup.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: publicUrl("/drive") }],
  }),
  component: DrivePage,
});

type FolderCrumb = { id: string; name: string };

type PendingMutation =
  | { kind: "rename"; file: DriveFileItem; nextName: string }
  | { kind: "trash"; file: DriveFileItem }
  | { kind: "restore"; file: DriveFileItem }
  | { kind: "delete"; file: DriveFileItem };

type PreviewState = {
  file: DriveFileItem;
  url: string;
  textContent?: string;
};

function FileTypeIcon({ mimeType }: { mimeType: string }) {
  const kind = driveFileCategory(mimeType);
  switch (kind) {
    case "folder":
      return <Folder className="size-5 text-amber-400" />;
    case "video":
      return <Film className="size-5 text-rose-400" />;
    case "image":
      return <ImageIcon className="size-5 text-sky-400" />;
    case "audio":
      return <FileAudio className="size-5 text-violet-400" />;
    case "doc":
      return <FileText className="size-5 text-blue-400" />;
    case "sheet":
      return <FileSpreadsheet className="size-5 text-emerald-400" />;
    case "slide":
      return <Presentation className="size-5 text-orange-400" />;
    default:
      return <FileText className="size-5 text-muted-foreground" />;
  }
}

function GoogleSignInButton({
  onClick,
  disabled,
  loading,
}: {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-11 items-center justify-center gap-3 rounded-full border border-[#747775] bg-white px-5 text-sm font-medium text-[#1f1f1f] shadow-sm transition hover:bg-[#f8f9fa] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <svg aria-hidden="true" className="size-5 shrink-0" viewBox="0 0 48 48">
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
      <span>{loading ? "Connecting Google Drive…" : "Sign in with Google"}</span>
    </button>
  );
}

function DrivePage() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [about, setAbout] = useState<DriveAboutInfo | null>(null);
  const [filter, setFilter] = useState<DriveFilter>("all");
  const [showActivity, setShowActivity] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState<FolderCrumb[]>([{ id: "root", name: "My Drive" }]);
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [activities, setActivities] = useState<DriveActivityItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renameTarget, setRenameTarget] = useState<DriveFileItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [pendingMutation, setPendingMutation] = useState<PendingMutation | null>(null);
  const [mutating, setMutating] = useState(false);

  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currentFolderId = breadcrumbs[breadcrumbs.length - 1]?.id ?? "root";

  const handleDriveAuthFailure = useCallback((err: unknown): boolean => {
    if (err instanceof DriveAuthError) {
      setToken(null);
      setNeedsAuth(true);
      setAuthNotice(err.message);
      return true;
    }
    return false;
  }, []);

  const loadDriveContent = useCallback(
    async (
      activeToken: string,
      opts: {
        append?: boolean;
        pageToken?: string;
        folderId?: string;
        nextFilter?: DriveFilter;
        search?: string;
        activityMode?: boolean;
      } = {},
    ) => {
      const activityMode = opts.activityMode ?? showActivity;
      const append = opts.append ?? false;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setFetchError(null);
      }
      try {
        if (activityMode) {
          const data = await listDriveActivity(activeToken, opts.pageToken);
          setActivities((prev) => (append ? [...prev, ...data.activities] : data.activities));
          setNextPageToken(data.nextPageToken);
        } else {
          const data = await listDriveFiles(activeToken, {
            folderId: opts.folderId ?? currentFolderId,
            filter: opts.nextFilter ?? filter,
            searchQuery: opts.search ?? appliedSearch,
            ...(opts.pageToken ? { pageToken: opts.pageToken } : {}),
          });
          setFiles((prev) => (append ? [...prev, ...(data.files ?? [])] : (data.files ?? [])));
          setNextPageToken(data.nextPageToken);
        }
      } catch (err) {
        if (handleDriveAuthFailure(err)) return;
        setFetchError(err instanceof Error ? err.message : "Could not load Google Drive items.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [appliedSearch, currentFolderId, filter, handleDriveAuthFailure, showActivity],
  );

  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!token || needsAuth) return;
    void fetchDriveAbout(token)
      .then((info) => setAbout(info))
      .catch((err) => {
        handleDriveAuthFailure(err);
      });
  }, [handleDriveAuthFailure, needsAuth, token]);

  useEffect(() => {
    if (!token || needsAuth) return;
    void loadDriveContent(token);
  }, [loadDriveContent, needsAuth, token]);

  useEffect(() => {
    return () => {
      if (preview?.url) {
        URL.revokeObjectURL(preview.url);
      }
    };
  }, [preview]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await signInWithGoogleDrive();
      setUser(result.user);
      setToken(result.accessToken);
      setNeedsAuth(false);
    } catch (err) {
      console.error("Google Drive sign-in error:", err);
      setAuthNotice("Sign-in was cancelled or blocked. Please allow pop-ups and try again.");
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await signOutGoogleDrive();
    setUser(null);
    setToken(null);
    setAbout(null);
    setFiles([]);
    setActivities([]);
    setNeedsAuth(true);
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setShowActivity(false);
    setAppliedSearch(searchInput.trim());
  };

  const handleUploadSelected = async (selectedFiles: FileList | null) => {
    if (!token || !selectedFiles || selectedFiles.length === 0) return;
    setUploading(true);
    try {
      for (const item of Array.from(selectedFiles)) {
        await uploadDriveFile(token, item, filter === "all" ? currentFolderId : "root");
      }
      toast.success(
        selectedFiles.length === 1
          ? `Uploaded "${selectedFiles[0]?.name ?? "file"}" to Google Drive`
          : `Uploaded ${selectedFiles.length} files to Google Drive`,
      );
      await loadDriveContent(token);
    } catch (err) {
      if (!handleDriveAuthFailure(err)) {
        toast.error(err instanceof Error ? err.message : "Failed to upload to Google Drive.");
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleCreateFolder = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !newFolderName.trim()) return;
    setMutating(true);
    try {
      await createDriveFolder(token, newFolderName, filter === "all" ? currentFolderId : "root");
      toast.success(`Created folder "${newFolderName.trim()}"`);
      setNewFolderName("");
      setNewFolderOpen(false);
      await loadDriveContent(token);
    } catch (err) {
      if (!handleDriveAuthFailure(err)) {
        toast.error(err instanceof Error ? err.message : "Failed to create folder.");
      }
    } finally {
      setMutating(false);
    }
  };

  const handleToggleStar = async (file: DriveFileItem) => {
    if (!token) return;
    try {
      const next = !file.starred;
      await setDriveFileStarred(token, file.id, next);
      setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, starred: next } : f)));
      toast.success(next ? `Starred "${file.name}"` : `Removed star from "${file.name}"`);
    } catch (err) {
      if (!handleDriveAuthFailure(err)) {
        toast.error(err instanceof Error ? err.message : "Could not update star status.");
      }
    }
  };

  const handleDownload = async (file: DriveFileItem) => {
    if (!token) return;
    if (file.mimeType.startsWith("application/vnd.google-apps.")) {
      toast.info("Open Google Docs, Sheets, or Slides directly in Drive to export.");
      return;
    }
    try {
      const blob = await downloadDriveFileBlob(token, file.id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      if (!handleDriveAuthFailure(err)) {
        toast.error(err instanceof Error ? err.message : "Failed to download file.");
      }
    }
  };

  const handleOpenItem = async (file: DriveFileItem) => {
    if (file.mimeType === FOLDER_MIME_TYPE) {
      setShowActivity(false);
      setFilter("all");
      setAppliedSearch("");
      setSearchInput("");
      setBreadcrumbs((prev) => [...prev, { id: file.id, name: file.name }]);
      return;
    }
    const kind = driveFileCategory(file.mimeType);
    if (!token) return;
    if (
      kind === "image" ||
      kind === "video" ||
      kind === "audio" ||
      file.mimeType.startsWith("text/")
    ) {
      setPreviewLoadingId(file.id);
      try {
        const blob = await downloadDriveFileBlob(token, file.id);
        const url = URL.createObjectURL(blob);
        const textContent = file.mimeType.startsWith("text/") ? await blob.text() : undefined;
        setPreview({
          file,
          url,
          ...(textContent !== undefined ? { textContent } : {}),
        });
      } catch (err) {
        if (!handleDriveAuthFailure(err)) {
          toast.error(err instanceof Error ? err.message : "Could not preview file.");
        }
      } finally {
        setPreviewLoadingId(null);
      }
      return;
    }
    await handleDownload(file);
  };

  const confirmMutation = async () => {
    if (!token || !pendingMutation) return;
    setMutating(true);
    try {
      if (pendingMutation.kind === "rename") {
        const updated = await renameDriveFile(
          token,
          pendingMutation.file.id,
          pendingMutation.nextName,
        );
        setFiles((prev) =>
          prev.map((item) =>
            item.id === pendingMutation.file.id ? { ...item, name: updated.name } : item,
          ),
        );
        toast.success(`Renamed to "${updated.name}"`);
      } else if (pendingMutation.kind === "trash") {
        await setDriveFileTrashed(token, pendingMutation.file.id, true);
        setFiles((prev) => prev.filter((item) => item.id !== pendingMutation.file.id));
        toast.success(`Moved "${pendingMutation.file.name}" to Trash`);
      } else if (pendingMutation.kind === "restore") {
        await setDriveFileTrashed(token, pendingMutation.file.id, false);
        setFiles((prev) => prev.filter((item) => item.id !== pendingMutation.file.id));
        toast.success(`Restored "${pendingMutation.file.name}"`);
      } else if (pendingMutation.kind === "delete") {
        await deleteDriveFileForever(token, pendingMutation.file.id);
        setFiles((prev) => prev.filter((item) => item.id !== pendingMutation.file.id));
        toast.success(`Permanently deleted "${pendingMutation.file.name}"`);
      }
      setPendingMutation(null);
    } catch (err) {
      if (!handleDriveAuthFailure(err)) {
        toast.error(err instanceof Error ? err.message : "Could not update Google Drive item.");
      }
    } finally {
      setMutating(false);
    }
  };

  const usageBytes = Number(about?.storageQuota?.usage ?? 0);
  const limitBytes = Number(about?.storageQuota?.limit ?? 0);
  const usagePct = limitBytes > 0 ? Math.min(100, Math.round((usageBytes / limitBytes) * 100)) : 0;

  if (isCheckingAuth) {
    return (
      <main className="flex h-dvh flex-col items-center justify-center bg-background text-foreground">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
        <p className="mt-3 text-sm text-muted-foreground">Checking Google Drive connection…</p>
      </main>
    );
  }

  if (needsAuth) {
    return (
      <main className="flex h-dvh flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)] text-foreground">
        <header className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              aria-label="Back to Coolerup"
              className="flex size-10 items-center justify-center rounded-full border border-border"
            >
              <ArrowLeft className="size-5" />
            </Link>
            <div>
              <h1 className="text-xl font-bold">
                Google Drive
                <span className="ml-2 text-xs font-normal text-muted-foreground">coolerup.</span>
              </h1>
              <p className="text-xs text-muted-foreground">Your files, videos, and folders</p>
            </div>
          </div>
        </header>

        <div className="flex flex-1 items-center justify-center overflow-y-auto px-4 py-8">
          <section className="w-full max-w-md rounded-3xl border border-border bg-card p-6 text-center shadow-xl">
            <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-white/10">
              <HardDrive className="size-7 text-sky-400" />
            </div>
            <h2 className="mt-4 font-display text-2xl font-bold">Connect Google Drive</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Sign in with Google to browse your Drive folders, search files, preview videos and
              photos, upload media from your device, and organize your library with your permission.
            </p>
            {authNotice && (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
              >
                {authNotice}
              </p>
            )}
            <div className="mt-6 flex justify-center">
              <GoogleSignInButton
                onClick={() => void handleLogin()}
                disabled={isLoggingIn}
                loading={isLoggingIn}
              />
            </div>
          </section>
        </div>

        <nav
          aria-label="Drive navigation"
          className="mobile-bottom-nav grid shrink-0 grid-cols-2 border-t border-border md:hidden"
        >
          <Link
            to="/"
            className="flex h-14 items-center justify-center gap-2 text-sm text-muted-foreground"
          >
            <ArrowLeft className="size-5" />
            Back to feed
          </Link>
          <span
            aria-current="page"
            className="flex h-14 items-center justify-center gap-2 text-sm font-semibold"
          >
            <HardDrive className="size-5" />
            Drive
          </span>
        </nav>
      </main>
    );
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)] text-foreground">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/"
            aria-label="Back to Coolerup"
            className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold">
              Google Drive
              <span className="ml-2 text-xs font-normal text-muted-foreground">coolerup.</span>
            </h1>
            <p className="truncate text-xs text-muted-foreground">
              {about?.user?.emailAddress ?? user?.email ?? "Connected"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => void handleUploadSelected(e.target.files)}
          />
          <Button
            type="button"
            size="sm"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-full"
          >
            {uploading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
            Upload
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setNewFolderOpen(true)}
            className="rounded-full"
          >
            <FolderPlus className="size-4" />
            <span className="hidden sm:inline">New folder</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Refresh Drive"
            onClick={() => token && void loadDriveContent(token)}
            className="rounded-full"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Sign out of Google Drive"
            onClick={() => void handleLogout()}
            className="rounded-full"
          >
            <LogOut className="size-4" />
          </Button>
        </div>
      </header>

      <div className="shrink-0 space-y-3 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={handleSearchSubmit}
            className="flex min-w-[200px] flex-1 items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search files and folders in Drive…"
                aria-label="Search Google Drive"
                className="pl-9 pr-8"
              />
              {searchInput && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchInput("");
                    setAppliedSearch("");
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <Button type="submit" variant="secondary" size="sm" className="rounded-full">
              Search
            </Button>
          </form>

          {about?.storageQuota?.usage && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>
                {formatDriveBytes(about.storageQuota.usage)}
                {about.storageQuota.limit
                  ? ` of ${formatDriveBytes(about.storageQuota.limit)}`
                  : " used"}
              </span>
              {limitBytes > 0 && (
                <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full bg-sky-400" style={{ width: `${usagePct}%` }} />
                </div>
              )}
            </div>
          )}
        </div>

        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              ["all", "My Drive"],
              ["folders", "Folders"],
              ["media", "Videos & Media"],
              ["starred", "Starred"],
              ["shared", "Shared with me"],
              ["trash", "Trash"],
            ] as const
          ).map(([id, label]) => {
            const active = !showActivity && filter === id;
            return (
              <Button
                key={id}
                type="button"
                variant={active ? "default" : "ghost"}
                size="sm"
                onClick={() => {
                  setShowActivity(false);
                  setFilter(id);
                  if (id !== "all") {
                    setBreadcrumbs([{ id: "root", name: "My Drive" }]);
                  }
                }}
                className="shrink-0 rounded-full text-xs"
              >
                {label}
              </Button>
            );
          })}
          <Button
            type="button"
            variant={showActivity ? "default" : "ghost"}
            size="sm"
            onClick={() => setShowActivity(true)}
            className="shrink-0 rounded-full text-xs"
          >
            <Clock className="size-3.5" />
            Activity
          </Button>
        </div>

        {!showActivity && filter === "all" && !appliedSearch && breadcrumbs.length > 1 && (
          <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1 text-xs">
            {breadcrumbs.map((crumb, index) => (
              <span key={crumb.id} className="flex items-center gap-1">
                {index > 0 && <span className="text-muted-foreground">/</span>}
                <button
                  type="button"
                  onClick={() => setBreadcrumbs((prev) => prev.slice(0, index + 1))}
                  className={
                    index === breadcrumbs.length - 1
                      ? "font-semibold text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }
                >
                  {crumb.name}
                </button>
              </span>
            ))}
          </nav>
        )}
      </div>

      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {fetchError && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
          >
            <span>{fetchError}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => token && void loadDriveContent(token)}
            >
              Retry
            </Button>
          </div>
        )}

        {loading ? (
          <div className="space-y-2" aria-label="Loading Google Drive items">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-16 animate-pulse rounded-2xl border border-border bg-white/[0.04]"
              />
            ))}
          </div>
        ) : showActivity ? (
          activities.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
              No recent Google Drive activity found.
            </div>
          ) : (
            <div className="space-y-2">
              {activities.map((act, idx) => {
                const info = describeDriveActivity(act);
                return (
                  <div
                    key={`${act.timestamp ?? idx}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {info.action}: {info.targetTitle}
                      </p>
                      <p className="text-xs text-muted-foreground">{info.when}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : files.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center">
            <HardDrive className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold">
              {appliedSearch ? `No files match "${appliedSearch}"` : "No files in this view"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {appliedSearch
                ? "Try a different search term or clear your filter."
                : "Upload a file or create a folder to get started."}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {files.map((file) => {
              const isFolder = file.mimeType === FOLDER_MIME_TYPE;
              const isPreviewing = previewLoadingId === file.id;
              return (
                <div
                  key={file.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-3.5 py-2.5 transition hover:border-white/25"
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenItem(file)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.06]">
                      {isPreviewing ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <FileTypeIcon mimeType={file.mimeType} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{file.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {isFolder ? "Folder" : formatDriveBytes(file.size)}
                        {file.modifiedTime
                          ? ` · Updated ${new Date(file.modifiedTime).toLocaleDateString()}`
                          : ""}
                      </p>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {filter !== "trash" && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={file.starred ? `Unstar ${file.name}` : `Star ${file.name}`}
                          onClick={() => void handleToggleStar(file)}
                        >
                          <Star
                            className={`size-4 ${file.starred ? "fill-amber-400 text-amber-400" : ""}`}
                          />
                        </Button>
                        {!isFolder && !file.mimeType.startsWith("application/vnd.google-apps.") && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Download ${file.name}`}
                            onClick={() => void handleDownload(file)}
                          >
                            <Download className="size-4" />
                          </Button>
                        )}
                        {file.webViewLink && (
                          <a
                            href={file.webViewLink}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${file.name} in Google Drive`}
                            className="inline-flex size-9 items-center justify-center rounded-md text-foreground hover:bg-white/10"
                          >
                            <ExternalLink className="size-4" />
                          </a>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Rename ${file.name}`}
                          onClick={() => {
                            setRenameTarget(file);
                            setRenameValue(file.name);
                          }}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Move ${file.name} to trash`}
                          onClick={() => setPendingMutation({ kind: "trash", file })}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </>
                    )}
                    {filter === "trash" && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Restore ${file.name}`}
                          onClick={() => setPendingMutation({ kind: "restore", file })}
                        >
                          <RotateCcw className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${file.name} forever`}
                          onClick={() => setPendingMutation({ kind: "delete", file })}
                        >
                          <Trash2 className="size-4 text-red-400" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {nextPageToken && !loading && (
          <div className="mt-4 flex justify-center">
            <Button
              type="button"
              variant="outline"
              disabled={loadingMore}
              onClick={() =>
                token && void loadDriveContent(token, { append: true, pageToken: nextPageToken })
              }
            >
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
      </div>

      <nav
        aria-label="Drive navigation"
        className="mobile-bottom-nav grid shrink-0 grid-cols-2 border-t border-border md:hidden"
      >
        <Link
          to="/"
          className="flex h-14 items-center justify-center gap-2 text-sm text-muted-foreground"
        >
          <ArrowLeft className="size-5" />
          Back to feed
        </Link>
        <span
          aria-current="page"
          className="flex h-14 items-center justify-center gap-2 text-sm font-semibold"
        >
          <HardDrive className="size-5" />
          Drive
        </span>
      </nav>

      <Dialog open={newFolderOpen} onOpenChange={setNewFolderOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Google Drive folder</DialogTitle>
            <DialogDescription>
              Create a new folder in{" "}
              {filter === "all" ? breadcrumbs[breadcrumbs.length - 1]?.name : "My Drive"}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateFolder(e)} className="space-y-4">
            <Input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name"
              autoFocus
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setNewFolderOpen(false)}
                disabled={mutating}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={mutating || !newFolderName.trim()}>
                {mutating ? "Creating…" : "Create folder"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!renameTarget} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename file</DialogTitle>
            <DialogDescription>
              Enter a new name for &ldquo;{renameTarget?.name}&rdquo;. You will be asked to confirm
              before Google Drive updates it.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!renameTarget || !renameValue.trim()) return;
              setPendingMutation({
                kind: "rename",
                file: renameTarget,
                nextName: renameValue.trim(),
              });
              setRenameTarget(null);
            }}
            className="space-y-4"
          >
            <Input
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="New file name"
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenameTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!renameValue.trim() || renameValue.trim() === renameTarget?.name}
              >
                Continue
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!pendingMutation} onOpenChange={(open) => !open && setPendingMutation(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingMutation?.kind === "rename"
                ? "Confirm rename in Google Drive"
                : pendingMutation?.kind === "trash"
                  ? "Move to Google Drive Trash?"
                  : pendingMutation?.kind === "restore"
                    ? "Restore from Google Drive Trash?"
                    : "Permanently delete from Google Drive?"}
            </DialogTitle>
            <DialogDescription>
              {pendingMutation?.kind === "rename" &&
                `Rename "${pendingMutation.file.name}" to "${pendingMutation.nextName}" in your Google Drive?`}
              {pendingMutation?.kind === "trash" &&
                `Move "${pendingMutation.file.name}" to Trash in your Google Drive?`}
              {pendingMutation?.kind === "restore" &&
                `Restore "${pendingMutation.file.name}" from Trash back into your Google Drive?`}
              {pendingMutation?.kind === "delete" &&
                `Are you sure you want to permanently delete "${pendingMutation.file.name}"? This action cannot be undone.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={mutating}
              onClick={() => setPendingMutation(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={
                pendingMutation?.kind === "delete" || pendingMutation?.kind === "trash"
                  ? "destructive"
                  : "default"
              }
              disabled={mutating}
              onClick={() => void confirmMutation()}
            >
              {mutating ? "Updating…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="truncate">{preview?.file.name}</DialogTitle>
            <DialogDescription>
              {preview ? formatDriveBytes(preview.file.size) : ""}
            </DialogDescription>
          </DialogHeader>
          {preview && (
            <div className="max-h-[70vh] overflow-auto rounded-xl bg-black/40 p-2">
              {preview.file.mimeType.startsWith("image/") && (
                <img
                  src={preview.url}
                  alt={preview.file.name}
                  className="mx-auto max-h-[62vh] rounded-lg object-contain"
                />
              )}
              {preview.file.mimeType.startsWith("video/") && (
                <video
                  src={preview.url}
                  controls
                  className="mx-auto max-h-[62vh] w-full rounded-lg"
                />
              )}
              {preview.file.mimeType.startsWith("audio/") && (
                <audio src={preview.url} controls className="w-full" />
              )}
              {preview.textContent !== undefined && (
                <pre className="whitespace-pre-wrap break-words p-3 text-xs text-foreground">
                  {preview.textContent}
                </pre>
              )}
            </div>
          )}
          <DialogFooter>
            {preview && (
              <Button type="button" onClick={() => void handleDownload(preview.file)}>
                <Download className="size-4" />
                Download
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
