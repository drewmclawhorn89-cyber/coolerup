import { resolveStripePublishableKey } from "@/lib/stripePublishableKey";

export type MembershipEnvironment = "sandbox" | "live";

/**
 * Returns the browser Stripe publishable key (`pk_test_...` or `pk_live_...`).
 *
 * Resolution lives in `@/lib/stripePublishableKey` so the membership checkout
 * and Google Pay can never disagree about which key is active.
 */
export function paymentsClientToken(): string {
  return resolveStripePublishableKey();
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
