import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  FileAudio,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  Plus,
  Search,
  Square,
  Volume2,
  X,
  Youtube,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { openAuthDialog } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { formatCount } from "@/lib/loop";
import {
  AUDIO_ACCEPT,
  MAX_RECORDED_SOUND_SECONDS,
  MAX_SONG_UPLOAD_MB,
  formatFileSize,
  getMyUploadedSongs,
  songTitleFromFileName,
  uploadSong,
  validateSongFile,
} from "@/lib/songUpload";
import {
  cacheSound,
  getChristmasSounds,
  getTrendingSounds,
  isYouTubeSound,
  soundAudioUrl,
  type Sound,
} from "@/lib/sounds";
import { extractYouTubeId } from "@/lib/youtube";
import {
  getYouTubeVolume,
  loadYouTubeAudio,
  setYouTubeVolume,
  stopYouTubeAudio,
} from "@/lib/youtubeAudio";
import { addYouTubeSong, getYouTubeSongs, youtubeSongId } from "@/lib/youtubeSongs";
import { useChristmasMode } from "@/lib/christmas";

type Mode = "choose" | "browse" | "create" | "youtube";

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

function extensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("wav")) return "wav";
  return "webm";
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function soundSubtitle(sound: Sound): string {
  if (isYouTubeSound(sound)) {
    const artist = sound.creator_username || "YouTube Music";
    return `${artist} · YouTube Music · ${formatCount(sound.uses_count)} uses`;
  }
  return `@${sound.creator_username} · ${formatCount(sound.uses_count)} uses`;
}

/**
 * One section block in the picker (Your sounds, YouTube Music, Christmas, ...).
 * Renders nothing when it has no rows.
 */
function SoundSection({
  label,
  accent,
  sounds,
  selectedId,
  playingId,
  onChoose,
  onPreview,
  hidden,
}: {
  label: string;
  accent: string;
  sounds: Sound[];
  selectedId: string | null;
  playingId: string | null;
  onChoose: (sound: Sound) => void;
  onPreview: (sound: Sound) => void;
  hidden: boolean;
}) {
  if (hidden || sounds.length === 0) return null;
  return (
    <div className="w-full min-w-0 max-w-full space-y-1 overflow-hidden">
      <p className="w-full min-w-0 max-w-full truncate text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      {sounds.map((sound) => {
        const selected = selectedId === sound.id;
        const yt = isYouTubeSound(sound);
        return (
          <div
            key={sound.id}
            className={`box-border flex w-full min-w-0 max-w-full items-center gap-3 overflow-hidden rounded-lg p-2 ${
              selected ? "bg-[#2ecc55]/15" : ""
            }`}
          >
            <button
              type="button"
              onClick={() => onChoose(sound)}
              className="flex w-full min-w-0 max-w-full flex-1 items-center gap-3 overflow-hidden text-left"
            >
              <span
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full"
                style={{ backgroundColor: `${accent}33` }}
              >
                {yt ? <Youtube className="h-4 w-4 text-red-500" /> : <Music className="h-4 w-4" />}
              </span>
              <span className="min-w-0 max-w-full flex-1 overflow-hidden">
                <span className="block max-w-full truncate text-sm font-semibold">
                  {sound.title}
                </span>
                <span className="block max-w-full truncate text-xs text-muted-foreground">
                  {soundSubtitle(sound)}
                </span>
              </span>
              {selected && <Check className="h-4 w-4 shrink-0 text-[#2ecc55]" />}
            </button>
            <button
              type="button"
              onClick={() => onPreview(sound)}
              aria-label={playingId === sound.id ? "Pause preview" : "Play preview"}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/40 text-white"
            >
              {playingId === sound.id ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4" />
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}

async function checkSignedIn(): Promise<boolean> {
  try {
    if (typeof supabase.auth?.getUser === "function") {
      const { data } = await supabase.auth.getUser();
      return Boolean(data?.user);
    }
    if (typeof supabase.auth?.getSession === "function") {
      const { data } = await supabase.auth.getSession();
      return Boolean(data?.session?.user);
    }
  } catch {
    return false;
  }
  return false;
}

export function SoundPickerDialog({
  open,
  onOpenChange,
  selectedSound,
  onSelect,
  originalLabel,
  noneHeading = "Keep original sound",
  title = "Add sound?",
  description = "Keep your voice, choose an existing sound, bring a song from YouTube Music, or add and name your own sound.",
  showChristmasSounds = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedSound: Sound | null;
  onSelect: (sound: Sound | null) => void;
  /** e.g. "Your voice" or "Original sound - @you" */
  originalLabel?: string;
  /** Heading for the no-sound / original-sound option. */
  noneHeading?: string;
  title?: string;
  description?: string;
  /** Always show Coolerup's Christmas sounds section (used on Christmas Live). */
  showChristmasSounds?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("choose");
  const [query, setQuery] = useState("");
  const [sounds, setSounds] = useState<Sound[]>([]);
  const [mySounds, setMySounds] = useState<Sound[]>([]);
  const [youtubeSounds, setYoutubeSounds] = useState<Sound[]>([]);
  const [christmasSounds, setChristmasSounds] = useState<Sound[]>([]);
  const christmasMode = useChristmasMode();
  const christmas = christmasMode || showChristmasSounds;
  const [loading, setLoading] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytPreviewActiveRef = useRef(false);
  /** The Music tab's volume, saved so a full-volume preview can restore it. */
  const ytVolumeRef = useRef<number | null>(null);
  const requestRef = useRef(0);

  // Create-and-name sound state
  const [customTitle, setCustomTitle] = useState("");
  const [customFile, setCustomFile] = useState<File | null>(null);
  const [customPreviewUrl, setCustomPreviewUrl] = useState("");
  const [createError, setCreateError] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  // Import from YouTube Music state
  const [ytUrl, setYtUrl] = useState("");
  const [ytCustomTitle, setYtCustomTitle] = useState("");
  const [ytError, setYtError] = useState("");
  const [savingYt, setSavingYt] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const discardRecordingRef = useRef(false);

  const canRecord =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  const stopPreview = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    if (ytPreviewActiveRef.current) {
      ytPreviewActiveRef.current = false;
      stopYouTubeAudio();
      // Previews always play at full volume; put the Music tab's volume back.
      if (ytVolumeRef.current !== null) {
        setYouTubeVolume(ytVolumeRef.current);
        ytVolumeRef.current = null;
      }
    }
    setPlayingId(null);
  };

  const cleanupRecording = (discard = false) => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    discardRecordingRef.current = discard;
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        if (typeof rec.requestData === "function") rec.requestData();
        rec.stop();
      } catch {
        /* ignore stop errors */
      }
    }
    recorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setRecording(false);
  };

  const load = async (q: string) => {
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const rows = await getTrendingSounds(30, q);
      if (requestRef.current === request) setSounds(rows);
    } catch {
      if (requestRef.current === request) toast.error("Couldn't load sounds");
    } finally {
      if (requestRef.current === request) setLoading(false);
    }
  };

  const loadMine = async () => {
    try {
      const mine = await getMyUploadedSongs(20);
      setMySounds(mine);
    } catch {
      setMySounds([]);
    }
  };

  const loadYouTube = async () => {
    try {
      const yt = await getYouTubeSongs(20, 0);
      setYoutubeSounds(yt);
    } catch {
      setYoutubeSounds([]);
    }
  };

  useEffect(() => {
    if (!customFile) {
      setCustomPreviewUrl("");
      return;
    }
    if (typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(customFile);
    setCustomPreviewUrl(url);
    return () => {
      if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
    };
  }, [customFile]);

  useEffect(() => {
    if (!open) {
      stopPreview();
      cleanupRecording(true);
      setMode("choose");
      setQuery("");
      setCustomTitle("");
      setCustomFile(null);
      setCreateError("");
      setRecordSeconds(0);
      setYtUrl("");
      setYtCustomTitle("");
      setYtError("");
      return;
    }
    void load("");
    void loadMine();
    void loadYouTube();
    if (christmas) {
      getChristmasSounds()
        .then(setChristmasSounds)
        .catch(() => setChristmasSounds([]));
    } else {
      setChristmasSounds([]);
    }
  }, [open, christmas]);

  useEffect(() => {
    if (!open || mode !== "browse") return;
    const t = setTimeout(() => void load(query), 250);
    return () => clearTimeout(t);
  }, [query, mode, open]);

  useEffect(
    () => () => {
      stopPreview();
      cleanupRecording(true);
    },
    [],
  );

  const preview = async (sound: Sound) => {
    if (playingId === sound.id) {
      stopPreview();
      return;
    }
    stopPreview();
    if (isYouTubeSound(sound)) {
      const ytId = youtubeSongId(sound);
      if (!ytId) {
        toast.error("This YouTube Music song can't be previewed");
        return;
      }
      ytPreviewActiveRef.current = true;
      // The Music tab can leave the shared player muted, which used to make
      // every preview silent. Always preview at full volume.
      ytVolumeRef.current = getYouTubeVolume();
      setPlayingId(sound.id);
      void loadYouTubeAudio(ytId, true, { volume: 100 }).catch(() => {
        ytPreviewActiveRef.current = false;
        ytVolumeRef.current = null;
        setPlayingId((id) => (id === sound.id ? null : id));
        toast.error("Tap again to preview this YouTube Music song");
      });
      return;
    }
    const audio = new Audio();
    audio.preload = "auto";
    audio.setAttribute("playsinline", "");
    audio.volume = 1;
    audio.src =
      "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
    void audio.play().catch(() => {});
    audioRef.current = audio;
    const url = await soundAudioUrl(sound);
    if (audioRef.current !== audio) return;
    if (!url) {
      stopPreview();
      toast.error("This sound can't be previewed");
      return;
    }
    audio.src = url;
    setPlayingId(sound.id);
    audio.onended = () => setPlayingId((id) => (id === sound.id ? null : id));
    void audio.play().catch(() => {
      setPlayingId(null);
      toast.error("Tap again to preview this sound");
    });
  };

  const choose = (sound: Sound | null) => {
    stopPreview();
    cleanupRecording(true);
    onSelect(sound);
    onOpenChange(false);
  };

  const handlePickAudioFile = (next: File | undefined) => {
    if (!next) return;
    const invalid = validateSongFile(next);
    if (invalid) {
      setCreateError(invalid);
      return;
    }
    cleanupRecording(true);
    setCreateError("");
    setCustomFile(next);
    setCustomTitle((prev) => prev.trim() || songTitleFromFileName(next.name));
  };

  const toggleRecording = async () => {
    if (recording) {
      cleanupRecording(false);
      return;
    }
    if (!canRecord) {
      setCreateError(
        "Audio recording isn't supported in this browser. Choose an audio file instead.",
      );
      return;
    }
    stopPreview();
    setCreateError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      discardRecordingRef.current = false;

      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        stream.getTracks().forEach((track) => track.stop());
        if (streamRef.current === stream) streamRef.current = null;
        setRecording(false);

        if (discardRecordingRef.current || chunksRef.current.length === 0) {
          chunksRef.current = [];
          return;
        }
        const resolvedMime = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: resolvedMime });
        chunksRef.current = [];
        const ext = extensionForMime(resolvedMime);
        const recordedFile = new File([blob], `recorded-sound.${ext}`, { type: resolvedMime });
        setCustomFile(recordedFile);
      };

      recorder.start(250);
      setRecording(true);
      setRecordSeconds(0);
      setCustomFile(null);

      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((prev) => {
          const next = prev + 1;
          if (next >= MAX_RECORDED_SOUND_SECONDS) {
            cleanupRecording(false);
          }
          return next;
        });
      }, 1000);
    } catch {
      cleanupRecording(true);
      setCreateError("Allow microphone access to record a sound, or choose an audio file.");
    }
  };

  const handleSaveCustomSound = async () => {
    if (savingCustom || recording) return;
    const cleanTitle = customTitle.trim().slice(0, 140);
    if (!cleanTitle) {
      setCreateError("Enter a name for your sound.");
      return;
    }
    if (!customFile) {
      setCreateError("Choose an audio file or record a sound first.");
      return;
    }

    if (!(await checkSignedIn())) {
      setCreateError("Sign in to add your own sound.");
      openAuthDialog();
      return;
    }

    setSavingCustom(true);
    setCreateError("");
    try {
      const created = await uploadSong({ file: customFile, title: cleanTitle });
      setMySounds((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      setSounds((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      toast.success("Sound added!");
      choose(created);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn't save that sound.";
      setCreateError(message);
    } finally {
      setSavingCustom(false);
    }
  };

  const handleImportYouTube = async () => {
    if (savingYt) return;
    const trimmedUrl = ytUrl.trim();
    if (!trimmedUrl) {
      setYtError("Paste a YouTube Music or YouTube link first.");
      return;
    }
    if (!extractYouTubeId(trimmedUrl)) {
      setYtError("Paste a valid YouTube Music or YouTube song link.");
      return;
    }

    if (!(await checkSignedIn())) {
      setYtError("Sign in to bring songs from YouTube Music.");
      openAuthDialog();
      return;
    }

    setSavingYt(true);
    setYtError("");
    try {
      const cleanName = ytCustomTitle.trim().slice(0, 140);
      const song = await addYouTubeSong({
        data: cleanName ? { url: trimmedUrl, title: cleanName } : { url: trimmedUrl },
      });
      cacheSound(song);
      setYoutubeSounds((prev) => [song, ...prev.filter((s) => s.id !== song.id)]);
      setSounds((prev) => [song, ...prev.filter((s) => s.id !== song.id)]);
      toast.success("Added from YouTube Music!");
      choose(song);
    } catch (err) {
      setYtError(
        err instanceof Error ? err.message : "Could not bring this YouTube Music song into sounds.",
      );
    } finally {
      setSavingYt(false);
    }
  };

  const trimmedQuery = query.trim().toLowerCase();
  const filterByQuery = (list: Sound[]) =>
    trimmedQuery
      ? list.filter(
          (s) =>
            s.title.toLowerCase().includes(trimmedQuery) ||
            s.creator_username.toLowerCase().includes(trimmedQuery),
        )
      : list;
  const filteredMySounds = filterByQuery(mySounds);
  const filteredYouTubeSounds = filterByQuery(youtubeSounds);
  const shownYouTubeIds = new Set(filteredYouTubeSounds.map((s) => s.id));
  const remainingSounds = sounds.filter((s) => !shownYouTubeIds.has(s.id));
  const hasAnyMatches =
    filteredMySounds.length > 0 || filteredYouTubeSounds.length > 0 || remainingSounds.length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        overlayClassName="z-[120]"
        className="left-0 right-0 top-auto bottom-0 z-[120] box-border w-[100vw] max-w-[100vw] max-h-[88dvh] translate-x-0 translate-y-0 gap-3 overflow-x-hidden overflow-y-auto rounded-t-2xl rounded-b-none border-0 bg-black px-4 pb-6 pt-5 text-white [&>*]:box-border [&>*]:min-w-0 sm:left-1/2 sm:right-auto sm:top-1/2 sm:bottom-auto sm:w-full sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-xl sm:border sm:border-white/10"
      >
        <DialogHeader className="w-full min-w-0 max-w-full box-border pr-11 text-left">
          <DialogTitle className="block max-w-full truncate text-base font-bold leading-tight">
            {title}
          </DialogTitle>
          <DialogDescription className="max-w-full break-words text-xs leading-snug text-white/60">
            {description}
          </DialogDescription>
        </DialogHeader>

        {mode !== "create" && mode !== "youtube" && (
          <div className="w-full min-w-0 max-w-full space-y-2 overflow-hidden">
            <button
              type="button"
              onClick={() => choose(null)}
              className={`box-border flex w-full min-w-0 max-w-full items-center gap-3 overflow-hidden rounded-xl border p-3 text-left ${
                selectedSound === null
                  ? "border-[#fe2c55] bg-[#fe2c55]/10"
                  : "border-white/15 bg-white/5"
              }`}
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Volume2 className="h-5 w-5" />
              </span>
              <span className="min-w-0 max-w-full flex-1 overflow-hidden">
                <span className="block max-w-full truncate text-sm font-bold">{noneHeading}</span>
                <span className="block max-w-full truncate text-xs text-white/60">
                  {originalLabel || "Your voice"}
                </span>
              </span>
              {selectedSound === null && <Check className="h-5 w-5 shrink-0 text-[#fe2c55]" />}
            </button>

            <button
              type="button"
              onClick={() => setMode("browse")}
              className={`box-border flex w-full min-w-0 max-w-full items-center gap-3 overflow-hidden rounded-xl border p-3 text-left ${
                selectedSound ? "border-[#fe2c55] bg-[#fe2c55]/10" : "border-white/15 bg-white/5"
              }`}
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Music className="h-5 w-5" />
              </span>
              <span className="min-w-0 max-w-full flex-1 overflow-hidden">
                <span className="block max-w-full truncate text-sm font-bold">
                  Use sound from video
                </span>
                <span className="block max-w-full truncate text-xs text-white/60">
                  {selectedSound
                    ? `${selectedSound.title} · ${
                        isYouTubeSound(selectedSound)
                          ? selectedSound.creator_username
                          : `@${selectedSound.creator_username}`
                      }`
                    : "Search Coolerup & YouTube Music sounds"}
                </span>
              </span>
              {selectedSound && <Check className="h-5 w-5 shrink-0 text-[#fe2c55]" />}
            </button>

            <button
              type="button"
              onClick={() => {
                stopPreview();
                setYtError("");
                setMode("youtube");
              }}
              className="box-border flex w-full min-w-0 max-w-full items-center gap-3 overflow-hidden rounded-xl border border-white/15 bg-white/5 p-3 text-left"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-600/20">
                <Youtube className="h-5 w-5 text-red-500" />
              </span>
              <span className="min-w-0 max-w-full flex-1 overflow-hidden">
                <span className="block max-w-full truncate text-sm font-bold">
                  From YouTube Music
                </span>
                <span className="block max-w-full truncate text-xs text-white/60">
                  Paste a YouTube Music or YouTube song link to use in your video
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                stopPreview();
                setCreateError("");
                setMode("create");
              }}
              className="box-border flex w-full min-w-0 max-w-full items-center gap-3 overflow-hidden rounded-xl border border-white/15 bg-white/5 p-3 text-left"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Plus className="h-5 w-5" />
              </span>
              <span className="min-w-0 max-w-full flex-1 overflow-hidden">
                <span className="block max-w-full truncate text-sm font-bold">
                  Add &amp; name a sound
                </span>
                <span className="block max-w-full truncate text-xs text-white/60">
                  Upload or record audio and give it a name
                </span>
              </span>
            </button>
          </div>
        )}

        {mode === "browse" && (
          <div className="w-full min-w-0 max-w-full space-y-3 overflow-hidden">
            <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-2 overflow-hidden">
              <label className="box-border flex w-full min-w-0 max-w-full shrink grow basis-full items-center gap-2 overflow-hidden rounded-full bg-white/10 px-3">
                <Search className="h-4 w-4 shrink-0 text-white/60" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search sounds or YouTube Music"
                  aria-label="Search sounds"
                  className="h-10 w-full min-w-0 bg-transparent text-base text-white outline-none placeholder:text-white/50 sm:text-sm"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  stopPreview();
                  setYtError("");
                  setMode("youtube");
                }}
                aria-label="Import from YouTube Music"
                className="flex h-10 shrink-0 items-center gap-1 rounded-full bg-red-600 px-3 text-xs font-bold text-white"
              >
                <Youtube className="h-3.5 w-3.5" /> YT Music
              </button>
              <button
                type="button"
                onClick={() => {
                  stopPreview();
                  setCreateError("");
                  setMode("create");
                }}
                className="flex h-10 shrink-0 items-center gap-1 rounded-full bg-white px-3 text-xs font-bold text-black"
              >
                <Plus className="h-3.5 w-3.5" /> Add sound
              </button>
            </div>

            <SoundSection
              label="Your sounds"
              accent="#fe2c55"
              sounds={filteredMySounds}
              selectedId={selectedSound?.id ?? null}
              playingId={playingId}
              onChoose={choose}
              onPreview={(sound) => void preview(sound)}
              hidden={false}
            />

            <SoundSection
              label="YouTube Music"
              accent="#dc2626"
              sounds={filteredYouTubeSounds}
              selectedId={selectedSound?.id ?? null}
              playingId={playingId}
              onChoose={choose}
              onPreview={(sound) => void preview(sound)}
              hidden={false}
            />

            <SoundSection
              label="🎄 Christmas sounds"
              accent="#2ecc55"
              sounds={christmasSounds}
              selectedId={selectedSound?.id ?? null}
              playingId={playingId}
              onChoose={choose}
              onPreview={(sound) => void preview(sound)}
              hidden={!christmas || !!query.trim()}
            />

            {(remainingSounds.length > 0 || !hasAnyMatches) && (
              <>
                <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
                  {query.trim() ? "Results" : "Trending sounds"}
                </p>

                <div className="w-full min-w-0 max-w-full max-h-[38dvh] space-y-1 overflow-y-auto overflow-x-hidden">
                  {loading && remainingSounds.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-sm text-white/60">
                      <Loader2 className="h-4 w-4 animate-spin" /> Loading sounds…
                    </div>
                  ) : remainingSounds.length === 0 ? (
                    <p className="py-8 text-center text-sm text-white/60">
                      No sounds found. Try another search or import a song from YouTube Music.
                    </p>
                  ) : (
                    remainingSounds.map((sound) => {
                      const selected = selectedSound?.id === sound.id;
                      const yt = isYouTubeSound(sound);
                      return (
                        <div
                          key={sound.id}
                          className={`box-border flex w-full min-w-0 max-w-full items-center gap-3 overflow-hidden rounded-lg p-2 ${
                            selected ? "bg-[#fe2c55]/15" : ""
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => choose(sound)}
                            className="flex w-full min-w-0 max-w-full flex-1 items-center gap-3 overflow-hidden text-left"
                          >
                            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10">
                              {yt ? (
                                <Youtube className="h-4 w-4 text-red-500" />
                              ) : (
                                <Music className="h-4 w-4" />
                              )}
                            </span>
                            <span className="min-w-0 max-w-full flex-1 overflow-hidden">
                              <span className="block max-w-full truncate text-sm font-semibold">
                                {sound.title}
                              </span>
                              <span className="block max-w-full truncate text-xs text-white/60">
                                {soundSubtitle(sound)}
                              </span>
                            </span>
                            {selected && <Check className="h-4 w-4 shrink-0 text-[#fe2c55]" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => void preview(sound)}
                            aria-label={playingId === sound.id ? "Pause preview" : "Play preview"}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-white"
                          >
                            {playingId === sound.id ? (
                              <Pause className="h-4 w-4" />
                            ) : (
                              <Play className="h-4 w-4 fill-current" />
                            )}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}

            <p className="text-[11px] leading-tight text-white/50">
              Use Coolerup sounds or bring in songs from YouTube Music to attach to your videos.
            </p>
          </div>
        )}

        {mode === "youtube" && (
          <div className="w-full min-w-0 max-w-full space-y-3 overflow-hidden">
            <button
              type="button"
              onClick={() => {
                setYtError("");
                setMode("choose");
              }}
              disabled={savingYt}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/70"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to options
            </button>

            <div>
              <label
                htmlFor="picker-youtube-link"
                className="mb-1 block text-xs font-semibold text-white/80"
              >
                YouTube Music link
              </label>
              <input
                id="picker-youtube-link"
                aria-label="YouTube Music link"
                value={ytUrl}
                onChange={(e) => {
                  setYtUrl(e.target.value);
                  setYtError("");
                }}
                placeholder="https://music.youtube.com/watch?v=…"
                disabled={savingYt}
                className="h-11 w-full rounded-xl border border-white/20 bg-white/10 px-3 text-base text-white outline-none placeholder:text-white/45 sm:text-sm"
                autoFocus
              />
            </div>

            <div>
              <label
                htmlFor="picker-youtube-name"
                className="mb-1 block text-xs font-semibold text-white/80"
              >
                Sound name (optional)
              </label>
              <input
                id="picker-youtube-name"
                aria-label="YouTube sound name"
                value={ytCustomTitle}
                onChange={(e) => {
                  setYtCustomTitle(e.target.value);
                  setYtError("");
                }}
                placeholder="Leave blank to use the song's title"
                maxLength={140}
                disabled={savingYt}
                className="h-11 w-full rounded-xl border border-white/20 bg-white/10 px-3 text-base text-white outline-none placeholder:text-white/45 sm:text-sm"
              />
            </div>

            {ytError && (
              <p role="alert" className="text-sm text-red-400">
                {ytError}
              </p>
            )}

            <p className="text-[11px] leading-tight text-white/50">
              Adds the song into Coolerup sounds so anyone can use it in videos and play it cleanly
              through YouTube.
            </p>

            <button
              type="button"
              onClick={() => void handleImportYouTube()}
              disabled={savingYt || !ytUrl.trim()}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-red-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
            >
              {savingYt ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Youtube className="h-4 w-4" />
              )}
              {savingYt ? "Adding song…" : "Add & use song"}
            </button>
          </div>
        )}

        {mode === "create" && (
          <div className="w-full min-w-0 max-w-full space-y-3 overflow-hidden">
            <button
              type="button"
              onClick={() => {
                cleanupRecording(true);
                setCreateError("");
                setMode("choose");
              }}
              disabled={savingCustom}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/70"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to options
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept={AUDIO_ACCEPT}
              aria-label="Choose audio file"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = "";
                handlePickAudioFile(picked);
              }}
            />

            <div>
              <label
                htmlFor="picker-sound-name"
                className="mb-1 block text-xs font-semibold text-white/80"
              >
                Sound name
              </label>
              <input
                id="picker-sound-name"
                aria-label="Sound name"
                value={customTitle}
                onChange={(e) => {
                  setCustomTitle(e.target.value);
                  setCreateError("");
                }}
                placeholder="Name your sound"
                maxLength={140}
                disabled={savingCustom}
                className="h-11 w-full rounded-xl border border-white/20 bg-white/10 px-3 text-base text-white outline-none placeholder:text-white/45 sm:text-sm"
              />
            </div>

            <div className={`grid gap-2 ${canRecord ? "grid-cols-2" : "grid-cols-1"}`}>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={savingCustom || recording}
                className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-4 text-center text-white disabled:opacity-50"
              >
                <FileAudio className="h-5 w-5" />
                <span className="text-xs font-bold">
                  {customFile ? "Change audio file" : "Choose audio"}
                </span>
                <span className="text-[10px] text-white/60">Up to {MAX_SONG_UPLOAD_MB} MB</span>
              </button>

              {canRecord && (
                <button
                  type="button"
                  onClick={() => void toggleRecording()}
                  disabled={savingCustom}
                  className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border px-3 py-4 text-center text-white disabled:opacity-50 ${
                    recording ? "border-[#fe2c55] bg-[#fe2c55]/20" : "border-white/20 bg-white/10"
                  }`}
                >
                  {recording ? (
                    <Square className="h-5 w-5 fill-current text-[#fe2c55]" />
                  ) : (
                    <Mic className="h-5 w-5" />
                  )}
                  <span className="text-xs font-bold">
                    {recording ? `Stop (${formatTimer(recordSeconds)})` : "Record audio"}
                  </span>
                  <span className="text-[10px] text-white/60">
                    {recording ? "Tap to finish" : `Up to ${MAX_RECORDED_SOUND_SECONDS}s`}
                  </span>
                </button>
              )}
            </div>

            {customFile && (
              <div className="rounded-xl border border-white/15 bg-white/5 p-2.5">
                <div className="flex items-center gap-2">
                  <FileAudio className="h-4 w-4 shrink-0 text-emerald-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{customFile.name}</p>
                    <p className="text-[11px] text-white/60">{formatFileSize(customFile.size)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomFile(null)}
                    disabled={savingCustom}
                    aria-label="Remove chosen audio"
                    className="flex h-7 w-7 items-center justify-center rounded-full text-white/70"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {customPreviewUrl && (
                  <audio
                    src={customPreviewUrl}
                    controls
                    preload="metadata"
                    className="mt-2 h-8 w-full"
                  />
                )}
              </div>
            )}

            {createError && (
              <p role="alert" className="text-sm text-red-400">
                {createError}
              </p>
            )}

            <p className="text-[11px] leading-tight text-white/50">
              Your named sound is saved so you and others can reuse it across videos and Music.
            </p>

            <button
              type="button"
              onClick={() => void handleSaveCustomSound()}
              disabled={savingCustom || recording}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#fe2c55] px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
            >
              {savingCustom && <Loader2 className="h-4 w-4 animate-spin" />}
              {savingCustom ? "Saving sound…" : "Save & use sound"}
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
