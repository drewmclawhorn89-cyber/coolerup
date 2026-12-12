// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  COUNTRY_TEST_OPTIONS,
  clearCountryTestModeCache,
  countryTestBannerText,
  effectiveCountryCodeForTestMode,
  isCountryTestOwner,
  useViewerIsUk,
} from "@/lib/countryTestMode";
import { CountryTestBanner } from "@/components/CountryTestBanner";

import { IdGate } from "@/components/IdGate";

const state = vi.hoisted(() => ({
  auth: {
    ready: true,
    user: { id: "owner-1" } as { id: string } | null,
    handle: "drewmclawhorn3" as string | null,
    onboarding: { username: "drewmclawhorn3" as string | null },
    isAdmin: true,
    signOut: vi.fn(),
  },
  pathname: "/",
  rpc: vi.fn(),
  fetchAgeVerification: vi.fn(),
  ageVerification: {
    loading: false,
    checked: true,
    idRequired: false,
  },
  getRequestCountry: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => state.auth,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: state.rpc },
}));

vi.mock("@/lib/ageVerification", () => ({
  clearAgeVerificationCache: vi.fn(),
  fetchAgeVerification: state.fetchAgeVerification,
  useAgeVerification: () => state.ageVerification,
}));

vi.mock("@/lib/accountRegion.functions", () => ({
  getRequestCountry: state.getRequestCountry,
}));

vi.mock("@/components/AgeVerificationDialog", () => ({
  AgeVerificationPanel: () => <div>uk-id-form</div>,
}));

vi.mock("@tanstack/react-router", () => ({
  useRouterState: () => state.pathname,
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));

beforeEach(() => {
  clearCountryTestModeCache();
  state.rpc.mockReset();
  state.fetchAgeVerification.mockReset();
  state.getRequestCountry.mockReset();
  state.getRequestCountry.mockResolvedValue({ country: "US", isUk: false });
  state.ageVerification = {
    loading: false,
    checked: true,
    idRequired: false,
  };
  state.pathname = "/";
  state.auth = {
    ready: true,
    user: { id: "owner-1" },
    handle: "drewmclawhorn3",
    onboarding: { username: "drewmclawhorn3" },
    isAdmin: true,
    signOut: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
});

describe("Country Test Mode helpers", () => {
  it("exposes the single canonical dropdown options US / UK / Everywhere / Off", () => {
    expect(COUNTRY_TEST_OPTIONS.map((o) => o.label)).toEqual(["US", "UK", "Everywhere", "Off"]);
  });

  it("maps modes to effective country codes", () => {
    expect(effectiveCountryCodeForTestMode("uk")).toBe("GB");
    expect(effectiveCountryCodeForTestMode("us")).toBe("US");
    expect(effectiveCountryCodeForTestMode("everywhere")).toBeNull();
    expect(effectiveCountryCodeForTestMode("off")).toBeNull();
  });

  it("grants test mode exclusively to @drewmclawhorn3 with an admin role", () => {
    expect(isCountryTestOwner({ userId: "1", handle: "drewmclawhorn3", isAdmin: true })).toBe(true);
    expect(isCountryTestOwner({ userId: "1", handle: "@DrewMclawhorn3", isAdmin: true })).toBe(
      true,
    );
    expect(isCountryTestOwner({ userId: "1", handle: "drewmclawhorn3", isAdmin: false })).toBe(
      false,
    );
    expect(isCountryTestOwner({ userId: "2", handle: "otheradmin", isAdmin: true })).toBe(false);
    expect(isCountryTestOwner({ userId: null, handle: "drewmclawhorn3", isAdmin: true })).toBe(
      false,
    );
  });

  it("formats banner labels cleanly", () => {
    expect(countryTestBannerText("uk")).toBe("Testing as UK");
    expect(countryTestBannerText("us")).toBe("Testing as US");
    expect(countryTestBannerText("everywhere")).toBe("Testing as Everywhere");
    expect(countryTestBannerText("off")).toBeNull();
  });
});

describe("CountryTestBanner", () => {
  it("shows a small red banner saying Testing as UK when @drewmclawhorn3 enables UK mode", async () => {
    state.rpc.mockResolvedValue({ data: "uk", error: null });
    render(<CountryTestBanner />);
    const status = await screen.findByRole("status");
    expect(status.textContent).toBe("Testing as UK");
    expect(status.innerHTML).toContain("bg-red-600");
  });

  it("shows nothing when test mode is Off", async () => {
    state.rpc.mockResolvedValue({ data: "off", error: null });
    const { container } = render(<CountryTestBanner />);
    await waitFor(() => expect(state.rpc).toHaveBeenCalledWith("my_country_test_mode"));
    expect(container.textContent).toBe("");
  });

  it("never queries RPC or renders a banner for normal users or non-owner admins", () => {
    state.auth = {
      ...state.auth,
      user: { id: "u2" },
      handle: "someoneelse",
      onboarding: { username: "someoneelse" },
      isAdmin: true,
    };
    const { container } = render(<CountryTestBanner />);
    expect(state.rpc).not.toHaveBeenCalled();
    expect(container.textContent).toBe("");
  });
});

describe("UK Test Mode IdGate behavior", () => {
  it("shows the UK 16+ ID lock outside /admin when @drewmclawhorn3 is testing as UK", async () => {
    state.rpc.mockResolvedValue({ data: "uk", error: null });
    state.fetchAgeVerification.mockResolvedValue({
      status: "none",
      documentType: null,
      country: null,
      submittedAt: null,
      reviewedAt: null,
      rejectionReason: null,
      adultStatus: "none",
      adultSubmittedAt: null,
      adultReviewedAt: null,
      adultRejectionReason: null,
      isAdult: false,
      exempt: true,
      idRequired: true,
    });

    render(
      <IdGate>
        <div>main feed</div>
      </IdGate>,
    );

    expect(await screen.findByText("Verify your ID to use Coolerup")).toBeTruthy();
    expect(screen.getByText("UK accounts must confirm they are 16 or older.")).toBeTruthy();
    expect(screen.getByText("Turn off UK Test Mode")).toBeTruthy();
    expect(screen.queryByText("main feed")).toBeNull();
  });

  it("keeps /admin accessible while testing as UK so the owner can switch back", async () => {
    state.pathname = "/admin";
    state.rpc.mockResolvedValue({ data: "uk", error: null });
    state.fetchAgeVerification.mockResolvedValue({
      status: "none",
      documentType: null,
      country: null,
      submittedAt: null,
      reviewedAt: null,
      rejectionReason: null,
      adultStatus: "none",
      adultSubmittedAt: null,
      adultReviewedAt: null,
      adultRejectionReason: null,
      isAdult: false,
      exempt: true,
      idRequired: true,
    });

    render(
      <IdGate>
        <div>admin panel</div>
      </IdGate>,
    );

    await waitFor(() => expect(screen.getByText("admin panel")).toBeTruthy());
  });
});

describe("Admin > Features wiring", () => {
  it("renders a single Features tab with Test As Country dropdown in src/routes/admin.tsx", () => {
    const admin = readFileSync(resolve(process.cwd(), "src/routes/admin.tsx"), "utf8");
    expect(admin).toContain('["features", "Features"]');
    expect(admin).toContain("Test As Country");
    expect(admin).toContain("COUNTRY_TEST_OPTIONS");
  });
});

function ViewerIsUkProbe() {
  const { ready, isUk } = useViewerIsUk();
  return <div data-testid="uk-probe">{`${ready}:${isUk}`}</div>;
}

describe("useViewerIsUk", () => {
  it("treats @drewmclawhorn3 in UK test mode as UK even if real IP is US", async () => {
    state.rpc.mockResolvedValue({ data: "uk", error: null });
    state.ageVerification = { loading: false, checked: true, idRequired: false };
    render(<ViewerIsUkProbe />);
    await waitFor(() => expect(screen.getByTestId("uk-probe").textContent).toBe("true:true"));
  });

  it("treats @drewmclawhorn3 in US or Everywhere test mode as non-UK even if DB idRequired is true", async () => {
    state.rpc.mockResolvedValue({ data: "us", error: null });
    state.ageVerification = { loading: false, checked: true, idRequired: true };
    render(<ViewerIsUkProbe />);
    await waitFor(() => expect(screen.getByTestId("uk-probe").textContent).toBe("true:false"));

    cleanup();
    clearCountryTestModeCache();
    state.rpc.mockResolvedValue({ data: "everywhere", error: null });
    render(<ViewerIsUkProbe />);
    await waitFor(() => expect(screen.getByTestId("uk-probe").textContent).toBe("true:false"));
  });

  it("never flashes isUk=true while signed-in region check is still loading", () => {
    state.auth = {
      ...state.auth,
      user: { id: "u2" },
      handle: "regularuser",
      onboarding: { username: "regularuser" },
      isAdmin: false,
    };
    state.ageVerification = { loading: true, checked: false, idRequired: true };
    render(<ViewerIsUkProbe />);
    expect(screen.getByTestId("uk-probe").textContent).toBe("false:false");
  });

  it("returns true for signed-in UK users and false for signed-in US users", () => {
    state.auth = {
      ...state.auth,
      user: { id: "u2" },
      handle: "ukuser",
      onboarding: { username: "ukuser" },
      isAdmin: false,
    };
    state.ageVerification = { loading: false, checked: true, idRequired: true };
    render(<ViewerIsUkProbe />);
    expect(screen.getByTestId("uk-probe").textContent).toBe("true:true");

    cleanup();
    state.ageVerification = { loading: false, checked: true, idRequired: false };
    render(<ViewerIsUkProbe />);
    expect(screen.getByTestId("uk-probe").textContent).toBe("true:false");
  });

  it("checks edge request country for signed-out visitors (GB -> true, US -> false)", async () => {
    state.auth = {
      ready: true,
      user: null,
      handle: null,
      onboarding: { username: null },
      isAdmin: false,
      signOut: vi.fn(),
    };
    state.getRequestCountry.mockResolvedValue({ country: "GB", isUk: true });
    render(<ViewerIsUkProbe />);
    await waitFor(() => expect(screen.getByTestId("uk-probe").textContent).toBe("true:true"));

    cleanup();
    state.getRequestCountry.mockResolvedValue({ country: "US", isUk: false });
    render(<ViewerIsUkProbe />);
    await waitFor(() => expect(screen.getByTestId("uk-probe").textContent).toBe("true:false"));
  });
});
