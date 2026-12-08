import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";

export function NetflixBrowserLink({ url }: { url: string }) {
  return <div className="flex h-full flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground">
    <h1 className="text-3xl font-bold">Netflix</h1>
    <p className="max-w-md text-sm text-muted-foreground">Netflix protects its video playback. Open it in your regular browser or Netflix app to sign in and watch.</p>
    <Button asChild><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /> Open Netflix</a></Button>
  </div>;
}