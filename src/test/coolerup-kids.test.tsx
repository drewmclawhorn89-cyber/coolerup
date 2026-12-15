import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { PhoneAuthDialog } from "@/components/PhoneAuthDialog";
import { KidsModeHome } from "@/components/KidsModeHome";
import { ParentDashboard } from "@/components/ParentDashboard";
import { KidsSafeAdminPanel } from "@/components/KidsSafeAdminPanel";
import { KidsVideoFields } from "@/components/KidsVideoFields";
import { UploadDialog } from "@/components/UploadDialog";
import {
  clearKidWatchHistory,
  enterKidsModeWithPin,
  fetchKidSafeFeedDetails,
  fetchKidSafeVideos,
  filterAndShuffleKidSafeVideos,
  isKidsModeActive,
  isKidsTextSafe,
  isKidSafeVideo,
  readKidWatchHistory,
  readParentControls,
  searchKidSafeVideos,
  setupParentPin,
  tickKidsWatchTime,
  updateParentControls,
} from "@/lib/kidsMode";
import { resolveVideoUrl, type Video } from "@/lib/loop";
import { createMockSupabaseClient, isMockSupabaseClient } from "@/integrations/supabase/mock";

const { mockRpc, mockVideoRows, mockBannedSet, mockUploadVideo, mockVideosSelect } = vi.hoisted(
  () => ({
    mockRpc: vi.fn(),
    mockVideoRows: [] as Array<Record<string, unknown>>,
    mockBannedSet: new Set<string>(["banned_creator"]),
    mockUploadVideo: vi.fn(async (..._args: unknown[]) => "uploaded-vid-1"),
    mockVideosSelect: vi.fn(async (_columns: string, _filters: Record<string, unknown>) => ({
      data: [] as Array<Record<string, unknown>>,
      error: null as { message?: string; code?: string } | null,
    })),
  }),
);

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

vi.mock("@/hooks/useAuth", () => ({
  OPEN_AUTH_EVENT: "coolerup:open-auth",
  useAuth: () => ({
    ready: true,
    user: { id: "parent-user-1" },
    isAdmin: true,
    profile: { username: "parent_admin" },
    handle: "parent_admin",
    onboarding: { ready: true, needsOnboarding: false, isNewUser: false, username: "parent_admin" },
  }),
}));

vi.mock("@/lib/safety", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/safety")>();
  return {
    ...actual,
    useBannedHandles: () => mockBannedSet,
  };
});

vi.mock("@/lib/loop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/loop")>();
  return {
    ...actual,
    resolveVideoUrl: vi.fn(async (url: string) => url),
    uploadVideo: (...args: unknown[]) => mockUploadVideo(...args),
  };
});

vi.mock("@/lib/tiktokLink", () => ({
  useTikTokAccount: () => ({ account: null, loading: false, checked: true }),
  publishVideoToTikTok: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: { user: { id: "parent-user-1" } } } })),
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

vi.mock("@/lib/untypedDb", () => ({
  untypedDb: {
    from: (table: string) => ({
      select: (columns = "") => {
        const filters: Record<string, unknown> = {};
        const builder = {
          eq(col: string, val: unknown) {
            filters[col] = val;
            return builder;
          },
          ilike(col: string, val: unknown) {
            filters[`ilike:${col}`] = val;
            return builder;
          },
          maybeSingle: async () => ({ data: null, error: null }),
          order: () => ({
            limit: async () =>
              table === "videos"
                ? mockVideosSelect(columns, { ...filters })
                : { data: [], error: null },
          }),
        };
        return builder;
      },
      upsert: async () => ({ error: null }),
      delete: () => ({
        eq: async () => ({ error: null }),
      }),
    }),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    message: vi.fn(),
    promise: vi.fn((p: Promise<unknown>) => p),
  },
}));

function makeVideo(overrides: Partial<Video> = {}): Video {
  return {
    id: overrides.id ?? "vid-1",
    user_id: overrides.user_id ?? "u-1",
    username: overrides.username ?? "sunny_teacher",
    caption: overrides.caption ?? "Learn shapes and colors with Sammy",
    video_url: overrides.video_url ?? "https://cdn.example.com/kids/shapes.mp4",
    views_count: overrides.views_count ?? 120,
    likes_count: overrides.likes_count ?? 99999,
    comments_count: overrides.comments_count ?? 42,
    shares_count: overrides.shares_count ?? 0,
    created_at: overrides.created_at ?? "2026-11-30T10:00:00.000Z",
    kid_safe: overrides.kid_safe ?? false,
    kid_age_group: overrides.kid_age_group ?? "all",
    is_mature: overrides.is_mature ?? false,
    is_paid: overrides.is_paid ?? false,
    is_tiktok: overrides.is_tiktok ?? false,
    tiktok_id: overrides.tiktok_id ?? null,
    source_url: overrides.source_url ?? null,
    source_provider: overrides.source_provider ?? null,
    hidden: overrides.hidden ?? false,
  };
}

describe("Coolerup Kids", () => {
  beforeEach(() => {
    localStorage.clear();
    mockVideoRows.length = 0;
    mockVideosSelect.mockReset();
    mockVideosSelect.mockImplementation(async () => ({ data: [], error: null }));
    mockRpc.mockReset();
    // In-memory stand-in for the server that owns the Parent PIN and Kids Mode.
    const server = { pin: null as string | null, active: false, controls: {} as Record<string, unknown> };
    mockRpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === "parent_pin_set") {
        if (server.pin && args["p_current_pin"] !== server.pin) {
          return { data: null, error: { message: "Current Parent PIN is incorrect." } };
        }
        server.pin = String(args["p_new_pin"]);
        return { data: true, error: null };
      }
      if (fn === "parent_pin_check") return { data: server.pin !== null && args["p_pin"] === server.pin, error: null };
      if (fn === "kids_mode_set") {
        if (!server.pin || args["p_pin"] !== server.pin) return { data: null, error: { message: "Wrong Parent PIN." } };
        server.active = Boolean(args["p_active"]);
        return { data: server.active, error: null };
      }
      if (fn === "parent_controls_update") {
        if (server.active) return { data: null, error: { message: "Exit Kids Mode first." } };
        server.controls = { ...args };
        return { data: true, error: null };
      }
      if (fn === "parent_controls_get") {
        return {
          data: [
            {
              has_pin: server.pin !== null,
              age_group: server.controls["p_age_group"] ?? null,
              time_limit_minutes: server.controls["p_time_limit_minutes"] ?? null,
              blocked_video_ids: server.controls["p_blocked_video_ids"] ?? [],
              blocked_creators: server.controls["p_blocked_creators"] ?? [],
              kids_mode_active: server.active,
              updated_at: null,
            },
          ],
          error: null,
        };
      }
      if (fn === "admin_list_videos_for_kids") {
        return { data: [...mockVideoRows], error: null };
      }
      if (fn === "admin_set_video_kid_safe") {
        const target = mockVideoRows.find((r) => r["id"] === args["_video_id"]);
        if (target) {
          target["kid_safe"] = args["_kid_safe"];
          target["kid_age_group"] = args["_age_group"];
        }
        return { data: { ok: true }, error: null };
      }
      return { data: null, error: null };
    });
  });

  it("Proof 1: Login dialog shows Coolerup Kids button, prompts first-time 4-digit Parent PIN (stored hashed), and enters Kids Mode", async () => {
    render(<PhoneAuthDialog />);
    act(() => {
      window.dispatchEvent(new Event("coolerup:open-auth"));
    });

    const kidsBtn = await screen.findByRole("button", { name: /Coolerup Kids/i });
    expect(kidsBtn).toBeInTheDocument();

    fireEvent.click(kidsBtn);

    const createPinInput = await screen.findByLabelText(/Create 4-digit Parent PIN/i);
    const confirmPinInput = screen.getByLabelText(/Confirm 4-digit Parent PIN/i);
    fireEvent.change(createPinInput, { target: { value: "4829" } });
    fireEvent.change(confirmPinInput, { target: { value: "4829" } });
    fireEvent.click(screen.getByRole("button", { name: /Save PIN & Continue/i }));

    await waitFor(() => {
      expect(isKidsModeActive()).toBe(true);
    });

    const controls = readParentControls();
    expect(controls.pinHash).toMatch(/^v1:[0-9a-f]+:[0-9a-f]{64}$/);
    expect(controls.pinHash).not.toContain("4829");
  });

  it("Proof 1b & 2: Kids Mode shows ONLY kid_safe videos, strips Comments/DMs/Live/Shop/Upload/Likes/Profile links, and supports kid-safe-only Search", async () => {
    await setupParentPin("1234");
    await enterKidsModeWithPin("1234");

    const videos: Video[] = [
      makeVideo({
        id: "safe-1",
        username: "happy_crafts",
        caption: "Paper airplane folding tutorial",
        kid_safe: true,
        likes_count: 54321,
        comments_count: 88,
      }),
      makeVideo({
        id: "unsafe-default",
        username: "normal_user",
        caption: "Regular vlog not approved for kids",
        kid_safe: false,
      }),
      makeVideo({
        id: "unsafe-mature",
        username: "nightlife",
        caption: "Club party drinking beer",
        kid_safe: true,
        is_mature: true,
      }),
      makeVideo({
        id: "unsafe-borderline",
        username: "scam_acct",
        caption: "Check link in bio https://example.com for vodka",
        kid_safe: true,
      }),
      makeVideo({
        id: "unsafe-banned",
        username: "banned_creator",
        caption: "Cartoon drawing",
        kid_safe: true,
      }),
    ];

    const { container } = render(<KidsModeHome initialVideos={videos} />);

    // Only safe-1 is shown, and it starts automatically with sound on.
    expect(screen.getAllByText(/Paper airplane folding tutorial/i).length).toBeGreaterThan(0);
    await waitFor(() => expect(container.querySelector("video")).not.toBeNull());
    const activePlayer = container.querySelector("video");
    if (!activePlayer) throw new Error("Missing Kids video player");
    expect(activePlayer.autoplay).toBe(true);
    expect(activePlayer.muted).toBe(false);
    expect(screen.queryByText(/Regular vlog not approved/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Club party/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Check link in bio/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cartoon drawing/i)).not.toBeInTheDocument();

    // Comments, DMs, LIVE, Shop, Upload, Likes count, Profile links, and external links are absent
    expect(screen.queryByText(/Messages|Inbox|Direct Messages/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Comments/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Go Live|LIVE/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Shop|Marketplace|Buy Coins/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Upload|Post Video/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/54,321|54\.3K/i)).not.toBeInTheDocument();
    expect(document.querySelector('a[href*="/u/"]')).toBeNull();
    expect(document.querySelector('a[target="_blank"]')).toBeNull();

    // Kids watch history records watched video separately
    await waitFor(() => {
      expect(readKidWatchHistory().some((h) => h.videoId === "safe-1")).toBe(true);
    });

    // Search searches kid-safe captions only and never reveals normal adult videos
    fireEvent.click(screen.getByRole("button", { name: /^Search$/i }));
    const searchInput = screen.getByLabelText(/Search kid-safe videos/i);
    fireEvent.change(searchInput, { target: { value: "Regular vlog" } });
    fireEvent.submit(searchInput.closest("form")!);

    expect(await screen.findByText(/No kid-safe videos found/i)).toBeInTheDocument();
  });

  it("Proof 3: Newly uploaded normal video does NOT show in Kids Mode until Admin taps Mark as Kid Safe", async () => {
    const newUpload = makeVideo({
      id: "new-upload-1",
      username: "science_kid",
      caption: "Baking soda volcano experiment",
      kid_safe: false,
      kid_age_group: "all",
    });

    // Normal upload has kid_safe = false by default -> hidden from Kids Mode
    expect(isKidSafeVideo(newUpload)).toBe(false);
    expect(filterAndShuffleKidSafeVideos([newUpload])).toHaveLength(0);

    mockVideoRows.push({
      id: newUpload.id,
      username: newUpload.username,
      caption: newUpload.caption,
      video_url: newUpload.video_url,
      created_at: newUpload.created_at,
      kid_safe: false,
      kid_age_group: "all",
      is_mature: false,
      is_paid: false,
      is_tiktok: false,
      hidden: false,
    });

    render(<KidsSafeAdminPanel />);

    const approveBtn = await screen.findByRole("button", { name: /Mark as Kid Safe/i });
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("admin_set_video_kid_safe", {
        _video_id: "new-upload-1",
        _kid_safe: true,
        _age_group: "all",
      });
    });

    expect(await screen.findByRole("button", { name: /Remove Kid Safe/i })).toBeInTheDocument();
    const approvedVideo: Video = { ...newUpload, kid_safe: true };
    expect(isKidSafeVideo(approvedVideo)).toBe(true);
    expect(filterAndShuffleKidSafeVideos([approvedVideo])).toHaveLength(1);
  });

  it("Proof 4: Trying to exit Kids Mode without valid Parent PIN stays locked; valid PIN unlocks & exits", async () => {
    await setupParentPin("5678");
    await enterKidsModeWithPin("5678");
    expect(isKidsModeActive()).toBe(true);

    render(<KidsModeHome initialVideos={[]} />);

    fireEvent.click(screen.getByRole("button", { name: /Exit Kids Mode/i }));

    const pinInput = await screen.findByLabelText(/4-digit Parent PIN/i);
    // Attempt wrong PIN
    fireEvent.change(pinInput, { target: { value: "0000" } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & Exit/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Wrong Parent PIN/i);
    expect(isKidsModeActive()).toBe(true);

    // Now enter the real Parent PIN
    fireEvent.change(pinInput, { target: { value: "5678" } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & Exit/i }));

    await waitFor(() => {
      expect(isKidsModeActive()).toBe(false);
    });
  });

  it("Parent Controls: PIN gate protects dashboard, Age Group & Creator blocking filter videos, and Time Limit locks playback", async () => {
    await setupParentPin("2468");

    render(<ParentDashboard />);
    expect(screen.queryByText(/Kids Mode Time Limit/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/4-digit Parent PIN/i), { target: { value: "2468" } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock Parent Dashboard/i }));

    expect(await screen.findByText(/Kids Mode Time Limit/i)).toBeInTheDocument();

    // Select Younger (3-5) age group
    fireEvent.click(screen.getByRole("button", { name: /Younger/i }));
    await waitFor(() => {
      expect(readParentControls().ageGroup).toBe("younger");
    });

    const youngerClip = makeVideo({ id: "y-1", kid_safe: true, kid_age_group: "younger" });
    const tweenClip = makeVideo({ id: "t-1", kid_safe: true, kid_age_group: "tween" });
    expect(isKidSafeVideo(youngerClip, readParentControls())).toBe(true);
    expect(isKidSafeVideo(tweenClip, readParentControls())).toBe(false);

    // Block specific creator
    fireEvent.change(screen.getByLabelText(/Creator handle to block/i), {
      target: { value: "@sunny_teacher" },
    });
    const blockButtons = screen.getAllByRole("button", { name: /^Block$/i });
    fireEvent.click(blockButtons[0]!);
    await waitFor(() => {
      expect(readParentControls().blockedCreators).toContain("sunny_teacher");
    });
    expect(isKidSafeVideo(youngerClip, readParentControls())).toBe(false);

    // Time Limit locks Kids Mode once elapsed and renders lock screen
    await act(async () => {
      await updateParentControls({ timeLimitMinutes: 15 });
      await enterKidsModeWithPin("2468");
      tickKidsWatchTime(15 * 60);
    });

    render(<KidsModeHome initialVideos={[youngerClip]} />);
    expect(await screen.findByText(/Time's up for today!/i)).toBeInTheDocument();

    await act(async () => {
      await clearKidWatchHistory();
    });
    expect(readKidWatchHistory()).toHaveLength(0);
    expect(isKidsTextSafe("Fun origami crane")).toBe(true);
    expect(isKidsTextSafe("This has fuck profanity")).toBe(false);
    expect(isKidsTextSafe("Scary horror jumpscare demon")).toBe(false);
  });

  it("Posting options: Creators can pick Send to Coolerup Kids and age group in UploadDialog, blocked when 18+ or unsafe", async () => {
    mockUploadVideo.mockClear();
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, "createObjectURL", {
        writable: true,
        value: vi.fn(() => "blob:mock-preview"),
      });
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, "revokeObjectURL", {
        writable: true,
        value: vi.fn(),
      });
    }

    // 1. Standalone KidsVideoFields disables toggle when caption has unsafe words/links
    const onToggle = vi.fn();
    const { unmount } = render(
      <KidsVideoFields
        enabled={false}
        onEnabledChange={onToggle}
        ageGroup="all"
        onAgeGroupChange={vi.fn()}
        caption="Check https://example.com"
        username="creator"
      />,
    );
    const unsafeSwitch = screen.getByRole("switch", { name: /Send to Coolerup Kids/i });
    expect(unsafeSwitch).toBeDisabled();
    unmount();

    // 2. UploadDialog shows Send to Coolerup Kids, toggles off if 18+ Mature enabled, and forwards choice to uploadVideo
    const onClose = vi.fn();
    const onDone = vi.fn();
    render(<UploadDialog onClose={onClose} onDone={onDone} defaultUsername="sunny_creator" />);

    const kidsSwitch = screen.getByRole("switch", { name: /Send to Coolerup Kids/i });
    expect(kidsSwitch).toHaveAttribute("aria-checked", "false");

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const videoFile = new File(["video-bytes"], "lego.mp4", { type: "video/mp4" });
    fireEvent.change(fileInput, { target: { files: [videoFile] } });

    // UploadDialog auto-opens SoundPickerDialog once after a video is picked; keep original sound to continue.
    fireEvent.click(await screen.findByText(/Keep original sound/i));

    fireEvent.change(screen.getByPlaceholderText(/Say something real/i), {
      target: { value: "Building a giant LEGO castle" },
    });

    // Enable 18+ Mature, then turn on Send to Coolerup Kids -> turns 18+ off automatically
    const matureSwitch = screen.getByRole("switch", { name: /Mark as 18\+ — Mature/i });
    fireEvent.click(matureSwitch);
    expect(matureSwitch).toHaveAttribute("aria-checked", "true");

    fireEvent.click(kidsSwitch);
    expect(kidsSwitch).toHaveAttribute("aria-checked", "true");
    expect(matureSwitch).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByRole("button", { name: /Younger \(3–5\)/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Post$/i }));

    await waitFor(() => {
      expect(mockUploadVideo).toHaveBeenCalledTimes(1);
    });
    expect(mockUploadVideo).toHaveBeenCalledWith(
      videoFile,
      "sunny_creator",
      "Building a giant LEGO castle",
      null,
      false,
      null,
      null,
      false,
      { kidSafe: true, kidAgeGroup: "younger" },
      // Private post flag is OFF for a Kids upload.
      false,
    );
  });

  it("Visibility & schema fallback: fetchKidSafeVideos returns kid_safe rows even with NULL flags or missing optional columns, and fails closed if kid_safe is missing", async () => {
    const nullFlagRow = {
      id: "null-flags-1",
      username: "crafts_hero",
      caption: "Rainbow paper craft",
      video_url: "storage:u1/rainbow.mp4",
      created_at: "2026-12-01T10:00:00.000Z",
      kid_safe: true,
      kid_age_group: "all",
      is_mature: null,
      is_paid: null,
      is_tiktok: null,
      hidden: null,
      source_provider: "coolerup",
    };

    // Simulate a database missing `source_url` / `source_provider` columns on tier 1
    mockVideosSelect.mockImplementation(async (columns, filters) => {
      expect(filters["kid_safe"]).toBe(true);
      expect(filters).not.toHaveProperty("hidden");
      expect(filters).not.toHaveProperty("is_mature");
      expect(filters).not.toHaveProperty("is_paid");
      expect(filters).not.toHaveProperty("is_tiktok");
      if (columns.includes("source_url")) {
        return {
          data: [],
          error: { message: "column videos.source_url does not exist", code: "42703" },
        };
      }
      return {
        data: [
          nullFlagRow,
          {
            id: "mature-leak",
            username: "adult_acct",
            caption: "Not for kids",
            video_url: "storage:u2/mature.mp4",
            created_at: "2026-12-01T10:00:00.000Z",
            kid_safe: true,
            kid_age_group: "all",
            is_mature: true,
          },
        ],
        error: null,
      };
    });

    const loaded = await fetchKidSafeVideos();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.id).toBe("null-flags-1");

    const searched = await searchKidSafeVideos("Rainbow");
    expect(searched).toHaveLength(1);
    expect(searched[0]?.id).toBe("null-flags-1");

    // If `kid_safe` column itself is missing from DB, MUST fail closed with empty array + schemaMissing
    mockVideosSelect.mockImplementation(async () => ({
      data: [],
      error: { message: "column videos.kid_safe does not exist", code: "42703" },
    }));
    const details = await fetchKidSafeFeedDetails();
    expect(details.videos).toHaveLength(0);
    expect(details.schemaMissing).toBe(true);
  });

  it("Regression: CapCut/static corner overlay uploads, mock client detection, DB errors, and broken playback URLs are handled cleanly", async () => {
    // 1. Mock client detector accurately distinguishes mock preview clients from real clients
    const mockClient = createMockSupabaseClient();
    expect(isMockSupabaseClient(mockClient)).toBe(true);
    expect(isMockSupabaseClient({})).toBe(false);

    // 2. Local CapCut/corner-overlay upload with has_external_watermark=true STILL shows in Kids Mode,
    // while genuine external TikTok/YouTube clips remain strictly blocked.
    const capcutLocalUpload = makeVideo({
      id: "capcut-local-1",
      caption: "Fun paper craft",
      kid_safe: true,
      has_external_watermark: true,
    });
    const externalYoutube = makeVideo({
      id: "ext-yt-1",
      caption: "Fun paper craft",
      video_url: "https://youtube.com/watch?v=abc123",
      kid_safe: true,
      has_external_watermark: true,
    });
    expect(isKidSafeVideo(capcutLocalUpload)).toBe(true);
    expect(isKidSafeVideo(externalYoutube)).toBe(false);

    // 3. KidsModeHome surfaces DB/RLS errors visibly instead of pretending feed is empty
    await setupParentPin("1234");
    await enterKidsModeWithPin("1234");
    mockVideosSelect.mockImplementationOnce(async () => ({
      data: [],
      error: { message: "permission denied for table videos", code: "42501" },
    }));
    const { unmount } = render(<KidsModeHome />);
    expect(await screen.findByText(/permission denied for table videos/i)).toBeInTheDocument();
    unmount();

    // 4. KidsModeHome shows actionable retry/next screen when resolveVideoUrl returns empty string
    vi.mocked(resolveVideoUrl).mockResolvedValueOnce("");
    const brokenClip = makeVideo({
      id: "broken-src-1",
      caption: "ABC song",
      video_url: "storage:u1/missing.mp4",
      kid_safe: true,
    });
    render(<KidsModeHome initialVideos={[brokenClip]} />);
    expect(await screen.findByText(/Couldn't play this video right now/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try Again/i })).toBeInTheDocument();
  });

  it("Kids Mode stays on when browser storage is cleared, and the PIN changes only with the current PIN", async () => {
    const kids = await import("@/lib/kidsMode");
    expect((await kids.setupParentPin("1357")).ok).toBe(true);
    expect((await kids.enterKidsModeWithPin("1357")).ok).toBe(true);
    localStorage.clear();
    expect(kids.isKidsModeActive()).toBe(true);
    expect((await kids.exitKidsModeWithPin("0000")).ok).toBe(false);
    expect(kids.isKidsModeActive()).toBe(true);
    expect((await kids.exitKidsModeWithPin("1357")).ok).toBe(true);
    expect(kids.isKidsModeActive()).toBe(false);
    expect((await kids.setupParentPin("2222")).ok).toBe(false);
    expect((await kids.changeParentPin("9999", "2222")).ok).toBe(false);
    expect((await kids.changeParentPin("1357", "2222")).ok).toBe(true);
  });
});
