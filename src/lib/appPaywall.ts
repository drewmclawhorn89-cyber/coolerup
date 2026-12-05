/** Pages reachable without a subscription: plans, sign-up steps, settings, legal and the admin console. */
const OPEN_PREFIXES = ["/paywall", "/redeem", "/onboarding", "/settings", "/privacy", "/about", "/admin", "/lovable"];

export function appPaywallAllows(opts: { pathname: string; isAdmin: boolean; plan: string | null }): boolean {
  if (opts.isAdmin || opts.plan) return true;
  return OPEN_PREFIXES.some((p) => opts.pathname === p || opts.pathname.startsWith(`${p}/`) || opts.pathname.startsWith(`${p}_`));
}
