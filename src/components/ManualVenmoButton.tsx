import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import { COINS_EVENT } from "@/lib/coins";
import { type ManualVenmoOrder, manualVenmoPayUrl } from "@/lib/manualVenmo";
import {
  cancelManualVenmo,
  getManualVenmoOrder,
  startManualVenmo,
  submitManualVenmo,
} from "@/lib/manualVenmo.functions";
import { withPaymentTimeout } from "@/lib/paymentTimeout";
import type { StripeIntentRequest } from "@/lib/stripe.functions";
import { ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function ManualVenmoButton({
  request,
  disabled,
  onApproved,
}: {
  request: StripeIntentRequest;
  disabled?: boolean | undefined;
  onApproved?: ((order: ManualVenmoOrder) => void | Promise<void>) | undefined;
}) {
  const auth = useAuth();
  const inFlight = useRef(false);
  const [order, setOrder] = useState<ManualVenmoOrder | null>(null);
  const [payer, setPayer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const orderId = order?.id;
  const orderStatus = order?.status;
  const submitted = order?.metadata.submitted;
  const approvedId = useRef<string | null>(null);
  useEffect(() => {
    if (!orderId || orderStatus !== "pending" || !submitted) return;
    let alive = true;
    const refresh = async () => {
      try {
        const result = await getManualVenmoOrder({ data: { id: orderId } });
        if (!alive || !result.order) return;
        setOrder(result.order);
        if (result.order.status === "approved" && approvedId.current !== result.order.id) {
          approvedId.current = result.order.id;
          void refreshAccountSubscription(auth.handle);
          window.dispatchEvent(new Event(COINS_EVENT));
          await onApproved?.(result.order);
        }
      } catch {
        /* Retry while review is pending. */
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [orderId, orderStatus, submitted, auth.handle, onApproved]);

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach payments.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const url = order ? manualVenmoPayUrl(order) : "";
  return (
    <div className="space-y-2">
      {!order ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={disabled || busy}
          onClick={() =>
            void run(async () => {
              // Reserve a tab during the user gesture so popup blockers do not eat the
              // async server response. A normal link remains available if it is blocked.
              const paymentWindow = window.open("about:blank", "_blank");
              if (paymentWindow) paymentWindow.opener = null;
              try {
                const result = await withPaymentTimeout(startManualVenmo({ data: request }));
                if (result.error || !result.order)
                  throw new Error(result.error || "Could not create your Venmo order.");
                setOrder(result.order);
                if (paymentWindow) paymentWindow.location.replace(manualVenmoPayUrl(result.order));
              } catch (error) {
                paymentWindow?.close();
                throw error;
              }
            })
          }
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ExternalLink className="h-4 w-4" />
          )}{" "}
          Pay with Venmo
        </Button>
      ) : (
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-sm font-semibold">
            {order.item_label} · ${(order.amount_cents / 100).toFixed(2)}
          </p>
          {order.status === "approved" ? (
            <p role="status" className="text-sm font-semibold">
              Payment approved.{" "}
              {request.purpose === "giftcard" || request.purpose === "subscription_gift"
                ? "View delivery status or your gift code in My Gift Cards."
                : "Your purchase is unlocked."}
            </p>
          ) : order.status === "declined" ? (
            <p role="status" className="text-sm text-destructive">
              Payment not confirmed. Contact the account owner with your payment note.
            </p>
          ) : order.metadata.submitted ? (
            <p role="status" className="text-sm text-muted-foreground">
              Payment submitted for review. Your purchase stays locked until payment is confirmed.
            </p>
          ) : (
            <>
              <p className="break-all text-xs text-muted-foreground">
                Payment note: Coolerup order {order.id}
              </p>
              <Button asChild className="w-full">
                <a href={url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4" /> Pay with Venmo · @{order.metadata.recipient}
                </a>
              </Button>
              <Input
                aria-label="Your Venmo username"
                placeholder="Your Venmo username"
                value={payer}
                onChange={(e) => setPayer(e.target.value)}
              />
              <Button
                className="w-full"
                disabled={busy || !payer.trim()}
                onClick={() =>
                  void run(async () => {
                    const result = await submitManualVenmo({
                      data: { id: order.id, payerHandle: payer },
                    });
                    if (result.error) throw new Error(result.error);
                    setOrder({ ...order, metadata: { ...order.metadata, submitted: true } });
                  })
                }
              >
                I paid — submit for review
              </Button>
              <p className="text-xs text-muted-foreground">
                Manual approval required.{" "}
                {request.purpose === "plan"
                  ? `${request.billing === "yearly" ? "Yearly plans last 365 days" : "Monthly plans last 30 days"} and do not renew automatically.`
                  : "Nothing is delivered or unlocked until payment is confirmed."}
              </p>
              <Button
                variant="ghost"
                className="w-full"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const result = await cancelManualVenmo({ data: { id: order.id } });
                    if (result.error) throw new Error(result.error);
                    setOrder(null);
                  })
                }
              >
                Cancel unpaid order
              </Button>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
