import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const {
  storageUploadMock,
  storageGetPublicUrlMock,
  storageCreateSignedUrlMock,
  fromMock,
  updateUserMock,
} = vi.hoisted(() => ({
  storageUploadMock: vi.fn(),
  storageGetPublicUrlMock: vi.fn(),
  storageCreateSignedUrlMock: vi.fn(),
  fromMock: vi.fn(),
  updateUserMock: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));

vi.mock("@/hooks/useAuth", () => ({
  refreshProfile: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: fromMock,
    auth: {
      updateUser: updateUserMock,
    },
    storage: {
      from: () => ({
        upload: storageUploadMock,
        getPublicUrl: storageGetPublicUrlMock,
        createSignedUrl: storageCreateSignedUrlMock,
      }),
    },
  },
}));

import {
  checkProfileCoverSafety,
  fetchUserGalleryMedia,
  isOwnerExempt,
  isVideoCoverFile,
  isVideoCoverUrl,
  removeProfileCover,
  resolveProfileCoverUrl,
  saveProfileCover,
  uploadProfileCover,
} from "@/lib/profileCover";
import { ProfileBannerBackdrop, ProfileCover } from "@/components/ProfileCover";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

if (typeof HTMLMediaElement !== "undefined") {
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  });
}

describe("profile cover safety & owner immunity", () => {
  it("flags sexual, hate, threats, and personal info with Warning + soft-delete", () => {
    const sexual = checkProfileCoverSafety({ fileName: "nude_banner.jpg" }, "someuser");
    expect(sexual.safe).toBe(false);
    if (!sexual.safe) {
      expect(sexual.category).toBe("sexual");
      expect(sexual.reason).toContain("Warning");
      expect(sexual.reason).toContain("soft-deleted");
    }

    const hate = checkProfileCoverSafety({ text: "swastika poster" }, "someuser");
    expect(hate.safe).toBe(false);
    if (!hate.safe) expect(hate.category).toBe("hate");

    const threat = checkProfileCoverSafety({ text: "kill you tonight" }, "someuser");
    expect(threat.safe).toBe(false);
    if (!threat.safe) expect(threat.category).toBe("threats");

    const pii = checkProfileCoverSafety({ text: "my ssn 123-45-6789" }, "someuser");
    expect(pii.safe).toBe(false);
    if (!pii.safe) expect(pii.category).toBe("personal_info");
  });

  it("never flags or bans owner @drewmclawhorn3", () => {
    expect(isOwnerExempt("drewmclawhorn3")).toBe(true);
    expect(isOwnerExempt("@DrewMcLawhorn3")).toBe(true);
    expect(
      checkProfileCoverSafety(
        { fileName: "nude_test.jpg", text: "kill you 123-45-6789" },
        "@drewmclawhorn3",
      ),
    ).toEqual({ safe: true });
  });
});

describe("profile cover persistence & storage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateUserMock.mockResolvedValue({ error: null });
  });

  it("saves and removes cover_url keyed by user_id in profiles", async () => {
    const eqMock = vi.fn().mockResolvedValue({ error: null });
    const updateMock = vi.fn().mockReturnValue({ eq: eqMock });
    fromMock.mockReturnValue({ update: updateMock });

    const saved = await saveProfileCover("user-123", "https://cdn.example/cover.jpg");
    expect(saved.ok).toBe(true);
    expect(fromMock).toHaveBeenCalledWith("profiles");
    expect(updateMock).toHaveBeenCalledWith({
      cover_url: "https://cdn.example/cover.jpg",
      cover_hidden: false,
      cover_deleted_at: null,
    });
    expect(eqMock).toHaveBeenCalledWith("id", "user-123");

    const removed = await removeProfileCover("user-123");
    expect(removed.ok).toBe(true);
    expect(updateMock).toHaveBeenLastCalledWith({
      cover_url: null,
      cover_hidden: false,
      cover_deleted_at: null,
    });
  });

  it("uploads cover photo under user_id folder and resolves stored references", async () => {
    storageUploadMock.mockResolvedValueOnce({ error: null });
    storageGetPublicUrlMock.mockReturnValueOnce({
      data: { publicUrl: "https://cdn.example/profile-covers/user-123/cover-1.jpg" },
    });

    const url = await uploadProfileCover("user-123", new Blob(["img"], { type: "image/jpeg" }));
    expect(storageUploadMock).toHaveBeenCalledWith(
      expect.stringMatching(/^user-123\/cover-\d+\.jpg$/),
      expect.any(Blob),
      expect.objectContaining({ contentType: "image/jpeg", upsert: true }),
    );
    expect(url).toBe("https://cdn.example/profile-covers/user-123/cover-1.jpg");

    storageCreateSignedUrlMock.mockResolvedValueOnce({
      data: { signedUrl: "https://cdn.example/signed-cover.jpg" },
    });
    expect(await resolveProfileCoverUrl("avatars:user-123/cover.jpg")).toBe(
      "https://cdn.example/signed-cover.jpg",
    );
    expect(await resolveProfileCoverUrl(null)).toBeNull();
  });

  it("detects video cover URLs and files cleanly", () => {
    expect(isVideoCoverUrl("https://cdn.example/clip.mp4")).toBe(true);
    expect(isVideoCoverUrl("videos:covers/u1/cover-1.webm")).toBe(true);
    expect(isVideoCoverUrl("storage:u1/post-1.mov")).toBe(true);
    expect(isVideoCoverUrl("storage:u1/photo-1.jpg")).toBe(false);
    expect(isVideoCoverUrl("https://cdn.example/banner.jpg")).toBe(false);
    expect(isVideoCoverUrl(null)).toBe(false);

    expect(isVideoCoverFile({ type: "video/mp4", name: "clip.mp4" })).toBe(true);
    expect(isVideoCoverFile({ type: "", name: "iphone_clip.MOV" })).toBe(true);
    expect(isVideoCoverFile({ type: "image/jpeg", name: "photo.jpg" })).toBe(false);
  });

  it("uploads video covers to profile-covers and falls back to videos bucket cleanly", async () => {
    storageUploadMock.mockResolvedValueOnce({ error: null });
    storageGetPublicUrlMock.mockReturnValueOnce({
      data: { publicUrl: "https://cdn.example/profile-covers/user-123/cover-2.mp4" },
    });

    const primaryUrl = await uploadProfileCover(
      "user-123",
      new Blob(["vid"], { type: "video/mp4" }),
      { fileName: "loop.mp4", contentType: "video/mp4" },
    );
    expect(storageUploadMock).toHaveBeenCalledWith(
      expect.stringMatching(/^user-123\/cover-\d+\.mp4$/),
      expect.any(Blob),
      expect.objectContaining({ contentType: "video/mp4", upsert: true }),
    );
    expect(primaryUrl).toBe("https://cdn.example/profile-covers/user-123/cover-2.mp4");

    // When profile-covers rejects video MIME, fallback goes straight to videos bucket (skips avatars).
    storageUploadMock
      .mockResolvedValueOnce({ error: { message: "mime type not allowed" } })
      .mockResolvedValueOnce({ error: null });

    const fallbackUrl = await uploadProfileCover(
      "user-123",
      new Blob(["vid"], { type: "video/quicktime" }),
      { fileName: "bg.mov", contentType: "video/quicktime" },
    );
    expect(fallbackUrl).toMatch(/^videos:user-123\/covers\/cover-\d+\.mov$/);
    expect(storageUploadMock).toHaveBeenLastCalledWith(
      expect.stringMatching(/^user-123\/covers\/cover-\d+\.mov$/),
      expect.any(Blob),
      expect.objectContaining({ contentType: "video/quicktime" }),
    );

    storageCreateSignedUrlMock.mockResolvedValueOnce({
      data: { signedUrl: "https://cdn.example/signed-video.mov" },
    });
    expect(await resolveProfileCoverUrl(fallbackUrl)).toBe("https://cdn.example/signed-video.mov");
  });

  it("does not report a background saved when the account row rejects it", async () => {
    const eqMock = vi.fn().mockResolvedValue({ error: { code: "PGRST204", message: "Missing cover_url column" } });
    fromMock.mockReturnValue({ update: vi.fn().mockReturnValue({ eq: eqMock }) });
    const saved = await saveProfileCover("user-123", "https://cdn.example/background.mp4");
    expect(saved).toEqual({ ok: false, error: "Missing cover_url column" });
  });

  it("fetches public non-mature non-paid videos and photos for the cover gallery", async () => {
    const limitMock = vi.fn().mockResolvedValue({
      data: [
        { id: "v1", video_url: "https://cdn.example/clip1.mp4", caption: "Beach" },
        { id: "v2", video_url: "https://cdn.example/pic1.jpg", caption: "Sunset" },
        {
          id: "v3",
          video_url: "https://cdn.example/secret.mp4",
          caption: "Priv",
          is_private: true,
        },
        { id: "v4", video_url: "https://cdn.example/paid.mp4", caption: "Paid", is_paid: true },
        { id: "v5", video_url: "https://cdn.example/mature.mp4", caption: "18+", is_mature: true },
        { id: "v6", video_url: "https://cdn.example/tt.mp4", caption: "TT", tiktok_id: "12345" },
      ],
      error: null,
    });
    const orderMock = vi.fn().mockReturnValue({ limit: limitMock });
    const eqMock = vi.fn().mockReturnValue({ order: orderMock });
    const orMock = vi.fn().mockReturnValue({ order: orderMock });
    const eqHiddenMock = vi.fn().mockReturnValue({ order: orderMock, eq: eqMock, or: orMock });
    const selectMock = vi.fn().mockReturnValue({ eq: eqHiddenMock });
    orderMock.mockReturnValue({ limit: limitMock, or: orMock, eq: eqMock });
    limitMock.mockReturnValue({ or: orMock, eq: eqMock });
    orMock.mockResolvedValue({
      data: [
        { id: "v1", video_url: "https://cdn.example/clip1.mp4", caption: "Beach" },
        { id: "v2", video_url: "https://cdn.example/pic1.jpg", caption: "Sunset" },
        {
          id: "v3",
          video_url: "https://cdn.example/secret.mp4",
          caption: "Priv",
          is_private: true,
        },
        { id: "v4", video_url: "https://cdn.example/paid.mp4", caption: "Paid", is_paid: true },
        { id: "v5", video_url: "https://cdn.example/mature.mp4", caption: "18+", is_mature: true },
        { id: "v6", video_url: "https://cdn.example/tt.mp4", caption: "TT", tiktok_id: "12345" },
      ],
      error: null,
    });
    fromMock.mockReturnValue({ select: selectMock });

    const items = await fetchUserGalleryMedia("alex", "user-1");
    expect(items).toEqual([
      {
        id: "v1",
        rawUrl: "https://cdn.example/clip1.mp4",
        url: "https://cdn.example/clip1.mp4",
        caption: "Beach",
        kind: "video",
      },
      {
        id: "v2",
        rawUrl: "https://cdn.example/pic1.jpg",
        url: "https://cdn.example/pic1.jpg",
        caption: "Sunset",
        kind: "image",
      },
    ]);
  });
});

describe("ProfileCover UI & owner-only controls", () => {
  it("renders default theme cover with Coolerup watermark and Add Cover button for owner", () => {
    render(
      <ProfileCover
        userId="user-1"
        username="drewmclawhorn3"
        displayName="Drew"
        coverUrl={null}
        isOwn={true}
      />,
    );

    const cover = screen.getByTestId("profile-cover");
    expect(cover.className).toContain("h-[180px]");
    expect(cover.className).toContain("md:h-[220px]");
    expect(cover.className).toContain("w-full");

    expect(screen.getByTestId("profile-default-cover")).toBeInTheDocument();
    expect(screen.getByText("Coolerup")).toBeInTheDocument();

    const addBtn = screen.getByRole("button", { name: "Add Cover" });
    expect(addBtn).toBeInTheDocument();

    fireEvent.click(addBtn);
    expect(screen.getByRole("button", { name: "Upload Video" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload Photo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose from Gallery" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Cover" })).toBeDisabled();
  });

  it("renders Change Cover when owner already has a cover, and hides controls from visitors", () => {
    const { rerender } = render(
      <ProfileCover
        userId="user-1"
        username="alex"
        displayName="Alex"
        coverUrl="https://cdn.example/banner.jpg"
        isOwn={true}
      />,
    );

    expect(screen.getByAltText("Alex cover")).toHaveAttribute(
      "src",
      "https://cdn.example/banner.jpg",
    );
    expect(screen.getByRole("button", { name: "Change Cover" })).toBeInTheDocument();

    rerender(
      <ProfileCover
        userId="user-1"
        username="alex"
        displayName="Alex"
        coverUrl="https://cdn.example/banner.jpg"
        isOwn={false}
      />,
    );
    expect(screen.queryByRole("button", { name: "Add Cover" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change Cover" })).not.toBeInTheDocument();
  });

  it("renders looping muted video cover with sound toggle and falls back on error", () => {
    render(
      <ProfileCover
        userId="user-1"
        username="alex"
        displayName="Alex"
        coverUrl="https://cdn.example/loop-bg.mp4"
        isOwn={false}
      />,
    );

    const video = screen.getByTestId("profile-cover-video") as HTMLVideoElement;
    expect(video).toHaveAttribute("src", "https://cdn.example/loop-bg.mp4");
    expect(video.muted).toBe(true);

    const unmuteBtn = screen.getByRole("button", { name: "Unmute background video" });
    fireEvent.click(unmuteBtn);
    expect(screen.getByRole("button", { name: "Mute background video" })).toBeInTheDocument();
    expect(video.muted).toBe(false);

    fireEvent.error(video);
    expect(screen.queryByTestId("profile-cover-video")).not.toBeInTheDocument();
    expect(screen.getByTestId("profile-default-cover")).toBeInTheDocument();
  });

  it("renders video cover in ProfileBannerBackdrop on Search, Follow Requests, and Dating cards", () => {
    render(
      <ProfileBannerBackdrop
        coverUrl="https://cdn.example/card-bg.mp4"
        displayName="Alex"
        compact
      />,
    );

    const video = screen.getByTestId("profile-banner-backdrop-video") as HTMLVideoElement;
    expect(video).toHaveAttribute("src", "https://cdn.example/card-bg.mp4");
    expect(video.muted).toBe(true);
  });

  it("falls back to default cover when coverHidden soft-delete is true", () => {
    render(
      <ProfileCover
        userId="user-2"
        username="someone"
        displayName="Someone"
        coverUrl="https://cdn.example/flagged.jpg"
        coverHidden={true}
        isOwn={false}
      />,
    );
    expect(screen.queryByAltText("Someone cover")).not.toBeInTheDocument();
    expect(screen.getByTestId("profile-default-cover")).toBeInTheDocument();
  });
});

describe("Profile layout, migration & non-interference guarantees", () => {
  it("positions 100px white-bordered avatar overlapping cover and keeps name/bio/buttons below", () => {
    const profileTsx = read("src/routes/u.$username.tsx");
    expect(profileTsx).toContain("<ProfileCover");
    expect(profileTsx).toContain("-mt-[50px]");
    expect(profileTsx).toContain("h-[100px] w-[100px]");
    expect(profileTsx).toContain("border-[3px] border-white");
    expect(profileTsx).toContain("Message");
    expect(profileTsx).toContain('target="profile"');

    // EditProfileDialog, ThemeAccount, and Auth signOut never wipe cover_url.
    expect(read("src/components/EditProfileDialog.tsx")).not.toContain("cover_url");
    expect(read("src/lib/themeAccount.ts")).not.toContain("cover_url");
  });

  it("adds DB columns, column grants, and owner-scoped storage policies in migration", () => {
    const sql = read("supabase/migrations/20261301000000_profile_cover.sql");
    expect(sql).toContain("add column if not exists cover_url text");
    expect(sql).toContain("cover_hidden boolean not null default false");
    expect(sql).toContain("cover_deleted_at timestamptz");
    expect(sql).toContain("grant select (cover_url, cover_hidden, cover_deleted_at)");
    expect(sql).toContain("grant update (cover_url, cover_hidden, cover_deleted_at)");
    expect(sql).toContain("'profile-covers'");
    expect(sql).toContain("(storage.foldername(name))[1] = auth.uid()::text");

    const videoSql = read("supabase/migrations/20261337000000_profile_cover_videos.sql");
    expect(videoSql).toContain("'video/mp4'");
    expect(videoSql).toContain("'video/quicktime'");
  });

  it("falls back to default cover if custom image fails to load", () => {
    render(
      <ProfileCover
        userId="user-3"
        username="alex"
        displayName="Alex"
        coverUrl="https://cdn.example/broken-banner.jpg"
        isOwn={false}
      />,
    );
    const img = screen.getByAltText("Alex cover");
    fireEvent.error(img);
    expect(screen.queryByAltText("Alex cover")).not.toBeInTheDocument();
    expect(screen.getByTestId("profile-default-cover")).toBeInTheDocument();
  });

  it("shows profile banners publicly on Profile (above Private lock), Search, Follow Requests, and Comments navigation", () => {
    const profileTsx = read("src/routes/u.$username.tsx");
    const coverIdx = profileTsx.indexOf("<ProfileCover");
    const privateLockIdx = profileTsx.indexOf("This account is private");
    expect(coverIdx).toBeGreaterThan(-1);
    expect(privateLockIdx).toBeGreaterThan(coverIdx);
    expect(profileTsx).toContain("postgres_changes");

    const searchTsx = read("src/components/SearchResults.tsx");
    expect(searchTsx).toContain("ProfileBannerBackdrop");
    expect(searchTsx).toContain(
      "shrink-0 rounded-full bg-white px-4 py-1.5 text-[13px] font-bold text-black",
    );

    const indexTsx = read("src/routes/index.tsx");
    expect(indexTsx).toContain("ProfileBannerBackdrop");
    expect(indexTsx).toContain("follow-request-card-");

    const commentsTsx = read("src/components/Comments.tsx");
    expect(commentsTsx).toContain("/u/");
  });
});
