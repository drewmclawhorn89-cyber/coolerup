import { useQuery } from "@tanstack/react-query";
import { listFullVideos } from "@/lib/fullVideos";
import { supabase } from "@/integrations/supabase/client";
import { untypedDb } from "@/lib/untypedDb";

export async function countProfileFullVideos(authorId: string): Promise<number> {
  // Reuse the shelf's complete visibility filtering, including takedowns and bans.
  let total = 0;
  let offset = 0;
  while (true) {
    const rows = await listFullVideos({ authorId, offset, limit: 200 });
    total += rows.length;
    // A filtered page can be shorter than its raw page. Probe every raw page
    // until no rows remain to avoid truncating counts after hidden content.
    const { data, error } = await untypedDb
      .from("full_videos")
      .select("id")
      .eq("user_id", authorId)
      .range(offset, offset + 199);
    if (error) throw error;
    if ((data?.length ?? 0) < 200) break;
    offset += 200;
  }
  return total;
}

export async function countProfileGifs(authorId: string): Promise<number> {
  const { count, error } = await supabase
    .from("gifs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", authorId)
    .eq("is_public", true)
    .eq("hidden", false);
  if (error) throw error;
  return count ?? 0;
}

export function useProfileMediaCounts(
  authorId: string | null,
  fullVisible: boolean,
  gifsVisible: boolean,
) {
  const full = useQuery({
    queryKey: ["profile-full-video-total", authorId],
    enabled: Boolean(authorId) && fullVisible,
    queryFn: () => (authorId ? countProfileFullVideos(authorId) : 0),
  });
  const gifs = useQuery({
    queryKey: ["profile-gif-total", authorId],
    enabled: Boolean(authorId) && gifsVisible,
    queryFn: () => (authorId ? countProfileGifs(authorId) : 0),
  });
  return {
    full: fullVisible ? (full.data ?? null) : 0,
    gifs: gifsVisible ? (gifs.data ?? null) : 0,
  };
}
