import { useEffect, useState } from "react";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, Globe2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GOOGLE_SEARCH, parseInput, saveHistory } from "@/lib/coolerupBrowser";
import { chromeLaunchUrl } from "@/lib/openInChrome";

export function ChromeBrowser() {
  const { q, url } = useSearch({ from: "/browser/" });
  const [address, setAddress] = useState(url ?? q ?? "");
  const [destination, setDestination] = useState(url ?? (q ? GOOGLE_SEARCH(q) : "https://www.google.com/"));
  const [agent, setAgent] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setAgent(navigator.userAgent); }, []);
  useEffect(() => {
    setAddress(url ?? q ?? "");
    setDestination(url ?? (q ? GOOGLE_SEARCH(q) : "https://www.google.com/"));
  }, [q, url]);
  const launchUrl = chromeLaunchUrl(destination, agent);
  const launch = (target: string) => {
    const href = chromeLaunchUrl(target, navigator.userAgent);
    if (!href) { setError("That website is blocked or its address is invalid."); return; }
    setDestination(target);
    setError("");
    void saveHistory({ url: target });
    if (href.startsWith("https:") || href.startsWith("http:")) {
      window.open(href, "_blank", "noopener,noreferrer");
    } else window.location.assign(href);
  };
  return (
    <main className="flex min-h-dvh flex-col bg-background text-foreground pb-[env(safe-area-inset-bottom)]">
      <header className="flex items-center gap-3 border-b border-border px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <Button asChild variant="ghost" size="icon"><Link to="/" aria-label="Back to Coolerup"><ArrowLeft /></Link></Button>
        <h1 className="text-lg font-bold">Browser</h1>
        <div className="ml-auto flex gap-2">
          <Button asChild variant="ghost"><Link to="/browser/history">History</Link></Button>
          <Button asChild variant="ghost"><Link to="/browser/bookmarks">Bookmarks</Link></Button>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-6 px-6 py-12">
        <Globe2 className="h-14 w-14" />
        <h2 className="text-2xl font-bold">Open in Chrome</h2>
        <form className="flex w-full items-center gap-2 rounded-md border border-border px-3" onSubmit={(event) => {
          event.preventDefault();
          const parsed = parseInput(address);
          launch(parsed.kind === "url" ? parsed.url : parsed.kind === "search" ? GOOGLE_SEARCH(parsed.query) : "https://www.google.com/");
        }}>
          <input aria-label="Search or website address" placeholder="Search or website address" className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none" value={address} onChange={(event) => setAddress(event.target.value)} />
          <Button type="submit" variant="ghost" size="icon" aria-label="Open search or website"><Search /></Button>
        </form>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {launchUrl && <div className="flex flex-wrap justify-center gap-3">
          <Button onClick={() => launch(destination)}><ExternalLink />Open in Chrome</Button>
          <Button asChild variant="ghost"><a href={destination} target="_blank" rel="noopener noreferrer">Open in regular browser</a></Button>
        </div>}
      </div>
    </main>
  );
}