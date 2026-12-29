import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Bell,
  BellRing,
  CalendarDays,
  Check,
  ChevronRight,
  Clock,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConcertStage } from "@/components/ConcertStage";
import { SoundPickerDialog } from "@/components/SoundPickerDialog";
import { StageLand } from "@/components/StageLand";
import { useAuth } from "@/hooks/useAuth";
import {
  CHRISTMAS_LIVE_TITLE,
  SONG_KINDS,
  STAGE_SINGING_RULES,
  christmasLiveCountdown,
  christmasLiveDateLabel,
  christmasLivePhase,
  hasChristmasLiveTestClock,
  isChristmasLiveCountdownVisible,
  setChristmasLiveTestClock,
  songKindLabel,
  useChristmasLiveClock,
} from "@/lib/christmasLive";
import { isChristmasTestOwner } from "@/lib/christmas-test";
import { isYouTubeSound, soundAudioUrl, type Sound } from "@/lib/sounds";
import {
  addStagePerformer,
  bringOnStage,
  currentPerformer,
  loadEventReminder,
  nextSinger,
  queuedPerformers,
  removeStagePerformer,
  resolveStagePerformerSound,
  saveEventReminder,
  useChristmasLiveStage,
  type StageData,
} from "@/lib/stage";
import { cn } from "@/lib/utils";
import { loadYouTubeAudio, stopYouTubeAudio } from "@/lib/youtubeAudio";
import { youtubeSongId } from "@/lib/youtubeSongs";

type ChristmasLiveSearch = { testNow?: string };

export const Route = createFileRoute("/christmas-live")({
  staticData: { sitemap: true },
  validateSearch: (search: Record<string, unknown>): ChristmasLiveSearch => ({
    ...(typeof search["testNow"] === "string" ? { testNow: search["testNow"] } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Coolerup Christmas Live — Dec 25" },
      {
        name: "description",
        content:
          "Coolerup Christmas Live: singers from the community, live on one stage, Dec 25 at 6 PM through Dec 27 at 6 PM. Set a reminder and join the stage.",
      },
      { property: "og:title", content: "Coolerup Christmas Live \u2014 Dec 25" },
      {
        property: "og:description",
        content:
          "Coolerup Christmas Live: singers from the community, live on one stage, Dec 25 from 12 PM to 11:59 PM. Set a reminder and join the stage.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://coolerup.lovable.app/christmas-live" }],
  }),
  component: ChristmasLivePage,
});

function ChristmasLivePage() {
  const auth = useAuth();
  const now = useChristmasLiveClock();
  const data = useChristmasLiveStage();
  const { testNow } = Route.useSearch();

  const phase = christmasLivePhase(now);
  const showStageCountdown = isChristmasLiveCountdownVisible(now);
  const countdown = christmasLiveCountdown(now);
  const performer = currentPerformer(data.performers, data.state);
  const upNext = queuedPerformers(data.performers)[0] ?? null;

  const [stageOpen, setStageOpen] = useState(false);
  const [remind, setRemind] = useState(false);
  const [going, setGoing] = useState(false);
  const [savingReminder, setSavingReminder] = useState(false);
  const [testClockOn, setTestClockOn] = useState(false);
  const [clockReady, setClockReady] = useState(false);
  useEffect(() => setClockReady(true), []);

  // Owner-only test clock, so the after-the-stage state can be seen off-season.
  useEffect(() => {
    if (!testNow) return;
    if (!isChristmasTestOwner(auth.handle)) return;
    setChristmasLiveTestClock(testNow);
    setTestClockOn(true);
  }, [testNow, auth.handle]);

  useEffect(() => {
    setTestClockOn(hasChristmasLiveTestClock());
  }, [now]);

  // Load the saved reminder row.
  useEffect(() => {
    if (!auth.user?.id || !data.event?.id) return;
    let cancelled = false;
    void loadEventReminder(auth.user.id, data.event.id).then((row) => {
      if (cancelled) return;
      setRemind(Boolean(row?.remind));
      setGoing(Boolean(row?.going));
    });
    return () => {
      cancelled = true;
    };
  }, [auth.user?.id, data.event?.id]);

  const saveReminder = useCallback(
    async (next: { remind?: boolean; going?: boolean }) => {
      if (!auth.user) {
        toast.error("Sign in to save this event");
        return;
      }
      const nextRemind = next.remind ?? remind;
      const nextGoing = next.going ?? going;
      setSavingReminder(true);
      const result = await saveEventReminder(nextRemind, nextGoing);
      setSavingReminder(false);
      if (!result.ok) {
        toast.error(result.error ?? "Couldn't save that");
        return;
      }
      setRemind(nextRemind);
      setGoing(nextGoing);
      if (next.remind) toast.success("Reminder set. We'll ping you Dec 24 and 30 min before.");
      else if (next.going) toast.success("You're going! See you on the 25th 🎄");
      else toast.success("Saved");
    },
    [auth.user, going, remind],
  );

  const singers = useMemo(
    () => [...data.performers].sort((a, b) => a.position - b.position),
    [data.performers],
  );
  const [singerSounds, setSingerSounds] = useState<Record<string, Sound>>({});
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewYtRef = useRef(false);

  const stopLineupPreview = useCallback(() => {
    previewAudioRef.current?.pause();
    previewAudioRef.current = null;
    if (previewYtRef.current) {
      previewYtRef.current = false;
      stopYouTubeAudio();
    }
    setPreviewingId(null);
  }, []);

  useEffect(() => stopLineupPreview, [stopLineupPreview]);

  useEffect(() => {
    if (stageOpen) stopLineupPreview();
  }, [stageOpen, stopLineupPreview]);

  const singersKey = singers.map((s) => `${s.id}:${s.song_title}:${s.rights_note ?? ""}`).join("|");

  useEffect(() => {
    if (singers.length === 0) {
      setSingerSounds({});
      return;
    }
    let cancelled = false;
    void Promise.all(
      singers.map(async (singer) => [singer.id, await resolveStagePerformerSound(singer)] as const),
    ).then((entries) => {
      if (cancelled) return;
      const next: Record<string, Sound> = {};
      for (const [id, sound] of entries) {
        if (sound) next[id] = sound;
      }
      setSingerSounds(next);
    });
    return () => {
      cancelled = true;
    };
  }, [singers, singersKey]);

  const toggleLineupPreview = useCallback(
    async (singerId: string, sound: Sound) => {
      if (previewingId === singerId) {
        stopLineupPreview();
        return;
      }
      stopLineupPreview();
      if (isYouTubeSound(sound)) {
        const ytId = youtubeSongId(sound);
        if (!ytId) {
          toast.error("Couldn't preview this sound");
          return;
        }
        previewYtRef.current = true;
        setPreviewingId(singerId);
        void loadYouTubeAudio(ytId, true, { volume: 100 }).catch(() => {
          previewYtRef.current = false;
          setPreviewingId((cur) => (cur === singerId ? null : cur));
          toast.error("Tap again to preview this sound");
        });
        return;
      }
      const url = await soundAudioUrl(sound);
      if (!url) {
        toast.error("Couldn't preview this sound");
        return;
      }
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      setPreviewingId(singerId);
      audio.onended = () => setPreviewingId((cur) => (cur === singerId ? null : cur));
      void Promise.resolve(audio.play()).catch(() => {
        setPreviewingId(null);
        toast.error("Tap again to preview this sound");
      });
    },
    [previewingId, stopLineupPreview],
  );

  const canJoin = phase === "live";

  return (
    <div className="min-h-screen bg-black text-white">
      {/* Header */}
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/10 bg-black/85 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur">
        <Link
          to="/"
          aria-label="Back to Coolerup"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-black">{CHRISTMAS_LIVE_TITLE}</h1>
          <p className="text-[11px] font-bold text-white/50">Dec 25–27 · every year</p>
        </div>
        {phase === "live" && (
          <span className="flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> Live
          </span>
        )}
      </header>

      <main className="mx-auto w-full max-w-2xl px-4 pb-28 pt-4">
        {/* Hero */}
        <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-black p-5">
          {/* The land itself, so arriving here puts you in the place. */}
          <div className="absolute inset-0">
            <StageLand live={phase === "live"} />
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/25" />
          <div className="absolute inset-x-0 top-0 flex justify-between px-2 pt-2">
            {Array.from({ length: 14 }).map((_, index) => (
              <span
                key={index}
                className="h-1.5 w-1.5 animate-pulse rounded-full"
                style={{
                  backgroundColor: ["#ef4444", "#22c55e", "#facc15", "#38bdf8"][index % 4],
                  animationDelay: `${(index % 5) * 200}ms`,
                }}
              />
            ))}
          </div>

          <div className="relative pt-4">
            <p className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-200/80">
              🎄 Christmas on Coolerup
            </p>
            <h2 className="mt-1 text-2xl font-black leading-tight">{CHRISTMAS_LIVE_TITLE}</h2>
            <p className="mt-2 max-w-md text-sm text-white/70">
              {data.event?.tagline ?? "Singers from the Coolerup community, live on one stage."}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5">
                <CalendarDays className="h-3.5 w-3.5" /> {christmasLiveDateLabel(now)}
              </span>
              <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5">
                <Repeat className="h-3.5 w-3.5" /> Recurring yearly
              </span>
              <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5">
                <Users className="h-3.5 w-3.5" /> {singers.length} singers
              </span>
            </div>

            {/* Phase block: wait for hydration before reading the pinned clock. */}
            {clockReady && (
              <div className="mt-5">
              {phase === "live" ? (
                <div className="flex flex-col gap-2">
                  <Button
                    onClick={() => setStageOpen(true)}
                    className="h-12 w-full gap-2 rounded-full bg-red-600 text-base font-black text-white hover:bg-red-500"
                  >
                    <Mic className="h-5 w-5" /> JOIN LIVE
                  </Button>
                  <p className="text-center text-[11px] font-bold text-white/50">
                    {performer
                      ? `On stage now: @${performer.username} — ${performer.song_title}`
                      : upNext
                        ? `Up first: @${upNext.username} — ${upNext.song_title}`
                        : "Waiting for the host to bring the first singer on stage"}
                  </p>
                </div>
              ) : showStageCountdown ? (
                <div className="rounded-2xl border border-white/10 bg-black/40 p-4">
                  <p className="text-[11px] font-black uppercase tracking-widest text-white/40">
                    Stage opens in
                  </p>
                  <div className="mt-1 flex items-baseline gap-2 font-black tabular-nums">
                    <span className="text-3xl">{countdown.days}d</span>
                    <span className="text-2xl">{countdown.hours}h</span>
                    <span className="text-2xl">{countdown.minutes}m</span>
                    <span className="text-2xl text-white/60">{countdown.seconds}s</span>
                  </div>
                  <p className="mt-1 text-[11px] text-white/50">
                    Dec 25, 6:00 PM – Dec 27, 6:00 PM. It comes back every year by itself.
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl border border-white/10 bg-black/40 p-4">
                  <p className="text-sm font-black">
                    {phase === "after" ? "Christmas Live has ended" : "Christmas Live returns Dec 25"}
                  </p>
                  <p className="mt-1 text-[11px] text-white/50">
                    The next countdown starts November 1.
                  </p>
                </div>
              )}
              </div>
            )}

            {/* Reminder + Going */}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button
                variant={remind ? "default" : "secondary"}
                disabled={savingReminder}
                onClick={() => void saveReminder({ remind: !remind })}
                className={cn(
                  "h-11 gap-2 rounded-full font-bold",
                  remind && "bg-white text-black hover:bg-white/90",
                )}
              >
                {savingReminder ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : remind ? (
                  <BellRing className="h-4 w-4" />
                ) : (
                  <Bell className="h-4 w-4" />
                )}
                {remind ? "Reminder on" : "Set reminder"}
              </Button>
              <Button
                variant={going ? "default" : "secondary"}
                disabled={savingReminder}
                onClick={() => void saveReminder({ going: !going })}
                className={cn(
                  "h-11 gap-2 rounded-full font-bold",
                  going && "bg-white text-black hover:bg-white/90",
                )}
              >
                <Check className="h-4 w-4" />
                {going ? "You're going" : "Going"}
              </Button>
            </div>
          </div>
        </section>

        {/* Singers */}
        <section className="mt-6">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-black">Singers</h3>
            <span className="text-[11px] font-bold text-white/40">
              {singers.length}/10 on the queue
            </span>
          </div>
          <p className="mb-3 text-[11px] text-white/50">
            Singers:{" "}
            {singers.length > 0
              ? singers.map((singer) => `@${singer.username}`).join(", ")
              : "lineup coming soon"}
          </p>

          <div className="flex flex-col gap-2">
            {singers.length === 0 && (
              <p className="rounded-2xl border border-white/10 bg-white/5 p-4 text-sm text-white/50">
                No singers queued yet.
              </p>
            )}
            {singers.map((singer) => {
              const linkedSound = singerSounds[singer.id] ?? null;
              const isPlayingSound = previewingId === singer.id;
              return (
                <div
                  key={singer.id}
                  className={cn(
                    "flex items-center gap-3 rounded-2xl border p-3",
                    singer.status === "on_stage"
                      ? "border-red-500/50 bg-red-500/10"
                      : singer.status === "done"
                        ? "border-white/5 bg-white/[0.02] opacity-60"
                        : "border-white/10 bg-white/5",
                  )}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-black">
                    {singer.position}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-black">@{singer.username}</p>
                    <p className="truncate text-[11px] text-white/60">
                      {singer.song_title} · {songKindLabel(singer.song_kind)}
                    </p>
                    {linkedSound && (
                      <Link
                        to="/sound/$soundId"
                        params={{ soundId: linkedSound.id }}
                        className="mt-1 inline-flex max-w-full items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-white/20"
                      >
                        <Music className="h-3 w-3 shrink-0" />
                        <span className="truncate">{linkedSound.title}</span>
                      </Link>
                    )}
                  </div>
                  {linkedSound && (
                    <button
                      type="button"
                      onClick={() => void toggleLineupPreview(singer.id, linkedSound)}
                      aria-label={
                        isPlayingSound ? `Pause ${linkedSound.title}` : `Play ${linkedSound.title}`
                      }
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
                    >
                      {isPlayingSound ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current" />
                      )}
                    </button>
                  )}
                  {singer.status === "on_stage" && (
                    <span className="flex items-center gap-1 rounded-full bg-red-600 px-2 py-1 text-[10px] font-black">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> ON STAGE
                    </span>
                  )}
                  {singer.status === "done" && (
                    <span className="text-[10px] font-black uppercase text-white/40">Done</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Rules */}
        <section className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-4">
          <h3 className="flex items-center gap-2 text-sm font-black">
            <ShieldCheck className="h-4 w-4 text-emerald-300" /> Singing rules
          </h3>
          <ul className="mt-2 flex flex-col gap-1.5">
            {STAGE_SINGING_RULES.map((rule) => (
              <li key={rule} className="flex gap-2 text-[12px] leading-snug text-white/70">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
                {rule}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-white/40">
            Stage chat and stage audio are checked by Auto Moderation, the same as normal Live.
          </p>
        </section>

        {/* Admin queue manager */}
        {auth.isAdmin && <AdminQueue data={data} />}

        {testClockOn && (
          <div className="mt-6 flex items-center justify-between rounded-2xl border border-amber-400/30 bg-amber-400/10 p-3">
            <p className="text-[11px] font-bold text-amber-200">
              Test clock: {now.toLocaleString()}
            </p>
            <button
              type="button"
              onClick={() => {
                setChristmasLiveTestClock(null);
                setTestClockOn(false);
              }}
              className="flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-black"
            >
              <X className="h-3 w-3" /> Clear
            </button>
          </div>
        )}
      </main>

      <ConcertStage
        open={stageOpen && canJoin}
        onClose={() => setStageOpen(false)}
        userId={auth.user?.id}
        username={auth.handle}
        isAdmin={auth.isAdmin}
        phase={phase}
        data={data}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Admin queue                                                               */
/* -------------------------------------------------------------------------- */

function AdminQueue({ data }: { data: StageData }) {
  const [username, setUsername] = useState("");
  const [song, setSong] = useState("");
  const [selectedSound, setSelectedSound] = useState<Sound | null>(null);
  const [soundPickerOpen, setSoundPickerOpen] = useState(false);
  const [kind, setKind] = useState<string>("original");
  const [rights, setRights] = useState("");
  const [busy, setBusy] = useState(false);

  const singers = [...data.performers].sort((a, b) => a.position - b.position);

  async function add() {
    if (!username.trim() || !song.trim()) {
      toast.error("Add a username and the song they'll sing");
      return;
    }
    setBusy(true);
    const result = await addStagePerformer({
      username,
      songTitle: song,
      songKind: kind,
      rightsNote: rights,
      soundId: selectedSound?.id ?? null,
    });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.error ?? "Couldn't add that singer");
      return;
    }
    setUsername("");
    setSong("");
    setSelectedSound(null);
    setRights("");
    toast.success("Singer added to the queue");
    await data.reload();
  }

  async function run(action: () => Promise<{ ok: boolean; error?: string }>, message: string) {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      toast.error(result.error ?? "That didn't work");
      return;
    }
    toast.success(message);
    await data.reload();
  }

  return (
    <section className="mt-6 rounded-2xl border border-white/15 bg-white/[0.04] p-4">
      <h3 className="flex items-center gap-2 text-sm font-black">
        <Sparkles className="h-4 w-4 text-amber-200" /> Host controls
      </h3>
      <p className="mt-1 text-[11px] text-white/50">
        Add up to 10 singers. Pick a sound from Coolerup Sounds or type a song title.
      </p>

      <div className="mt-3 grid gap-2">
        <input
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          placeholder="Coolerup username"
          className="h-10 rounded-xl bg-white/10 px-3 text-sm placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-white/30"
        />
        <div className="flex gap-2">
          <input
            value={song}
            onChange={(event) => {
              const nextTitle = event.target.value;
              setSong(nextTitle);
              if (selectedSound && nextTitle.trim() !== selectedSound.title) {
                setSelectedSound(null);
              }
            }}
            placeholder="Song they will sing"
            className="h-10 min-w-0 flex-1 rounded-xl bg-white/10 px-3 text-sm placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-white/30"
          />
          <button
            type="button"
            onClick={() => setSoundPickerOpen(true)}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-bold text-white transition hover:bg-white/25"
          >
            <Music className="h-3.5 w-3.5 text-amber-200" />
            {selectedSound ? "Change sound" : "Use Sound"}
          </button>
        </div>
        {selectedSound && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5 font-bold text-amber-100">
              <Music className="h-3.5 w-3.5 shrink-0 text-amber-200" />
              <span className="truncate">
                Sound: {selectedSound.title} (@{selectedSound.creator_username})
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSelectedSound(null)}
              aria-label="Clear selected sound"
              className="shrink-0 text-white/60 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <select
          value={kind}
          onChange={(event) => setKind(event.target.value)}
          className="h-10 rounded-xl bg-white/10 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-white/30"
        >
          {SONG_KINDS.map((option) => (
            <option key={option.id} value={option.id} className="bg-neutral-900">
              {option.label}
            </option>
          ))}
        </select>
        <input
          value={rights}
          onChange={(event) => setRights(event.target.value)}
          placeholder="Rights note (optional)"
          className="h-10 rounded-xl bg-white/10 px-3 text-sm placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-white/30"
        />
        <Button
          onClick={() => void add()}
          disabled={busy || singers.length >= 10}
          className="h-10 gap-2 rounded-xl bg-white font-black text-black hover:bg-white/90"
        >
          <Plus className="h-4 w-4" /> Add to queue
        </Button>
      </div>

      <SoundPickerDialog
        open={soundPickerOpen}
        onOpenChange={setSoundPickerOpen}
        selectedSound={selectedSound}
        showChristmasSounds
        title="Choose stage sound"
        noneHeading="Custom song title"
        originalLabel="Type a song name instead"
        description="Pick a Christmas sound, Coolerup sound, YouTube Music track, or record/upload your own."
        onSelect={(picked) => {
          setSelectedSound(picked);
          if (picked) {
            setSong(picked.title);
            if (picked.creator_username === "coolerup" && picked.title.startsWith("Christmas - ")) {
              setKind("public_domain");
            }
          }
        }}
      />

      <div className="mt-4 flex flex-col gap-2">
        {singers.map((singer) => (
          <div
            key={singer.id}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 p-2"
          >
            <span className="w-5 text-center text-[11px] font-black text-white/40">
              {singer.position}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-black">@{singer.username}</p>
              <p className="truncate text-[10px] text-white/50">{singer.song_title}</p>
            </div>
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(() => bringOnStage(singer.id), `@${singer.username} is on stage`)
              }
              className="h-7 gap-1 rounded-full bg-white px-2 text-[10px] font-black text-black hover:bg-white/90"
            >
              <Mic className="h-3 w-3" /> Bring on stage
            </Button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() => removeStagePerformer(singer.id), "Removed from the queue")
              }
              aria-label={`Remove @${singer.username}`}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/60 hover:text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      <Button
        variant="secondary"
        disabled={busy}
        onClick={() => void run(nextSinger, "Next singer is on stage")}
        className="mt-3 h-10 w-full gap-2 rounded-xl font-black"
      >
        <ChevronRight className="h-4 w-4" /> Next singer
      </Button>
      <p className="mt-2 flex items-center gap-1 text-[10px] text-white/40">
        <Clock className="h-3 w-3" /> Next singer finishes the current set and brings the next
        queued singer on stage.
      </p>
    </section>
  );
}
