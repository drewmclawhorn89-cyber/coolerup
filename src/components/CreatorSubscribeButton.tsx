import { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CalendarDays } from "lucide-react";
import { creatorOfferAvailable, formatCreatorMonthlyPrice, useCreatorSubscriptionOffer } from "@/lib/creatorSubscriptionSettings";

export function CreatorSubscribeButton({ creatorId, username, isOwn }: { creatorId: string; username: string; isOwn: boolean }) {
  const auth = useAuth();
  const { data: offer } = useCreatorSubscriptionOffer(creatorId);
  const [open, setOpen] = useState(false);
  if (!creatorOfferAvailable(offer) || !offer?.monthly_price_cents) return null;
  const price = formatCreatorMonthlyPrice(offer.monthly_price_cents);
  return <>
    <Button variant="outline" className="max-w-full" onClick={() => setOpen(true)} aria-label={`Subscribe to @${username}`}><CalendarDays className="size-4" />Subscribe · {price}/month</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>Subscribe to @{username}</DialogTitle></DialogHeader>
        <p className="text-lg font-semibold">{price} / month</p>
        <p className="text-sm text-muted-foreground">Exclusive posts from @{username}.</p>
        {isOwn ? <p className="text-sm">This is your subscription offer. You can't subscribe to yourself.</p> : <p className="text-sm">Monthly payments aren't available yet. No payment will be taken.</p>}
        {!auth.user && <Button onClick={() => { setOpen(false); void auth.signIn(); }}>Sign in</Button>}
        <Button variant="outline" onClick={() => setOpen(false)}>Close</Button>
      </DialogContent>
    </Dialog>
  </>;
}