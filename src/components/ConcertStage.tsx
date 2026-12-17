import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  Check,
  ChevronRight,
  Flag,
  Gift,
  Heart,
  Mic,
  MicOff,
  Music,
  Pause,
  Play,
  Send,
  Share2,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { SoundPickerDialog } from "@/components/SoundPickerDialog";
import { StageLand } from "@/components/StageLand";
import { supabase } from "@/integrations/supabase/client";
import { CHRISTMAS_GIFTS, type ChristmasGift } from "@/lib/christmas";
import {
  CHRISTMAS_LIVE_TITLE,
  STAGE_SINGING_RULES,
  songKindLabel,
  type ChristmasLivePhase,
} from "@/lib/christmasLive";
import { reportContent } from "@/lib/moderation";
import { liveViewerId } from "@/lib/liveDirectory";
import { canMixSound, createSoundTrack, type SoundTrack } from "@/lib/sound-mixer";
import { isYouTubeSound, soundAudioUrl, type Sound } from "@/lib/sounds";
import {
  bringOnStage,
  currentPerformer,
  endStage,
  nextSinger,
  queuedPerformers,
  resolveStagePerformerSound,
  type StageData,
  type StagePerformer,
} from "@/lib/stage";
import { cn } from "@/lib/utils";
import { loadYouTubeAudio, stopYouTubeAudio } from "@/lib/youtubeAudio";
import { youtubeSongId } from "@/lib/youtubeSongs";

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

type ChatMessage = {
  id: string;
  username: string;
  body: string;
  at: number;
  self?: boolean;
  system?: boolean;
  gift?: boolean;
};

type GiftPayload = {
  id: string;
  giftId: string;
  sender: string;
  at: number;
};

type HeartPayload = { id: string; drift: number; sender: string };

type StageSoundPayload = {
  sound: Sound | null;
  playing: boolean;
  by: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  userId?: string | undefined;
  username?: string | null;
  isAdmin: boolean;
  phase: ChristmasLivePhase;
  data: StageData;
};

const ICE: RTCConfiguration = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

const CHAT_LIMIT = 200;

/* -------------------------------------------------------------------------- */
/*  Stage backdrop                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The land the stage stands in, plus the string of lights along the top.
 *
 * `StageLand` draws the whole place — sky, moon, aurora, mountains, village,
 * trees, snow and the stage structure itself. This wrapper only adds the row of
 * lights pinned to the top edge of the screen and the dark gradient behind the
 * header so the event name stays readable against the sky.
 */
function StageBackdrop({ live }: { live: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <StageLand live={live} />
      <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/70 to-transparent" />
      <div className="absolute inset-x-0 top-0 flex justify-between px-1 pt-1">
        {Array.from({ length: 18 }).map((_, index) => (
          <span
            key={index}
            className="h-2 w-2 animate-pulse rounded-full"
            style={{
              backgroundColor: ["#ef4444", "#22c55e", "#facc15", "#38bdf8"][index % 4],
              animationDelay: `${(index % 6) * 180}ms`,
              boxShadow: "0 0 8px currentColor",
              color: ["#ef4444", "#22c55e", "#facc15", "#38bdf8"][index % 4],
            }}
          />
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Concert stage                                                             */
/* -------------------------------------------------------------------------- */

export function ConcertStage({ open, onClose, userId, username, isAdmin, phase, data }: Props) {
  const performer = currentPerformer(data.performers, data.state);
  const upNext = queuedPerformers(data.performers)[0] ?? null;
  const myTurn = Boolean(userId && performer?.user_id && performer.user_id === userId);

  const room = useRef<RealtimeChannel | null>(null);
  const cam = useRef<RealtimeChannel | null>(null);
  const peers = useRef<Map<string, RTCPeerConnection>>(new Map());
  const localStream = useRef<MediaStream | null>(null);
  const rawCamStream = useRef<MediaStream | null>(null);
  const performerTrackRef = useRef<SoundTrack | null>(null);
  const releaseMixRef = useRef<(() => void) | null>(null);
  const stageAudioRef = useRef<HTMLAudioElement | null>(null);
  const stageYtRef = useRef(false);
  const performerYtRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const viewerToken = useRef(liveViewerId());

  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [myStream, setMyStream] = useState<MediaStream | null>(null);
  const [broadcasting, setBroadcasting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [camError, setCamError] = useState("");
  const [viewers, setViewers] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [hearts, setHearts] = useState<{ id: number; drift: number }[]>([]);
  const [giftFeed, setGiftFeed] = useState<GiftPayload[]>([]);
  const [giftOpen, setGiftOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Coolerup Sounds integration: host stage sound + active performer backing sound.
  const [stageSound, setStageSound] = useState<Sound | null>(null);
  const [stageSoundPlaying, setStageSoundPlaying] = useState(false);
  const [stageSoundMuted, setStageSoundMuted] = useState(false);
  const [stageSoundPickerOpen, setStageSoundPickerOpen] = useState(false);
  const [performerSound, setPerformerSound] = useState<Sound | null>(null);
  const [performerSoundPlaying, setPerformerSoundPlaying] = useState(false);
  const [performerSoundMuted, setPerformerSoundMuted] = useState(false);
  const [performerPickerOpen, setPerformerPickerOpen] = useState(false);

  const pushMessage = useCallback((message: ChatMessage) => {
    setMessages((current) => [...current.slice(-CHAT_LIMIT + 1), message]);
  }, []);

  /* ------------------------------- presence ------------------------------- */

  useEffect(() => {
    if (!open) return;
    const channel = supabase.channel("coolerup-christmas-stage-viewers", {
      config: { presence: { key: viewerToken.current } },
    });
    channel
      .on("presence", { event: "sync" }, () => {
        setViewers(Object.keys(channel.presenceState()).length);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void channel.track({ username: username ?? "guest", at: Date.now() });
        }
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [open, username]);

  /* ----------------------------- chat / gifts ----------------------------- */

  useEffect(() => {
    if (!open) return;
    const channel = supabase.channel("coolerup-christmas-stage", {
      config: { broadcast: { self: false } },
    });
    channel
      .on("broadcast", { event: "stage-chat" }, ({ payload }: { payload: ChatMessage }) => {
        if (!payload?.id || !payload.body) return;
        pushMessage({ ...payload, body: String(payload.body).slice(0, 240) });
      })
      .on("broadcast", { event: "stage-gift" }, ({ payload }: { payload: GiftPayload }) => {
        if (!payload?.id) return;
        setGiftFeed((current) => [...current.slice(-30), payload]);
        const gift = CHRISTMAS_GIFTS.find((g) => g.id === payload.giftId);
        if (gift) {
          pushMessage({
            id: `${payload.id}-line`,
            username: payload.sender,
            body: `sent ${gift.emoji} ${gift.name}`,
            at: payload.at,
            gift: true,
          });
        }
      })
      .on("broadcast", { event: "stage-heart" }, ({ payload }: { payload: HeartPayload }) => {
        if (!payload?.id) return;
        setHearts((current) => [
          ...current.slice(-40),
          { id: Number(payload.id) || Date.now(), drift: payload.drift },
        ]);
      })
      .on("broadcast", { event: "stage-sound" }, ({ payload }: { payload: StageSoundPayload }) => {
        if (!payload) return;
        setStageSound(payload.sound ?? null);
        setStageSoundPlaying(Boolean(payload.sound && payload.playing));
      })
      .subscribe();
    room.current = channel;
    return () => {
      void supabase.removeChannel(channel);
      room.current = null;
    };
  }, [open, pushMessage]);

  // Hearts clean themselves up.
  useEffect(() => {
    if (hearts.length === 0) return;
    const timer = window.setTimeout(() => setHearts((current) => current.slice(1)), 2200);
    return () => window.clearTimeout(timer);
  }, [hearts]);

  /* ------------------------------ stage video ----------------------------- */

  // Audience: watch whoever is on stage right now.
  useEffect(() => {
    if (!open || !performer?.user_id || performer.user_id === userId) {
      setRemoteStream(null);
      setConnecting(false);
      return;
    }
    const hostId = performer.user_id;
    setConnecting(true);
    const channel = supabase.channel(`coolerup-stage-cam-${hostId}`, {
      config: { broadcast: { self: false } },
    });

    channel
      .on(
        "broadcast",
        { event: "host-offer" },
        async ({ payload }: { payload: { to: string; sdp: RTCSessionDescriptionInit } }) => {
          if (payload.to !== viewerToken.current) return;
          const peer = new RTCPeerConnection(ICE);
          peers.current.set(hostId, peer);
          peer.ontrack = (event) => {
            setRemoteStream(event.streams[0] ?? null);
            setConnecting(false);
          };
          peer.onicecandidate = (event) => {
            if (event.candidate)
              void channel.send({
                type: "broadcast",
                event: "viewer-candidate",
                payload: { viewerId: viewerToken.current, candidate: event.candidate.toJSON() },
              });
          };
          await peer.setRemoteDescription(payload.sdp).catch(() => {});
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          void channel.send({
            type: "broadcast",
            event: "viewer-answer",
            payload: { viewerId: viewerToken.current, sdp: answer },
          });
        },
      )
      .on(
        "broadcast",
        { event: "host-candidate" },
        async ({ payload }: { payload: { to: string; candidate: RTCIceCandidateInit } }) => {
          if (payload.to !== viewerToken.current) return;
          await peers.current
            .get(hostId)
            ?.addIceCandidate(payload.candidate)
            .catch(() => {});
        },
      )
      .on("broadcast", { event: "host-ready" }, () => {
        void channel.send({
          type: "broadcast",
          event: "viewer-join",
          payload: { viewerId: viewerToken.current },
        });
      })
      .on("broadcast", { event: "stream-ended" }, () => {
        setRemoteStream(null);
        setConnecting(false);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED")
          void channel.send({
            type: "broadcast",
            event: "viewer-join",
            payload: { viewerId: viewerToken.current },
          });
      });

    return () => {
      peers.current.forEach((peer) => peer.close());
      peers.current.clear();
      setRemoteStream(null);
      setConnecting(false);
      void supabase.removeChannel(channel);
    };
  }, [open, performer?.user_id, userId]);

  useEffect(() => {
    if (videoRef.current && remoteStream) videoRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  useEffect(() => {
    if (localVideoRef.current && myStream) localVideoRef.current.srcObject = myStream;
  }, [myStream]);

  const replacePeerAudioTrack = useCallback((nextTrack: MediaStreamTrack | null) => {
    if (!nextTrack) return;
    peers.current.forEach((peer) => {
      const sender = peer.getSenders().find((s) => s.track?.kind === "audio");
      if (sender) void sender.replaceTrack(nextTrack).catch(() => {});
    });
  }, []);

  const stopPerformerAudio = useCallback(() => {
    releaseMixRef.current?.();
    releaseMixRef.current = null;
    performerTrackRef.current?.dispose();
    performerTrackRef.current = null;
    if (performerYtRef.current) {
      performerYtRef.current = false;
      stopYouTubeAudio();
    }
    setPerformerSoundPlaying(false);
    if (rawCamStream.current) {
      localStream.current = rawCamStream.current;
      setMyStream(rawCamStream.current);
      replacePeerAudioTrack(rawCamStream.current.getAudioTracks()[0] ?? null);
    }
  }, [replacePeerAudioTrack]);

  const stopStageAudio = useCallback(() => {
    if (stageAudioRef.current) {
      stageAudioRef.current.pause();
      stageAudioRef.current.removeAttribute("src");
      stageAudioRef.current = null;
    }
    if (stageYtRef.current) {
      stageYtRef.current = false;
      stopYouTubeAudio();
    }
  }, []);

  const stopMyStream = useCallback(() => {
    stopPerformerAudio();
    rawCamStream.current?.getTracks().forEach((track) => track.stop());
    rawCamStream.current = null;
    localStream.current?.getTracks().forEach((track) => track.stop());
    localStream.current = null;
    setMyStream(null);
    setBroadcasting(false);
    if (cam.current) {
      void cam.current.send({ type: "broadcast", event: "stream-ended", payload: {} });
      void supabase.removeChannel(cam.current);
      cam.current = null;
    }
    peers.current.forEach((peer) => peer.close());
    peers.current.clear();
  }, [stopPerformerAudio]);

  // Leaving the stage (or the page) always kills the camera and all stage audio.
  useEffect(() => {
    if (!open) {
      stopMyStream();
      stopStageAudio();
      setStageSound(null);
      setStageSoundPlaying(false);
    }
  }, [open, stopMyStream, stopStageAudio]);

  useEffect(() => {
    if (performer?.user_id !== userId) stopMyStream();
  }, [performer?.user_id, userId, stopMyStream]);

  useEffect(() => {
    return () => {
      stopMyStream();
      stopStageAudio();
    };
  }, [stopMyStream, stopStageAudio]);

  // Resolve the on-stage performer's queued Coolerup sound (if any).
  useEffect(() => {
    if (!open || !performer) {
      setPerformerSound(null);
      return;
    }
    let cancelled = false;
    void resolveStagePerformerSound(performer).then((found) => {
      if (!cancelled) setPerformerSound(found);
    });
    return () => {
      cancelled = true;
    };
  }, [open, performer?.id, performer?.song_title, performer?.rights_note]);

  // Manage the singer's backing SoundTrack (Coolerup audio or YouTube Music)
  // and mix Coolerup audio tracks into the outgoing WebRTC stream when live.
  useEffect(() => {
    if (!open || !myTurn || !performerSound) {
      stopPerformerAudio();
      return;
    }
    if (isYouTubeSound(performerSound)) {
      const ytId = youtubeSongId(performerSound);
      if (!ytId) return;
      performerYtRef.current = true;
      setPerformerSoundPlaying(true);
      void loadYouTubeAudio(ytId, true, { volume: performerSoundMuted ? 0 : 100 }).catch(() => {
        performerYtRef.current = false;
        setPerformerSoundPlaying(false);
      });
      return () => {
        stopPerformerAudio();
      };
    }

    let disposed = false;
    let track: SoundTrack | null = null;
    void soundAudioUrl(performerSound).then((url) => {
      if (disposed || !url) return;
      track = createSoundTrack(url);
      if (!track) return;
      performerTrackRef.current = track;
      track.setMuted(performerSoundMuted);
      void track.play().then(() => {
        if (!disposed) setPerformerSoundPlaying(true);
      });
      if (rawCamStream.current && canMixSound()) {
        releaseMixRef.current?.();
        const mix = track.createRecordingMix(rawCamStream.current);
        releaseMixRef.current = mix.release;
        localStream.current = mix.stream;
        setMyStream(mix.stream);
        replacePeerAudioTrack(mix.stream.getAudioTracks()[0] ?? null);
      }
    });

    return () => {
      disposed = true;
      track?.dispose();
      if (performerTrackRef.current === track) performerTrackRef.current = null;
      stopPerformerAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, myTurn, performerSound?.id]);

  // Keep performer backing sound mute in sync without tearing down the mix.
  useEffect(() => {
    performerTrackRef.current?.setMuted(performerSoundMuted);
  }, [performerSoundMuted]);

  // Play/pause the broadcast Coolerup stage sound for everyone watching.
  useEffect(() => {
    const shouldPlay =
      open &&
      stageSound &&
      stageSoundPlaying &&
      !stageSoundMuted &&
      !broadcasting &&
      !remoteStream &&
      !(myTurn && performerSoundPlaying);
    if (!shouldPlay) {
      stopStageAudio();
      return;
    }
    if (isYouTubeSound(stageSound)) {
      const ytId = youtubeSongId(stageSound);
      if (!ytId) return;
      stageYtRef.current = true;
      void loadYouTubeAudio(ytId, true, { volume: 85 }).catch(() => {
        stageYtRef.current = false;
        setStageSoundPlaying(false);
      });
      return () => stopStageAudio();
    }
    let cancelled = false;
    void soundAudioUrl(stageSound).then((url) => {
      if (cancelled || !url) return;
      const el = new Audio(url);
      el.loop = true;
      stageAudioRef.current = el;
      void Promise.resolve(el.play()).catch(() => {
        // Browser autoplay can block until interaction; let viewer tap Play.
        if (!cancelled) setStageSoundPlaying(false);
      });
    });
    return () => {
      cancelled = true;
      stopStageAudio();
    };
  }, [
    open,
    stageSound,
    stageSoundPlaying,
    stageSoundMuted,
    broadcasting,
    remoteStream,
    myTurn,
    performerSoundPlaying,
    stopStageAudio,
  ]);

  const togglePerformerSoundPlayback = useCallback(() => {
    if (!performerSound) return;
    if (isYouTubeSound(performerSound)) {
      if (performerSoundPlaying) {
        stopYouTubeAudio();
        performerYtRef.current = false;
        setPerformerSoundPlaying(false);
      } else {
        const ytId = youtubeSongId(performerSound);
        if (!ytId) return;
        performerYtRef.current = true;
        setPerformerSoundPlaying(true);
        void loadYouTubeAudio(ytId, true, { volume: performerSoundMuted ? 0 : 100 }).catch(() => {
          performerYtRef.current = false;
          setPerformerSoundPlaying(false);
        });
      }
      return;
    }
    const track = performerTrackRef.current;
    if (!track) return;
    if (performerSoundPlaying) {
      track.pause();
      setPerformerSoundPlaying(false);
    } else {
      void track.play();
      setPerformerSoundPlaying(true);
    }
  }, [performerSound, performerSoundPlaying, performerSoundMuted]);

  const broadcastStageSound = useCallback(
    (sound: Sound | null, playing: boolean) => {
      setStageSound(sound);
      setStageSoundPlaying(Boolean(sound && playing));
      void room.current?.send({
        type: "broadcast",
        event: "stage-sound",
        payload: { sound, playing: Boolean(sound && playing), by: username ?? "host" },
      });
    },
    [username],
  );

  /** Singer taps "Go live" when the host brings them on stage. */
  const goLive = useCallback(async () => {
    if (!userId) {
      toast.error("Sign in to go on stage");
      return;
    }
    setCamError("");
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      rawCamStream.current = camStream;

      let streamToBroadcast = camStream;
      if (performerTrackRef.current && canMixSound()) {
        releaseMixRef.current?.();
        const mix = performerTrackRef.current.createRecordingMix(camStream);
        releaseMixRef.current = mix.release;
        streamToBroadcast = mix.stream;
        if (!performerSoundPlaying) {
          void performerTrackRef.current.play();
          setPerformerSoundPlaying(true);
        }
      }

      localStream.current = streamToBroadcast;
      setMyStream(streamToBroadcast);

      const channel = supabase.channel(`coolerup-stage-cam-${userId}`, {
        config: { broadcast: { self: false } },
      });

      const createPeer = async (viewerId: string) => {
        const current = localStream.current;
        if (!current || peers.current.has(viewerId)) return;
        const peer = new RTCPeerConnection(ICE);
        peers.current.set(viewerId, peer);
        current.getTracks().forEach((track) => peer.addTrack(track, current));
        peer.onicecandidate = (event) => {
          if (event.candidate)
            void channel.send({
              type: "broadcast",
              event: "host-candidate",
              payload: { to: viewerId, candidate: event.candidate.toJSON() },
            });
        };
        peer.onconnectionstatechange = () => {
          if (peer.connectionState === "failed" || peer.connectionState === "closed") {
            peer.close();
            peers.current.delete(viewerId);
          }
        };
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        void channel.send({
          type: "broadcast",
          event: "host-offer",
          payload: { to: viewerId, sdp: offer },
        });
      };

      channel
        .on(
          "broadcast",
          { event: "viewer-join" },
          ({ payload }: { payload: { viewerId: string } }) => {
            if (payload?.viewerId) void createPeer(payload.viewerId);
          },
        )
        .on(
          "broadcast",
          { event: "viewer-answer" },
          async ({
            payload,
          }: {
            payload: { viewerId: string; sdp: RTCSessionDescriptionInit };
          }) => {
            const peer = peers.current.get(payload.viewerId);
            if (peer && !peer.currentRemoteDescription)
              await peer.setRemoteDescription(payload.sdp).catch(() => {});
          },
        )
        .on(
          "broadcast",
          { event: "viewer-candidate" },
          async ({
            payload,
          }: {
            payload: { viewerId: string; candidate: RTCIceCandidateInit };
          }) => {
            const peer = peers.current.get(payload.viewerId);
            if (peer?.remoteDescription)
              await peer.addIceCandidate(payload.candidate).catch(() => {});
          },
        )
        .subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          setBroadcasting(true);
          void channel.send({ type: "broadcast", event: "host-ready", payload: {} });
          toast.success("You're live on the Christmas stage 🎄");
        });

      cam.current = channel;
    } catch {
      setCamError("Camera and mic are blocked. Allow them to go on stage.");
    }
  }, [performerSoundPlaying, userId]);

  /* -------------------------------- actions ------------------------------- */

  const sendChat = useCallback(async () => {
    const body = draft.trim();
    if (!body || !room.current) return;
    setDraft("");

    // Auto Moderation: same classifier normal Live chat uses.
    const { data: kind } = await supabase.rpc("safety_classify", {
      _text: body,
      _scope: "stage_chat",
    });
    if (kind) {
      toast.error("That message breaks the Coolerup rules, so it wasn't sent.");
      return;
    }

    const message: ChatMessage = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      username: username ?? "guest",
      body,
      at: Date.now(),
      self: true,
    };
    pushMessage(message);
    void room.current?.send({ type: "broadcast", event: "stage-chat", payload: message });
  }, [draft, pushMessage, username]);

  const sendHearts = useCallback(() => {
    const burst = Array.from({ length: 5 }, (_, index) => ({
      id: Date.now() + index,
      drift: (index - 2) * 14,
    }));
    setHearts((current) => [...current.slice(-40), ...burst]);
    burst.forEach(
      (heart) =>
        void room.current?.send({
          type: "broadcast",
          event: "stage-heart",
          payload: { id: String(heart.id), drift: heart.drift, sender: username ?? "guest" },
        }),
    );
  }, [username]);

  const sendGift = useCallback(
    (gift: ChristmasGift) => {
      setGiftOpen(false);
      const payload: GiftPayload = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        giftId: gift.id,
        sender: username ?? "guest",
        at: Date.now(),
      };
      setGiftFeed((current) => [...current.slice(-30), payload]);
      pushMessage({
        id: `${payload.id}-line`,
        username: payload.sender,
        body: `sent ${gift.emoji} ${gift.name}`,
        at: payload.at,
        gift: true,
        self: true,
      });
      void room.current?.send({ type: "broadcast", event: "stage-gift", payload });
      toast.success(`${gift.emoji} ${gift.name} sent to the stage`);
    },
    [pushMessage, username],
  );

  const shareStage = useCallback(async () => {
    const url = `${globalThis.location?.origin ?? ""}/christmas-live`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: CHRISTMAS_LIVE_TITLE,
          text: "Watch the Coolerup Christmas Live stage",
          url,
        });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast.success("Stage link copied");
    } catch {
      /* dismissed */
    }
  }, []);

  const reportStage = useCallback(async () => {
    if (!performer) return;
    const result = await reportContent(
      null,
      performer.username,
      "other",
      "Reported from the Christmas Live stage (audio or performance)",
      { targetType: "profile", targetUrl: "/christmas-live", reporterHandle: username ?? null },
    );
    if (result.ok) toast.success("Report sent to the moderators");
    else toast.error(result.error ?? "Couldn't send that report");
  }, [performer, username]);

  const runAdmin = useCallback(
    async (action: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
      setBusy(true);
      const result = await action();
      setBusy(false);
      if (!result.ok) {
        toast.error(result.error ?? "That didn't work");
        return;
      }
      toast.success(success);
      await data.reload();
    },
    [data],
  );

  const giftRows = useMemo(() => giftFeed.slice(-3).reverse(), [giftFeed]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] flex flex-col overflow-hidden bg-black text-white">
      <StageBackdrop live={Boolean(performer)} />

      {/* Top bar: event name, LIVE dot, viewers, close */}
      <header className="relative z-20 flex shrink-0 items-center gap-2 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Leave the stage"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 backdrop-blur transition hover:bg-black/70"
        >
          <X className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-black leading-tight">{CHRISTMAS_LIVE_TITLE}</p>
          <p className="flex items-center gap-1.5 text-[11px] font-bold text-white/70">
            <span
              className={cn(
                "inline-block h-2 w-2 rounded-full",
                performer ? "animate-pulse bg-red-500" : "bg-white/40",
              )}
            />
            {performer ? "LIVE" : phase === "live" ? "STAGE OPEN" : "STAGE CLOSED"}
            <span className="text-white/40">·</span>
            {viewers.toLocaleString()} watching
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reportStage()}
          disabled={!performer}
          aria-label="Report this performance"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 backdrop-blur transition hover:bg-black/70 disabled:opacity-40"
        >
          <Flag className="h-4 w-4" />
        </button>
      </header>

      {/* Active Coolerup Sound pill (stage intermission/host sound or performer backing sound) */}
      {stageSound && (
        <div className="relative z-20 mx-auto mb-1 flex max-w-[90%] items-center gap-2 rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-xs backdrop-blur">
          <Music className="h-3.5 w-3.5 shrink-0 text-amber-200" />
          <span className="truncate font-bold">{stageSound.title}</span>
          <button
            type="button"
            onClick={() => {
              if (!stageSoundPlaying) setStageSoundPlaying(true);
              else setStageSoundMuted((m) => !m);
            }}
            aria-label={
              !stageSoundPlaying
                ? "Play stage sound"
                : stageSoundMuted
                  ? "Unmute stage sound"
                  : "Mute stage sound"
            }
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 text-white"
          >
            {!stageSoundPlaying ? (
              <Play className="h-3 w-3 fill-current" />
            ) : stageSoundMuted ? (
              <VolumeX className="h-3 w-3" />
            ) : (
              <Volume2 className="h-3 w-3" />
            )}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => broadcastStageSound(null, false)}
              aria-label="Stop stage sound"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/70 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Video / stage */}
      <main className="relative z-10 flex min-h-0 flex-1 items-center justify-center px-2">
        {myTurn ? (
          <div className="relative flex h-full w-full items-center justify-center">
            {myStream ? (
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="max-h-full w-full rounded-2xl object-contain"
              />
            ) : (
              <div className="flex flex-col items-center gap-4 rounded-3xl border border-white/15 bg-black/40 px-6 py-10 text-center backdrop-blur">
                <span className="text-5xl">🎤</span>
                <div>
                  <p className="text-lg font-black">You're on stage</p>
                  <p className="mt-1 text-sm text-white/70">
                    @{username} · {performer?.song_title}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button onClick={() => void goLive()} className="gap-2 rounded-full">
                    <Mic className="h-4 w-4" /> Go live with my camera
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPerformerPickerOpen(true)}
                    className="gap-1.5 rounded-full"
                  >
                    <Music className="h-4 w-4" />
                    {performerSound ? "Change sound" : "Stage sound"}
                  </Button>
                </div>
                {performerSound && (
                  <div className="flex max-w-xs items-center gap-2 rounded-full border border-amber-300/30 bg-black/50 px-3 py-1.5 text-xs">
                    <Music className="h-3.5 w-3.5 shrink-0 text-amber-200" />
                    <span className="truncate font-bold">{performerSound.title}</span>
                    <button
                      type="button"
                      onClick={togglePerformerSoundPlayback}
                      aria-label={
                        performerSoundPlaying ? "Pause backing sound" : "Play backing sound"
                      }
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15"
                    >
                      {performerSoundPlaying ? (
                        <Pause className="h-3 w-3" />
                      ) : (
                        <Play className="h-3 w-3 fill-current" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPerformerSound(null)}
                      aria-label="Remove backing sound"
                      className="text-white/60 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                {camError && <p className="max-w-xs text-xs text-red-300">{camError}</p>}
                <p className="max-w-xs text-[11px] text-white/50">
                  Sing live with your own voice. No lip-syncing, no famous recording in the
                  background.
                </p>
              </div>
            )}
            {broadcasting && (
              <>
                <span className="absolute left-3 top-3 flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-black">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> YOU'RE LIVE
                </span>
                <div className="absolute right-3 top-3 flex items-center gap-1.5">
                  {performerSound && (
                    <button
                      type="button"
                      onClick={togglePerformerSoundPlayback}
                      aria-label={
                        performerSoundPlaying ? "Pause backing sound" : "Play backing sound"
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur"
                    >
                      {performerSoundPlaying ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPerformerPickerOpen(true)}
                    className="flex h-8 items-center gap-1.5 rounded-full bg-black/60 px-3 text-[11px] font-bold text-white backdrop-blur"
                  >
                    <Music className="h-3.5 w-3.5 text-amber-200" />
                    <span className="max-w-28 truncate">
                      {performerSound ? performerSound.title : "Sound"}
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        ) : performer ? (
          <div className="relative flex h-full w-full items-center justify-center">
            {remoteStream ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                className="max-h-full w-full rounded-2xl object-contain"
              />
            ) : (
              <div className="flex flex-col items-center gap-3 text-center">
                <div className="relative flex h-24 w-24 items-center justify-center rounded-full border border-white/20 bg-white/5">
                  <Mic className="h-9 w-9 text-white/70" />
                  <span className="absolute inset-0 animate-ping rounded-full border border-white/20" />
                </div>
                <p className="text-lg font-black">@{performer.username}</p>
                <p className="text-sm text-white/70">{performer.song_title}</p>
                {performerSound && (
                  <p className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold text-amber-200">
                    <Music className="h-3 w-3" /> {performerSound.title}
                  </p>
                )}
                <p className="text-[11px] font-bold uppercase tracking-widest text-white/40">
                  {connecting ? "Camera connecting…" : "Waiting for the singer to go live"}
                </p>
              </div>
            )}
            <div className="absolute bottom-3 left-3 rounded-xl bg-black/55 px-3 py-1.5 backdrop-blur">
              <p className="text-xs font-black">@{performer.username}</p>
              <p className="text-[11px] text-white/70">
                {performer.song_title} · {songKindLabel(performer.song_kind)}
              </p>
              {performerSound && (
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-amber-200">
                  <Music className="h-3 w-3" /> {performerSound.title}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            <Sparkles className="h-10 w-10 text-amber-200" />
            <p className="text-lg font-black">
              {phase === "live" ? "The stage is warming up" : "The stage opens Dec 25 at 6 PM"}
            </p>
            <p className="max-w-sm text-sm text-white/60">
              {upNext
                ? `Up first: @${upNext.username} — ${upNext.song_title}`
                : "The host will bring the first singer on stage."}
            </p>
          </div>
        )}
      </main>

      {/* Floating hearts */}
      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
        {hearts.map((heart) => (
          <span
            key={heart.id}
            className="absolute bottom-24 text-2xl"
            style={{
              right: `calc(1rem + ${heart.drift}px)`,
              animation: "stage-heart-float 2.2s ease-out forwards",
            }}
          >
            ❤️
          </span>
        ))}
      </div>

      {/* Gift ticker */}
      {giftRows.length > 0 && (
        <div className="relative z-20 mb-1 flex justify-end px-3">
          <div className="flex flex-col items-end gap-1">
            {giftRows.map((row) => {
              const gift = CHRISTMAS_GIFTS.find((g) => g.id === row.giftId);
              if (!gift) return null;
              return (
                <span
                  key={row.id}
                  className="rounded-full bg-black/60 px-3 py-1 text-[11px] font-bold text-amber-200 backdrop-blur"
                >
                  {gift.emoji} @{row.sender} sent {gift.name}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Chat */}
      <div className="relative z-20 max-h-[30vh] overflow-y-auto px-3 pb-2">
        <div className="flex flex-col gap-1">
          {messages.slice(-40).map((message) => (
            <p
              key={message.id}
              className={cn(
                "max-w-[85%] rounded-2xl px-3 py-1.5 text-[13px] leading-snug backdrop-blur",
                message.system
                  ? "self-center bg-white/10 text-center text-white/60"
                  : message.gift
                    ? "bg-pink-500/20 text-pink-100"
                    : message.self
                      ? "self-end bg-white/20"
                      : "bg-black/45",
              )}
            >
              {!message.system && (
                <span className="mr-1 font-black text-white/80">@{message.username}</span>
              )}
              {message.body}
            </p>
          ))}
        </div>
      </div>

      {/* Admin controls */}
      {isAdmin && (
        <div className="relative z-20 flex flex-wrap items-center gap-2 border-t border-white/10 bg-black/50 px-3 py-2 backdrop-blur">
          <span className="text-[10px] font-black uppercase tracking-widest text-white/40">
            Host
          </span>
          {upNext && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void runAdmin(() => bringOnStage(upNext.id), `@${upNext.username} is on stage`)
              }
              className="h-8 gap-1 rounded-full bg-white text-black hover:bg-white/90"
            >
              <Mic className="h-3.5 w-3.5" /> Bring on stage: @{upNext.username}
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void runAdmin(nextSinger, "Next singer is on stage")}
            className="h-8 gap-1 rounded-full"
          >
            <ChevronRight className="h-3.5 w-3.5" /> Next singer
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setStageSoundPickerOpen(true)}
            className="h-8 gap-1 rounded-full"
          >
            <Music className="h-3.5 w-3.5 text-amber-200" />
            {stageSound ? "Change sound" : "Stage sound"}
          </Button>
          {performer && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void runAdmin(endStage, "Stage closed")}
              className="h-8 gap-1 rounded-full text-white/70 hover:text-white"
            >
              <MicOff className="h-3.5 w-3.5" /> End show
            </Button>
          )}
        </div>
      )}

      {/* Coolerup Sounds pickers for host stage music and on-stage singer */}
      <SoundPickerDialog
        open={stageSoundPickerOpen}
        onOpenChange={setStageSoundPickerOpen}
        selectedSound={stageSound}
        showChristmasSounds
        title="Stage sound"
        noneHeading="No stage sound"
        originalLabel="Silence stage background music"
        description="Pick a Christmas sound or any Coolerup Sound to play on the Christmas Live stage."
        onSelect={(picked) => broadcastStageSound(picked, Boolean(picked))}
      />
      <SoundPickerDialog
        open={performerPickerOpen}
        onOpenChange={setPerformerPickerOpen}
        selectedSound={performerSound}
        showChristmasSounds
        title="Backing sound"
        noneHeading="No backing sound"
        originalLabel="Sing with your microphone only"
        description="Pick a sound from Coolerup Sounds to mix into your live performance."
        onSelect={(picked) => setPerformerSound(picked)}
      />

      {/* Bottom bar: chat input, gift, heart, share */}
      <footer className="relative z-20 flex shrink-0 items-center gap-2 border-t border-white/10 bg-black/70 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void sendChat();
          }}
          placeholder="Say something nice…"
          maxLength={240}
          className="h-10 min-w-0 flex-1 rounded-full bg-white/10 px-4 text-sm text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-white/30"
        />
        <button
          type="button"
          onClick={() => void sendChat()}
          aria-label="Send chat"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black"
        >
          <Send className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setGiftOpen((value) => !value)}
          aria-label="Send a gift"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20"
        >
          <Gift className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={sendHearts}
          aria-label="Send hearts"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20"
        >
          <Heart className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={() => void shareStage()}
          aria-label="Share the stage"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20"
        >
          <Share2 className="h-5 w-5" />
        </button>
      </footer>

      {/* Gift sheet */}
      {giftOpen && (
        <div
          className="absolute inset-0 z-30 flex items-end bg-black/60"
          onClick={() => setGiftOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-white/15 bg-neutral-950 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-black">Send a Christmas gift</p>
              <button type="button" onClick={() => setGiftOpen(false)} aria-label="Close gifts">
                <X className="h-5 w-5 text-white/60" />
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {CHRISTMAS_GIFTS.map((gift) => (
                <button
                  key={gift.id}
                  type="button"
                  onClick={() => sendGift(gift)}
                  className="flex flex-col items-center gap-1 rounded-2xl bg-white/5 px-2 py-3 transition hover:bg-white/10"
                >
                  <span className="text-2xl">{gift.emoji}</span>
                  <span className="text-[10px] font-bold text-white/80">{gift.name}</span>
                </button>
              ))}
            </div>
            <p className="mt-3 text-center text-[11px] text-white/40">
              Christmas gifts are free on the stage. No coins, no charge.
            </p>
          </div>
        </div>
      )}

      {/* Singing rules, once, at the bottom of the stage on first open */}
      <div className="relative z-20 hidden">
        {STAGE_SINGING_RULES.map((rule) => (
          <p key={rule}>
            <Check className="h-3 w-3" /> {rule}
          </p>
        ))}
      </div>

      <style>{`
        @keyframes stage-heart-float {
          0%   { transform: translateY(0) scale(0.8); opacity: 0; }
          15%  { opacity: 1; }
          100% { transform: translateY(-60vh) scale(1.4); opacity: 0; }
        }
      `}</style>
    </div>
  );
}

export type { StagePerformer };
