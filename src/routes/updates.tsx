import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowUpDown, Calendar, Clock, History, Sparkles, Users } from "lucide-react";
import {
  formatUpdateDate,
  getNewestUpdate,
  getOldestUpdate,
  getUpdatesNewestFirst,
  getUpdatesOldestFirst,
} from "@/lib/appUpdates";
import { buildUpdatesJsonLd, publicUrl } from "@/lib/siteIdentity";
import { fetchPublicSiteStats, onSiteStatsUpdated } from "@/lib/siteStats";
import { getPublicSiteStatsFn } from "@/lib/siteStats.functions";
import type { PublicSiteStats } from "@/lib/siteStats.server";

export const Route = createFileRoute("/updates")({
  staticData: { sitemap: true },
  loader: async () => {
    try {
      return await getPublicSiteStatsFn();
    } catch {
      return null;
    }
  },
  head: ({ loaderData }) => {
    const oldest = getOldestUpdate();
    const newest = getNewestUpdate();
    const active = loaderData?.activeUsersNow ?? 0;
    const total = loaderData?.totalPeopleVisited ?? 0;
    const description = `Coolerup live stats (${active} on the app now, ${total} total visitors) and complete release history from oldest (${formatUpdateDate(oldest.releasedAt)}) to newest (${formatUpdateDate(newest.releasedAt)}).`;

    return {
      meta: [
        { title: "Coolerup Updates & Live Stats — Oldest to Newest" },
        { name: "description", content: description },
        { name: "robots", content: "index, follow, max-image-preview:large" },
        { name: "author", content: "Drew McLawhorn" },
        { property: "og:title", content: "Coolerup Updates & Live Stats" },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { property: "og:url", content: publicUrl("/updates") },
        { property: "article:published_time", content: oldest.releasedAt },
        { property: "article:modified_time", content: newest.releasedAt },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: "Coolerup Updates & Live Stats" },
        { name: "twitter:description", content: description },
      ],
      links: [{ rel: "canonical", href: publicUrl("/updates") }],
    };
  },
  component: UpdatesPage,
});

function UpdatesPage() {
  const initialStats = Route.useLoaderData() as PublicSiteStats | null;
  const [stats, setStats] = useState<PublicSiteStats | null>(initialStats);
  const [order, setOrder] = useState<"newest" | "oldest">("newest");

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void fetchPublicSiteStats().then((next) => {
        if (alive && next) setStats(next);
      });
    };
    refresh();
    const unsubscribe = onSiteStatsUpdated((next) => {
      if (alive) setStats(next);
    });
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      alive = false;
      unsubscribe();
      window.clearInterval(timer);
    };
  }, []);

  const oldest = getOldestUpdate();
  const newest = getNewestUpdate();
  const orderedUpdates = order === "oldest" ? getUpdatesOldestFirst() : getUpdatesNewestFirst();
  const jsonLd = JSON.stringify(buildUpdatesJsonLd(stats));

  const activeNow = stats?.activeUsersNow ?? 0;
  const totalVisited = stats?.totalPeopleVisited ?? 0;
  const registeredAccounts = stats?.registeredAccounts ?? 0;

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <main className="mx-auto w-full max-w-3xl px-4 pb-28 pt-6">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              aria-label="Back to For You"
              className="text-muted-foreground transition hover:text-foreground"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight">
                Coolerup Updates &amp; Live Stats
              </h1>
              <p className="text-xs text-muted-foreground">
                Live visitor activity and full release history from oldest to newest
              </p>
            </div>
          </div>
          <Link
            to="/about"
            className="rounded-xl border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-secondary"
          >
            About
          </Link>
        </header>

        <section
          aria-labelledby="live-audience-heading"
          className="mt-5 rounded-2xl border bg-card p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" />
              <h2 id="live-audience-heading" className="font-display text-base font-bold">
                People on Coolerup
              </h2>
            </div>
            {stats?.measuredAt && (
              <time
                dateTime={stats.measuredAt}
                className="text-[11px] font-medium text-muted-foreground"
              >
                Updated {stats.measuredAt.slice(0, 19).replace("T", " ")} UTC
              </time>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border bg-background/60 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                On the app right now
              </div>
              <p
                data-testid="active-users-count"
                className="mt-1 font-display text-2xl font-bold tabular-nums text-foreground"
              >
                {activeNow.toLocaleString("en-US")}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">Active in the last 5 minutes</p>
            </div>

            <div className="rounded-xl border bg-background/60 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Have been on the app
              </div>
              <p
                data-testid="total-visitors-count"
                className="mt-1 font-display text-2xl font-bold tabular-nums text-foreground"
              >
                {totalVisited.toLocaleString("en-US")}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Cumulative visitors &amp; members
              </p>
            </div>

            <div className="rounded-xl border bg-background/60 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Creator accounts
              </div>
              <p
                data-testid="registered-accounts-count"
                className="mt-1 font-display text-2xl font-bold tabular-nums text-foreground"
              >
                {registeredAccounts.toLocaleString("en-US")}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">Public profiles indexed</p>
            </div>
          </div>
        </section>

        <section aria-labelledby="oldest-newest-heading" className="mt-5 grid gap-3 sm:grid-cols-2">
          <h2 id="oldest-newest-heading" className="sr-only">
            Newest and Oldest Updates
          </h2>
          <a
            href={`#update-${newest.id}`}
            className="rounded-2xl border border-primary/35 bg-primary/10 p-4 transition hover:border-primary/60"
          >
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              Newest Update
            </div>
            <p className="mt-1 font-display text-base font-bold text-foreground">
              v{newest.version} — {newest.title}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              <time dateTime={newest.releasedAt}>{formatUpdateDate(newest.releasedAt)}</time>
            </p>
          </a>

          <a
            href={`#update-${oldest.id}`}
            className="rounded-2xl border bg-card p-4 transition hover:border-primary/40"
          >
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <History className="h-3.5 w-3.5 text-primary" />
              Oldest Update (Launch)
            </div>
            <p className="mt-1 font-display text-base font-bold text-foreground">
              v{oldest.version} — {oldest.title}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Calendar className="h-3.5 w-3.5" />
              <time dateTime={oldest.releasedAt}>{formatUpdateDate(oldest.releasedAt)}</time>
            </p>
          </a>
        </section>

        <section aria-labelledby="changelog-heading" className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="changelog-heading" className="font-display text-lg font-bold text-foreground">
                Release Timeline
              </h2>
              <p className="text-xs text-muted-foreground">
                All {orderedUpdates.length} releases from {formatUpdateDate(oldest.releasedAt)} to{" "}
                {formatUpdateDate(newest.releasedAt)}
              </p>
            </div>
            <div className="inline-flex items-center gap-1 rounded-xl border bg-card p-1">
              <button
                type="button"
                onClick={() => setOrder("newest")}
                aria-pressed={order === "newest"}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  order === "newest"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <ArrowUpDown className="h-3 w-3" />
                Newest first
              </button>
              <button
                type="button"
                onClick={() => setOrder("oldest")}
                aria-pressed={order === "oldest"}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  order === "oldest"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Oldest first
              </button>
            </div>
          </div>

          <ol className="mt-4 space-y-3">
            {orderedUpdates.map((entry) => {
              const isNewest = entry.id === newest.id;
              const isOldest = entry.id === oldest.id;
              return (
                <li
                  key={entry.id}
                  id={`update-${entry.id}`}
                  className="rounded-2xl border bg-card p-4 sm:p-5"
                >
                  <article>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-primary/15 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                          v{entry.version}
                        </span>
                        <span className="text-xs font-semibold text-muted-foreground">
                          {entry.category}
                        </span>
                        {isNewest && (
                          <span className="rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
                            Newest
                          </span>
                        )}
                        {isOldest && (
                          <span className="rounded-md border bg-background px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                            Oldest
                          </span>
                        )}
                      </div>
                      <time
                        dateTime={entry.releasedAt}
                        className="text-xs font-semibold text-muted-foreground"
                      >
                        {formatUpdateDate(entry.releasedAt)}
                      </time>
                    </div>
                    <h3 className="mt-2 font-display text-base font-bold text-foreground">
                      {entry.title}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {entry.summary}
                    </p>
                    <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-foreground/85">
                      {entry.highlights.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </article>
                </li>
              );
            })}
          </ol>
        </section>

        <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t pt-5 text-xs text-muted-foreground">
          <span>Coolerup by Drew McLawhorn (@drewmclawhorn3)</span>
          <div className="flex items-center gap-4">
            <Link to="/about" className="underline-offset-4 hover:text-foreground hover:underline">
              About
            </Link>
            <Link
              to="/privacy"
              className="underline-offset-4 hover:text-foreground hover:underline"
            >
              Privacy Policy
            </Link>
            <Link to="/" className="underline-offset-4 hover:text-foreground hover:underline">
              Home
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}
