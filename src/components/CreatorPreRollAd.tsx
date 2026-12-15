import { useEffect, useRef, useState } from "react";
import { Loader2, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PreRollAd } from "@/components/PreRollAd";
import { resolveFullVideoUrl } from "@/lib/fullVideos";
import { PREROLL_SKIP_SECONDS } from "@/lib/adBreaks";

export function CreatorPreRollAd({ adUrl, onDone }: { adUrl: string; onDone: () => void }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [muted, setMuted] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    let alive = true;
    void resolveFullVideoUrl(adUrl).then((url) => {
      if (!alive) return;
      if (url) setSrc(url); else setFailed(true);
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [adUrl]);

  if (failed) return <PreRollAd onDone={onDone} />;
  return (
    <div aria-label="Creator advertisement" className="relative mx-3 mt-2 aspect-video overflow-hidden rounded-lg bg-background text-foreground sm:mx-0">
      {src ? (
        <video ref={videoRef} src={src} autoPlay muted={muted} playsInline
          className="h-full w-full object-contain"
          onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime)}
          onEnded={onDone} onError={() => setFailed(true)} />
      ) : <div className="grid h-full place-items-center"><Loader2 className="size-6 animate-spin" /></div>}
      <span className="absolute left-3 top-3 rounded bg-background/80 px-2 py-1 text-xs font-semibold">Ad · Creator promotion</span>
      <div className="absolute bottom-3 right-3 flex items-center gap-2">
        <Button size="icon" variant="secondary" aria-label={muted ? "Unmute ad" : "Mute ad"} onClick={() => setMuted((value) => !value)}>
          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </Button>
        {elapsed >= PREROLL_SKIP_SECONDS ? <Button variant="secondary" onClick={onDone}>Skip ad</Button> : (
          <span className="rounded bg-background/80 px-3 py-2 text-xs">Skip in {Math.max(1, Math.ceil(PREROLL_SKIP_SECONDS - elapsed))}s</span>
        )}
      </div>
    </div>
  );
}