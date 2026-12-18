// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultFacebookPageAddons,
  extractFacebookPageAddons,
  FACEBOOK_PAGE_ADDONS_KEY,
  hasVisibleFacebookPageAddons,
  sanitizePageHttpUrl,
  saveFacebookPageAddons,
  validateFacebookPageAddons,
} from "@/lib/facebookProfileAddons";
import { FacebookProfileAddonsSection } from "@/components/FacebookProfileAddonsSection";
import { FacebookProfileAddonsDialog } from "@/components/FacebookProfileAddonsDialog";
import { EditProfileDialog } from "@/components/EditProfileDialog";

const navigateMock = vi.fn();
const refreshProfileMock = vi.fn();

const mockState = vi.hoisted(() => ({
  savedLinksPayload: null as Record<string, unknown> | null,
  currentLinks: {
    website: "https://example.com",
    _customization: { accent_color: "#fe2c55" },
    [" _fb_page".trim()]: {
      enabledSections: {
        page_category: true,
        intro: true,
        featured: false,
        hobbies: false,
        life_events: false,
        favorites: false,
        page_action: false,
      },
      pageCategory: "Digital Creator",
      intro: {
        work: "Video Editor",
        education: "",
        livesIn: "Los Angeles, CA",
        hometown: "",
        relationshipStatus: "",
        nickname: "",
      },
    },
  } as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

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
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { links: mockState.currentLinks },
            error: null,
          }),
        }),
      }),
      update: (payload: Record<string, unknown>) => ({
        eq: async () => {
          mockState.savedLinksPayload = (payload["links"] as Record<string, unknown>) ?? null;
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

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("Facebook-style profile page additions", () => {
  beforeEach(() => {
    mockState.savedLinksPayload = null;
    navigateMock.mockReset();
    refreshProfileMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("sanitizes URLs and validates text safety & emails", () => {
    expect(sanitizePageHttpUrl("javascript:alert(1)")).toBe("");
    expect(sanitizePageHttpUrl("data:text/html,hi")).toBe("");
    expect(sanitizePageHttpUrl("creatorstudio.example")).toBe("https://creatorstudio.example/");

    const badHtml = createDefaultFacebookPageAddons();
    badHtml.enabledSections.intro = true;
    badHtml.intro.work = "<script>alert(1)</script>";
    expect(validateFacebookPageAddons(badHtml).valid).toBe(false);

    const badEmail = createDefaultFacebookPageAddons();
    badEmail.enabledSections.page_action = true;
    badEmail.pageAction.contactEmail = "not-an-email";
    expect(validateFacebookPageAddons(badEmail).valid).toBe(false);

    const good = createDefaultFacebookPageAddons();
    good.enabledSections.intro = true;
    good.intro.work = "Director at Studio";
    good.enabledSections.hobbies = true;
    good.hobbies = ["Music", "Music", "Photography"];
    const res = validateFacebookPageAddons(good);
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.data.hobbies).toEqual(["Music", "Photography"]);
    }
  });

  it("saves _fb_page into profiles.links without overwriting existing social or customization keys", async () => {
    const next = createDefaultFacebookPageAddons();
    next.enabledSections.hobbies = true;
    next.hobbies = ["Cooking", "Travel"];

    const res = await saveFacebookPageAddons("user-1", next);
    expect(res.ok).toBe(true);
    expect(mockState.savedLinksPayload?.["website"]).toBe("https://example.com");
    expect(mockState.savedLinksPayload?.["_customization"]).toEqual({ accent_color: "#fe2c55" });
    expect(mockState.savedLinksPayload?.[FACEBOOK_PAGE_ADDONS_KEY]).toBeTruthy();
    expect(refreshProfileMock).toHaveBeenCalled();
  });

  it("renders enabled Facebook sections and hides everything when account is locked private", () => {
    const addons = extractFacebookPageAddons({
      [FACEBOOK_PAGE_ADDONS_KEY]: {
        enabledSections: {
          page_category: true,
          intro: true,
          featured: true,
          hobbies: true,
          life_events: true,
          favorites: true,
          page_action: true,
        },
        pageCategory: "Video Creator",
        intro: {
          work: "Host at Coolerup",
          education: "Film School",
          livesIn: "Austin, TX",
          hometown: "Nashville, TN",
          relationshipStatus: "Married",
          nickname: "Ace",
        },
        hobbies: ["Photography", "Gaming"],
        featured: {
          title: "Season 2 Premiere",
          note: "New episodes every Friday",
          linkLabel: "Watch trailer",
          linkUrl: "https://example.com/trailer",
        },
        lifeEvents: [
          {
            id: "1",
            title: "Launched new channel",
            category: "milestone",
            year: "2026",
            description: "First 100k subscribers",
          },
        ],
        favorites: {
          music: "Indie Rock",
          movies: "Sci-Fi Classics",
          games: "RPGs",
          sports: "Basketball",
        },
        pageAction: {
          location: "Downtown Studio",
          hours: "Mon-Fri 9-5",
          contactEmail: "hello@example.com",
          ctaLabel: "Book session",
          ctaUrl: "https://example.com/book",
        },
      },
    });

    expect(hasVisibleFacebookPageAddons(addons)).toBe(true);

    const { rerender } = render(
      <FacebookProfileAddonsSection
        addons={addons}
        isOwn
        isLockedPrivate={false}
        onEdit={vi.fn()}
      />,
    );

    const section = screen.getByTestId("facebook-page-addons");
    expect(section.textContent).toContain("Video Creator");
    expect(section.textContent).toContain("Host at Coolerup");
    expect(section.textContent).toContain("Austin, TX");
    expect(section.textContent).toContain("Season 2 Premiere");
    expect(section.textContent).toContain("Photography");
    expect(section.textContent).toContain("Launched new channel");
    expect(section.textContent).toContain("Indie Rock");
    expect(section.textContent).toContain("Book session");

    rerender(
      <FacebookProfileAddonsSection
        addons={addons}
        isOwn={false}
        isLockedPrivate
        onEdit={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("facebook-page-addons")).toBeNull();
  });

  it("allows picking hobbies, adding life events, and saving in FacebookProfileAddonsDialog", async () => {
    const onSaved = vi.fn();
    render(
      <FacebookProfileAddonsDialog
        open
        onOpenChange={vi.fn()}
        userId="user-1"
        initialAddons={createDefaultFacebookPageAddons()}
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByText("Hobbies & Interests"));
    fireEvent.click(screen.getByRole("button", { name: "Music" }));
    fireEvent.change(screen.getByPlaceholderText("Add custom hobby"), {
      target: { value: "Skateboarding" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    fireEvent.click(screen.getByText("Life Events"));
    fireEvent.change(screen.getByPlaceholderText("Title (e.g. Started a new job, Graduated)"), {
      target: { value: "Moved to Seattle" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add life event/i }));

    fireEvent.click(screen.getByRole("button", { name: /Save to page/i }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    const saved = onSaved.mock.calls[0]?.[0];
    expect(saved.enabledSections.hobbies).toBe(true);
    expect(saved.hobbies).toEqual(["Music", "Skateboarding"]);
    expect(saved.enabledSections.life_events).toBe(true);
    expect(saved.lifeEvents[0]?.title).toBe("Moved to Seattle");
  });

  it("preserves _fb_page, closes EditProfileDialog when Add to Page is clicked, and opens Add to Your Page cleanly", async () => {
    const onOpenChange = vi.fn();
    render(<EditProfileDialog open onOpenChange={onOpenChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mockState.savedLinksPayload).not.toBeNull();
    });
    expect(mockState.savedLinksPayload?.[FACEBOOK_PAGE_ADDONS_KEY]).toBeTruthy();

    const addBtn = await waitFor(() =>
      screen.getByRole("button", { name: /Add to Page \(Intro, Hobbies, Life events\)/i }),
    );
    fireEvent.click(addBtn);

    expect(onOpenChange).toHaveBeenCalledWith(false);
    const title = await waitFor(() => screen.getByText("Add to Your Page"));
    expect(title).toBeTruthy();

    // Section headers expand and collapse cleanly on click
    const pageCategoryBtn = screen.getByRole("button", { name: /Page Category/i });
    expect(pageCategoryBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(pageCategoryBtn);
    expect(pageCategoryBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(pageCategoryBtn);
    expect(pageCategoryBtn.getAttribute("aria-expanded")).toBe("true");
  });

  it("wires Facebook profile add-ons into u.$username.tsx without showing Add to page or Balance buttons on the profile bar", () => {
    const profileTsx = read("src/routes/u.$username.tsx");
    expect(profileTsx).toContain("FacebookProfileAddonsSection");
    expect(profileTsx).toContain("FacebookProfileAddonsDialog");
    expect(profileTsx).not.toContain("Add to page");
    expect(profileTsx).not.toContain("Balance");
    expect(profileTsx).toContain('isOwn ? "grid-cols-8" : "grid-cols-6"');
  });

  it("keeps EditProfileDialog and Dialog overlay locked and solid so the modal cannot move around", () => {
    const dialogTsx = read("src/components/ui/dialog.tsx");
    expect(dialogTsx).toContain("touch-none overscroll-none");
    expect(dialogTsx).toContain("overflow-x-hidden overflow-y-auto overscroll-contain touch-pan-y");

    const editProfileTsx = read("src/components/EditProfileDialog.tsx");
    expect(editProfileTsx).toContain("overflow-hidden overscroll-none");
    expect(editProfileTsx).toContain("bg-zinc-950");
    expect(editProfileTsx).not.toContain("bg-card");
  });
});
