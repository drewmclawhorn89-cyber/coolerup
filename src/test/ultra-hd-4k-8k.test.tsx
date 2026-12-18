// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CAPTURE_RESOLUTION_OPTIONS,
  CAPTURE_RESOLUTION_PREF_KEY,
  buildCameraConstraintChain,
  getResolutionPreset,
  getUserMediaWithFallback,
  nextCaptureResolution,
  readCaptureResolution,
  writeCaptureResolution,
} from "@/lib/videoQuality";
import {
  UPLOAD_QUALITY_OPTIONS,
  buildCompressionScaleFilter,
  shouldCompressForPreset,
} from "@/lib/videoCompression";
import {
  EXPORT_RESOLUTION_OPTIONS,
  buildFfmpegVideoFilters,
  createDefaultEditOptions,
  editVideoFile,
  hasPixelOrTimingEdits,
} from "@/lib/videoEdit";
import { BUILTIN_VIDEO_TEMPLATES, assembleTemplateVideo } from "@/lib/videoTemplates";
import { TikTokVideoEditor } from "@/components/TikTokVideoEditor";
import { TikTokTemplateStudio } from "@/components/TikTokTemplateStudio";

const mockState = vi.hoisted(() => ({
  ffmpegExecArgs: [] as string[][],
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  refreshProfile: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { links: {} }, error: null }),
        }),
      }),
      update: () => ({
        eq: async () => ({ error: null }),
      }),
    }),
  },
}));

vi.mock("@/lib/videoCompression", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/videoCompression")>();
  return {
    ...actual,
    loadFfmpeg: async () => ({
      load: vi.fn(async () => {}),
      writeFile: vi.fn(async () => {}),
      exec: vi.fn(async (args: string[]) => {
        mockState.ffmpegExecArgs.push(args);
        return 0;
      }),
      readFile: vi.fn(async () => new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])),
      deleteFile: vi.fn(async () => {}),
      on: vi.fn(),
      off: vi.fn(),
      terminate: vi.fn(),
    }),
  };
});

describe("4K & 8K Ultra HD capture, upload, and studio export", () => {
  beforeEach(() => {
    localStorage.clear();
    mockState.ffmpegExecArgs = [];
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", {
        writable: true,
        value: vi.fn(() => "blob:mock-uhd"),
      });
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", {
        writable: true,
        value: vi.fn(),
      });
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("defines 4K and 8K resolution presets and round-trips capture resolution preferences", () => {
    expect(CAPTURE_RESOLUTION_OPTIONS.map((o) => o.id)).toEqual(["8k", "4k", "1080p", "720p"]);
    expect(readCaptureResolution()).toBe("4k");

    writeCaptureResolution("8k");
    expect(localStorage.getItem(CAPTURE_RESOLUTION_PREF_KEY)).toBe("8k");
    expect(readCaptureResolution()).toBe("8k");

    const p4k = getResolutionPreset("4k");
    expect(p4k.width).toBe(3840);
    expect(p4k.height).toBe(2160);
    expect(p4k.portraitWidth).toBe(2160);
    expect(p4k.portraitHeight).toBe(3840);

    const p8k = getResolutionPreset("8k");
    expect(p8k.width).toBe(7680);
    expect(p8k.height).toBe(4320);
    expect(p8k.portraitWidth).toBe(4320);
    expect(p8k.portraitHeight).toBe(7680);

    expect(nextCaptureResolution("720p")).toBe("1080p");
    expect(nextCaptureResolution("1080p")).toBe("4k");
    expect(nextCaptureResolution("4k")).toBe("8k");
    expect(nextCaptureResolution("8k")).toBe("720p");
  });

  it("steps down camera constraints from 8K -> 4K -> 1080p cleanly when hardware caps resolution", async () => {
    const chain = buildCameraConstraintChain("8k", "user");
    expect(chain).toHaveLength(5);
    expect((chain[0]?.width as { ideal: number }).ideal).toBe(7680);
    expect((chain[1]?.width as { ideal: number }).ideal).toBe(3840);
    expect((chain[2]?.width as { ideal: number }).ideal).toBe(1920);
    expect((chain[3]?.width as { ideal: number }).ideal).toBe(1280);

    const fakeStream = { getTracks: () => [] } as unknown as MediaStream;
    const getUserMediaMock = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("8K unsupported", "OverconstrainedError"))
      .mockRejectedValueOnce(new DOMException("4K unsupported", "OverconstrainedError"))
      .mockResolvedValueOnce(fakeStream);

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });

    const stream = await getUserMediaWithFallback("8k", "environment", true);
    expect(stream).toBe(fakeStream);
    expect(getUserMediaMock).toHaveBeenCalledTimes(3);

    const deniedMock = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("Permission denied", "NotAllowedError"));
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: deniedMock },
    });

    await expect(getUserMediaWithFallback("4k", "user", false)).rejects.toThrow(
      "Permission denied",
    );
    expect(deniedMock).toHaveBeenCalledTimes(1);
  });

  it("preserves original 4K/8K uploads and builds 2160p/4320p FFmpeg scale filters", () => {
    expect(UPLOAD_QUALITY_OPTIONS.map((o) => o.id)).toEqual([
      "original",
      "8k",
      "4k",
      "1080p",
      "720p",
    ]);
    const heavyClip = { size: 120 * 1024 * 1024 } as File;
    expect(shouldCompressForPreset(heavyClip, 180, "original")).toBe(false);
    expect(shouldCompressForPreset(heavyClip, 180, "4k")).toBe(false);
    expect(shouldCompressForPreset(heavyClip, 180, "8k")).toBe(false);
    expect(shouldCompressForPreset(heavyClip, 180, "1080p")).toBe(true);
    expect(shouldCompressForPreset(heavyClip, 180, "720p")).toBe(true);

    expect(buildCompressionScaleFilter("4k")).toBe("scale=-2:'min(2160,ih)'");
    expect(buildCompressionScaleFilter("8k")).toBe("scale=-2:'min(4320,ih)'");
  });

  it("builds 4K & 8K FFmpeg exports in videoEdit.ts and videoTemplates.ts", async () => {
    expect(EXPORT_RESOLUTION_OPTIONS.map((o) => o.id)).toEqual([
      "original",
      "8k",
      "4k",
      "1080p",
      "720p",
    ]);

    const base = createDefaultEditOptions(10);
    expect(hasPixelOrTimingEdits(base)).toBe(false);
    expect(hasPixelOrTimingEdits({ ...base, exportResolution: "4k" })).toBe(true);
    expect(hasPixelOrTimingEdits({ ...base, exportResolution: "8k" })).toBe(true);

    const vf8k = buildFfmpegVideoFilters({ ...base, exportResolution: "8k" });
    expect(vf8k.some((f) => f.includes("7680"))).toBe(true);

    const clip = new File([new Uint8Array([1, 2, 3])], "uhd.mp4", { type: "video/mp4" });
    await editVideoFile(clip, { ...base, exportResolution: "4k" }, () => {});
    const editArgs = mockState.ffmpegExecArgs[0] ?? [];
    expect(editArgs.join(" ")).toContain("3840");
    expect(editArgs).toContain("20000k");
    expect(editArgs).toContain("192k");

    mockState.ffmpegExecArgs = [];
    const p1 = new File([new Uint8Array([1, 2])], "a.jpg", { type: "image/jpeg" });
    const p2 = new File([new Uint8Array([3, 4])], "b.jpg", { type: "image/jpeg" });
    const tpl = BUILTIN_VIDEO_TEMPLATES[0]!;
    await assembleTemplateVideo({
      template: tpl,
      slotFiles: [p1, p2],
      exportResolution: "8k",
      onProgress: () => {},
    });
    const tplArgs = mockState.ffmpegExecArgs[0] ?? [];
    expect(tplArgs.join(" ")).toContain("scale=4320:7680");
    expect(tplArgs.join(" ")).toContain("crop=4320:7680");
    expect(tplArgs).toContain("40000k");
  });

  it("exposes 4K & 8K export resolution selectors in TikTokVideoEditor and TikTokTemplateStudio", async () => {
    let latest = createDefaultEditOptions(12);
    render(
      <TikTokVideoEditor
        previewSrc=""
        options={latest}
        onChange={(next) => {
          latest = next;
        }}
      />,
    );

    const editorGroup = screen.getByRole("group", { name: "Export resolution" });
    expect(editorGroup).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "8K" }));
    expect(latest.exportResolution).toBe("8k");

    cleanup();

    const onExported = vi.fn();
    const { container } = render(
      <TikTokTemplateStudio open={true} onClose={() => {}} onExported={onExported} userId="u1" />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Use template" })[0]!);
    expect(screen.getByRole("group", { name: "Template export resolution" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "8K" }));

    const fileInput = container.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    const p1 = new File([new Uint8Array([1, 2])], "1.jpg", { type: "image/jpeg" });
    const p2 = new File([new Uint8Array([3, 4])], "2.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInput, { target: { files: [p1, p2] } });

    fireEvent.click(screen.getByRole("button", { name: /Export & post/i }));
    await waitFor(() => {
      expect(onExported).toHaveBeenCalledTimes(1);
    });
    const lastArgs = mockState.ffmpegExecArgs[mockState.ffmpegExecArgs.length - 1] ?? [];
    expect(lastArgs.join(" ")).toContain("scale=4320:7680");
  });

  it("wires 4K & 8K support across camera, photo, live, upload, player, and settings screens", () => {
    const root = resolve(__dirname, "../..");
    const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

    expect(read("src/components/RecordDialog.tsx")).toContain("useCaptureResolution");
    expect(read("src/components/RecordDialog.tsx")).toContain("createMediaRecorderWithQuality");
    expect(read("src/components/PhotoDialog.tsx")).toContain("useCaptureResolution");
    expect(read("src/components/LiveStreamDialog.tsx")).toContain("getUserMediaWithFallback");
    expect(read("src/lib/liveScreenShare.ts")).toContain("readCaptureResolution");
    expect(read("src/components/YouTubePlayer.tsx")).toContain("8K (4320p)");
    expect(read("src/components/YouTubePlayer.tsx")).toContain("4K (2160p)");
    expect(read("src/routes/upload-full.tsx")).toContain("UPLOAD_QUALITY_OPTIONS");
    expect(read("src/routes/settings.tsx")).toContain("Camera, Live &amp; Studio Resolution");
    expect(read("src/routes/watch.$id.tsx")).toContain("video_8k_url");
    expect(read("src/integrations/supabase/firestoreClient.ts")).toContain("video_8k_url");
  });
});
