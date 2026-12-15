import type { AgeVerificationStatus } from "./ageVerification";

/**
 * UK-only 16+ account access.
 *
 * The account ID check applies in the United Kingdom only. A caller confirmed
 * in GB must have an ID approved by an admin before the app unlocks. A caller
 * confirmed outside the UK — or whose location cannot be established — is not
 * asked for it at all and keeps using the app.
 *
 * Signed-out visitors keep browsing, and admins and labeled bots are exempt.
 * Sign-up itself stays reachable through `isIdGateOpenPath`, never by treating
 * an unfinished account as approved.
 *
 * The 18+ ADULT check is separate and worldwide; it is not decided here.
 */
export type AccountAccess = "open" | "checking" | "submit" | "pending" | "rejected";

export function accountAccess(input: {
  signedIn: boolean;
  checked: boolean;
  exempt: boolean;
  status: AgeVerificationStatus;
  /** False when the 16+ check does not apply (outside the UK). */
  idRequired?: boolean;
}): AccountAccess {
  if (!input.signedIn) return "open";
  if (!input.checked) return "checking";
  // Outside the UK — or when location cannot be established — the 16+ account
  // check does not apply, so nothing is locked.
  if (input.idRequired !== true) return "open";
  if (input.exempt || input.status === "approved") return "open";
  if (input.status === "pending") return "pending";
  if (input.status === "rejected") return "rejected";
  return "submit";
}

/** Routes that must stay reachable while an account is locked. */
export function isIdGateOpenPath(pathname: string): boolean {
  return (
    pathname === "/onboarding" ||
    pathname.startsWith("/onboarding/") ||
    pathname.startsWith("/lovable/") ||
    pathname.startsWith("/auth/")
  );
}
