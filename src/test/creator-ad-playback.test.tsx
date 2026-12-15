import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CreatorPreRollAd } from "@/components/CreatorPreRollAd";

vi.mock("@/lib/fullVideos", () => ({ resolveFullVideoUrl: async () => "/test-ad.mp4" }));

describe("creator ad playback", () => {
  it("allows skipping after five seconds of actual playback, not before", async () => {
    const done = vi.fn();
    const { container } = render(<CreatorPreRollAd adUrl="storage:creator/ad.mp4" onDone={done} />);
    await screen.findByRole("button", { name: "Mute ad" });
    // Wait for URL resolution to mount the real media element.
    await waitFor(() => expect(container.querySelector("video")).not.toBeNull());
    const video = container.querySelector("video");
    if (!video) throw new Error("Missing ad player");
    expect(video.autoplay).toBe(true);
    expect(video.muted).toBe(false);
    Object.defineProperty(video, "currentTime", { configurable: true, value: 4.9 });
    fireEvent.timeUpdate(video);
    expect(screen.queryByRole("button", { name: "Skip ad" })).toBeNull();
    Object.defineProperty(video, "currentTime", { configurable: true, value: 5 });
    fireEvent.timeUpdate(video);
    fireEvent.click(screen.getByRole("button", { name: "Skip ad" }));
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("continues to the main video when the uploaded ad ends", async () => {
    const done = vi.fn();
    const { container } = render(<CreatorPreRollAd adUrl="storage:creator/ad.mp4" onDone={done} />);
    await waitFor(() => expect(container.querySelector("video")).not.toBeNull());
    const video = container.querySelector("video");
    if (!video) throw new Error("Missing ad player");
    expect(done).not.toHaveBeenCalled();
    fireEvent.ended(video);
    expect(done).toHaveBeenCalledTimes(1);
  });
});