import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { extractYouTubeId } from "@/lib/youtube";
import {
  postYouTubePlayerCommand,
  shouldUseBorrowedSoundOverlay,
  shouldUseBorrowedYouTubeSound,
} from "@/lib/videoAudioSync";
import type { Sound } from "@/lib/sounds";

const {
  mockGetUser,
  mockAddYouTubeSong,
  mockGetYouTubeSongs,
  mockGetTrendingSounds,
  mockLoadYouTubeAudio,
  mockStopYouTubeAudio,
  mockGetYouTubeVolume,
  mockSetYouTubeVolume,
  mockToastSuccess,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockAddYouTubeSong: vi.fn(),
  mockGetYouTubeSongs: vi.fn(),
  mockGetTrendingSounds: vi.fn(),
  mockLoadYouTubeAudio: vi.fn(),
  mockStopYouTubeAudio: vi.fn(),
  mockGetYouTubeVolume: vi.fn(),
  mockSetYouTubeVolume: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: vi.fn(),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  OPEN_AUTH_EVENT: "loop-open-auth",
  openAuthDialog: vi.fn(),
}));

vi.mock("@/lib/christmas", () => ({
  useChristmasMode: () => false,
}));

vi.mock("@/lib/songUpload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/songUpload")>();
  return {
    ...actual,
    getMyUploadedSongs: vi.fn(async () => []),
  };
});

vi.mock("@/lib/youtubeAudio", () => ({
  loadYouTubeAudio: (...args: unknown[]) => mockLoadYouTubeAudio(...args),
  stopYouTubeAudio: (...args: unknown[]) => mockStopYouTubeAudio(...args),
  getYouTubeVolume: (...args: unknown[]) => mockGetYouTubeVolume(...args),
  setYouTubeVolume: (...args: unknown[]) => mockSetYouTubeVolume(...args),
}));

vi.mock("@/lib/youtubeSongs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/youtubeSongs")>();
  return {
    ...actual,
    addYouTubeSong: (...args: unknown[]) => mockAddYouTubeSong(...args),
    getYouTubeSongs: (...args: unknown[]) => mockGetYouTubeSongs(...args),
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: (...args: unknown[]) => mockGetUser(...args),
    },
    from: () => {
      const chain = {
        select: () => chain,
        order: () => chain,
        or: () => chain,
        limit: () => mockGetTrendingSounds(),
      };
      return chain;
    },
  },
}));

import { getTrendingSounds } from "@/lib/sounds";
import { SoundPickerDialog } from "@/components/SoundPickerDialog";

const ytSound: Sound = {
  id: "yt-sound-1",
  original_video_id: null,
  audio_url: "",
  title: "Blinding Lights",
  creator_username: "The Weeknd",
  uses_count: 14,
  created_at: "2026-12-09T00:00:00.000Z",
  source: "youtube",
  youtube_url: "https://www.youtube.com/watch?v=4NRXx6U8ABQ",
  cover_url: "https://i.ytimg.com/vi/4NRXx6U8ABQ/hqdefault.jpg",
  user_id: "user-1",
};

describe("YouTube Music songs in sounds and videos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    mockGetTrendingSounds.mockResolvedValue({ data: [ytSound], error: null });
    mockGetYouTubeSongs.mockResolvedValue([ytSound]);
    mockLoadYouTubeAudio.mockResolvedValue(undefined);
    mockAddYouTubeSong.mockResolvedValue(ytSound);
  });

  it("extracts video IDs from music.youtube.com and youtube-nocookie links", () => {
    expect(
      extractYouTubeId("https://music.youtube.com/watch?v=4NRXx6U8ABQ&list=RDAMVM4NRXx6U8ABQ"),
    ).toBe("4NRXx6U8ABQ");
    expect(extractYouTubeId("https://www.youtube-nocookie.com/embed/4NRXx6U8ABQ")).toBe(
      "4NRXx6U8ABQ",
    );
    expect(extractYouTubeId("https://music.youtube.com/")).toBeNull();
  });

  it("includes YouTube Music songs in getTrendingSounds for the video sound picker", async () => {
    const sounds = await getTrendingSounds(20, "");
    expect(sounds).toHaveLength(1);
    expect(sounds[0]?.source).toBe("youtube");
    expect(sounds[0]?.title).toBe("Blinding Lights");
  });

  it("lets creators paste a YouTube Music link in SoundPickerDialog and attach it to a video", async () => {
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <SoundPickerDialog
        open
        onOpenChange={onOpenChange}
        selectedSound={null}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /From YouTube Music/i }));

    fireEvent.change(screen.getByLabelText(/YouTube Music link/i), {
      target: { value: "https://music.youtube.com/watch?v=4NRXx6U8ABQ" },
    });
    fireEvent.change(screen.getByLabelText(/YouTube sound name/i), {
      target: { value: "Midnight Synth" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Add & use song/i }));

    await waitFor(() => {
      expect(mockAddYouTubeSong).toHaveBeenCalledWith({
        data: {
          url: "https://music.youtube.com/watch?v=4NRXx6U8ABQ",
          title: "Midnight Synth",
        },
      });
    });
    expect(onSelect).toHaveBeenCalledWith(ytSound);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows YouTube Music songs in browse mode and previews them through the YouTube player", async () => {
    render(
      <SoundPickerDialog open onOpenChange={vi.fn()} selectedSound={null} onSelect={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Use sound from video/i }));

    expect(await screen.findByText("YouTube Music")).toBeInTheDocument();
    expect(screen.getAllByText("Blinding Lights").length).toBeGreaterThanOrEqual(1);

    const playButtons = screen.getAllByRole("button", { name: /Play preview/i });
    fireEvent.click(playButtons[0]!);

    // Previews must always play at full volume: the Music tab can leave the
    // shared player muted, which used to make every preview silent.
    expect(mockLoadYouTubeAudio).toHaveBeenCalledWith("4NRXx6U8ABQ", true, { volume: 100 });

    fireEvent.click(screen.getByRole("button", { name: /Pause preview/i }));
    expect(mockStopYouTubeAudio).toHaveBeenCalled();
  });

  it("enables YouTube borrowed sound playback for every YouTube sound and sends player commands", () => {
    expect(
      shouldUseBorrowedYouTubeSound({
        sound: { source: "youtube", youtube_url: "https://www.youtube.com/watch?v=4NRXx6U8ABQ" },
        soundBakedIn: false,
      }),
    ).toBe(true);
    // `[[baked]]` never meant the song was really in the file — a YouTube song
    // cannot be mixed into a recording. Honouring it left posted Shorts silent,
    // so the overlay always plays.
    expect(
      shouldUseBorrowedYouTubeSound({
        sound: { source: "youtube", youtube_url: "https://www.youtube.com/watch?v=4NRXx6U8ABQ" },
        soundBakedIn: true,
      }),
    ).toBe(true);
    expect(
      shouldUseBorrowedYouTubeSound({
        sound: { source: "own", youtube_url: null },
        soundBakedIn: false,
      }),
    ).toBe(false);

    // Keeps HTML <audio> overlay off for YouTube sounds so video-sound-playback invariant holds.
    expect(
      shouldUseBorrowedSoundOverlay({
        sound: { source: "youtube", original_video_id: null, audio_url: "" },
        videoId: "v1",
        videoUrl: "storage:clip.mp4",
        soundBakedIn: false,
        soundSrc: "",
        soundAudioFailed: false,
        isImage: false,
      }),
    ).toBe(false);

    const postMessage = vi.fn();
    const fakeIframe = { contentWindow: { postMessage } } as unknown as HTMLIFrameElement;
    postYouTubePlayerCommand(fakeIframe, "unMute");
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({ event: "command", func: "unMute", args: [] }),
      "https://www.youtube-nocookie.com",
    );
  });
});
