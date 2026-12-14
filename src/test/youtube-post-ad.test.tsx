import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { add, upload } = vi.hoisted(() => ({ add: vi.fn(), upload: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: "creator" } } }) } },
}));
vi.mock("@/lib/creatorVideoAds", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/creatorVideoAds")>()),
  validateCreatorAd: () => null,
  uploadCreatorAd: upload,
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: () => add,
}));
import { AddYouTubeModal } from "@/components/AddYouTubeModal";
import { EditFullVideoDialog } from "@/components/EditFullVideoDialog";
import type { FullVideo } from "@/lib/fullVideos";

beforeEach(() => {
  add.mockReset().mockResolvedValue({ id: "video", status: "ready" });
  upload.mockReset().mockResolvedValue("storage:creator/full-ads/ad.mp4");
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: () => "blob:test", revokeObjectURL: () => {} }),
  );
});

const baseVideo: FullVideo = {
  id: "vid-1",
  user_id: "creator",
  username: "creator",
  title: "Sample title",
  description: "",
  video_url: "storage:creator/full/main.mp4",
  thumbnail_url: null,
  duration: 60,
  views: 0,
  category: "Music",
  tags: [],
  created_at: new Date().toISOString(),
};

describe("YouTube videos cannot have ads added", () => {
  it("hides ad upload controls in AddYouTubeModal and submits without an ad", async () => {
    render(<AddYouTubeModal open onClose={vi.fn()} onAdded={vi.fn()} />);

    expect(screen.queryByLabelText("Upload video ad")).toBeNull();
    expect(screen.queryByText(/video ad/i)).toBeNull();

    fireEvent.change(screen.getByLabelText("YouTube link"), {
      target: { value: "https://youtube.com/watch?v=jNQXAC9IVRw" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));

    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(upload).not.toHaveBeenCalled();
    expect(add.mock.calls[0]?.[0]?.data).not.toHaveProperty("adVideoUrl");
  });

  it("hides ad controls in EditFullVideoDialog for YouTube videos, but keeps them for Coolerup uploads", () => {
    const { rerender } = render(
      <EditFullVideoDialog
        video={{
          ...baseVideo,
          is_youtube: true,
          youtube_id: "jNQXAC9IVRw",
          video_url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
          original_source: "youtube",
        }}
        userId="creator"
        open
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(screen.queryByRole("region", { name: "Video ad" })).toBeNull();
    expect(screen.queryByLabelText("Upload video ad")).toBeNull();

    rerender(
      <EditFullVideoDialog
        video={{ ...baseVideo, is_youtube: false, original_source: "coolerup" }}
        userId="creator"
        open
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    expect(screen.getByRole("region", { name: "Video ad" })).toBeInTheDocument();
    expect(screen.getByLabelText("Upload video ad")).toBeInTheDocument();
  });

  it("rejects ad attachments in youtube.functions.ts and skips ads for YouTube links in videos.tsx and watch.$id.tsx", () => {
    const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");
    const ytFn = read("src/lib/youtube.functions.ts");
    const videosTsx = read("src/routes/videos.tsx");
    const watchTsx = read("src/routes/watch.$id.tsx");

    expect(ytFn).toContain("Ads cannot be added to YouTube videos.");
    expect(ytFn).not.toContain('payload["ad_video_url"]');
    expect(videosTsx).toContain("isYouTubeFullVideo");
    expect(watchTsx).toContain("isYouTubeFullVideo");
  });
});
