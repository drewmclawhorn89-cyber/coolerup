import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Gift, X } from "lucide-react";
import { ManualVenmoCheckout } from "@/components/ManualVenmoCheckout";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { giftCardStatus } from "@/lib/giftcards.functions";
import {
  formatUsd,
  giftCardPriceCents,
  isEmail,
  type GiftCardBrand,
  type GiftCardOrder,
} from "@/lib/giftcards";
import { withPaymentTimeout } from "@/lib/paymentTimeout";
import { notifyPendingPurchasesChanged } from "@/lib/pendingPurchases";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";
import { toast } from "sonner";

type Props = {
  /** The card being bought. `null` closes the sheet. */
  card: GiftCardBrand | null;
  /** Optional pre-selected whole-dollar amount (falls back to the card's default). */
  initialAmount?: number | null;
  handle?: string | null;
  userId?: string | null | undefined;
  onClose: () => void;
  onPurchased?: (order: GiftCardOrder) => void;
  onSignIn?: () => void;
};

/**
 * Gift card checkout via manual Venmo approval.
 *
 * Black background, white text, zero Stripe, no button tap color change,
 * working X / Close button, 10-second timeout.
 */
export function GiftCardSheet({
  card,
  initialAmount,
  handle,
  userId,
  onClose,
  onPurchased,
  onSignIn,
}: Props) {
  const open = Boolean(card);
  const [amount, setAmount] = useState<number>(0);
  const [email, setEmail] = useState("");
  const [checking, setChecking] = useState(false);
  const [venmoAvailable, setVenmoAvailable] = useState<boolean>(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [venmoRecipient, setVenmoRecipient] = useState<string | null>(DEFAULT_VENMO_RECIPIENT);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [deliveredOrder, setDeliveredOrder] = useState<GiftCardOrder | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !card) return;
    const preferred =
      initialAmount && card.amounts.includes(initialAmount)
        ? initialAmount
        : (card.amounts[1] ?? card.amounts[0] ?? 25);
    setAmount(preferred);
    setDeliveredOrder(null);
    setCopied(false);
    setChecking(true);

    let alive = true;
    withPaymentTimeout(
      giftCardStatus().catch(() => ({
        providerConfigured: false,
        venmoConfigured: Boolean(DEFAULT_VENMO_RECIPIENT),
        venmoRecipient: DEFAULT_VENMO_RECIPIENT,
      })),
      4_000,
    )
      .then((status) => {
        if (!alive) return;
        setVenmoAvailable(status?.venmoConfigured !== false);
        setVenmoRecipient(status?.venmoRecipient ?? DEFAULT_VENMO_RECIPIENT);
      })
      .catch(() => {
        if (!alive) return;
        setVenmoAvailable(Boolean(DEFAULT_VENMO_RECIPIENT));
        setVenmoRecipient(DEFAULT_VENMO_RECIPIENT);
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    if (typeof supabase?.auth?.getUser === "function") {
      supabase.auth
        .getUser()
        .then(({ data }) => {
          if (!alive) return;
          if (data.user?.id) setSessionUserId(data.user.id);
          const accountEmail = data.user?.email;
          if (accountEmail) setEmail((cur) => cur || accountEmail);
        })
        .catch(() => {});
    }

    return () => {
      alive = false;
    };
  }, [open, card, initialAmount]);

  if (!card) return null;

  const priceCents = giftCardPriceCents(card.id, amount) ?? 0;
  const trimmedEmail = email.trim().toLowerCase();
  const emailOk = isEmail(trimmedEmail);
  const resolvedUserId = userId ?? sessionUserId ?? null;

  const copyCode = async () => {
    if (!deliveredOrder?.code) return;
    try {
      await navigator.clipboard.writeText(deliveredOrder.code);
      setCopied(true);
      toast.success("Code copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy — highlight the code manually");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        hideClose
        className="max-h-[88dvh] overflow-y-auto border-white/20 bg-black text-white sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-2 text-white">
              <Gift className="h-5 w-5 text-white" />
              {deliveredOrder ? "Your gift card" : `${card.name} gift card`}
            </DialogTitle>
            <DialogDescription className="text-white/70">
              {deliveredOrder
                ? `Saved to your account · ${deliveredOrder.recipient_email}`
                : `${card.blurb} · delivered to your account & email`}
            </DialogDescription>
          </DialogHeader>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {deliveredOrder ? (
          <div className="space-y-4">
            <div className={`rounded-2xl bg-gradient-to-br ${card.face} p-5 text-white shadow-lg`}>
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs uppercase tracking-widest text-white/75">Gift card</p>
                  <p className="font-display text-2xl">{card.name}</p>
                </div>
                <span className="text-3xl">{card.emoji}</span>
              </div>
              <p className="mt-6 font-mono text-2xl tracking-wider">
                {formatUsd(deliveredOrder.amount_cents)}
              </p>
            </div>

            {deliveredOrder.code && (
              <div className="rounded-xl border border-white/20 bg-black p-4">
                <p className="text-xs uppercase tracking-wide text-white/60">Redemption code</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="break-all font-mono text-base font-bold text-white">
                    {deliveredOrder.code}
                  </code>
                  <button
                    type="button"
                    aria-label="Copy code"
                    onClick={() => void copyCode()}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/25 bg-black text-white"
                  >
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </button>
                </div>
                {deliveredOrder.redemption_url ? (
                  <a
                    href={deliveredOrder.redemption_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex items-center gap-1 text-sm text-white underline"
                  >
                    Redeem on {card.name} <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-sm font-semibold text-white">Choose an amount</p>
              <div className="grid grid-cols-3 gap-2">
                {card.amounts.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setAmount(value)}
                    className={`rounded-xl border py-3 text-sm font-bold ${
                      amount === value
                        ? "border-white bg-black text-white underline underline-offset-4"
                        : "border-white/20 bg-black text-white/75"
                    }`}
                  >
                    ${value}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="gift-email" className="mb-1 block text-sm font-semibold text-white">
                Deliver to
              </label>
              <input
                id="gift-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-white/25 bg-black px-3 py-2 text-sm text-white placeholder:text-white/40 outline-none"
              />
              <p className="mt-1 text-xs text-white/60">
                The code saves to My Gift Cards and is delivered for this email.
              </p>
            </div>

            <div className="rounded-xl border border-white/20 bg-black p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-white/70">Card value</span>
                <span className="font-semibold text-white">{formatUsd(priceCents)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-white/70">Fees</span>
                <span className="font-semibold text-white">$0.00</span>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-white/15 pt-2">
                <span className="font-semibold text-white">Total today</span>
                <span className="font-display text-lg text-white">{formatUsd(priceCents)}</span>
              </div>
            </div>

            {(!handle || !resolvedUserId) && (
              <div className="space-y-2 rounded-xl border border-white/20 bg-black p-3 text-sm text-white">
                <p>Sign in first so this gift card saves to your account.</p>
                <button
                  type="button"
                  onClick={() => onSignIn?.()}
                  className="h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                >
                  Sign in
                </button>
              </div>
            )}

            {checking ? (
              <div className="py-2 text-center text-sm text-white/70">Loading payment details…</div>
            ) : (
              <ManualVenmoCheckout
                userId={resolvedUserId}
                itemType="gift"
                itemId={`${card.id}:${amount}:${trimmedEmail || "recipient"}`}
                itemLabel={`${card.name} Gift Card ($${amount})`}
                amountCents={priceCents}
                venmoRecipient={venmoRecipient}
                venmoAvailable={venmoAvailable}
                note={`${card.name} $${amount} gift card for ${trimmedEmail || "recipient"}`}
                metadata={{ cardId: card.id, amount, recipientEmail: trimmedEmail }}
                disabled={!emailOk}
                disabledMessage={
                  email.trim() && !emailOk
                    ? "Enter a valid email address so we know where to send the code."
                    : !email.trim()
                      ? "Enter a delivery email above before tapping I Paid."
                      : null
                }
                repeatable
                onSignIn={onSignIn}
                onClose={onClose}
                onSubmitted={(row) => {
                  notifyPendingPurchasesChanged();
                  const order: GiftCardOrder = {
                    id: row.metadata.giftCardOrderId ?? row.id,
                    card_id: card.id,
                    card_name: row.item_label,
                    amount_cents: row.amount_cents,
                    recipient_email: trimmedEmail,
                    status: "pending",
                    code: null,
                    redemption_url: null,
                    created_at: row.created_at,
                  };
                  onPurchased?.(order);
                }}
                onApproved={async (row) => {
                  notifyPendingPurchasesChanged();
                  let nextOrder: GiftCardOrder | null = null;
                  if (row.metadata.giftCardOrderId && typeof supabase?.from === "function") {
                    const { data } = await supabase
                      .from("gift_card_orders")
                      .select("id, card_id, card_name, amount_cents, recipient_email, status, code, redemption_url, created_at")
                      .eq("id", row.metadata.giftCardOrderId)
                      .maybeSingle();
                    if (data) {
                      nextOrder = data as unknown as GiftCardOrder;
                    }
                  }
                  if (!nextOrder) {
                    nextOrder = {
                      id: row.metadata.giftCardOrderId ?? row.id,
                      card_id: card.id,
                      card_name: row.item_label,
                      amount_cents: row.amount_cents,
                      recipient_email: row.metadata.recipientEmail ?? trimmedEmail,
                      status: "delivered",
                      code: row.metadata.generatedCode ?? null,
                      redemption_url: null,
                      created_at: row.created_at,
                    };
                  }
                  setDeliveredOrder(nextOrder);
                  onPurchased?.(nextOrder);
                }}
              />
            )}

            <p className="text-[11px] leading-relaxed text-white/60">
              Gift cards save to your account once your Venmo payment is approved.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
