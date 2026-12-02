import { useEffect, useState, type FormEvent } from "react";
import { Delete, Lock, ShieldCheck } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  checkParentPin,
  enterKidsModeWithPin,
  exitKidsModeWithPin,
  extendKidsTimeWithPin,
  hasParentPin,
  isValidPinFormat,
  setupParentPin,
} from "@/lib/kidsMode";

export type KidsPinModalMode = "enter" | "exit" | "parent_dashboard" | "extend_time";

type KidsPinModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: KidsPinModalMode;
  onSuccess: () => void;
  userId?: string | null | undefined;
};

const KEYPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

export function KidsPinModal({ open, onOpenChange, mode, onSuccess, userId }: KidsPinModalProps) {
  const [needsSetup, setNeedsSetup] = useState<boolean>(() => !hasParentPin());
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNeedsSetup(!hasParentPin());
    setPin("");
    setConfirmPin("");
    setError(null);
    setBusy(false);
  }, [open, mode]);

  const title = needsSetup
    ? "Set 4-digit Parent PIN"
    : mode === "exit"
      ? "Enter Parent PIN to Exit"
      : mode === "parent_dashboard"
        ? "Parent Controls PIN"
        : mode === "extend_time"
          ? "Parent Time Unlock"
          : "Enter Parent PIN";

  const description = needsSetup
    ? "Parents set a 4-digit PIN the first time. Kids cannot enter or leave Coolerup Kids without this PIN."
    : mode === "exit"
      ? "Enter your 4-digit Parent PIN to leave Coolerup Kids and return to the main app."
      : mode === "parent_dashboard"
        ? "Enter your 4-digit Parent PIN to open Parent Controls."
        : mode === "extend_time"
          ? "Enter your 4-digit Parent PIN to reset today's Kids Mode timer."
          : "Enter your 4-digit Parent PIN to open Coolerup Kids.";

  const appendDigit = (digit: string) => {
    setError(null);
    if (needsSetup) {
      if (pin.length < 4) setPin((p) => `${p}${digit}`);
      else if (confirmPin.length < 4) setConfirmPin((p) => `${p}${digit}`);
      return;
    }
    if (pin.length < 4) setPin((p) => `${p}${digit}`);
  };

  const handleBackspace = () => {
    setError(null);
    if (needsSetup && confirmPin.length > 0) {
      setConfirmPin((p) => p.slice(0, -1));
      return;
    }
    setPin((p) => p.slice(0, -1));
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setError(null);

    const cleanPin = pin.replace(/\D/g, "").slice(0, 4);
    if (!isValidPinFormat(cleanPin)) {
      setError("Please enter a 4-digit PIN.");
      return;
    }

    setBusy(true);
    try {
      if (needsSetup) {
        const cleanConfirm = confirmPin.replace(/\D/g, "").slice(0, 4);
        if (!isValidPinFormat(cleanConfirm)) {
          setError("Please confirm your 4-digit Parent PIN.");
          return;
        }
        if (cleanPin !== cleanConfirm) {
          setError("Those two PINs do not match.");
          return;
        }
        const setupRes = await setupParentPin(cleanPin, userId);
        if (!setupRes.ok) {
          setError(setupRes.error ?? "Could not save Parent PIN.");
          return;
        }
        if (mode === "enter") {
          const enterRes = await enterKidsModeWithPin(cleanPin);
          if (!enterRes.ok) {
            setError(enterRes.error ?? "Could not enter Kids Mode.");
            return;
          }
        }
        onOpenChange(false);
        onSuccess();
        return;
      }

      if (mode === "enter") {
        const res = await enterKidsModeWithPin(cleanPin);
        if (!res.ok) {
          setError(res.error ?? "Wrong Parent PIN.");
          setPin("");
          return;
        }
      } else if (mode === "exit") {
        const res = await exitKidsModeWithPin(cleanPin);
        if (!res.ok) {
          setError(res.error ?? "Wrong Parent PIN. Kids Mode stays locked.");
          setPin("");
          return;
        }
      } else if (mode === "extend_time") {
        const res = await extendKidsTimeWithPin(cleanPin);
        if (!res.ok) {
          setError(res.error ?? "Wrong Parent PIN.");
          setPin("");
          return;
        }
      } else {
        const valid = await checkParentPin(cleanPin);
        if (!valid) {
          setError("Wrong Parent PIN.");
          setPin("");
          return;
        }
      }

      onOpenChange(false);
      onSuccess();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm rounded-3xl border-2 border-sky-400/50 bg-slate-950 text-white">
        <DialogHeader>
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/20 text-sky-300">
            {needsSetup ? <ShieldCheck className="h-6 w-6" /> : <Lock className="h-6 w-6" />}
          </div>
          <DialogTitle className="text-center text-xl font-bold text-white">{title}</DialogTitle>
          <DialogDescription className="text-center text-sm text-slate-300">
            {description}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="kids-parent-pin" className="text-xs font-semibold text-slate-200">
              {needsSetup ? "Create 4-digit Parent PIN" : "4-digit Parent PIN"}
            </Label>
            <Input
              id="kids-parent-pin"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={4}
              autoFocus
              aria-label={needsSetup ? "Create 4-digit Parent PIN" : "4-digit Parent PIN"}
              placeholder="••••"
              value={pin}
              onChange={(e) => {
                setError(null);
                setPin(e.target.value.replace(/\D/g, "").slice(0, 4));
              }}
              className="h-12 border-slate-700 bg-slate-900 text-center font-mono text-2xl tracking-[0.6em] text-white"
            />
          </div>

          {needsSetup && (
            <div className="space-y-2">
              <Label
                htmlFor="kids-parent-pin-confirm"
                className="text-xs font-semibold text-slate-200"
              >
                Confirm 4-digit Parent PIN
              </Label>
              <Input
                id="kids-parent-pin-confirm"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                aria-label="Confirm 4-digit Parent PIN"
                placeholder="••••"
                value={confirmPin}
                onChange={(e) => {
                  setError(null);
                  setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 4));
                }}
                className="h-12 border-slate-700 bg-slate-900 text-center font-mono text-2xl tracking-[0.6em] text-white"
              />
            </div>
          )}

          <div className="grid grid-cols-3 gap-2" aria-label="PIN keypad">
            {KEYPAD_KEYS.map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => appendDigit(digit)}
                className="flex min-h-[44px] items-center justify-center rounded-xl bg-slate-800 text-lg font-bold text-white transition hover:bg-slate-700 active:scale-95"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setPin("");
                setConfirmPin("");
                setError(null);
              }}
              className="flex min-h-[44px] items-center justify-center rounded-xl bg-slate-800/70 text-xs font-semibold text-slate-300 transition hover:bg-slate-700"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => appendDigit("0")}
              className="flex min-h-[44px] items-center justify-center rounded-xl bg-slate-800 text-lg font-bold text-white transition hover:bg-slate-700 active:scale-95"
            >
              0
            </button>
            <button
              type="button"
              aria-label="Backspace PIN digit"
              onClick={handleBackspace}
              className="flex min-h-[44px] items-center justify-center rounded-xl bg-slate-800/70 text-slate-200 transition hover:bg-slate-700"
            >
              <Delete className="h-5 w-5" />
            </button>
          </div>

          {error && (
            <p role="alert" className="text-center text-sm font-semibold text-rose-400">
              {error}
            </p>
          )}

          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="min-h-[46px] flex-1 rounded-xl border-slate-700 bg-transparent text-white hover:bg-slate-800"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={busy}
              className="min-h-[46px] flex-1 rounded-xl bg-sky-500 font-bold text-slate-950 hover:bg-sky-400"
            >
              {busy
                ? "Checking..."
                : needsSetup
                  ? "Save PIN & Continue"
                  : mode === "exit"
                    ? "Unlock & Exit"
                    : "Unlock"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
