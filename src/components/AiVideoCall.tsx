import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AiFace } from "@/components/AiFace";
import { useAiSpeaking } from "@/lib/aiSpeaking";
import { useLiveVoice, type LiveEvent } from "@/hooks/use-live-voice";

/**
 * FaceTime-style video call with Coolerup AI.
 *
 * The caller's camera runs for their own picture-in-picture view; the Live
 * model has no video input, so the AI side is its face — two stills of the
 * same person cross-faded while its voice is audible — while the spoken
 * conversation and captions run over the same relay as the voice call.
 *
 * VIP only, and not just in the interface: the relay refuses a call from an
 * account without VIP before it opens a paid session.
 */
export function AiVideoCall({ onClose }: { onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraRef = useRef<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(true);
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const [caption, setCaption] = useState("");

  const voice = useLiveVoice({
    onEvent: (event: LiveEvent) => {
      if (event.type === "session.output_transcript.delta" && typeof event["delta"] === "string") {
        setCaption((c) => (c + String(event["delta"])).slice(-400));
      } else if (event.type === "session.input_transcript.delta") {
        setCaption("");
      }
    },
  });
  const idle = voice.status === "idle" || voice.status === "closed";
  const speaking = useAiSpeaking(voice.audioRef, voice.status === "connected");

  // The camera belongs to this component only: it is the caller's preview, and
  // the tracks are released the moment the call screen goes away.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        cameraRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          // Autoplay can still be refused by the browser; the preview simply
          // stays dark until the call starts, and the audio path is unaffected.
          try {
            await videoRef.current.play();
          } catch {
            /* no preview yet */
          }
        }
      } catch {
        if (!cancelled) {
          setCameraOn(false);
          setCameraNote("Camera unavailable — this call is audio only.");
        }
      }
    })();
    return () => {
      cancelled = true;
      cameraRef.current?.getTracks().forEach((track) => track.stop());
      cameraRef.current = null;
    };
  }, []);

  async function startCall() {
    const { data } = await supabase.auth.getSession();
    setCaption("");
    voice.start(data.session?.access_token ?? "");
  }

  function end() {
    if (idle) onClose();
    else voice.stop();
  }

  function toggleCamera() {
    const next = !cameraOn;
    setCameraOn(next);
    cameraRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = next;
    });
  }

  const label =
    voice.status === "connected" ? "On call" :
    voice.status === "connecting" ? "Calling…" :
    voice.status === "stopping" ? "Ending…" :
    voice.status === "closed" ? "Call ended" : "Ready to call";

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-black px-6 pb-[calc(env(safe-area-inset-bottom)+2rem)] pt-[calc(env(safe-area-inset-top)+3rem)] text-white">
      <div className="flex flex-col items-center gap-4 text-center">
        <AiFace
          speaking={speaking}
          className="h-[42vh] w-full max-w-sm ring-1 ring-white/10"
        />
        <p className="text-xl font-bold">Coolerup AI</p>
        <p role="status" className="text-sm text-white/60">{label}</p>
        {voice.error && <p role="alert" className="max-w-xs text-sm text-red-400">{voice.error}</p>}
        {cameraNote && <p className="max-w-xs text-sm text-white/60">{cameraNote}</p>}
        {caption && <p className="max-w-sm text-sm text-white/80">{caption}</p>}
        {voice.playbackBlocked && (
          <button onClick={voice.resumePlayback} className="rounded-full bg-white/15 px-4 py-2 text-sm">Tap to hear Coolerup AI</button>
        )}
      </div>

      {/* The caller's own view, mirrored like every other front-camera preview. */}
      <div className="absolute bottom-32 right-4 h-40 w-28 overflow-hidden rounded-xl border border-white/20 bg-white/5 sm:h-48 sm:w-36">
        <video
          ref={videoRef}
          aria-label="Your camera"
          autoPlay
          playsInline
          muted
          className="h-full w-full -scale-x-100 object-cover"
        />
        {!cameraOn && (
          <div className="absolute inset-0 grid place-items-center bg-black/80">
            <CameraOff className="h-6 w-6 text-white/70" />
          </div>
        )}
      </div>

      <audio ref={voice.audioRef} className="hidden" />

      <div className="flex items-center gap-8">
        {idle ? (
          <button aria-label="Start FaceTime" onClick={() => void startCall()} className="grid h-16 w-16 place-items-center rounded-full bg-emerald-500">
            <Phone className="h-7 w-7" />
          </button>
        ) : (
          <button aria-label={voice.muted ? "Unmute" : "Mute"} disabled={voice.status !== "connected"} onClick={() => voice.setMuted(!voice.muted)} className="grid h-16 w-16 place-items-center rounded-full bg-white/15 disabled:opacity-40">
            {voice.muted ? <MicOff className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
          </button>
        )}
        <button
          aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}
          onClick={toggleCamera}
          className="grid h-16 w-16 place-items-center rounded-full bg-white/15"
        >
          {cameraOn ? <Camera className="h-7 w-7" /> : <CameraOff className="h-7 w-7" />}
        </button>
        <button aria-label={idle ? "Close" : "End call"} disabled={voice.status === "stopping"} onClick={end} className="grid h-16 w-16 place-items-center rounded-full bg-red-500">
          <PhoneOff className="h-7 w-7" />
        </button>
      </div>
    </div>
  );
}
