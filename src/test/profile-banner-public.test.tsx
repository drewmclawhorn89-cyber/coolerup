import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: {
      from: () => ({
        getPublicUrl: () => ({ data: { publicUrl: "" } }),
        createSignedUrl: async () => ({ data: { signedUrl: null } }),
      }),
    },
  },
}));

import { ProfileBanner } from "@/components/ProfileBanner";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("profile banner is always public", () => {
  it("shows the default theme banner to visitors when there is no custom cover", () => {
    render(
      <ProfileBanner coverUrl={null} coverHidden={false} alt="Visitor banner" />,
    );
    expect(screen.getByTestId("profile-default-cover")).toBeInTheDocument();
    expect(screen.getByText("Coolerup")).toBeInTheDocument();
  });

  it("shows the default banner instead of a flagged (soft-deleted) cover", () => {
    render(
      <ProfileBanner
        coverUrl="https://cdn.example/flagged.jpg"
        coverHidden={true}
        alt="Flagged banner"
      />,
    );
    expect(screen.queryByAltText("Flagged banner")).not.toBeInTheDocument();
    expect(screen.getByTestId("profile-default-cover")).toBeInTheDocument();
  });

  it("loads search results' banners from the owner's profile columns", () => {
    const search = read("src/lib/search.ts");
    expect(search).toContain("cover_url");
    expect(search).toContain("cover_hidden");
    expect(search).toContain(
      'select("id, handle, display_name, avatar_url, cover_url, cover_hidden")',
    );

    const results = read("src/components/SearchResults.tsx");
    expect(results).toContain("<ProfileBanner");
    expect(results).toContain("testId=\"search-user-banner\"");
  });

  it("shows the requester's banner on Follow Request cards", () => {
    const lib = read("src/lib/privateAccount.ts");
    expect(lib).toContain("cover_url?: string | null");
    expect(lib).toContain(
      'select("id, handle, display_name, avatar_url, cover_url, cover_hidden")',
    );

    const inbox = read("src/routes/index.tsx");
    expect(inbox).toContain("testId=\"follow-request-banner\"");
    expect(inbox).toContain("<ProfileBanner");
  });

  it("makes comment profile pictures open the commenter's profile", () => {
    const comments = read("src/components/Comments.tsx");
    expect(comments).toContain('to="/u/$username"');
    expect(comments).toContain("View @");
  });

  it("keeps the banner above the private-account lock message", () => {
    const profile = read("src/routes/u.$username.tsx");
    const coverIndex = profile.indexOf("<ProfileCover");
    const privateIndex = profile.indexOf("This account is private");
    expect(coverIndex).toBeGreaterThan(-1);
    expect(privateIndex).toBeGreaterThan(-1);
    expect(coverIndex).toBeLessThan(privateIndex);
  });

  it("adds realtime banner sync and public grants in a migration", () => {
    const sql = read("supabase/migrations/20261303000000_profile_banner_public.sql");
    expect(sql).toContain("grant select (cover_url, cover_hidden, cover_deleted_at)");
    expect(sql).toContain("supabase_realtime add table public.profiles");
  });
});
