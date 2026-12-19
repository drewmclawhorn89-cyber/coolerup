import { ManualVenmoButton } from "@/components/ManualVenmoButton";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { COIN_PACKS, usdFromCents, type CoinPack } from "@/lib/coins";
import { ArrowLeft, Coins, ShieldCheck, X } from "lucide-react";
import { useState } from "react";

/** Coin top-ups use the same reviewed Venmo order in LIVE and the wallet. */
export function LiveCoinSheet({
  open,
  onOpenChange,
  balance,
  signedIn,
  onSignIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  balance: number | null;
  signedIn: boolean;
  onOrderCreated?: (order: unknown) => void;
  onSignIn: () => void;
}) {
  const [selected, setSelected] = useState<CoinPack | null>(null);
  const close = () => {
    setSelected(null);
    onOpenChange(false);
  };
  return (
    <Drawer open={open} onOpenChange={(next) => !next && close()}>
      <DrawerContent className="max-h-[82dvh] overflow-y-auto border-t border-white/15 bg-black text-white">
        <div className="mx-auto w-full max-w-md space-y-4 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <DrawerTitle>Buy coins</DrawerTitle>
              <DrawerDescription>Pay with Venmo, then return for payment review.</DrawerDescription>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={close}
              className="rounded-full border border-white/25 p-2"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="text-sm text-white/70">Balance: {(balance ?? 0).toLocaleString()} coins</p>
          {selected ? (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="flex items-center gap-1 text-xs"
              >
                <ArrowLeft className="h-4 w-4" /> Back to packs
              </button>
              <p className="font-bold">
                {selected.label} · {usdFromCents(selected.cents)}
              </p>
              <ManualVenmoButton
                key={selected.id}
                request={{ purpose: "coins", packId: selected.id }}
              />
            </div>
          ) : (
            <div className="space-y-2">
              {COIN_PACKS.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => (signedIn ? setSelected(pack) : onSignIn())}
                  className="flex w-full items-center gap-3 rounded-2xl border border-white/20 p-3 text-left"
                >
                  <Coins className="h-5 w-5 text-yellow-400" />
                  <span className="flex-1 font-bold">{pack.label}</span>
                  <span className="text-sm">{usdFromCents(pack.cents)}</span>
                </button>
              ))}
            </div>
          )}
          <p className="flex gap-2 text-xs text-white/60">
            <ShieldCheck className="h-4 w-4 shrink-0" /> Coins credit only after an administrator
            confirms the payment. Existing coin gifts and tips are unchanged.
          </p>
          <button
            type="button"
            onClick={close}
            className="h-11 w-full rounded-xl border border-white/25 font-bold"
          >
            Close
          </button>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
