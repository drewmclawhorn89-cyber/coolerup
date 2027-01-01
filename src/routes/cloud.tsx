import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Archive,
  ArrowLeft,
  Bookmark,
  Cloud,
  ExternalLink,
  FileText,
  HardDrive,
  Loader2,
  LogOut,
  Pencil,
  Pin,
  Plus,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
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
import { useOptionalFirebase } from "@/components/FirebaseProvider";
import {
  archiveCloudNote,
  BLUEPRINT_LIMITS,
  type BookmarkSource,
  type CloudBookmarkRecord,
  type CloudNoteRecord,
  createCloudBookmark,
  createCloudNote,
  deleteCloudBookmark,
  deleteCloudNote,
  ensureUserWorkspaceDocs,
  type NoteStatus,
  sanitizeNoteTags,
  subscribeToCloudBookmarks,
  subscribeToCloudNotes,
  toggleCloudBookmarkPinned,
  updateCloudNote,
} from "@/lib/cloudSync";
import { publicUrl } from "@/lib/siteIdentity";

export const Route = createFileRoute("/cloud")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Cloud Sync — Coolerup" },
      {
        name: "description",
        content: "Sync creator notes, checklists, and saved Drive bookmarks across your devices.",
      },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Cloud Sync — Coolerup" },
      {
        property: "og:description",
        content: "Sync creator notes, checklists, and saved Drive bookmarks across your devices.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: publicUrl("/cloud") }],
  }),
  component: CloudWorkspacePage,
});

type PendingDelete =
  | { kind: "note"; item: CloudNoteRecord }
  | { kind: "archive"; item: CloudNoteRecord }
  | { kind: "bookmark"; item: CloudBookmarkRecord };

function CloudGoogleButton({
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
      <span>{loading ? "Signing in…" : "Sign in with Google"}</span>
    </button>
  );
}

function CloudWorkspacePage() {
  const firebase = useOptionalFirebase();
  const user = firebase?.user ?? null;
  const authReady = firebase?.authReady ?? false;
  const signingIn = firebase?.signingIn ?? false;

  const [tab, setTab] = useState<"notes" | "bookmarks">("notes");
  const [notes, setNotes] = useState<CloudNoteRecord[]>([]);
  const [bookmarks, setBookmarks] = useState<CloudBookmarkRecord[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);

  const [noteDialogOpen, setNoteDialogOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<CloudNoteRecord | null>(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteStatus, setNoteStatus] = useState<NoteStatus>("draft");
  const [noteTagsInput, setNoteTagsInput] = useState("");

  const [bookmarkDialogOpen, setBookmarkDialogOpen] = useState(false);
  const [bmTitle, setBmTitle] = useState("");
  const [bmUrl, setBmUrl] = useState("");
  const [bmNote, setBmNote] = useState("");
  const [bmSource, setBmSource] = useState<BookmarkSource>("drive");

  const [saving, setSaving] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingDelete | null>(null);

  useEffect(() => {
    if (!authReady || !user) {
      setNotes([]);
      setBookmarks([]);
      setWorkspaceReady(false);
      return;
    }

    let active = true;
    let unsubNotes: (() => void) | null = null;
    let unsubBookmarks: (() => void) | null = null;

    setSyncError(null);
    void ensureUserWorkspaceDocs(user)
      .then(() => {
        if (!active) return;
        setWorkspaceReady(true);
        unsubNotes = subscribeToCloudNotes(
          user.uid,
          (items) => {
            if (active) setNotes(items);
          },
          (err) => {
            if (active) setSyncError(err.message);
          },
        );
        unsubBookmarks = subscribeToCloudBookmarks(
          user.uid,
          (items) => {
            if (active) setBookmarks(items);
          },
          (err) => {
            if (active) setSyncError(err.message);
          },
        );
      })
      .catch((err) => {
        if (active) {
          setSyncError(err instanceof Error ? err.message : "Could not initialize cloud sync.");
        }
      });

    return () => {
      active = false;
      unsubNotes?.();
      unsubBookmarks?.();
    };
  }, [authReady, user]);

  const sortedBookmarks = useMemo(
    () => [...bookmarks].sort((a, b) => Number(b.pinned) - Number(a.pinned)),
    [bookmarks],
  );

  const openCreateNote = () => {
    setEditingNote(null);
    setNoteTitle("");
    setNoteBody("");
    setNoteStatus("draft");
    setNoteTagsInput("");
    setNoteDialogOpen(true);
  };

  const openEditNote = (note: CloudNoteRecord) => {
    setEditingNote(note);
    setNoteTitle(note.title);
    setNoteBody(note.body);
    setNoteStatus(note.status);
    setNoteTagsInput(note.tags.join(", "));
    setNoteDialogOpen(true);
  };

  const handleSaveNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    try {
      const tags = sanitizeNoteTags(noteTagsInput);
      if (editingNote) {
        await updateCloudNote(user.uid, editingNote.id, {
          title: noteTitle,
          body: noteBody,
          status: noteStatus,
          tags,
        });
        toast.success("Note updated");
      } else {
        await createCloudNote(user.uid, {
          title: noteTitle,
          body: noteBody,
          status: noteStatus,
          tags,
        });
        toast.success("Note saved to cloud");
      }
      setNoteDialogOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save note.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBookmark = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    try {
      await createCloudBookmark(user.uid, {
        title: bmTitle,
        url: bmUrl,
        note: bmNote,
        source: bmSource,
        pinned: false,
      });
      toast.success("Bookmark saved to cloud");
      setBmTitle("");
      setBmUrl("");
      setBmNote("");
      setBookmarkDialogOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save bookmark.");
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePin = async (bm: CloudBookmarkRecord) => {
    if (!user) return;
    try {
      await toggleCloudBookmarkPinned(user.uid, bm.id, !bm.pinned);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update pin state.");
    }
  };

  const confirmPendingAction = async () => {
    if (!user || !pendingAction) return;
    setSaving(true);
    try {
      if (pendingAction.kind === "note") {
        await deleteCloudNote(user.uid, pendingAction.item.id);
        toast.success("Deleted note");
      } else if (pendingAction.kind === "archive") {
        await archiveCloudNote(user.uid, pendingAction.item.id);
        toast.success("Archived note");
      } else {
        await deleteCloudBookmark(user.uid, pendingAction.item.id);
        toast.success("Deleted bookmark");
      }
      setPendingAction(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not complete action.");
    } finally {
      setSaving(false);
    }
  };

  if (!authReady) {
    return (
      <main className="flex h-dvh flex-col items-center justify-center bg-background text-foreground">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
        <p className="mt-3 text-sm text-muted-foreground">Loading Cloud Sync…</p>
      </main>
    );
  }

  if (!user) {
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
                Cloud Sync
                <span className="ml-2 text-xs font-normal text-muted-foreground">coolerup.</span>
              </h1>
              <p className="text-xs text-muted-foreground">Creator notes &amp; saved bookmarks</p>
            </div>
          </div>
        </header>

        <div className="flex flex-1 items-center justify-center overflow-y-auto px-4 py-8">
          <section className="w-full max-w-md rounded-3xl border border-border bg-card p-6 text-center shadow-xl">
            <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-white/10">
              <Cloud className="size-7 text-sky-400" />
            </div>
            <h2 className="mt-4 font-display text-2xl font-bold">Sync across your devices</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Sign in with Google to keep your video script notes, checklists, and Google Drive
              bookmarks synced securely to your personal cloud workspace.
            </p>
            <div className="mt-6 flex justify-center">
              <CloudGoogleButton
                onClick={() => {
                  if (firebase) {
                    void firebase.signInWithGoogle().catch(() => {
                      toast.error("Google sign-in was cancelled or blocked.");
                    });
                  }
                }}
                disabled={signingIn || !firebase}
                loading={signingIn}
              />
            </div>
          </section>
        </div>

        <nav
          aria-label="Cloud navigation"
          className="mobile-bottom-nav grid shrink-0 grid-cols-3 border-t border-border md:hidden"
        >
          <Link
            to="/"
            className="flex h-14 items-center justify-center gap-1.5 text-sm text-muted-foreground"
          >
            <ArrowLeft className="size-4" />
            Feed
          </Link>
          <Link
            to="/drive"
            className="flex h-14 items-center justify-center gap-1.5 text-sm text-muted-foreground"
          >
            <HardDrive className="size-4" />
            Drive
          </Link>
          <span
            aria-current="page"
            className="flex h-14 items-center justify-center gap-1.5 text-sm font-semibold"
          >
            <Cloud className="size-4" />
            Cloud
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
              Cloud Sync
              <span className="ml-2 text-xs font-normal text-muted-foreground">coolerup.</span>
            </h1>
            <p className="truncate text-xs text-muted-foreground">
              {user.displayName ?? user.email ?? "Signed in"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => (tab === "notes" ? openCreateNote() : setBookmarkDialogOpen(true))}
            className="rounded-full"
          >
            <Plus className="size-4" />
            {tab === "notes" ? "New note" : "Add bookmark"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Sign out of Cloud Sync"
            onClick={() => {
              if (firebase) void firebase.signOutFirebase();
            }}
            className="rounded-full"
          >
            <LogOut className="size-4" />
          </Button>
        </div>
      </header>

      <div className="shrink-0 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={tab === "notes" ? "default" : "ghost"}
            size="sm"
            onClick={() => setTab("notes")}
            className="rounded-full text-xs"
          >
            <FileText className="size-3.5" />
            Notes ({notes.length})
          </Button>
          <Button
            type="button"
            variant={tab === "bookmarks" ? "default" : "ghost"}
            size="sm"
            onClick={() => setTab("bookmarks")}
            className="rounded-full text-xs"
          >
            <Bookmark className="size-3.5" />
            Bookmarks ({bookmarks.length})
          </Button>
        </div>
      </div>

      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {syncError && (
          <div
            role="alert"
            className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            {syncError}
          </div>
        )}

        {!workspaceReady ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : tab === "notes" ? (
          notes.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-8 text-center">
              <FileText className="mx-auto size-8 text-muted-foreground" />
              <p className="mt-3 text-sm font-semibold">No cloud notes yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Save scripts, shoot checklists, or captions to sync across your devices.
              </p>
              <Button
                type="button"
                size="sm"
                onClick={openCreateNote}
                className="mt-4 rounded-full"
              >
                <Plus className="size-4" />
                Create first note
              </Button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {notes.map((note) => {
                const isArchived = note.status === "archived";
                return (
                  <article
                    key={note.id}
                    className="rounded-2xl border border-border bg-card p-4 transition hover:border-white/25"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-sm font-bold">{note.title}</h2>
                          <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/75">
                            {note.status}
                          </span>
                        </div>
                        {note.body && (
                          <p className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
                            {note.body}
                          </p>
                        )}
                        {note.tags.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {note.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] text-white/70"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {!isArchived && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`Edit ${note.title}`}
                              onClick={() => openEditNote(note)}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`Archive ${note.title}`}
                              onClick={() => setPendingAction({ kind: "archive", item: note })}
                            >
                              <Archive className="size-4" />
                            </Button>
                          </>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${note.title}`}
                          onClick={() => setPendingAction({ kind: "note", item: note })}
                        >
                          <Trash2 className="size-4 text-red-400" />
                        </Button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : sortedBookmarks.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center">
            <Bookmark className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold">No saved bookmarks yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Save Google Drive links, reference reels, or creator resources in one place.
            </p>
            <Button
              type="button"
              size="sm"
              onClick={() => setBookmarkDialogOpen(true)}
              className="mt-4 rounded-full"
            >
              <Plus className="size-4" />
              Add bookmark
            </Button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {sortedBookmarks.map((bm) => (
              <div
                key={bm.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase text-white/75">
                      {bm.source}
                    </span>
                    <p className="truncate text-sm font-bold">{bm.title}</p>
                  </div>
                  <a
                    href={bm.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-xs text-sky-400 hover:underline"
                  >
                    <span className="truncate">{bm.url}</span>
                    <ExternalLink className="size-3 shrink-0" />
                  </a>
                  {bm.note && <p className="mt-1 text-xs text-muted-foreground">{bm.note}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={bm.pinned ? `Unpin ${bm.title}` : `Pin ${bm.title}`}
                    onClick={() => void handleTogglePin(bm)}
                  >
                    <Pin className={`size-4 ${bm.pinned ? "fill-amber-400 text-amber-400" : ""}`} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${bm.title}`}
                    onClick={() => setPendingAction({ kind: "bookmark", item: bm })}
                  >
                    <Trash2 className="size-4 text-red-400" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <nav
        aria-label="Cloud navigation"
        className="mobile-bottom-nav grid shrink-0 grid-cols-3 border-t border-border md:hidden"
      >
        <Link
          to="/"
          className="flex h-14 items-center justify-center gap-1.5 text-sm text-muted-foreground"
        >
          <ArrowLeft className="size-4" />
          Feed
        </Link>
        <Link
          to="/drive"
          className="flex h-14 items-center justify-center gap-1.5 text-sm text-muted-foreground"
        >
          <HardDrive className="size-4" />
          Drive
        </Link>
        <span
          aria-current="page"
          className="flex h-14 items-center justify-center gap-1.5 text-sm font-semibold"
        >
          <Cloud className="size-4" />
          Cloud
        </span>
      </nav>

      <Dialog open={noteDialogOpen} onOpenChange={setNoteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingNote ? "Edit cloud note" : "New cloud note"}</DialogTitle>
            <DialogDescription>
              Title max {BLUEPRINT_LIMITS.NOTE_TITLE_MAX} chars; body max{" "}
              {BLUEPRINT_LIMITS.NOTE_BODY_MAX} chars.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveNote(e)} className="space-y-3">
            <Input
              value={noteTitle}
              maxLength={BLUEPRINT_LIMITS.NOTE_TITLE_MAX}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Note title"
              required
            />
            <textarea
              value={noteBody}
              maxLength={BLUEPRINT_LIMITS.NOTE_BODY_MAX}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Write ideas, captions, or shot list…"
              rows={4}
              className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={noteStatus}
                onChange={(e) => setNoteStatus(e.target.value as NoteStatus)}
                aria-label="Note status"
                className="h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              >
                <option value="draft">Draft</option>
                <option value="ready">Ready</option>
                <option value="archived">Archived (locked)</option>
              </select>
              <Input
                value={noteTagsInput}
                onChange={(e) => setNoteTagsInput(e.target.value)}
                placeholder="Tags (comma separated, max 5)"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setNoteDialogOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !noteTitle.trim()}>
                {saving ? "Saving…" : "Save note"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={bookmarkDialogOpen} onOpenChange={setBookmarkDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add cloud bookmark</DialogTitle>
            <DialogDescription>
              Save an HTTP or HTTPS link to sync across your devices.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveBookmark(e)} className="space-y-3">
            <Input
              value={bmTitle}
              maxLength={BLUEPRINT_LIMITS.BOOKMARK_TITLE_MAX}
              onChange={(e) => setBmTitle(e.target.value)}
              placeholder="Bookmark title"
              required
            />
            <Input
              value={bmUrl}
              maxLength={BLUEPRINT_LIMITS.BOOKMARK_URL_MAX}
              onChange={(e) => setBmUrl(e.target.value)}
              placeholder="https://drive.google.com/..."
              required
            />
            <Input
              value={bmNote}
              maxLength={BLUEPRINT_LIMITS.BOOKMARK_NOTE_MAX}
              onChange={(e) => setBmNote(e.target.value)}
              placeholder="Short note (optional)"
            />
            <select
              value={bmSource}
              onChange={(e) => setBmSource(e.target.value as BookmarkSource)}
              aria-label="Bookmark source"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              <option value="drive">Google Drive</option>
              <option value="coolerup">Coolerup</option>
              <option value="web">Web</option>
            </select>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setBookmarkDialogOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !bmTitle.trim() || !bmUrl.trim()}>
                {saving ? "Saving…" : "Save bookmark"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!pendingAction} onOpenChange={(open) => !open && setPendingAction(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingAction?.kind === "archive"
                ? "Archive and lock note?"
                : pendingAction?.kind === "note"
                  ? "Delete cloud note?"
                  : "Delete cloud bookmark?"}
            </DialogTitle>
            <DialogDescription>
              {pendingAction?.kind === "archive"
                ? `Archiving "${pendingAction.item.title}" locks it from further edits.`
                : `Remove "${pendingAction?.item.title ?? ""}" from your cloud workspace?`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setPendingAction(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={pendingAction?.kind === "archive" ? "default" : "destructive"}
              disabled={saving}
              onClick={() => void confirmPendingAction()}
            >
              {saving ? "Updating…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
