import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { clearAgeVerificationCache, useAgeVerification } from "@/lib/ageVerification";
import { getRequestCountry } from "@/lib/accountRegion.functions";

export type CountryTestMode = "off" | "us" | "uk" | "everywhere";

export const COUNTRY_TEST_OWNER_HANDLE = "drewmclawhorn3";

export const COUNTRY_TEST_OPTIONS: ReadonlyArray<{
  value: CountryTestMode;
  label: string;
}> = [
  { value: "us", label: "US" },
  { value: "uk", label: "UK" },
  { value: "everywhere", label: "Everywhere" },
  { value: "off", label: "Off" },
];

export const COUNTRY_TEST_MODE_EVENT = "coolerup:country-test-mode";

const ID_GATE_CACHE_PREFIX = "coolerup:id-gate-open:";

function normalizeHandle(handle: string | null | undefined): string {
  return (handle ?? "").trim().replace(/^@+/, "").toLowerCase();
}

export function normalizeCountryTestMode(value: unknown): CountryTestMode {
  const clean = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (clean === "us" || clean === "uk" || clean === "everywhere") return clean;
  return "off";
}

/**
 * Only the verified owner admin account (@drewmclawhorn3 with a DB admin role)
 * may use or see Country Test Mode. Normal users and other admins are never affected.
 */
export function isCountryTestOwner(auth: {
  userId?: string | null | undefined;
  handle?: string | null | undefined;
  username?: string | null | undefined;
  isAdmin?: boolean | undefined;
}): boolean {
  if (!auth.userId || !auth.isAdmin) return false;
  return (
    normalizeHandle(auth.handle) === COUNTRY_TEST_OWNER_HANDLE ||
    normalizeHandle(auth.username) === COUNTRY_TEST_OWNER_HANDLE
  );
}

/** Country code simulated for the owner when test mode overrides their real IP. */
export function effectiveCountryCodeForTestMode(mode: CountryTestMode): string | null {
  if (mode === "uk") return "GB";
  if (mode === "us") return "US";
  return null;
}

/** Banner copy shown at the top of the app while Test Mode is active. */
export function countryTestBannerText(mode: CountryTestMode): string | null {
  if (mode === "uk") return "Testing as UK";
  if (mode === "us") return "Testing as US";
  if (mode === "everywhere") return "Testing as Everywhere";
  return null;
}

type UntypedRpc = (
  fn: string,
  params?: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message?: string } | null }>;

function rpc(): UntypedRpc {
  return supabase.rpc.bind(supabase) as unknown as UntypedRpc;
}

let cachedMode: CountryTestMode | null = null;

export function clearCountryTestModeCache(): void {
  cachedMode = null;
}

function clearRegionCaches(userId?: string | null): void {
  clearAgeVerificationCache();
  if (typeof window !== "undefined" && userId) {
    try {
      window.localStorage.removeItem(`${ID_GATE_CACHE_PREFIX}${userId}`);
    } catch {
      /* ignore */
    }
  }
}

export function emitCountryTestMode(mode: CountryTestMode): void {
  cachedMode = mode;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<CountryTestMode>(COUNTRY_TEST_MODE_EVENT, { detail: mode }),
    );
  }
}

/** Reads the caller's current country test mode ("off" for everyone except @drewmclawhorn3). */
export async function fetchMyCountryTestMode(): Promise<CountryTestMode> {
  try {
    const { data, error } = await rpc()("my_country_test_mode");
    if (error) return "off";
    const mode = normalizeCountryTestMode(data);
    cachedMode = mode;
    return mode;
  } catch {
    return "off";
  }
}

/** Saves the owner's Test As Country override in Postgres and refreshes local caches. */
export async function setOwnerCountryTestMode(
  mode: CountryTestMode,
  userId?: string | null,
): Promise<{ ok: true; mode: CountryTestMode } | { ok: false; error: string }> {
  const clean = normalizeCountryTestMode(mode);
  try {
    const { data, error } = await rpc()("set_owner_country_test_mode", { _mode: clean });
    if (error) {
      return { ok: false, error: error.message || "Couldn't update country test mode" };
    }
    const saved = normalizeCountryTestMode(data ?? clean);
    clearRegionCaches(userId);
    emitCountryTestMode(saved);
    return { ok: true, mode: saved };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Couldn't update country test mode",
    };
  }
}

/** Reactive hook for the small red top banner and Admin > Features panel. */
export function useCountryTestMode() {
  const auth = useAuth();
  const allowed = isCountryTestOwner({
    userId: auth.user?.id,
    handle: auth.handle,
    username: auth.onboarding?.username,
    isAdmin: auth.isAdmin,
  });
  const [mode, setMode] = useState<CountryTestMode>(() =>
    allowed && cachedMode ? cachedMode : "off",
  );
  const [loading, setLoading] = useState(allowed);

  useEffect(() => {
    if (!allowed) {
      cachedMode = null;
      setMode("off");
      setLoading(false);
      return;
    }

    let alive = true;
    setLoading(true);
    void fetchMyCountryTestMode().then((next) => {
      if (!alive) return;
      setMode(next);
      setLoading(false);
    });

    const onUpdate = (event: Event) => {
      const next = normalizeCountryTestMode((event as CustomEvent<CountryTestMode>).detail);
      setMode(next);
    };
    window.addEventListener(COUNTRY_TEST_MODE_EVENT, onUpdate);
    return () => {
      alive = false;
      window.removeEventListener(COUNTRY_TEST_MODE_EVENT, onUpdate);
    };
  }, [allowed, auth.user?.id]);

  return { allowed, mode, loading };
}

/**
 * Single source of truth for whether the current viewer is in the United Kingdom (GB).
 * Respects @drewmclawhorn3's Country Test Mode (uk -> true, us/everywhere -> false),
 * otherwise uses the DB region for signed-in users or the trusted edge IP country
 * for signed-out visitors. Never flashes `true` while loading.
 */
export function useViewerIsUk(): { ready: boolean; isUk: boolean } {
  const auth = useAuth();
  const countryTest = useCountryTestMode();
  const age = useAgeVerification(Boolean(auth.user));
  const [signedOutState, setSignedOutState] = useState<{ ready: boolean; isUk: boolean }>({
    ready: false,
    isUk: false,
  });

  useEffect(() => {
    if (!auth.ready || auth.user) return;
    let alive = true;
    void getRequestCountry()
      .then((res) => {
        if (alive) setSignedOutState({ ready: true, isUk: res?.isUk === true });
      })
      .catch(() => {
        if (alive) setSignedOutState({ ready: true, isUk: false });
      });
    return () => {
      alive = false;
    };
  }, [auth.ready, auth.user]);

  if (!auth.ready) return { ready: false, isUk: false };

  if (countryTest.allowed) {
    if (countryTest.loading) return { ready: false, isUk: false };
    if (countryTest.mode === "uk") return { ready: true, isUk: true };
    if (countryTest.mode === "us" || countryTest.mode === "everywhere") {
      return { ready: true, isUk: false };
    }
  }

  if (auth.user) {
    if (!age.checked || age.loading) return { ready: false, isUk: false };
    return { ready: true, isUk: age.idRequired };
  }

  return signedOutState;
}
