import { createFileRoute, Outlet } from "@tanstack/react-router";

/**
 * Layout for everything under /groups.
 *
 * `groups.tsx` is the parent route for `groups.index.tsx` (/groups) and
 * `groups.$groupId.tsx` (/groups/:groupId), so it must render an <Outlet />.
 */
export const Route = createFileRoute("/groups")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Community \u2014 Coolerup" },
      { name: "description", content: "Discover communities on Coolerup." },
      { property: "og:title", content: "Community \\u2014 Coolerup" },
      { property: "og:description", content: "Discover communities on Coolerup." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: GroupsLayout,
});

function GroupsLayout() {
  return (
    <div className="mx-auto min-h-dvh w-full max-w-[430px] bg-black text-white">
      <Outlet />
    </div>
  );
}
