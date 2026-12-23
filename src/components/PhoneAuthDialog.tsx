import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { OPEN_AUTH_EVENT, useAuth } from "@/hooks/useAuth";
import { KidsPinModal } from "@/components/KidsPinModal";
import { sendPhoneCode, confirmPhoneCode, type PhoneConfirmation } from "@/lib/phoneAuth";
import { explainAuthError, normalizePhone } from "@/lib/phone";
import { EmailAuthForm } from "@/components/EmailAuthForm";
import { supabase } from "@/integrations/supabase/client";
import { isMockSupabaseClient } from "@/integrations/supabase/mock";
import { useOptionalFirebase } from "@/lib/firebaseProvider";
import { signInWithCoolerupOAuth } from "@/lib/googleAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const OTP_LENGTH = 6;
const RESEND_SECONDS = 60;

export function PhoneAuthForm({ onSuccess }: { onSuccess: () => void }) {
  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const verifyingRef = useRef(false);
  const submittedTokenRef = useRef<string | null>(null);
  const confirmationRef = useRef<PhoneConfirmation | null>(null);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  // Countdown so people don't burn through the free daily SMS quota.
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  const sendCode = useCallback(
    async (e?: FormEvent) => {
      e?.preventDefault();
      if (loading || cooldown > 0) return;
      const target = sentTo ?? normalizePhone(phone);
      if (!target) {
        const msg = "Enter a valid phone number with country code, e.g. +1 555 123 4567";
        setErrorMessage(msg);
        toast.error(msg);
        return;
      }
      setErrorMessage(null);
      setLoading(true);
      const { confirmation, error } = await sendPhoneCode(target);
      setLoading(false);
      if (error || !confirmation) {
        const friendly = explainAuthError(error?.message ?? "", "Couldn't send code", error?.code);
        setErrorMessage(friendly);
        toast.error(friendly);
        return;
      }
      confirmationRef.current = confirmation;
      submittedTokenRef.current = null;
      setSentTo(target);
      setToken("");
      setCooldown(RESEND_SECONDS);
      toast.success(`Code sent to ${target}`);
    },
    [phone, sentTo, loading, cooldown],
  );

  const verify = useCallback(
    async (e?: FormEvent) => {
      e?.preventDefault();
      const code = token.replace(/\D/g, "");
      if (!sentTo || !confirmationRef.current || code.length !== OTP_LENGTH || verifyingRef.current)
        return;
      verifyingRef.current = true;
      submittedTokenRef.current = code;
      setErrorMessage(null);
      setLoading(true);
      try {
        const { user, error } = await confirmPhoneCode(confirmationRef.current, code);
        if (error || !user) {
          const friendly = explainAuthError(error?.message ?? "", "Invalid code", error?.code);
          setErrorMessage(friendly);
          toast.error(friendly);
          setToken("");
          if (
            error?.code === "auth/code-expired" ||
            ((error?.message ?? "").toLowerCase().includes("expired") &&
              !(error?.message ?? "").toLowerCase().includes("invalid"))
          ) {
            setCooldown(0);
          }
          return;
        }
        // Reset before notifying parent so closing the dialog can never re-trigger verify.
        confirmationRef.current = null;
        setSentTo(null);
        setToken("");
        setCooldown(0);
        setErrorMessage(null);
        onSuccessRef.current();
      } finally {
        verifyingRef.current = false;
        setLoading(false);
      }
    },
    [sentTo, token],
  );

  // Auto-submit once as soon as the sixth digit lands, like native SMS autofill.
  useEffect(() => {
    const code = token.replace(/\D/g, "");
    if (
      sentTo &&
      code.length === OTP_LENGTH &&
      !loading &&
      !verifyingRef.current &&
      submittedTokenRef.current !== code
    ) {
      void verify();
    }
  }, [token, sentTo, loading, verify]);

  const handlePhoneChange = (raw: string) => {
    setErrorMessage(null);
    const firstPlus = raw.indexOf("+");
    const lastPlus = raw.lastIndexOf("+");
    if (firstPlus !== -1 && lastPlus > firstPlus) {
      setPhone(raw.slice(lastPlus));
      return;
    }
    setPhone(raw);
  };

  const handleOtpChange = (val: string) => {
    const clean = val.replace(/\D/g, "").slice(0, OTP_LENGTH);
    if (clean.length < OTP_LENGTH) {
      submittedTokenRef.current = null;
    }
    if (clean.length > 0) setErrorMessage(null);
    setToken(clean);
  };

  return (
    <>
      {!sentTo ? (
        <form onSubmit={sendCode} className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="auth-phone">Phone number</Label>
            <Input
              id="auth-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+1 555 123 4567"
              value={phone}
              onChange={(e) => handlePhoneChange(e.target.value)}
              autoFocus
            />
            <p className="text-xs text-muted-foreground">
              Include your country code. We'll text you a 6-digit code — new numbers get an account
              automatically.
            </p>
            {errorMessage && (
              <p role="alert" className="text-xs text-destructive">
                {errorMessage}
              </p>
            )}
          </div>
          <Button type="submit" className="w-full rounded-full" disabled={loading}>
            {loading && <Loader2 className="animate-spin" />}
            Send Code
          </Button>
        </form>
      ) : (
        <form onSubmit={verify} className="flex flex-col items-center gap-4">
          <p className="text-center text-sm text-muted-foreground">
            Enter the 6-digit code sent to{" "}
            <span className="font-semibold text-foreground">{sentTo}</span>
          </p>
          <InputOTP
            maxLength={OTP_LENGTH}
            value={token}
            onChange={handleOtpChange}
            pasteTransformer={(pasted) => pasted.replace(/\D/g, "")}
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="^[0-9]*$"
            aria-label="Verification code"
            autoFocus
          >
            <InputOTPGroup>
              {Array.from({ length: OTP_LENGTH }, (_, i) => (
                <InputOTPSlot key={i} index={i} />
              ))}
            </InputOTPGroup>
          </InputOTP>
          {errorMessage && (
            <p role="alert" className="text-center text-xs text-destructive">
              {errorMessage}
            </p>
          )}
          <Button
            type="submit"
            className="w-full rounded-full"
            disabled={loading || token.length !== OTP_LENGTH}
          >
            {loading && <Loader2 className="animate-spin" />}
            Verify
          </Button>
          <div className="flex w-full justify-between text-sm">
            <button
              type="button"
              className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              onClick={() => {
                confirmationRef.current = null;
                submittedTokenRef.current = null;
                setSentTo(null);
                setToken("");
                setCooldown(0);
                setErrorMessage(null);
              }}
            >
              Change number
            </button>
            <button
              type="button"
              className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
              onClick={() => void sendCode()}
              disabled={loading || cooldown > 0}
            >
              {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

type OAuthProvider = "google" | "apple" | "microsoft";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.08.72-2.45 1.16-4.23 1.16-3.25 0-6.01-2.19-6.99-5.14H1.01v3.14C3.05 21.2 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.01 14.01c-.25-.72-.39-1.49-.39-2.29s.14-1.57.39-2.29V6.29H1.01A11.98 11.98 0 0 0 0 11.72c0 1.94.46 3.77 1.01 5.43l4-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.8 1.01 6.29l4 3.14C5.99 6.94 8.75 4.75 12 4.75Z"
      />
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-current" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43Zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45Z" />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path fill="#F25022" d="M1 1h10v10H1z" />
      <path fill="#7FBA00" d="M13 1h10v10H13z" />
      <path fill="#00A4EF" d="M1 13h10v10H1z" />
      <path fill="#FFB900" d="M13 13h10v10H13z" />
    </svg>
  );
}

export function PhoneAuthDialog() {
  const auth = useAuth();
  const firebase = useOptionalFirebase();
  const launchChecked = useRef(false);
  const [open, setOpen] = useState(false);
  const [kidsPinOpen, setKidsPinOpen] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<OAuthProvider | null>(null);
  const usingFirebaseGoogle = Boolean(firebase && isMockSupabaseClient(supabase));

  useEffect(() => {
    const show = () => {
      setOpen(true);
    };
    window.addEventListener(OPEN_AUTH_EVENT, show);
    return () => window.removeEventListener(OPEN_AUTH_EVENT, show);
  }, []);

  // Wait for saved sessions before prompting, and don't reopen after dismissal
  // or route changes during this launch.
  useEffect(() => {
    if (!auth.ready || launchChecked.current) return;
    launchChecked.current = true;
    if (!auth.user) setOpen(true);
  }, [auth.ready, auth.user]);

  // Close once a signed-in user appears. Depend on the stable id (not the user
  // object) so a re-render that hands back a fresh user object cannot slam the
  // dialog shut right after an explicit open request.
  const signedInUserId = auth.user?.id ?? null;
  useEffect(() => {
    if (signedInUserId) setOpen(false);
  }, [signedInUserId]);

  const handleSuccess = useCallback(() => {
    setOpen(false);
    toast.success("You're signed in");
  }, []);

  const handleOAuth = async (provider: OAuthProvider) => {
    if (oauthLoading) return;
    setOauthLoading(provider);
    try {
      if (provider === "google" && usingFirebaseGoogle && firebase) {
        await firebase.signInWithGoogle();
        handleSuccess();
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
            { duration: 8000 },
          );
        } else {
          // Raw Firebase strings ("Firebase: Error (auth/unauthorized-domain).")
          // tell a user nothing actionable, so translate them first.
          toast.error(explainAuthError(msg, `Couldn't sign in with ${label}`), {
            duration: 8000,
          });
        }
      }
    } catch (err) {
      const label = provider === "google" ? "Google" : provider === "apple" ? "Apple" : "Microsoft";
      const code = (err as { code?: string } | null)?.code;
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(explainAuthError(msg, `Couldn't sign in with ${label}`, code), {
        duration: 8000,
      });
    } finally {
      setOauthLoading(null);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] max-w-sm overflow-y-auto border-border bg-card"
          onInteractOutside={(e) => {
            const target = e.target as HTMLElement | null;
            if (target?.closest?.('iframe[src*="recaptcha"], .g-recaptcha')) {
              e.preventDefault();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Sign in to coolerup</DialogTitle>
            <DialogDescription>Choose how you'd like to sign in.</DialogDescription>
          </DialogHeader>

          <Tabs defaultValue="phone" className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="phone">Phone</TabsTrigger>
              <TabsTrigger value="email">Email</TabsTrigger>
            </TabsList>
            <TabsContent value="phone" className="mt-3">
              <PhoneAuthForm onSuccess={handleSuccess} />
            </TabsContent>
            <TabsContent value="email" className="mt-3">
              <EmailAuthForm onSuccess={handleSuccess} />
            </TabsContent>
          </Tabs>

          <div className="relative my-1 flex items-center">
            <div className="flex-grow border-t border-border" />
            <span className="mx-3 shrink-0 text-xs uppercase text-muted-foreground">or</span>
            <div className="flex-grow border-t border-border" />
          </div>

          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="outline"
              className="w-full rounded-full"
              disabled={oauthLoading !== null}
              onClick={() => void handleOAuth("google")}
            >
              {oauthLoading === "google" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <GoogleIcon />
              )}
              Continue with Google
            </Button>
            {usingFirebaseGoogle && (
              <p className="text-center text-[11px] text-muted-foreground">
                Uses Firebase Google Sign-In and syncs with Firestore.
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              className="w-full rounded-full"
              disabled={oauthLoading !== null}
              onClick={() => void handleOAuth("apple")}
            >
              {oauthLoading === "apple" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <AppleIcon />
              )}
              Continue with Apple
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full rounded-full"
              disabled={oauthLoading !== null}
              onClick={() => void handleOAuth("microsoft")}
            >
              {oauthLoading === "microsoft" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <MicrosoftIcon />
              )}
              Continue with Microsoft
            </Button>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setKidsPinOpen(true);
              }}
              className="flex min-h-[54px] w-full items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-sky-400 via-cyan-300 to-emerald-400 px-4 py-3 text-slate-950 shadow-lg transition hover:brightness-105 active:scale-[0.98]"
            >
              <Sparkles className="h-6 w-6 shrink-0 text-slate-950" />
              <span className="text-left">
                <span className="block text-base font-extrabold leading-tight">Coolerup Kids</span>
                <span className="block text-[11px] font-bold text-slate-800">
                  Kid-safe videos · Parent PIN protected
                </span>
              </span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <KidsPinModal
        open={kidsPinOpen}
        onOpenChange={setKidsPinOpen}
        mode="enter"
        onSuccess={() => {
          setKidsPinOpen(false);
          setOpen(false);
          toast.success("Entered Coolerup Kids");
        }}
      />
    </>
  );
}
