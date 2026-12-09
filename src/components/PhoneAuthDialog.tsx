// Phone login uses free Firebase Authentication Phone (10 SMS/day free).
// Configure VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, and VITE_FIREBASE_PROJECT_ID.
// Apple / Google / Email auth continue working via their existing providers.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ConfirmationResult } from "firebase/auth";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { lovable } from "@/integrations/lovable/index";
import { signInWithCoolerupGoogle } from "@/lib/googleAuth";
import { OPEN_AUTH_EVENT, useAuth } from "@/hooks/useAuth";
import { KidsPinModal } from "@/components/KidsPinModal";
import {
  clearFirebaseRecaptcha,
  confirmFirebasePhoneCode,
  sendFirebasePhoneCode,
} from "@/lib/firebase";
import { explainAuthError, normalizePhone } from "@/lib/phone";
import { EmailAuthForm } from "@/components/EmailAuthForm";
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
  const confirmationRef = useRef<ConfirmationResult | null>(null);
  const recaptchaRef = useRef<HTMLDivElement | null>(null);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  // Clean up reCAPTCHA widget if dialog closes or unmounts.
  useEffect(() => {
    const el = recaptchaRef.current;
    return () => {
      clearFirebaseRecaptcha(el);
    };
  }, []);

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
      if (!recaptchaRef.current) return;
      setErrorMessage(null);
      setLoading(true);
      const { confirmation, error } = await sendFirebasePhoneCode(target, recaptchaRef.current);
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
        const { user, error } = await confirmFirebasePhoneCode(confirmationRef.current, code);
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
      <div ref={recaptchaRef} />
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

function AppleLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 384 512" aria-hidden="true" className={className} fill="currentColor">
      <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
    </svg>
  );
}

function GoogleLogo({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
    </svg>
  );
}

function MicrosoftLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 23 23" aria-hidden="true" className={className}>
      <path fill="#f25022" d="M1 1h10v10H1z" />
      <path fill="#7fba00" d="M12 1h10v10H12z" />
      <path fill="#00a4ef" d="M1 12h10v10H1z" />
      <path fill="#ffb900" d="M12 12h10v10H12z" />
    </svg>
  );
}

export function PhoneAuthDialog() {
  const auth = useAuth();
  const launchChecked = useRef(false);
  const [open, setOpen] = useState(false);
  const [kidsPinOpen, setKidsPinOpen] = useState(false);
  const [tab, setTab] = useState("phone");
  const [oauth, setOauth] = useState<"apple" | "google" | "microsoft" | null>(null);

  useEffect(() => {
    const show = () => {
      setTab("phone");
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

  useEffect(() => {
    if (auth.user) setOpen(false);
  }, [auth.user]);

  const handleSuccess = useCallback(() => {
    setOpen(false);
    toast.success("You're signed in");
  }, []);

  const signInWithOAuth = async (provider: "apple" | "google" | "microsoft") => {
    if (oauth) return;
    setOauth(provider);
    const label = provider === "apple" ? "Apple" : provider === "google" ? "Google" : "Microsoft";
    try {
      const result =
        provider === "google"
          ? await signInWithCoolerupGoogle(window.location.origin)
          : await lovable.auth.signInWithOAuth(provider, {
              redirect_uri: window.location.origin,
            });
      if (result.error) {
        const raw = result.error.message || "";
        const m = raw.toLowerCase();
        toast.error(
          m.includes("provider") || m.includes("not enabled") || m.includes("disabled")
            ? `${label} sign-in isn't enabled for this app yet. Use phone or email instead.`
            : `${label} sign-in failed. Please try again.`,
        );
      }
    } catch {
      toast.error(`${label} sign-in failed. Please try again.`);
    } finally {
      setOauth(null);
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
            <DialogDescription>
              Use your phone number, email, Apple, Google or Microsoft to continue.
            </DialogDescription>
          </DialogHeader>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="phone">Phone</TabsTrigger>
              <TabsTrigger value="email">Email</TabsTrigger>
            </TabsList>
            <TabsContent value="phone" className="pt-2">
              <PhoneAuthForm onSuccess={handleSuccess} />
            </TabsContent>
            <TabsContent value="email" className="pt-2">
              <EmailAuthForm onSuccess={handleSuccess} />
            </TabsContent>
          </Tabs>

          <div className="flex items-center gap-3 text-xs uppercase text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            or
            <span className="h-px flex-1 bg-border" />
          </div>

          <div className="flex flex-col gap-2">
            <Button
              variant="outline"
              className="w-full rounded-full"
              onClick={() => void signInWithOAuth("apple")}
              disabled={oauth !== null}
              aria-label="Continue with Apple"
            >
              {oauth === "apple" ? (
                <Loader2 className="animate-spin" />
              ) : (
                <AppleLogo className="h-4 w-4" />
              )}
              Continue with Apple
            </Button>
            <Button
              variant="outline"
              className="google-sign-in w-full rounded-full"
              onClick={() => void signInWithOAuth("google")}
              disabled={oauth !== null}
              aria-label="Continue with Google"
            >
              {oauth === "google" ? (
                <Loader2 className="animate-spin" />
              ) : (
                <GoogleLogo className="size-[18px] shrink-0" />
              )}
              Continue with Google
            </Button>
            <Button
              variant="outline"
              className="w-full rounded-full"
              onClick={() => void signInWithOAuth("microsoft")}
              disabled={oauth !== null}
              aria-label="Continue with Microsoft"
            >
              {oauth === "microsoft" ? (
                <Loader2 className="animate-spin" />
              ) : (
                <MicrosoftLogo className="h-4 w-4" />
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
