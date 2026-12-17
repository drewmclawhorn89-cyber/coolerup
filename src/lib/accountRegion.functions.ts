import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  effectiveCountryCodeForTestMode,
  normalizeCountryTestMode,
  type CountryTestMode,
} from "./countryTestMode";
import { requiresAccountId, trustedRequestCountry } from "./accountRegion";

export type AccountRegionSyncResult = {
  idRequired: boolean;
  country: string | null;
  testMode: CountryTestMode;
};

/** Auth-optional edge country lookup for signed-out UK-only UI checks. */
export const getRequestCountry = createServerFn({ method: "GET" }).handler(async () => {
  const request = getRequest() as Request & { cf?: unknown };
  const country = trustedRequestCountry(request);
  return { country, isUk: requiresAccountId(country) };
});

/** No country argument: only the hosting edge may establish the caller's region. */
export const syncAccountRegion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccountRegionSyncResult> => {
    const request = getRequest() as Request & { cf?: unknown };
    const realCountry = trustedRequestCountry(request);
    let regionUpserted = false;
    if (realCountry) {
      try {
        const { hasServerSupabase, supabaseAdmin } =
          await import("@/integrations/supabase/client.server");
        const dbClient = (hasServerSupabase()
          ? supabaseAdmin
          : context.supabase) as unknown as typeof supabaseAdmin;
        const { error } = await dbClient.from("account_access_regions").upsert({
          user_id: context.userId,
          country_code: realCountry,
          checked_at: new Date().toISOString(),
        });
        regionUpserted = !error;
      } catch {
        regionUpserted = false;
      }
    }

    let testMode: CountryTestMode = "off";
    try {
      const rpc = context.supabase.rpc.bind(context.supabase) as unknown as (
        fn: string,
      ) => Promise<{ data: unknown; error: unknown }>;
      const { data: modeData, error: modeError } = await rpc("my_country_test_mode");
      if (!modeError) testMode = normalizeCountryTestMode(modeData);
    } catch {
      testMode = "off";
    }

    if (testMode !== "off") {
      const overrideCountry = effectiveCountryCodeForTestMode(testMode);
      return {
        idRequired: requiresAccountId(overrideCountry),
        country: overrideCountry,
        testMode,
      };
    }

    // If this request came with an authoritative edge country and the DB write
    // failed, trust the live edge country instead of reading a stale DB row.
    if (realCountry && !regionUpserted) {
      return {
        idRequired: requiresAccountId(realCountry),
        country: realCountry,
        testMode: "off",
      };
    }

    const { data, error } = await context.supabase.rpc("account_id_required", {
      _uid: context.userId,
    });
    return {
      idRequired: error ? requiresAccountId(realCountry) : data === true,
      country: realCountry,
      testMode: "off",
    };
  });
