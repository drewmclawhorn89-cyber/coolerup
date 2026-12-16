// Phone login uses free Firebase Authentication Phone (10 SMS/day free).
// Configure VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, and VITE_FIREBASE_PROJECT_ID.
// Apple / Google / Email auth continue working via their existing providers.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ConfirmationResult } from "firebase/auth";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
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

export function PhoneAuthDialog() {
  const auth = useAuth();
  const launchChecked = useRef(false);
  const [open, setOpen] = useState(false);
  const [kidsPinOpen, setKidsPinOpen] = useState(false);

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

  useEffect(() => {
    if (auth.user) setOpen(false);
  }, [auth.user]);

  const handleSuccess = useCallback(() => {
    setOpen(false);
    toast.success("You're signed in");
  }, []);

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
            <DialogDescription>Use your email and password to continue.</DialogDescription>
          </DialogHeader>

          <EmailAuthForm onSuccess={handleSuccess} />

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
