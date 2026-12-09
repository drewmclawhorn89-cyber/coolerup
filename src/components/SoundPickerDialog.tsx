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
import { getChristmasSounds, getTrendingSounds, soundAudioUrl, type Sound } from "@/lib/sounds";
import { useChristmasMode } from "@/lib/christmas";

type Mode = "choose" | "browse" | "create";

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

/**
 * One section block in the picker (Your sounds, Christmas, ...). Renders
 * nothing when it has no rows.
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
    <div className="space-y-1">
      <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      {sounds.map((sound) => {
        const selected = selectedId === sound.id;
        return (
          <div
            key={sound.id}
            className={`flex items-center gap-2 rounded-lg p-2 ${
              selected ? "bg-[#2ecc55]/15" : ""
            }`}
          >
            <button
              type="button"
              onClick={() => onChoose(sound)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                style={{ backgroundColor: `${accent}33` }}
              >
                <Music className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{sound.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  @{sound.creator_username} · {formatCount(sound.uses_count)} uses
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

export function SoundPickerDialog({
  open,
  onOpenChange,
  selectedSound,
  onSelect,
  originalLabel,
  noneHeading = "Keep original sound",
  title = "Add sound?",
  description = "Keep your voice, choose an existing sound, or add and name your own sound.",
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
}) {
  const [mode, setMode] = useState<Mode>("choose");
  const [query, setQuery] = useState("");
  const [sounds, setSounds] = useState<Sound[]>([]);
  const [mySounds, setMySounds] = useState<Sound[]>([]);
  const [christmasSounds, setChristmasSounds] = useState<Sound[]>([]);
  const christmas = useChristmasMode();
  const [loading, setLoading] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const requestRef = useRef(0);

  // Create-and-name sound state
  const [customTitle, setCustomTitle] = useState("");
  const [customFile, setCustomFile] = useState<File | null>(null);
  const [customPreviewUrl, setCustomPreviewUrl] = useState("");
  const [createError, setCreateError] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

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
      return;
    }
    void load("");
    void loadMine();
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
    const url = await soundAudioUrl(sound);
    if (!url) {
      toast.error("This sound can't be previewed");
      return;
    }
    const audio = new Audio(url);
    audioRef.current = audio;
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

    // Verify auth before attempting upload so signed-out visitors get the sign-in dialog.
    let hasUser = false;
    try {
      if (typeof supabase.auth?.getUser === "function") {
        const { data } = await supabase.auth.getUser();
        hasUser = Boolean(data?.user);
      } else if (typeof supabase.auth?.getSession === "function") {
        const { data } = await supabase.auth.getSession();
        hasUser = Boolean(data?.session?.user);
      }
    } catch {
      hasUser = false;
    }
    if (!hasUser) {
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

  const trimmedQuery = query.trim().toLowerCase();
  const filteredMySounds = trimmedQuery
    ? mySounds.filter(
        (s) =>
          s.title.toLowerCase().includes(trimmedQuery) ||
          s.creator_username.toLowerCase().includes(trimmedQuery),
      )
    : mySounds;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto bg-black text-white sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {mode !== "create" && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => choose(null)}
              className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left ${
                selectedSound === null
                  ? "border-[#fe2c55] bg-[#fe2c55]/10"
                  : "border-white/15 bg-white/5"
              }`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Volume2 className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{noneHeading}</span>
                <span className="block truncate text-xs text-white/60">
                  {originalLabel || "Your voice"}
                </span>
              </span>
              {selectedSound === null && <Check className="h-5 w-5 shrink-0 text-[#fe2c55]" />}
            </button>

            <button
              type="button"
              onClick={() => setMode("browse")}
              className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left ${
                selectedSound ? "border-[#fe2c55] bg-[#fe2c55]/10" : "border-white/15 bg-white/5"
              }`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Music className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">Use sound from video</span>
                <span className="block truncate text-xs text-white/60">
                  {selectedSound
                    ? `${selectedSound.title} · @${selectedSound.creator_username}`
                    : "Search trending and saved sounds"}
                </span>
              </span>
              {selectedSound && <Check className="h-5 w-5 shrink-0 text-[#fe2c55]" />}
            </button>

            <button
              type="button"
              onClick={() => {
                stopPreview();
                setCreateError("");
                setMode("create");
              }}
              className="flex w-full items-center gap-3 rounded-xl border border-white/15 bg-white/5 p-3 text-left"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Plus className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">Add &amp; name a sound</span>
                <span className="block truncate text-xs text-white/60">
                  Upload or record audio and give it a name
                </span>
              </span>
            </button>
          </div>
        )}

        {mode === "browse" && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <label className="flex flex-1 items-center gap-2 rounded-full bg-white/10 px-3">
                <Search className="h-4 w-4 shrink-0 text-white/60" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search sounds or @creators"
                  aria-label="Search sounds"
                  className="h-10 w-full bg-transparent text-base text-white outline-none placeholder:text-white/50 sm:text-sm"
                />
              </label>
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
              label="🎄 Christmas sounds"
              accent="#2ecc55"
              sounds={christmasSounds}
              selectedId={selectedSound?.id ?? null}
              playingId={playingId}
              onChoose={choose}
              onPreview={(sound) => void preview(sound)}
              hidden={!christmas || !!query.trim()}
            />

            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
              {query.trim() ? "Results" : "Trending sounds"}
            </p>

            <div className="max-h-[38dvh] space-y-1 overflow-y-auto pr-1">
              {loading && sounds.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-white/60">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading sounds…
                </div>
              ) : sounds.length === 0 ? (
                <p className="py-8 text-center text-sm text-white/60">
                  No sounds found. Try another search or add your own sound.
                </p>
              ) : (
                sounds.map((sound) => {
                  const selected = selectedSound?.id === sound.id;
                  return (
                    <div
                      key={sound.id}
                      className={`flex items-center gap-2 rounded-lg p-2 ${
                        selected ? "bg-[#fe2c55]/15" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => choose(sound)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10">
                          <Music className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">
                            {sound.title}
                          </span>
                          <span className="block truncate text-xs text-white/60">
                            @{sound.creator_username} · {formatCount(sound.uses_count)} uses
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

            <p className="text-[11px] leading-tight text-white/50">
              Only add original sounds you created or have the rights to share.
            </p>
          </div>
        )}

        {mode === "create" && (
          <div className="space-y-3">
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
