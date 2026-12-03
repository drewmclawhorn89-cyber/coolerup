import { useEffect, useState } from "react";
import { Check, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  forgetAccount,
  rememberSession,
  signOutForNewAccount,
  switchToAccount,
  useSavedAccounts,
} from "@/lib/savedAccounts";

/** Settings card listing accounts used on this device, with one-tap switching. */
export function SwitchAccount() {
  const auth = useAuth();
  const accounts = useSavedAccounts();
  const [busy, setBusy] = useState<string | null>(null);
  const label = auth.handle ? `@${auth.handle}` : auth.name;

  // Save the current account with its name and photo.
  useEffect(() => {
    if (!auth.user) return;
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session) rememberSession(data.session, label || undefined, auth.avatar ?? null);
    });
  }, [auth.user, label, auth.avatar]);

  const switchTo = async (id: string) => {
    setBusy(id);
    const ok = await switchToAccount(id);
    setBusy(null);
    if (!ok) {
      toast.error("That account's sign-in expired. Please sign in to it again.");
      return;
    }
    window.location.assign("/");
  };

  const addAccount = async () => {
    setBusy("add");
    await signOutForNewAccount();
    setBusy(null);
    void auth.signIn();
  };

  return (
    <div className="rounded-2xl border border-white/20 bg-card p-4 text-white">
      <h2 className="flex items-center gap-2 font-semibold text-white">
        <Users className="h-4 w-4" /> Switch account
      </h2>
      <div className="mt-3 flex flex-col gap-2">
        {accounts.map((a) => {
          const current = a.id === auth.user?.id;
          return (
            <div key={a.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <button
                type="button"
                disabled={current || busy !== null}
                onClick={() => void switchTo(a.id)}
                className="flex min-w-0 items-center gap-3 rounded-xl border border-white/15 px-3 py-2 text-left disabled:opacity-100"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/10 text-sm font-bold">
                  {a.avatar ? <img src={a.avatar} alt="" className="h-full w-full object-cover" /> : a.label.replace("@", "").charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{a.label}</span>
                {current && <Check className="h-4 w-4 shrink-0 text-[#FE2C55]" />}
                {busy === a.id && <span className="text-xs text-white/60">Switching…</span>}
              </button>
              {!current && (
                <button
                  type="button"
                  onClick={() => forgetAccount(a.id)}
                  className="shrink-0 px-2 text-xs text-white/60"
                >
                  Remove
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void addAccount()}
          className="flex items-center gap-3 rounded-xl border border-dashed border-white/25 px-3 py-2 text-sm font-medium"
        >
          <Plus className="h-4 w-4" /> Add account
        </button>
      </div>
    </div>
  );
}
