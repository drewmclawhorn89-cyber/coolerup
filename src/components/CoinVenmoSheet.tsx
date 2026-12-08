import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { ManualVenmoCheckout } from "@/components/ManualVenmoCheckout";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { supabase } from "@/integrations/supabase/client";
import { COIN_PACKS, notifyCoinsChanged } from "@/lib/coins";
import type { CoinVenmoOrderResult } from "@/lib/coins.functions";

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }> & { packId?: string };

export function CoinVenmoSheet({
  order,
  open,
  onOpenChange,
  onSubmitted,
  userId,
  onSignIn,
}: {
  order: ReadyOrder | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmitted: () => void;
  userId?: string | null | undefined;
  onSignIn?: (() => void) | undefined;
}) {
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || userId || typeof supabase?.auth?.getUser !== "function") return;
    let alive = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (alive) setSessionUserId(data.user?.id ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, userId]);

  if (!order) return null;

  const pack =
    (order.packId ? COIN_PACKS.find((p) => p.id === order.packId) : undefined) ??
    COIN_PACKS.find((p) => p.cents === order.amountCents) ??
    COIN_PACKS[0]!;

  const resolvedUserId = userId ?? sessionUserId ?? null;
  const handleClose = () => onOpenChange(false);

  return (
    <Drawer open={open} onOpenChange={(next) => !next && handleClose()}>
      <DrawerContent
        className="max-h-[88dvh] border-t border-white/20 bg-black text-white focus:outline-none"
        aria-describedby={undefined}
      >
        <DrawerTitle className="sr-only">Buy coins with Venmo</DrawerTitle>
        <DrawerDescription className="sr-only">
          Send ${order.amountUsd} to @{order.recipient} on Venmo and tap I Paid.
        </DrawerDescription>

        <div className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />

        <div className="overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <p className="font-display text-2xl font-extrabold text-white">
                ${order.amountUsd} <span className="text-sm font-bold text-white/70">for coins</span>
              </p>
              <p className="mt-0.5 text-sm text-white/75">{pack.label}</p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={handleClose}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <ManualVenmoCheckout
            userId={resolvedUserId}
            itemType="coins"
            itemId={pack.id}
            itemLabel={`${pack.label} (${pack.coins.toLocaleString()} Coins)`}
            amountCents={order.amountCents}
            venmoRecipient={order.recipient}
            venmoAvailable={Boolean(order.recipient)}
            note={order.note}
            metadata={{
              packId: pack.id,
              coins: pack.coins,
              ...(order.orderId ? { coinVenmoOrderId: order.orderId } : {}),
              ...(order.referenceCode ? { referenceCode: order.referenceCode } : {}),
            }}
            repeatable
            onSignIn={onSignIn}
            onClose={handleClose}
            onSubmitted={() => {
              onSubmitted();
            }}
            onApproved={() => {
              notifyCoinsChanged();
              onSubmitted();
            }}
          />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
