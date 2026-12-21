import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sound } from "@/lib/sounds";

const soundMocks = vi.hoisted(() => {
  const broadcastSend = vi.fn().mockResolvedValue(undefined);
  const listeners: Record<string, (arg: { payload: unknown }) => void> = {};
  const channel = {
    on: (_type: string, filter: { event?: string }, cb: (arg: { payload: unknown }) => void) => {
      if (filter?.event) listeners[filter.event] = cb;
      return channel;
    },
    subscribe: (cb?: (status: string) => void) => {
      cb?.("SUBSCRIBED");
      return channel;
    },
    send: broadcastSend,
    track: () => Promise.resolve(),
    untrack: () => Promise.resolve(),
    presenceState: () => ({}),
    unsubscribe: () => Promise.resolve(),
  };

  const jingleSound: Sound = {
    id: "11111111-1111-1111-1111-111111111111",
    original_video_id: null,
    audio_url: "/sounds/christmas/jingle-bells.mp3",
    title: "Christmas - Jingle Bells",
    creator_username: "coolerup",
    uses_count: 12,
    created_at: "2026-12-01T00:00:00Z",
    source: "own",
  };

  const silentNightSound: Sound = {
    id: "22222222-2222-2222-2222-222222222222",
    original_video_id: null,
    audio_url: "/sounds/christmas/silent-night.mp3",
    title: "Christmas - Silent Night",
    creator_username: "coolerup",
    uses_count: 8,
    created_at: "2026-12-01T00:00:00Z",
    source: "own",
  };

  return {
    channel,
    listeners,
    broadcastSend,
    jingleSound,
    silentNightSound,
    addStagePerformer: vi.fn().mockResolvedValue({ ok: true }),
    getSound: vi.fn(),
    getCachedSound: vi.fn(),
    soundAudioUrl: vi.fn(),
    getChristmasSounds: vi.fn(),
    getTrendingSounds: vi.fn(),
    capturedOptions: null as unknown,
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: "u-admin" } } }),
      getSession: () => Promise.resolve({ data: { session: { user: { id: "u-admin" } } } }),
    },
    channel: () => soundMocks.channel,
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

vi.mock("@/lib/sounds", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sounds")>();
  return {
    ...actual,
    getSound: soundMocks.getSound,
    getCachedSound: soundMocks.getCachedSound,
    soundAudioUrl: soundMocks.soundAudioUrl,
    getChristmasSounds: soundMocks.getChristmasSounds,
    getTrendingSounds: soundMocks.getTrendingSounds,
  };
});

vi.mock("@/lib/songUpload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/songUpload")>();
  return {
    ...actual,
    getMyUploadedSongs: () => Promise.resolve([]),
  };
});

vi.mock("@/lib/youtubeSongs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/youtubeSongs")>();
  return {
    ...actual,
    getYouTubeSongs: () => Promise.resolve([]),
  };
});

vi.mock("@/lib/moderation", () => ({
  reportContent: () => Promise.resolve({ ok: true }),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(() => {}, { success: () => {}, error: () => {} }),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => {
    soundMocks.capturedOptions = options;
    return { options, useSearch: () => ({}) };
  },
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    children: React.ReactNode;
  }) => {
    const href =
      params && to.includes("$soundId") ? to.replace("$soundId", params["soundId"] ?? "") : to;
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

const baseData = {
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
  performers: [
    {
      id: "p1",
      event_id: "e1",
      user_id: "u-maya",
      username: "maya_sings",
      song_title: "Christmas - Jingle Bells",
      song_kind: "public_domain",
      rights_note: "Licensed carol [[sound:11111111-1111-1111-1111-111111111111]]",
      position: 1,
      status: "on_stage" as const,
    },
    {
      id: "p2",
      event_id: "e1",
      user_id: "u-jordan",
      username: "jordanlive",
      song_title: "Silent Night",
      song_kind: "public_domain",
      rights_note: "Public-domain carol",
      position: 2,
      status: "queued" as const,
    },
  ],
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

vi.mock("@/lib/stage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stage")>();
  return {
    ...actual,
    useChristmasLiveStage: () => baseData,
    loadEventReminder: () => Promise.resolve(null),
    saveEventReminder: () => Promise.resolve({ ok: true }),
    addStagePerformer: soundMocks.addStagePerformer,
    removeStagePerformer: () => Promise.resolve({ ok: true }),
    bringOnStage: () => Promise.resolve({ ok: true }),
    nextSinger: () => Promise.resolve({ ok: true }),
  };
});

vi.mock("@/hooks/useAuth", () => ({
  openAuthDialog: () => {},
  useAuth: () => ({ user: { id: "u-admin" }, isAdmin: true, handle: "drewmclawhorn3" }),
}));

import { ConcertStage } from "@/components/ConcertStage";
import {
  displayStageRightsNote,
  encodeStageRightsWithSound,
  extractStageSoundId,
  resolveStagePerformerSound,
} from "@/lib/stage";

await import("@/routes/christmas-live");
const EventPage = (soundMocks.capturedOptions as { component: React.ComponentType }).component;

describe("Christmas Live Coolerup Sounds integration", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    window.HTMLElement.prototype.scrollIntoView = () => {};
    soundMocks.getCachedSound.mockReturnValue(null);
    soundMocks.soundAudioUrl.mockImplementation(async (s: Sound) => s.audio_url);
    soundMocks.getChristmasSounds.mockResolvedValue([
      soundMocks.jingleSound,
      soundMocks.silentNightSound,
    ]);
    soundMocks.getTrendingSounds.mockResolvedValue([
      soundMocks.jingleSound,
      soundMocks.silentNightSound,
    ]);
    soundMocks.getSound.mockImplementation(async (id: string) => {
      if (id === soundMocks.jingleSound.id || id === "name:Christmas%20-%20Jingle%20Bells") {
        return soundMocks.jingleSound;
      }
      if (id === "name:Christmas%20-%20Silent%20Night") {
        return soundMocks.silentNightSound;
      }
      return null;
    });
  });

  it("encodes, extracts, and strips stage sound tags cleanly", () => {
    const encoded = encodeStageRightsWithSound("Own carol", soundMocks.jingleSound.id);
    expect(encoded).toBe(`Own carol [[sound:${soundMocks.jingleSound.id}]]`);
    expect(extractStageSoundId(encoded)).toBe(soundMocks.jingleSound.id);
    expect(displayStageRightsNote(encoded)).toBe("Own carol");
    expect(encodeStageRightsWithSound("   ", null)).toBeNull();
  });

  it("resolves a performer sound by tagged id or Christmas carol fallback", async () => {
    const byTag = await resolveStagePerformerSound(baseData.performers[0]);
    expect(byTag?.id).toBe(soundMocks.jingleSound.id);

    const byFallback = await resolveStagePerformerSound(baseData.performers[1]);
    expect(byFallback?.id).toBe(soundMocks.silentNightSound.id);
  });

  it("links singers in the lineup to Coolerup Sounds and lets admin queue a sound from SoundPickerDialog", async () => {
    render(<EventPage />);

    await waitFor(() => {
      const link = screen.getByRole("link", { name: "Christmas - Jingle Bells" });
      expect(link.getAttribute("href")).toBe(`/sound/${soundMocks.jingleSound.id}`);
    });

    fireEvent.click(screen.getByRole("button", { name: "Use Sound" }));
    const queueDialog = await screen.findByRole("dialog");
    fireEvent.click(await within(queueDialog).findByText("Use sound from video"));

    const silentNightMatches = await within(queueDialog).findAllByText("Christmas - Silent Night");
    fireEvent.click(silentNightMatches[0]!);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    fireEvent.change(screen.getByPlaceholderText("Coolerup username"), {
      target: { value: "caroler" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add to queue/i }));

    await waitFor(() => {
      expect(soundMocks.addStagePerformer).toHaveBeenCalledWith(
        expect.objectContaining({
          username: "caroler",
          songTitle: "Christmas - Silent Night",
          songKind: "public_domain",
          soundId: soundMocks.silentNightSound.id,
        }),
      );
    });
  });

  it("lets the host broadcast a Coolerup Sound on ConcertStage and displays it to viewers", async () => {
    render(
      <ConcertStage
        open
        onClose={() => {}}
        userId="u-admin"
        username="drewmclawhorn3"
        isAdmin
        phase="live"
        data={baseData}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Stage sound/i }));
    const stageDialog = await screen.findByRole("dialog");
    fireEvent.click(await within(stageDialog).findByText("Use sound from video"));

    const jingleMatches = await within(stageDialog).findAllByText("Christmas - Jingle Bells");
    fireEvent.click(jingleMatches[0]!);

    await waitFor(() => {
      expect(soundMocks.broadcastSend).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "broadcast",
          event: "stage-sound",
          payload: expect.objectContaining({
            sound: expect.objectContaining({ id: soundMocks.jingleSound.id }),
            playing: true,
          }),
        }),
      );
    });

    expect(screen.getByRole("button", { name: /Stop stage sound/i })).toBeTruthy();

    await act(async () => {
      soundMocks.listeners["stage-sound"]?.({
        payload: { sound: soundMocks.silentNightSound, playing: true, by: "host" },
      });
    });

    expect(screen.getAllByText("Christmas - Silent Night").length).toBeGreaterThan(0);
  });

  it("shows the performer's resolved Coolerup Sound and backing sound controls on stage", async () => {
    render(
      <ConcertStage
        open
        onClose={() => {}}
        userId="u-maya"
        username="maya_sings"
        isAdmin={false}
        phase="live"
        data={baseData}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText("Christmas - Jingle Bells").length).toBeGreaterThan(0);
    });

    expect(screen.getByRole("button", { name: /Change sound/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /(Play|Pause) backing sound/i })).toBeTruthy();
  });
});
