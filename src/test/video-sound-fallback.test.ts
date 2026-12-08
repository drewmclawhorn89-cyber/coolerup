import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * "Some videos have no sound even though the sound button says they're
 * unmuted."
 *
 * A video that borrows another video's sound plays with its own audio track
 * muted and a hidden <audio> element playing the borrowed sound instead. When
 * that sound file is missing, fails to sign, or the browser refuses to play it
 * (webm audio on Safari, a blocked unmuted play()), the old code muted the clip
 * and rendered no audio element at all — permanent silence with the speaker
 * icon showing "on".
 *
 * These tests pin the guardrails that keep the clip audible in every one of
 * those cases.
 */

const source = readFileSync(resolve(process.cwd(), "src/components/VideoCard.tsx"), "utf8");

describe("borrowed sound never silences a video", () => {
  it("only mutes the clip while the overlay sound is pending or playable", () => {
    expect(source).toContain(
      "const soundOverlayReady = hasBorrowedSound && Boolean(soundSrc) && !soundFailed;",
    );
    expect(source).toContain(
      "const soundOverlayPending = hasBorrowedSound && !soundResolved && !soundFailed;",
    );
    expect(source).toContain(
      "const videoMutedForSound = soundOverlayReady || soundOverlayPending;",
    );
    // The <video> element must key its mute state off that guard, not off
    // `hasBorrowedSound` alone.
    expect(source).toContain("muted={muted || videoMutedForSound}");
    expect(source).not.toContain("muted={muted || hasBorrowedSound}");
  });

  it("renders the overlay <audio> only when it is playable, and falls back on error", () => {
    expect(source).toContain("{soundOverlayReady && (");
    expect(source).toContain("onError={() => setSoundFailed(true)}");
    // A failed overlay must not be retried forever by the sync loop.
    expect(source).toContain("if (!a || !soundOverlayReady) return;");
  });

  it("treats a sound with no resolvable file as failed instead of silent", () => {
    // soundAudioUrl() resolves to "" when the file is gone or signing fails.
    expect(source).toContain("setSoundSrc(url);");
    expect(source).toContain("setSoundResolved(true);");
    expect(source).toContain("Boolean(soundSrc)");
  });

  it("starts the borrowed sound when the viewer unmutes a video, not just a photo", () => {
    // The old code only restarted the overlay for `isImage`, so a video whose
    // overlay had been paused stayed silent after tapping "Tap for sound".
    expect(source).not.toContain("if (isImage && isCardActive && !nextMuted) {");
    expect(source).toContain("if (isCardActive && !nextMuted) {");
    expect(source).toContain("if (sa && soundOverlayReady) {");
  });

  it("unmutes the clip when the overlay refuses to play", () => {
    expect(source).toContain("if (!a.muted) setSoundFailed(true);");
    expect(source).toContain("p.catch(() => setSoundFailed(true));");
  });
});
