import { useEffect, useState } from "react";
import { KeyRound, Loader2, Mail, Smartphone } from "lucide-react";
import { toast } from "sonner";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { isMockSupabaseClient } from "@/integrations/supabase/mock";
import { useAuth } from "@/hooks/useAuth";
import { useOptionalFirebase } from "@/lib/firebaseProvider";
import { signInWithCoolerupOAuth } from "@/lib/googleAuth";
import { explainAuthError } from "@/lib/phone";

type OAuthProvider = "google" | "apple" | "microsoft";

const OAUTH_PROVIDERS: { id: OAuthProvider; label: string }[] = [
  { id: "google", label: "Google" },
  { id: "apple", label: "Apple" },
  { id: "microsoft", label: "Microsoft" },
];

/**
 * "Ways to log in" — manage phone, email, password, and social login providers.
 */
export function LoginMethods() {
  const auth = useAuth();
  const firebase = useOptionalFirebase();
  const [supabaseUser, setSupabaseUser] = useState<User | null>(null);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [connectingProvider, setConnectingProvider] = useState<OAuthProvider | null>(null);
  const [connectingFirebase, setConnectingFirebase] = useState(false);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setSupabaseUser(data.user));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSupabaseUser(s?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  const user = supabaseUser ?? auth.user;
  if (!user && !firebase) return null;

  const hasPhone = !!user?.phone;
  const hasEmail = !!user?.email;
  const providers = new Set<string>([
    ...(user?.identities?.map((i) => i.provider) ?? []),
    ...((user?.app_metadata?.providers as string[] | undefined) ?? []),
  ]);

  const isProviderConnected = (provider: OAuthProvider) => {
    if (provider === "google") {
      return (
        providers.has("google") || providers.has("google.com") || Boolean(firebase?.firebaseUser)
      );
    }
    if (provider === "apple") return providers.has("apple") || providers.has("apple.com");
    return providers.has("microsoft") || providers.has("azure") || providers.has("microsoft.com");
  };

  const connectOAuth = async (provider: OAuthProvider) => {
    if (connectingProvider) return;
    setConnectingProvider(provider);
    try {
      if (provider === "google" && firebase && isMockSupabaseClient(supabase)) {
        await firebase.signInWithGoogle();
        toast.success("Firebase connected");
        return;
      }

      const { error } = await signInWithCoolerupOAuth(provider, window.location.origin);
      if (error) {
        const msg = error.message || "";
        const label =
          provider === "google" ? "Google" : provider === "apple" ? "Apple" : "Microsoft";
        if (/unsupported provider|not enabled/i.test(msg)) {
          toast.error(
            `${label} sign-in isn't enabled for this app yet. Use phone or email instead.`,
          );
        } else {
          toast.error(msg || `Couldn't connect ${label}`);
        }
      }
    } catch (err) {
      const label = provider === "google" ? "Google" : provider === "apple" ? "Apple" : "Microsoft";
      const code = (err as { code?: string } | null)?.code;
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(explainAuthError(msg, `Couldn't connect ${label}`, code));
    } finally {
      setConnectingProvider(null);
    }
  };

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
        Manage the phone, email, password, and social accounts you use to sign in.
      </p>
      <div className="mt-3 flex flex-col gap-2">
        {user && (
          <>
            <div className={row}>
              <span className="flex min-w-0 items-center gap-2 text-sm">
                <Smartphone className="h-4 w-4 shrink-0" />
                <span className="truncate">{user.phone || "Phone"}</span>
              </span>
              {hasPhone ? on : <span className="shrink-0 text-xs text-white/50">Not linked</span>}
            </div>

            <div className={row}>
              <span className="flex min-w-0 items-center gap-2 text-sm">
                <Mail className="h-4 w-4 shrink-0" />
                <span className="truncate">{user.email || "Email"}</span>
              </span>
              {hasEmail ? on : null}
            </div>
          </>
        )}

        {user && !hasEmail && (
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

        {hasEmail && supabaseUser && (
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

        {user &&
          OAUTH_PROVIDERS.map(({ id, label }) => {
            const connected = isProviderConnected(id);
            const isConnecting = connectingProvider === id;
            return (
              <div key={id} className={row}>
                <span className="flex min-w-0 items-center gap-2 text-sm">
                  <span className="truncate">{label}</span>
                </span>
                {connected ? (
                  on
                ) : (
                  <button
                    type="button"
                    disabled={connectingProvider !== null}
                    onClick={() => void connectOAuth(id)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white px-3 py-1 text-xs font-semibold text-black disabled:opacity-50"
                  >
                    {isConnecting && <Loader2 className="h-3 w-3 animate-spin" />}
                    Connect
                  </button>
                )}
              </div>
            );
          })}

        {firebase && (
          <div className={row}>
            <span className="flex min-w-0 items-center gap-2 text-sm">
              <span className="truncate">
                {firebase.firebaseUser?.email
                  ? `Firebase (${firebase.firebaseUser.email})`
                  : "Firebase Sync"}
              </span>
            </span>
            {firebase.firebaseUser ? (
              <button
                type="button"
                disabled={connectingFirebase}
                onClick={() => {
                  setConnectingFirebase(true);
                  void firebase
                    .signOut()
                    .catch((err) => {
                      toast.error(
                        err instanceof Error ? err.message : "Couldn't sign out Firebase",
                      );
                    })
                    .finally(() => setConnectingFirebase(false));
                }}
                className="shrink-0 text-xs font-semibold text-[#25F4EE]"
              >
                Connected
              </button>
            ) : (
              <button
                type="button"
                disabled={connectingFirebase}
                onClick={() => {
                  setConnectingFirebase(true);
                  void firebase
                    .signInWithGoogle()
                    .then(() => {
                      toast.success("Firebase connected");
                    })
                    .catch((err) => {
                      const code = (err as { code?: string } | null)?.code;
                      const msg = err instanceof Error ? err.message : String(err);
                      toast.error(explainAuthError(msg, "Couldn't connect Firebase Google", code));
                    })
                    .finally(() => setConnectingFirebase(false));
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-white px-3 py-1 text-xs font-semibold text-black disabled:opacity-50"
              >
                {connectingFirebase && <Loader2 className="h-3 w-3 animate-spin" />}
                Connect Firebase
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
