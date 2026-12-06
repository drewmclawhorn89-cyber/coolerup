import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const channel = {
    on: () => channel,
    subscribe: () => channel,
    send: () => Promise.resolve(),
    track: () => Promise.resolve(),
    untrack: () => Promise.resolve(),
    presenceState: () => ({}),
    unsubscribe: () => Promise.resolve(),
  };
  return { channel };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: () => mocks.channel,
    removeChannel: () => Promise.resolve(),
    rpc: () => Promise.resolve({ data: null, error: null }),
  },
}));

vi.mock("@/lib/moderation", () => ({
  reportContent: () => Promise.resolve({ ok: true }),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(() => {}, {
    success: () => {},
    error: () => {},
  }),
}));

import { ConcertStage } from "@/components/ConcertStage";
import type { StageData } from "@/lib/stage";

const performers: StageData["performers"] = [
  {
    id: "p1",
    event_id: "e1",
    user_id: "u-maya",
    username: "maya_sings",
    song_title: "Snow on the Rooftop",
    song_kind: "original",
    rights_note: "Original song, written and owned by maya_sings",
    position: 1,
    status: "on_stage",
  },
  {
    id: "p2",
    event_id: "e1",
    user_id: "u-jordan",
    username: "jordanlive",
    song_title: "O Holy Night",
    song_kind: "public_domain",
    rights_note: "Public-domain carol",
    position: 2,
    status: "queued",
  },
  {
    id: "p3",
    event_id: "e1",
    user_id: "u-caleb",
    username: "calebmusic",
    song_title: "December Lights",
    song_kind: "original",
    rights_note: "Original song",
    position: 3,
    status: "queued",
  },
];

const data: StageData = {
  event: {
    id: "e1",
    slug: "christmas-live",
    title: "Coolerup Christmas Live",
    tagline: "Singers from the Coolerup community, live on one stage.",
    event_month: 12,
    event_day: 25,
    event_end_day: 27,
    starts_at_time: "18:00:00",
    ends_at_time: "18:00:00",
    recurs_yearly: true,
  },
  performers,
  state: {
    event_id: "e1",
    current_performer_id: "p1",
    is_live: true,
    started_at: "2026-12-25T18:00:00Z",
  },
  loading: false,
  error: null,
  reload: () => Promise.resolve(),
};

const baseProps = {
  open: true,
  onClose: () => {},
  username: "fan_account",
  phase: "live" as const,
  data,
};

describe("ConcertStage — the Dec 25 stage", () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = () => {};
  });

  it("shows the event name, LIVE dot, viewers, and a leave button", () => {
    render(<ConcertStage {...baseProps} userId="u-fan" isAdmin={false} />);
    expect(screen.getAllByText("Coolerup Christmas Live").length).toBeGreaterThan(0);
    const status = screen.getByText(/watching/);
    expect(status.textContent).toContain("LIVE");
    expect(status.textContent).toMatch(/watching/);
    expect(screen.getByLabelText("Leave the stage")).toBeTruthy();
  });

  it("shows who is singing now, with the song", () => {
    render(<ConcertStage {...baseProps} userId="u-fan" isAdmin={false} />);
    expect(screen.getAllByText("@maya_sings").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Snow on the Rooftop/).length).toBeGreaterThan(0);
  });

  it("has chat, Gift, Heart and Share in the bottom bar", () => {
    render(<ConcertStage {...baseProps} userId="u-fan" isAdmin={false} />);
    expect(screen.getByPlaceholderText("Say something nice…")).toBeTruthy();
    expect(screen.getByLabelText("Send a gift")).toBeTruthy();
    expect(screen.getByLabelText("Send hearts")).toBeTruthy();
    expect(screen.getByLabelText("Share the stage")).toBeTruthy();
  });

  it("gives the audience no stage controls", () => {
    render(<ConcertStage {...baseProps} userId="u-fan" isAdmin={false} />);
    expect(screen.queryByText(/Bring on stage/)).toBeNull();
    expect(screen.queryByText("Next singer")).toBeNull();
    expect(screen.queryByText("End show")).toBeNull();
    expect(screen.queryByText(/Go live with my camera/)).toBeNull();
  });

  it("gives the admin Bring on stage, Next singer and End show", () => {
    render(<ConcertStage {...baseProps} userId="u-admin" isAdmin />);
    expect(screen.getByText(/Bring on stage: @jordanlive/)).toBeTruthy();
    expect(screen.getByText("Next singer")).toBeTruthy();
    expect(screen.getByText("End show")).toBeTruthy();
  });

  it("only lets the singer on stage turn their own camera on", () => {
    const { unmount } = render(
      <ConcertStage {...baseProps} userId="u-jordan" isAdmin={false} />,
    );
    // jordanlive is queued, not on stage, so no camera button for them.
    expect(screen.queryByText(/Go live with my camera/)).toBeNull();
    unmount();

    render(<ConcertStage {...baseProps} userId="u-maya" isAdmin={false} />);
    expect(screen.getByText("You're on stage")).toBeTruthy();
    expect(screen.getByText(/Go live with my camera/)).toBeTruthy();
  });

  it("tells the audience the stage opens Dec 25 before the show", () => {
    render(
      <ConcertStage
        {...baseProps}
        userId="u-fan"
        isAdmin={false}
        phase="before"
        data={{ ...data, state: { ...data.state!, current_performer_id: null, is_live: false } }}
      />,
    );
    expect(screen.getByText("The stage opens Dec 25 at 6 PM")).toBeTruthy();
    expect(screen.getByText(/Up first: @jordanlive/)).toBeTruthy();
  });
});
