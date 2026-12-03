import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type CreatorSubscriptionOffer = Database["public"]["Tables"]["creator_subscription_settings"]["Row"];

export function parseCreatorMonthlyPrice(value: string): number | null {
  const text = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) && cents >= 50 && cents <= 999999 ? cents : null;
}

export function creatorOfferAvailable(offer: Pick<CreatorSubscriptionOffer, "enabled" | "monthly_price_cents"> | null | undefined): boolean {
  return offer?.enabled === true && typeof offer.monthly_price_cents === "number" && offer.monthly_price_cents >= 50;
}

export function formatCreatorMonthlyPrice(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export const creatorSubscriptionKey = (creatorId: string | null) => ["creator-subscription-offer", creatorId] as const;

export function useCreatorSubscriptionOffer(creatorId: string | null) {
  return useQuery({
    queryKey: creatorSubscriptionKey(creatorId),
    enabled: Boolean(creatorId),
    queryFn: async () => {
      if (!creatorId) return null;
      const { data, error } = await supabase.from("creator_subscription_settings")
        .select("*").eq("creator_id", creatorId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export async function saveCreatorSubscriptionOffer(creatorId: string, enabled: boolean, priceCents: number | null) {
  if (enabled && !creatorOfferAvailable({ enabled, monthly_price_cents: priceCents })) {
    throw new Error("Enter a monthly price of at least $0.50.");
  }
  const { data, error } = await supabase.from("creator_subscription_settings")
    .upsert({ creator_id: creatorId, enabled, monthly_price_cents: priceCents, updated_at: new Date().toISOString() })
    .select("*").single();
  if (error) throw error;
  return data;
}