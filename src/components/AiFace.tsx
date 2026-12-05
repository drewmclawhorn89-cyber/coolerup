import { useEffect, useState } from "react";
import closedFrame from "@/assets/ai-face-closed.png.asset.json";
import openFrame from "@/assets/ai-face-open.png.asset.json";
import { AiAvatar } from "@/components/AiAvatar";

/**
 * Coolerup AI's face for video calls.
 *
 * Two stills of the same person — mouth closed and mouth open mid-word — are
 * stacked and cross-faded while the AI is audible, so the face talks in step
 * with the voice instead of sitting there as a static portrait. If the frames
 * cannot load, the call falls back to the pink loop avatar rather than a hole.
 */
export function AiFace({
  speaking,
  className = "",
}: {
  speaking: boolean;
  className?: string;
}) {
  const [mouthOpen, setMouthOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!speaking) {
      setMouthOpen(false);
      return;
    }
    const id = setInterval(() => setMouthOpen((open) => !open), 130);
    return () => clearInterval(id);
  }, [speaking]);

  if (failed) {
    return (
      <div className={`grid place-items-center ${className}`}>
        <AiAvatar size={112} />
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={speaking ? "Coolerup AI is talking" : "Coolerup AI"}
      data-speaking={speaking ? "true" : "false"}
      className={`relative overflow-hidden rounded-3xl bg-black ${className}`}
    >
      <img
        src={closedFrame.url}
        alt=""
        aria-hidden
        decoding="async"
        onError={() => setFailed(true)}
        className="absolute inset-0 h-full w-full object-cover"
      />
      <img
        src={openFrame.url}
        alt=""
        aria-hidden
        decoding="async"
        onError={() => setFailed(true)}
        className="absolute inset-0 h-full w-full object-cover transition-opacity duration-100"
        style={{ opacity: mouthOpen ? 1 : 0 }}
      />
    </div>
  );
}
