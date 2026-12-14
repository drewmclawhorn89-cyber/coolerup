import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type MockProfile = {
  id: string;
  handle: string;
  avatar_url: string | null;
};

let mockProfiles: MockProfile[] = [];
let mockMinimalClient = false;

const createSignedUrl = vi.fn(async (path: string) => ({
  data: { signedUrl: `https://cdn.example.com/signed/${path}` },
  error: null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      if (mockMinimalClient) {
        return {
          select: () => ({
            eq: () => Promise.resolve({ data: [], error: null }),
          }),
        };
      }
      if (table !== "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: (col: string, val: string) => ({
            limit: () => ({
              maybeSingle: async () => ({
                data:
                  mockProfiles.find((p) => (col === "id" ? p.id === val : p.handle === val)) ??
                  null,
                error: null,
              }),
            }),
          }),
          ilike: (col: string, val: string) => ({
            limit: () => ({
              maybeSingle: async () => ({
                data:
                  mockProfiles.find(
                    (p) => (col === "id" ? p.id : p.handle).toLowerCase() === val.toLowerCase(),
                  ) ?? null,
                error: null,
              }),
            }),
          }),
        }),
      };
    },
    storage: {
      from: () => ({
        createSignedUrl,
      }),
    },
  },
}));

vi.mock("@/lib/thumbnailCache", () => ({
  useCompressedThumbnail: (rawUrl: string | null | undefined) => rawUrl ?? "",
}));

import { UserAvatar } from "@/components/UserAvatar";
import { clearUserAvatarCache, loadUserAvatar } from "@/lib/userAvatars";

describe("UserAvatar", () => {
  beforeEach(() => {
    clearUserAvatarCache();
    createSignedUrl.mockClear();
    mockMinimalClient = false;
    mockProfiles = [
      {
        id: "user-mgk",
        handle: "mgk",
        avatar_url: "avatars:user-mgk/avatar.jpg",
      },
      {
        id: "user-aria",
        handle: "AriaV",
        avatar_url: "https://cdn.example.com/aria.jpg",
      },
      {
        id: "user-no-photo",
        handle: "nophoto",
        avatar_url: null,
      },
    ];
  });

  it("renders a signed profile picture when looked up by user_id or handle", async () => {
    render(<UserAvatar username="@mgk" userId="user-mgk" />);

    const img = await screen.findByRole("img", { name: "@mgk" });
    expect(img).toHaveAttribute("src", "https://cdn.example.com/signed/user-mgk/avatar.jpg");
    expect(createSignedUrl).toHaveBeenCalledWith("user-mgk/avatar.jpg", 60 * 60 * 6);
  });

  it("resolves handles case-insensitively and falls back to initial on broken image", async () => {
    render(<UserAvatar username="ariav" />);

    const img = await screen.findByRole("img", { name: "@ariav" });
    expect(img).toHaveAttribute("src", "https://cdn.example.com/aria.jpg");

    fireEvent.error(img);
    await waitFor(() => {
      expect(screen.queryByRole("img")).toBeNull();
      expect(screen.getByText("A")).toBeInTheDocument();
    });
  });

  it("shows the initial when the user has no profile picture", async () => {
    const { container } = render(<UserAvatar username="nophoto" userId="user-no-photo" />);

    await waitFor(async () => {
      expect(await loadUserAvatar({ userId: "user-no-photo", username: "nophoto" })).toBeNull();
    });
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.textContent).toBe("N");
  });

  it("fails safely under minimal supabase mocks without maybeSingle", async () => {
    mockMinimalClient = true;
    const { container } = render(<UserAvatar username="mgk" />);

    expect(await loadUserAvatar({ username: "mgk" })).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.textContent).toBe("M");
  });

  it("is wired into the Watch page, Up next cards, Comments, Messages, and Groups", () => {
    const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

    expect(read("src/routes/watch.$id.tsx")).toContain("<UserAvatar");
    expect(read("src/components/FullVideoCard.tsx")).toContain("<UserAvatar");
    expect(read("src/components/Comments.tsx")).toContain("<UserAvatar");
    expect(read("src/routes/messages.tsx")).toContain("<UserAvatar");
    expect(read("src/routes/groups.$groupId.tsx")).toContain("<UserAvatar");
  });
});
