import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { toastMock } = vi.hoisted(() => ({
  toastMock: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: toastMock,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    or: () => chain,
    order: () => chain,
    range: () => Promise.resolve({ data: [], error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
  };
  return {
    supabase: {
      from: () => chain,
      rpc: vi.fn().mockResolvedValue({
        data: { ok: true, allowed: true, likes_received: 25_000, required_likes: 20_000 },
        error: null,
      }),
      channel: () => ({
        on: () => ({ on: () => ({ subscribe: () => ({}) }) }),
        subscribe: () => ({}),
        send: vi.fn(),
      }),
      removeChannel: vi.fn(),
    },
  };
});

vi.mock("@/hooks/useAuth", () => ({
  openAuthDialog: vi.fn(),
}));

vi.mock("@/lib/liveDirectory", () => ({
  useLiveDirectory: () => ({ hosts: [], channel: { current: null } }),
}));

vi.mock("@/lib/liveMods", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/liveMods")>();
  return {
    ...actual,
    useLiveModeration: () => ({
      mods: [],
      mutes: [],
      commentsOff: false,
      pinned: null,
      loading: false,
      refresh: vi.fn(),
      setPinned: vi.fn(),
      setCommentsOffLocal: vi.fn(),
    }),
  };
});

vi.mock("@/lib/liveJoin", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/liveJoin")>();
  return {
    ...actual,
    useJoinRequests: () => ({ pending: [], guests: [], refresh: vi.fn() }),
    useMyJoinRequest: () => ({ status: "none", request: vi.fn(), refresh: vi.fn() }),
  };
});

vi.mock("@/lib/coins", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/coins")>();
  return {
    ...actual,
    useCoins: () => ({ balance: 0, setBalance: vi.fn(), refresh: vi.fn() }),
  };
});

vi.mock("@/lib/christmas", () => ({
  useChristmasMode: () => true,
}));

vi.mock("@/lib/network", () => ({
  isLiteMode: () => false,
  useNetwork: () => ({ online: true }),
}));

vi.mock("@/components/GiftAnimation", () => ({ GiftAnimation: () => null }));
vi.mock("@/components/LiveGiftPanel", () => ({ LiveGiftPanel: () => null }));
vi.mock("@/components/LiveCoinSheet", () => ({ LiveCoinSheet: () => null }));
vi.mock("@/components/CoinVenmoSheet", () => ({ CoinVenmoSheet: () => null }));
vi.mock("@/components/LiveModPanel", () => ({ LiveModPanel: () => null }));
vi.mock("@/components/GifPicker", () => ({ GifPicker: () => null }));
vi.mock("@/components/LiveJoinRequest", () => ({
  LiveJoinBanner: () => null,
  LiveJoinRequestSheet: () => null,
}));
vi.mock("@/components/LiveMultiGuest", () => ({ LiveMultiGuest: () => null }));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div>{children}</div> : null,
  DialogContent: ({
    children,
    className,
    overlayClassName,
    hideClose,
    ...rest
  }: {
    children: ReactNode;
    className?: string;
    overlayClassName?: string;
    hideClose?: boolean;
  }) => (
    <div
      data-overlay-class={overlayClassName}
      data-hide-close={String(Boolean(hideClose))}
      className={className}
      {...rest}
    >
      {children}
    </div>
  ),
  DialogTitle: ({ children, className }: { children: ReactNode; className?: string }) => (
    <h2 className={className}>{children}</h2>
  ),
  DialogDescription: ({ children, className }: { children: ReactNode; className?: string }) => (
    <p className={className}>{children}</p>
  ),
}));

import { LiveStreamDialog } from "@/components/LiveStreamDialog";
import { MusicPlayer } from "@/components/MusicPlayer";
import { cn } from "@/lib/utils";

describe("+ Plus Button create sheet layout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.removeAttribute("data-create-sheet-open");
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            {
              id: "t1",
              title:
                "A Very Long Song Title That Should Truncate With Ellipsis Instead Of Clipping",
              is_streamable: true,
              user: { name: "Very Long Artist Name On Coolerup" },
              artwork: { "150x150": "https://example.com/art.jpg" },
            },
          ],
        }),
      }),
    );
  });

  it("uses full-width non-100vw bottom sheet above Christmas banner with drag handle and working X close button", async () => {
    const onOpenChange = vi.fn();

    const { unmount } = render(
      <LiveStreamDialog
        open
        onOpenChange={onOpenChange}
        userId="user-1"
        username="drew"
        onRecord={vi.fn()}
        onPhoto={vi.fn()}
        onUpload={vi.fn()}
      />,
    );

    expect(document.body.getAttribute("data-create-sheet-open")).toBe("true");
    await screen.findByText(/Very Long Song Title/i);

    const sheet = screen.getByTestId("create-sheet");
    const cls = sheet.className;

    expect(cls).not.toContain("100vw");
    expect(cls).not.toContain("w-screen");
    expect(cls).toContain("w-full");
    expect(cls).toContain("max-w-full");
    expect(cls).toContain("left-0");
    expect(cls).toContain("right-0");
    expect(cls).toContain("bottom-0");
    expect(cls).toContain("box-border");
    expect(cls).toContain("px-4");
    expect(cls).toContain("overflow-x-hidden");
    expect(cls).toContain("overflow-y-auto");
    expect(cls).toContain("max-h-[85dvh]");
    expect(cls).toContain("z-[100]");
    expect(cls).toContain("bg-black");
    expect(cls).toContain("text-white");
    expect(cls).toContain("rounded-t-[24px]");
    expect(sheet.getAttribute("data-overlay-class")).toContain("z-[99]");
    expect(sheet.getAttribute("data-hide-close")).toBe("true");

    expect(screen.getByTestId("create-sheet-handle")).toBeTruthy();

    const closeBtn = screen.getByTestId("create-sheet-close");
    fireEvent.click(closeBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    unmount();
    expect(document.body.getAttribute("data-create-sheet-open")).toBeNull();
  });

  it("resolves cn() overrides cleanly against DialogContent base classes", async () => {
    const sheet = render(
      <LiveStreamDialog
        open
        onOpenChange={vi.fn()}
        userId="user-1"
        username="drew"
        onRecord={vi.fn()}
        onPhoto={vi.fn()}
        onUpload={vi.fn()}
      />,
    );
    await screen.findByText(/Very Long Song Title/i);
    const sheetClass = screen.getByTestId("create-sheet").className;
    const merged = cn(
      "fixed left-[50%] top-[50%] z-50 grid max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 overflow-y-auto rounded-xl border bg-background p-6 shadow-lg duration-200 sm:w-full sm:rounded-lg",
      sheetClass,
    );
    expect(merged).not.toContain("left-[50%]");
    expect(merged).not.toContain("top-[50%]");
    expect(merged).not.toContain("z-50");
    expect(merged).not.toContain("max-w-lg");
    expect(merged).not.toContain("translate-x-[-50%]");
    expect(merged).not.toContain("translate-y-[-50%]");
    expect(merged).not.toContain("bg-background");
    expect(merged).not.toContain("sm:rounded-lg");
    expect(merged).not.toContain("p-6");
    expect(merged).toContain("z-[100]");
    expect(merged).toContain("bg-black");
    expect(merged).toContain("rounded-t-[24px]");
    sheet.unmount();
  });

  it("aligns Go live, Record a video, Take a photo, and Upload a video rows identically", async () => {
    render(
      <LiveStreamDialog
        open
        onOpenChange={vi.fn()}
        userId="user-1"
        username="drew"
        onRecord={vi.fn()}
        onPhoto={vi.fn()}
        onUpload={vi.fn()}
      />,
    );
    await screen.findByText(/Very Long Song Title/i);

    const rows = [
      screen.getByTestId("go-live-menu-button"),
      screen.getByTestId("record-video-menu-button"),
      screen.getByTestId("take-photo-menu-button"),
      screen.getByTestId("upload-video-menu-button"),
    ];

    for (const row of rows) {
      expect(row.className).toContain("box-border");
      expect(row.className).toContain("flex");
      expect(row.className).toContain("items-center");
      expect(row.className).toContain("gap-3");
      expect(row.className).toContain("px-4");
      expect(row.className).toContain("py-[14px]");
      expect(row.className).toContain("w-full");
      expect(row.className).toContain("min-w-0");
    }

    const icons = screen.getAllByTestId("create-sheet-row-icon");
    expect(icons).toHaveLength(4);
    for (const icon of icons) {
      expect(icon.className).toContain("w-[52px]");
      expect(icon.className).toContain("h-[52px]");
      expect(icon.className).toContain("min-w-[52px]");
      expect(icon.className).toContain("rounded-2xl");
      expect(icon.className).toContain("items-center");
      expect(icon.className).toContain("justify-center");
    }

    const goLiveTitle = screen.getByText("Go live");
    expect(goLiveTitle.className).toContain("text-[17px]");
    expect(goLiveTitle.className).toContain("font-semibold");
    expect(goLiveTitle.className).toContain("truncate");

    const recordSub = screen.getByText("Capture a short moment");
    expect(recordSub.className).toContain("text-[14px]");
    expect(recordSub.className).toContain("truncate");
  });

  it("renders Music card with wrapping pills and 48x48 song rows with ellipsis", () => {
    const player = {
      tracks: [
        {
          id: "1",
          title: "Extremely Long Track Title For Narrow Mobile Viewport Testing",
          artist: "Extremely Long Artist Name For Testing Truncation",
          art: "https://example.com/art.jpg",
          url: "https://example.com/1.mp3",
        },
      ],
      index: 0,
      playing: false,
      time: 0,
      duration: 0,
      loading: false,
      error: "",
      mode: "songs" as const,
      search: vi.fn(),
      play: vi.fn(),
      loadSounds: vi.fn(),
      ensureLoaded: vi.fn(),
      toggle: vi.fn(),
      next: vi.fn(),
      prev: vi.fn(),
      seek: vi.fn(),
    };

    render(<MusicPlayer player={player} open />);

    const card = screen.getByTestId("create-sheet-music-card");
    expect(card.className).toContain("w-full");
    expect(card.className).toContain("px-4");
    expect(card.className).toContain("py-3");
    expect(card.className).toContain("box-border");

    const pills = screen.getByTestId("music-pills-row");
    expect(pills.className).toContain("flex");
    expect(pills.className).toContain("flex-wrap");
    expect(pills.className).toContain("gap-2");
    expect(pills.className).toContain("overflow-x-hidden");

    const songRow = screen.getByTestId("music-track-row");
    expect(songRow.className).toContain("flex");
    expect(songRow.className).toContain("w-full");
    expect(songRow.className).toContain("min-w-0");

    const img = songRow.querySelector("img");
    expect(img?.className).toContain("w-12");
    expect(img?.className).toContain("h-12");
    expect(img?.className).toContain("min-w-[48px]");

    const title = screen.getByText("Extremely Long Track Title For Narrow Mobile Viewport Testing");
    expect(title.className).toContain("truncate");
    const artist = screen.getByText("Extremely Long Artist Name For Testing Truncation");
    expect(artist.className).toContain("truncate");
  });

  it("enforces body padding 0 and overflow-x hidden in styles.css when create sheet is open", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    expect(css).toContain('body[data-create-sheet-open="true"]');
    expect(css).toContain("padding: 0 !important");
    expect(css).toContain("overflow-x: hidden !important");
  });
});
