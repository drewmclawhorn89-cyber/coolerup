import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isDatingSchemaMissingError,
  matchesDatingPreference,
  validateDatingProfileInput,
} from "@/lib/dating";

const datingMocks = vi.hoisted(() => ({
  profile: {
    user_id: "me-1",
    handle: "drew",
    display_name: "Drew",
    age: 26,
    gender: "Man",
    interested_in: "Women" as const,
    city: "Charlotte",
    bio: "Building Coolerup",
    looking_for: "Long-term partner",
    height: "5'11",
    job_title: "Creator",
    school: "",
    interests: ["Music", "Travel"],
    prompts: [{ question: "My ideal Sunday looks like...", answer: "Coffee and a drive" }],
    photos: ["https://cdn.example/drew.jpg"],
    paused: false,
  },
  candidate: {
    user_id: "cand-1",
    handle: "taylor",
    display_name: "Taylor",
    age: 25,
    gender: "Woman",
    interested_in: "Men" as const,
    city: "Raleigh",
    bio: "Coffee + concerts",
    looking_for: "Long-term partner",
    height: "5'6",
    job_title: "Designer",
    school: "UNC",
    interests: ["Concerts", "Coffee"],
    prompts: [{ question: "The way to win me over is...", answer: "Make me laugh" }],
    photos: ["https://cdn.example/taylor.jpg"],
    paused: false,
  },
  recordDatingSwipe: vi.fn(),
  fetchLikesYou: vi.fn(),
  fetchDatingMatches: vi.fn(),
  fetchMySecretCrushes: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "me-1" },
    handle: "drew",
    name: "Drew",
    avatar: null,
    signIn: vi.fn(),
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
    }),
    removeChannel: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/lib/search", () => ({
  searchUsers: vi.fn().mockResolvedValue([]),
  suggestedUsers: vi
    .fn()
    .mockResolvedValue([
      { id: "cand-2", handle: "jordan", display_name: "Jordan", avatar_url: null },
    ]),
}));

vi.mock("@/lib/dating", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dating")>();
  return {
    ...actual,
    fetchMyDatingProfile: vi.fn().mockImplementation(async () => datingMocks.profile),
    fetchDatingDiscovery: vi.fn().mockImplementation(async () => [datingMocks.candidate]),
    fetchFindPeopleDirectory: vi.fn().mockImplementation(async () => [
      {
        user_id: datingMocks.candidate.user_id,
        handle: datingMocks.candidate.handle,
        display_name: datingMocks.candidate.display_name,
        avatar_url: datingMocks.candidate.photos[0] ?? null,
        cover_url: null,
        cover_hidden: false,
        datingProfile: datingMocks.candidate,
      },
      {
        user_id: "cand-2",
        handle: "jordan",
        display_name: "Jordan",
        avatar_url: null,
        cover_url: null,
        cover_hidden: false,
        datingProfile: null,
      },
    ]),
    fetchLikesYou: datingMocks.fetchLikesYou,
    fetchDatingMatches: datingMocks.fetchDatingMatches,
    fetchMySecretCrushes: datingMocks.fetchMySecretCrushes,
    recordDatingSwipe: datingMocks.recordDatingSwipe,
    fetchDatingMessages: vi.fn().mockResolvedValue([]),
  };
});

import { DatingPanel } from "@/components/DatingPanel";

describe("Coolerup Dating helpers & top tab integration", () => {
  it("enforces 18+ age validation and preference matching", () => {
    expect(validateDatingProfileInput({ display_name: "Alex", age: 17 }).ok).toBe(false);
    expect(validateDatingProfileInput({ display_name: " ", age: 24 }).ok).toBe(false);
    expect(validateDatingProfileInput({ display_name: "Alex", age: 24 }).ok).toBe(true);

    expect(
      matchesDatingPreference(
        { age: 25, gender: "Woman", paused: false },
        { interestedIn: "Women", minAge: 21, maxAge: 30 },
      ),
    ).toBe(true);
    expect(
      matchesDatingPreference(
        { age: 25, gender: "Man", paused: false },
        { interestedIn: "Women", minAge: 21, maxAge: 30 },
      ),
    ).toBe(false);
    expect(
      matchesDatingPreference(
        { age: 25, gender: "Woman", paused: true },
        { interestedIn: "Everyone" },
      ),
    ).toBe(false);

    expect(
      isDatingSchemaMissingError({
        code: "PGRST205",
        message: "Could not find the table 'public.dating_profiles' in the schema cache",
      }),
    ).toBe(true);
    expect(isDatingSchemaMissingError({ code: "23505", message: "duplicate key" })).toBe(false);
  });

  it("wires Dating into the top tab bar and ?feed=dating route handler", () => {
    const indexTsx = readFileSync(resolve(process.cwd(), "src/routes/index.tsx"), "utf8");
    expect(indexTsx).toContain('key: "dating"');
    expect(indexTsx).toContain('label: "Dating"');
    expect(indexTsx).toContain('wantedFeed === "dating"');
    expect(indexTsx).toContain("<DatingPanel />");

    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261303000000_dating.sql"),
      "utf8",
    );
    expect(sql).toContain("create table if not exists public.dating_profiles");
    expect(sql).toContain("record_dating_swipe");
    expect(sql).toContain("'dating-photos'");
  });
});

describe("DatingPanel UI flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    datingMocks.fetchLikesYou.mockResolvedValue([]);
    datingMocks.fetchDatingMatches.mockResolvedValue([]);
    datingMocks.fetchMySecretCrushes.mockResolvedValue([]);
  });

  it("renders candidate card in For You and shows It's a Match modal on mutual like", async () => {
    datingMocks.recordDatingSwipe.mockResolvedValueOnce({
      ok: true,
      matched: true,
      matchId: "match-1",
    });

    render(<DatingPanel />);

    await waitFor(() => expect(screen.getByTestId("dating-candidate-card")).toBeInTheDocument());
    expect(screen.getByText("Taylor, 25")).toBeInTheDocument();
    expect(screen.getByText("Make me laugh")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Like" }));

    await waitFor(() => expect(screen.getByTestId("dating-match-modal")).toBeInTheDocument());
    expect(screen.getByText("It's a Match!")).toBeInTheDocument();
  });

  it("switches across Find People, Liked You, Matches, Secret Crush, and Profile tabs", async () => {
    render(<DatingPanel />);
    await waitFor(() => expect(screen.getByTestId("dating-candidate-card")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /^Find People/ }));
    expect(screen.getByTestId("dating-find-people")).toBeInTheDocument();
    expect(screen.getByTestId("find-person-card-taylor")).toBeInTheDocument();
    expect(screen.getByTestId("find-person-card-jordan")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Liked You" }));
    expect(screen.getByTestId("dating-liked-you")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Matches" }));
    expect(screen.getByTestId("dating-matches-list")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Secret Crush" }));
    expect(screen.getByTestId("dating-secret-crush")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Profile" }));
    expect(screen.getByTestId("dating-profile-form")).toBeInTheDocument();
  });
});
