// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EditProfileDialog,
  extractProfileWebsites,
  fallbackWebsiteLabel,
  LINK_FIELDS,
  mergeProfileLinks,
  normalizeLink,
  normalizeSocialLink,
} from "@/components/EditProfileDialog";

const navigateMock = vi.fn();
const refreshProfileMock = vi.fn();
const safeCopyTextMock = vi.hoisted(() => vi.fn(async (_text: string) => true));
const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

const mockState = vi.hoisted(() => ({
  savedPayload: null as Record<string, unknown> | null,
  updateEqUserId: null as string | null,
  currentLinks: {
    website: "https://example.com",
    _customization: { accent_color: "#fe2c55" },
    _backgrounds: { preset: "midnight" },
    _fb_page: { pageCategory: "Creator" },
    _video_templates: [{ id: "tpl-1" }],
  } as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("sonner", () => ({
  toast: toastMocks,
}));

vi.mock("@/lib/browserSafe", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/browserSafe")>();
  return {
    ...actual,
    safeCopyText: (text: string) => safeCopyTextMock(text),
  };
});

vi.mock("@/hooks/useAuth", () => ({
  refreshProfile: () => refreshProfileMock(),
  useAuth: () => ({
    user: { id: "user-1" },
    name: "Alice",
    handle: "alice",
    profile: {
      id: "user-1",
      handle: "alice",
      display_name: "Alice",
      bio: "Hello world",
      avatar_url: null,
      show_liked: true,
      links: mockState.currentLinks,
    },
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      update: (payload: Record<string, unknown>) => ({
        eq: async (_col: string, val: string) => {
          mockState.savedPayload = (payload["links"] as Record<string, unknown>) ?? null;
          mockState.updateEqUserId = val;
          return { error: null };
        },
      }),
    }),
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: { signedUrl: null } }),
        upload: async () => ({ error: null }),
      }),
    },
  },
}));

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("Snapchat and Facebook profile links", () => {
  beforeEach(() => {
    mockState.savedPayload = null;
    mockState.updateEqUserId = null;
    safeCopyTextMock.mockReset();
    safeCopyTextMock.mockResolvedValue(true);
    toastMocks.success.mockReset();
    toastMocks.error.mockReset();
    refreshProfileMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("includes Snapchat and Facebook in LINK_FIELDS and validates URLs & @handles safely", () => {
    const keys = LINK_FIELDS.map((f) => f.key);
    expect(keys).toContain("snapchat");
    expect(keys).toContain("facebook");

    expect(normalizeLink("https://snapchat.com/add/alice")).toBe("https://snapchat.com/add/alice");
    expect(normalizeLink("facebook.com/alice.creator")).toBe("https://facebook.com/alice.creator");
    expect(normalizeSocialLink("snapchat", "@alice.snap")).toBe(
      "https://www.snapchat.com/add/alice.snap",
    );
    expect(normalizeSocialLink("facebook", "@alice.page")).toBe(
      "https://www.facebook.com/alice.page",
    );

    expect(normalizeLink("javascript:alert(1)")).toBeNull();
    expect(normalizeLink("javascript:123")).toBeNull();
    expect(normalizeLink("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(normalizeLink("not a valid link")).toBeNull();
    expect(normalizeSocialLink("snapchat", "@bad handle")).toBeNull();
  });

  it("saves Snapchat and Facebook links from EditProfileDialog while preserving existing metadata", async () => {
    const onOpenChange = vi.fn();
    render(<EditProfileDialog open onOpenChange={onOpenChange} />);

    const snapInput = screen.getByPlaceholderText("https://snapchat.com/add/you");
    const fbInput = screen.getByPlaceholderText("https://facebook.com/you");

    fireEvent.change(snapInput, { target: { value: "snapchat.com/add/alice.snap" } });
    fireEvent.change(fbInput, { target: { value: "@alice.fb" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockState.savedPayload).not.toBeNull();
    });

    expect(mockState.updateEqUserId).toBe("user-1");
    expect(mockState.savedPayload?.["snapchat"]).toBe("https://snapchat.com/add/alice.snap");
    expect(mockState.savedPayload?.["facebook"]).toBe("https://www.facebook.com/alice.fb");
    expect(mockState.savedPayload?.["website"]).toBe("https://example.com/");
    expect(mockState.savedPayload?.["_customization"]).toEqual({ accent_color: "#fe2c55" });
    expect(mockState.savedPayload?.["_backgrounds"]).toEqual({ preset: "midnight" });
    expect(mockState.savedPayload?.["_fb_page"]).toEqual({ pageCategory: "Creator" });
    expect(mockState.savedPayload?.["_video_templates"]).toEqual([{ id: "tpl-1" }]);
    expect(refreshProfileMock).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("rejects unsafe Snapchat or Facebook links in EditProfileDialog before saving", async () => {
    render(<EditProfileDialog open onOpenChange={vi.fn()} />);

    const snapInput = screen.getByPlaceholderText("https://snapchat.com/add/you");
    fireEvent.change(snapInput, { target: { value: "javascript:alert(1)" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalledWith("Invalid Snapchat link");
    });
    expect(mockState.savedPayload).toBeNull();
  });

  it("merges Settings link updates without wiping X, Website, or profile customization metadata", () => {
    const merged = mergeProfileLinks(
      {
        x: "https://x.com/alice",
        website: "https://alice.dev",
        _customization: { accent_color: "#fe2c55" },
        _backgrounds: { preset: "sunset" },
        _fb_page: { pageCategory: "Artist" },
        _video_templates: [{ id: "t1" }],
      },
      {
        tiktok: "",
        instagram: "",
        youtube: "",
        snapchat: "https://snapchat.com/add/alice",
        facebook: "https://facebook.com/alice",
      },
    );

    expect("links" in merged).toBe(true);
    if (!("links" in merged)) return;
    expect(merged.links["snapchat"]).toBe("https://snapchat.com/add/alice");
    expect(merged.links["facebook"]).toBe("https://facebook.com/alice");
    expect(merged.links["x"]).toBe("https://x.com/alice");
    expect(merged.links["website"]).toBe("https://alice.dev/");
    expect(merged.links["_customization"]).toEqual({ accent_color: "#fe2c55" });
    expect(merged.links["_backgrounds"]).toEqual({ preset: "sunset" });
    expect(merged.links["_fb_page"]).toEqual({ pageCategory: "Artist" });
    expect(merged.links["_video_templates"]).toEqual([{ id: "t1" }]);
  });

  it("shows and copies the user's Coolerup profile link in EditProfileDialog", async () => {
    render(<EditProfileDialog open onOpenChange={vi.fn()} />);

    const profileUrlInput = screen.getByLabelText("Your Coolerup profile link") as HTMLInputElement;
    expect(profileUrlInput.value).toBe("https://coolerup.lovable.app/u/alice");

    fireEvent.click(screen.getByRole("button", { name: /^Copy$/i }));

    await waitFor(() => {
      expect(safeCopyTextMock).toHaveBeenCalledWith("https://coolerup.lovable.app/u/alice");
    });
    expect(toastMocks.success).toHaveBeenCalledWith(
      "Coolerup link copied! Paste it on Facebook or anywhere.",
    );
    expect(screen.getByRole("button", { name: /Copied/i })).toBeTruthy();
  });

  it("lets users add unlimited websites with optional labels and remove entries in EditProfileDialog", async () => {
    const onOpenChange = vi.fn();
    render(<EditProfileDialog open onOpenChange={onOpenChange} />);

    const addBtn = screen.getByRole("button", { name: /Add a website/i });
    fireEvent.click(addBtn);
    fireEvent.click(addBtn);
    fireEvent.click(addBtn);

    fireEvent.change(screen.getByLabelText("Website label"), { target: { value: "Main Site" } });
    fireEvent.change(screen.getByLabelText("Website 2 URL"), {
      target: { value: "shop.alice.dev" },
    });
    fireEvent.change(screen.getByLabelText("Website 2 label"), { target: { value: "Merch" } });
    fireEvent.change(screen.getByLabelText("Website 3 URL"), {
      target: { value: "https://blog.alice.dev" },
    });
    fireEvent.change(screen.getByLabelText("Website 4 URL"), {
      target: { value: "https://remove.me" },
    });
    fireEvent.click(screen.getByLabelText("Remove website 4"));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mockState.savedPayload).not.toBeNull();
    });

    expect(mockState.savedPayload?.["website"]).toBe("https://example.com/");
    expect(mockState.savedPayload?.["website_label"]).toBe("Main Site");
    expect(mockState.savedPayload?.["websites"]).toEqual([
      { url: "https://shop.alice.dev/", label: "Merch" },
      { url: "https://blog.alice.dev/" },
    ]);
    expect(extractProfileWebsites(mockState.savedPayload)).toEqual([
      { url: "https://example.com/", label: "Main Site" },
      { url: "https://shop.alice.dev/", label: "Merch" },
      { url: "https://blog.alice.dev/", label: "" },
    ]);
    expect(fallbackWebsiteLabel("https://www.etsy.com/shop/alice")).toBe("etsy.com");
  });

  it("rejects invalid extra websites and labels without URLs", async () => {
    render(<EditProfileDialog open onOpenChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /Add a website/i }));
    fireEvent.change(screen.getByLabelText("Website 2 URL"), {
      target: { value: "javascript:alert(1)" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalledWith("Invalid Website 2 link");
    });
    expect(mockState.savedPayload).toBeNull();

    const missingUrlRes = mergeProfileLinks({}, {}, [{ url: "", label: "Orphan Label" }]);
    expect(missingUrlRes).toEqual({ error: "Enter a URL for Website 1" });
  });

  it("renders Snapchat and Facebook fields plus copyable Coolerup link and unlimited websites in Settings and profile page", () => {
    const settingsTsx = read("src/routes/settings.tsx");
    expect(settingsTsx).toContain("https://snapchat.com/add/yourname");
    expect(settingsTsx).toContain("https://facebook.com/yourname");
    expect(settingsTsx).toContain("mergeProfileLinks");
    expect(settingsTsx).toContain("settings:snapchat");
    expect(settingsTsx).toContain("settings:facebook");
    expect(settingsTsx).toContain("settings:websites");
    expect(settingsTsx).toContain("Add a website");
    expect(settingsTsx).toContain("profileShareUrl(auth.handle)");
    expect(settingsTsx).toContain("safeCopyText(coolerupProfileUrl)");

    const profileTsx = read("src/routes/u.$username.tsx");
    expect(profileTsx).toContain("LINK_FIELDS.flatMap");
    expect(profileTsx).toContain("extractProfileWebsites");
    expect(profileTsx).toContain("normalizeLink");
    expect(profileTsx).toContain("profileShareUrl(targetHandle)");
    expect(profileTsx).toContain("copyProfileLink");
    expect(profileTsx).toContain("Copy link");
  });
});
