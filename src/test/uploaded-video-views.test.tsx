import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { YouTubePlayer } from "@/components/YouTubePlayer";

afterEach(cleanup);
function media(container: HTMLElement) {
  const video = container.querySelector("video");
  if (!video) throw new Error("Missing uploaded video player");
  return video;
}
describe("uploaded video views", () => {
  it("opens playing automatically with sound on", () => {
    const { container } = render(<YouTubePlayer src="/upload.mp4" onFirstPlay={vi.fn()} />);
    expect(media(container).autoplay).toBe(true);
    expect(media(container).muted).toBe(false);
  });

  it("does not count loading or a play request before playback starts", () => {
    const count = vi.fn();
    const { container } = render(<YouTubePlayer src="/upload.mp4" onFirstPlay={count} />);
    fireEvent.loadedMetadata(media(container));
    fireEvent.play(media(container));
    expect(count).not.toHaveBeenCalled();
  });
  it("counts actual playback once, not again on resume or replay", () => {
    const count = vi.fn();
    const { container } = render(<YouTubePlayer src="/upload.mp4" onFirstPlay={count} />);
    const video = media(container);
    fireEvent.playing(video);
    fireEvent.pause(video);
    fireEvent.playing(video);
    fireEvent.ended(video);
    fireEvent.playing(video);
    expect(count).toHaveBeenCalledTimes(1);
  });
  it("counts the next uploaded video after switching videos", () => {
    const count = vi.fn();
    const { container, rerender } = render(<YouTubePlayer src="/first.mp4" onFirstPlay={count} />);
    fireEvent.playing(media(container));
    rerender(<YouTubePlayer src="/second.mp4" onFirstPlay={count} />);
    fireEvent.playing(media(container));
    expect(count).toHaveBeenCalledTimes(2);
  });
});