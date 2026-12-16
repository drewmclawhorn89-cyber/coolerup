import { useEffect, useState } from "react";
import { KeyRound, Mail } from "lucide-react";
import { toast } from "sonner";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

/**
 * "Ways to log in" — manage your account's email and password login.
 */
export function LoginMethods() {
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setUser(data.user));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setUser(s?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!user) return null;
  const hasEmail = !!user.email;

  const saveEmail = async () => {
    const value = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(value)) {
      toast.error("Enter a valid email");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ email: value });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Couldn't add email");
      return;
    }
    toast.success("Check your inbox to confirm this email");
    setEmail("");
  };

  const savePassword = async () => {
    if (pw.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Couldn't set password");
      return;
    }
    toast.success("Password saved — you can now log in with your email and password");
    setPw("");
  };

  const row = "flex items-center justify-between gap-3 rounded-xl border border-white/15 px-3 py-2";
  const on = <span className="shrink-0 text-xs font-semibold text-[#25F4EE]">Connected</span>;

  return (
    <div className="rounded-2xl border border-white/20 bg-card p-4 text-white">
      <h2 className="flex items-center gap-2 font-semibold text-white">
        <KeyRound className="h-4 w-4" /> Ways to log in
      </h2>
      <p className="mt-1 text-xs text-white/70">
        Manage the email and password you use to sign in.
      </p>
      <div className="mt-3 flex flex-col gap-2">
        <div className={row}>
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <Mail className="h-4 w-4 shrink-0" />
            <span className="truncate">{user.email || "Email"}</span>
          </span>
          {hasEmail ? on : null}
        </div>
        {!hasEmail && (
          <div className="flex gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              aria-label="Email to add"
              className="min-w-0 flex-1 rounded-md border bg-background p-2 text-sm"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveEmail()}
              className="shrink-0 rounded-md bg-white px-3 text-sm font-semibold text-black"
            >
              Add
            </button>
          </div>
        )}
        {hasEmail && (
          <div className="flex gap-2">
            <input
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="Set a password (8+ characters)"
              aria-label="New password"
              className="min-w-0 flex-1 rounded-md border bg-background p-2 text-sm"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void savePassword()}
              className="shrink-0 rounded-md bg-white px-3 text-sm font-semibold text-black"
            >
              Save
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
