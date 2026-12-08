import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { ArrowLeft, Bookmark, ExternalLink, LogIn, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NetflixBrowserLink } from "@/components/NetflixBrowserLink";
import { NETFLIX_HOME_URL, NETFLIX_LOGIN_URL, NETFLIX_MY_LIST_URL, isTrustedNetflixAddress, resolveNetflixBarInput } from "@/lib/netflix";
import { publicUrl } from "@/lib/siteIdentity";

export const Route = createFileRoute("/netflix")({
  staticData: { sitemap: true },
  validateSearch: (search: Record<string, unknown>) => {
    const url = search['url'];
    return typeof url === "string" && isTrustedNetflixAddress(url) ? { url } : {};
  },
  head: () => ({
    meta: [
      { title: "Open Netflix — Coolerup" },
      { name: "description", content: "Open Netflix searches, your list, and video links in your browser or Netflix app for protected playback." },
      { property: "og:title", content: "Open Netflix — Coolerup" },
      { property: "og:description", content: "Find a Netflix title and open it in your browser or Netflix app." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: publicUrl("/netflix") }],
  }),
  component: NetflixPage,
});

function NetflixPage() {
  const search = Route.useSearch();
  const [destination, setDestination] = useState(search.url ?? NETFLIX_HOME_URL);
  const [input, setInput] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    const url = resolveNetflixBarInput(input);
    if (url) setDestination(url);
  }
  return <main className="flex h-dvh flex-col bg-background text-foreground">
    <header className="space-y-3 border-b border-border px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="icon"><Link to="/" aria-label="Back to Coolerup"><ArrowLeft className="h-5 w-5" /></Link></Button>
        <span className="mr-auto text-lg font-bold">Netflix</span>
        <Button asChild variant="outline" size="sm"><a href={NETFLIX_MY_LIST_URL} target="_blank" rel="noopener noreferrer"><Bookmark className="h-4 w-4" /> My List</a></Button>
        <Button asChild variant="outline" size="sm"><a href={NETFLIX_LOGIN_URL} target="_blank" rel="noopener noreferrer"><LogIn className="h-4 w-4" /> Sign in</a></Button>
      </div>
      <form onSubmit={submit} className="mx-auto flex max-w-2xl gap-2">
        <Input value={input} onChange={e => setInput(e.target.value)} aria-label="Search Netflix or paste Netflix link" placeholder="Search Netflix or paste a title link" />
        <Button type="submit" variant="outline" size="icon" aria-label="Find on Netflix"><Search className="h-4 w-4" /></Button>
      </form>
    </header>
    <div className="min-h-0 flex-1 pb-[env(safe-area-inset-bottom)]"><NetflixBrowserLink url={destination} /></div>
    {destination !== NETFLIX_HOME_URL && <p className="break-all px-4 pb-4 text-center text-xs text-muted-foreground"><ExternalLink className="mr-1 inline h-3 w-3" />{destination}</p>}
  </main>;
}
