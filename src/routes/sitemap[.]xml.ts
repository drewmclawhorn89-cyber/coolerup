import { createFileRoute } from "@tanstack/react-router";
import { getRouterInstance } from "@tanstack/react-start";
import { resolveSupabaseUrl } from "@/integrations/supabase/project";
import { firestoreRestRunPublicQuery } from "@/integrations/supabase/firestoreRest";
import {
  isSitemapRouteIncluded,
  sitemapPathForLocation,
  sitemapStaticPaths,
  sitemapXML,
  type SitemapEntry,
} from "@/lib/sitemap";
import { getNewestUpdate } from "@/lib/appUpdates";

const BASE_URL = "https://coolerloop.app";
const PAGE_SIZE = 1000;

async function publicClient() {
  const { createClient } = await import("@supabase/supabase-js");
  const key =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  const url = resolveSupabaseUrl(process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"]);
  if (!key || !url) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        // Opaque sb_ keys are not JWTs; send apikey without the default bearer.
        if (key.startsWith("sb_") && headers.get("Authorization") === "Bearer " + key) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
}

export const Route = createFileRoute("/sitemap.xml")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async () => {
        const router = await getRouterInstance();
        const latestReleaseDate = getNewestUpdate().releasedAt;
        const entries: SitemapEntry[] = sitemapStaticPaths(router).map((path) =>
          path === "/" || path === "/about" || path === "/updates"
            ? { path, lastmod: latestReleaseDate }
            : { path },
        );
        const supabase = await publicClient();

        if (supabase) {
          try {
            const profileRoute = "/u/$username";
            if (isSitemapRouteIncluded(router.routesById[profileRoute])) {
              for (let offset = 0; ;) {
                const { data, error } = await supabase
                  .from("profiles")
                  .select("id, handle, avatar_url")
                  .not("handle", "is", null)
                  .eq("onboarding_complete", true)
                  .eq("is_private", false)
                  .eq("hidden", false)
                  .eq("is_banned", false)
                  .order("id")
                  .range(offset, offset + PAGE_SIZE - 1);
                if (error || !data) break;
                if (data.length === 0) break;
                for (const row of data) {
                  if (!row.handle) continue;
                  const location = router.buildLocation({
                    to: "/u/$username",
                    params: { username: row.handle },
                    search: () => ({}),
                    hash: "",
                  });
                  const path = sitemapPathForLocation(router, location, profileRoute);
                  if (path)
                    entries.push({ path, ...(row.avatar_url ? { images: [row.avatar_url] } : {}) });
                }
                offset += data.length;
              }
            }

            const watchRoute = "/watch/$id";
            if (isSitemapRouteIncluded(router.routesById[watchRoute])) {
              for (let offset = 0; ;) {
                // Private videos have no public watch page, so they stay out of the
                // sitemap. If the privacy migration hasn't run yet the column is
                // missing; the query is retried without it rather than failing.
                const build = (withPrivacy: boolean) => {
                  let query = supabase
                    .from("full_videos")
                    .select("id, title, description, thumbnail_url, duration, created_at")
                    .eq("status", "ready")
                    .eq("hidden", false)
                    .eq("is_paid", false)
                    .eq("is_mature", false);
                  if (withPrivacy) query = query.eq("is_private", false);
                  return query.order("id").range(offset, offset + PAGE_SIZE - 1);
                };
                let { data, error } = await build(true);
                if (error && /is_private/i.test(error.message ?? ""))
                  ({ data, error } = await build(false));
                if (error) break;
                data = data ?? [];
                if (data.length === 0) break;
                for (const row of data) {
                  const location = router.buildLocation({
                    to: "/watch/$id",
                    params: { id: row.id },
                    search: () => ({}),
                    hash: "",
                  });
                  const path = sitemapPathForLocation(router, location, watchRoute);
                  if (!path) continue;
                  entries.push({
                    path,
                    ...(row.thumbnail_url
                      ? {
                          video: {
                            title: row.title ?? "Coolerup video",
                            description: row.description ?? "",
                            thumbnailUrl: row.thumbnail_url,
                            playerUrl: new URL(path, BASE_URL).href,
                            ...(row.duration ? { durationSeconds: row.duration } : {}),
                            ...(row.created_at ? { publishedAt: row.created_at } : {}),
                          },
                        }
                      : {}),
                  });
                }
                offset += data.length;
              }
            }
          } catch {
            // Fall back to static sitemap entries if the database is unreachable.
          }
        } else {
          try {
            const profileRoute = "/u/$username";
            if (isSitemapRouteIncluded(router.routesById[profileRoute])) {
              const profiles = await firestoreRestRunPublicQuery(
                "profiles",
                [
                  { field: "is_public", value: true },
                  { field: "is_private", value: false },
                  { field: "onboarding_complete", value: true },
                ],
                500,
              );
              for (const row of profiles) {
                const handle = typeof row["handle"] === "string" ? row["handle"] : "";
                if (!handle) continue;
                const avatarUrl = typeof row["avatar_url"] === "string" ? row["avatar_url"] : "";
                const location = router.buildLocation({
                  to: "/u/$username",
                  params: { username: handle },
                  search: () => ({}),
                  hash: "",
                });
                const path = sitemapPathForLocation(router, location, profileRoute);
                if (path) entries.push({ path, ...(avatarUrl ? { images: [avatarUrl] } : {}) });
              }
            }

            const watchRoute = "/watch/$id";
            if (isSitemapRouteIncluded(router.routesById[watchRoute])) {
              const fullVideos = await firestoreRestRunPublicQuery(
                "full_videos",
                [
                  { field: "is_private", value: false },
                  { field: "hidden", value: false },
                  { field: "is_paid", value: false },
                  { field: "is_mature", value: false },
                ],
                500,
              );
              for (const row of fullVideos) {
                const vid = typeof row["id"] === "string" ? row["id"] : "";
                if (!vid) continue;
                const location = router.buildLocation({
                  to: "/watch/$id",
                  params: { id: vid },
                  search: () => ({}),
                  hash: "",
                });
                const path = sitemapPathForLocation(router, location, watchRoute);
                if (!path) continue;
                const thumb = typeof row["thumbnail_url"] === "string" ? row["thumbnail_url"] : "";
                const duration = Number(row["duration_seconds"] ?? 0);
                const createdAt = typeof row["created_at"] === "string" ? row["created_at"] : "";
                entries.push({
                  path,
                  ...(thumb
                    ? {
                        video: {
                          title: String(row["title"] ?? "Coolerup video"),
                          description: String(row["description"] ?? ""),
                          thumbnailUrl: thumb,
                          playerUrl: new URL(path, BASE_URL).href,
                          ...(duration > 0 ? { durationSeconds: duration } : {}),
                          ...(createdAt ? { publishedAt: createdAt } : {}),
                        },
                      }
                    : {}),
                });
              }
            }
          } catch {
            // Fall back to static sitemap entries if Firestore is unreachable.
          }
        }

        if (entries.length === 0) {
          return new Response("No pages are included in this sitemap.", {
            status: 404,
            headers: { "Cache-Control": "no-store" },
          });
        }
        return new Response(sitemapXML(BASE_URL, entries), {
          headers: { "Content-Type": "application/xml", "Cache-Control": "public, max-age=3600" },
        });
      },
    },
  },
});
