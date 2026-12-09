import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Save, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  creatorOfferAvailable,
  creatorSubscriptionKey,
  formatCreatorMonthlyPrice,
  parseCreatorMonthlyPrice,
  saveCreatorSubscriptionOffer,
  useCreatorSubscriptionOffer,
} from "@/lib/creatorSubscriptionSettings";
import {
  creatorSubscriptionFollowerRequirementText,
  useCreatorSubscriptionFollowerRequirement,
} from "@/lib/followerRequirement";

export function CreatorSubscriptionSettings() {
  const auth = useAuth();
  const creatorId = auth.user?.id ?? null;
  const query = useCreatorSubscriptionOffer(creatorId);
  const cache = useQueryClient();
  const followers = useCreatorSubscriptionFollowerRequirement();
  const [price, setPrice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setPrice(
      query.data?.monthly_price_cents ? (query.data.monthly_price_cents / 100).toFixed(2) : "",
    );
  }, [query.data]);

  async function save(enabled: boolean) {
    if (!creatorId || saving) return;
    const cents = parseCreatorMonthlyPrice(price);
    if ((enabled || price.trim() !== "") && cents === null) {
      setError("Enter a monthly price between $0.50 and $9,999.99.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const offer = await saveCreatorSubscriptionOffer(creatorId, enabled, cents);
      cache.setQueryData(creatorSubscriptionKey(creatorId), offer);
      if (!enabled && cents !== null) {
        toast.success("Monthly price saved. Turn on subscriptions above to accept members.");
      } else {
        toast.success("Creator subscription settings saved");
      }
    } catch (err) {
      const msg =
        err instanceof Error &&
        (err.message.includes("500 followers") || err.message.includes("10,000 followers"))
          ? err.message
          : "";
      setError(msg || "Couldn't save your subscription settings. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const isLiveOffer = creatorOfferAvailable(query.data);
  const activePrice =
    query.data?.monthly_price_cents != null
      ? formatCreatorMonthlyPrice(query.data.monthly_price_cents)
      : null;

  return (
    <section
      aria-label="Creator subscriptions"
      className="border-y border-border py-4 text-foreground"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Creator subscriptions</h2>
        {!query.isPending && (
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              isLiveOffer
                ? "border border-emerald-500/30 bg-emerald-500/15 text-emerald-500"
                : "border border-border bg-muted text-muted-foreground"
            }`}
          >
            {isLiveOffer && activePrice ? `On · ${activePrice}/mo` : "Off"}
          </span>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between gap-4">
        <label htmlFor="creator-subscriptions-enabled" className="text-sm font-medium">
          Allow monthly subscriptions
        </label>
        <Switch
          id="creator-subscriptions-enabled"
          aria-label="Allow monthly subscriptions"
          checked={query.data?.enabled ?? false}
          disabled={
            saving ||
            query.isPending ||
            query.isError ||
            !creatorId ||
            (!followers.met && !(query.data?.enabled ?? false))
          }
          onCheckedChange={(enabled) => void save(enabled)}
        />
      </div>
      {!followers.loading && !followers.met && (
        <p className="mt-2 text-sm text-muted-foreground">
          {creatorSubscriptionFollowerRequirementText(followers.count)}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <label htmlFor="creator-monthly-price" className="text-sm">
            Monthly price (USD)
          </label>
          <Input
            id="creator-monthly-price"
            inputMode="decimal"
            value={price}
            onChange={(event) => {
              setPrice(event.target.value);
              setError("");
            }}
            disabled={saving || query.isPending}
            placeholder="0.00"
            className="mt-2"
          />
        </div>
        <Button
          disabled={saving || query.isPending || query.isError}
          onClick={() => void save(query.data?.enabled ?? false)}
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
          price
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">Subscriber benefit: exclusive posts.</p>
      <p className="mt-2 text-xs text-muted-foreground">
        Test monthly payments are ready. Publish exclusive photos and videos in your profile’s
        Members tab. Real payments require creator payout setup.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {query.isError && (
        <Button variant="ghost" className="mt-2" onClick={() => void query.refetch()}>
          Retry loading subscription settings
        </Button>
      )}
    </section>
  );
}
