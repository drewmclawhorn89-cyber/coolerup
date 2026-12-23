import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mockRequestAccessToken = vi.fn();
const mockInitTokenClient = vi.fn();
const mockRevoke = vi.fn();
let latestTokenCallback: ((res: { access_token?: string; error?: string }) => void) | null = null;
let queuedTokenResponse: { access_token?: string; error?: string } = {
  access_token: "meet-access-token-123",
};

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  Link: ({ to, children, ...props }: { to: string; children: ReactNode; [k: string]: unknown }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

import { MorePanel } from "@/components/MorePanel";
import { GoogleMeetWorkspace } from "@/components/GoogleMeetWorkspace";
import { Route as MeetRoute } from "@/routes/meet";
import {
  extractMeetSpaceId,
  GOOGLE_MEET_SCOPES,
  getCachedMeetAccessToken,
  isSafeGoogleMeetUrl,
  resetGoogleMeetAuthState,
} from "@/lib/googleMeet";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Google Meet integration", () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    latestTokenCallback = null;
    queuedTokenResponse = { access_token: "meet-access-token-123" };
    mockInitTokenClient.mockImplementation(
      (cfg: { callback: (res: { access_token?: string; error?: string }) => void }) => {
        latestTokenCallback = cfg.callback;
        return {
          requestAccessToken: (...args: unknown[]) => {
            mockRequestAccessToken(...args);
            latestTokenCallback?.(queuedTokenResponse);
          },
        };
      },
    );
    Object.defineProperty(window, "google", {
      configurable: true,
      writable: true,
      value: {
        accounts: {
          oauth2: {
            initTokenClient: mockInitTokenClient,
            revoke: mockRevoke,
          },
        },
      },
    });
    resetGoogleMeetAuthState();
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal("fetch", fetchSpy);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("requests the provisioned Google Meet OAuth scopes", () => {
    expect(GOOGLE_MEET_SCOPES).toEqual([
      "https://www.googleapis.com/auth/meetings.space.created",
      "https://www.googleapis.com/auth/meetings.space.readonly",
      "https://www.googleapis.com/auth/meetings.space.settings",
    ]);
  });

  it("normalizes Meet links/codes safely and rejects invalid or non-https URLs", () => {
    expect(extractMeetSpaceId("https://meet.google.com/abc-defg-hij?authuser=1")).toBe(
      "abc-defg-hij",
    );
    expect(extractMeetSpaceId("spaces/xyz-1234-uvw")).toBe("xyz-1234-uvw");
    expect(extractMeetSpaceId("abc-defg-hij")).toBe("abc-defg-hij");
    expect(extractMeetSpaceId("javascript:alert(1)")).toBeNull();
    expect(extractMeetSpaceId("https://example.com/abc-defg-hij")).toBeNull();
    expect(extractMeetSpaceId("")).toBeNull();

    expect(isSafeGoogleMeetUrl("https://meet.google.com/abc-defg-hij")).toBe(true);
    expect(isSafeGoogleMeetUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeGoogleMeetUrl("http://meet.google.com/abc-defg-hij")).toBe(false);
  });

  it("renders Google Sign-In when signed out with zero fake meetings and keeps tokens out of web storage", async () => {
    render(<GoogleMeetWorkspace />);

    const signInButton = await screen.findByRole("button", { name: /Sign in with Google/i });
    expect(signInButton).toBeInTheDocument();
    expect(screen.queryByText(/Conference active/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    queuedTokenResponse = { access_token: "meet-access-token-123" };
    fetchSpy
      .mockResolvedValueOnce(jsonResponse({ sub: "u-1", email: "drew@example.com", name: "Drew" }))
      .mockResolvedValueOnce(jsonResponse({ conferenceRecords: [] }));

    fireEvent.click(signInButton);

    await waitFor(() => {
      expect(screen.getByText("drew@example.com")).toBeInTheDocument();
    });

    const tokenConfig = mockInitTokenClient.mock.calls[0]?.[0] as { scope?: string } | undefined;
    for (const scope of GOOGLE_MEET_SCOPES) {
      expect(tokenConfig?.scope).toContain(scope);
    }
    expect(getCachedMeetAccessToken()).toBe("meet-access-token-123");
    expect(localStorage.getItem("meet-access-token-123")).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain("meet-access-token-123");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("meet-access-token-123");
    expect(await screen.findByText(/No recent Google Meet conferences found/i)).toBeInTheDocument();
  });

  it("requires explicit confirmation dialogs before modifying room settings or ending a conference", async () => {
    queuedTokenResponse = { access_token: "meet-token-live" };

    fetchSpy
      // 1. Google userinfo
      .mockResolvedValueOnce(jsonResponse({ sub: "u-2", email: "host@example.com", name: "Host" }))
      // 2. Initial conference records
      .mockResolvedValueOnce(jsonResponse({ conferenceRecords: [] }))
      // 3. Create Meet space
      .mockResolvedValueOnce(
        jsonResponse({
          name: "spaces/abc-defg-hij",
          meetingCode: "abc-defg-hij",
          meetingUri: "https://meet.google.com/abc-defg-hij",
          config: { accessType: "TRUSTED", entryPointAccess: "ALL" },
          activeConference: { conferenceRecord: "conferenceRecords/conf-1" },
        }),
      )
      // 4. Confirmed PATCH space settings
      .mockResolvedValueOnce(
        jsonResponse({
          name: "spaces/abc-defg-hij",
          meetingCode: "abc-defg-hij",
          meetingUri: "https://meet.google.com/abc-defg-hij",
          config: { accessType: "OPEN", entryPointAccess: "ALL" },
          activeConference: { conferenceRecord: "conferenceRecords/conf-1" },
        }),
      )
      // 5. Confirmed POST :endActiveConference
      .mockResolvedValueOnce(jsonResponse({}))
      // 6. Refresh space after ending conference
      .mockResolvedValueOnce(
        jsonResponse({
          name: "spaces/abc-defg-hij",
          meetingCode: "abc-defg-hij",
          meetingUri: "https://meet.google.com/abc-defg-hij",
          config: { accessType: "OPEN", entryPointAccess: "ALL" },
        }),
      )
      // 7. Refresh conferences list after ending conference
      .mockResolvedValueOnce(jsonResponse({ conferenceRecords: [] }));

    const meetCalls = () =>
      fetchSpy.mock.calls.filter(([url]) => String(url).includes("meet.googleapis.com"));

    render(<GoogleMeetWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: /Sign in with Google/i }));

    const createBtn = await screen.findByRole("button", { name: /Create Google Meet/i });
    fireEvent.click(createBtn);

    expect(await screen.findByText("abc-defg-hij")).toBeInTheDocument();
    const joinLink = screen.getByRole("link", { name: /Join meeting/i });
    expect(joinLink).toHaveAttribute("href", "https://meet.google.com/abc-defg-hij");
    expect(joinLink).toHaveAttribute("target", "_blank");
    expect(joinLink).toHaveAttribute("rel", "noopener noreferrer");

    // Change access setting and click Save — should open confirmation modal without calling PATCH yet
    fireEvent.change(screen.getByLabelText("Access level"), { target: { value: "OPEN" } });
    fireEvent.click(screen.getByRole("button", { name: /Save access settings/i }));

    expect(await screen.findByText(/Confirm room settings update/i)).toBeInTheDocument();
    expect(meetCalls()).toHaveLength(2);

    // Cancel aborts without calling PATCH
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    await waitFor(() => {
      expect(screen.queryByText(/Confirm room settings update/i)).toBeNull();
    });
    expect(meetCalls()).toHaveLength(2);

    // Confirm executes PATCH
    fireEvent.click(screen.getByRole("button", { name: /Save access settings/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Confirm changes/i }));

    await waitFor(() => {
      expect(meetCalls()).toHaveLength(3);
    });
    expect(String(meetCalls()[2]?.[0])).toContain(
      "/spaces/abc-defg-hij?updateMask=config.accessType%2Cconfig.entryPointAccess",
    );
    expect((meetCalls()[2]?.[1] as RequestInit | undefined)?.method).toBe("PATCH");

    // Ending an active conference also requires confirmation modal
    fireEvent.click(screen.getByRole("button", { name: /End active conference/i }));
    expect(await screen.findByText(/End active conference\?/i)).toBeInTheDocument();
    expect(meetCalls()).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: /Confirm end call/i }));
    await waitFor(() => {
      expect(meetCalls()).toHaveLength(6);
    });
    expect(String(meetCalls()[3]?.[0])).toContain("/spaces/abc-defg-hij:endActiveConference");
    expect((meetCalls()[3]?.[1] as RequestInit | undefined)?.method).toBe("POST");
  });

  it("clears the cached token on 401 and transitions back to Google Sign-In", async () => {
    queuedTokenResponse = { access_token: "stale-token" };

    fetchSpy
      .mockResolvedValueOnce(
        jsonResponse({ sub: "u-3", email: "expired@example.com", name: "User" }),
      )
      .mockResolvedValueOnce(jsonResponse({ error: { message: "Unauthorized" } }, 401));

    render(<GoogleMeetWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: /Sign in with Google/i }));

    await waitFor(() => {
      expect(getCachedMeetAccessToken()).toBeNull();
      expect(screen.getByRole("button", { name: /Sign in with Google/i })).toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/session expired/i);
  });

  it("exposes /meet with sitemap enabled and offers Google Meet in MorePanel", () => {
    expect(
      (MeetRoute as unknown as { options: { staticData?: { sitemap?: boolean } } }).options
        .staticData?.sitemap,
    ).toBe(true);

    const onOpenMeet = vi.fn();
    render(<MorePanel onOpenMeet={onOpenMeet} />);
    fireEvent.click(screen.getByRole("button", { name: "Google Meet" }));
    expect(onOpenMeet).toHaveBeenCalledTimes(1);
  });
});
