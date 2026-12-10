import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { videoSourceColumns, VIDEO_SOURCE_OPTIONS } from "@/lib/videoSource";

const mocks = vi.hoisted(() => ({
  uploadVideo: vi.fn(),
  createQualityVersions: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/loop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/loop")>();
  return {
    ...actual,
    uploadVideo: mocks.uploadVideo,
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "u-creator" },
    handle: "creator",
    avatar: null,
    signIn: vi.fn(),
  }),
}));

vi.mock("@/lib/tiktokLink", () => ({
  useTikTokAccount: () => ({ account: null, loading: false, checked: true, refresh: vi.fn() }),
  publishVideoToTikTok: vi.fn(),
}));

vi.mock("@/components/SoundPickerDialog", () => ({
  SoundPickerDialog: () => null,
}));

vi.mock("@/components/MusicPlayer", () => ({
  fetchTracks: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/components/KidsVideoFields", () => ({
  KidsVideoFields: () => null,
}));

vi.mock("@/components/MatureVideoFields", () => ({
  MatureVideoFields: () => null,
}));

vi.mock("@/components/PrivateVideoFields", () => ({
  PrivateVideoFields: () => null,
}));

vi.mock("@/components/TikTokPostFields", () => ({
  TikTokPostFields: () => null,
}));

vi.mock("@/components/PaidVideoFields", () => ({
  PaidVideoFields: () => null,
  paidSelectionInvalid: () => false,
}));

import { UploadDialog } from "@/components/UploadDialog";

describe("UploadDialog required video source picker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.uploadVideo.mockResolvedValue("new-video-id");
  });

  it("requires picking one of the 4 video sources before Post is enabled and forwards choice on submit", async () => {
    render(<UploadDialog onClose={vi.fn()} onDone={vi.fn()} defaultUsername="creator" />);

    expect(
      screen.getByRole("radiogroup", { name: "Where did this video come from?" }),
    ).toBeInTheDocument();
    for (const opt of VIDEO_SOURCE_OPTIONS) {
      expect(screen.getByRole("radio", { name: opt.label })).toHaveAttribute(
        "aria-checked",
        "false",
      );
    }

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const videoFile = new File(["video"], "clip.mp4", { type: "video/mp4" });
    fireEvent.change(input, { target: { files: [videoFile] } });

    const postBtn = screen.getByRole("button", { name: "Post" });
    expect(postBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: "TikTok" }));
    expect(screen.getByRole("radio", { name: "TikTok" })).toHaveAttribute("aria-checked", "true");
    expect(postBtn).not.toBeDisabled();

    fireEvent.click(postBtn);

    await waitFor(() => {
      expect(mocks.uploadVideo).toHaveBeenCalledTimes(1);
    });
    expect(mocks.uploadVideo.mock.calls[0]?.[11]).toBe("tiktok");
    expect(videoSourceColumns("tiktok")).toEqual({
      has_external_watermark: true,
      original_source: "tiktok",
    });
  });
});
