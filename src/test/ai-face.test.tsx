import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiFace } from "@/components/AiFace";
import { useAiSpeaking } from "@/lib/aiSpeaking";

/**
 * During a FaceTime call the AI has to look like it is talking: the face
 * switches between a closed-mouth and an open-mouth still while its voice is
 * audible, and goes still the moment the voice stops.
 */

function SpeakingProbe({
  audio,
  active,
}: {
  audio: { paused: boolean; currentTime: number };
  active: boolean;
}) {
  const speaking = useAiSpeaking(
    { current: audio as unknown as HTMLAudioElement | null },
    active,
  );
  return <span data-testid="speaking">{speaking ? "yes" : "no"}</span>;
}

function tick(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("useAiSpeaking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is speaking while the played-back audio keeps advancing", () => {
    const audio = { paused: false, currentTime: 0 };
    render(<SpeakingProbe audio={audio} active />);

    expect(screen.getByTestId("speaking")).toHaveTextContent("no");

    audio.currentTime = 0.05;
    tick(90);
    expect(screen.getByTestId("speaking")).toHaveTextContent("yes");

    audio.currentTime = 0.1;
    tick(90);
    expect(screen.getByTestId("speaking")).toHaveTextContent("yes");
  });

  it("stops speaking when the audio pauses and nothing new plays", () => {
    const audio = { paused: false, currentTime: 0 };
    render(<SpeakingProbe audio={audio} active />);

    audio.currentTime = 0.05;
    tick(90);
    expect(screen.getByTestId("speaking")).toHaveTextContent("yes");

    audio.paused = true;
    tick(400);
    expect(screen.getByTestId("speaking")).toHaveTextContent("no");
  });

  it("is never speaking when the call is not connected", () => {
    const audio = { paused: false, currentTime: 1 };
    render(<SpeakingProbe audio={audio} active={false} />);
    tick(400);
    expect(screen.getByTestId("speaking")).toHaveTextContent("no");
  });
});

describe("AiFace", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function frames() {
    const imgs = Array.from(document.querySelectorAll("img"));
    return { closed: imgs[0] as HTMLImageElement, open: imgs[1] as HTMLImageElement };
  }

  it("moves the mouth while the AI is talking", () => {
    render(<AiFace speaking />);

    const { closed, open } = frames();
    expect(closed).toBeTruthy();
    expect(open).toBeTruthy();
    expect(screen.getByRole("img", { name: "Coolerup AI is talking" })).toBeInTheDocument();
    expect(open.style.opacity).toBe("0");

    tick(130);
    expect(open.style.opacity).toBe("1");

    tick(130);
    expect(open.style.opacity).toBe("0");
  });

  it("holds the mouth closed between sentences", () => {
    render(<AiFace speaking={false} />);

    expect(screen.getByRole("img", { name: "Coolerup AI" })).toBeInTheDocument();
    const { open } = frames();
    expect(open.style.opacity).toBe("0");

    tick(1000);
    expect(open.style.opacity).toBe("0");
  });

  it("shows both stills of the same face from the asset CDN", () => {
    render(<AiFace speaking={false} />);
    const { closed, open } = frames();
    expect(closed.getAttribute("src")).toContain("/__l5e/assets-v1/");
    expect(open.getAttribute("src")).toContain("/__l5e/assets-v1/");
    expect(closed.getAttribute("src")).not.toBe(open.getAttribute("src"));
  });
});
