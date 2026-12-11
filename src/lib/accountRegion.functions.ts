import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requiresUkAccountId, trustedRequestCountry } from "./accountRegion";

/** No country argument: only the hosting edge may establish the caller's region. */
export const syncAccountRegion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const request = getRequest() as Request & { cf?: unknown };
    const country = trustedRequestCountry(request);
    if (country) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin.from("account_access_regions").upsert({
        user_id: context.userId,
        country_code: country,
        checked_at: new Date().toISOString(),
      });
      if (error) throw new Error("Unable to check your account location. Please try again.");
    }
    const { data, error } = await context.supabase.rpc("account_id_required", {
      _uid: context.userId,
    });
    return { idRequired: error ? requiresUkAccountId(country) : data === true };
  });