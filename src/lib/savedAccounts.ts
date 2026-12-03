import { useSyncExternalStore } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

/**
 * Accounts signed in on this device, so Settings can switch between them.
 * Stored only in this browser (same place the sign-in session already lives).
 */
export type SavedAccount = {
  id: string;
  label: string;
  avatar: string | null;
  access_token: string;
  refresh_token: string;
};

const KEY = "coolerup-saved-accounts";
const EVENT = "coolerup-saved-accounts-changed";
let cache: SavedAccount[] | null = null;

function read(): SavedAccount[] {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(KEY) || "[]") as SavedAccount[];
  } catch {
    cache = [];
  }
  return cache;
}

function write(list: SavedAccount[]) {
  cache = list;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Keep the current session's latest tokens (they rotate on refresh). */
export function rememberSession(session: Session, label?: string, avatar?: string | null) {
  const list = read();
  const prev = list.find((a) => a.id === session.user.id);
  const entry: SavedAccount = {
    id: session.user.id,
    label: label || prev?.label || session.user.email || "Account",
    avatar: avatar !== undefined ? avatar : (prev?.avatar ?? null),
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  };
  write([entry, ...list.filter((a) => a.id !== entry.id)].slice(0, 5));
}

export function forgetAccount(id: string) {
  write(read().filter((a) => a.id !== id));
}

/** Switch to a saved account. Returns false when its sign-in has expired. */
export async function switchToAccount(id: string): Promise<boolean> {
  const acc = read().find((a) => a.id === id);
  if (!acc) return false;
  const { data, error } = await supabase.auth.setSession({
    access_token: acc.access_token,
    refresh_token: acc.refresh_token,
  });
  if (error || !data.session) {
    forgetAccount(id);
    return false;
  }
  rememberSession(data.session);
  return true;
}

/** Leave this device's current session (without revoking it) so another account can sign in. */
export async function signOutForNewAccount() {
  await supabase.auth.signOut({ scope: "local" });
}

let wired = false;
function subscribe(cb: () => void) {
  if (!wired && typeof window !== "undefined") {
    wired = true;
    supabase.auth.onAuthStateChange((_e, session) => {
      if (session) rememberSession(session);
    });
  }
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

const EMPTY: SavedAccount[] = [];
export function useSavedAccounts(): SavedAccount[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}
