import { useEffect, useRef, useState } from "react";
import { LayoutTemplate, Music, Search, SlidersHorizontal, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { readBool } from "@/lib/prefs";
import { isCellularConnection } from "@/lib/network";
import { MAX_FEED_UPLOAD_MB, songStreamUrl, uploadVideo, type Song } from "@/lib/loop";
import { describeUploadError, withUploadRetry } from "@/lib/uploadErrors";
import { fetchTracks, type Track } from "@/components/MusicPlayer";
import { SoundPickerDialog } from "@/components/SoundPickerDialog";
import { TikTokVideoEditorModal } from "@/components/TikTokVideoEditor";
import { TikTokTemplateStudio } from "@/components/TikTokTemplateStudio";
import type { Sound } from "@/lib/sounds";
import { PaidVideoFields, paidSelectionInvalid } from "@/components/PaidVideoFields";
import { MatureVideoFields } from "@/components/MatureVideoFields";
import { PrivateVideoFields } from "@/components/PrivateVideoFields";
import { KidsVideoFields } from "@/components/KidsVideoFields";
import { TikTokPostFields } from "@/components/TikTokPostFields";
import { isKidsTextSafe, type VideoKidAgeGroup } from "@/lib/kidsMode";
import {
  publishVideoToTikTok,
  useTikTokAccount,
  type LinkedTikTok,
  type TikTokPrivacy,
} from "@/lib/tiktokLink";
import { useAuth } from "@/hooks/useAuth";

export function UploadDialog({
  onClose,
  onDone,
  defaultUsername,
  full = false,
  sound,
  initialFiles,
}: {
  onClose: () => void;
  onDone: () => void;
  defaultUsername: string;
  full?: boolean;
  /** Pre-selected sound ("Use this sound" from a sound page). */
  sound?: Sound | null;
  /** Pre-selected files (e.g. rendered from TikTokTemplateStudio). */
  initialFiles?: File[] | undefined;
}) {
  const auth = useAuth();
  const [files, setFiles] = useState<File[]>(() => initialFiles ?? []);
  const file = files[0] ?? null;
  const [preview, setPreview] = useState("");
  const [username, setUsername] = useState(defaultUsername);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [song, setSong] = useState<Song | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [searching, setSearching] = useState(false);
  const [previewId, setPreviewId] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isPhoto = Boolean(file?.type.startsWith("image/"));
  const [chosenSound, setChosenSound] = useState<Sound | null>(sound ?? null);
  const [soundPickerOpen, setSoundPickerOpen] = useState(false);
  const [editStudioOpen, setEditStudioOpen] = useState(false);
  const [templateStudioOpen, setTemplateStudioOpen] = useState(false);
  const autoOpenedSound = useRef(Boolean(initialFiles && initialFiles.length > 0));
  // Paid videos: OFF by default, so posting behaves exactly as it always has
  // until the creator deliberately turns this on and picks a price.
  const [isPaid, setIsPaid] = useState(false);
  const [priceCents, setPriceCents] = useState<number | null>(null);
  // 18+ Mature: OFF by default, so posting behaves exactly as it always has
  // until the creator deliberately marks this video as mature.
  const [isMature, setIsMature] = useState(false);
  // Private: OFF by default. Only this one post is hidden from everyone else;
  // the account-wide switch in Settings is a separate decision.
  const [isPrivate, setIsPrivate] = useState(false);
  // Required for videos: where it came from. Nothing is preselected.
  // Coolerup Kids: OFF by default, so creators pick explicitly when a video goes to Kids Mode.
  const [kidSafe, setKidSafe] = useState(false);
  const [kidAgeGroup, setKidAgeGroup] = useState<VideoKidAgeGroup>("all");
  const [alsoPostToTikTok, setAlsoPostToTikTok] = useState(false);
  const [tiktokPrivacy, setTiktokPrivacy] = useState<TikTokPrivacy>("PUBLIC_TO_EVERYONE");
  const [linkedOverride, setLinkedOverride] = useState<LinkedTikTok | null>(null);
  const tiktok = useTikTokAccount(!!auth.user);
  const activeTikTok = linkedOverride ?? tiktok.account;

  const findSongs = async () => {
    setSearching(true);
    try {
      setResults((await fetchTracks(q)).slice(0, 10));
    } catch {
      toast.error("Couldn't load songs");
    } finally {
      setSearching(false);
    }
  };
  useEffect(() => {
    if (isPhoto && results.length === 0) void findSongs();
  }, [isPhoto]);
  useEffect(
    () => () => {
      audioRef.current?.pause();
    },
    [],
  );
  useEffect(() => {
    if (!isPhoto) {
      setSong(null);
      audioRef.current?.pause();
      setPreviewId("");
    }
  }, [isPhoto]);
  const choose = (t: Track) => {
    audioRef.current?.pause();
    if (song?.id === t.id) {
      setSong(null);
      setPreviewId("");
      return;
    }
    setSong({ id: t.id, title: t.title, artist: t.artist });
    setChosenSound(null);
    const a = new Audio(songStreamUrl(t.id));
    audioRef.current = a;
    setPreviewId(t.id);
    void a.play().catch(() => {});
  };

  // After choosing a video, ask "Add sound?" once (TikTok's post-upload step).
  useEffect(() => {
    if (!file || isPhoto || autoOpenedSound.current || chosenSound) return;
    autoOpenedSound.current = true;
    setSoundPickerOpen(true);
  }, [file, isPhoto, chosenSound]);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const isVideoFile = (f: File) =>
    f.type.startsWith("video/") ||
    (!f.type.startsWith("image/") && /\.(mp4|mov|m4v|webm|ogg|mkv|3gp)$/i.test(f.name));

  const pick = (list?: FileList | null) => {
    const valid: File[] = [];
    for (const f of Array.from(list ?? [])) {
      if (!isVideoFile(f) && (full || !f.type.startsWith("image/"))) continue;
      valid.push(f);
    }
    if (list && list.length > 0 && valid.length === 0)
      toast.error(full ? "Please choose a video" : "Please choose a video or photo");
    if (valid.length) {
      autoOpenedSound.current = false;
      setFiles(valid);
    }
  };
  const unusedPick = (f: File) => {
    const isImage = f.type.startsWith("image/");
    if (!isImage && !f.type.startsWith("video/")) {
      toast.error("Please choose a video or photo");
      return;
    }
    if (isImage && f.size > 500 * 2024 * 2024) {
      toast.error("Photos must be under ");
      return;
    }
    if (!isImage && f.size > 500 * 2024 * 2024) {
      toast.error("Videos must be under  ");
      return;
    }
    setFiles([f]);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !username.trim()) return;
    if (readBool("wifi-upload") && isCellularConnection()) {
      toast.error("Upload over Wi-Fi only is on. Connect to Wi-Fi to post.");
      return;
    }
    const tooBig = files.find((f) => f.size > MAX_FEED_UPLOAD_MB * 1024 * 1024);
    if (tooBig) {
      toast.error(
        `${tooBig.name} is ${(tooBig.size / (1024 * 1024)).toFixed(0)} MB. The limit is ${MAX_FEED_UPLOAD_MB} MB.`,
      );
      return;
    }
    const name = username.trim().replace(/^@/, "").slice(0, 40);
    const cap = caption.trim().slice(0, 500);
    // Paid only applies to video posts, never to a photo.
    const paidForPost = !isPhoto && isPaid;
    // 18+ applies to photos as well as videos: a still image can be just as
    // explicit as a clip, so the creator gets the same switch either way.
    const matureForPost = isMature;
    // Private applies to videos and photos alike: it is about who can see the
    // post, not what is in it.
    const privateForPost = isPrivate;
    const kidsForPost = !isPhoto && kidSafe && !paidForPost && !matureForPost;
    if (paidForPost && paidSelectionInvalid(true, priceCents)) {
      toast.error("Pick a price between $0.50 and $1,000 for your paid video.");
      return;
    }
    if (kidsForPost && !isKidsTextSafe(cap, name)) {
      toast.error("Remove adult words or links from your caption before sending to Coolerup Kids.");
      return;
    }
    const batch = files;
    const chosenSong = song;
    // TikTok cross-posting only applies to videos, and only when the creator
    // has a linked account to post to.
    const crossPost = !isPhoto && alsoPostToTikTok && Boolean(activeTikTok);
    const privacyForTikTok = tiktokPrivacy;
    // Close immediately and upload in the background so posting feels instant.
    onClose();
    toast.promise(
      (async () => {
        const postedIds: string[] = [];
        for (const f of batch) {
          const isVid = isVideoFile(f);
          const newId = await uploadVideo(
            f,
            name,
            cap,
            f.type.startsWith("image/") && !chosenSound ? chosenSong : null,
            full,
            chosenSound?.id ?? null,
            paidForPost ? { isPaid: true, priceCents } : null,
            matureForPost,
            kidsForPost && isVid ? { kidSafe: true, kidAgeGroup } : null,
            privateForPost,
            chosenSound?.title ?? null,
          );
          if (newId) postedIds.push(newId);
        }
        onDone();

        // Cross-post after the Coolerup post is safely saved, so a TikTok
        // failure can never cost the creator their upload.
        if (crossPost) {
          for (const id of postedIds) {
            try {
              const result = await publishVideoToTikTok({
                videoId: id,
                caption: cap,
                privacyLevel: privacyForTikTok,
              });
              toast.success(result.message);
            } catch (error) {
              toast.error(
                error instanceof Error
                  ? `Saved to Coolerup, but TikTok failed: ${error.message}`
                  : "Saved to Coolerup, but the TikTok post failed.",
              );
            }
          }
        }
      })(),
      {
        loading: batch.length > 1 ? `Posting ${batch.length} items…` : "Posting…",
        success: batch.length > 1 ? `${batch.length} posts uploaded!` : "Your post is up!",
        error: "Upload failed. Try again.",
      },
    );
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-overlay p-3 sm:p-4"
        onClick={onClose}
      >
        <form
          onSubmit={submit}
          onClick={(e) => e.stopPropagation()}
          className="flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-2xl border bg-card p-4 sm:flex-row sm:gap-6 sm:p-6"
        >
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              pick(e.dataTransfer.files);
            }}
            className="flex h-40 w-full shrink-0 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border-2 border-dashed bg-secondary text-center text-sm text-muted-foreground sm:aspect-[9/16] sm:h-auto sm:w-48"
          >
            {preview ? (
              file?.type.startsWith("image/") ? (
                <img src={preview} alt="Preview" className="h-full w-full object-cover" />
              ) : (
                <video
                  src={preview}
                  autoPlay
                  muted
                  loop
                  playsInline
                  className="h-full w-full object-cover"
                />
              )
            ) : (
              <>
                <Upload className="h-8 w-8 text-primary" />
                {full
                  ? "Drop a full-length video, or click to choose"
                  : "Drop videos or photos, or click to choose"}
                <span className="text-xs"> </span>
              </>
            )}
            <input
              type="file"
              multiple
              accept="video/*,image/*"
              className="hidden"
              onChange={(e) => pick(e.target.files)}
            />
          </label>
          <div className="flex min-w-0 flex-1 flex-col gap-4 [&_input]:text-base [&_textarea]:text-base">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl">{full ? "Upload full video" : "Upload"}</h2>
              <button type="button" onClick={onClose} aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <label className="text-sm font-semibold">
              Username
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                maxLength={40}
                required
                className="mt-1 w-full rounded-lg bg-secondary px-3 py-2 font-normal outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="text-sm font-semibold">
              Caption
              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={500}
                rows={4}
                placeholder="Say something real… #hashtags"
                className="mt-1 w-full resize-none rounded-lg bg-secondary px-3 py-2 font-normal outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSoundPickerOpen(true)}
                className="flex max-w-full items-center gap-2 self-start rounded-full bg-secondary px-3 py-2 text-left text-xs font-semibold transition hover:bg-accent"
              >
                <Music className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 truncate">
                  {chosenSound
                    ? chosenSound.title
                    : isPhoto
                      ? "Add a Coolerup sound"
                      : "Original sound"}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {chosenSound || !isPhoto ? "· Change" : "· Browse"}
                </span>
              </button>
              {!isPhoto && file && (
                <button
                  type="button"
                  onClick={() => setEditStudioOpen(true)}
                  className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-2 text-xs font-semibold transition hover:bg-accent"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#fe2c55]" />
                  Edit video
                </button>
              )}
              {!full && (
                <button
                  type="button"
                  onClick={() => setTemplateStudioOpen(true)}
                  className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-2 text-xs font-semibold transition hover:bg-accent"
                >
                  <LayoutTemplate className="h-3.5 w-3.5 text-[#25F4EE]" />
                  Templates
                </button>
              )}
              {isPhoto && chosenSound && (
                <button
                  type="button"
                  onClick={() => setChosenSound(null)}
                  aria-label="Remove sound"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-muted-foreground hover:bg-accent"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            {isPhoto && (
              <div className="min-w-0 text-sm">
                <div className="mb-1 flex items-center gap-2 font-semibold">
                  <Music className="h-4 w-4 text-primary" /> Add a song
                  {song && (
                    <span className="min-w-0 truncate font-normal text-muted-foreground">
                      · {song.title}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const v = "mgk machine gun kelly";
                    setQ(v);
                    setSearching(true);
                    fetchTracks(v)
                      .then((r) => setResults(r.slice(0, 10)))
                      .catch(() => toast.error("Couldn't load songs"))
                      .finally(() => setSearching(false));
                  }}
                  className="mb-2 rounded-full bg-primary px-3 py-1 text-xs font-bold text-primary-foreground"
                >
                  MGK
                </button>
                <div className="mb-2 flex items-center gap-2 rounded-full bg-secondary px-3">
                  <Search className="h-4 w-4 text-muted-foreground" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void findSongs();
                      }
                    }}
                    placeholder="Search songs"
                    className="h-9 w-full bg-transparent outline-none"
                  />
                </div>
                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {searching ? (
                    <p className="py-2 text-muted-foreground">Loading…</p>
                  ) : (
                    results.map((t) => (
                      <button
                        type="button"
                        key={t.id}
                        onClick={() => choose(t)}
                        className={`flex w-full items-center gap-2 rounded-lg p-2 text-left ${song?.id === t.id ? "bg-primary/20" : "hover:bg-secondary"}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{t.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {t.artist}
                          </span>
                        </span>
                        {song?.id === t.id && (
                          <span className="text-xs font-bold text-primary">Selected</span>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
            {!isPhoto && (
              <KidsVideoFields
                enabled={kidSafe}
                onEnabledChange={(next) => {
                  setKidSafe(next);
                  if (next) {
                    setIsMature(false);
                    setIsPaid(false);
                    setPriceCents(null);
                  }
                }}
                ageGroup={kidAgeGroup}
                onAgeGroupChange={setKidAgeGroup}
                caption={caption}
                username={username}
                blockedReason={
                  isMature || isPaid
                    ? "Off while 18+ or Paid is on (turning on switches those off)."
                    : null
                }
              />
            )}
            <MatureVideoFields
              enabled={isMature}
              mediaKind={isPhoto ? "photo" : "video"}
              onEnabledChange={(next) => {
                setIsMature(next);
                if (next) setKidSafe(false);
              }}
            />
            <PrivateVideoFields
              enabled={isPrivate}
              mediaKind={isPhoto ? "photo" : "video"}
              onEnabledChange={setIsPrivate}
            />
            {!isPhoto && (
              <TikTokPostFields
                enabled={alsoPostToTikTok}
                onEnabledChange={setAlsoPostToTikTok}
                linkedUsername={activeTikTok?.username ?? null}
                checking={tiktok.loading && !tiktok.checked && !linkedOverride}
                signedIn={!!auth.user}
                privacyLevel={tiktokPrivacy}
                onPrivacyLevelChange={setTiktokPrivacy}
                onLinked={(acc) => {
                  setLinkedOverride(acc);
                  void tiktok.refresh();
                }}
              />
            )}
            {!isPhoto && (
              <PaidVideoFields
                enabled={isPaid}
                onEnabledChange={(next) => {
                  setIsPaid(next);
                  if (next) setKidSafe(false);
                }}
                priceCents={priceCents}
                onPriceCentsChange={setPriceCents}
              />
            )}
            <button
              disabled={!file || busy}
              className="mt-auto rounded-full bg-primary py-3 font-bold text-primary-foreground disabled:opacity-50"
            >
              {busy ? "Uploading…" : files.length > 1 ? `Post ${files.length}` : "Post"}
            </button>
          </div>
        </form>
      </div>
      <SoundPickerDialog
        open={soundPickerOpen}
        onOpenChange={setSoundPickerOpen}
        selectedSound={chosenSound}
        onSelect={(next) => {
          setChosenSound(next);
          if (next) {
            audioRef.current?.pause();
            setSong(null);
            setPreviewId("");
          }
        }}
        noneHeading={isPhoto ? "No sound" : "Keep original sound"}
        originalLabel={isPhoto ? "Post photo without a sound" : `Original sound - @${username}`}
        description={
          isPhoto
            ? "Pick an original sound from another Coolerup video to play on your photo."
            : "Keep your voice, or use an original sound from another Coolerup video."
        }
      />
      <TikTokVideoEditorModal
        open={editStudioOpen}
        file={!isPhoto ? file : null}
        onClose={() => setEditStudioOpen(false)}
        onApply={(editedFile) => {
          setFiles((prev) => (prev.length > 0 ? [editedFile, ...prev.slice(1)] : [editedFile]));
        }}
        onOpenSoundPicker={() => setSoundPickerOpen(true)}
        soundLabel={chosenSound ? chosenSound.title : "Original sound"}
        userId={auth.user?.id}
        authorHandle={auth.handle}
        profileLinks={auth.profile?.links}
        onOpenTemplateStudio={() => {
          setEditStudioOpen(false);
          setTemplateStudioOpen(true);
        }}
      />
      <TikTokTemplateStudio
        open={templateStudioOpen}
        onClose={() => setTemplateStudioOpen(false)}
        initialFiles={files.length > 0 ? files : undefined}
        userId={auth.user?.id}
        authorHandle={auth.handle}
        profileLinks={auth.profile?.links}
        onExported={(exportedFile) => {
          autoOpenedSound.current = true;
          setFiles([exportedFile]);
        }}
      />
    </>
  );
}
