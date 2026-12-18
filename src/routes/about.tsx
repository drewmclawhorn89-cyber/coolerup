import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Calendar,
  Globe,
  History,
  Music2,
  Play,
  Sparkles,
  User,
  Users,
} from "lucide-react";
import { formatUpdateDate, getNewestUpdate, getOldestUpdate } from "@/lib/appUpdates";
import { buildSiteSchema, publicUrl } from "@/lib/siteIdentity";
import { fetchPublicSiteStats, onSiteStatsUpdated } from "@/lib/siteStats";
import { getPublicSiteStatsFn } from "@/lib/siteStats.functions";
import type { PublicSiteStats } from "@/lib/siteStats.server";

export const Route = createFileRoute("/about")({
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
    return {
      meta: [
        { title: "About Coolerup — Made by Drew McLawhorn (@drewmclawhorn3)" },
        {
          name: "description",
          content: `Coolerup by Drew McLawhorn (@drewmclawhorn3). ${active} active now, ${total} total visitors. Oldest launch ${formatUpdateDate(oldest.releasedAt)}; newest update ${formatUpdateDate(newest.releasedAt)}.`,
        },
        { name: "author", content: "Drew McLawhorn" },
        { property: "og:title", content: "About Coolerup — by Drew McLawhorn" },
        {
          property: "og:description",
          content: `Made by Drew McLawhorn (@drewmclawhorn3). Oldest release ${formatUpdateDate(oldest.releasedAt)}, newest update ${formatUpdateDate(newest.releasedAt)} (v${newest.version}).`,
        },
        { property: "og:type", content: "website" },
        { property: "og:url", content: publicUrl("/about") },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: "About Coolerup — by Drew McLawhorn" },
        {
          name: "twitter:description",
          content: `Shorts + Full Songs + Coolerup Browser — by Drew McLawhorn — ${active} active now, ${total} total visitors`,
        },
      ],
      links: [{ rel: "canonical", href: publicUrl("/about") }],
    };
  },
  component: AboutPage,
});

const SCREENSHOTS = [
  {
    src: "/screenshot-foryou.png",
    alt: "Coolerup For You short-video feed screenshot",
    title: "For You",
    caption: "Vertical short videos — less perfect, more real.",
  },
  {
    src: "/screenshot-music.png",
    alt: "Coolerup Music tab playing mgk - starman full song",
    title: "Music Tab",
    caption: "Full Songs in Music tap — featuring mgk - starman and Background Play.",
  },
  {
    src: "/screenshot-browser.png",
    alt: "Coolerup Browser powered by Chromium screenshot",
    title: "Coolerup Browser",
    caption: "Built-in Coolerup Browser powered by Chromium with quick search & bookmarks.",
  },
] as const;

function AboutPage() {
  const initialStats = Route.useLoaderData() as PublicSiteStats | null;
  const [stats, setStats] = useState<PublicSiteStats | null>(initialStats);

  useEffect(() => {
    const alive = true;
    void fetchPublicSiteStats().then((next) => {
      if (alive && next) setStats(next);
    });
    return onSiteStatsUpdated((next) => {
      if (alive) setStats(next);
    });
  }, []);

  const oldest = getOldestUpdate();
  const newest = getNewestUpdate();
  const jsonLd = JSON.stringify(buildSiteSchema(stats));

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <div className="mx-auto w-full max-w-3xl px-4 pb-28 pt-6">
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
              coolerup<span className="text-primary">.</span>
            </h1>
            <p className="text-xs text-muted-foreground">A little more you</p>
          </div>
        </div>

        <section className="mt-5 rounded-2xl border bg-card p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-foreground">
            <User className="h-4 w-4 text-primary" />
            <span>Made by Drew McLawhorn (@drewmclawhorn3)</span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border bg-background/60 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Calendar className="h-3.5 w-3.5 text-primary" />
                Oldest Release
              </div>
              <p className="mt-1 text-sm font-semibold text-foreground">
                Released: {formatUpdateDate(oldest.releasedAt)} (v{oldest.version})
              </p>
            </div>

            <div className="rounded-xl border bg-background/60 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Newest Update
              </div>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {formatUpdateDate(newest.releasedAt)} — v{newest.version} — {newest.title}
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border bg-background/60 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Users className="h-3.5 w-3.5 text-primary" />
                People on the app right now
              </div>
              <p className="mt-1 font-display text-lg font-bold tabular-nums text-foreground">
                {(stats?.activeUsersNow ?? 0).toLocaleString("en-US")}
              </p>
            </div>

            <div className="rounded-xl border bg-background/60 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <History className="h-3.5 w-3.5 text-primary" />
                People who have been on the app
              </div>
              <p className="mt-1 font-display text-lg font-bold tabular-nums text-foreground">
                {(stats?.totalPeopleVisited ?? 0).toLocaleString("en-US")}
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-primary/30 bg-primary/10 p-4">
            <h2 className="font-display text-base font-bold text-foreground">What&apos;s New</h2>
            <p className="mt-1 text-sm leading-relaxed text-foreground/90">
              Latest (v{newest.version}): {newest.summary} Highlights from Coolerup 2.0 also include
              Full Songs in Music tab, Coolerup Browser powered by Chromium, and Background Play.
            </p>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground transition hover:bg-primary/90"
            >
              <Play className="h-3.5 w-3.5" />
              Watch Shorts
            </Link>
            <Link
              to="/updates"
              className="inline-flex items-center gap-1.5 rounded-xl border bg-background px-4 py-2 text-xs font-bold text-foreground transition hover:bg-secondary"
            >
              <History className="h-3.5 w-3.5 text-primary" />
              All Updates &amp; Stats
            </Link>
            <Link
              to="/music"
              className="inline-flex items-center gap-1.5 rounded-xl border bg-background px-4 py-2 text-xs font-bold text-foreground transition hover:bg-secondary"
            >
              <Music2 className="h-3.5 w-3.5 text-primary" />
              Open Music
            </Link>
            <Link
              to="/browser"
              className="inline-flex items-center gap-1.5 rounded-xl border bg-background px-4 py-2 text-xs font-bold text-foreground transition hover:bg-secondary"
            >
              <Globe className="h-3.5 w-3.5 text-primary" />
              Coolerup Browser
            </Link>
          </div>
        </section>

        <section className="mt-6">
          <h2 className="font-display text-lg font-bold text-foreground">App Screenshots</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Inside Coolerup 2.0 — For You Shorts, Music Full Songs, and Coolerup Browser.
          </p>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {SCREENSHOTS.map((shot) => (
              <figure
                key={shot.src}
                className="overflow-hidden rounded-2xl border bg-card transition hover:border-primary/40"
              >
                <img
                  src={shot.src}
                  alt={shot.alt}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="aspect-[9/16] w-full bg-black object-cover"
                />
                <figcaption className="p-3.5">
                  <div className="text-sm font-bold text-foreground">{shot.title}</div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {shot.caption}
                  </p>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t pt-5 text-xs text-muted-foreground">
          <span>Coolerup by Drew McLawhorn (@drewmclawhorn3)</span>
          <div className="flex items-center gap-4">
            <Link
              to="/updates"
              className="underline-offset-4 hover:text-foreground hover:underline"
            >
              Updates &amp; Stats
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
      </div>
    </div>
  );
}
