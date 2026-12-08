import { useEffect, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { StripeIntentRequest } from "@/lib/stripe.functions";
import { type ManualVenmoOrder, venmoPurchaseDetails } from "@/lib/manualVenmo";
import { startManualVenmo, submitManualVenmo, cancelManualVenmo, getManualVenmoOrder } from "@/lib/manualVenmo.functions";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import { COINS_EVENT } from "@/lib/coins";
import { useAuth } from "@/hooks/useAuth";

export function ManualVenmoButton({ request, disabled }: { request: StripeIntentRequest; disabled?: boolean | undefined }) {
  const auth = useAuth();
  const [order, setOrder] = useState<ManualVenmoOrder | null>(null);
  const [payer, setPayer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!order || order.status !== "pending" || !order.metadata.submitted) return;
    let alive = true;
    const refresh = async () => {
      try {
        const result = await getManualVenmoOrder({ data: { id: order.id } });
        if (!alive || !result.order) return;
        setOrder(result.order);
        if (result.order.status === "approved") {
          void refreshAccountSubscription(auth.handle);
          window.dispatchEvent(new Event(COINS_EVENT));
        }
      } catch { /* Retry while review is pending. */ }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [order?.id, order?.status, order?.metadata.submitted, auth.handle]);
  if (!venmoPurchaseDetails(request)) return null;
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : "Could not reach payments."); }
    finally { setBusy(false); }
  }
  const url = order ? `https://venmo.com/?${new URLSearchParams({ txn: "pay", recipients: order.metadata.recipient ?? "", amount: (order.amount_cents / 100).toFixed(2), note: `${order.item_label} · ${order.id}` })}` : "";
  return <div className="space-y-2">
    {!order ? <Button variant="outline" className="w-full" disabled={disabled || busy} onClick={() => void run(async () => {
      const result = await startManualVenmo({ data: request });
      if (result.error) throw new Error(result.error);
      setOrder(result.order ?? null);
    })}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />} Pay with Venmo</Button> :
    <div className="space-y-2 border-t border-border pt-3">
      <p className="text-sm font-semibold">{order.item_label} · ${(order.amount_cents / 100).toFixed(2)}</p>
      {order.status === "approved" ? <p role="status" className="text-sm font-semibold">Payment approved — your purchase is unlocked.</p> : order.status === "declined" ? <p role="status" className="text-sm text-destructive">Payment not confirmed. Contact the account owner with your payment note.</p> : order.metadata.submitted ? <p role="status" className="text-sm text-muted-foreground">Payment submitted for review. Your purchase stays locked until payment is confirmed.</p> : <>
        <p className="break-all text-xs text-muted-foreground">Payment note: {order.item_label} · {order.id}</p>
        <Button asChild className="w-full"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /> Open Venmo · @{order.metadata.recipient}</a></Button>
        <Input aria-label="Your Venmo username" placeholder="Your Venmo username" value={payer} onChange={e => setPayer(e.target.value)} />
        <Button className="w-full" disabled={busy || !payer.trim()} onClick={() => void run(async () => {
          const result = await submitManualVenmo({ data: { id: order.id, payerHandle: payer } });
          if (result.error) throw new Error(result.error);
          setOrder({ ...order, metadata: { ...order.metadata, submitted: true } });
        })}>I paid — submit for review</Button>
        <p className="text-xs text-muted-foreground">Manual approval required. {request.purpose === "plan" && request.billing === "yearly" ? "Yearly plans last 365 days" : "Monthly plans last 30 days"} and do not renew automatically.</p>
        <Button variant="ghost" className="w-full" disabled={busy} onClick={() => void run(async () => {
          const result = await cancelManualVenmo({ data: { id: order.id } });
          if (result.error) throw new Error(result.error);
          setOrder(null);
        })}>Cancel unpaid order</Button>
      </>}
    </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}