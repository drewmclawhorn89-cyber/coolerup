import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { cacheSound, type Sound } from "@/lib/sounds";
import { withAppleMusicSchema } from "@/lib/appleMusicDatabase";

export function isAppleMusicUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "music.apple.com" || host.endsWith(".music.apple.com");
  } catch {
    return false;
  }
}

export function appleMusicEmbedUrl(url: string): string {
  if (!isAppleMusicUrl(url)) return "";
  const parsed = new URL(url);
  parsed.protocol = "https:";
  parsed.hostname = "embed.music.apple.com";
  parsed.search = "";
  return parsed.toString();
}

export const addAppleMusicSong = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { url: string; title?: string | undefined }) => {
    if (typeof input?.url !== "string" || !isAppleMusicUrl(input.url)) {
      throw new Error("Paste a valid Apple Music link.");
    }
    return {
      url: input.url.trim().slice(0, 2048),
      title: typeof input.title === "string" ? input.title.trim().slice(0, 140) : "",
    };
  })
  .handler(async ({ data, context }) => {
    const db = withAppleMusicSchema(context.supabase);
    const userId = context.userId;
    const existing = await db
      .from("sounds")
      .select("*")
      .eq("apple_music_url", data.url)
      .maybeSingle();
    if (existing.data) return existing.data as Sound;

    const { data: profile } = await db
      .from("profiles")
      .select("handle")
      .eq("id", userId)
      .maybeSingle();

    const row = {
      user_id: userId,
      original_video_id: null,
      audio_url: "",
      title: data.title || "Apple Music song",
      creator_username: profile?.handle ?? "apple-music",
      apple_music_url: data.url,
      cover_url: null,
      source: "apple" as const,
      uses_count: 0,
    };

    const { data: inserted, error } = await db.from("sounds").insert(row).select("*").single();
    if (error || !inserted) {
      const again = await db
        .from("sounds")
        .select("*")
        .eq("apple_music_url", data.url)
        .maybeSingle();
      if (again.data) return again.data as Sound;
      throw new Error("Could not add this Apple Music song. Please try again.");
    }
    const sound = inserted as Sound;
    cacheSound(sound);
    return sound;
  });

export async function getAppleMusicSongs(limit = 10, offset = 0): Promise<Sound[]> {
  const { supabase } = await import("@/integrations/supabase/client");
  const db = withAppleMusicSchema(supabase);
  const safeLimit = Math.max(1, Math.min(200, limit));
  const from = Math.max(0, offset);
  const { data, error } = await db
    .from("sounds")
    .select("*")
    .eq("source", "apple")
    .order("created_at", { ascending: false })
    .range(from, from + safeLimit - 1);
  if (error) throw error;
  const songs = (data ?? []) as Sound[];
  songs.forEach(cacheSound);
  return songs;
}
