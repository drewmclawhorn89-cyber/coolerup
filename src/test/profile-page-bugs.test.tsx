import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { eqFilters, rangeCalls, mockState, navigateMock, resolveStoryUrlMock, fetchHighlightsMock } =
  vi.hoisted(() => ({
    eqFilters: [] as { table: string; column: string; value: unknown }[],
    rangeCalls: [] as { from: number; to: number }[],
    mockState: {
      rows: [] as Record<string, unknown>[],
      errorOnPrivateFilter: false,
    },
    navigateMock: vi.fn(),
    resolveStoryUrlMock: vi.fn(),
    fetchHighlightsMock: vi.fn(),
  }));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "user-1" },
    handle: "alice",
    name: "Alice",
    profile: {
      id: "user-1",
      handle: "alice",
      display_name: "Alice",
      bio: "Hello",
      avatar_url: null,
      links: {},
      show_liked: true,
    },
  }),
  refreshProfile: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { id: "user-1" } } }),
    },
    storage: {
      from: () => ({
        createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: null } }),
        upload: vi.fn().mockResolvedValue({ error: null }),
      }),
    },
    from: (table: string) => {
      let sawIsPrivateFilter = false;
      let sawIsPrivateValue: unknown = undefined;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test double
      const chain: any = {
        select: () => chain,
        or: () => chain,
        is: () => chain,
        order: () => chain,
        eq(column: string, value: unknown) {
          eqFilters.push({ table, column, value });
          if (column === "is_private") {
            sawIsPrivateFilter = true;
            sawIsPrivateValue = value;
          }
          return chain;
        },
        range(from: number, to: number) {
          rangeCalls.push({ from, to });
          if (mockState.errorOnPrivateFilter && sawIsPrivateFilter) {
            return Promise.resolve({
              data: null,
              error: { message: 'column "is_private" does not exist' },
            });
          }
          const slice = mockState.rows
            .filter((row) => {
              if (!sawIsPrivateFilter) return true;
              return Boolean(row["is_private"]) === Boolean(sawIsPrivateValue);
            })
            .slice(from, to + 1);
          return Promise.resolve({ data: slice, error: null });
        },
      };
      return chain;
    },
  },
}));

vi.mock("@/lib/storyHighlights", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storyHighlights")>();
  return {
    ...actual,
    fetchProfileHighlights: fetchHighlightsMock,
  };
});

vi.mock("@/lib/stories", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/stories")>();
  return {
    ...actual,
    resolveStoryUrl: resolveStoryUrlMock,
  };
});

import { fetchProfileVideosPage } from "@/lib/profile";
import { HighlightsRow } from "@/components/HighlightsRow";
import { OnlineStatusSubtitle } from "@/components/OnlineStatusBadge";
import { EditProfileDialog } from "@/components/EditProfileDialog";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("Profile page bug regressions", () => {
  beforeEach(() => {
    eqFilters.length = 0;
    rangeCalls.length = 0;
    mockState.rows = [];
    mockState.errorOnPrivateFilter = false;
    vi.clearAllMocks();
  });

  it("filters public profile videos in SQL, returns rawCount, and falls back when is_private is absent", async () => {
    const mixed = Array.from({ length: 14 }, (_, i) => ({
      id: `vid-${i}`,
      username: "drew",
      user_id: "user-1",
      is_private: i % 2 === 1,
    }));
    mockState.rows = mixed;

    const page1 = await fetchProfileVideosPage("drew", 0, 5, "user-1", "public");
    expect(eqFilters).toContainEqual({
      table: "videos",
      column: "is_private",
      value: false,
    });
    expect(page1.rows).toHaveLength(5);
    expect(page1.rows.every((r) => r.is_private !== true)).toBe(true);
    expect(page1.rawCount).toBe(5);
    expect(page1.hasMore).toBe(true);

    // Falls back gracefully when un-migrated DB rejects `is_private`.
    mockState.errorOnPrivateFilter = true;
    const fallback = await fetchProfileVideosPage("drew", 0, 4, "user-1", "public");
    expect(rangeCalls.at(-1)).toEqual({ from: 0, to: 3 });
    expect(fallback.rawCount).toBe(4);
    expect(fallback.rows.every((r) => r.is_private !== true)).toBe(true);
  });

  it("renders HighlightsRow with custom theme textColor and graceful fallback on broken cover media", async () => {
    fetchHighlightsMock.mockResolvedValue([
      {
        id: "hl-1",
        title: "Trips",
        cover_url: "stories:broken.jpg",
        items: [{ id: "item-1", media_type: "image", media_url: "stories:broken.jpg" }],
      },
    ]);
    resolveStoryUrlMock.mockResolvedValue("");

    render(<HighlightsRow username="alice" isOwn textColor="#112233" />);

    const newLabel = await screen.findByText("New");
    expect(newLabel.getAttribute("style")).toContain("rgb(17, 34, 51)");

    const title = await screen.findByText("Trips");
    expect(title.getAttribute("style")).toContain("rgb(17, 34, 51)");
    await waitFor(() => {
      expect(document.querySelectorAll("img")).toHaveLength(0);
    });
  });

  it("applies custom textColor to OnlineStatusSubtitle for both active and offline states", () => {
    const { rerender } = render(
      <OnlineStatusSubtitle
        status={{ visible: true, isOnline: true, statusText: null }}
        textColor="#102030"
      />,
    );
    expect(screen.getByTestId("online-status-label").getAttribute("style")).toContain(
      "rgb(16, 32, 48)",
    );

    rerender(
      <OnlineStatusSubtitle
        status={{ visible: true, isOnline: false, statusText: "Active 5m ago" }}
        textColor="#102030"
      />,
    );
    expect(screen.getByTestId("last-active-text").getAttribute("style")).toContain(
      "rgb(16, 32, 48)",
    );
  });

  it("revokes temporary avatar preview object URLs in EditProfileDialog when replaced and closed", async () => {
    const createSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:preview-1")
      .mockReturnValueOnce("blob:preview-2");
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    try {
      const { rerender, unmount } = render(<EditProfileDialog open onOpenChange={vi.fn()} />);

      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      const f1 = new File(["a"], "one.png", { type: "image/png" });
      const f2 = new File(["b"], "two.png", { type: "image/png" });

      fireEvent.change(input, { target: { files: [f1] } });
      expect(createSpy).toHaveBeenCalledTimes(1);

      fireEvent.change(input, { target: { files: [f2] } });
      expect(revokeSpy).toHaveBeenCalledWith("blob:preview-1");

      rerender(<EditProfileDialog open={false} onOpenChange={vi.fn()} />);
      expect(revokeSpy).toHaveBeenCalledWith("blob:preview-2");

      unmount();
    } finally {
      createSpy.mockRestore();
      revokeSpy.mockRestore();
    }
  });

  it("keeps u.$username.tsx keyed per profile, fixes mobile tab truncation, raw cursor pagination, and PaidShelfCard thumbnails", () => {
    const profileSrc = read("src/routes/u.$username.tsx");

    // Cross-profile state isolation via lowercase username key.
    expect(profileSrc).toContain(
      "<ProfileView key={username.toLowerCase()} username={username} />",
    );

    // Raw DB offset tracking + bounded retry prevents stuck grid & infinite spinner.
    expect(profileSrc).toContain("nextOffsetRef");
    expect(profileSrc).toContain("loadNonEmptyBatch");
    expect(profileSrc).toContain("countsReloadKey");
    expect(profileSrc).toContain("tabReloadKey");

    // Mobile Members tab compact padding & tracking to avoid "Memb..." truncation.
    expect(profileSrc).toContain("px-0 py-1 text-foreground");
    expect(profileSrc).toContain("tracking-[-0.04em] tabular-nums sm:text-xs");

    // PaidShelfCard resolves thumbnailUrl, renders image previews, and uses #t=0.5 + Film fallback.
    expect(profileSrc).toContain("resolveVideoUrl(item.thumbnailUrl)");
    expect(profileSrc).toContain('const imgUrl = thumbSrc || (videoIsImage ? src : "");');
    expect(profileSrc).toContain(
      'const videoSrc = src ? (src.includes("#") ? src : `${src}#t=0.5`) : "";',
    );
  });
});
