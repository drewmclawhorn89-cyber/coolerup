import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  GMP_QUOTA_EXCEEDED_EVENT,
  GOOGLE_MAPS_ATTRIBUTION_ID,
  GOOGLE_MAPS_MAP_ID,
  isGoogleMapsQuotaError,
} from "@/lib/googleMaps";
import { installGoogleMapsQuotaGuard } from "@/lib/mapsQuotaGuard";

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("Google Maps Platform integration & quota defense", () => {
  it("uses required AI Studio usage attribution ID and DEMO_MAP_ID", () => {
    expect(GOOGLE_MAPS_ATTRIBUTION_ID).toBe("gmp_mcp_codeassist_v1_aistudio");
    expect(GOOGLE_MAPS_MAP_ID).toBe("DEMO_MAP_ID");
  });

  it("detects quota errors cleanly without false positives", () => {
    expect(isGoogleMapsQuotaError({ status: 429 })).toBe(true);
    expect(isGoogleMapsQuotaError({ status: "RESOURCE_EXHAUSTED" })).toBe(true);
    expect(isGoogleMapsQuotaError({ code: "OVER_QUERY_LIMIT" })).toBe(true);
    expect(isGoogleMapsQuotaError(new Error("OverQuotaMapError"))).toBe(true);
    expect(isGoogleMapsQuotaError(new Error("QuotaExceededError"))).toBe(true);

    expect(isGoogleMapsQuotaError(new Error("ZERO_RESULTS"))).toBe(false);
    expect(isGoogleMapsQuotaError({ status: 404 })).toBe(false);
    expect(isGoogleMapsQuotaError(null)).toBe(false);
  });

  it("installs Tier 1 browser quota listeners and dispatches gmp-quota-exceeded", () => {
    installGoogleMapsQuotaGuard();
    const handler = vi.fn();
    window.addEventListener(GMP_QUOTA_EXCEEDED_EVENT, handler);

    const win = window as Window & { gm_authFailure?: () => void };
    win.gm_authFailure?.();
    expect(handler).toHaveBeenCalledTimes(1);

    const orig = vi.spyOn(console, "error");
    console.error("Google Maps JavaScript API error: OverQuotaMapError");
    expect(handler).toHaveBeenCalledTimes(2);

    console.error("Unrelated benign warning");
    expect(handler).toHaveBeenCalledTimes(2);

    orig.mockRestore();
    window.removeEventListener(GMP_QUOTA_EXCEEDED_EVENT, handler);
  });

  it("uses @vis.gl/react-google-maps with AdvancedMarker, Places API (New), and attribution", () => {
    const liveMap = read("src/components/LiveMap.tsx");
    expect(liveMap).toContain("@vis.gl/react-google-maps");
    expect(liveMap).toContain("APIProvider");
    expect(liveMap).toContain("AdvancedMarker");
    expect(liveMap).toContain("internalUsageAttributionIds={[GOOGLE_MAPS_ATTRIBUTION_ID]}");
    expect(liveMap).toContain("mapId={GOOGLE_MAPS_MAP_ID}");
    expect(liveMap).not.toContain("new maps.Marker");
    expect(liveMap).not.toContain("PlacesService");
    expect(liveMap).not.toContain("DirectionsService");

    const autocompleteHook = read("src/hooks/usePlaceAutocomplete.ts");
    expect(autocompleteHook).toContain("AutocompleteSuggestion.fetchAutocompleteSuggestions");
    expect(autocompleteHook).toContain("AutocompleteSessionToken");

    const rootRoute = read("src/routes/__root.tsx");
    expect(rootRoute).toContain("GoogleMapsQuotaBanner");
    expect(rootRoute).toContain("installGoogleMapsQuotaGuard");
    expect(rootRoute).toContain("utm_campaign=gmp_mcp_codeassist_v1_aistudio");
  });
});
