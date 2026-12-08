import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Globe2, Loader2, RotateCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { searchCoolerupBrowser } from "@/lib/coolerupBrowser.functions";
import { GOOGLE_SEARCH, isBlockedUrl, parseInput } from "@/lib/coolerupBrowser";
import { isProxyable } from "@/lib/browserProxy";

export function BrowserSearchView({ query, reloadKey, onNavigate }: {
  query: string;
  reloadKey: number;
  onNavigate: (url: string, query?: string) => void;
}) {
  const [term, setTerm] = useState("");
  const search = useQuery({
    queryKey: ["browser-web-results", query, reloadKey],
    queryFn: () => searchCoolerupBrowser({ data: { q: query } }),
    enabled: Boolean(query),
    retry: false,
    staleTime: 60_000,
  });
  if (!query) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-6 bg-background px-6 text-foreground">
        <Globe2 className="h-12 w-12" />
        <h1 className="text-2xl font-bold">Coolerup Browser</h1>
        <form className="flex w-full max-w-xl items-center gap-3 rounded-md border border-border px-4" onSubmit={(event) => {
          event.preventDefault();
          const parsed = parseInput(term);
          if (parsed.kind === "url") onNavigate(parsed.url);
          else if (parsed.kind === "search") onNavigate(GOOGLE_SEARCH(parsed.query), parsed.query);
        }}>
          <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
          <input aria-label="Search the web" placeholder="Search the web" value={term} onChange={(event) => setTerm(event.target.value)} className="h-12 min-w-0 flex-1 bg-transparent outline-none" />
          <Button type="submit" variant="ghost" size="icon" aria-label="Search"><Search /></Button>
        </form>
      </div>
    );
  }
  const results = search.data?.ok ? search.data.results.filter((result) => isProxyable(result.url) && !isBlockedUrl(result.url)) : [];
  return (
    <section className="h-full overflow-y-auto bg-background px-6 py-8 text-foreground">
      <div className="mx-auto max-w-3xl">
        <h1 className="break-words text-xl font-bold">{query}</h1>
        {search.isFetching ? <div className="flex items-center gap-2 py-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Searching…</div> : results.length ? (
          <>
            <p className="mt-2 text-xs capitalize text-muted-foreground">{search.data?.ok ? search.data.source : ""} results</p>
            <ul className="mt-6 space-y-7">
              {results.map((result) => <li key={result.url}>
                <p className="truncate text-xs text-muted-foreground">{result.host}</p>
                <Button variant="ghost" onClick={() => onNavigate(result.url)} className="h-auto max-w-full justify-start whitespace-normal px-0 py-1 text-left text-lg underline-offset-4 hover:underline">{result.title}</Button>
                <p className="break-words text-sm text-muted-foreground">{result.snippet}</p>
              </li>)}
            </ul>
          </>
        ) : <div className="space-y-4 py-8">
          <p className="text-sm text-muted-foreground">{search.isError || (search.data && !search.data.ok && search.data.reason === "network") ? "Search is temporarily unavailable." : "No results found."}</p>
          <Button variant="ghost" onClick={() => void search.refetch()}><RotateCw />Retry search</Button>
          <Button asChild variant="ghost"><a href={GOOGLE_SEARCH(query)} target="_blank" rel="noopener noreferrer">Open Google</a></Button>
        </div>}
      </div>
    </section>
  );
}