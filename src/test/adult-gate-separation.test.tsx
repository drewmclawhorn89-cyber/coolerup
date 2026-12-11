import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const state = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "user-1" },
    onboarding: { birthday: "1990-01-01" },
  }),
}));

vi.mock("@/lib/ageVerification", () => ({
  useAgeVerification: () => state.value,
  AGE_DOB_MISSING_MESSAGE: "Add your date of birth in Settings first",
  AGE_VERIFY_PENDING_MESSAGE: "Your ID is being reviewed.",
  AGE_VERIFY_REJECTED_MESSAGE: "Your ID check was rejected.",
  AGE_VERIFY_REQUIRED_MESSAGE: "Verify your ID to watch 18+ videos",
}));

import { useDatingAgeGate, useMatureGate } from "@/lib/matureVideos";

/**
 * The 18+ surfaces must read the ADULT approval only. A 16+ account approval
 * opens the app; it must never unlock 18+ videos or Dating.
 */

const verification = (overrides: Record<string, unknown>) => ({
  status: "none",
  accountStatus: "none",
  adultStatus: "none",
  approved: false,
  idApproved: false,
  pending: false,
  rejected: false,
  adultPending: false,
  adultRejected: false,
  exempt: false,
  loading: false,
  checked: true,
  refresh: vi.fn(),
  verification: { isAdult: false },
  ...overrides,
});

describe("18+ videos", () => {
  it("stay locked for an approved 16+ account with no adult check", () => {
    state.value = verification({ status: "approved", idApproved: true });
    const { result } = renderHook(() => useMatureGate({ is_mature: true }));
    expect(result.current.allowed).toBe(false);
    expect(result.current.reason).toBe("unverified");
    expect(result.current.needsVerification).toBe(true);
  });

  it("unlock only with the separate adult approval", () => {
    state.value = verification({
      status: "approved",
      idApproved: true,
      adultStatus: "approved",
      approved: true,
      verification: { isAdult: true },
    });
    const { result } = renderHook(() => useMatureGate({ is_mature: true }));
    expect(result.current.allowed).toBe(true);
    expect(result.current.reason).toBe("ok");
  });

  it("wait for the adult review even when the account is approved", () => {
    state.value = verification({
      status: "approved",
      idApproved: true,
      adultStatus: "pending",
      adultPending: true,
    });
    const { result } = renderHook(() => useMatureGate({ is_mature: true }));
    expect(result.current.allowed).toBe(false);
    expect(result.current.reason).toBe("pending");
  });
});

describe("Dating", () => {
  it("stays locked for an approved 16+ account with no adult check", () => {
    state.value = verification({ status: "approved", idApproved: true });
    const { result } = renderHook(() => useDatingAgeGate());
    expect(result.current.allowed).toBe(false);
    expect(result.current.reason).toBe("unverified");
  });

  it("unlocks only with the separate adult approval", () => {
    state.value = verification({
      adultStatus: "approved",
      approved: true,
      verification: { isAdult: true },
    });
    const { result } = renderHook(() => useDatingAgeGate());
    expect(result.current.allowed).toBe(true);
    expect(result.current.reason).toBe("ok");
  });
});
