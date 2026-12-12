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
} from "@/lib/countryTestMode";
import { CountryTestBanner } from "@/components/CountryTestBanner";

const state = vi.hoisted(() => ({
  auth: {
    user: { id: "owner-1" } as { id: string } | null,
    handle: "drewmclawhorn3" as string | null,
    isAdmin: true,
  },
  rpc: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => state.auth,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: state.rpc },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));

beforeEach(() => {
  clearCountryTestModeCache();
  state.rpc.mockReset();
  state.auth = { user: { id: "owner-1" }, handle: "drewmclawhorn3", isAdmin: true };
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
    state.auth = { user: { id: "u2" }, handle: "someoneelse", isAdmin: true };
    const { container } = render(<CountryTestBanner />);
    expect(state.rpc).not.toHaveBeenCalled();
    expect(container.textContent).toBe("");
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
