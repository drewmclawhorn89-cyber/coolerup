import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { add, upload } = vi.hoisted(() => ({ add: vi.fn(), upload: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: "creator" } } }) } },
}));
vi.mock("@/lib/creatorVideoAds", () => ({ validateCreatorAd: () => null, uploadCreatorAd: upload }));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()), useServerFn: () => add,
}));
import { AddYouTubeModal } from "@/components/AddYouTubeModal";

beforeEach(() => {
  add.mockReset().mockResolvedValue({ id: "video", status: "ready" });
  upload.mockReset().mockResolvedValue("storage:creator/full-ads/ad.mp4");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:test", revokeObjectURL: () => {} }));
});

function fill(withAd: boolean) {
  render(<AddYouTubeModal open onClose={vi.fn()} onAdded={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("YouTube link"), { target: { value: "https://youtube.com/watch?v=jNQXAC9IVRw" } });
  if (withAd) fireEvent.change(screen.getByLabelText("Upload video ad"), {
    target: { files: [new File(["video"], "ad.mp4", { type: "video/mp4" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));
}

describe("posting a YouTube video with an ad", () => {
  it("uploads the ad before submitting the initial post", async () => {
    fill(true);
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith({ data: expect.objectContaining({ adVideoUrl: "storage:creator/full-ads/ad.mp4" }) });
    expect(upload.mock.invocationCallOrder[0]).toBeLessThan(add.mock.invocationCallOrder[0] ?? 0);
  });
  it("does not publish if the selected ad upload fails", async () => {
    upload.mockRejectedValue(new Error("Ad upload failed"));
    fill(true);
    await screen.findByRole("alert");
    expect(add).not.toHaveBeenCalled();
  });
  it("posts without an attachment when no ad is selected", async () => {
    fill(false);
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(upload).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledWith({ data: expect.objectContaining({ adVideoUrl: null }) });
  });
});