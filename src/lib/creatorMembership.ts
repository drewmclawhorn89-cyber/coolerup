export type MembershipEnvironment = "sandbox" | "live";

/**
 * Returns the browser Stripe publishable key (`pk_test_...` or `pk_live_...`)
 * from either `VITE_PAYMENTS_CLIENT_TOKEN` or standard Vite Stripe key aliases.
 */
export function paymentsClientToken(): string {
  const candidates = [
    import.meta.env["VITE_PAYMENTS_CLIENT_TOKEN"],
    import.meta.env["VITE_STRIPE_PUBLISHABLE_KEY"],
    import.meta.env["VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY"],
  ];
  for (const raw of candidates) {
    if (typeof raw === "string" && raw.trim().startsWith("pk_")) {
      return raw.trim();
    }
  }
  return "";
}

export function membershipEnvironment(token = paymentsClientToken()): MembershipEnvironment | null {
  if (token.startsWith("pk_test_")) return "sandbox";
  if (token.startsWith("pk_live_")) return "live";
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
