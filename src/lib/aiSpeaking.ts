import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * Does the AI have a voice coming out of the speaker right now?
 *
 * The live model has no video track, so the call screen needs its own cue for
 * "the AI is talking" to move the face's mouth. The played-back audio element
 * is the honest signal: while it is unpaused and its playhead is advancing, the
 * AI is audible. A short silence window keeps the mouth moving across the gaps
 * between audio chunks instead of flickering on every tick.
 */

const SILENCE_MS = 280;
const TICK_MS = 90;

export function useAiSpeaking(
  audioRef: RefObject<HTMLAudioElement | null>,
  active: boolean,
): boolean {
  const [speaking, setSpeaking] = useState(false);
  const heardAt = useRef(0);

  useEffect(() => {
    if (!active) {
      heardAt.current = 0;
      setSpeaking(false);
      return;
    }
    let lastTime = -1;
    const id = setInterval(() => {
      const audio = audioRef.current;
      const now = Date.now();
      if (audio && !audio.paused && audio.currentTime !== lastTime) {
        lastTime = audio.currentTime;
        heardAt.current = now;
      }
      setSpeaking(now - heardAt.current < SILENCE_MS);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [audioRef, active]);

  return speaking;
}
