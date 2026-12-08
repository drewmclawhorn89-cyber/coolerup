/**
 * Helpers for switching a live host's outgoing WebRTC video track between
 * their camera and a screen-share capture without dropping viewers or mic audio.
 */

export function supportsScreenShare(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function"
  );
}

/**
 * Combines a replacement video track (e.g. from getDisplayMedia) with the
 * live audio tracks from an existing camera/mic stream.
 */
export function buildBroadcastStream(
  videoTrack: MediaStreamTrack,
  audioSource: MediaStream | null,
): MediaStream {
  const tracks: MediaStreamTrack[] = [videoTrack];
  if (audioSource) {
    for (const audioTrack of audioSource.getAudioTracks()) {
      if (audioTrack.readyState !== "ended") tracks.push(audioTrack);
    }
  }
  return new MediaStream(tracks);
}

/**
 * Swaps the outgoing video track on every connected WebRTC peer connection.
 * Individual peer failures are caught so one disconnected viewer cannot block
 * screen sharing for everyone else.
 */
export async function replaceVideoTrackOnPeers(
  peers: Iterable<RTCPeerConnection>,
  nextTrack: MediaStreamTrack,
  stream?: MediaStream,
): Promise<number> {
  let updated = 0;
  for (const peer of peers) {
    if (peer.connectionState === "closed") continue;
    try {
      const senders = peer.getSenders();
      const videoSender = senders.find((sender) => sender.track?.kind === "video");
      if (videoSender) {
        await videoSender.replaceTrack(nextTrack);
        updated += 1;
      } else if (stream) {
        peer.addTrack(nextTrack, stream);
        updated += 1;
      }
    } catch {
      // Best effort: ignore peers that disconnected mid-switch.
    }
  }
  return updated;
}

/** Safely stops every track on a MediaStream. */
export function stopStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped tracks.
    }
  }
}
