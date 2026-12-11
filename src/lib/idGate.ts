import type { AgeVerificationStatus } from "./ageVerification";

/**
 * UK account access. Accounts outside the UK do not need the account ID check.
 * Every UK account, new or old, must have an ID approved by
 * an admin before it can do anything. Signed-out visitors keep browsing, and
 * admins and labeled bots are exempt. Sign-up itself stays reachable through
 * `isIdGateOpenPath`, never by treating an unfinished account as approved.
 */
export type AccountAccess = "open" | "checking" | "submit" | "pending" | "rejected";

export function accountAccess(input: {
  signedIn: boolean;
  checked: boolean;
  exempt: boolean;
  status: AgeVerificationStatus;
  idRequired?: boolean;
}): AccountAccess {
  if (!input.signedIn) return "open";
  if (!input.checked) return "checking";
  if (input.idRequired === false) return "open";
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
