import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Camera,
  Circle,
  Gift,
  Heart,
  Image as ImageIcon,
  LayoutTemplate,
  Loader2,
  Lock,
  MessageCircle,
  MessageSquareOff,
  Gamepad2,
  MonitorOff,
  MonitorUp,
  MoreVertical,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Radio,
  RefreshCw,
  Share2,
  Shield,
  ShieldCheck,
  Signal,
  Smartphone,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MusicPlayer, useMusicPlayer } from "@/components/MusicPlayer";
import { GiftAnimation, type GiftAnimationEvent } from "@/components/GiftAnimation";
import { LiveGiftPanel } from "@/components/LiveGiftPanel";
import { LiveCoinSheet } from "@/components/LiveCoinSheet";
import { LiveModPanel } from "@/components/LiveModPanel";
import { GifPicker } from "@/components/GifPicker";
import { LiveJoinBanner, LiveJoinRequestSheet } from "@/components/LiveJoinRequest";
import { LiveMultiGuest } from "@/components/LiveMultiGuest";
import { MobileScreenShareBoard } from "@/components/MobileScreenShareBoard";
import { UserAvatar } from "@/components/UserAvatar";
import type { RealtimeChannel } from "@supabase/supabase-js";

import { supabase } from "@/integrations/supabase/client";
import {
  buildBroadcastStream,
  createMediaFileScreenShare,
  mixGameAudio,
  replaceAudioTrackOnPeers,
  replaceVideoTrackOnPeers,
  requestNativeScreenShare,
  requestRearCameraShare,
  stopStreamTracks,
  supportsCanvasStreamCapture,
  type GameAudioMix,
  type MediaScreenShareController,
  type PhoneScreenShareMode,
} from "@/lib/liveScreenShare";
import {
  cleanGameName,
  gameLabel,
  liveHostSubtitle,
  useLiveDirectory,
  type LiveHost,
} from "@/lib/liveDirectory";
import {
  fetchGoLiveEligibility,
  goLiveGateMessage,
  useGoLiveEligibility,
} from "@/lib/liveEligibility";
import { openAuthDialog } from "@/hooks/useAuth";
import { followUser, isFollowing, unfollowUser } from "@/lib/follow";
import { useChristmasMode } from "@/lib/christmas";
import { SIGNAL_LOSS_GRACE_MS, isLiteMode, useNetwork } from "@/lib/network";
import {
  clampCaptureResolution,
  getUserMediaWithFallback,
  readCaptureResolution,
} from "@/lib/videoQuality";
import { useQualityEntitlement } from "@/lib/subscriptions";
import {
  MUTE_OPTIONS,
  addModerator,
  blockAnnouncement,
  canModerate,
  displayName,
  endLiveSession,
  modAnnouncement,
  muteAnnouncement,
  muteUser,
  pinMessage,
  removeModerator,
  roleFor,
  setCommentsOff,
  unmodAnnouncement,
  unmuteUser,
  useLiveModeration,
  type LiveMod,
  type LiveMute,
  type PinnedMessage,
} from "@/lib/liveMods";
import {
  JOIN_STATUS_COPY,
  leaveGuestStage,
  liveWithLine,
  requestName,
  respondToJoinRequest,
  useJoinRequests,
  useMyJoinRequest,
  type JoinRequest,
  type LiveGuest,
} from "@/lib/liveJoin";
import {
  giftById,
  giftMessage,
  notifyCoinsChanged,
  playGiftDing,
  earningsFromCoins,
  sendLiveGift,
  tickerLine,
  topGifters,
  useCoins,
  type GiftCount,
  type GiftFeedRow,
  type LiveGift,
} from "@/lib/coins";

type Mode = "host" | "viewer" | null;
type ChatMessage = {
  id: string;
  username: string;
  body: string;
  at: number;
  /** Optional GIF URL (Giphy or user-made) shown under the message. */
  gif?: string;
  /** "Made by @handle" for user-made GIFs. */
  gifCredit?: string;
  self?: boolean;
  /** Gift lines get the pink treatment in the chat list. */
  gift?: boolean;
  /** System lines (mod promotions, mutes) render muted and centred. */
  system?: boolean;
  /** Author id, so tapping a name can open the right moderation menu. */
  userId?: string;
};

/** What travels over the realtime channel when someone sends a gift. */
type GiftPayload = {
  id: string;
  giftType: string;
  quantity: number;
  coins: number;
  sender: string;
  senderId?: string;
  at: number;
};
const CHAT_LIMIT = 200;

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId?: string;
  username?: string | null;
  /** Deep link: open straight into watching this host. */
  initialHost?: { userId: string; username: string };
  onRecord: () => void;
  onPhoto: () => void;
  onUpload: () => void;
  onStory?: () => void;
  onTemplates?: () => void;
};

const viewerId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `viewer-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Scrolling "John sent Lion 🦁" strip, TikTok style. */
function GiftTicker({ rows }: { rows: GiftFeedRow[] }) {
  if (rows.length === 0) return null;
  const line = rows.map(tickerLine).join("   \u00b7   ");
  return (
    <div className="overflow-hidden rounded-full bg-black/55 px-3 py-1.5 text-[11px] font-bold text-white/85 backdrop-blur">
      <div className="gift-ticker-track">
        <span>{line}</span>
        <span aria-hidden="true">{line}</span>
      </div>
    </div>
  );
}

/** Top three gifters in this stream, TikTok leaderboard style. */
function GiftLeaderboard({ rows }: { rows: GiftFeedRow[] }) {
  const top = topGifters(rows, 3);
  if (top.length === 0) return null;
  const medals = ["🥇", "🥈", "🥉"];
  return (
    <div className="flex flex-col items-center gap-1" data-testid="gift-leaderboard">
      {top.map((gifter, index) => (
        <span
          key={gifter.userId}
          className="max-w-full truncate rounded-full bg-black/60 px-3 py-1 text-[11px] font-bold text-yellow-300 backdrop-blur"
        >
          {medals[index]} @{gifter.name} · {gifter.coins.toLocaleString()} 🪙
        </span>
      ))}
    </div>
  );
}

export function LiveStreamDialog({
  open,
  onOpenChange,
  userId,
  username,
  initialHost,
  onRecord,
  onPhoto,
  onUpload,
  onStory,
  onTemplates,
}: Props) {
  const music = useMusicPlayer();
  const qualityEntitlement = useQualityEntitlement(username);
  const [mode, setMode] = useState<Mode>(null);
  const [hostId, setHostId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  /** True when the host chose "Stream a game" instead of a camera live. */
  const [gaming, setGaming] = useState(false);
  const [game, setGame] = useState("");
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [broadcasting, setBroadcasting] = useState(false);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [viewers, setViewers] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [ended, setEnded] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [draftGif, setDraftGif] = useState<string | null>(null);
  const [draftGifCredit, setDraftGifCredit] = useState<string | null>(null);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [chatOpen, setChatOpen] = useState(true);
  const [unread, setUnread] = useState(0);
  /** TikTok-style overflow menu (Guests / Mods / comments / end live). */
  const [menuOpen, setMenuOpen] = useState(false);
  /** X taps ask before ending a broadcast instead of showing a big button. */
  const [endConfirm, setEndConfirm] = useState(false);
  /** Floating hearts fired from the heart button. */
  const [hearts, setHearts] = useState<{ id: number; drift: number }[]>([]);
  const [following, setFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [sharingScreen, setSharingScreen] = useState(false);
  const [shareMode, setShareMode] = useState<PhoneScreenShareMode | null>(null);
  const [phoneShareSheetOpen, setPhoneShareSheetOpen] = useState(false);
  const [sharedMediaKind, setSharedMediaKind] = useState<"image" | "video" | null>(null);
  const [sharedMediaPaused, setSharedMediaPaused] = useState(false);
  const [remoteSharingScreen, setRemoteSharingScreen] = useState(false);
  const [localStreamState, setLocalStreamState] = useState<MediaStream | null>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const localStream = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const mediaShareControllerRef = useRef<MediaScreenShareController | null>(null);
  /** Game sound blended with the mic while a game stream shares its screen. */
  const gameAudioRef = useRef<GameAudioMix | null>(null);
  const screenMediaInputRef = useRef<HTMLInputElement | null>(null);
  const sharingScreenRef = useRef(false);
  const room = useRef<RealtimeChannel | null>(null);
  const peers = useRef<Map<string, RTCPeerConnection>>(new Map());
  const peerDisconnectTimers = useRef<Map<string, number>>(new Map());
  const viewerToken = useRef(viewerId());
  const viewerSet = useRef<Set<string>>(new Set());
  const [signalReconnecting, setSignalReconnecting] = useState(false);
  const announcedLiveRef = useRef(false);

  // Shared presence directory: everyone currently broadcasting on Coolerup.
  const { hosts: liveNow, channel: directory } = useLiveDirectory({
    enabled: open || mode !== null,
    key: userId ?? viewerToken.current,
    host:
      mode === "host" && broadcasting
        ? { userId, username, title, ...(gaming ? { game: gameLabel(game) } : {}) }
        : null,
  });

  // --- mods / guests ---------------------------------------------------------
  const [modOpen, setModOpen] = useState(false);
  const [joinSheetOpen, setJoinSheetOpen] = useState(false);
  const [nameMenu, setNameMenu] = useState<{
    username: string;
    userId: string | null;
    message?: ChatMessage;
  } | null>(null);
  const [joinPrompt, setJoinPrompt] = useState(false);
  const [busyMod, setBusyMod] = useState(false);

  const liveId = mode === "host" ? (userId ?? null) : hostId;
  const moderation = useLiveModeration(liveId);
  const joinState = useJoinRequests(liveId, Boolean(liveId));
  const myJoin = useMyJoinRequest(liveId, userId);
  const role = roleFor({ hostId: liveId, userId: userId ?? null, mods: moderation.mods });
  const isMod = canModerate(role);
  const isHost = role === "host";
  const liveEligibility = useGoLiveEligibility(userId, username);

  // --- gifts -----------------------------------------------------------------
  const navigate = useNavigate();
  const christmas = useChristmasMode();
  const network = useNetwork();
  const lite = isLiteMode(network);
  const wallet = useCoins(userId);
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftEvents, setGiftEvents] = useState<GiftAnimationEvent[]>([]);
  const [giftFeed, setGiftFeed] = useState<GiftFeedRow[]>([]);
  const [sendingGift, setSendingGift] = useState(false);

  // --- in-stream coin purchases ----------------------------------------------
  const [coinOpen, setCoinOpen] = useState(false);

  /** Who receives the gift: the host, whichever side we're on. */
  const receiverId = mode === "host" ? (userId ?? null) : hostId;
  const giftCoins = giftFeed.reduce((sum, row) => sum + row.coins, 0);
  const tickerRows = giftFeed.slice(-6);

  const hostUsername =
    mode === "host"
      ? (username ?? "you")
      : (initialHost?.username ??
        liveNow.find((host) => host.userId === hostId)?.username ??
        "host");

  const stageActive = mode === "host" ? joinState.guests.length > 0 : myJoin.status === "accepted";

  const isModName = useCallback(
    (name: string, uid?: string) =>
      moderation.mods.some(
        (mod) => (uid && mod.user_id === uid) || displayName(mod.profile ?? {}) === name,
      ),
    [moderation.mods],
  );

  const pushGift = useCallback(
    (payload: GiftPayload) => {
      const gift = giftById(payload.giftType);
      if (!gift) return;
      setGiftFeed((current) => {
        if (current.some((row) => row.id === payload.id)) return current;
        const row: GiftFeedRow = {
          id: payload.id,
          gift_type: payload.giftType,
          coins: payload.coins,
          quantity: payload.quantity,
          sender_id: payload.senderId ?? "guest",
          created_at: new Date(payload.at).toISOString(),
          sender: { handle: payload.sender, username: payload.sender },
        };
        return [...current, row].slice(-60);
      });
      setGiftEvents((current) => [
        ...current.slice(-1),
        {
          id: payload.id,
          gift,
          quantity: payload.quantity,
          sender: payload.sender,
          self: payload.senderId === userId,
        },
      ]);
      pushMessage({
        id: `gift-${payload.id}`,
        username: payload.sender,
        body: giftMessage(payload.sender, gift, payload.quantity),
        at: payload.at,
        gift: true,
      });
      playGiftDing(payload.coins);
    },
    [userId],
  );

  const dismissGift = useCallback((id: string) => {
    setGiftEvents((current) => current.filter((event) => event.id !== id));
  }, []);

  /** Loads the gifts already sent in this stream so the board isn't empty. */
  const loadGiftHistory = useCallback(async (id: string) => {
    const { data, error } = await supabase
      .from("live_gifts")
      .select(
        "id, gift_type, coins, quantity, sender_id, created_at, sender:profiles!live_gifts_sender_id_fkey(handle, username, avatar_url)",
      )
      .eq("live_id", id)
      .order("created_at", { ascending: false })
      .limit(60);
    if (error || !data) return;
    setGiftFeed((data as unknown as GiftFeedRow[]).reverse());
  }, []);

  async function sendGift(gift: LiveGift, quantity: GiftCount) {
    if (!userId) {
      openAuthDialog();
      return;
    }
    if (!receiverId) {
      toast.error("This stream isn't ready for gifts yet");
      return;
    }
    if (sendingGift) return;
    setSendingGift(true);
    const result = await sendLiveGift({ liveId: receiverId, receiverId, gift, quantity });
    setSendingGift(false);

    if (!result.ok) {
      if (result.needsRecharge) {
        toast.error(result.message);
        setGiftOpen(false);
        setCoinOpen(true);
        return;
      }
      toast.error(result.message);
      return;
    }

    wallet.setBalance(result.balance);
    notifyCoinsChanged();
    // Keep the tray open so viewers can tap again and build a combo.
    const payload: GiftPayload = {
      id: result.giftId || `local-${Date.now()}`,
      giftType: gift.id,
      quantity,
      coins: gift.coins * quantity,
      sender: username || "you",
      ...(userId ? { senderId: userId } : {}),
      at: Date.now(),
    };
    pushGift(payload);
    broadcast("gift-sent", payload as unknown as Record<string, unknown>);
  }

  useEffect(() => {
    if (mode !== "host") return;
    let cancelled = false;
    setCameraReady(false);
    setCameraError("");
    getUserMediaWithFallback(
      clampCaptureResolution(readCaptureResolution(), qualityEntitlement.maxQuality),
      "user",
      true,
    )
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        cameraStreamRef.current = stream;
        localStream.current = stream;
        setLocalStreamState(stream);
        if (localVideo.current) localVideo.current.srcObject = stream;
        setCameraReady(true);
      })
      .catch(() => setCameraError("Camera and microphone access is needed to go live."));
    return () => {
      cancelled = true;
      if (!broadcasting) {
        mediaShareControllerRef.current?.cleanup();
        mediaShareControllerRef.current = null;
        gameAudioRef.current?.cleanup();
        gameAudioRef.current = null;
        stopStreamTracks(screenStreamRef.current);
        screenStreamRef.current = null;
        stopStreamTracks(cameraStreamRef.current);
        cameraStreamRef.current = null;
        stopStreamTracks(localStream.current);
        localStream.current = null;
        setLocalStreamState(null);
        sharingScreenRef.current = false;
        setSharingScreen(false);
        setShareMode(null);
        setSharedMediaKind(null);
        setSharedMediaPaused(false);
        setPhoneShareSheetOpen(false);
      }
    };
  }, [mode]);

  // A viewer whose request was accepted needs their own camera for the stage.
  useEffect(() => {
    if (mode !== "viewer" || myJoin.status !== "accepted") return;
    if (localStream.current) return;
    let cancelled = false;
    setCameraError("");
    getUserMediaWithFallback(
      clampCaptureResolution(readCaptureResolution(), qualityEntitlement.maxQuality),
      "user",
      true,
    )
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        cameraStreamRef.current = stream;
        localStream.current = stream;
        setLocalStreamState(stream);
        setCameraReady(true);
      })
      .catch(() => setCameraError("Camera and microphone access is needed to join the stage."));
    return () => {
      cancelled = true;
    };
  }, [mode, myJoin.status]);

  useEffect(() => {
    if (localVideo.current && localStream.current)
      localVideo.current.srcObject = localStream.current;
  }, [cameraReady, mode, localStreamState]);

  useEffect(() => {
    if (remoteVideo.current && remoteStream) remoteVideo.current.srcObject = remoteStream;
  }, [remoteStream]);

  function broadcast(event: string, payload: Record<string, unknown>) {
    if (room.current) void room.current.send({ type: "broadcast", event, payload });
  }

  function pushMessage(message: ChatMessage) {
    setMessages((current) => {
      if (current.some((entry) => entry.id === message.id)) return current;
      return [...current, message].slice(-CHAT_LIMIT);
    });
    if (!chatOpen) setUnread((count) => count + 1);
  }

  /** Drops a system line into chat and mirrors it to every viewer. */
  function announce(body: string) {
    const message: ChatMessage = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      username: "Coolerup",
      body,
      at: Date.now(),
      system: true,
    };
    pushMessage(message);
    broadcast("chat-message", {
      id: message.id,
      username: message.username,
      body,
      at: message.at,
      system: true,
    });
  }

  function sendChat() {
    const body = draft.trim().slice(0, 240);
    if (!body && !draftGif) return;
    if (moderation.commentsOff && !isMod) {
      toast.error("Comments are off in this LIVE");
      return;
    }
    const message: ChatMessage = {
      id: `${viewerToken.current}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      username: username || "you",
      body,
      at: Date.now(),
      self: true,
      ...(draftGif ? { gif: draftGif } : {}),
      ...(draftGifCredit ? { gifCredit: draftGifCredit } : {}),
      ...(userId ? { userId } : {}),
    };
    pushMessage(message);
    broadcast("chat-message", {
      id: message.id,
      username: message.username,
      body,
      at: message.at,
      ...(draftGif ? { gif: draftGif } : {}),
      ...(draftGifCredit ? { gifCredit: draftGifCredit } : {}),
      ...(userId ? { userId } : {}),
    });
    setDraft("");
    setDraftGif(null);
    setDraftGifCredit(null);
    setShowGifPicker(false);
  }

  // Keep the newest message in view.
  useEffect(() => {
    if (chatOpen) chatEnd.current?.scrollIntoView({ block: "end" });
  }, [messages, chatOpen]);

  function clearPeerDisconnectTimer(id: string) {
    const timer = peerDisconnectTimers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      peerDisconnectTimers.current.delete(id);
    }
  }

  function closePeers() {
    peerDisconnectTimers.current.forEach((timer) => window.clearTimeout(timer));
    peerDisconnectTimers.current.clear();
    peers.current.forEach((peer) => peer.close());
    peers.current.clear();
    viewerSet.current.clear();
    setViewers(0);
  }

  async function applySharedVideoStream(
    stream: MediaStream,
    track: MediaStreamTrack,
    nextMode: PhoneScreenShareMode,
  ) {
    if (screenStreamRef.current && screenStreamRef.current !== stream) {
      screenStreamRef.current.getVideoTracks().forEach((oldTrack) => {
        oldTrack.onended = null;
      });
      stopStreamTracks(screenStreamRef.current);
    }
    screenStreamRef.current = stream;

    const micSource = cameraStreamRef.current ?? localStream.current;
    // A game capture can carry the game's sound: blend it with the mic so
    // viewers hear both. Other shares keep the plain mic audio.
    const previousMix = gameAudioRef.current;
    const mix = nextMode === "native" && gaming ? mixGameAudio(micSource, stream) : null;
    gameAudioRef.current = mix;
    const combined = mix
      ? new MediaStream([track, mix.track])
      : buildBroadcastStream(track, micSource);
    localStream.current = combined;
    setLocalStreamState(combined);
    setCameraReady(true);
    setCameraError("");
    if (localVideo.current) localVideo.current.srcObject = combined;

    await replaceVideoTrackOnPeers(peers.current.values(), track, combined);
    const nextAudio = mix?.track ?? (previousMix ? combined.getAudioTracks()[0] : undefined);
    if (nextAudio) await replaceAudioTrackOnPeers(peers.current.values(), nextAudio, combined);
    previousMix?.cleanup();

    const wasAlreadySharing = sharingScreenRef.current;
    sharingScreenRef.current = true;
    setSharingScreen(true);
    setShareMode(nextMode);
    if (broadcasting) {
      if (!wasAlreadySharing) {
        broadcast("screen-share-state", { sharing: true });
        announce("Host started sharing their screen");
      }
    } else if (!wasAlreadySharing) {
      toast.success("Screen ready to stream");
    }
  }

  async function stopScreenShare(silent = false) {
    if (mediaShareControllerRef.current) {
      mediaShareControllerRef.current.cleanup();
      mediaShareControllerRef.current = null;
    }
    const activeScreen = screenStreamRef.current;
    screenStreamRef.current = null;
    if (activeScreen) {
      activeScreen.getVideoTracks().forEach((track) => {
        track.onended = null;
      });
      stopStreamTracks(activeScreen);
    }

    let camStream = cameraStreamRef.current;
    const hasLiveCamVideo = Boolean(
      camStream?.getVideoTracks().some((track) => track.readyState === "live"),
    );

    if (!hasLiveCamVideo && typeof navigator.mediaDevices?.getUserMedia === "function") {
      try {
        camStream = await getUserMediaWithFallback(
          clampCaptureResolution(readCaptureResolution(), qualityEntitlement.maxQuality),
          "user",
          true,
        );
        cameraStreamRef.current = camStream;
      } catch {
        // Keep whatever camera stream existed if re-acquiring fails.
      }
    }

    if (camStream) {
      localStream.current = camStream;
      setLocalStreamState(camStream);
      if (localVideo.current) localVideo.current.srcObject = camStream;
      const camVideoTrack = camStream.getVideoTracks()[0];
      if (camVideoTrack) {
        await replaceVideoTrackOnPeers(peers.current.values(), camVideoTrack, camStream);
      }
      const camAudioTrack = camStream.getAudioTracks()[0];
      if (gameAudioRef.current && camAudioTrack) {
        await replaceAudioTrackOnPeers(peers.current.values(), camAudioTrack, camStream);
      }
    } else {
      localStream.current = null;
      setLocalStreamState(null);
      if (localVideo.current) localVideo.current.srcObject = null;
      setCameraReady(false);
    }

    gameAudioRef.current?.cleanup();
    gameAudioRef.current = null;

    const wasSharing = sharingScreenRef.current;
    sharingScreenRef.current = false;
    setSharingScreen(false);
    setShareMode(null);
    setSharedMediaKind(null);
    setSharedMediaPaused(false);
    if (wasSharing && broadcasting && !silent) {
      broadcast("screen-share-state", { sharing: false });
      announce("Host stopped sharing their screen");
    }
  }

  async function startScreenShare() {
    if (mode !== "host") return;
    const result = await requestNativeScreenShare({ withAudio: gaming });
    if (result.status === "cancelled") return;
    if (result.status === "unsupported") {
      setPhoneShareSheetOpen(true);
      return;
    }
    if (result.status === "error") {
      toast.error(result.message);
      return;
    }

    if (mediaShareControllerRef.current) {
      mediaShareControllerRef.current.cleanup();
      mediaShareControllerRef.current = null;
    }
    setSharedMediaKind(null);
    setSharedMediaPaused(false);
    result.track.onended = () => {
      void stopScreenShare();
    };
    await applySharedVideoStream(result.stream, result.track, "native");
  }

  async function handlePhoneMediaFile(file: File) {
    if (mode !== "host") return;
    try {
      const controller = await createMediaFileScreenShare(file, qualityEntitlement.maxQuality);
      if (mediaShareControllerRef.current) {
        mediaShareControllerRef.current.cleanup();
      }
      mediaShareControllerRef.current = controller;
      setSharedMediaKind(controller.kind);
      setSharedMediaPaused(false);
      setPhoneShareSheetOpen(false);
      await applySharedVideoStream(controller.stream, controller.track, "media");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't share that file.");
    }
  }

  function startPhoneBoardShare() {
    if (mode !== "host") return;
    if (!supportsCanvasStreamCapture()) {
      toast.error("Live board sharing isn't supported on this browser.");
      return;
    }
    if (mediaShareControllerRef.current) {
      mediaShareControllerRef.current.cleanup();
      mediaShareControllerRef.current = null;
    }
    setSharedMediaKind(null);
    setSharedMediaPaused(false);
    setPhoneShareSheetOpen(false);
    setShareMode("board");
  }

  async function startRearCameraShare() {
    if (mode !== "host") return;
    setPhoneShareSheetOpen(false);
    try {
      const rearStream = await requestRearCameraShare(qualityEntitlement.maxQuality);
      const rearTrack = rearStream.getVideoTracks()[0];
      if (!rearTrack) {
        stopStreamTracks(rearStream);
        toast.error("Couldn't open the back camera.");
        return;
      }
      if (mediaShareControllerRef.current) {
        mediaShareControllerRef.current.cleanup();
        mediaShareControllerRef.current = null;
      }
      setSharedMediaKind(null);
      setSharedMediaPaused(false);
      rearTrack.onended = () => {
        void stopScreenShare();
      };
      await applySharedVideoStream(rearStream, rearTrack, "rear-camera");
    } catch {
      toast.error("Couldn't switch to the back camera.");
    }
  }

  function finish() {
    if (mode === "host") {
      broadcast("stream-ended", { hostId: userId });
      void directory.current?.untrack();
      if (userId) void endLiveSession(userId);
    } else if (mode === "viewer" && room.current) {
      broadcast("viewer-leave", { viewerId: viewerToken.current });
    }
    closePeers();
    if (room.current) void supabase.removeChannel(room.current);
    room.current = null;
    if (mediaShareControllerRef.current) {
      mediaShareControllerRef.current.cleanup();
      mediaShareControllerRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getVideoTracks().forEach((track) => {
        track.onended = null;
      });
      stopStreamTracks(screenStreamRef.current);
      screenStreamRef.current = null;
    }
    gameAudioRef.current?.cleanup();
    gameAudioRef.current = null;
    setGaming(false);
    setGame("");
    stopStreamTracks(cameraStreamRef.current);
    cameraStreamRef.current = null;
    stopStreamTracks(localStream.current);
    localStream.current = null;
    setLocalStreamState(null);
    sharingScreenRef.current = false;
    setSharingScreen(false);
    setShareMode(null);
    setSharedMediaKind(null);
    setSharedMediaPaused(false);
    setPhoneShareSheetOpen(false);
    setRemoteSharingScreen(false);
    setRemoteStream(null);
    setBroadcasting(false);
    setCameraReady(false);
    setMode(null);
    setHostId(null);
    setGiftFeed([]);
    setGiftEvents([]);
    setGiftOpen(false);
    setConnecting(false);
    setEnded(false);
    setSignalReconnecting(false);
    announcedLiveRef.current = false;
    setModOpen(false);
    setJoinSheetOpen(false);
    setNameMenu(null);
    setJoinPrompt(false);
    setMenuOpen(false);
    setEndConfirm(false);
    setChatOpen(true);
    setUnread(0);
    setHearts([]);
  }

  async function createHostPeer(id: string) {
    const stream = localStream.current;
    if (!stream || !room.current || peers.current.has(id)) return;
    const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    peers.current.set(id, peer);
    stream.getTracks().forEach((track) => peer.addTrack(track, stream));
    peer.onicecandidate = (event) => {
      if (event.candidate)
        broadcast("host-candidate", { to: id, candidate: event.candidate.toJSON() });
    };
    const cleanupHostPeer = () => {
      clearPeerDisconnectTimer(id);
      peer.close();
      if (peers.current.get(id) === peer) {
        peers.current.delete(id);
      }
      viewerSet.current.delete(id);
      setViewers(viewerSet.current.size);
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected") {
        clearPeerDisconnectTimer(id);
        setSignalReconnecting(false);
        return;
      }
      if (peer.connectionState === "disconnected") {
        peer.restartIce?.();
        if (!peerDisconnectTimers.current.has(id)) {
          const timer = window.setTimeout(() => {
            peerDisconnectTimers.current.delete(id);
            if (
              peers.current.get(id) === peer &&
              (peer.connectionState === "disconnected" || peer.connectionState === "failed")
            ) {
              cleanupHostPeer();
            }
          }, SIGNAL_LOSS_GRACE_MS);
          peerDisconnectTimers.current.set(id, timer);
        }
        return;
      }
      if (peer.connectionState === "failed") {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          peer.restartIce?.();
          if (!peerDisconnectTimers.current.has(id)) {
            const timer = window.setTimeout(() => {
              peerDisconnectTimers.current.delete(id);
              if (peers.current.get(id) === peer && peer.connectionState === "failed") {
                cleanupHostPeer();
              }
            }, SIGNAL_LOSS_GRACE_MS);
            peerDisconnectTimers.current.set(id, timer);
          }
          return;
        }
        cleanupHostPeer();
        return;
      }
      if (peer.connectionState === "closed") {
        cleanupHostPeer();
      }
    };
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    broadcast("host-offer", { to: id, sdp: offer });
  }

  async function startBroadcast() {
    if (!userId || !username || !localStream.current) return;
    const freshEligibility = await fetchGoLiveEligibility(userId, username);
    if (!freshEligibility.allowed) {
      toast.error(goLiveGateMessage(freshEligibility));
      finish();
      return;
    }
    const channel = supabase.channel(`coolerup-live-room-${userId}`, {
      config: { broadcast: { self: false } },
    });
    channel.on(
      "broadcast",
      { event: "viewer-join" },
      ({ payload }: { payload: { viewerId: string } }) => {
        if (!payload.viewerId || peers.current.has(payload.viewerId)) return;
        viewerSet.current.add(payload.viewerId);
        setViewers(viewerSet.current.size);
        void createHostPeer(payload.viewerId);
        if (sharingScreenRef.current) {
          broadcast("screen-share-state", { to: payload.viewerId, sharing: true });
        }
      },
    );
    channel.on(
      "broadcast",
      { event: "viewer-answer" },
      async ({ payload }: { payload: { viewerId: string; sdp: RTCSessionDescriptionInit } }) => {
        const peer = peers.current.get(payload.viewerId);
        if (peer && !peer.currentRemoteDescription)
          await peer.setRemoteDescription(payload.sdp).catch(() => {});
      },
    );
    channel.on(
      "broadcast",
      { event: "viewer-candidate" },
      async ({ payload }: { payload: { viewerId: string; candidate: RTCIceCandidateInit } }) => {
        const peer = peers.current.get(payload.viewerId);
        if (peer?.remoteDescription) await peer.addIceCandidate(payload.candidate).catch(() => {});
      },
    );
    channel.on(
      "broadcast",
      { event: "viewer-leave" },
      ({ payload }: { payload: { viewerId: string } }) => {
        peers.current.get(payload.viewerId)?.close();
        peers.current.delete(payload.viewerId);
        viewerSet.current.delete(payload.viewerId);
        setViewers(viewerSet.current.size);
      },
    );
    channel.on("broadcast", { event: "chat-message" }, ({ payload }: { payload: ChatMessage }) => {
      if (!payload?.id || (!payload.body && !payload.gif)) return;
      pushMessage({
        id: payload.id,
        username: payload.username || "guest",
        body: String(payload.body ?? "").slice(0, 240),
        at: payload.at || Date.now(),
        ...(payload.gif ? { gif: String(payload.gif) } : {}),
        ...(payload.gifCredit ? { gifCredit: String(payload.gifCredit).slice(0, 60) } : {}),
        ...(payload.system ? { system: true } : {}),
        ...(payload.userId ? { userId: payload.userId } : {}),
      });
    });
    channel.on("broadcast", { event: "gift-sent" }, ({ payload }: { payload: GiftPayload }) => {
      if (!payload?.id || !payload.giftType) return;
      pushGift(payload);
    });
    room.current = channel;
    announcedLiveRef.current = false;
    channel.subscribe((status: string) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setSignalReconnecting(true);
        return;
      }
      if (status !== "SUBSCRIBED") return;
      setSignalReconnecting(false);
      setBroadcasting(true);
      void loadGiftHistory(userId);
      void directory.current?.track({
        userId,
        username,
        title: title.trim() || "Live now",
        ...(gaming ? { game: gameLabel(game) } : {}),
        since: Date.now(),
        live: true,
      });
      if (!announcedLiveRef.current) {
        announcedLiveRef.current = true;
        toast.success("You are live!");
      }
    });
  }

  async function joinLive(host: LiveHost) {
    setMode("viewer");
    setHostId(host.userId);
    setGiftFeed([]);
    void loadGiftHistory(host.userId);
    setConnecting(true);
    setEnded(false);
    setSignalReconnecting(false);
    const channel = supabase.channel(`coolerup-live-room-${host.userId}`, {
      config: { broadcast: { self: false } },
    });
    const requestViewerReconnect = () => {
      clearPeerDisconnectTimer(host.userId);
      const stale = peers.current.get(host.userId);
      if (stale) {
        stale.close();
        peers.current.delete(host.userId);
      }
      if (
        room.current === channel &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        broadcast("viewer-join", { viewerId: viewerToken.current });
      }
    };
    channel.on(
      "broadcast",
      { event: "host-offer" },
      async ({ payload }: { payload: { to: string; sdp: RTCSessionDescriptionInit } }) => {
        if (payload.to !== viewerToken.current) return;
        clearPeerDisconnectTimer(host.userId);
        peers.current.get(host.userId)?.close();
        const peer = new RTCPeerConnection({
          iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
        });
        peers.current.set(host.userId, peer);
        peer.ontrack = (event) => {
          setRemoteStream(event.streams[0] ?? null);
          setConnecting(false);
          setSignalReconnecting(false);
        };
        peer.onicecandidate = (event) => {
          if (event.candidate)
            broadcast("viewer-candidate", {
              viewerId: viewerToken.current,
              candidate: event.candidate.toJSON(),
            });
        };
        peer.onconnectionstatechange = () => {
          if (peer.connectionState === "connected") {
            clearPeerDisconnectTimer(host.userId);
            setSignalReconnecting(false);
            setConnecting(false);
            return;
          }
          if (peer.connectionState === "disconnected") {
            setSignalReconnecting(true);
            peer.restartIce?.();
            if (!peerDisconnectTimers.current.has(host.userId)) {
              const timer = window.setTimeout(() => {
                peerDisconnectTimers.current.delete(host.userId);
                if (
                  peers.current.get(host.userId) === peer &&
                  (peer.connectionState === "disconnected" || peer.connectionState === "failed")
                ) {
                  requestViewerReconnect();
                }
              }, SIGNAL_LOSS_GRACE_MS);
              peerDisconnectTimers.current.set(host.userId, timer);
            }
            return;
          }
          if (peer.connectionState === "failed") {
            setSignalReconnecting(true);
            if (typeof navigator !== "undefined" && navigator.onLine !== false) {
              if (!peerDisconnectTimers.current.has(host.userId)) {
                const timer = window.setTimeout(() => {
                  peerDisconnectTimers.current.delete(host.userId);
                  if (peers.current.get(host.userId) === peer) {
                    requestViewerReconnect();
                  }
                }, 1500);
                peerDisconnectTimers.current.set(host.userId, timer);
              }
            }
          }
        };
        await peer.setRemoteDescription(payload.sdp);
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        broadcast("viewer-answer", { viewerId: viewerToken.current, sdp: answer });
      },
    );
    channel.on(
      "broadcast",
      { event: "host-candidate" },
      async ({ payload }: { payload: { to: string; candidate: RTCIceCandidateInit } }) => {
        if (payload.to === viewerToken.current)
          await peers.current
            .get(host.userId)
            ?.addIceCandidate(payload.candidate)
            .catch(() => {});
      },
    );
    channel.on("broadcast", { event: "stream-ended" }, () => {
      clearPeerDisconnectTimer(host.userId);
      setEnded(true);
      setConnecting(false);
      setSignalReconnecting(false);
      setRemoteStream(null);
      setRemoteSharingScreen(false);
    });
    channel.on(
      "broadcast",
      { event: "screen-share-state" },
      ({ payload }: { payload: { to?: string; sharing?: boolean } }) => {
        if (payload?.to && payload.to !== viewerToken.current) return;
        setRemoteSharingScreen(Boolean(payload?.sharing));
      },
    );
    channel.on("broadcast", { event: "chat-message" }, ({ payload }: { payload: ChatMessage }) => {
      if (!payload?.id || (!payload.body && !payload.gif)) return;
      pushMessage({
        id: payload.id,
        username: payload.username || "guest",
        body: String(payload.body ?? "").slice(0, 240),
        at: payload.at || Date.now(),
        ...(payload.gif ? { gif: String(payload.gif) } : {}),
        ...(payload.gifCredit ? { gifCredit: String(payload.gifCredit).slice(0, 60) } : {}),
        ...(payload.system ? { system: true } : {}),
        ...(payload.userId ? { userId: payload.userId } : {}),
      });
    });
    channel.on("broadcast", { event: "gift-sent" }, ({ payload }: { payload: GiftPayload }) => {
      if (!payload?.id || !payload.giftType) return;
      pushGift(payload);
    });
    room.current = channel;
    channel.subscribe((status: string) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setSignalReconnecting(true);
        return;
      }
      if (status === "SUBSCRIBED") {
        setSignalReconnecting(false);
        const existingPeer = peers.current.get(host.userId);
        if (
          !existingPeer ||
          existingPeer.connectionState === "failed" ||
          existingPeer.connectionState === "closed"
        ) {
          broadcast("viewer-join", { viewerId: viewerToken.current });
        }
      }
    });
  }

  // Keep WebRTC + Realtime presence resilient when network signal drops & returns.
  useEffect(() => {
    if (!mode) return;
    const onOffline = () => {
      if ((mode === "host" && broadcasting) || (mode === "viewer" && !ended)) {
        setSignalReconnecting(true);
      }
    };
    const onOnline = () => {
      if (mode === "host" && broadcasting) {
        peers.current.forEach((peer) => peer.restartIce?.());
        if (userId && username) {
          void directory.current?.track({
            userId,
            username,
            title: title.trim() || "Live now",
            ...(gaming ? { game: gameLabel(game) } : {}),
            since: Date.now(),
            live: true,
          });
        }
        setSignalReconnecting(false);
      } else if (mode === "viewer" && hostId && !ended) {
        const peer = peers.current.get(hostId);
        if (peer && peer.connectionState !== "failed" && peer.connectionState !== "closed") {
          peer.restartIce?.();
        } else if (room.current) {
          peer?.close();
          peers.current.delete(hostId);
          broadcast("viewer-join", { viewerId: viewerToken.current });
        }
      }
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [mode, broadcasting, ended, hostId, userId, username, title, gaming, game]);

  // Deep link: `?host=` opens straight into that stream.
  useEffect(() => {
    if (!open || !initialHost || mode) return;
    void joinLive({
      userId: initialHost.userId,
      username: initialHost.username,
      title: "Live now",
      since: Date.now(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialHost]);

  const startHost = async (gameStream = false) => {
    if (!userId || !username) {
      toast.error("Sign in to start a live stream.");
      return;
    }
    const latest = liveEligibility.loading
      ? await fetchGoLiveEligibility(userId, username)
      : liveEligibility;
    if (!latest.allowed) {
      toast.error(goLiveGateMessage(latest));
      return;
    }
    setGaming(gameStream);
    setMode("host");
  };

  const closeMenu = () => onOpenChange(false);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    document.body.setAttribute("data-create-sheet-open", "true");
    return () => {
      document.body.removeAttribute("data-create-sheet-open");
    };
  }, [open]);

  /* ---------------------------------------------------------------------- */
  /*  Moderation actions                                                    */
  /* ---------------------------------------------------------------------- */

  async function resolveUserId(name: string): Promise<string | null> {
    const clean = name.replace(/^@/, "").trim();
    if (!clean) return null;
    const byHandle = await supabase.from("profiles").select("id").eq("handle", clean).maybeSingle();
    if (byHandle.data) return (byHandle.data as { id: string }).id;
    const byName = await supabase.from("profiles").select("id").eq("username", clean).maybeSingle();
    return byName.data ? (byName.data as { id: string }).id : null;
  }

  async function openNameMenu(message: ChatMessage) {
    if (message.gift || message.system || message.self) return;
    let uid = message.userId ?? null;
    if (!uid) uid = await resolveUserId(message.username);
    setNameMenu({ username: message.username, userId: uid, message });
  }

  async function doAddMod(targetId: string, name: string) {
    if (!liveId || !isHost) return;
    setBusyMod(true);
    const result = await addModerator(liveId, targetId);
    setBusyMod(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    await moderation.refresh();
    announce(modAnnouncement(name));
    toast.success(`@${name} is now a moderator`);
    setNameMenu(null);
  }

  async function doRemoveMod(mod: LiveMod) {
    if (!liveId || !isHost) return;
    setBusyMod(true);
    const result = await removeModerator(liveId, mod.user_id);
    setBusyMod(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    await moderation.refresh();
    announce(unmodAnnouncement(displayName(mod.profile ?? {})));
  }

  async function doMute(targetId: string, name: string, minutes: number | null) {
    if (!liveId || !isMod) return;
    setBusyMod(true);
    const result = await muteUser(liveId, targetId, minutes);
    setBusyMod(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    await moderation.refresh();
    announce(
      muteAnnouncement(name, {
        until: minutes ? new Date(Date.now() + minutes * 60000).toISOString() : null,
      }),
    );
    toast.success(`@${name} was muted`);
    setNameMenu(null);
  }

  async function doBlock(targetId: string, name: string) {
    if (!liveId || !isMod) return;
    setBusyMod(true);
    await muteUser(liveId, targetId, null);
    await leaveGuestStage(liveId, targetId);
    setBusyMod(false);
    await moderation.refresh();
    await joinState.refresh();
    announce(blockAnnouncement(name));
    toast.success(`@${name} was removed from this LIVE`);
    setNameMenu(null);
  }

  async function doPin(message: ChatMessage) {
    if (!liveId || !isMod) return;
    const pinned: PinnedMessage = {
      id: message.id,
      username: message.username,
      body: message.body,
      at: message.at,
    };
    const result = await pinMessage(liveId, pinned);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    moderation.setPinned(pinned);
    toast.success("Comment pinned");
    setNameMenu(null);
  }

  async function doUnpin() {
    if (!liveId || !isMod) return;
    await pinMessage(liveId, null);
    moderation.setPinned(null);
  }

  async function toggleComments(off: boolean) {
    if (!liveId || !isMod) return;
    const result = await setCommentsOff(liveId, off);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    moderation.setCommentsOffLocal(off);
    toast.success(off ? "Comments turned off" : "Comments turned on");
  }

  async function doUnmute(mute: LiveMute) {
    if (!liveId || !isMod) return;
    const result = await unmuteUser(liveId, mute.user_id);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    await moderation.refresh();
  }

  /* ---------------------------------------------------------------------- */
  /*  Join-request actions                                                  */
  /* ---------------------------------------------------------------------- */

  async function askToJoin() {
    if (!userId) {
      openAuthDialog();
      return;
    }
    setJoinPrompt(false);
    const result = await myJoin.request();
    if (result.ok) toast.success("Request sent — waiting for the host");
    else toast.error(result.message);
  }

  async function acceptRequest(request: JoinRequest) {
    setBusyMod(true);
    const result = await respondToJoinRequest(request.id, true);
    setBusyMod(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    await joinState.refresh();
    announce(`@${requestName(request)} joined the LIVE 🎉`);
  }

  async function rejectRequest(request: JoinRequest) {
    setBusyMod(true);
    const result = await respondToJoinRequest(request.id, false);
    setBusyMod(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    await joinState.refresh();
  }

  async function removeGuest(guest: LiveGuest) {
    if (!liveId) return;
    setBusyMod(true);
    await leaveGuestStage(liveId, guest.user_id);
    setBusyMod(false);
    await joinState.refresh();
  }

  async function leaveStage() {
    if (!liveId) return;
    await leaveGuestStage(liveId);
    localStream.current?.getTracks().forEach((track) => track.stop());
    localStream.current = null;
    setCameraReady(false);
    await myJoin.refresh();
  }

  /* ---------------------------------------------------------------------- */
  /*  TikTok-style chrome helpers                                           */
  /* ---------------------------------------------------------------------- */

  /** Know whether we already follow the host so the pill reads correctly. */
  useEffect(() => {
    let alive = true;
    if (mode !== "viewer" || !userId || !hostUsername || hostUsername === "host") {
      setFollowing(false);
      return;
    }
    void isFollowing(userId, hostUsername)
      .then((value) => {
        if (alive) setFollowing(value);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [mode, userId, hostUsername]);

  async function toggleFollow() {
    if (!userId) {
      openAuthDialog();
      return;
    }
    if (!hostUsername || hostUsername === "host" || followBusy) return;
    setFollowBusy(true);
    const result = following
      ? await unfollowUser({ followerId: userId, followingUsername: hostUsername })
      : await followUser({
          followerId: userId,
          followerUsername: username ?? "",
          followingUsername: hostUsername,
        });
    setFollowBusy(false);
    if (!result.ok) {
      toast.error(result.error ?? "Couldn't update follow");
      return;
    }
    setFollowing((value) => !value);
  }

  /** Heart button: float a few hearts up the screen, TikTok style. */
  function sendHearts() {
    const burst = Array.from({ length: 5 }, (_, index) => ({
      id: Date.now() + index,
      drift: (index - 2) * 14,
    }));
    setHearts((current) => [...current.slice(-24), ...burst]);
    window.setTimeout(() => {
      setHearts((current) => current.filter((heart) => !burst.some((b) => b.id === heart.id)));
    }, 2200);
  }

  async function shareLive() {
    const url =
      mode === "host"
        ? `${globalThis.location?.origin ?? ""}/live?host=${userId ?? ""}&name=${encodeURIComponent(username ?? "")}`
        : `${globalThis.location?.origin ?? ""}/live?host=${hostId ?? ""}&name=${encodeURIComponent(hostUsername)}`;
    const data = {
      title: `@${hostUsername} is LIVE on Coolerup`,
      text: `Watch @${hostUsername} live on Coolerup`,
      url,
    };
    try {
      if (navigator.share) {
        await navigator.share(data);
        return;
      }
      await navigator.clipboard.writeText(url);
      toast.success("LIVE link copied");
    } catch {
      // User dismissed the share sheet; nothing to do.
    }
  }

  /** X in the top-left: confirm before ending, just leave when watching. */
  function handleClose() {
    if (mode === "host" && broadcasting) {
      setEndConfirm(true);
      return;
    }
    finish();
  }

  /* ---------------------------------------------------------------------- */
  /*  Chat line                                                             */
  /* ---------------------------------------------------------------------- */

  /**
   * Floating TikTok-style comment: no box, just shadowed text over the video so
   * the host's face stays visible.
   */
  const renderChatLine = (message: ChatMessage) => {
    if (message.system) {
      return (
        <p
          key={message.id}
          className="w-fit max-w-full break-words rounded-full bg-black/35 px-2.5 py-0.5 text-[11px] font-semibold text-white/80 backdrop-blur-sm"
        >
          {message.body}
        </p>
      );
    }
    if (message.gift) {
      return (
        <p
          key={message.id}
          className="break-words text-[13px] font-extrabold leading-snug text-[#ffd166] drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]"
        >
          {message.body}
        </p>
      );
    }
    const mod = isModName(message.username, message.userId);
    return (
      <div
        key={message.id}
        className="break-words text-[13px] leading-snug text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]"
      >
        <button
          type="button"
          onClick={() => void openNameMenu(message)}
          className={`inline-flex items-center gap-0.5 font-extrabold ${
            mod ? "text-sky-300" : "text-white/75"
          }`}
        >
          {mod && <Shield className="h-3 w-3 shrink-0" />}@{message.username}
        </button>{" "}
        {message.body && <span className="font-medium">{message.body}</span>}
        {message.gif && (
          <>
            <img src={message.gif} alt="GIF" loading="lazy" className="mt-1 max-h-32 rounded-lg" />
            {message.gifCredit && (
              <span className="mt-0.5 block text-[9px] font-semibold text-white/70">
                Made by {message.gifCredit}
              </span>
            )}
          </>
        )}
      </div>
    );
  };

  const pinnedBar = moderation.pinned ? (
    <div className="flex items-start gap-2 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-100">
      <Pin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
      <p className="min-w-0 flex-1 break-words">
        <span className="font-extrabold">@{moderation.pinned.username}:</span>{" "}
        {moderation.pinned.body}
      </p>
      {isMod && (
        <button
          type="button"
          onClick={() => void doUnpin()}
          aria-label="Unpin comment"
          className="shrink-0 text-amber-200/80"
        >
          <PinOff className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  ) : null;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          overlayClassName="z-[99] bg-black/80"
          hideClose
          data-testid="create-sheet"
          className="sheet-up fixed bottom-0 left-0 right-0 top-auto z-[100] box-border flex max-h-[85dvh] w-full max-w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-y-auto overflow-x-hidden overscroll-contain rounded-none rounded-t-[24px] border-0 border-t border-white/15 bg-black p-0 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 text-white shadow-2xl data-[state=open]:animate-none data-[state=closed]:animate-none sm:w-full sm:max-w-full sm:rounded-none sm:rounded-t-[24px]"
        >
          <div
            aria-hidden="true"
            data-testid="create-sheet-handle"
            className="mx-auto mb-3 h-1.5 w-10 shrink-0 rounded-full bg-white/30"
          />
          <div className="mb-3 box-border flex w-full min-w-0 items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate font-display text-2xl leading-tight text-white">
                Create something
              </DialogTitle>
              <DialogDescription className="mt-0.5 truncate text-sm text-zinc-400">
                Share a moment with the Coolerup community.
              </DialogDescription>
            </div>
            <button
              type="button"
              onClick={closeMenu}
              aria-label="Close"
              data-testid="create-sheet-close"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="box-border flex w-full min-w-0 flex-col gap-3">
            <button
              type="button"
              data-testid="go-live-menu-button"
              onClick={() => {
                if (liveEligibility.loading) {
                  toast("Checking your likes count…");
                  return;
                }
                if (!liveEligibility.allowed) {
                  toast.error(goLiveGateMessage(liveEligibility));
                  return;
                }
                closeMenu();
                void startHost();
              }}
              disabled={!userId}
              className={`box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border px-4 py-[14px] text-left transition disabled:opacity-50 ${
                userId && !liveEligibility.loading && !liveEligibility.allowed
                  ? "border-white/15 bg-white/5 text-white/80 hover:bg-white/10"
                  : "border-primary/40 bg-primary/10 hover:bg-primary/20"
              }`}
            >
              <span
                data-testid="create-sheet-row-icon"
                className={`flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl text-white ${
                  userId && !liveEligibility.loading && !liveEligibility.allowed
                    ? "bg-white/10 text-zinc-300"
                    : "bg-primary"
                }`}
              >
                {userId && !liveEligibility.loading && !liveEligibility.allowed ? (
                  <Lock className="h-5 w-5" />
                ) : (
                  <Radio />
                )}
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Go live
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  {!userId
                    ? "Sign in to broadcast"
                    : liveEligibility.loading
                      ? "Checking likes…"
                      : liveEligibility.allowed
                        ? "Broadcast from your camera"
                        : `Requires 500 likes (${liveEligibility.likesReceived.toLocaleString()} / 500)`}
                </span>
              </span>
              {userId && liveEligibility.allowed ? (
                <Circle className="ml-auto h-3 w-3 shrink-0 fill-red-500 text-red-500" />
              ) : userId && !liveEligibility.loading ? (
                <Lock className="ml-auto h-4 w-4 shrink-0 text-zinc-500" />
              ) : null}
            </button>
            <button
              type="button"
              data-testid="stream-game-menu-button"
              onClick={() => {
                if (liveEligibility.loading) {
                  toast("Checking your likes count…");
                  return;
                }
                if (!liveEligibility.allowed) {
                  toast.error(goLiveGateMessage(liveEligibility));
                  return;
                }
                closeMenu();
                void startHost(true);
              }}
              disabled={!userId}
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/15 bg-white/5 px-4 py-[14px] text-left transition hover:bg-white/10 disabled:opacity-50"
            >
              <span
                data-testid="create-sheet-row-icon"
                className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white"
              >
                {userId && !liveEligibility.loading && !liveEligibility.allowed ? (
                  <Lock className="h-5 w-5" />
                ) : (
                  <Gamepad2 />
                )}
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Stream a game
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  {!userId
                    ? "Sign in to broadcast"
                    : liveEligibility.loading
                      ? "Checking likes…"
                      : liveEligibility.allowed
                        ? "Go live with your gameplay"
                        : `Requires 500 likes (${liveEligibility.likesReceived.toLocaleString()} / 500)`}
                </span>
              </span>
            </button>
            <div className="box-border w-full min-w-0 overflow-hidden rounded-2xl border border-white/10 px-4 py-3">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-zinc-500">
                <Signal className="h-3.5 w-3.5 shrink-0" /> Live now
              </div>
              {liveNow.length === 0 ? (
                <p className="py-2 text-sm text-zinc-500">
                  No one is live right now. Start the first stream.
                </p>
              ) : (
                <div className="space-y-2">
                  {liveNow.map((host) => (
                    <button
                      key={host.userId}
                      type="button"
                      onClick={() => {
                        closeMenu();
                        void joinLive(host);
                      }}
                      className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-xl bg-white/5 p-3 text-left hover:bg-white/10"
                    >
                      <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
                      <span className="min-w-0 flex-1 overflow-hidden">
                        <span className="block w-full truncate font-semibold text-white">
                          @{host.username}
                        </span>
                        <span className="block w-full truncate text-xs text-zinc-400">
                          {host.title}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <MusicPlayer player={music} open={open} />
            <button
              onClick={() => {
                closeMenu();
                onRecord();
              }}
              type="button"
              data-testid="record-video-menu-button"
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span
                data-testid="create-sheet-row-icon"
                className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white"
              >
                <Camera />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Record a video
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Capture a short moment
                </span>
              </span>
            </button>
            <button
              onClick={() => {
                closeMenu();
                onPhoto();
              }}
              type="button"
              data-testid="take-photo-menu-button"
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span
                data-testid="create-sheet-row-icon"
                className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white"
              >
                <Camera />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Take a photo
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Snap a pic with filters
                </span>
              </span>
            </button>
            <button
              onClick={() => {
                closeMenu();
                onUpload();
              }}
              type="button"
              data-testid="upload-video-menu-button"
              className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
            >
              <span
                data-testid="create-sheet-row-icon"
                className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white"
              >
                <Video />
              </span>
              <span className="min-w-0 flex-1 overflow-hidden">
                <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                  Upload a video
                </span>
                <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                  Choose a video or photo
                </span>
              </span>
            </button>
            {onTemplates && (
              <button
                onClick={() => {
                  closeMenu();
                  onTemplates();
                }}
                type="button"
                data-testid="templates-menu-button"
                className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
              >
                <span
                  data-testid="create-sheet-row-icon"
                  className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-[#25f4ee] via-[#2563EB] to-[#fe2c55] text-white"
                >
                  <LayoutTemplate />
                </span>
                <span className="min-w-0 flex-1 overflow-hidden">
                  <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                    Templates
                  </span>
                  <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                    Use beat-sync templates or create your own
                  </span>
                </span>
              </button>
            )}
            {onStory && (
              <button
                onClick={() => {
                  closeMenu();
                  onStory();
                }}
                type="button"
                data-testid="add-story-menu-button"
                className="box-border flex w-full min-w-0 items-center gap-3 overflow-hidden rounded-2xl border border-white/10 px-4 py-[14px] text-left hover:bg-white/5"
              >
                <span
                  data-testid="create-sheet-row-icon"
                  className="flex h-[52px] w-[52px] min-w-[52px] shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-[#fe2c55] to-pink-500 text-white"
                >
                  <ImageIcon />
                </span>
                <span className="min-w-0 flex-1 overflow-hidden">
                  <span className="block w-full truncate text-[17px] font-semibold leading-tight text-white">
                    Add to story
                  </span>
                  <span className="block w-full truncate text-[14px] leading-snug text-zinc-400">
                    24h photo or video with text &amp; filters
                  </span>
                </span>
              </button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={mode !== null}
        onOpenChange={(next) => {
          if (!next) finish();
        }}
      >
        <DialogContent className="block h-[100dvh] w-screen max-w-none overflow-hidden border-0 bg-black p-0 text-white sm:h-[100dvh] sm:w-screen sm:max-w-none sm:rounded-none [&>button:last-child]:hidden">
          <DialogTitle className="sr-only">
            {mode === "viewer" ? "Watch live stream" : "Go live"}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Live video broadcast and viewing.
          </DialogDescription>
          <div className="relative h-full w-full overflow-hidden bg-black">
            {/* Full-bleed video — no bars, no letterboxing, like the For You feed. */}
            {stageActive ? (
              <div className="absolute inset-0 px-1.5 pb-24 pt-[calc(env(safe-area-inset-top)+3.5rem)]">
                <LiveMultiGuest
                  liveId={liveId ?? ""}
                  selfId={userId ?? viewerToken.current}
                  selfName={username ?? "you"}
                  role={mode === "host" ? "host" : "guest"}
                  localStream={localStreamState ?? localStream.current}
                  hostSharingScreen={mode === "host" ? sharingScreen : remoteSharingScreen}
                  guests={joinState.guests}
                  {...(mode === "host"
                    ? {
                        onRemoveGuest: (uid: string) => {
                          const guest = joinState.guests.find((row) => row.user_id === uid);
                          if (guest) void removeGuest(guest);
                        },
                      }
                    : {})}
                  {...(mode === "viewer" ? { onLeaveStage: () => void leaveStage() } : {})}
                />
              </div>
            ) : mode === "host" ? (
              <video
                ref={localVideo}
                autoPlay
                muted
                playsInline
                className={`h-full w-full bg-black ${sharingScreen ? "object-contain" : "object-cover"}`}
              />
            ) : (
              <video
                ref={remoteVideo}
                autoPlay
                playsInline
                className={`h-full w-full bg-black ${remoteSharingScreen ? "object-contain" : "object-cover"}`}
              />
            )}
            {mode === "host" && (
              <input
                ref={screenMediaInputRef}
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void handlePhoneMediaFile(file);
                }}
              />
            )}
            {mode === "host" && shareMode === "board" && (
              <MobileScreenShareBoard
                onStreamReady={(stream, track) => {
                  void applySharedVideoStream(stream, track, "board");
                }}
                onStop={() => void stopScreenShare()}
              />
            )}
            {mode === "host" && shareMode === "media" && sharingScreen && !stageActive && (
              <div className="pointer-events-auto absolute inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 flex items-center justify-center gap-2">
                <div className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-3 py-1.5 text-xs font-bold text-white backdrop-blur-md">
                  <button
                    type="button"
                    onClick={() => screenMediaInputRef.current?.click()}
                    className="flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-white"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    Switch
                  </button>
                  {sharedMediaKind === "video" && (
                    <button
                      type="button"
                      onClick={() => {
                        const ctrl = mediaShareControllerRef.current;
                        if (!ctrl) return;
                        ctrl.togglePause();
                        setSharedMediaPaused(ctrl.isPaused());
                      }}
                      className="flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-white"
                    >
                      {sharedMediaPaused ? (
                        <>
                          <Play className="h-3.5 w-3.5" /> Play
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5" /> Pause
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void stopScreenShare()}
                    className="flex items-center gap-1 rounded-full bg-[#FE2C55] px-3 py-1 text-white"
                  >
                    <MonitorOff className="h-3.5 w-3.5" />
                    Stop
                  </button>
                </div>
              </div>
            )}
            {giftEvents.map((event) => (
              <GiftAnimation key={event.id} event={event} lowData={lite} onDone={dismissGift} />
            ))}
            {mode === "host" && !cameraReady && !stageActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                {cameraError ? (
                  <>
                    <Camera className="h-8 w-8 text-white/60" />
                    <p className="text-sm text-white/80">{cameraError}</p>
                  </>
                ) : (
                  <>
                    <Loader2 className="h-8 w-8 animate-spin" />
                    <p className="text-sm text-white/70">Starting your camera…</p>
                  </>
                )}
              </div>
            )}
            {mode === "viewer" && !remoteStream && !stageActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                <Radio className="h-10 w-10 text-primary" />
                <p className="font-display text-2xl">
                  {ended ? "Stream ended" : `@${hostUsername} is live`}
                </p>
                <p className="text-sm text-white/65">
                  {ended
                    ? "This broadcast has finished."
                    : connecting
                      ? "Connecting to the live stream…"
                      : "Waiting for video…"}
                </p>
              </div>
            )}

            {/* ---------------------------------------------------------------- */}
            {/* TOP: X left · LIVE pill centre · chat + overflow right            */}
            {/* ---------------------------------------------------------------- */}
            <div className="absolute inset-x-0 top-0 z-30 grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 pt-[max(0.6rem,env(safe-area-inset-top))]">
              <div className="flex justify-start">
                <button
                  onClick={handleClose}
                  aria-label={mode === "host" ? "End live stream" : "Close live stream"}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition active:scale-95"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex flex-col items-center gap-1">
                {(mode === "host" && broadcasting) || mode === "viewer" ? (
                  <span className="flex items-center gap-1.5 rounded-full bg-[#FE2C55] px-3 py-1 text-[11px] font-extrabold tracking-wide text-white shadow-lg shadow-black/30">
                    <Circle className="h-2 w-2 fill-white" /> LIVE
                    <span className="ml-0.5 font-bold tabular-nums">{viewers}</span>
                  </span>
                ) : (
                  <span className="h-7" />
                )}
                {signalReconnecting && !ended && (
                  <span
                    role="status"
                    className="rounded-full bg-amber-500/25 px-2.5 py-0.5 text-[10px] font-bold text-amber-100 backdrop-blur"
                  >
                    Reconnecting…
                  </span>
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                {mode === "host" && (
                  <button
                    type="button"
                    onClick={() => void (sharingScreen ? stopScreenShare() : startScreenShare())}
                    aria-label={sharingScreen ? "Stop sharing screen" : "Share screen"}
                    aria-pressed={sharingScreen}
                    className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-md transition active:scale-95 ${
                      sharingScreen ? "bg-[#FE2C55] text-white" : "bg-black/50 text-white"
                    }`}
                  >
                    {sharingScreen ? (
                      <MonitorOff className="h-5 w-5" />
                    ) : (
                      <MonitorUp className="h-5 w-5" />
                    )}
                  </button>
                )}
                <button
                  onClick={() => {
                    setChatOpen((value) => !value);
                    setUnread(0);
                  }}
                  aria-label={chatOpen ? "Hide live chat" : "Show live chat"}
                  aria-pressed={chatOpen}
                  className="relative flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition active:scale-95"
                >
                  <MessageCircle className="h-5 w-5" />
                  {unread > 0 && !chatOpen && (
                    <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-extrabold">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => setMenuOpen((value) => !value)}
                  aria-label="Live options"
                  aria-expanded={menuOpen}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition active:scale-95"
                >
                  <MoreVertical className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* ---------------------------------------------------------------- */}
            {/* Host bar, directly under the top row — left aligned like TikTok  */}
            {/* ---------------------------------------------------------------- */}
            <div className="absolute left-3 top-[calc(env(safe-area-inset-top)+3.25rem)] z-20 flex max-w-[72%] items-center gap-2">
              <UserAvatar
                username={hostUsername}
                className="h-9 w-9 bg-[#2A2A2A] text-sm font-black text-white ring-2 ring-white"
              />
              <div className="min-w-0">
                <p className="truncate text-[13px] font-bold text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.85)]">
                  @{hostUsername}
                </p>
                {(mode === "host" ? sharingScreen : remoteSharingScreen) ? (
                  <p className="flex items-center gap-1 text-[10px] font-bold text-white">
                    <MonitorUp className="h-3 w-3" /> Sharing screen
                  </p>
                ) : (
                  mode === "host" && <p className="text-[10px] font-semibold text-white/70">Host</p>
                )}
              </div>
              {mode === "viewer" && (
                <button
                  type="button"
                  onClick={() => void toggleFollow()}
                  disabled={followBusy}
                  className="shrink-0 rounded-full bg-white px-3 py-1 text-[11px] font-extrabold text-black disabled:opacity-60"
                >
                  {following ? "Following" : "Follow"}
                </button>
              )}
            </div>

            {/* Top gifters, tucked under the top-right icons. */}
            {giftCoins > 0 && (
              <div className="pointer-events-none absolute right-3 top-[calc(env(safe-area-inset-top)+3.25rem)] z-20 flex flex-col items-end gap-1">
                <GiftLeaderboard rows={giftFeed} />
              </div>
            )}

            {/* "LIVE with @host + @guests" line when the stage is on */}
            {stageActive && (
              <div className="pointer-events-none absolute left-3 top-[calc(env(safe-area-inset-top)+5.5rem)] z-20">
                <span className="rounded-full bg-black/55 px-3 py-1 text-[11px] font-bold text-white/85 backdrop-blur">
                  {liveWithLine(hostUsername, joinState.guests)}
                </span>
              </div>
            )}

            {/* Host: incoming join banner */}
            {mode === "host" && broadcasting && joinState.pending.length > 0 && (
              <div className="absolute inset-x-0 top-[calc(env(safe-area-inset-top)+6rem)] z-20">
                <LiveJoinBanner
                  requests={joinState.pending}
                  busy={busyMod}
                  onAccept={(request) => void acceptRequest(request)}
                  onReject={(request) => void rejectRequest(request)}
                  onOpenAll={() => setJoinSheetOpen(true)}
                />
              </div>
            )}

            {/* Overflow menu: Guests / Mods / comments / dashboard / end live */}
            {menuOpen && (
              <>
                <button
                  type="button"
                  aria-label="Close live options"
                  onClick={() => setMenuOpen(false)}
                  className="absolute inset-0 z-30 bg-transparent"
                />
                <div className="absolute right-3 top-[calc(env(safe-area-inset-top)+3.5rem)] z-40 w-56 overflow-hidden rounded-2xl border border-white/10 bg-black/60 p-1.5 text-sm text-white shadow-2xl backdrop-blur-xl">
                  {mode === "host" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          void (sharingScreen ? stopScreenShare() : startScreenShare());
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-semibold text-white"
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50">
                          {sharingScreen ? (
                            <MonitorOff className="h-4 w-4 text-white" />
                          ) : (
                            <MonitorUp className="h-4 w-4 text-white" />
                          )}
                        </span>{" "}
                        {sharingScreen ? "Stop sharing screen" : "Share screen"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          setJoinSheetOpen(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-semibold hover:bg-white/10"
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50">
                          <Users className="h-4 w-4 text-white" />
                        </span>{" "}
                        Guests
                        {joinState.pending.length > 0 && (
                          <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FE2C55] px-1 text-[10px] font-extrabold">
                            {joinState.pending.length}
                          </span>
                        )}
                      </button>
                    </>
                  ) : myJoin.status === "accepted" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void leaveStage();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-semibold hover:bg-white/10"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50">
                        <UserPlus className="h-4 w-4 text-white" />
                      </span>{" "}
                      Leave stage
                    </button>
                  ) : myJoin.status === "pending" ? (
                    <div className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-semibold text-white/60">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50">
                        <Loader2 className="h-4 w-4 text-white animate-spin" />
                      </span>{" "}
                      Request sent
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        if (userId) setJoinPrompt(true);
                        else openAuthDialog();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-semibold hover:bg-white/10"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50">
                        <UserPlus className="h-4 w-4 text-white" />
                      </span>{" "}
                      Request to join LIVE
                    </button>
                  )}

                  {(isHost || isMod) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setModOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-semibold hover:bg-white/10"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50">
                        <ShieldCheck className="h-4 w-4 text-white" />
                      </span>{" "}
                      Mods
                      {moderation.mods.length > 0 && (
                        <span className="ml-auto text-xs text-white/60">
                          {moderation.mods.length}
                        </span>
                      )}
                    </button>
                  )}

                  {(isHost || isMod) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void toggleComments(!moderation.commentsOff);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-semibold hover:bg-white/10"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50">
                        <MessageSquareOff className="h-4 w-4 text-white" />
                      </span>
                      {moderation.commentsOff ? "Turn comments on" : "Turn comments off"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      if (mode === "host") setEndConfirm(true);
                      else finish();
                    }}
                    className="mt-1 flex w-full items-center gap-2.5 rounded-xl bg-[#FE2C55]/15 px-3 py-2.5 text-left font-extrabold text-[#FE2C55] hover:bg-[#FE2C55]/25"
                  >
                    <X className="h-4 w-4" /> {mode === "host" ? "End live" : "Leave live"}
                  </button>
                </div>
              </>
            )}

            {/* ---------------------------------------------------------------- */}
            {/* BOTTOM: floating chat + one control row, TikTok style            */}
            {/* ---------------------------------------------------------------- */}
            <div className="absolute inset-x-0 bottom-0 z-20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {/* Floating hearts from the heart button */}
              <div className="pointer-events-none absolute bottom-14 right-3 h-56 w-20 overflow-visible">
                {hearts.map((heart) => (
                  <Heart
                    key={heart.id}
                    className="live-heart absolute bottom-0 h-6 w-6 fill-[#FE2C55] text-[#FE2C55]"
                    style={{ left: `${36 + heart.drift}px` }}
                  />
                ))}
              </div>

              {mode === "viewer" && myJoin.status === "accepted" && (
                <div className="mb-2 flex w-fit items-center gap-2 rounded-full bg-emerald-500/25 px-3 py-1 text-[11px] font-bold text-emerald-100 backdrop-blur">
                  <UserPlus className="h-3.5 w-3.5" /> You're on LIVE
                  <button
                    type="button"
                    onClick={() => void leaveStage()}
                    className="rounded-full bg-white/20 px-2 py-0.5 text-white"
                  >
                    Leave
                  </button>
                </div>
              )}

              {mode === "viewer" && myJoin.status === "rejected" && (
                <p className="mb-2 w-fit rounded-full bg-black/50 px-3 py-1 text-[11px] font-semibold text-white/70 backdrop-blur">
                  {JOIN_STATUS_COPY.rejected}
                </p>
              )}

              {/* Chat floats over the video, bottom-left, no box. */}
              {(mode === "viewer" || broadcasting) && chatOpen && (
                <div className="mb-2 max-h-[34vh] w-[82%] space-y-1.5 overflow-y-auto overscroll-contain pr-2 [mask-image:linear-gradient(to_bottom,transparent,black_14%)] [scrollbar-width:none]">
                  {pinnedBar}
                  <GiftTicker rows={tickerRows} />
                  {messages.length === 0 ? (
                    <p className="text-xs font-medium text-white/70 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                      {mode === "viewer"
                        ? "Be the first to say hi."
                        : "Live chat will appear here."}
                    </p>
                  ) : (
                    messages.map(renderChatLine)
                  )}
                  <div ref={chatEnd} />
                </div>
              )}

              {mode === "viewer" || broadcasting ? (
                <>
                  {showGifPicker && (
                    <GifPicker
                      className="mb-2 rounded-xl border-white/10 bg-black/70 text-white"
                      onPick={(url, meta) => {
                        setDraftGif(url);
                        setDraftGifCredit(meta?.username ? `@${meta.username}` : null);
                        setShowGifPicker(false);
                      }}
                      onClose={() => setShowGifPicker(false)}
                    />
                  )}
                  {draftGif && (
                    <div className="relative mb-2 inline-block">
                      <img src={draftGif} alt="Selected GIF" className="max-h-24 rounded-lg" />
                      <button
                        type="button"
                        onClick={() => {
                          setDraftGif(null);
                          setDraftGifCredit(null);
                        }}
                        aria-label="Remove GIF"
                        className="absolute right-1 top-1 rounded-full bg-black/70 p-1"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  )}

                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      sendChat();
                    }}
                    className="flex items-center gap-2"
                  >
                    {moderation.commentsOff && !isMod ? (
                      <p className="flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-white/20 px-4 text-xs font-semibold text-white/80 backdrop-blur-md">
                        <MessageSquareOff className="h-3.5 w-3.5" /> Comments are off
                      </p>
                    ) : (
                      <div className="relative min-w-0 flex-1">
                        <input
                          value={draft}
                          onChange={(event) => setDraft(event.target.value.slice(0, 240))}
                          placeholder="Say something…"
                          aria-label="Chat message"
                          className="h-10 w-full rounded-full border border-white/20 bg-white/20 pl-4 pr-11 text-sm text-white outline-none backdrop-blur-md placeholder:text-white/80"
                        />
                        <button
                          type="button"
                          onClick={() => setShowGifPicker((v) => !v)}
                          aria-label="Add a GIF"
                          aria-pressed={showGifPicker}
                          className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[10px] font-black text-white/85 transition active:scale-90"
                        >
                          GIF
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => (userId ? setGiftOpen(true) : openAuthDialog())}
                      aria-label="Send a gift"
                      className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition active:scale-90"
                    >
                      <Gift className="h-5 w-5" />
                      {wallet.balance != null && wallet.balance > 0 && (
                        <span className="absolute -right-1 -top-1 rounded-full bg-yellow-400 px-1 text-[9px] font-extrabold leading-4 text-black">
                          {wallet.balance > 999 ? "999+" : wallet.balance}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={sendHearts}
                      aria-label="Send a heart"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition active:scale-90"
                    >
                      <Heart className="h-5 w-5" />
                    </button>

                    {mode === "host" && (
                      <button
                        type="button"
                        onClick={() =>
                          void (sharingScreen ? stopScreenShare() : startScreenShare())
                        }
                        aria-label={sharingScreen ? "Stop sharing screen" : "Share screen"}
                        aria-pressed={sharingScreen}
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full backdrop-blur-md transition active:scale-90 ${
                          sharingScreen ? "bg-[#FE2C55] text-white" : "bg-black/50 text-white"
                        }`}
                      >
                        {sharingScreen ? (
                          <MonitorOff className="h-5 w-5" />
                        ) : (
                          <MonitorUp className="h-5 w-5" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void shareLive()}
                      aria-label="Share live stream"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition active:scale-90"
                    >
                      <Share2 className="h-5 w-5" />
                    </button>
                  </form>
                </>
              ) : (
                /* Setup sheet — the only place the topic input appears. */
                <div className="space-y-2 rounded-3xl border border-white/10 bg-black/70 p-3 backdrop-blur-xl">
                  {gaming && (
                    <input
                      value={game}
                      onChange={(event) => setGame(event.target.value.slice(0, 40))}
                      onBlur={() => setGame((current) => cleanGameName(current))}
                      placeholder="Which game are you playing?"
                      aria-label="Game name"
                      data-testid="stream-game-name"
                      className="w-full rounded-full bg-[#1A1A1A] px-4 py-3 text-base text-white outline-none placeholder:text-white/50"
                    />
                  )}
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value.slice(0, 80))}
                    placeholder="What are you going live about?"
                    className="w-full rounded-full bg-[#1A1A1A] px-4 py-3 text-base text-white outline-none placeholder:text-white/50"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void (sharingScreen ? stopScreenShare() : startScreenShare())}
                      className="flex shrink-0 items-center justify-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 py-3.5 text-sm font-bold text-white"
                    >
                      {sharingScreen ? (
                        <>
                          <MonitorOff className="h-4 w-4" /> Stop screen
                        </>
                      ) : (
                        <>
                          {gaming ? <Gamepad2 className="h-4 w-4" /> : <MonitorUp className="h-4 w-4" />}
                          {gaming ? "Share game" : "Share screen"}
                        </>
                      )}
                    </button>
                    <button
                      onClick={() => void startBroadcast()}
                      disabled={!cameraReady && !sharingScreen}
                      className="flex-1 rounded-full bg-[#FE2C55] py-3.5 font-extrabold text-white disabled:opacity-50"
                    >
                      {cameraReady || sharingScreen
                        ? "Start live stream"
                        : gaming
                          ? "Share your game first"
                          : "Camera required"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {phoneShareSheetOpen && mode === "host" && (
              <div className="absolute inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm">
                <button
                  type="button"
                  aria-label="Close phone screen share options"
                  onClick={() => setPhoneShareSheetOpen(false)}
                  className="absolute inset-0 bg-transparent"
                />
                <div className="relative z-10 w-full rounded-t-3xl border-t border-white/15 bg-black px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 text-white">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Smartphone className="h-5 w-5 text-white" />
                      <h3 className="text-base font-extrabold text-white">Share from your phone</h3>
                    </div>
                    <button
                      type="button"
                      aria-label="Close"
                      onClick={() => setPhoneShareSheetOpen(false)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => screenMediaInputRef.current?.click()}
                      className="flex w-full items-center gap-3 rounded-2xl border border-white/15 bg-[#121212] p-3.5 text-left text-white"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
                        <ImageIcon className="h-5 w-5 text-white" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-white">
                          Screenshot, Photo, or Screen Recording
                        </span>
                        <span className="block text-xs text-white/65">
                          Stream any phone screenshot, photo, or recording live to viewers
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={startPhoneBoardShare}
                      className="flex w-full items-center gap-3 rounded-2xl border border-white/15 bg-[#121212] p-3.5 text-left text-white"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
                        <Pencil className="h-5 w-5 text-white" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-white">
                          Live Drawing Board
                        </span>
                        <span className="block text-xs text-white/65">
                          Draw or sketch live on screen while your mic stays on
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void startRearCameraShare()}
                      className="flex w-full items-center gap-3 rounded-2xl border border-white/15 bg-[#121212] p-3.5 text-left text-white"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
                        <RefreshCw className="h-5 w-5 text-white" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-white">
                          Back Camera (Show Another Screen)
                        </span>
                        <span className="block text-xs text-white/65">
                          Point your back camera at a TV, game, or computer screen
                        </span>
                      </span>
                    </button>
                  </div>
                  <p className="mt-3 text-center text-[11px] leading-relaxed text-white/55">
                    iPhone and Android browsers block direct OS screen capture for web apps, so you
                    can share screenshots, screen recordings, a live board, or your back camera
                    right here.
                  </p>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* X on a live broadcast asks first, TikTok style. */}
      <Dialog open={endConfirm} onOpenChange={setEndConfirm}>
        <DialogContent className="max-w-xs rounded-2xl border-0 bg-white p-6 text-black">
          <DialogTitle className="text-lg font-extrabold text-black">End live?</DialogTitle>
          <DialogDescription className="text-sm text-neutral-600">
            Your viewers will be disconnected and this broadcast will finish.
          </DialogDescription>
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={() => setEndConfirm(false)}
              className="flex-1 rounded-full bg-[#E5E5E5] py-2.5 text-sm font-bold text-black"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setEndConfirm(false);
                finish();
              }}
              className="flex-1 rounded-full bg-[#FE2C55] py-2.5 text-sm font-extrabold text-white"
            >
              End live
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Host: moderators sheet */}
      <LiveModPanel
        open={modOpen}
        onOpenChange={setModOpen}
        hostHandle={username ?? ""}
        mods={moderation.mods}
        mutes={moderation.mutes}
        commentsOff={moderation.commentsOff}
        loading={moderation.loading}
        busy={busyMod}
        onAdd={(row) => void doAddMod(row.id, row.handle)}
        onRemove={(mod) => void doRemoveMod(mod)}
        onUnmute={(mute) => void doUnmute(mute)}
        onToggleComments={(off) => void toggleComments(off)}
      />

      {/* Host: join requests sheet */}
      <LiveJoinRequestSheet
        open={joinSheetOpen}
        onOpenChange={setJoinSheetOpen}
        requests={joinState.pending}
        guests={joinState.guests}
        busy={busyMod}
        onAccept={(request) => void acceptRequest(request)}
        onReject={(request) => void rejectRequest(request)}
        onRemoveGuest={(guest) => void removeGuest(guest)}
      />

      {/* Viewer: "Request to join?" confirm */}
      <Dialog open={joinPrompt} onOpenChange={setJoinPrompt}>
        <DialogContent className="max-w-xs rounded-3xl border-white/10 bg-zinc-950 p-6 text-white">
          <DialogTitle className="text-lg font-extrabold">Request to join?</DialogTitle>
          <DialogDescription className="text-sm text-zinc-400">
            The host will see your request and can bring you on screen. Your camera and mic turn on
            only if they accept.
          </DialogDescription>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => setJoinPrompt(false)}
              className="flex-1 rounded-full bg-white/10 py-2.5 text-sm font-bold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void askToJoin()}
              className="flex-1 rounded-full bg-[#fe2c55] py-2.5 text-sm font-extrabold"
            >
              Request
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Moderation menu for a tapped chat name */}
      <Dialog open={nameMenu !== null} onOpenChange={(next) => !next && setNameMenu(null)}>
        <DialogContent className="max-w-xs rounded-3xl border-white/10 bg-zinc-950 p-5 text-white">
          <DialogTitle className="text-base font-extrabold">
            @{nameMenu?.username ?? ""}
          </DialogTitle>
          <DialogDescription className="text-xs text-zinc-400">
            {isMod ? "Moderate this viewer." : "Viewer actions."}
          </DialogDescription>

          {!isMod ? (
            <p className="mt-4 rounded-xl bg-white/5 px-3 py-3 text-xs text-white/60">
              Only the host or a moderator can take action on chat.
            </p>
          ) : !nameMenu?.userId ? (
            <p className="mt-4 rounded-xl bg-white/5 px-3 py-3 text-xs text-white/60">
              Couldn't find this viewer's profile.
            </p>
          ) : (
            <div className="mt-4 space-y-2">
              {isHost && (
                <button
                  type="button"
                  disabled={busyMod || isModName(nameMenu.username, nameMenu.userId)}
                  onClick={() => void doAddMod(nameMenu.userId!, nameMenu.username)}
                  className="flex w-full items-center gap-2 rounded-full bg-sky-500/15 px-4 py-2.5 text-sm font-bold text-sky-200 disabled:opacity-40"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {isModName(nameMenu.username, nameMenu.userId)
                    ? "Already a moderator"
                    : "Add as Moderator"}
                </button>
              )}
              {nameMenu.message && (
                <button
                  type="button"
                  onClick={() => void doPin(nameMenu.message!)}
                  className="flex w-full items-center gap-2 rounded-full bg-amber-400/15 px-4 py-2.5 text-sm font-bold text-amber-200"
                >
                  <Pin className="h-4 w-4" /> Pin comment
                </button>
              )}
              <p className="pt-1 text-[11px] font-extrabold uppercase tracking-wide text-white/40">
                Mute
              </p>
              <div className="flex gap-2">
                {MUTE_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    disabled={busyMod}
                    onClick={() => void doMute(nameMenu.userId!, nameMenu.username, option.minutes)}
                    className="flex-1 rounded-full bg-white/10 px-2 py-2 text-[11px] font-bold text-white/80 disabled:opacity-40"
                  >
                    {option.minutes ? `${option.minutes} min` : "Permanent"}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={busyMod}
                onClick={() => void doBlock(nameMenu.userId!, nameMenu.username)}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-rose-600/90 px-4 py-2.5 text-sm font-extrabold text-white disabled:opacity-40"
              >
                <X className="h-4 w-4" /> Block & remove
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <LiveGiftPanel
        open={giftOpen}
        onOpenChange={setGiftOpen}
        christmas={christmas}
        balance={wallet.balance}
        signedIn={Boolean(userId)}
        sending={sendingGift}
        streamCoins={giftCoins}
        streamEarnings={earningsFromCoins(giftCoins).usd}
        onSend={(gift, quantity) => void sendGift(gift, quantity)}
        onRecharge={() => {
          setGiftOpen(false);
          setCoinOpen(true);
        }}
        onSignIn={() => {
          setGiftOpen(false);
          openAuthDialog();
        }}
        {...(mode === "host"
          ? {
              onOpenDashboard: () => {
                setGiftOpen(false);
                finish();
                void navigate({ to: "/live/dashboard" });
              },
            }
          : {})}
      />

      <LiveCoinSheet
        open={coinOpen}
        onOpenChange={setCoinOpen}
        balance={wallet.balance}
        signedIn={Boolean(userId)}
        onSignIn={() => {
          setCoinOpen(false);
          openAuthDialog();
        }}
      />
    </>
  );
}
