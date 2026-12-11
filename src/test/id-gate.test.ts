import { describe, expect, it } from "vitest";
import { accountAccess, isIdGateOpenPath } from "@/lib/idGate";

const account = { signedIn: true, checked: true, exempt: false } as const;

describe("worldwide accounts need an approved ID before using the app", () => {
  it("locks non-UK accounts even with a stale country exemption", () => {
    expect(accountAccess({ ...account, status: "none", idRequired: false })).toBe("submit");
  });
  it("locks UK accounts without ID approval", () => {
    expect(accountAccess({ ...account, status: "none", idRequired: true })).toBe("submit");
  });
  it("locks an existing account that never sent an ID", () => {
    expect(accountAccess({ ...account, status: "none" })).toBe("submit");
  });
  it("stays locked while the owner has not approved it yet", () => {
    expect(accountAccess({ ...account, status: "pending" })).toBe("pending");
  });
  it("stays locked after a rejection until a new ID is sent", () => {
    expect(accountAccess({ ...account, status: "rejected" })).toBe("rejected");
  });
  it("opens only once the ID is approved", () => {
    expect(accountAccess({ ...account, status: "approved" })).toBe("open");
  });
  it("never shows the app before the answer arrives", () => {
    expect(accountAccess({ ...account, checked: false, status: "none" })).toBe("checking");
  });
  it("keeps the owner and labeled bots out of the lock", () => {
    expect(accountAccess({ ...account, exempt: true, status: "none" })).toBe("open");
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
