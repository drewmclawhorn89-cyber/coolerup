import { describe, expect, it } from "vitest";
import { accountAccess, isIdGateOpenPath } from "@/lib/idGate";

const account = { signedIn: true, checked: true, exempt: false } as const;

describe("UK-only 16+ account ID lock", () => {
  it("locks a UK account without ID approval", () => {
    expect(accountAccess({ ...account, status: "none", idRequired: true })).toBe("submit");
  });
  it("locks a UK account that never sent an ID", () => {
    expect(accountAccess({ ...account, status: "none", idRequired: true })).toBe("submit");
  });
  it("does not lock an account when location is unavailable", () => {
    expect(accountAccess({ ...account, status: "none" })).toBe("open");
  });
  it("never locks an account outside the UK", () => {
    expect(accountAccess({ ...account, status: "none", idRequired: false })).toBe("open");
  });
  it("never locks a non-UK account even after a rejection", () => {
    expect(accountAccess({ ...account, status: "rejected", idRequired: false })).toBe("open");
  });
  it("stays locked while the owner has not approved a UK ID yet", () => {
    expect(accountAccess({ ...account, status: "pending", idRequired: true })).toBe("pending");
  });
  it("stays locked after a rejection until a new UK ID is sent", () => {
    expect(accountAccess({ ...account, status: "rejected", idRequired: true })).toBe("rejected");
  });
  it("opens only once the UK ID is approved", () => {
    expect(accountAccess({ ...account, status: "approved", idRequired: true })).toBe("open");
  });
  it("never shows the app before the answer arrives", () => {
    expect(accountAccess({ ...account, checked: false, status: "none" })).toBe("checking");
  });
  it("does not unlock anything before the answer arrives, even outside the UK", () => {
    expect(accountAccess({ ...account, checked: false, status: "none", idRequired: false })).toBe(
      "checking",
    );
  });
  it("keeps the owner and labeled bots out of the lock", () => {
    expect(accountAccess({ ...account, exempt: true, status: "none", idRequired: true })).toBe(
      "open",
    );
  });
  it("leaves signed-out visitors browsing", () => {
    expect(accountAccess({ ...account, signedIn: false, status: "none" })).toBe("open");
  });
  it("keeps only sign-up reachable while locked", () => {
    expect(isIdGateOpenPath("/onboarding")).toBe(true);
    expect(isIdGateOpenPath("/")).toBe(false);
    expect(isIdGateOpenPath("/messages")).toBe(false);
    expect(isIdGateOpenPath("/settings")).toBe(false);
  });
});
