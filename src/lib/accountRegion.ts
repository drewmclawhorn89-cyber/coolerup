/** Only edge-provided metadata counts; headers, locale and ID country are editable. */
export function trustedRequestCountry(request: { cf?: unknown }): string | null {
  const cf = request.cf;
  if (!cf || typeof cf !== "object" || !("country" in cf)) return null;
  const value = cf.country;
  if (typeof value !== "string") return null;
  const country = value.toUpperCase();
  return /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : null;
}

export function requiresUkAccountId(country: string | null): boolean {
  return country === null || country === "GB";
}