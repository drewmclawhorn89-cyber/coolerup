import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// Matches supabase/migrations/20261221131000_apple_music_songs.sql without editing generated types.
type SoundRow = Database["public"]["Tables"]["sounds"]["Row"] & {
  apple_music_url: string | null;
};

type SoundInsert = Database["public"]["Tables"]["sounds"]["Insert"] & {
  apple_music_url?: string | null;
};

type SoundUpdate = Database["public"]["Tables"]["sounds"]["Update"] & {
  apple_music_url?: string | null;
};

type AppleMusicDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Tables"> & {
    Tables: Omit<Database["public"]["Tables"], "sounds"> & {
      sounds: {
        Row: SoundRow;
        Insert: SoundInsert;
        Update: SoundUpdate;
        Relationships: Database["public"]["Tables"]["sounds"]["Relationships"];
      };
    };
  };
};

/** Reuse the existing client's auth, transport and RLS; only extend its schema types. */
export function withAppleMusicSchema(client: unknown): SupabaseClient<AppleMusicDatabase> {
  return client as SupabaseClient<AppleMusicDatabase>;
}
