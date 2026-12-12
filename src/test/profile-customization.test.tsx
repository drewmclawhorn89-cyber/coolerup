import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const {
  rpcMock,
  fromMock,
  untypedFromMock,
  navigateMock,
  storageUploadMock,
  storageGetPublicUrlMock,
  updateUserMock,
  getUserMock,
  loadYouTubeAudioMock,
  playYouTubeAudioMock,
  pauseYouTubeAudioMock,
  stopYouTubeAudioMock,
  setYouTubeVolumeMock,
  getYouTubeVolumeMock,
  setYouTubeAudioListenersMock,
  currentYouTubeVideoIdMock,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  untypedFromMock: vi.fn(),
  navigateMock: vi.fn(),
  storageUploadMock: vi.fn(),
  storageGetPublicUrlMock: vi.fn(),
  updateUserMock: vi.fn(),
  getUserMock: vi.fn(),
  loadYouTubeAudioMock: vi.fn().mockResolvedValue(undefined),
  playYouTubeAudioMock: vi.fn(),
  pauseYouTubeAudioMock: vi.fn(),
  stopYouTubeAudioMock: vi.fn(),
  setYouTubeVolumeMock: vi.fn(),
  getYouTubeVolumeMock: vi.fn(() => 90),
  setYouTubeAudioListenersMock: vi.fn(() => ({})),
  currentYouTubeVideoIdMock: vi.fn(() => ""),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
    to,
    params,
  }: {
    children: ReactNode;
    className?: string;
    to?: string;
    params?: { username?: string };
  }) => (
    <a href={params?.username ? `/u/${params.username}` : to} className={className}>
      {children}
    </a>
  ),
  useNavigate: () => navigateMock,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "user-1" },
    profile: {
      id: "user-1",
      handle: "alice",
      display_name: "Alice",
      bio: "Hello world",
      avatar_url: null,
      links: {},
      show_liked: true,
    },
    name: "Alice",
  }),
  refreshProfile: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: rpcMock,
    from: fromMock,
    auth: {
      updateUser: updateUserMock,
      getUser: getUserMock,
    },
    storage: {
      from: () => ({
        upload: storageUploadMock,
        getPublicUrl: storageGetPublicUrlMock,
        createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: null } }),
      }),
    },
  },
}));

vi.mock("@/lib/untypedDb", () => ({
  untypedDb: {
    from: untypedFromMock,
  },
}));

vi.mock("@/lib/youtubeIframeLoader", () => ({
  YT_PLAYING: 1,
  YT_PAUSED: 2,
  YT_ENDED: 0,
  loadYouTubeIframeApi: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/lib/youtubeAudio", () => ({
  loadYouTubeAudio: loadYouTubeAudioMock,
  playYouTubeAudio: playYouTubeAudioMock,
  pauseYouTubeAudio: pauseYouTubeAudioMock,
  stopYouTubeAudio: stopYouTubeAudioMock,
  setYouTubeVolume: setYouTubeVolumeMock,
  getYouTubeVolume: getYouTubeVolumeMock,
  setYouTubeAudioListeners: setYouTubeAudioListenersMock,
  currentYouTubeVideoId: currentYouTubeVideoIdMock,
}));

import {
  DEFAULT_PROFILE_CUSTOMIZATION,
  MAX_TOP_FRIENDS,
  adminResetProfileCustomization,
  bioFontClassName,
  checkCustomizationTextSafety,
  createDefaultCustomization,
  fetchMyProfileBackgrounds,
  fetchProfileCustomization,
  getContrastTextForAccent,
  isImageMediaFile,
  needsContrastOverlay,
  normalizeHexColor,
  normalizeTopFriendsList,
  resetProfileCustomization,
  sanitizeMediaUrl,
  saveProfileCustomization,
  validateYouTubeMusicUrl,
} from "@/lib/profileCustomization";
import { ProfileBackgroundLayer } from "@/components/ProfileBackgroundLayer";
import { ProfileSongPlayer } from "@/components/ProfileSongPlayer";
import { TopFriendsRow } from "@/components/TopFriendsRow";
import { ProfilePreviewSurface } from "@/components/ProfilePreviewSurface";
import { EditProfileDialog } from "@/components/EditProfileDialog";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("MySpace profile customization database migration", () => {
  it("defines profile_customization with all required columns, profile_backgrounds RLS, and admin reset", () => {
    const drizzleSql = read("drizzle/migrations/0053_profile_customization.sql");
    const supabaseSql = read("supabase/migrations/20261340000000_profile_customization.sql");

    for (const sql of [drizzleSql, supabaseSql]) {
      for (const col of [
        "user_id",
        "background_type",
        "background_value",
        "background_color",
        "text_color",
        "accent_color",
        "banner_image_url",
        "profile_song_url",
        "profile_song_name",
        "layout_style",
        "show_top_friends",
        "top_friends",
        "bio_font",
        "is_public",
      ]) {
        expect(sql).toContain(col);
      }
      expect(sql.toLowerCase()).toContain("create table if not exists public.profile_backgrounds");
      expect(sql).toContain("'profile-backgrounds'");
      expect(sql).toContain("admin_reset_profile_customization");
    }
  });
});

describe("profileCustomization security, validation, and contrast helpers", () => {
  it("sanitizes hex colors and rejects CSS injection", () => {
    expect(normalizeHexColor("#AbC", "#000000")).toBe("#aabbcc");
    expect(normalizeHexColor("#112233", "#000000")).toBe("#112233");
    expect(normalizeHexColor("red; background:url(javascript:alert(1))", "#000000")).toBe(
      "#000000",
    );
  });

  it("blocks dangerous schemes, SVG payloads, and scripts in media URLs", () => {
    expect(sanitizeMediaUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeMediaUrl("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeMediaUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeMediaUrl("data:image/svg+xml,<svg/>")).toBeNull();
    expect(sanitizeMediaUrl("https://cdn.example.com/bg.mp4")).toBe(
      "https://cdn.example.com/bg.mp4",
    );
    expect(sanitizeMediaUrl("profile-backgrounds:u1/bg.jpg")).toBe("profile-backgrounds:u1/bg.jpg");
  });

  it("validates YouTube Music and YouTube song links only", () => {
    const ytMusic = validateYouTubeMusicUrl("https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=123");
    expect(ytMusic.valid).toBe(true);
    expect(ytMusic.videoId).toBe("dQw4w9WgXcQ");
    expect(ytMusic.normalizedUrl).toBe("https://music.youtube.com/watch?v=dQw4w9WgXcQ");

    const ytShort = validateYouTubeMusicUrl("https://youtu.be/dQw4w9WgXcQ");
    expect(ytShort.valid).toBe(true);
    expect(ytShort.videoId).toBe("dQw4w9WgXcQ");

    const evil = validateYouTubeMusicUrl("https://evil.example.com/malware.mp3");
    expect(evil.valid).toBe(false);
    expect(evil.normalizedUrl).toBeNull();
  });

  it("blocks profanity and custom HTML/scripts in bios and song names", () => {
    expect(checkCustomizationTextSafety("Skater vibes & late night beats", "bio").safe).toBe(true);
    expect(checkCustomizationTextSafety("<script>alert(1)</script>", "bio").safe).toBe(false);
    expect(checkCustomizationTextSafety("fuck this song", "song name").safe).toBe(false);
    expect(checkCustomizationTextSafety("Midnight City - M83", "song name").safe).toBe(true);
  });

  it("applies automatic contrast overlay for image, video, and low-contrast colors", () => {
    expect(
      needsContrastOverlay({
        background_type: "default",
        background_color: "#000000",
        text_color: "#ffffff",
      }),
    ).toBe(false);
    expect(
      needsContrastOverlay({
        background_type: "image",
        background_color: "#000000",
        text_color: "#ffffff",
      }),
    ).toBe(true);
    expect(
      needsContrastOverlay({
        background_type: "video",
        background_color: "#000000",
        text_color: "#ffffff",
      }),
    ).toBe(true);
    expect(
      needsContrastOverlay({
        background_type: "color",
        background_color: "#eeeeee",
        text_color: "#ffffff",
      }),
    ).toBe(true);
    expect(getContrastTextForAccent("#ffffff")).toBe("#000000");
    expect(getContrastTextForAccent("#000000")).toBe("#ffffff");
  });

  it("caps Top Friends at 8 unique handles", () => {
    const friends = normalizeTopFriendsList([
      "@Alice",
      "alice",
      "bob",
      "carol",
      "dave",
      "eve",
      "frank",
      "grace",
      "heidi",
      "ivan",
    ]);
    expect(friends).toHaveLength(MAX_TOP_FRIENDS);
    expect(friends).toEqual(["alice", "bob", "carol", "dave", "eve", "frank", "grace", "heidi"]);
  });

  it("saves, resets, and supports one-tap admin reset", async () => {
    const maybeSingleMock = vi.fn().mockResolvedValue({
      data: {
        user_id: "user-1",
        ...DEFAULT_PROFILE_CUSTOMIZATION,
        background_type: "color",
        background_color: "#1e1b4b",
        accent_color: "#22d3ee",
        layout_style: "myspace",
        top_friends: ["bob"],
      },
      error: null,
    });
    const selectMock = vi.fn().mockReturnValue({ maybeSingle: maybeSingleMock });
    const upsertMock = vi.fn().mockReturnValue({ select: selectMock });
    untypedFromMock.mockReturnValue({ upsert: upsertMock });

    const saved = await saveProfileCustomization("user-1", {
      background_type: "color",
      background_color: "#1e1b4b",
      accent_color: "#22d3ee",
      layout_style: "myspace",
      top_friends: ["bob"],
      profile_song_url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
      profile_song_name: "Never Gonna Give You Up",
    });
    expect(saved.ok).toBe(true);
    expect(saved.data?.layout_style).toBe("myspace");
    expect(saved.data?.accent_color).toBe("#22d3ee");

    const badSave = await saveProfileCustomization("user-1", {
      profile_song_url: "https://notyoutube.example.org/track",
    });
    expect(badSave.ok).toBe(false);

    const resetRes = await resetProfileCustomization("user-1");
    expect(resetRes.ok).toBe(true);

    rpcMock.mockResolvedValue({ data: { ok: true }, error: null });
    const adminRes = await adminResetProfileCustomization({
      userId: "user-2",
      username: "troublemaker",
    });
    expect(adminRes.ok).toBe(true);
    expect(rpcMock).toHaveBeenCalledWith("admin_reset_profile_customization", {
      _target_user_id: "user-2",
      _target_username: "troublemaker",
    });
  });

  it("falls back seamlessly to profiles.links when public.profile_customization is not in schema cache", async () => {
    let savedLinks: Record<string, unknown> = { tiktok: "https://tiktok.com/@alice" };
    untypedFromMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: null,
            error: {
              code: "PGRST205",
              message:
                "Could not find the table 'public.profile_customization' in the schema cache",
            },
          }),
        }),
      }),
      upsert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: null,
            error: {
              code: "PGRST205",
              message:
                "Could not find the table 'public.profile_customization' in the schema cache",
            },
          }),
        }),
      }),
    });

    fromMock.mockImplementation(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: { links: savedLinks },
            error: null,
          }),
        }),
      }),
      update: vi.fn().mockImplementation((patch: { links: Record<string, unknown> }) => {
        savedLinks = patch.links;
        return {
          eq: vi.fn().mockResolvedValue({ error: null }),
        };
      }),
    }));
    updateUserMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: null } });

    const res = await saveProfileCustomization("user-1", {
      background_type: "color",
      background_color: "#3b0764",
      accent_color: "#38bdf8",
      layout_style: "myspace",
      bio_font: "gamer",
    });
    expect(res.ok).toBe(true);
    expect(res.data?.background_color).toBe("#3b0764");
    expect(savedLinks["tiktok"]).toBe("https://tiktok.com/@alice");

    const loaded = await fetchProfileCustomization("user-1");
    expect(loaded.background_type).toBe("color");
    expect(loaded.background_color).toBe("#3b0764");
    expect(loaded.layout_style).toBe("myspace");
    expect(loaded.bio_font).toBe("gamer");
  });
});

describe("MySpace profile UI components", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("never autoplays ProfileSongPlayer and plays audible audio via youtubeAudio when Play is tapped", () => {
    let activeVideoId = "";
    loadYouTubeAudioMock.mockImplementation(async (id: string) => {
      activeVideoId = id;
    });
    currentYouTubeVideoIdMock.mockImplementation(() => activeVideoId);

    const { unmount } = render(
      <ProfileSongPlayer
        songUrl="https://music.youtube.com/watch?v=dQw4w9WgXcQ"
        songName="Dreams"
        accentColor="#22d3ee"
      />,
    );

    expect(screen.getByText("Dreams")).toBeTruthy();
    expect(screen.getByText("Tap Play to listen")).toBeTruthy();
    expect(screen.getByLabelText("Unmute profile song")).toBeTruthy();
    expect(loadYouTubeAudioMock).not.toHaveBeenCalled();

    // Tap Play -> loads & unmutes via youtubeAudio
    fireEvent.click(screen.getByLabelText("Play Dreams"));
    expect(loadYouTubeAudioMock).toHaveBeenCalledWith("dQw4w9WgXcQ", true, { volume: 90 });
    expect(screen.getByLabelText("Pause Dreams")).toBeTruthy();
    expect(screen.getByLabelText("Mute profile song")).toBeTruthy();

    // Mute while playing -> sets volume to 0
    fireEvent.click(screen.getByLabelText("Mute profile song"));
    expect(setYouTubeVolumeMock).toHaveBeenCalledWith(0);
    expect(screen.getByLabelText("Unmute profile song")).toBeTruthy();

    // Pause -> calls pauseYouTubeAudio
    fireEvent.click(screen.getByLabelText("Pause Dreams"));
    expect(pauseYouTubeAudioMock).toHaveBeenCalledTimes(1);

    // Resume -> unmutes and calls playYouTubeAudio
    fireEvent.click(screen.getByLabelText("Play Dreams"));
    expect(setYouTubeVolumeMock).toHaveBeenLastCalledWith(90);
    expect(playYouTubeAudioMock).toHaveBeenCalledTimes(1);

    unmount();
    expect(stopYouTubeAudioMock).toHaveBeenCalledTimes(1);
  });

  it("renders TopFriendsRow with links to each friend's profile", () => {
    render(
      <TopFriendsRow
        friends={[
          { user_id: "2", handle: "bob", display_name: "Bob", avatar_url: null },
          { user_id: "3", handle: "carol", display_name: "Carol", avatar_url: null },
        ]}
        accentColor="#38bdf8"
      />,
    );

    const row = screen.getByTestId("top-friends-row");
    expect(row.textContent).toContain("Top Friends");
    expect(row.textContent).toContain("Bob");
    expect(row.textContent).toContain("@carol");
    const links = row.querySelectorAll("a");
    expect(links[0]?.getAttribute("href")).toBe("/u/bob");
    expect(links[1]?.getAttribute("href")).toBe("/u/carol");
  });

  it("renders ProfileBackgroundLayer clearly with zero blur for photo/video backgrounds and contrast scrim for light solid colors", () => {
    const { rerender } = render(
      <ProfileBackgroundLayer
        customization={{
          background_type: "video",
          background_value: "https://cdn.example.com/bg.mp4",
          background_color: "#000000",
          text_color: "#ffffff",
        }}
      />,
    );
    expect(screen.getByTestId("profile-background-layer")).toBeTruthy();
    const mediaOverlay = screen.getByTestId("profile-contrast-overlay");
    expect(mediaOverlay.className).toContain("bg-black/15");
    expect(mediaOverlay.className).not.toContain("backdrop-blur");
    expect(mediaOverlay.className).not.toContain("bg-black/60");

    rerender(
      <ProfileBackgroundLayer
        customization={{
          background_type: "color",
          background_value: null,
          background_color: "#f8fafc",
          text_color: "#ffffff",
        }}
      />,
    );
    const colorOverlay = screen.getByTestId("profile-contrast-overlay");
    expect(colorOverlay.className).toContain("bg-black/45");
    expect(colorOverlay.className).not.toContain("backdrop-blur");
  });

  it("plays background video audio with a sound toggle and falls back cleanly if browser blocks unmuted autoplay", async () => {
    const playSpy = vi.fn().mockImplementation(function (this: HTMLMediaElement) {
      if (!this.muted) {
        return Promise.reject(new Error("NotAllowedError"));
      }
      return Promise.resolve();
    });
    const origPlay = HTMLMediaElement.prototype.play;
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: playSpy,
    });

    try {
      const { rerender } = render(
        <ProfileBackgroundLayer
          customization={{
            background_type: "video",
            background_value: "https://cdn.example.com/bg.mp4",
            background_color: "#000000",
            text_color: "#ffffff",
          }}
        />,
      );

      const video = screen.getByTestId("profile-background-video") as HTMLVideoElement;
      const toggle = screen.getByTestId("profile-background-sound-toggle");
      expect(toggle.className).toContain("h-11");
      expect(toggle.className).toContain("w-11");

      // Unmuted autoplay rejected -> falls back cleanly to muted
      await waitFor(() => {
        expect(video.muted).toBe(true);
        expect(toggle.getAttribute("aria-label")).toBe("Turn on background video sound");
      });

      // Now simulate browser allowing unmuted playback inside user tap gesture
      playSpy.mockImplementation(() => Promise.resolve());
      fireEvent.click(toggle);

      await waitFor(() => {
        expect(video.muted).toBe(false);
        expect(toggle.getAttribute("aria-label")).toBe("Mute background video sound");
      });

      // Opening a post video / profile song temporarily mutes background video cleanly
      // and stackBelowCoverSound keeps it aligned along right-3 underneath cover mute
      rerender(
        <ProfileBackgroundLayer
          customization={{
            background_type: "video",
            background_value: "https://cdn.example.com/bg.mp4",
            background_color: "#000000",
            text_color: "#ffffff",
          }}
          externalMuted
          stackBelowCoverSound
        />,
      );
      expect(video.muted).toBe(true);
      expect(toggle.getAttribute("aria-label")).toBe("Background video sound paused");
      expect(toggle.className).toContain("right-3");
      expect(toggle.className).toContain("3.25rem");
    } finally {
      Object.defineProperty(HTMLMediaElement.prototype, "play", {
        configurable: true,
        value: origPlay,
      });
    }
  });

  it("keeps TopFriendsRow transparent and unblurred over media backgrounds", () => {
    render(
      <TopFriendsRow
        friends={[{ user_id: "2", handle: "bob", display_name: "Bob", avatar_url: null }]}
        accentColor="#fe2c55"
        needsDarkPanel
        hasMediaBackground
      />,
    );
    const row = screen.getByTestId("top-friends-row");
    expect(row.className).toContain("bg-black/15");
    expect(row.className).not.toContain("backdrop-blur");
    expect(row.className).not.toContain("bg-black/65");
  });

  it("renders ProfilePreviewSurface with bio font, song title, Top Friends, and MySpace layout", () => {
    const custom = {
      ...createDefaultCustomization("user-1"),
      background_type: "color" as const,
      background_color: "#0f172a",
      text_color: "#f8fafc",
      accent_color: "#a855f7",
      profile_song_url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
      profile_song_name: "Starlight",
      layout_style: "myspace" as const,
      show_top_friends: true,
      top_friends: ["bob"],
      bio_font: "cute" as const,
    };

    render(
      <ProfilePreviewSurface
        customization={custom}
        username="alice"
        displayName="Alice"
        bio="Retro MySpace vibes"
        avatarUrl={null}
        topFriends={[{ user_id: "2", handle: "bob", display_name: "Bob", avatar_url: null }]}
      />,
    );

    const preview = screen.getByTestId("profile-preview-surface");
    expect(preview.textContent).toContain("♫ Starlight");
    expect(preview.textContent).toContain("Top Friends");
    const bioEl = screen.getByText("Retro MySpace vibes");
    expect(bioEl.className).toContain(bioFontClassName("cute"));
  });

  it("shows Customize Profile link in EditProfileDialog and navigates to /customize-profile", async () => {
    render(<EditProfileDialog open onOpenChange={vi.fn()} />);

    const btn = await waitFor(() => screen.getByRole("button", { name: /Customize Profile/i }));
    expect(btn.textContent).toContain("Customize Profile");
    fireEvent.click(btn);
    expect(navigateMock).toHaveBeenCalledWith({ to: "/customize-profile" });
  });

  it("wires profile customization into u.$username.tsx and one-tap reset into admin.tsx", () => {
    const profilePage = read("src/routes/u.$username.tsx");
    expect(profilePage).toContain("ProfileBackgroundLayer");
    expect(profilePage).toContain("ProfileSongPlayer");
    expect(profilePage).toContain("TopFriendsRow");
    expect(profilePage).toContain("bioFontClassName");
    expect(profilePage).toContain("myspace");
    expect(profilePage).toContain("profile_customization");

    const adminPage = read("src/routes/admin.tsx");
    expect(adminPage).toContain("adminResetProfileCustomization");
    expect(adminPage).toContain("Reset Profile to Default");

    const customizePage = read("src/routes/customize-profile.tsx");
    expect(customizePage).toContain("resolved_url");
    expect(customizePage).toContain("Promise.allSettled");
    expect(customizePage).toContain("overflow-x-hidden");
    expect(customizePage).toContain("Live Preview");
  });

  it("resolves saved background URLs and detects mobile images with empty MIME types", async () => {
    expect(isImageMediaFile({ type: "image/jpeg", name: "photo.jpg" })).toBe(true);
    expect(isImageMediaFile({ type: "", name: "IMG_001.HEIC" })).toBe(true);
    expect(isImageMediaFile({ type: "video/mp4", name: "clip.mp4" })).toBe(false);

    storageGetPublicUrlMock.mockReturnValue({
      data: { publicUrl: "https://cdn.example.com/profile-backgrounds/user-1/bg-1.jpg" },
    });
    untypedFromMock.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue({
              data: [
                {
                  id: "bg-1",
                  media_type: "image",
                  media_url: "profile-backgrounds:user-1/bg-1.jpg",
                  created_at: "2026-01-01T00:00:00Z",
                },
              ],
              error: null,
            }),
          }),
        }),
      }),
    });

    const bgs = await fetchMyProfileBackgrounds("user-1");
    expect(bgs).toHaveLength(1);
    expect(bgs[0]?.resolved_url).toBe(
      "https://cdn.example.com/profile-backgrounds/user-1/bg-1.jpg",
    );
  });
});
