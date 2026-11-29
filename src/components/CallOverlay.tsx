import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  MessageCircle,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  Sparkles,
  SwitchCamera,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { CALL_EFFECTS, formatCallDuration, useCall } from "@/lib/calls";
import { fetchDirectMessages, sendDirectMessage, type DirectMessage } from "@/lib/dmMedia";
import { searchUsers, suggestedUsers, type SearchUser } from "@/lib/search";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

function MutedMicIcon() {
  return (
    <span data-testid="call-muted-slash" className="relative flex items-center justify-center">
      <MicOff className="h-6 w-6" />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute h-0.5 w-7 -rotate-45 rounded-full bg-[#FE2C55]"
      />
    </span>
  );
}

export function CallOverlay() {
  const {
    call,
    muted,
    video,
    cameraOff,
    facingMode,
    speakerOn,
    activeEffect,
    minimized,
    invitedPeers,
    localStream,
    remoteStream,
    acceptCall,
    declineCall,
    endCall,
    toggleMute,
    toggleCamera,
    flipCamera,
    toggleSpeaker,
    setActiveEffect,
    setMinimized,
    inviteToCall,
  } = useCall();
  const auth = useAuth();

  const localRef = useRef<HTMLVideoElement>(null);
  const remoteRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [effectsOpen, setEffectsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  // In-call DM chat state
  const [chatMsgs, setChatMsgs] = useState<DirectMessage[]>([]);
  const [chatText, setChatText] = useState("");
  const [chatSending, setChatSending] = useState(false);

  // Add-person invite picker state
  const [inviteQuery, setInviteQuery] = useState("");
  const [inviteResults, setInviteResults] = useState<SearchUser[]>([]);

  const [, tick] = useState(0);

  // Reset sub-panels whenever call ends or switches peer.
  useEffect(() => {
    if (call.status === "idle") {
      setEffectsOpen(false);
      setChatOpen(false);
      setInviteOpen(false);
      setChatText("");
      setInviteQuery("");
    }
  }, [call.status]);

  useEffect(() => {
    const el = localRef.current;
    if (el) {
      el.srcObject = localStream;
      void el.play?.()?.catch(() => {});
    }
  }, [localStream, call.status, video, minimized]);

  useEffect(() => {
    const el = remoteRef.current;
    if (el) {
      el.srcObject = remoteStream;
      void el.play?.()?.catch(() => {});
    }
  }, [remoteStream, call.status, video, minimized]);

  // Remote audio stays in a real, always-mounted element even when minimized.
  useEffect(() => {
    const el = audioRef.current;
    if (el) {
      el.srcObject = remoteStream;
      el.volume = speakerOn ? 1 : 0.45;
      void el.play?.()?.catch(() => {});
    }
  }, [remoteStream, call.status, speakerOn]);

  // 1s tick for the live MM:SS call timer.
  useEffect(() => {
    if (call.status !== "active") return;
    const id = setInterval(() => tick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [call.status]);

  // Load in-call DM thread when Chat drawer opens.
  useEffect(() => {
    if (!chatOpen || call.status === "idle") return;
    let alive = true;
    const peerClean = call.peer.toLowerCase();
    const loadMsgs = async () => {
      try {
        const all = await fetchDirectMessages();
        if (!alive) return;
        setChatMsgs(
          all.filter(
            (m) =>
              m.from_username.toLowerCase() === peerClean ||
              m.to_username.toLowerCase() === peerClean,
          ),
        );
      } catch {
        /* ignore */
      }
    };
    void loadMsgs();
    const ch =
      typeof supabase.channel === "function"
        ? supabase
            .channel(`in-call-chat:${call.peerId}`)
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "direct_messages" },
              () => {
                void loadMsgs();
              },
            )
            .subscribe()
        : null;
    return () => {
      alive = false;
      if (ch) void supabase.removeChannel(ch);
    };
  }, [
    chatOpen,
    call.status,
    call.status === "idle" ? "" : call.peer,
    call.status === "idle" ? "" : call.peerId,
  ]);

  useEffect(() => {
    if (chatOpen) chatEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [chatMsgs.length, chatOpen]);

  // Load people suggestions / search results when Add Person picker opens.
  useEffect(() => {
    if (!inviteOpen) return;
    let alive = true;
    const q = inviteQuery.trim();
    const job = q ? searchUsers(q, 10, 0) : suggestedUsers(8);
    void job
      .then((rows) => {
        if (!alive) return;
        const activePeer = call.status === "idle" ? "" : call.peer.toLowerCase();
        const me = (auth.handle ?? "").toLowerCase();
        setInviteResults(
          rows.filter(
            (u) => u.handle.toLowerCase() !== activePeer && u.handle.toLowerCase() !== me,
          ),
        );
      })
      .catch(() => {
        if (alive) setInviteResults([]);
      });
    return () => {
      alive = false;
    };
  }, [inviteOpen, inviteQuery, call.status, call.status === "idle" ? "" : call.peer, auth.handle]);

  const activeEffectCss = useMemo(
    () => CALL_EFFECTS.find((e) => e.id === activeEffect)?.filter ?? "none",
    [activeEffect],
  );

  if (call.status === "idle") return null;

  const initial = call.peer[0]?.toUpperCase() ?? "?";
  const timerOrStatus =
    call.status === "outgoing"
      ? video
        ? "Video calling…"
        : "Calling…"
      : call.status === "incoming"
        ? video
          ? "Incoming video call"
          : "Incoming voice call"
        : formatCallDuration(Date.now() - call.startedAt);

  const handleSendInCallChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (!trimmed || chatSending || !auth.user || !auth.handle) return;
    setChatSending(true);
    try {
      const res = await sendDirectMessage({
        fromId: auth.user.id,
        fromUsername: auth.handle,
        toUsername: call.peer,
        message: trimmed,
      });
      if (res.ok) {
        setChatText("");
        const all = await fetchDirectMessages();
        const peerClean = call.peer.toLowerCase();
        setChatMsgs(
          all.filter(
            (m) =>
              m.from_username.toLowerCase() === peerClean ||
              m.to_username.toLowerCase() === peerClean,
          ),
        );
      }
    } finally {
      setChatSending(false);
    }
  };

  const buttonCircleBase =
    "flex h-16 w-16 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95";

  return (
    <>
      {/* Hidden mounted audio element persists across minimized & fullscreen views */}
      <audio
        ref={audioRef}
        autoPlay
        playsInline
        className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0"
        aria-hidden="true"
      />

      {minimized ? (
        <div
          data-testid="call-minimized-bubble"
          className="fixed right-4 top-[calc(env(safe-area-inset-top)+16px)] z-[101] flex items-center gap-2.5 rounded-2xl border border-white/25 bg-black/95 p-2 text-white shadow-2xl"
        >
          <button
            type="button"
            onClick={() => setMinimized(false)}
            aria-label="Return to call"
            className="flex items-center gap-2.5 text-left"
          >
            <div className="relative flex h-12 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/40 bg-zinc-900">
              {video && remoteStream ? (
                <video
                  ref={remoteRef}
                  autoPlay
                  playsInline
                  muted
                  style={{ filter: activeEffectCss }}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="font-display text-base uppercase text-white">{initial}</span>
              )}
            </div>
            <div className="min-w-0 pr-1">
              <p className="max-w-[110px] truncate text-xs font-bold text-white">@{call.peer}</p>
              <p className="text-[11px] font-semibold tabular-nums text-white/80">
                {timerOrStatus}
              </p>
            </div>
          </button>
          <button
            type="button"
            onClick={call.status === "incoming" ? declineCall : endCall}
            aria-label="End call"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-600 text-white"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div
          data-testid="call-overlay"
          style={{ backgroundColor: "#000000" }}
          className="fixed inset-0 z-[100] h-[100dvh] w-screen overflow-hidden bg-black text-white select-none"
        >
          {/* Full-screen remote video background (TikTok-style edge-to-edge) */}
          {video && (
            <video
              ref={remoteRef}
              autoPlay
              playsInline
              muted
              style={{ filter: activeEffectCss }}
              className="absolute inset-0 h-full w-full bg-black object-cover"
            />
          )}

          {/* Subtle gradient scrims so top header and bottom username/timer stay legible */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-32 bg-gradient-to-b from-black/70 to-transparent"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-64 bg-gradient-to-t from-black/85 via-black/45 to-transparent"
          />

          {/* Top Bar: Left Minimize button, Center "Coolerup Call", Right reserved for self preview */}
          <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+16px)]">
            <button
              type="button"
              onClick={() => setMinimized(true)}
              aria-label="Minimize call"
              className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-white text-black shadow-lg"
            >
              <ChevronDown className="h-6 w-6" />
            </button>
            <p className="pointer-events-none text-xs font-semibold tracking-wide text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
              Coolerup Call
            </p>
            <div className="h-11 w-11" aria-hidden="true" />
          </div>

          {/* My video: small 120x180 rounded box, TOP RIGHT corner with safe-area */}
          {video && call.status !== "incoming" && (
            <div
              data-testid="call-local-preview"
              className="fixed right-4 top-[calc(env(safe-area-inset-top)+16px)] z-20 h-[180px] w-[120px] overflow-hidden rounded-2xl border border-white/85 bg-zinc-900 shadow-2xl"
            >
              <video
                ref={localRef}
                autoPlay
                playsInline
                muted
                style={{ filter: activeEffectCss }}
                className={`h-full w-full object-cover ${
                  facingMode === "user" ? "-scale-x-100" : ""
                } ${cameraOff ? "opacity-0" : ""}`}
              />
              {cameraOff && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-zinc-900 text-white/80">
                  <VideoOff className="h-5 w-5" />
                  <span className="text-[10px] font-semibold">Camera off</span>
                </div>
              )}
            </div>
          )}

          {/* Voice-only / ringing center avatar (well above username + bottom buttons) */}
          {(!video || call.status !== "active") && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center pb-44">
              <div className="flex h-28 w-28 items-center justify-center rounded-full border-2 border-white/30 bg-zinc-900 font-display text-4xl uppercase text-white shadow-2xl">
                {initial}
              </div>
            </div>
          )}

          {/* Bottom Stack: Effects Strip -> @username + MM:SS Timer -> Single-row 8 Messenger Buttons */}
          <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+24px)] z-30 flex flex-col items-center gap-4 px-3">
            {effectsOpen && call.status !== "incoming" && (
              <div
                data-testid="call-effects-strip"
                className="no-scrollbar flex max-w-full items-center gap-2 overflow-x-auto rounded-full border border-white/15 bg-black/80 px-3 py-2 backdrop-blur-md"
              >
                {CALL_EFFECTS.map((ef) => {
                  const selected = activeEffect === ef.id;
                  return (
                    <button
                      key={ef.id}
                      type="button"
                      onClick={() => setActiveEffect(ef.id)}
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${
                        selected ? "bg-white text-black" : "bg-white/15 text-white"
                      }`}
                    >
                      {ef.label}
                    </button>
                  );
                })}
              </div>
            )}

            {invitedPeers.length > 0 && (
              <div className="flex flex-wrap justify-center gap-1.5">
                {invitedPeers.map((handle) => (
                  <span
                    key={handle}
                    className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-sm"
                  >
                    +@{handle} invited
                  </span>
                ))}
              </div>
            )}

            <div className="pointer-events-none text-center">
              <p
                data-testid="call-peer-handle"
                className="text-xl font-bold text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]"
              >
                @{call.peer}
              </p>
              <p
                data-testid="call-timer"
                className="mt-0.5 text-sm font-semibold tabular-nums text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]"
              >
                {timerOrStatus}
              </p>
            </div>

            {call.status === "incoming" ? (
              <div
                data-testid="call-incoming-controls"
                className="flex flex-nowrap items-center justify-center gap-6"
              >
                <button
                  type="button"
                  onClick={declineCall}
                  aria-label="Decline call"
                  className={`${buttonCircleBase} bg-red-600 text-white`}
                >
                  <PhoneOff className="h-6 w-6" />
                </button>
                <button
                  type="button"
                  onClick={() => void acceptCall()}
                  aria-label="Answer call"
                  className={`${buttonCircleBase} bg-green-600 text-white`}
                >
                  <Phone className="h-6 w-6" />
                </button>
              </div>
            ) : (
              <div
                data-testid="call-controls-scroll"
                className="no-scrollbar w-full overflow-x-auto py-1"
              >
                <div
                  data-testid="call-controls-row"
                  className="mx-auto flex w-max flex-nowrap items-center gap-4 px-2"
                >
                  {/* 1. Mute / Mic */}
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? "Unmute" : "Mute"}
                    aria-pressed={muted}
                    className={`${buttonCircleBase} ${
                      muted ? "bg-zinc-600 text-white" : "bg-white text-black"
                    }`}
                  >
                    {muted ? <MutedMicIcon /> : <Mic className="h-6 w-6" />}
                  </button>

                  {/* 2. Camera On/Off */}
                  <button
                    type="button"
                    onClick={toggleCamera}
                    aria-label={cameraOff ? "Turn camera on" : "Turn camera off"}
                    aria-pressed={cameraOff}
                    className={`${buttonCircleBase} ${
                      cameraOff ? "bg-zinc-600 text-white" : "bg-white text-black"
                    }`}
                  >
                    {cameraOff ? <VideoOff className="h-6 w-6" /> : <Video className="h-6 w-6" />}
                  </button>

                  {/* 3. Flip Camera */}
                  <button
                    type="button"
                    onClick={() => void flipCamera()}
                    aria-label="Flip camera"
                    className={`${buttonCircleBase} bg-white text-black`}
                  >
                    <SwitchCamera className="h-6 w-6" />
                  </button>

                  {/* 4. Speaker */}
                  <button
                    type="button"
                    onClick={toggleSpeaker}
                    aria-label={speakerOn ? "Turn speaker off" : "Turn speaker on"}
                    aria-pressed={speakerOn}
                    className={`${buttonCircleBase} ${
                      speakerOn ? "bg-white text-black" : "bg-zinc-600 text-white"
                    }`}
                  >
                    {speakerOn ? <Volume2 className="h-6 w-6" /> : <VolumeX className="h-6 w-6" />}
                  </button>

                  {/* 5. Effects / Filters */}
                  <button
                    type="button"
                    onClick={() => {
                      setEffectsOpen((v) => !v);
                      setInviteOpen(false);
                      setChatOpen(false);
                    }}
                    aria-label="Effects and filters"
                    aria-pressed={effectsOpen || activeEffect !== "none"}
                    className={`${buttonCircleBase} bg-white text-black ${
                      effectsOpen || activeEffect !== "none" ? "ring-2 ring-white/80" : ""
                    }`}
                  >
                    <Sparkles className="h-6 w-6" />
                  </button>

                  {/* 6. Add Person / + */}
                  <button
                    type="button"
                    onClick={() => {
                      setInviteOpen((v) => !v);
                      setChatOpen(false);
                      setEffectsOpen(false);
                    }}
                    aria-label="Add person to call"
                    className={`${buttonCircleBase} bg-white text-black`}
                  >
                    <UserPlus className="h-6 w-6" />
                  </button>

                  {/* 7. Chat / Message */}
                  <button
                    type="button"
                    onClick={() => {
                      setChatOpen((v) => !v);
                      setInviteOpen(false);
                      setEffectsOpen(false);
                    }}
                    aria-label="Open call chat"
                    className={`${buttonCircleBase} bg-white text-black`}
                  >
                    <MessageCircle className="h-6 w-6" />
                  </button>

                  {/* 8. End Call — ONLY red button */}
                  <button
                    type="button"
                    onClick={endCall}
                    aria-label="End call"
                    className={`${buttonCircleBase} bg-red-600 text-white`}
                  >
                    <PhoneOff className="h-6 w-6" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* In-Call Chat Sheet (keeps call active underneath) */}
          {chatOpen && (
            <div
              data-testid="call-chat-drawer"
              className="fixed inset-x-0 bottom-0 z-40 flex h-[56dvh] flex-col rounded-t-2xl border-t border-white/15 bg-black/95 text-white backdrop-blur-md"
            >
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                <p className="text-sm font-bold text-white">Chat with @{call.peer}</p>
                <button
                  type="button"
                  onClick={() => setChatOpen(false)}
                  aria-label="Close call chat"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
                {chatMsgs.length === 0 ? (
                  <p className="py-8 text-center text-xs text-white/60">
                    No messages yet — send a note during your call.
                  </p>
                ) : (
                  chatMsgs.map((m) => {
                    const mine =
                      m.from_username.toLowerCase() === (auth.handle ?? "").toLowerCase();
                    return (
                      <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                        <div
                          className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${
                            mine ? "bg-white text-black" : "bg-zinc-800 text-white"
                          }`}
                        >
                          {m.message}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>
              <form
                onSubmit={(e) => void handleSendInCallChat(e)}
                className="flex items-center gap-2 border-t border-white/10 px-3 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3"
              >
                <input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder={`Message @${call.peer}…`}
                  className="h-10 min-w-0 flex-1 rounded-full border border-white/20 bg-zinc-900 px-4 text-sm text-white placeholder:text-white/50 outline-none"
                />
                <button
                  type="submit"
                  disabled={!chatText.trim() || chatSending}
                  aria-label="Send message"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-black disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </div>
          )}

          {/* Add Person / Invite Picker */}
          {inviteOpen && (
            <div
              data-testid="call-invite-drawer"
              className="fixed inset-x-0 bottom-0 z-40 flex h-[56dvh] flex-col rounded-t-2xl border-t border-white/15 bg-black/95 text-white backdrop-blur-md"
            >
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                <p className="text-sm font-bold text-white">Add person to call</p>
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  aria-label="Close invite picker"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="px-4 pt-3">
                <input
                  value={inviteQuery}
                  onChange={(e) => setInviteQuery(e.target.value)}
                  placeholder="Search creators by @username…"
                  className="h-10 w-full rounded-full border border-white/20 bg-zinc-900 px-4 text-sm text-white placeholder:text-white/50 outline-none"
                />
              </div>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3">
                {inviteResults.length === 0 ? (
                  <p className="py-8 text-center text-xs text-white/60">No creators found.</p>
                ) : (
                  inviteResults.map((u) => {
                    const already = invitedPeers.includes(u.handle);
                    return (
                      <div
                        key={u.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-zinc-900/70 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-white">@{u.handle}</p>
                          {u.display_name && (
                            <p className="truncate text-xs text-white/60">{u.display_name}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={already}
                          onClick={() => void inviteToCall(u.handle, u.id)}
                          className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-black disabled:opacity-50"
                        >
                          {already ? "Invited" : "Invite"}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
