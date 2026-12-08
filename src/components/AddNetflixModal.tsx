import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { extractYouTubeId } from "@/lib/youtube";
import {
  extractNetflixId,
  normalizeNetflixUrl,
  type NetflixItem,
  type NetflixMediaType,
} from "@/lib/netflix";

const GENRE_OPTIONS = ["Trending", "Action", "Sci-Fi", "Thriller", "Comedy", "Anime"] as const;

export function AddNetflixModal({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: (item: NetflixItem) => void;
}) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [type, setType] = useState<NetflixMediaType>("Series");
  const [genre, setGenre] = useState<string>("Action");
  const [trailerUrl, setTrailerUrl] = useState("");
  const [error, setError] = useState("");

  const resetAndClose = () => {
    setUrl("");
    setTitle("");
    setType("Series");
    setGenre("Action");
    setTrailerUrl("");
    setError("");
    onClose();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = normalizeNetflixUrl(url);
    if (!normalized) {
      setError("Paste a valid Netflix link (for example netflix.com/title/80057281).");
      return;
    }
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError("Enter a title name.");
      return;
    }

    let trailerId: string | null = null;
    if (trailerUrl.trim()) {
      trailerId = extractYouTubeId(trailerUrl.trim());
      if (!trailerId) {
        setError("That trailer link doesn't look like a valid YouTube link.");
        return;
      }
    }

    const nfId = extractNetflixId(url);
    const item: NetflixItem = {
      id: `nf-custom-${nfId ?? Date.now()}`,
      netflixId: nfId,
      title: cleanTitle.slice(0, 120),
      type,
      year: new Date().getFullYear(),
      rating: type === "Movie" ? "PG-13" : "TV-14",
      runtime: type === "Movie" ? "Movie" : "Series",
      categories: [type === "Movie" ? "Movies" : "TV Shows", genre],
      synopsis: "Saved from your Netflix link.",
      trailerId,
      netflixUrl: normalized,
      custom: true,
    };

    onAdded(item);
    toast.success(`Added "${item.title}" to Netflix.`);
    resetAndClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetAndClose();
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg bg-background text-white"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>Add Netflix title</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-1.5">
            <label htmlFor="nf-link" className="text-xs font-semibold text-white/75">
              Netflix link
            </label>
            <Input
              id="nf-link"
              aria-label="Netflix link"
              placeholder="https://www.netflix.com/title/80057281"
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                setError("");
              }}
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="nf-title" className="text-xs font-semibold text-white/75">
              Title
            </label>
            <Input
              id="nf-title"
              aria-label="Title"
              placeholder="Show or movie name"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                setError("");
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-white/75">Type</span>
              <div className="flex gap-2">
                {(["Series", "Movie"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setType(option)}
                    className={`flex-1 rounded-md border px-3 py-1.5 text-xs font-semibold ${
                      type === option
                        ? "border-white bg-white text-black"
                        : "border-white/20 bg-transparent text-white"
                    }`}
                  >
                    {option === "Series" ? "TV Show" : "Movie"}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="nf-genre" className="text-xs font-semibold text-white/75">
                Genre
              </label>
              <select
                id="nf-genre"
                value={genre}
                onChange={(event) => setGenre(event.target.value)}
                className="h-9 w-full rounded-md border border-white/20 bg-background px-2.5 text-xs font-medium text-white outline-none"
              >
                {GENRE_OPTIONS.map((g) => (
                  <option key={g} value={g} className="bg-black text-white">
                    {g}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="nf-trailer" className="text-xs font-semibold text-white/75">
              Trailer link (optional YouTube URL)
            </label>
            <Input
              id="nf-trailer"
              aria-label="Optional YouTube trailer link"
              placeholder="https://youtube.com/watch?v=…"
              value={trailerUrl}
              onChange={(event) => {
                setTrailerUrl(event.target.value);
                setError("");
              }}
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={resetAndClose}
              className="border-white/20 bg-transparent text-white"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!url.trim() || !title.trim()}
              className="bg-[#E50914] text-white"
            >
              <Plus className="size-4" /> Add
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
