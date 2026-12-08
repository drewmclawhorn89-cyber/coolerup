import { supabase } from "@/integrations/supabase/client";

/** Asks the server whether the signed-in account's plan includes offline saving. */
export async function requireOfflineEntitlement(kind: "video" | "music"): Promise<number> {
  const { data, error } = await supabase.rpc("my_offline_entitlement");
  const ok =
    !error && data && typeof data === "object" && (data as Record<string, unknown>)[kind] === true;
  if (!ok) {
    throw new Error(
      kind === "music"
        ? "Offline music needs an active Plus, Pro or VIP plan on your account."
        : "Offline videos need an active paid plan on your account.",
    );
  }
  if (kind === "music") {
    const limit = (data as Record<string, unknown>)["music_limit"];
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1) throw new Error("Could not check your music download allowance. Try again.");
    return limit;
  }
  const limit = (data as Record<string, unknown>)["video_limit"];
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1) throw new Error("Could not check your video download allowance. Try again.");
  // The database uses its largest integer to represent no video-count cap.
  return limit === 2147483647 ? Infinity : limit;
}
