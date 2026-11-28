import { useCallback, useEffect, useState } from "react";
import { Check, ChevronDown, Loader2, Mail, Phone, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  CONNECTED_PROVIDERS,
  LAST_LOGIN_METHOD_MESSAGE,
  fetchConnectedAccounts,
  isLoginMethod,
  linkOAuthProvider,
  providerDef,
  removeConnectedAccount,
  saveHandleAccount,
  wouldLockOut,
  type ConnectedAccount,
  type ConnectedProviderId,
} from "@/lib/connectedAccounts";

/* ------------------------------------------------------------------ icons */

const iconWrap =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/15";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.24 1.4-1.7 4.1-5.5 4.1-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.5 14.6 2.6 12 2.6 6.8 2.6 2.6 6.8 2.6 12s4.2 9.4 9.4 9.4c5.4 0 9-3.8 9-9.2 0-.6-.1-1.1-.2-1.6H12z"
      />
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="#fff" aria-hidden="true">
      <path d="M16.4 12.7c0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.7.8-3.4.8-.7 0-1.8-.8-3-.8-1.5 0-2.9.9-3.7 2.2-1.6 2.7-.4 6.8 1.1 9 .7 1.1 1.6 2.3 2.8 2.2 1.1 0 1.5-.7 2.9-.7 1.3 0 1.7.7 2.9.7 1.2 0 2-1.1 2.7-2.2.9-1.3 1.2-2.5 1.2-2.6-.1 0-2.2-.9-2.2-3.5zM14.2 6c.6-.8 1-1.8.9-2.9-.9 0-2 .6-2.7 1.4-.6.7-1.1 1.8-.9 2.8 1 .1 2-.5 2.7-1.3z" />
    </svg>
  );
}

function FacebookIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="#1877F2" aria-hidden="true">
      <path d="M22 12a10 10 0 1 0-11.6 9.9v-7h-2.5V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.4v7A10 10 0 0 0 22 12z" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="none" stroke="#E1306C" strokeWidth="1.9" />
      <circle cx="12" cy="12" r="4.2" fill="none" stroke="#E1306C" strokeWidth="1.9" />
      <circle cx="17.4" cy="6.6" r="1.3" fill="#E1306C" />
    </svg>
  );
}

function TikTokIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="#fff" aria-hidden="true">
      <path d="M16.5 2h-3v13.1a2.6 2.6 0 1 1-2.1-2.5V9.5A5.7 5.7 0 1 0 16.5 15V8.6a6.4 6.4 0 0 0 3.6 1.1V6.6a3.6 3.6 0 0 1-3.6-3.6V2z" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="#fff" aria-hidden="true">
      <path d="M17.5 3h3.1l-6.8 7.8L21.9 21h-6.3l-4.9-6.4L5.1 21H2l7.3-8.3L2.4 3h6.4l4.5 5.9L17.5 3zm-1.1 16.1h1.7L7.7 4.8H5.9l10.5 14.3z" />
    </svg>
  );
}

function ProviderIcon({ id }: { id: ConnectedProviderId }) {
  switch (id) {
    case "google":
      return <GoogleIcon />;
    case "apple":
      return <AppleIcon />;
    case "facebook":
      return <FacebookIcon />;
    case "instagram":
      return <InstagramIcon />;
    case "tiktok":
      return <TikTokIcon />;
    case "x":
      return <XIcon />;
    case "email":
      return <Mail className="h-5 w-5 text-white" />;
    case "phone":
      return <Phone className="h-5 w-5 text-white" />;
    default:
      return null;
  }
}

/* ---------------------------------------------------------------- dialogs */

type DialogState =
  | { mode: "handle"; provider: ConnectedProviderId }
  | { mode: "email" }
  | { mode: "phone" }
  | null;

function Sheet({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md rounded-t-2xl border border-white/15 bg-black p-5 text-white shadow-xl sm:rounded-2xl"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-white">{title}</h3>
            <p className="mt-1 text-sm text-white/60">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1 text-white/70"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-white/20 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/40";

const primaryBtn =
  "w-full rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-black disabled:opacity-50";

/* ------------------------------------------------------------- component */

export function ConnectedAccounts() {
  const auth = useAuth();
  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<ConnectedProviderId | null>(null);
  const [busy, setBusy] = useState<ConnectedProviderId | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [value, setValue] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [dialogBusy, setDialogBusy] = useState(false);

  const userId = auth.user?.id ?? null;

  const load = useCallback(async () => {
    if (!userId) {
      setAccounts([]);
      setLoading(false);
      return;
    }
    const rows = await fetchConnectedAccounts(auth.user);
    setAccounts(rows);
    setLoading(false);
  }, [userId, auth.user]);

  useEffect(() => {
    void load();
  }, [load]);

  // Pick up the identity Supabase adds after an OAuth redirect back to /settings.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange(() => {
      void load();
    });
    return () => data.subscription.unsubscribe();
  }, [load]);

  const isConnected = (id: ConnectedProviderId) => accounts.some((a) => a.provider === id);
  const accountFor = (id: ConnectedProviderId) => accounts.find((a) => a.provider === id) ?? null;

  const handleConnect = async (id: ConnectedProviderId) => {
    if (!userId) {
      toast.error("Sign in to connect accounts");
      return;
    }
    const def = providerDef(id);

    if (def.kind === "handle") {
      setValue("");
      setDialog({ mode: "handle", provider: id });
      return;
    }
    if (def.kind === "email") {
      setValue("");
      setCode("");
      setCodeSent(false);
      setDialog({ mode: "email" });
      return;
    }
    if (def.kind === "phone") {
      setValue("");
      setCode("");
      setCodeSent(false);
      setDialog({ mode: "phone" });
      return;
    }

    // Real OAuth link (Google / Apple / Facebook).
    setBusy(id);
    const res = await linkOAuthProvider(
      (def.oauthProvider ?? "google") as "google" | "apple" | "facebook",
    );
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message ?? `Could not connect ${def.name}.`);
      return;
    }
    await load();
    toast.success(`${def.name} connected`);
  };

  const handleDisconnect = async (id: ConnectedProviderId) => {
    if (!userId) return;
    if (wouldLockOut(accounts, id)) {
      toast.error(LAST_LOGIN_METHOD_MESSAGE);
      return;
    }
    const def = providerDef(id);
    setBusy(id);
    const res = await removeConnectedAccount(userId, id);
    setBusy(null);
    if (!res.ok) {
      toast.error(res.message ?? "Could not disconnect.");
      return;
    }
    setExpanded(null);
    await load();
    toast.success(`${def.name} disconnected`);
  };

  const submitHandle = async () => {
    if (!userId || !dialog || dialog.mode !== "handle") return;
    setDialogBusy(true);
    const res = await saveHandleAccount(userId, dialog.provider, value);
    setDialogBusy(false);
    if (!res.ok) {
      toast.error(res.message ?? "Could not connect.");
      return;
    }
    setDialog(null);
    await load();
    toast.success(`${providerDef(dialog.provider).name} connected`);
  };

  const sendEmailCode = async () => {
    if (!dialog || dialog.mode !== "email") return;
    const email = value.trim();
    if (!email.includes("@")) {
      toast.error("Enter a valid email address");
      return;
    }
    setDialogBusy(true);
    const { error } = await supabase.auth.updateUser({ email });
    setDialogBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setCodeSent(true);
    toast.success(`Verification code sent to ${email}`);
  };

  const verifyEmailCode = async () => {
    if (!dialog || dialog.mode !== "email") return;
    setDialogBusy(true);
    const { error } = await supabase.auth.verifyOtp({
      email: value.trim(),
      token: code.trim(),
      type: "email_change",
    });
    setDialogBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setDialog(null);
    await load();
    toast.success("Email connected");
  };

  const sendPhoneCode = async () => {
    if (!dialog || dialog.mode !== "phone") return;
    const phone = value.trim();
    if (phone.replace(/\D/g, "").length < 8) {
      toast.error("Enter a valid phone number with country code");
      return;
    }
    setDialogBusy(true);
    const { error } = await supabase.auth.updateUser({ phone });
    setDialogBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setCodeSent(true);
    toast.success(`SMS code sent to ${phone}`);
  };

  const verifyPhoneCode = async () => {
    if (!dialog || dialog.mode !== "phone") return;
    setDialogBusy(true);
    const { error } = await supabase.auth.verifyOtp({
      phone: value.trim(),
      token: code.trim(),
      type: "phone_change",
    });
    setDialogBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setDialog(null);
    await load();
    toast.success("Phone number connected");
  };

  return (
    <section
      className="rounded-2xl border border-white/15 bg-black p-4 text-white"
      data-testid="connected-accounts"
    >
      <h2 className="text-lg font-semibold text-white">Connected Accounts</h2>
      <p className="mt-1 text-sm text-white/60">
        Connect your accounts to log in faster and find friends
      </p>

      <div className="mt-4 divide-y divide-white/10">
        {CONNECTED_PROVIDERS.map((def) => {
          const account = accountFor(def.id);
          const connected = Boolean(account);
          const open = expanded === def.id;
          const working = busy === def.id;

          return (
            <div key={def.id} data-testid={`connected-row-${def.id}`}>
              <button
                type="button"
                onClick={() => connected && setExpanded(open ? null : def.id)}
                aria-expanded={connected ? open : undefined}
                className="flex w-full items-center gap-3 py-3 text-left"
              >
                <span className={iconWrap}>
                  <ProviderIcon id={def.id} />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-white">{def.name}</span>
                  {connected && account?.identifier ? (
                    <span className="block truncate text-xs text-white/55">{account.identifier}</span>
                  ) : null}
                </span>

                {connected ? (
                  <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-emerald-400">
                    Connected <Check className="h-3.5 w-3.5" />
                  </span>
                ) : (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(event) => {
                      event.stopPropagation();
                      void handleConnect(def.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        event.stopPropagation();
                        void handleConnect(def.id);
                      }
                    }}
                    className="shrink-0 rounded-full border border-white px-3.5 py-1.5 text-xs font-semibold text-white"
                  >
                    {working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Connect"}
                  </span>
                )}

                {connected && (
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-white/40 transition-transform ${open ? "rotate-180" : ""}`}
                  />
                )}
              </button>

              {connected && open && (
                <div className="pb-4 pl-12" data-testid={`connected-panel-${def.id}`}>
                  <p className="flex items-center gap-1.5 text-xs text-white/60">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    This account is linked to your Coolerup account
                  </p>
                  <p className="mt-1 text-xs text-white/40">{def.blurb}</p>
                  <button
                    type="button"
                    onClick={() => void handleDisconnect(def.id)}
                    disabled={working}
                    className="mt-3 rounded-full border border-white px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {working ? "Disconnecting…" : "Disconnect"}
                  </button>
                  {isLoginMethod(def.id) && (
                    <p className="mt-2 text-[11px] text-white/35">
                      Used to sign in to Coolerup
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {loading && (
        <p className="mt-2 flex items-center gap-2 text-xs text-white/40">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading your connected accounts…
        </p>
      )}

      {dialog?.mode === "handle" && (
        <Sheet
          title={`Connect ${providerDef(dialog.provider).name}`}
          subtitle="Enter your username. Only the public handle is saved to your account."
          onClose={() => setDialog(null)}
        >
          <input
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="@username"
            className={inputClass}
          />
          <button
            type="button"
            disabled={dialogBusy}
            onClick={() => void submitHandle()}
            className={`mt-3 ${primaryBtn}`}
          >
            {dialogBusy ? "Connecting…" : "Connect"}
          </button>
        </Sheet>
      )}

      {dialog?.mode === "email" && (
        <Sheet
          title="Add Email"
          subtitle="We'll send a verification code to this address."
          onClose={() => setDialog(null)}
        >
          <input
            autoFocus
            type="email"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="you@example.com"
            className={inputClass}
            disabled={codeSent}
          />
          {codeSent && (
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="6-digit code"
              inputMode="numeric"
              className={`mt-2 ${inputClass}`}
            />
          )}
          <button
            type="button"
            disabled={dialogBusy}
            onClick={() => void (codeSent ? verifyEmailCode() : sendEmailCode())}
            className={`mt-3 ${primaryBtn}`}
          >
            {dialogBusy ? "Please wait…" : codeSent ? "Verify & connect" : "Send code"}
          </button>
        </Sheet>
      )}

      {dialog?.mode === "phone" && (
        <Sheet
          title="Add Phone Number"
          subtitle="We'll text you a verification code."
          onClose={() => setDialog(null)}
        >
          <input
            autoFocus
            type="tel"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="+1 555 123 4567"
            className={inputClass}
            disabled={codeSent}
          />
          {codeSent && (
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="6-digit code"
              inputMode="numeric"
              className={`mt-2 ${inputClass}`}
            />
          )}
          <button
            type="button"
            disabled={dialogBusy}
            onClick={() => void (codeSent ? verifyPhoneCode() : sendPhoneCode())}
            className={`mt-3 ${primaryBtn}`}
          >
            {dialogBusy ? "Please wait…" : codeSent ? "Verify & connect" : "Send code"}
          </button>
        </Sheet>
      )}
    </section>
  );
}
