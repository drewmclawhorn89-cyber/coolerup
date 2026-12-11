/** Only edge-provided metadata counts; headers, locale and ID country are editable. */
export function trustedRequestCountry(request: { cf?: unknown }): string | null {
  const cf = request.cf;
  if (!cf || typeof cf !== "object" || !("country" in cf)) return null;
  const value = cf.country;
  if (typeof value !== "string") return null;
  const country = value.toUpperCase();
  return /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : null;
}

/** The 16+ account ID check applies in the United Kingdom only. */
export const ACCOUNT_ID_COUNTRY = "GB";

/**
 * Whether the 16+ ACCOUNT ID check applies to a caller seen in `country`.
 *
 * UK only: a confirmed GB caller must pass the account check, and everybody
 * else is not asked for it. This mirrors `public.account_id_required()` in
 * `drizzle/migrations/0052_uk_only_16_plus_account_check.sql` and is only used
 * as a fallback when that function cannot be reached.
 *
 * The 18+ ADULT check is not affected by this: it stays worldwide.
 */
export function requiresAccountId(country: string | null): boolean {
  return country === ACCOUNT_ID_COUNTRY;
}