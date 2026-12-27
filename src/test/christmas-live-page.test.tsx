import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  return { channel, captured: { options: null as unknown } };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: () => mocks.channel,
    removeChannel: () => Promise.resolve(),
    rpc: () => Promise.resolve({ data: null, error: null }),
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }),
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
  },
}));

vi.mock("@/lib/moderation", () => ({
  reportContent: () => Promise.resolve({ ok: true }),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(() => {}, { success: () => {}, error: () => {} }),
}));

// A tiny stand-in for the file-based router: capture the route options and
// render the component the real app renders for /christmas-live.
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => {
    mocks.captured.options = options;
    return { options, useSearch: () => ({}) };
  },
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

const performers = [
  {
    id: "p1",
    event_id: "e1",
    user_id: "u-maya",
    username: "maya_sings",
    song_title: "Snow on the Rooftop",
    song_kind: "original",
    rights_note: "Original song, written and owned by maya_sings",
    position: 1,
    status: "queued" as const,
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
    status: "queued" as const,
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
    status: "queued" as const,
  },
];

const data = {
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
  state: { event_id: "e1", current_performer_id: null, is_live: false, started_at: null },
  loading: false,
  error: null,
  reload: () => Promise.resolve(),
};

vi.mock("@/lib/stage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stage")>();
  return {
    ...actual,
    useChristmasLiveStage: () => data,
    loadEventReminder: () => Promise.resolve(null),
    saveEventReminder: () => Promise.resolve({ ok: true }),
    addStagePerformer: () => Promise.resolve({ ok: true }),
    removeStagePerformer: () => Promise.resolve({ ok: true }),
    bringOnStage: () => Promise.resolve({ ok: true }),
    nextSinger: () => Promise.resolve({ ok: true }),
  };
});

const auth = { user: { id: "u-admin" }, isAdmin: true, handle: "drewmclawhorn3" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => auth,
}));

await import("@/routes/christmas-live");

const EventPage = (mocks.captured.options as { component: React.ComponentType }).component;

describe("Christmas Live event page", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists the three real singers before Dec 25", () => {
    render(<EventPage />);
    expect(screen.getByText(/Singers: @maya_sings, @jordanlive, @calebmusic/)).toBeTruthy();
  });

  it("shows the event title, Dec 25 date and recurring yearly", () => {
    render(<EventPage />);
    expect(screen.getAllByText("Coolerup Christmas Live").length).toBeGreaterThan(0);
    expect(screen.getByText(/Recurring yearly/i)).toBeTruthy();
    expect(screen.getAllByText(/Dec 25/).length).toBeGreaterThan(0);
  });

  it("has Set Reminder and Going buttons", () => {
    render(<EventPage />);
    expect(screen.getByText(/Set reminder/i)).toBeTruthy();
    expect(screen.getByText(/^Going$/)).toBeTruthy();
  });

  it("shows the singing rules, including no lip-syncing", () => {
    render(<EventPage />);
    expect(screen.getByText(/No lip-syncing/i)).toBeTruthy();
  });

  it("shows the admin queue with a Bring on stage control", () => {
    render(<EventPage />);
    expect(screen.getAllByText(/Bring on stage/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Next singer")).toBeTruthy();
  });

  it("does not show a next-year countdown after the stage closes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T12:00:00"));
    render(<EventPage />);
    expect(screen.queryByText(/Next one opens in/i)).toBeNull();
    expect(screen.queryByText(/Stage opens in/i)).toBeNull();
    expect(screen.getByText("The next countdown starts November 1.")).toBeTruthy();
  });

  it("shows the stage countdown again on November 1", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-11-01T00:00:00"));
    render(<EventPage />);
    expect(screen.getByText("Stage opens in")).toBeTruthy();
    expect(screen.queryByText("The next countdown starts November 1.")).toBeNull();
  });
});
