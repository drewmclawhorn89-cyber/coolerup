import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import * as googlePay from "@/lib/googlepay";

type Props = {
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  label?: string;
};

/**
 * Google's official "Buy with Google Pay" button.
 *
 * Google renders the button and the card picker itself, so the buyer only ever
 * sees the cards already saved in their Google Wallet - there is no card form
 * and no way to type a number in. If the official button cannot be created
 * (older browser, script blocked) we fall back to a plain button that opens the
 * same Google Pay sheet.
 */
export function GooglePayButton({ onClick, disabled, busy, label }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;
  const [official, setOfficial] = useState(false);

  useEffect(() => {
    const create = (googlePay as { googlePayButton?: unknown }).googlePayButton;
    if (typeof create !== "function") return;

    let cancelled = false;
    let mounted: HTMLElement | null = null;

    try {
      const created = (
        create as (opts: {
          onClick: () => void;
        }) => HTMLElement | null | Promise<HTMLElement | null>
      )({ onClick: () => clickRef.current() });

      void Promise.resolve(created)
        .then((button) => {
          if (cancelled || !button || !host.current) return;
          host.current.replaceChildren(button);
          mounted = button;
          setOfficial(true);
        })
        .catch(() => {
          /* fall back to the styled button below */
        });
    } catch {
      /* fall back to the styled button below */
    }

    return () => {
      cancelled = true;
      mounted?.remove();
    };
  }, []);

  return (
    <div className="relative min-h-11 w-full">
      <div
        ref={host}
        aria-hidden={official ? undefined : true}
        className={official ? "w-full [&>*]:w-full" : "hidden"}
      />
      {!official && (
        <button
          type="button"
          disabled={disabled}
          onClick={onClick}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-extrabold text-white disabled:opacity-60"
        >
          {busy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> Processing...
            </>
          ) : (
            (label ?? "Pay with Google Pay")
          )}
        </button>
      )}
    </div>
  );
}
