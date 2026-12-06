import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { publicProfileQuery, type PublicProfileSummary } from "@/lib/profileSeo";

export const getPublicProfileSummary = createServerFn({ method: "GET" })
  .inputValidator((handle: string) => {
    if (!handle || handle.length > 100) throw new Error("Invalid username");
    return handle;
  })
  .handler(async ({ data }): Promise<PublicProfileSummary | null> => {
    const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
    const url = process.env["SUPABASE_URL"];
    if (!key || !url) throw new Error("Profile service unavailable");
    const client = createClient<Database>(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      } },
    });
    const result = await publicProfileQuery(
      client.from("profiles").select("handle, display_name, bio"), data,
    ).maybeSingle();
    if (result.error) throw new Error("Unable to load public profile");
    const row = result.data;
    return row?.handle ? { handle: row.handle, display_name: row.display_name, bio: row.bio } : null;
  });