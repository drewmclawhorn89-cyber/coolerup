import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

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

describe("UploadDialog automatic video source detection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.uploadVideo.mockResolvedValue("new-video-id");
  });

  it("allows posting a video without asking the uploader for its source", async () => {
    render(<UploadDialog onClose={vi.fn()} onDone={vi.fn()} defaultUsername="creator" />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const videoFile = new File(["video"], "clip.mp4", { type: "video/mp4" });
    fireEvent.change(input, { target: { files: [videoFile] } });

    const postBtn = screen.getByRole("button", { name: "Post" });
    expect(postBtn).not.toBeDisabled();

    fireEvent.click(postBtn);

    await waitFor(() => {
      expect(mocks.uploadVideo).toHaveBeenCalledTimes(1);
    });
    expect(mocks.uploadVideo.mock.calls[0]?.[0]).toBe(videoFile);
    expect(mocks.uploadVideo.mock.calls[0]?.[11]).toBeUndefined();
  });
});
