import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { DEFAULT_VENMO_RECIPIENT, amountString, normalizeVenmoHandle } from "@/lib/venmo";

export const OWNER_HANDLE = "drewmclawhorn3";
export const WAITING_FOR_APPROVAL_MESSAGE = "Waiting for approval";
export const PAYMENT_NOT_FOUND_MESSAGE = "Payment not found";
export const PURCHASE_APPROVED_MESSAGE = "Approved — unlocked on your account";

export type PendingPurchaseItemType =
  | "plus"
  | "pro"
  | "vip"
  | "subscription"
  | "creator_membership"
  | "paid_video"
  | "coins"
  | "gift"
  | "subscription_gift";

export type PendingPurchaseStatus = "pending" | "approved" | "declined";

export type PendingPurchaseMetadata = {
  planId?: string;
  creatorId?: string;
  creatorHandle?: string;
  videoId?: string;
  kind?: "short" | "full";
  title?: string;
  packId?: string;
  coins?: number;
  coinVenmoOrderId?: string;
  referenceCode?: string;
  cardId?: string;
  amount?: number;
  months?: number;
  recipientEmail?: string;
  giftCardOrderId?: string;
  generatedCode?: string;
};

export type PendingPurchaseRow = {
  id: string;
  user_id: string;
  item_type: PendingPurchaseItemType;
  item_id: string;
  item_label: string;
  amount: number;
  amount_cents: number;
  status: PendingPurchaseStatus;
  metadata: PendingPurchaseMetadata;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AdminPendingPurchaseRow = PendingPurchaseRow & {
  buyer_handle: string | null;
  buyer_display_name: string | null;
  buyer_avatar_url: string | null;
};

export type PreparedVenmoPurchase = {
  ok: true;
  recipient: string;
  amountCents: number;
  amountUsd: string;
  itemType: PendingPurchaseItemType;
  itemId: string;
  itemLabel: string;
  note: string;
  venmoUrl: string;
  appUrl: string;
  metadata: PendingPurchaseMetadata;
};

export const PENDING_PURCHASES_EVENT = "coolerup-pending-purchases-change";

export function notifyPendingPurchasesChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PENDING_PURCHASES_EVENT));
  }
}

const notifiedApprovedIds = new Set<string>();

/** Returns true the first time this purchase ID is toasted in the current tab. */
export function claimApprovedNotification(purchaseId: string): boolean {
  if (!purchaseId || notifiedApprovedIds.has(purchaseId)) return false;
  notifiedApprovedIds.add(purchaseId);
  return true;
}

export function buildPendingPurchaseVenmoLinks(opts: {
  recipient?: string | null;
  amountCents: number;
  note: string;
}): { recipient: string; amountUsd: string; venmoUrl: string; appUrl: string } {
  const recipient = normalizeVenmoHandle(opts.recipient) ?? DEFAULT_VENMO_RECIPIENT;
  const amountUsd = amountString(opts.amountCents);
  const params = new URLSearchParams({
    txn: "pay",
    recipients: recipient,
    amount: amountUsd,
    note: opts.note,
  });
  return {
    recipient,
    amountUsd,
    venmoUrl: `https://venmo.com/?${params.toString()}`,
    appUrl: `venmo://paycharge?${params.toString()}`,
  };
}

export function subscriptionItemTypeForPlan(planId: string): PendingPurchaseItemType {
  if (planId === "plus") return "plus";
  if (planId === "pro") return "pro";
  if (planId === "vip") return "vip";
  return "subscription";
}

export function formatPendingPurchaseType(type: PendingPurchaseItemType | string): string {
  switch (type) {
    case "plus":
      return "Coolerup Plus";
    case "pro":
      return "Coolerup Pro";
    case "vip":
      return "Coolerup VIP";
    case "subscription":
      return "Subscription";
    case "creator_membership":
      return "Creator Membership";
    case "paid_video":
      return "Paid Video";
    case "coins":
      return "Coins";
    case "gift":
      return "Gift Card";
    case "subscription_gift":
      return "Subscription Gift";
    default:
      return "Purchase";
  }
}

export function isOwnerHandle(handle: string | null | undefined): boolean {
  return (handle ?? "").trim().replace(/^@+/, "").toLowerCase() === OWNER_HANDLE;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

/**
 * Watches the user's latest `pending_purchases` row for a specific item so
 * `"Waiting for approval"`, `"Payment not found"`, and live unlocks sync across
 * all tabs and devices without refreshing.
 */
export function usePendingPurchaseStatus({
  userId,
  itemType,
  itemId,
  enabled = true,
  onApproved,
  onDeclined,
}: {
  userId?: string | null | undefined;
  itemType: PendingPurchaseItemType;
  itemId: string;
  enabled?: boolean | undefined;
  onApproved?: ((row: PendingPurchaseRow) => void) | undefined;
  onDeclined?: ((row: PendingPurchaseRow) => void) | undefined;
}) {
  const [purchase, setPurchaseState] = useState<PendingPurchaseRow | null>(null);
  const [loading, setLoading] = useState(false);

  const prevStatusRef = useRef<PendingPurchaseStatus | null>(null);
  const purchaseRef = useRef<PendingPurchaseRow | null>(null);
  const localSetAtRef = useRef<number>(0);
  const onApprovedRef = useRef(onApproved);
  const onDeclinedRef = useRef(onDeclined);
  onApprovedRef.current = onApproved;
  onDeclinedRef.current = onDeclined;

  const setPurchase = useCallback((next: PendingPurchaseRow | null) => {
    localSetAtRef.current = next ? Date.now() : 0;
    purchaseRef.current = next;
    prevStatusRef.current = next?.status ?? null;
    setPurchaseState(next);
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled || !userId || !itemId) {
      purchaseRef.current = null;
      setPurchaseState(null);
      return null;
    }
    try {
      setLoading(true);
      const { myPendingPurchases } = await import("@/lib/pendingPurchases.functions");
      const rows = await myPendingPurchases({ data: { itemType, itemId } });
      const latest = rows[0] ?? null;

      // Guard against immediate read-after-write lag or event ping-pong
      // wiping out a freshly created pending row.
      if (!latest && purchaseRef.current?.status === "pending" && Date.now() - localSetAtRef.current < 5_000) {
        return purchaseRef.current;
      }

      const prev = prevStatusRef.current;
      prevStatusRef.current = latest?.status ?? null;
      purchaseRef.current = latest;
      setPurchaseState(latest);

      if (latest && prev === "pending" && latest.status === "approved") {
        onApprovedRef.current?.(latest);
      } else if (latest && prev === "pending" && latest.status === "declined") {
        onDeclinedRef.current?.(latest);
      }
      return latest;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, [enabled, userId, itemType, itemId]);

  useEffect(() => {
    prevStatusRef.current = null;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!enabled || !userId || !itemId) return;
    const onChange = () => void refresh();
    window.addEventListener(PENDING_PURCHASES_EVENT, onChange);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      if (isUuid(userId) && typeof supabase.channel === "function") {
        channel = supabase
          .channel(`pending-purchase:${userId}:${itemType}:${itemId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "pending_purchases",
              filter: `user_id=eq.${userId}`,
            },
            () => {
              void refresh();
            },
          )
          .subscribe();
      }
    } catch {
      // Realtime optional in unit tests / offline mode
    }

    return () => {
      window.removeEventListener(PENDING_PURCHASES_EVENT, onChange);
      if (channel && typeof supabase.removeChannel === "function") {
        void supabase.removeChannel(channel);
      }
    };
  }, [enabled, userId, itemType, itemId, refresh]);

  useEffect(() => {
    if (!enabled || !userId || purchase?.status !== "pending") return;
    const timer = window.setInterval(() => void refresh(), 6_000);
    return () => window.clearInterval(timer);
  }, [enabled, userId, purchase?.status, refresh]);

  return { purchase, setPurchase, loading, refresh };
}
