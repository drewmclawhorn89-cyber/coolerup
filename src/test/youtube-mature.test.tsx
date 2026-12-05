import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
    from: vi.fn(),
    storage: { from: vi.fn() },
  },
}));

/** Every payload the dialog hands to the add-YouTube server function. */
const sent: { data?: Record<string, unknown> }[] = [];

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  useServerFn: () => async (options: { data?: Record<string, unknown> }) => {
    sent.push(options);
    return { id: "video-1", status: "ready" };
  },
}));

import { AddYouTubeModal } from "@/components/AddYouTubeModal";

const LINK = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

function switchInput() {
  return screen.getByRole("switch", { name: "Mark as 18+ — Mature" });
}

async function submit() {
  fireEvent.change(screen.getByLabelText("YouTube link"), { target: { value: LINK } });
  fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));
  await waitFor(() => expect(sent.length).toBe(1));
}

beforeEach(() => {
  sent.length = 0;
});

describe("adding a YouTube video from the Videos tab", () => {
  it("shows an 18+ switch that is off by default", () => {
    render(<AddYouTubeModal open onClose={vi.fn()} onAdded={vi.fn()} />);
    expect(switchInput()).toHaveAttribute("aria-checked", "false");
  });

  it("sends the video as 18+ when the switch is on", async () => {
    render(<AddYouTubeModal open onClose={vi.fn()} onAdded={vi.fn()} />);
    fireEvent.click(switchInput());
    expect(switchInput()).toHaveAttribute("aria-checked", "true");
    await submit();
    expect(sent[0]?.data).toMatchObject({ url: LINK, isMature: true });
  });

  it("keeps a plain video unmarked when the switch is untouched", async () => {
    render(<AddYouTubeModal open onClose={vi.fn()} onAdded={vi.fn()} />);
    await submit();
    expect(sent[0]?.data).toMatchObject({ url: LINK, isMature: false });
  });
});
