import { useEffect, useRef, useState } from "react";
import {
  Loader2,
  Music,
  Pause,
  Play,
  Search,
  SkipBack,
  SkipForward,
  TriangleAlert,
} from "lucide-react";
import { getAllSounds, soundAudioUrl } from "@/lib/sounds";

const API = "https://api.audius.co/v1";
const APP = "coolerup";

export type Track = {
  id: string;
  title: string;
  artist: string;
  art?: string | undefined;
  url: string;
};

export const MGK_VIDEOS = [
  { id: "J_n01uvyhI8", title: "my ex's best friend (feat. blackbear)" },
  { id: "0tn6nWYNK3Q", title: "forget me too (feat. Halsey)" },
  { id: "yh_ydvIJAxg", title: "emo girl (feat. WILLOW)" },
  { id: "wSdT-SArM2Q", title: "Bloody Valentine" },
  { id: "vHiFxhPs2TQ", title: "Bloody Valentine (Acoustic)" },
];

type AudiusTrack = {
  id: string | number;
  title: string;
  is_streamable?: boolean;
  user?: { name?: string };
  artwork?: Record<string, string | undefined>;
};

export async function fetchTracks(query: string): Promise<Track[]> {
  const path = query.trim()
    ? `/tracks/search?query=${encodeURIComponent(query.trim())}&`
    : "/tracks/trending?";
  const res = await fetch(`${API}${path}limit=20&app_name=${APP}`);
  if (!res.ok) throw new Error("Music service unavailable");
  const json = (await res.json()) as { data?: AudiusTrack[] };
  return (json.data ?? [])
    .filter((t) => t.is_streamable !== false)
    .map((t) => ({
      id: String(t.id),
      title: t.title,
      artist: t.user?.name ?? "Unknown",
      art: t.artwork?.["150x150"],
      url: `${API}/tracks/${t.id}/stream?app_name=${APP}`,
    }));
}

/** Every original sound uploaded to Coolerup, as playable tracks. */
export async function fetchSoundTracks(query = ""): Promise<Track[]> {
  const sounds = await getAllSounds(150);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? sounds.filter(
        (s) => s.title.toLowerCase().includes(q) || s.creator_username.toLowerCase().includes(q),
      )
    : sounds;

  // Resolve signed URLs in small batches - 150 at once trips storage rate limits.
  const tracks: Track[] = [];
  const BATCH = 12;
  for (let i = 0; i < filtered.length; i += BATCH) {
    const resolved = await Promise.all(
      filtered.slice(i, i + BATCH).map(async (s): Promise<Track | null> => {
        const url = await soundAudioUrl(s);
        if (!url) return null;
        return { id: `sound:${s.id}`, title: s.title, artist: `@${s.creator_username}`, url };
      }),
    );
    for (const t of resolved) if (t) tracks.push(t);
  }
  return tracks;
}

export function useMusicPlayer() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const list = useRef<Track[]>([]);
  const indexRef = useRef(0);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"songs" | "sounds">("songs");
  const started = useRef(false);

  const play = (i: number) => {
    const el = audio.current;
    const t = list.current[i];
    if (!el || !t) return;
    indexRef.current = i;
    setIndex(i);
    el.src = t.url;
    void el.play().catch(() => setPlaying(false));
  };

  useEffect(() => {
    const el = new Audio();
    audio.current = el;
    el.addEventListener("timeupdate", () => setTime(el.currentTime));
    el.addEventListener("loadedmetadata", () => setDuration(el.duration || 0));
    el.addEventListener("play", () => setPlaying(true));
    el.addEventListener("pause", () => setPlaying(false));
    el.addEventListener("ended", () => {
      if (list.current.length) play((indexRef.current + 1) % list.current.length);
    });
    el.addEventListener("error", () => {
      if (el.src) setError("Couldn't play that song. Try another.");
    });
    return () => {
      el.pause();
      el.removeAttribute("src");
    };
  }, []);

  const search = async (query: string) => {
    setLoading(true);
    setError("");
    setMode("songs");
    try {
      const next = await fetchTracks(query);
      list.current = next;
      setTracks(next);
      if (!next.length) setError("No songs found.");
    } catch {
      setError("Couldn't load songs. Check your connection.");
    } finally {
      setLoading(false);
    }
  };

  /** Load every original sound in the app into the same player queue. */
  const loadSounds = async (query = "") => {
    setLoading(true);
    setError("");
    setMode("sounds");
    try {
      const next = await fetchSoundTracks(query);
      list.current = next;
      setTracks(next);
      if (!next.length) setError("No sounds yet. Upload a video to create one.");
    } catch {
      setError("Couldn't load sounds. Check your connection.");
    } finally {
      setLoading(false);
    }
  };

  const n = () => list.current.length;
  return {
    tracks,
    index,
    playing,
    time,
    duration,
    loading,
    error,
    mode,
    search,
    play,
    loadSounds,
    ensureLoaded() {
      if (!started.current) {
        started.current = true;
        void search("");
      }
    },
    toggle() {
      const el = audio.current;
      if (!el || !n()) return;
      if (!el.src) play(indexRef.current);
      else if (el.paused) void el.play();
      else el.pause();
    },
    next: () => n() && play((indexRef.current + 1) % n()),
    prev: () => n() && play((indexRef.current - 1 + n()) % n()),
    seek(v: number) {
      if (audio.current) audio.current.currentTime = v;
    },
  };
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function MusicPlayer({
  player,
  open,
}: {
  player: ReturnType<typeof useMusicPlayer>;
  open: boolean;
}) {
  const [q, setQ] = useState("");
  const [showYt, setShowYt] = useState(false);
  const [yt, setYt] = useState(MGK_VIDEOS[0]!);
  const { ensureLoaded } = player;
  useEffect(() => {
    if (open) ensureLoaded();
  }, [open]);
  const current = player.tracks[player.index];
  const started = player.playing || player.time > 0;
  return (
    <div
      data-testid="create-sheet-music-card"
      className="box-border w-full min-w-0 overflow-hidden rounded-2xl border border-white/10 px-4 py-3"
    >
      <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-zinc-500">
        <Music className="h-3.5 w-3.5 shrink-0" /> Music
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void (player.mode === "sounds" ? player.loadSounds(q) : player.search(q));
        }}
        className="mb-3 box-border flex w-full min-w-0 items-center gap-2 rounded-full bg-white/5 px-3"
      >
        <Search className="h-4 w-4 shrink-0 text-zinc-500" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={
            player.mode === "sounds" ? "Search sounds or creators" : "Search songs or artists"
          }
          className="h-9 w-full min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-zinc-500"
        />
      </form>
      <div
        data-testid="music-pills-row"
        className="mb-3 box-border flex w-full min-w-0 flex-wrap gap-2 overflow-x-hidden"
      >
        {(
          [
            ["MGK", "mgk machine gun kelly"],
            ["Trending", ""],
          ] as [string, string][]
        ).map(([label, query]) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              setQ(query);
              setShowYt(false);
              void player.search(query);
            }}
            className="max-w-full shrink-0 rounded-full bg-white/5 px-3 py-1 text-xs font-semibold text-white hover:bg-white/10"
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setQ("");
            setShowYt(false);
            void player.loadSounds("");
          }}
          className={`max-w-full shrink-0 rounded-full px-3 py-1 text-xs font-semibold text-white ${player.mode === "sounds" ? "bg-primary" : "bg-white/5 hover:bg-white/10"}`}
        >
          Sounds
        </button>
        <button
          type="button"
          onClick={() => {
            if (!showYt && player.playing) player.toggle();
            setShowYt(!showYt);
          }}
          className={`max-w-full shrink-0 rounded-full px-3 py-1 text-xs font-semibold text-white ${showYt ? "bg-primary" : "bg-white/5 hover:bg-white/10"}`}
        >
          MGK on YouTube
        </button>
      </div>
      {showYt && (
        <div className="mb-3 w-full min-w-0 overflow-hidden">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
            <iframe
              key={yt.id}
              src={`https://www.youtube-nocookie.com/embed/${yt.id}?autoplay=1&playsinline=1`}
              title={yt.title}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
              className="absolute inset-0 h-full w-full"
            />
          </div>
          {/* This is a plain inline embed, so it still stops when the tab is
              hidden. YouTube songs opened from the Music tab use the shared
              player and keep going for VIPs. */}
          <div className="mt-2 box-border flex w-full min-w-0 items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <p className="min-w-0 flex-1 break-words text-[11px] leading-snug text-amber-200">
              This preview pauses in the background. Open YouTube songs from the Music tab to keep
              them playing while you browse — background play is a VIP perk.
            </p>
          </div>
          <div className="mt-2 max-h-32 w-full min-w-0 space-y-1 overflow-y-auto overflow-x-hidden">
            {MGK_VIDEOS.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setYt(v)}
                className={`block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm ${v.id === yt.id ? "bg-white/10 font-semibold" : "hover:bg-white/5"}`}
              >
                {v.title}
              </button>
            ))}
          </div>
        </div>
      )}
      {started && current && (
        <div className="mb-3 w-full min-w-0 overflow-hidden">
          <p className="w-full truncate text-sm font-semibold">
            {current.title} <span className="font-normal text-zinc-400">· {current.artist}</span>
          </p>
          <input
            type="range"
            min={0}
            max={player.duration || 0}
            step={0.1}
            value={Math.min(player.time, player.duration || 0)}
            onChange={(e) => player.seek(Number(e.target.value))}
            aria-label="Seek"
            className="mt-2 w-full accent-primary"
          />
          <div className="flex justify-between text-xs text-zinc-500">
            <span>{fmt(player.time)}</span>
            <span>{fmt(player.duration)}</span>
          </div>
          <div className="mt-1 flex items-center justify-center gap-5">
            <button type="button" onClick={player.prev} aria-label="Previous">
              <SkipBack className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={player.toggle}
              aria-label={player.playing ? "Pause" : "Play"}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-primary"
            >
              {player.playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
            </button>
            <button type="button" onClick={player.next} aria-label="Next">
              <SkipForward className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
      {player.loading ? (
        <div className="flex justify-center py-4">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
        </div>
      ) : player.error ? (
        <p className="py-2 text-sm text-zinc-500">{player.error}</p>
      ) : (
        <div className="max-h-48 w-full min-w-0 space-y-1 overflow-y-auto overflow-x-hidden">
          {player.tracks.map((t, i) => (
            <button
              key={t.id}
              type="button"
              data-testid="music-track-row"
              onClick={() => player.play(i)}
              className={`box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-xl p-2 text-left ${started && i === player.index ? "bg-white/10" : "hover:bg-white/5"}`}
            >
              {t.art ? (
                <img
                  src={t.art}
                  alt=""
                  className="h-12 w-12 min-w-[48px] shrink-0 rounded-xl object-cover"
                />
              ) : (
                <span className="flex h-12 w-12 min-w-[48px] shrink-0 items-center justify-center rounded-xl bg-white/10">
                  <Music className="h-5 w-5" />
                </span>
              )}
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-sm font-semibold text-white">
                  {t.title}
                </span>
                <span className="block w-full truncate text-xs text-zinc-400">{t.artist}</span>
              </span>
              {started && i === player.index && player.playing && (
                <Play className="h-3.5 w-3.5 shrink-0 fill-current text-primary" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
