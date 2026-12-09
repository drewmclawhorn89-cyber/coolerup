import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SoundPickerDialog } from "@/components/SoundPickerDialog";
import { SongRow } from "@/components/SongCard";
import { renameSound } from "@/lib/songUpload";
import type { Sound } from "@/lib/sounds";

const {
  mockGetUser,
  mockRpc,
  mockStorageUpload,
  mockStorageGetPublicUrl,
  mockSoundsInsertSingle,
  mockSoundsUpdateSingle,
  mockMyUploadedRows,
  mockVideosUpdateEqUser,
  mockOpenAuthDialog,
  mockToastSuccess,
  mockToastError,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockRpc: vi.fn(),
  mockStorageUpload: vi.fn(),
  mockStorageGetPublicUrl: vi.fn(),
  mockSoundsInsertSingle: vi.fn(),
  mockSoundsUpdateSingle: vi.fn(),
  mockMyUploadedRows: vi.fn(),
  mockVideosUpdateEqUser: vi.fn(),
  mockOpenAuthDialog: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  OPEN_AUTH_EVENT: "loop-open-auth",
  openAuthDialog: () => mockOpenAuthDialog(),
}));

vi.mock("@/lib/christmas", () => ({
  useChristmasMode: () => false,
}));

vi.mock("@/components/DownloadButton", () => ({
  DownloadButton: () => null,
}));

vi.mock("@/lib/sounds", () => ({
  getChristmasSounds: vi.fn(async () => []),
  getTrendingSounds: vi.fn(async () => []),
  soundAudioUrl: vi.fn(async () => "https://cdn.example.com/audio.mp3"),
  cacheSound: vi.fn(),
  formatDuration: (s: number) => `0:${String(s).padStart(2, "0")}`,
  formatPlays: (n: number) => `${n} plays`,
  getKnownDuration: () => null,
  isYouTubeSound: () => false,
  soundCoverGradient: () => "linear-gradient(135deg,#111,#333)",
  soundCoverUrl: () => null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: (...args: unknown[]) => mockGetUser(...args),
    },
    storage: {
      from: () => ({
        upload: (...args: unknown[]) => mockStorageUpload(...args),
        getPublicUrl: (...args: unknown[]) => mockStorageGetPublicUrl(...args),
        remove: vi.fn(async () => ({ error: null })),
      }),
    },
    from: (table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { handle: "music_maker" }, error: null }),
            }),
          }),
        };
      }
      if (table === "sounds") {
        return {
          insert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: () => mockSoundsInsertSingle(payload),
            }),
          }),
          update: (payload: Record<string, unknown>) => ({
            eq: (_col: string, id: string) => ({
              select: () => ({
                single: () => mockSoundsUpdateSingle(id, payload),
              }),
            }),
          }),
          select: () => ({
            eq: () => ({
              eq: () => ({
                is: () => ({
                  order: () => ({
                    limit: () => mockMyUploadedRows(),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      return {};
    },
  },
}));

vi.mock("@/lib/untypedDb", () => ({
  untypedDb: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (table: string) => {
      if (table === "videos") {
        return {
          update: (payload: Record<string, unknown>) => ({
            eq: (_col1: string, soundId: string) => ({
              eq: (_col2: string, userId: string) =>
                mockVideosUpdateEqUser(soundId, userId, payload),
            }),
          }),
        };
      }
      return {};
    },
  },
}));

describe("Adding and naming sounds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    mockStorageUpload.mockResolvedValue({ error: null });
    mockStorageGetPublicUrl.mockImplementation((path: string) => ({
      data: { publicUrl: `https://cdn.example.com/storage/v1/object/public/sounds/${path}` },
    }));
    mockMyUploadedRows.mockResolvedValue({ data: [], error: null });
    mockSoundsInsertSingle.mockImplementation(async (payload: Record<string, unknown>) => ({
      data: {
        id: "sound-new-1",
        original_video_id: null,
        audio_url: String(payload["audio_url"] ?? ""),
        title: String(payload["title"] ?? ""),
        creator_username: String(payload["creator_username"] ?? ""),
        uses_count: 0,
        created_at: "2026-12-09T00:00:00.000Z",
        source: "own",
        user_id: typeof payload["user_id"] === "string" ? payload["user_id"] : null,
      } satisfies Sound,
      error: null,
    }));
    mockVideosUpdateEqUser.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lets creators add an audio file, give it a custom name, and select it in SoundPickerDialog", async () => {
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

    expect(screen.getByText(/Keep original sound/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Add & name a sound/i }));

    // Submitting before entering a name shows validation error.
    fireEvent.click(screen.getByRole("button", { name: /Save & use sound/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Enter a name for your sound/i);

    const fileInput = screen.getByLabelText(/Choose audio file/i) as HTMLInputElement;
    const audioFile = new File(["audio-bytes"], "late_night_beat.mp3", { type: "audio/mpeg" });
    fireEvent.change(fileInput, { target: { files: [audioFile] } });

    const nameInput = screen.getByLabelText(/Sound name/i) as HTMLInputElement;
    expect(nameInput.value).toBe("late night beat");

    // Rename it before saving.
    fireEvent.change(nameInput, { target: { value: "Midnight Groove" } });
    fireEvent.click(screen.getByRole("button", { name: /Save & use sound/i }));

    await waitFor(() => {
      expect(mockSoundsInsertSingle).toHaveBeenCalledTimes(1);
    });
    expect(mockSoundsInsertSingle).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Midnight Groove",
        user_id: "user-1",
        source: "own",
        original_video_id: null,
      }),
    );
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "sound-new-1",
        title: "Midnight Groove",
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("supports recording microphone audio and naming it inside SoundPickerDialog", async () => {
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      mimeType = "audio/webm";
      state: RecordingState = "inactive";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["mic-bytes"], { type: "audio/webm" }) });
        this.onstop?.();
      }
    }

    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => fakeStream),
      },
    });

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

    fireEvent.click(screen.getByRole("button", { name: /Add & name a sound/i }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Record audio/i }));
    });

    const stopBtn = await screen.findByRole("button", { name: /Stop/i });
    await act(async () => {
      fireEvent.click(stopBtn);
    });

    expect(stopTrack).toHaveBeenCalled();
    expect(await screen.findByText("recorded-sound.webm")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Sound name/i), {
      target: { value: "Beatbox Drop" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save & use sound/i }));

    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Beatbox Drop",
        }),
      );
    });
  });

  it("shows user's added sounds under Your sounds in browse mode", async () => {
    mockMyUploadedRows.mockResolvedValue({
      data: [
        {
          id: "my-sound-1",
          original_video_id: null,
          audio_url: "https://cdn.example.com/my.mp3",
          title: "Custom Jingle",
          creator_username: "music_maker",
          uses_count: 0,
          created_at: "2026-12-09T00:00:00.000Z",
          source: "own",
          user_id: "user-1",
        },
      ],
      error: null,
    });

    const onSelect = vi.fn();
    render(
      <SoundPickerDialog open onOpenChange={vi.fn()} selectedSound={null} onSelect={onSelect} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Use sound from video/i }));

    expect(await screen.findByText("Your sounds")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Custom Jingle"));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "my-sound-1", title: "Custom Jingle" }),
    );
  });

  it("renders rename action on SongRow when onRename is provided", () => {
    const onRename = vi.fn();
    const sound: Sound = {
      id: "s-1",
      original_video_id: null,
      audio_url: "https://cdn.example.com/s.mp3",
      title: "Old Name",
      creator_username: "creator",
      uses_count: 2,
      created_at: "2026-12-09T00:00:00.000Z",
      source: "own",
      user_id: "user-1",
    };

    render(<SongRow sound={sound} onOpen={vi.fn()} onRename={onRename} />);
    fireEvent.click(screen.getByRole("button", { name: /Rename Old Name/i }));
    expect(onRename).toHaveBeenCalledTimes(1);
  });

  it("renames an owned sound via RPC and falls back to table update when RPC is absent", async () => {
    await expect(renameSound("s-1", "   ")).rejects.toThrow(/Enter a sound name/i);

    mockRpc.mockResolvedValueOnce({
      data: {
        id: "s-1",
        original_video_id: null,
        audio_url: "https://cdn.example.com/s.mp3",
        title: "New Sound Name",
        creator_username: "music_maker",
        uses_count: 3,
        created_at: "2026-12-09T00:00:00.000Z",
        source: "own",
        user_id: "user-1",
      },
      error: null,
    });

    const renamedViaRpc = await renameSound("s-1", "  New Sound Name  ");
    expect(mockRpc).toHaveBeenCalledWith("rename_sound", {
      _sound_id: "s-1",
      _title: "New Sound Name",
    });
    expect(renamedViaRpc.title).toBe("New Sound Name");

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Could not find the function public.rename_sound in the schema cache" },
    });
    mockSoundsUpdateSingle.mockResolvedValueOnce({
      data: {
        id: "s-1",
        original_video_id: null,
        audio_url: "https://cdn.example.com/s.mp3",
        title: "Fallback Name",
        creator_username: "music_maker",
        uses_count: 3,
        created_at: "2026-12-09T00:00:00.000Z",
        source: "own",
        user_id: "user-1",
      },
      error: null,
    });

    const renamedFallback = await renameSound("s-1", "Fallback Name");
    expect(mockSoundsUpdateSingle).toHaveBeenCalledWith("s-1", { title: "Fallback Name" });
    expect(mockVideosUpdateEqUser).toHaveBeenCalledWith("s-1", "user-1", {
      sound_name: "Fallback Name",
    });
    expect(renamedFallback.title).toBe("Fallback Name");
  });
});
