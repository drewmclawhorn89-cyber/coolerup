import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GroupVideo } from "@/components/GroupVideo";

describe("group video automatic playback", () => {
  it("starts the visible video automatically with sound on and no tap-to-play prompt", () => {
    const { container } = render(<GroupVideo src="https://cdn.example.com/group.mp4" />);
    const video = container.querySelector("video");
    if (!video) throw new Error("Missing group video");

    expect(video.autoplay).toBe(true);
    expect(video.muted).toBe(false);
    expect(video.preload).toBe("auto");
    expect(screen.queryByText("Tap to play")).not.toBeInTheDocument();
  });
});
