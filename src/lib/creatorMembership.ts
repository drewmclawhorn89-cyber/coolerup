export type MembershipEnvironment = "sandbox" | "live";
export function membershipEnvironment(): MembershipEnvironment | null {
  const token = import.meta.env["VITE_PAYMENTS_CLIENT_TOKEN"];
  if (token?.startsWith("pk_test_")) return "sandbox";
  if (token?.startsWith("pk_live_")) return "live";
  return null;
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
