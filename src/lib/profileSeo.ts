export type PublicProfileSummary = {
  handle: string;
  display_name: string | null;
  bio: string | null;
};

/** Use the sitemap's public visibility requirements for search previews too. */
export function publicProfileQuery<
  T extends {
    eq: (column: string, value: string | boolean) => T;
  },
>(query: T, handle: string): T {
  return query
    .eq("handle", handle)
    .eq("onboarding_complete", true)
    .eq("is_private", false)
    .eq("hidden", false)
    .eq("is_banned", false);
}

export function profileSearchHead(username: string, profile: PublicProfileSummary | null) {
  const handle = profile?.handle ?? username;
  const url = `https://coolerup.lovable.app/u/${encodeURIComponent(handle)}`;
  const title = profile?.display_name
    ? `${profile.display_name} (@${handle}) — Coolerup`
    : `@${handle} — Coolerup`;
  const description = profile?.bio?.trim() || `Watch videos and discover @${handle} on Coolerup.`;
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "profile" },
      { property: "og:url", content: url },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: profile ? "index, follow" : "noindex, follow" },
    ],
    links: [{ rel: "canonical", href: url }],
  };
}
