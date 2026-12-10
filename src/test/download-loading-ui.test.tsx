import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastLoading: vi.fn(),
  toastDismiss: vi.fn(),
  prepareWatermarkedFile: vi.fn(),
  saveFileToDisk: vi.fn(),
  resolveVideoUrl: vi.fn(),
  resolveFullVideoUrl: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    loading: mocks.toastLoading,
    dismiss: mocks.toastDismiss,
    warning: vi.fn(),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    avatar: null,
    handle: "viewer",
    signIn: vi.fn(),
    user: { id: "u-viewer" },
  }),
}));

vi.mock("@/lib/subscriptions", () => ({
  useOfflineUnlocked: () => false,
}));

vi.mock("@/lib/offline", () => ({
  getSaved: vi.fn().mockResolvedValue(null),
  removeOffline: vi.fn().mockResolvedValue(undefined),
  saveOffline: vi.fn().mockResolvedValue(0),
  formatBytes: (n: number) => `${n} B`,
}));

vi.mock("@/lib/useFullVideoOffline", () => ({
  useFullVideoOffline: () => ({
    savedSize: null,
    progress: null,
    isSaved: false,
    offlineUnlocked: false,
    paywallOpen: false,
    closePaywall: vi.fn(),
    toggle: vi.fn(),
  }),
}));

vi.mock("@/lib/accountSettings", () => ({
  settingsFor: vi.fn().mockResolvedValue(new Map()),
}));

vi.mock("@/components/OfflinePaywallDialog", () => ({
  OfflinePaywallDialog: () => null,
}));

vi.mock("@/components/EditVideoDialog", () => ({
  EditVideoDialog: () => null,
}));

vi.mock("@/lib/loop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/loop")>();
  return {
    ...actual,
    resolveVideoUrl: mocks.resolveVideoUrl,
  };
});

vi.mock("@/lib/fullVideos", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fullVideos")>();
  return {
    ...actual,
    resolveFullVideoUrl: mocks.resolveFullVideoUrl,
  };
});

vi.mock("@/lib/watermark", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/watermark")>();
  return {
    ...actual,
    prepareWatermarkedFile: mocks.prepareWatermarkedFile,
    saveFileToDisk: mocks.saveFileToDisk,
  };
});

import { DownloadingOverlay } from "@/components/DownloadingOverlay";
import { ShareMenu } from "@/components/ShareMenu";
import { FullVideoShareMenu } from "@/components/FullVideoShareMenu";
import { WatermarkError } from "@/lib/watermark";
import type { Video } from "@/lib/loop";
import type { FullVideo } from "@/lib/fullVideos";

const sampleVideo: Video = {
  id: "v-dl-1",
  user_id: "u-creator",
  username: "creator",
  caption: "Cool clip",
  video_url: "https://cdn.example.com/clip.mp4",
  likes_count: 1,
  comments_count: 0,
  shares_count: 0,
  created_at: "2026-12-01T00:00:00Z",
};

const sampleFullVideo: FullVideo = {
  id: "fv-dl-1",
  user_id: "u-creator",
  username: "creator",
  title: "Full clip",
  description: "",
  video_url: "https://cdn.example.com/full.mp4",
  thumbnail_url: null,
  duration: 120,
  views_count: 10,
  likes_count: 1,
  comments_count: 0,
  created_at: "2026-12-01T00:00:00Z",
};

describe("Video download loading overlay & toasts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveVideoUrl.mockResolvedValue("https://cdn.example.com/clip.mp4");
    mocks.resolveFullVideoUrl.mockResolvedValue("https://cdn.example.com/full.mp4");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Blob(["video"], { type: "video/mp4" }), { status: 200 }),
    );
  });

  it("renders centered black rounded Downloading... box fitting 100vw with no extra text", () => {
    render(<DownloadingOverlay open />);

    const overlay = screen.getByTestId("downloading-overlay");
    expect(overlay.className).toContain("fixed inset-0");
    expect(overlay.className).toContain("items-center justify-center");

    const box = overlay.firstElementChild as HTMLElement;
    expect(box.className).toContain("bg-black");
    expect(box.className).toContain("text-white");
    expect(box.className).toContain("rounded-2xl");
    expect(box.className).toContain("max-w-[calc(100vw-2rem)]");
    expect(overlay.textContent).toBe("Downloading...");
  });

  it("shows only Downloading... while watermarking runs silently, then Saved to camera roll for 2s", async () => {
    let resolveWm!: (file: File) => void;
    mocks.prepareWatermarkedFile.mockImplementation(
      () =>
        new Promise<File>((resolve) => {
          resolveWm = resolve;
        }),
    );

    render(<ShareMenu video={sampleVideo} onClose={vi.fn()} onShared={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    const overlay = await screen.findByTestId("downloading-overlay");
    expect(overlay.textContent).toBe("Downloading...");
    expect(mocks.toastLoading).not.toHaveBeenCalled();

    const exportedFile = new File(["out"], "v-dl-1.mp4", { type: "video/mp4" });
    resolveWm(exportedFile);

    await waitFor(() => {
      expect(screen.queryByTestId("downloading-overlay")).not.toBeInTheDocument();
    });

    expect(mocks.prepareWatermarkedFile).toHaveBeenCalledWith(
      expect.objectContaining({
        username: "creator",
        filename: "v-dl-1.mp4",
        hasExternalWatermark: undefined,
        ownerUserId: "u-creator",
        viewerUserId: "u-viewer",
        viewerHandle: "viewer",
      }),
    );
    expect(mocks.saveFileToDisk).toHaveBeenCalledWith(exportedFile);
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Saved to camera roll", { duration: 2000 });
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("shows only Couldn't download. Try again. on failure without watermark or error details", async () => {
    mocks.prepareWatermarkedFile.mockRejectedValueOnce(
      new WatermarkError("Watermark encoder failed", { cause: "wasm 404" }),
    );

    render(<FullVideoShareMenu video={sampleFullVideo} onClose={vi.fn()} onShared={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledTimes(1);
    });

    expect(mocks.prepareWatermarkedFile).toHaveBeenCalledWith(
      expect.objectContaining({
        username: "creator",
        filename: "fv-dl-1.mp4",
        hasExternalWatermark: undefined,
        ownerUserId: "u-creator",
        viewerUserId: "u-viewer",
        viewerHandle: "viewer",
      }),
    );
    expect(screen.queryByTestId("downloading-overlay")).not.toBeInTheDocument();
    expect(mocks.toastLoading).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith("Couldn't download. Try again.");
  });

  it("passes saved external watermark provenance for TikTok posts to ShareMenu downloads", async () => {
    const tiktokFile = new File(["tt"], "v-tt-1.mp4", { type: "video/mp4" });
    mocks.prepareWatermarkedFile.mockResolvedValueOnce(tiktokFile);

    const tiktokVideo: Video = {
      ...sampleVideo,
      id: "v-tt-1",
      source: "tiktok",
      has_external_watermark: true,
      original_source: "tiktok",
    };

    render(<ShareMenu video={tiktokVideo} onClose={vi.fn()} onShared={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(mocks.saveFileToDisk).toHaveBeenCalledWith(tiktokFile);
    });

    expect(mocks.prepareWatermarkedFile).toHaveBeenCalledWith(
      expect.objectContaining({
        hasExternalWatermark: true,
        originalSource: "tiktok",
        videoUrl: "https://cdn.example.com/clip.mp4",
        ownerUserId: "u-creator",
        viewerUserId: "u-viewer",
      }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Saved to camera roll", { duration: 2000 });
  });

  it("treats old TikTok feed videos as external even when stale flags say coolerup / false", async () => {
    const oldTiktokFile = new File(["old-tt"], "v-old-tt.mp4", { type: "video/mp4" });
    mocks.prepareWatermarkedFile.mockResolvedValueOnce(oldTiktokFile);

    const oldTiktokVideo: Video = {
      ...sampleVideo,
      id: "v-old-tt",
      video_url: "https://v16.tiktokcdn.com/old-tiktok-clip.mp4",
      has_external_watermark: false,
      original_source: "coolerup",
    };

    render(<ShareMenu video={oldTiktokVideo} onClose={vi.fn()} onShared={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() => {
      expect(mocks.saveFileToDisk).toHaveBeenCalledWith(oldTiktokFile);
    });

    expect(mocks.prepareWatermarkedFile).toHaveBeenCalledWith(
      expect.objectContaining({
        hasExternalWatermark: true,
        originalSource: "coolerup",
        videoUrl: "https://v16.tiktokcdn.com/old-tiktok-clip.mp4",
        ownerUserId: "u-creator",
        viewerUserId: "u-viewer",
      }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Saved to camera roll", { duration: 2000 });
  });
});
