import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: "user-1" } as { id: string } | null,
    handle: "newcreator" as string | null,
    isAdmin: false,
    signIn: vi.fn(),
  },
  followerCount: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => mocks.auth,
}));

vi.mock("@/lib/tiktokLink", () => ({
  coolerupFollowerCount: mocks.followerCount,
}));

import { MusicFollowerGate } from "@/components/MusicFollowerGate";
import { MUSIC_FOLLOWER_REQUIREMENT, useMusicAccess } from "@/lib/musicAccess";

function Harness() {
  const state = useMusicAccess();
  return (
    <div data-testid="state">
      {`${state.loading}|${state.followers}|${state.unlocked}|${state.remaining}|${state.signedIn}`}
    </div>
  );
}

async function readState() {
  await waitFor(() =>
    expect(screen.getByTestId("state").textContent?.startsWith("false|")).toBe(true),
  );
  return screen.getByTestId("state").textContent;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.user = { id: "user-1" };
  mocks.auth.handle = "newcreator";
  mocks.auth.isAdmin = false;
  mocks.followerCount.mockResolvedValue(0);
});

describe("useMusicAccess", () => {
  it("requires exactly 10 followers", () => {
    expect(MUSIC_FOLLOWER_REQUIREMENT).toBe(10);
  });

  it("locks an account with 0 followers", async () => {
    render(<Harness />);
    expect(await readState()).toBe("false|0|false|10|true");
  });

  it("locks an account with 9 followers", async () => {
    mocks.followerCount.mockResolvedValue(9);
    render(<Harness />);
    expect(await readState()).toBe("false|9|false|1|true");
  });

  it("unlocks an account with 10 followers", async () => {
    mocks.followerCount.mockResolvedValue(10);
    render(<Harness />);
    expect(await readState()).toBe("false|10|true|0|true");
  });

  it("unlocks an account with more than 10 followers", async () => {
    mocks.followerCount.mockResolvedValue(42);
    render(<Harness />);
    expect(await readState()).toBe("false|42|true|0|true");
  });

  it("never locks the owner account", async () => {
    mocks.auth.handle = "@DrewMcLawhorn3";
    mocks.followerCount.mockResolvedValue(0);
    render(<Harness />);
    expect(await readState()).toBe("false|0|true|0|true");
  });

  it("never locks an admin account", async () => {
    mocks.auth.isAdmin = true;
    mocks.followerCount.mockResolvedValue(0);
    render(<Harness />);
    expect(await readState()).toBe("false|0|true|0|true");
  });

  it("stays locked when the follower read fails", async () => {
    mocks.followerCount.mockRejectedValue(new Error("network"));
    render(<Harness />);
    expect(await readState()).toBe("false|0|false|10|true");
  });

  it("stays locked for signed-out visitors without reading the count", async () => {
    mocks.auth.user = null;
    mocks.auth.handle = null;
    render(<Harness />);
    expect(await readState()).toBe("false|0|false|10|false");
    expect(mocks.followerCount).not.toHaveBeenCalled();
  });
});

describe("MusicFollowerGate", () => {
  const noop = () => {};

  it("shows the exact requirement copy", () => {
    render(
      <MusicFollowerGate
        followers={4}
        remaining={6}
        signedIn
        onBack={noop}
        onSignIn={noop}
        onViewProfile={noop}
      />,
    );
    expect(screen.getByTestId("music-follower-gate")).toBeTruthy();
    expect(screen.getByText("You need 10 followers to use Music")).toBeTruthy();
    expect(
      screen.getByText(/You have 4 followers — 6 more to unlock the Music tab\./),
    ).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("4");
    expect(screen.getByText("View my profile")).toBeTruthy();
  });

  it("asks signed-out visitors to sign in", () => {
    render(
      <MusicFollowerGate
        followers={0}
        remaining={10}
        signedIn={false}
        onBack={noop}
        onSignIn={noop}
        onViewProfile={noop}
      />,
    );
    expect(
      screen.getByText(/Sign in to check your followers and unlock the Music tab\./),
    ).toBeTruthy();
    expect(screen.getByText("Sign in")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
