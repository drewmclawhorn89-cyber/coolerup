import { useState } from "react";
import { Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AiAvatar } from "@/components/AiAvatar";
import { useLiveVoice, type LiveEvent } from "@/hooks/use-live-voice";

/** Full-screen voice call with Coolerup AI. Stays mounted while open. */
export function AiVoiceCall({ onClose }: { onClose: () => void }) {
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

  async function startCall() {
    const { data } = await supabase.auth.getSession();
    setCaption("");
    voice.start(data.session?.access_token ?? "");
  }

  function end() {
    if (idle) onClose();
    else voice.stop();
  }

  const label =
    voice.status === "connected" ? "On call" :
    voice.status === "connecting" ? "Calling…" :
    voice.status === "stopping" ? "Ending…" :
    voice.status === "closed" ? "Call ended" : "Ready to call";

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-black px-6 pb-[calc(env(safe-area-inset-bottom)+2rem)] pt-[calc(env(safe-area-inset-top)+3rem)] text-white">
      <div className="flex flex-col items-center gap-4 text-center">
        <AiAvatar size={112} />
        <p className="text-xl font-bold">Coolerup AI</p>
        <p role="status" className="text-sm text-white/60">{label}</p>
        {voice.error && <p role="alert" className="max-w-xs text-sm text-red-400">{voice.error}</p>}
        {caption && <p className="max-w-sm text-sm text-white/80">{caption}</p>}
        {voice.playbackBlocked && (
          <button onClick={voice.resumePlayback} className="rounded-full bg-white/15 px-4 py-2 text-sm">Tap to hear Coolerup AI</button>
        )}
      </div>
      <audio ref={voice.audioRef} className="hidden" />
      <div className="flex items-center gap-8">
        {idle ? (
          <button aria-label="Start call" onClick={() => void startCall()} className="grid h-16 w-16 place-items-center rounded-full bg-emerald-500">
            <Phone className="h-7 w-7" />
          </button>
        ) : (
          <button aria-label={voice.muted ? "Unmute" : "Mute"} disabled={voice.status !== "connected"} onClick={() => voice.setMuted(!voice.muted)} className="grid h-16 w-16 place-items-center rounded-full bg-white/15 disabled:opacity-40">
            {voice.muted ? <MicOff className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
          </button>
        )}
        <button aria-label={idle ? "Close" : "End call"} disabled={voice.status === "stopping"} onClick={end} className="grid h-16 w-16 place-items-center rounded-full bg-red-500">
          <PhoneOff className="h-7 w-7" />
        </button>
      </div>
    </div>
  );
}
