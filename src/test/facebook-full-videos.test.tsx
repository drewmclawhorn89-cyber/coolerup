import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  buildFacebookEmbedUrl,
  extractFacebookVideoId,
  extractFacebookVideoUrl,
  isFacebookVideoUrl,
  parseFacebookDuration,
  parseFacebookMetadata,
} from "@/lib/facebook";
import { isFacebookFullVideo, videoPreRollKind } from "@/lib/creatorVideoAds";
import { validatePostForStory } from "@/lib/stories";

const { addFb, uploadAd } = vi.hoisted(() => ({ addFb: vi.fn(), uploadAd: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: "creator" } } }) } },
}));
vi.mock("@/lib/creatorVideoAds", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/creatorVideoAds")>()),
  validateCreatorAd: () => null,
  uploadCreatorAd: uploadAd,
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: () => addFb,
}));

import { AddFacebookModal } from "@/components/AddFacebookModal";
import { EditFullVideoDialog } from "@/components/EditFullVideoDialog";
import type { FullVideo } from "@/lib/fullVideos";

beforeEach(() => {
  addFb.mockReset().mockResolvedValue({ id: "fb-video-1", status: "ready" });
  uploadAd.mockReset();
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: () => "blob:test", revokeObjectURL: () => {} }),
  );
});

const baseVideo: FullVideo = {
  id: "vid-fb-1",
  user_id: "creator",
  username: "creator",
  title: "Facebook sample",
  description: "",
  video_url: "https://www.facebook.com/watch/?v=123456789",
  thumbnail_url: null,
  is_facebook: true,
  facebook_url: "https://www.facebook.com/watch/?v=123456789",
  source_provider: "facebook",
  original_source: "facebook",
  duration: 95,
  views: 0,
  category: "All",
  tags: [],
  created_at: new Date().toISOString(),
};

describe("Facebook video link parsing & metadata", () => {
  it("accepts watch, reel, videos, fb.watch, and share video URLs", () => {
    expect(extractFacebookVideoUrl("https://www.facebook.com/watch/?v=123456&fbclid=abc")).toBe(
      "https://www.facebook.com/watch/?v=123456",
    );
    expect(extractFacebookVideoUrl("https://m.facebook.com/reel/987654321")).toBe(
      "https://www.facebook.com/reel/987654321",
    );
    expect(extractFacebookVideoUrl("https://fb.watch/xyz987/")).toBe("https://fb.watch/xyz987/");
    expect(extractFacebookVideoUrl("https://www.facebook.com/creator/videos/555666777")).toBe(
      "https://www.facebook.com/creator/videos/555666777",
    );
    expect(extractFacebookVideoUrl("https://www.facebook.com/share/r/1AbCdEf/")).toBe(
      "https://www.facebook.com/share/r/1AbCdEf/",
    );
    expect(isFacebookVideoUrl("https://fb.com/watch/?v=42")).toBe(true);
  });

  it("rejects non-Facebook hosts, javascript links, and bare Facebook profile pages", () => {
    expect(extractFacebookVideoUrl("https://evil.com/watch/?v=123")).toBeNull();
    expect(extractFacebookVideoUrl("https://facebook.com.evil.com/reel/123")).toBeNull();
    expect(extractFacebookVideoUrl("javascript:alert(1)")).toBeNull();
    expect(extractFacebookVideoUrl("https://www.facebook.com/")).toBeNull();
    expect(extractFacebookVideoUrl("https://www.facebook.com/zuck")).toBeNull();
    expect(isFacebookVideoUrl("https://www.youtube.com/watch?v=jNQXAC9IVRw")).toBe(false);
  });

  it("extracts readable video ids and official plugin embed URLs", () => {
    expect(extractFacebookVideoId("https://www.facebook.com/watch/?v=123456")).toBe("123456");
    expect(extractFacebookVideoId("https://www.facebook.com/reel/987654")).toBe("987654");
    expect(extractFacebookVideoId("https://fb.watch/abc123/")).toBe("abc123");
    expect(buildFacebookEmbedUrl("https://www.facebook.com/reel/987654")).toMatch(
      /^https:\/\/www\.facebook\.com\/plugins\/video\.php\?href=https%3A%2F%2Fwww\.facebook\.com%2Freel%2F987654/,
    );
  });

  it("extracts OpenGraph title, thumbnail, duration, and ignores login walls", () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="Live Sunset &amp; Waves | Facebook" />
          <meta property="og:image" content="https://scontent.xx.fbcdn.net/thumb.jpg" />
          <meta property="og:video:duration" content="142" />
          <meta property="og:url" content="https://www.facebook.com/creator/videos/777888/" />
        </head>
      </html>
    `;
    expect(parseFacebookMetadata(html)).toEqual({
      title: "Live Sunset & Waves",
      thumbnailUrl: "https://scontent.xx.fbcdn.net/thumb.jpg",
      duration: 142,
      canonicalUrl: "https://www.facebook.com/creator/videos/777888/",
    });

    const loginWall = `<html><head><meta property="og:title" content="Log in or sign up to view" /></head></html>`;
    expect(parseFacebookMetadata(loginWall).title).toBeNull();
    expect(parseFacebookDuration('{"playable_duration_in_ms":45200}')).toBe(45);
  });
});

describe("AddFacebookModal & full video rules", () => {
  it("validates URLs client-side, hides ad controls, and submits valid Facebook links", async () => {
    render(<AddFacebookModal open onClose={vi.fn()} onAdded={vi.fn()} />);

    expect(screen.queryByLabelText("Upload video ad")).toBeNull();
    expect(screen.queryByText(/video ad/i)).toBeNull();

    const input = screen.getByLabelText("Facebook link");
    fireEvent.change(input, { target: { value: "https://www.facebook.com/somepage" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Paste a valid Facebook video link.",
    );
    expect(addFb).not.toHaveBeenCalled();

    fireEvent.change(input, {
      target: { value: "https://www.facebook.com/watch/?v=123456789" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Add$/ }));

    await waitFor(() => expect(addFb).toHaveBeenCalledTimes(1));
    expect(addFb.mock.calls[0]?.[0]?.data).toEqual({
      url: "https://www.facebook.com/watch/?v=123456789",
      isPaid: false,
      priceCents: null,
      isMature: false,
    });
  });

  it("blocks creator ads, pre-rolls, and story reshares on Facebook full videos", () => {
    expect(isFacebookFullVideo(baseVideo)).toBe(true);
    expect(isFacebookFullVideo({ video_url: "https://fb.watch/abc123/" })).toBe(true);
    expect(videoPreRollKind(true, false, null, isFacebookFullVideo(baseVideo))).toBe("none");
    expect(validatePostForStory(baseVideo).ok).toBe(false);

    render(
      <EditFullVideoDialog
        video={baseVideo}
        userId="creator"
        open
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.queryByRole("region", { name: "Video ad" })).toBeNull();
    expect(screen.queryByLabelText("Upload video ad")).toBeNull();
  });

  it("wires Add Facebook into videos.tsx, watch.$id.tsx, and server validation", () => {
    const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");
    const videosTsx = read("src/routes/videos.tsx");
    const watchTsx = read("src/routes/watch.$id.tsx");
    const fbFn = read("src/lib/facebook.functions.ts");

    expect(videosTsx).toContain("AddFacebookModal");
    expect(videosTsx).toContain("Add Facebook");
    expect(videosTsx).toContain("isFacebookFullVideo");

    expect(watchTsx).toContain("FacebookPlayer");
    expect(watchTsx).toContain("isFacebookFullVideo");
    expect(watchTsx).toContain("Watch on Facebook");

    expect(fbFn).toContain("requireSupabaseAuth");
    expect(fbFn).toContain("Ads cannot be added to Facebook videos.");
    expect(fbFn).toContain("user_id: userId");
  });
});
