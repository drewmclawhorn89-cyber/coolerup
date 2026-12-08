import { useEffect, useRef, useState } from "react";
import { Eraser, MonitorOff } from "lucide-react";

const COLORS = ["#FFFFFF", "#FE2C55", "#FACC15", "#22D3EE", "#4ADE80"] as const;

type MobileScreenShareBoardProps = {
  onStreamReady: (stream: MediaStream, track: MediaStreamTrack) => void;
  onStop: () => void;
};

/**
 * Full-screen touch drawing canvas streamed live via `canvas.captureStream(30)`
 * so phone hosts can draw, write notes, or sketch live for viewers even when
 * mobile browsers block OS-level `getDisplayMedia`.
 */
export function MobileScreenShareBoard({ onStreamReady, onStop }: MobileScreenShareBoardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [color, setColor] = useState<string>(COLORS[0]);
  const colorRef = useRef<string>(COLORS[0]);
  colorRef.current = color;
  const onStreamReadyRef = useRef(onStreamReady);
  onStreamReadyRef.current = onStreamReady;

  const paintBackground = (canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = 720;
    canvas.height = 1280;
    paintBackground(canvas);

    const stream = canvas.captureStream(30);
    const track = stream.getVideoTracks()[0];
    if (track) {
      try {
        track.contentHint = "detail";
      } catch {
        // Ignore unsupported contentHint.
      }
      onStreamReadyRef.current(stream, track);
    }

    // Repaint a 1px corner pixel periodically so mobile WebRTC keeps sending
    // keyframes to viewers who join after drawing paused.
    const ctx = canvas.getContext("2d");
    const keepalive = window.setInterval(() => {
      if (!ctx) return;
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, 1, 1);
    }, 500);

    return () => {
      window.clearInterval(keepalive);
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore already-stopped tracks.
        }
      });
    };
  }, []);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const pt = toCanvasPoint(e);
    if (!canvas || !ctx || !pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastPointRef.current = pt;
    ctx.fillStyle = colorRef.current;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
    ctx.fill();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const pt = toCanvasPoint(e);
    const prev = lastPointRef.current;
    if (!canvas || !ctx || !pt || !prev) return;
    ctx.strokeStyle = colorRef.current;
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
  };

  const handlePointerEnd = () => {
    drawingRef.current = false;
    lastPointRef.current = null;
  };

  const clearBoard = () => {
    const canvas = canvasRef.current;
    if (canvas) paintBackground(canvas);
  };

  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-black">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        className="h-full w-full touch-none object-contain"
        aria-label="Live drawing board"
      />
      <div className="pointer-events-auto absolute inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 flex items-center justify-between gap-2 rounded-full border border-white/15 bg-black/75 px-3 py-2 backdrop-blur-md">
        <div className="flex items-center gap-2">
          {COLORS.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={`Draw color ${swatch}`}
              onClick={() => setColor(swatch)}
              className={`h-6 w-6 rounded-full border-2 ${
                color === swatch ? "scale-110 border-white" : "border-white/30"
              }`}
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={clearBoard}
            aria-label="Clear board"
            className="flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-bold text-white"
          >
            <Eraser className="h-3.5 w-3.5" />
            Clear
          </button>
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop sharing board"
            className="flex items-center gap-1 rounded-full bg-[#FE2C55] px-2.5 py-1 text-xs font-bold text-white"
          >
            <MonitorOff className="h-3.5 w-3.5" />
            Stop
          </button>
        </div>
      </div>
    </div>
  );
}
