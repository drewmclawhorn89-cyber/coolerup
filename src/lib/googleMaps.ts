export type MapPosition = { lat: number; lng: number };

export const GOOGLE_MAPS_ATTRIBUTION_ID = "gmp_mcp_codeassist_v1_aistudio" as const;
export const GOOGLE_MAPS_MAP_ID = "DEMO_MAP_ID" as const;
export const GMP_QUOTA_EXCEEDED_EVENT = "gmp-quota-exceeded" as const;

export function getGoogleMapsApiKey(): string {
  const raw = import.meta.env["VITE_GOOGLE_MAPS_API_KEY"] as string | undefined;
  return typeof raw === "string" ? raw.trim() : "";
}

export function isGoogleMapsQuotaError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === "object" && error !== null) {
    const record = error as { status?: unknown; code?: unknown; message?: unknown };
    if (record.status === 429 || record.code === 429) return true;
    const statusText = String(record.status ?? "").toUpperCase();
    const codeText = String(record.code ?? "").toUpperCase();
    if (
      statusText === "RESOURCE_EXHAUSTED" ||
      statusText === "OVER_QUERY_LIMIT" ||
      codeText === "RESOURCE_EXHAUSTED" ||
      codeText === "OVER_QUERY_LIMIT"
    ) {
      return true;
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("OverQuotaMapError") ||
    message.includes("QuotaExceededError") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes("OVER_QUERY_LIMIT") ||
    /\b429\b/.test(message)
  );
}

export function dispatchGoogleMapsQuotaExceeded(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(GMP_QUOTA_EXCEEDED_EVENT));
}
