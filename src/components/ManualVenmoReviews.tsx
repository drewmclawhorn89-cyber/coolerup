import { useEffect, useState } from "react";
import { Check, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { listManualVenmoReviews, reviewManualVenmo } from "@/lib/manualVenmo.functions";
import type { ManualVenmoOrder } from "@/lib/manualVenmo";

export function ManualVenmoReviews() {
  const [orders, setOrders] = useState<ManualVenmoOrder[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true);
    try {
      const result = await listManualVenmoReviews();
      if (result.error) throw new Error(result.error);
      setOrders(result.orders ?? []);
    } catch(e) { setError(e instanceof Error ? e.message : "Could not load payments."); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  async function review(id: string, approve: boolean) {
    if (approve && !window.confirm("Confirm you received the exact payment in Venmo with this order's note. Approval unlocks the purchase.")) return;
    setBusy(true); setError("");
    try {
      const result = await reviewManualVenmo({ data: { id, approve } });
      if (result.error) throw new Error(result.error);
      await load();
    } catch(e) { setError(e instanceof Error ? e.message : "Could not review payment."); }
    finally { setBusy(false); }
  }
  return <section className="space-y-3">
    <div className="flex items-center justify-between"><h2 className="font-semibold">Venmo payments</h2><Button variant="outline" size="sm" disabled={busy} onClick={() => void load()}><RefreshCw className="h-4 w-4" /> Refresh</Button></div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!busy && !orders.length && <p className="text-sm text-muted-foreground">No payments awaiting review.</p>}
    {orders.map(order => <article key={order.id} className="space-y-2 rounded-lg border border-border p-3">
      <p className="font-semibold">{order.item_label} · ${(order.amount_cents / 100).toFixed(2)}</p>
      <p className="text-sm">Paid from @{order.metadata.payerHandle}</p>
      <p className="break-all text-xs text-muted-foreground">Payment note: {order.item_label} · {order.id}</p>
      <div className="flex gap-2"><Button disabled={busy} onClick={() => void review(order.id, true)}><Check className="h-4 w-4" /> Confirm received</Button><Button variant="outline" disabled={busy} onClick={() => void review(order.id, false)}><X className="h-4 w-4" /> Decline</Button></div>
    </article>)}
  </section>;
}