import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { YouTubeEmbed } from "@/components/YouTubeEmbed";

const mocks = vi.hoisted(() => ({
  state: undefined as undefined | ((event: { data: number }) => void),
  start: vi.fn(), pause: vi.fn(), dispose: vi.fn(),
}));
vi.mock("@/lib/youtubeDurationProbe", () => ({
  loadPlayerApi: async () => ({ Player: class {
    constructor(_element: HTMLElement, options: { events: { onStateChange: (event: { data: number }) => void } }) {
      mocks.state = options.events.onStateChange;
    }
  } }),
}));
vi.mock("@/lib/watchHistory", () => ({
  createWatchDurationTracker: () => ({ start: mocks.start, pause: mocks.pause, dispose: mocks.dispose }),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.state = undefined; });
async function mount() {
  const firstPlay = vi.fn();
  await act(async () => { render(<YouTubeEmbed videoId="jNQXAC9IVRw" title="Video" onFirstPlay={firstPlay} onWatchThreshold={vi.fn()} />); });
  return firstPlay;
}
describe("YouTube views", () => {
  it("does not count loading, buffering, paused or ended embeds", async () => {
    const firstPlay = await mount();
    for (const data of [-1, 0, 2, 3, 5]) act(() => mocks.state?.({ data }));
    expect(firstPlay).not.toHaveBeenCalled();
  });
  it("counts actual playback exactly once even after pause and replay", async () => {
    const firstPlay = await mount();
    for (const data of [1, 2, 1, 0, 1]) act(() => mocks.state?.({ data }));
    expect(firstPlay).toHaveBeenCalledTimes(1);
  });
  it("stops watch history time when paused and ignores stale events after unmount", async () => {
    const firstPlay = await mount();
    act(() => mocks.state?.({ data: 2 }));
    expect(mocks.pause).toHaveBeenCalled();
    cleanup();
    act(() => mocks.state?.({ data: 1 }));
    expect(firstPlay).not.toHaveBeenCalled();
    expect(mocks.dispose).toHaveBeenCalledTimes(1);
  });
});