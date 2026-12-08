export type MembershipEnvironment = "sandbox" | "live";

/** Active environment for creator memberships (Stripe-free). */
export function membershipEnvironment(): MembershipEnvironment {
  return "live";
}

export function paidMembershipActive(
  status: string,
  paidUntil: string | null,
  now = Date.now(),
): boolean {
  return (
    ["active", "past_due", "canceled"].includes(status) &&
    paidUntil !== null &&
    Date.parse(paidUntil) > now
  );
}
