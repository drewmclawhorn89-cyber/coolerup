import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { StripeIntentRequest } from "@/lib/stripe.functions";
import { venmoPurchaseDetails, type ManualVenmoOrder } from "@/lib/manualVenmo";
import { DEFAULT_VENMO_RECIPIENT, normalizeVenmoHandle } from "@/lib/venmo";

export const startManualVenmo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: StripeIntentRequest) => data)
  .handler(async ({ data, context }) => {
    const item = venmoPurchaseDetails(data);
    if (!item) return { error: "Venmo is available for app plans and coin packs only." };
    const recipient = normalizeVenmoHandle(
      process.env["VENMO_RECIPIENT"] ?? DEFAULT_VENMO_RECIPIENT,
    );
    if (!recipient) return { error: "Venmo recipient is not configured." };
    const { data: existing } = await context.supabase
      .from("pending_purchases")
      .select("*")
      .eq("user_id", context.userId)
      .eq("item_id", item.itemId)
      .eq("item_type", item.itemType)
      .eq("status", "pending")
      .contains("metadata", { method: "venmo" })
      .limit(1)
      .maybeSingle();
    if (existing) return { order: existing as unknown as ManualVenmoOrder };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: order, error } = await supabaseAdmin
      .from("pending_purchases")
      .insert({
        user_id: context.userId,
        item_id: item.itemId,
        item_type: item.itemType,
        item_label: item.label,
        amount_cents: item.cents,
        amount: item.cents / 100,
        status: "pending",
        metadata: {
          method: "venmo",
          coins: item.coins,
          recipient,
          submitted: false,
          ...("billing" in item ? { billing: item.billing } : {}),
        },
      })
      .select("*")
      .single();
    if (error || !order) return { error: "Could not create your Venmo order." };
    return { order: order as unknown as ManualVenmoOrder };
  });

export const submitManualVenmo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { id: string; payerHandle: string }) => data)
  .handler(async ({ data, context }) => {
    const payer = normalizeVenmoHandle(data.payerHandle);
    if (!payer) return { error: "Enter the Venmo username you paid from." };
    const { data: order } = await context.supabase
      .from("pending_purchases")
      .select("*")
      .eq("user_id", context.userId)
      .eq("id", data.id)
      .eq("status", "pending")
      .maybeSingle();
    const metadata = order?.metadata;
    if (
      !order ||
      !metadata ||
      typeof metadata !== "object" ||
      Array.isArray(metadata) ||
      metadata["method"] !== "venmo"
    )
      return { error: "Order not found." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("pending_purchases")
      .update({
        metadata: { ...metadata, payerHandle: payer, submitted: true },
        updated_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .eq("user_id", context.userId)
      .eq("status", "pending");
    return error ? { error: "Could not submit your payment for review." } : { ok: true };
  });

export const cancelManualVenmo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { id: string }) => data)
  .handler(async ({ data, context }) => {
    const { data: order } = await context.supabase
      .from("pending_purchases")
      .select("id")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .eq("status", "pending")
      .contains("metadata", { method: "venmo", submitted: false })
      .maybeSingle();
    if (!order) return { error: "Submitted payments cannot be canceled here." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("pending_purchases")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .eq("status", "pending")
      .contains("metadata", { method: "venmo", submitted: false });
    return error ? { error: "Could not cancel order." } : { ok: true };
  });

export const listManualVenmoReviews = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: admin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!admin) return { error: "Admins only." };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("pending_purchases")
      .select("*")
      .eq("status", "pending")
      .contains("metadata", { method: "venmo", submitted: true })
      .order("created_at", { ascending: false })
      .limit(200);
    return error
      ? { error: "Could not load payments." }
      : { orders: data as unknown as ManualVenmoOrder[] };
  });

export const getManualVenmoOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { id: string }) => data)
  .handler(async ({ data, context }) => {
    const { data: order, error } = await context.supabase
      .from("pending_purchases")
      .select("*")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .contains("metadata", { method: "venmo" })
      .maybeSingle();
    return error || !order
      ? { error: "Order not found." }
      : { order: order as unknown as ManualVenmoOrder };
  });

export const reviewManualVenmo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: { id: string; approve: boolean }) => {
    if (typeof data.approve !== "boolean") throw new Error("Choose approve or decline.");
    return data;
  })
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("review_manual_venmo_purchase", {
      p_order_id: data.id,
      p_approve: data.approve,
    });
    return error ? { error: error.message } : { ok: true };
  });
