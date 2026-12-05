/**
 * Settings that must follow the account (and that other people's screens or
 * the server need to respect) are mirrored into public.user_settings.
 * The local copy in prefs stays the fast read on this device.
 */
import { supabase } from "@/integrations/supabase/client";
import { readPref, writePref } from "@/lib/prefs";

export const ACCOUNT_SETTING_KEYS = [
  "n-likes",
  "n-comments",
  "n-followers",
  "n-mentions",
  "n-messages",
  "who-comment",
  "allow-download",
  "suggest-account",
] as const;

type Settings = Record<string, string>;
const isAccountKey = (k: string) => (ACCOUNT_SETTING_KEYS as readonly string[]).includes(k);

async function myId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

function localSnapshot(): Settings {
  const out: Settings = {};
  for (const k of ACCOUNT_SETTING_KEYS) {
    const v = readPref(k, "");
    if (v) out[k] = v;
  }
  return out;
}

/** Save one setting locally and, for account settings, to the account. */
export async function saveSetting(key: string, value: string): Promise<void> {
  writePref(key, value);
  if (!isAccountKey(key)) return;
  const uid = await myId();
  if (!uid) return;
  await supabase
    .from("user_settings")
    .upsert({ user_id: uid, settings: localSnapshot(), updated_at: new Date().toISOString() });
}

/** On sign-in: the account copy wins over whatever this device had. */
export async function hydrateAccountSettings(userId: string): Promise<void> {
  const { data } = await supabase.from("user_settings").select("settings").eq("user_id", userId).maybeSingle();
  const saved = (data?.settings ?? null) as Settings | null;
  if (!saved) return;
  for (const [k, v] of Object.entries(saved)) {
    if (isAccountKey(k) && typeof v === "string" && readPref(k, "") !== v) writePref(k, v);
  }
}

/** Read other accounts' settings (e.g. a video owner's download choice). */
export async function settingsFor(userIds: string[]): Promise<Map<string, Settings>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const map = new Map<string, Settings>();
  if (!ids.length) return map;
  // Other accounts' rows are private; this returns only the public choices
  // (allow-download, suggest-account).
  const { data } = await supabase.rpc("public_account_settings", { p_ids: ids });
  for (const row of (data ?? []) as Array<{ user_id: string; settings: unknown }>) {
    map.set(row.user_id, (row.settings ?? {}) as Settings);
  }
  return map;
}
