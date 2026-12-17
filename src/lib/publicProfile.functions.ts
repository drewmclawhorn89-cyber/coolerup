import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { resolveSupabaseUrl } from "@/integrations/supabase/project";
import { firestoreRestRunPublicQuery } from "@/integrations/supabase/firestoreRest";
import { publicProfileQuery, type PublicProfileSummary } from "@/lib/profileSeo";

export const getPublicProfileSummary = createServerFn({ method: "GET" })
  .inputValidator((handle: string) => {
    const clean = typeof handle === "string" ? handle.trim() : "";
    if (!clean || clean.length > 100) throw new Error("Invalid username");
    return clean;
  })
  .handler(async ({ data }): Promise<PublicProfileSummary | null> => {
    const key =
      process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
    const url = resolveSupabaseUrl(process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"]);
    if (!key || !url) {
      try {
        const cleanHandle = data.replace(/^@+/, "").trim().toLowerCase();
        const rows = await firestoreRestRunPublicQuery(
          "profiles",
          [
            { field: "is_public", value: true },
            { field: "handle", value: cleanHandle },
          ],
          1,
        );
        const row = rows[0];
        if (
          row &&
          typeof row["handle"] === "string" &&
          row["is_private"] !== true &&
          row["onboarding_complete"] === true
        ) {
          return {
            handle: row["handle"],
            display_name: typeof row["display_name"] === "string" ? row["display_name"] : null,
            bio: typeof row["bio"] === "string" ? row["bio"] : null,
          };
        }
      } catch {
        return null;
      }
      return null;
    }

    try {
      const client = createClient<Database>(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: async (input, init) => {
            const headers = new Headers(init?.headers);
            if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
              headers.delete("Authorization");
            }
            headers.set("apikey", key);
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 4000);
            try {
              return await fetch(input, {
                ...init,
                headers,
                signal: init?.signal ?? controller.signal,
              });
            } finally {
              clearTimeout(timer);
            }
          },
        },
      });
      const result = await publicProfileQuery(
        client.from("profiles").select("handle, display_name, bio"),
        data,
      ).maybeSingle();
      if (result.error) return null;
      const row = result.data;
      return row?.handle
        ? { handle: row.handle, display_name: row.display_name, bio: row.bio }
        : null;
    } catch {
      return null;
    }
  });
