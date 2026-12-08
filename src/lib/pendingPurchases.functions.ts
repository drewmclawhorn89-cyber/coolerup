import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { packById } from "@/lib/coins";
import { paidMembershipActive } from "@/lib/creatorMembership";
import { giftCardById, giftCardPriceCents, isEmail } from "@/lib/giftcards";
import {
  OWNER_HANDLE,
  buildPendingPurchaseVenmoLinks,
  subscriptionItemTypeForPlan,
  type AdminPendingPurchaseRow,
  type PendingPurchaseItemType,
  type PendingPurchaseMetadata,
  type PendingPurchaseRow,
  type PreparedVenmoPurchase,
} from "@/lib/pendingPurchases";
import { planById, planPriceCents } from "@/lib/plans";
import {
  isSubscriptionGiftMonths,
  subscriptionGiftCardByPlanId,
  subscriptionGiftDurationLabel,
  subscriptionGiftPriceCents,
  type SubscriptionGiftPlanId,
} from "@/lib/subscriptionGiftCards";
import { generateCoolerupGiftCode } from "@/lib/subscriptionGiftCards.functions";
import { DEFAULT_VENMO_RECIPIENT, amountString, normalizeVenmoHandle } from "@/lib/venmo";

function resolveVenmoRecipient(): string | null {
  return (
    normalizeVenmoHandle(process.env["VENMO_RECIPIENT"]) ??
    normalizeVenmoHandle(DEFAULT_VENMO_RECIPIENT)
  );
}

type ServerSupabaseAdmin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];

type UntypedTableQuery = {
  select: (columns?: string) => UntypedTableQuery;
  insert: (values: Record<string, unknown> | Array<Record<string, unknown>>) => UntypedTableQuery;
  update: (values: Record<string, unknown>) => UntypedTableQuery;
  upsert: (values: Record<string, unknown>, opts?: { onConflict?: string }) => UntypedTableQuery;
  eq: (column: string, value: unknown) => UntypedTableQuery;
  ilike: (column: string, pattern: string) => UntypedTableQuery;
  in: (column: string, values: unknown[]) => UntypedTableQuery;
  neq: (column: string, value: unknown) => UntypedTableQuery;
  order: (column: string, opts?: { ascending?: boolean }) => UntypedTableQuery;
  limit: (count: number) => UntypedTableQuery;
  maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: { message?: string } | null }>;
  single: () => Promise<{ data: Record<string, unknown> | null; error: { message?: string } | null }>;
  then: (
    onFulfilled?: ((value: { data: Array<Record<string, unknown>> | null; error: { message?: string } | null }) => unknown) | null,
    onRejected?: ((reason: unknown) => unknown) | null,
  ) => Promise<unknown>;
};

type UntypedAdmin = {
  from: (table: string) => UntypedTableQuery;
  rpc: (
    fn: string,
    params?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message?: string } | null }>;
};

function asUntyped(admin: ServerSupabaseAdmin): UntypedAdmin {
  return admin as unknown as UntypedAdmin;
}

function normalizeRow(raw: Record<string, unknown>): PendingPurchaseRow {
  const amountCents = Number(raw["amount_cents"] ?? Math.round(Number(raw["amount"] ?? 0) * 100));
  return {
    id: String(raw["id"] ?? ""),
    user_id: String(raw["user_id"] ?? ""),
    item_type: String(raw["item_type"] ?? "subscription") as PendingPurchaseItemType,
    item_id: String(raw["item_id"] ?? ""),
    item_label: String(raw["item_label"] ?? ""),
    amount: Number(raw["amount"] ?? Number(amountString(amountCents))),
    amount_cents: amountCents,
    status: String(raw["status"] ?? "pending") as PendingPurchaseRow["status"],
    metadata:
      raw["metadata"] && typeof raw["metadata"] === "object"
        ? (raw["metadata"] as PendingPurchaseMetadata)
        : {},
    reviewed_by: (raw["reviewed_by"] as string | null | undefined) ?? null,
    reviewed_at: (raw["reviewed_at"] as string | null | undefined) ?? null,
    created_at: String(raw["created_at"] ?? new Date().toISOString()),
    updated_at: String(raw["updated_at"] ?? new Date().toISOString()),
  };
}

type ResolvedPurchaseSpec =
  | {
      ok: true;
      itemType: PendingPurchaseItemType;
      itemId: string;
      itemLabel: string;
      amountCents: number;
      note: string;
      metadata: PendingPurchaseMetadata;
    }
  | { ok: false; message: string };

async function resolvePurchaseSpec(opts: {
  admin: ServerSupabaseAdmin;
  userId: string;
  itemType: PendingPurchaseItemType;
  itemId: string;
  metadata?: PendingPurchaseMetadata | undefined;
}): Promise<ResolvedPurchaseSpec> {
  const db = asUntyped(opts.admin);
  const meta = opts.metadata ?? {};

  // 1. Plus / Pro / VIP / App Subscriptions
  if (
    opts.itemType === "plus" ||
    opts.itemType === "pro" ||
    opts.itemType === "vip" ||
    opts.itemType === "subscription"
  ) {
    const planId = (meta.planId || opts.itemId || opts.itemType).toLowerCase();
    const plan = planById(planId);
    const amountCents = planPriceCents(planId);
    if (!plan || amountCents == null || amountCents <= 0) {
      return { ok: false, message: "Unknown plan" };
    }
    const { data: buyerProfile } = await db
      .from("profiles")
      .select("handle")
      .eq("id", opts.userId)
      .maybeSingle();
    const buyerHandle = typeof buyerProfile?.["handle"] === "string" ? buyerProfile["handle"] : null;
    const itemType = subscriptionItemTypeForPlan(plan.id);
    const itemLabel = `Coolerup ${plan.label} (Monthly)`;
    return {
      ok: true,
      itemType,
      itemId: plan.id,
      itemLabel,
      amountCents,
      note: `Coolerup ${plan.label}${buyerHandle ? ` (@${buyerHandle})` : ""}`,
      metadata: { ...meta, planId: plan.id },
    };
  }

  // 2. Creator Membership
  if (opts.itemType === "creator_membership") {
    const creatorId = meta.creatorId || opts.itemId;
    if (!creatorId) return { ok: false, message: "Missing creator" };
    if (creatorId === opts.userId) {
      return { ok: false, message: "You can't subscribe to yourself." };
    }

    const [subscriberBan, creatorBan] = await Promise.all([
      db.rpc("is_banned_uid", { _uid: opts.userId }),
      db.rpc("is_banned_uid", { _uid: creatorId }),
    ]);
    if (subscriberBan.error || creatorBan.error) {
      return { ok: false, message: "Could not check account availability" };
    }
    if (subscriberBan.data || creatorBan.data) {
      return { ok: false, message: "This account is not available for subscriptions." };
    }

    const { data: offer, error: offerErr } = await db
      .from("creator_subscription_settings")
      .select("enabled, monthly_price_cents")
      .eq("creator_id", creatorId)
      .maybeSingle();
    const priceCents = Number(offer?.["monthly_price_cents"] ?? 0);
    if (offerErr || !offer || offer["enabled"] !== true || priceCents <= 0) {
      return { ok: false, message: "This creator is not accepting subscriptions." };
    }

    const { data: memberships } = (await db
      .from("creator_memberships")
      .select("status, paid_until")
      .eq("creator_id", creatorId)
      .eq("subscriber_id", opts.userId)) as unknown as {
      data: Array<{ status: string; paid_until: string | null }> | null;
    };
    if (memberships?.some((m) => paidMembershipActive(m.status, m.paid_until))) {
      return { ok: false, message: "You already subscribe to this creator." };
    }

    const { data: creator } = await db
      .from("profiles")
      .select("handle")
      .eq("id", creatorId)
      .maybeSingle();
    const creatorHandle = typeof creator?.["handle"] === "string" ? creator["handle"] : "";
    if (!creatorHandle) {
      return { ok: false, message: "Creator profile is unavailable." };
    }

    return {
      ok: true,
      itemType: "creator_membership",
      itemId: creatorId,
      itemLabel: `@${creatorHandle} Creator Membership`,
      amountCents: priceCents,
      note: `Coolerup @${creatorHandle} Membership`,
      metadata: { ...meta, creatorId, creatorHandle },
    };
  }

  // 3. Paid Video (short or full)
  if (opts.itemType === "paid_video") {
    let kind: "short" | "full" | undefined = meta.kind;
    let videoId = meta.videoId;
    if ((!kind || !videoId) && opts.itemId.includes(":")) {
      const [rawKind, rawId] = opts.itemId.split(":", 2);
      if ((rawKind === "short" || rawKind === "full") && rawId) {
        kind = rawKind;
        videoId = rawId;
      }
    }
    if (!videoId || (kind !== "short" && kind !== "full")) {
      return { ok: false, message: "Unknown video" };
    }

    const table = kind === "full" ? "full_videos" : "videos";
    const selectCols =
      kind === "full" ? "id, user_id, is_paid, price_cents, title" : "id, user_id, is_paid, price_cents, caption";
    const { data: row, error: vidErr } = await db
      .from(table)
      .select(selectCols)
      .eq("id", videoId)
      .maybeSingle();
    if (vidErr || !row) {
      return { ok: false, message: "This video is no longer available" };
    }
    const priceCents = Number(row["price_cents"] ?? 0);
    if (row["is_paid"] !== true || priceCents <= 0) {
      return { ok: false, message: "This video is free" };
    }
    if (row["user_id"] === opts.userId) {
      return { ok: false, message: "This is your own video" };
    }

    const titleText = String(row[kind === "full" ? "title" : "caption"] ?? "").trim();
    const canonicalId = `${kind}:${videoId}`;
    const itemLabel = titleText ? `Paid Video: ${titleText.slice(0, 80)}` : `Paid ${kind} video`;

    return {
      ok: true,
      itemType: "paid_video",
      itemId: canonicalId,
      itemLabel,
      amountCents: priceCents,
      note: `Coolerup paid video (${kind}) #${videoId.slice(0, 8)}`,
      metadata: { ...meta, kind, videoId, ...(titleText ? { title: titleText.slice(0, 120) } : {}) },
    };
  }

  // 4. Coins
  if (opts.itemType === "coins") {
    const packId = meta.packId || opts.itemId;
    const pack = packById(packId);
    if (!pack || pack.cents <= 0) {
      return { ok: false, message: "That coin pack isn't available" };
    }
    return {
      ok: true,
      itemType: "coins",
      itemId: pack.id,
      itemLabel: `${pack.label} (${pack.coins.toLocaleString()} Coins)`,
      amountCents: pack.cents,
      note: `Coolerup ${pack.label}${meta.referenceCode ? ` ${meta.referenceCode}` : ""}`,
      metadata: { ...meta, packId: pack.id, coins: pack.coins },
    };
  }

  // 5. Retailer / Visa Gift Cards
  if (opts.itemType === "gift") {
    const parts = opts.itemId.split(":");
    const cardId = meta.cardId || parts[0] || "";
    const amount = Number(meta.amount ?? parts[1] ?? 0);
    const recipientEmail = (meta.recipientEmail || parts.slice(2).join(":") || "").trim().toLowerCase();
    const card = giftCardById(cardId);
    const priceCents = giftCardPriceCents(cardId, amount);
    if (!card || priceCents == null || !isEmail(recipientEmail)) {
      return { ok: false, message: "That gift card or delivery email isn't valid" };
    }
    const canonicalId = `${card.id}:${amount}:${recipientEmail}`;
    return {
      ok: true,
      itemType: "gift",
      itemId: canonicalId,
      itemLabel: `${card.name} Gift Card ($${amount})`,
      amountCents: priceCents,
      note: `${card.name} $${amount} gift card for ${recipientEmail}`,
      metadata: { ...meta, cardId: card.id, amount, recipientEmail },
    };
  }

  // 6. Coolerup Subscription Gift Cards
  if (opts.itemType === "subscription_gift") {
    const parts = opts.itemId.split(":");
    const planId = (meta.planId || parts[0] || "").toLowerCase();
    const months = Number(meta.months ?? parts[1] ?? 0);
    const recipientEmail = (meta.recipientEmail || parts.slice(2).join(":") || "").trim().toLowerCase();
    const card = subscriptionGiftCardByPlanId(planId);
    if (!card || !isSubscriptionGiftMonths(months) || !isEmail(recipientEmail)) {
      return { ok: false, message: "That Coolerup gift card option isn't available." };
    }
    const priceCents = subscriptionGiftPriceCents(card.planId, months);
    if (priceCents == null || priceCents <= 0) {
      return { ok: false, message: "That Coolerup gift card option isn't available." };
    }
    const durationLabel = subscriptionGiftDurationLabel(months);
    const canonicalId = `${card.planId}:${months}:${recipientEmail}`;
    const label = `${card.name} (${durationLabel})`;
    return {
      ok: true,
      itemType: "subscription_gift",
      itemId: canonicalId,
      itemLabel: label,
      amountCents: priceCents,
      note: `${label} for ${recipientEmail}`,
      metadata: { ...meta, planId: card.planId, months, recipientEmail },
    };
  }

  return { ok: false, message: "Unsupported purchase item" };
}

async function ensureProfileExists(admin: ServerSupabaseAdmin, userId: string): Promise<void> {
  if (!userId) return;
  try {
    const db = asUntyped(admin);
    const { data: existing } = await db
      .from("profiles")
      .select("id")
      .eq("id", userId)
      .maybeSingle();
    if (existing?.["id"]) return;

    const authAdmin = (
      admin as unknown as {
        auth?: {
          admin?: {
            getUserById?: (id: string) => Promise<{
              data?: {
                user?: {
                  email?: string | null;
                  user_metadata?: Record<string, unknown> | null;
                } | null;
              };
            }>;
          };
        };
      }
    ).auth?.admin;

    let baseHandle = `user_${userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "member"}`;
    let displayName = "Coolerup user";

    if (typeof authAdmin?.getUserById === "function") {
      try {
        const res = await authAdmin.getUserById(userId);
        const user = res?.data?.user;
        const meta = user?.user_metadata ?? {};
        const rawHandle =
          typeof meta["handle"] === "string"
            ? meta["handle"]
            : typeof meta["user_name"] === "string"
              ? meta["user_name"]
              : typeof user?.email === "string"
                ? user.email.split("@")[0] ?? ""
                : "";
        const cleaned = rawHandle
          .trim()
          .replace(/^@+/, "")
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, "");
        if (cleaned.length >= 3) {
          baseHandle = cleaned.slice(0, 20);
        }
        if (typeof meta["full_name"] === "string" && meta["full_name"].trim()) {
          displayName = meta["full_name"].trim().slice(0, 60);
        } else if (typeof meta["name"] === "string" && meta["name"].trim()) {
          displayName = meta["name"].trim().slice(0, 60);
        } else if (cleaned) {
          displayName = cleaned.slice(0, 40);
        }
      } catch {
        // Fallback handle/displayName above is valid
      }
    }

    const candidates = [
      baseHandle,
      `${baseHandle.slice(0, 18)}_${userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4)}`,
      `user_${userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 10)}_${Date.now().toString(36).slice(-4)}`,
    ];

    for (const candidate of candidates) {
      const { error } = await db
        .from("profiles")
        .upsert(
          {
            id: userId,
            handle: candidate,
            display_name: displayName,
          },
          { onConflict: "id" },
        );
      if (!error) return;
    }
  } catch {
    // Best-effort helper; subsequent writes will surface any real DB error
  }
}

async function verifyOwnerAccount(admin: ServerSupabaseAdmin, userId: string): Promise<boolean> {
  const db = asUntyped(admin);
  const { data: profile } = await db
    .from("profiles")
    .select("handle, is_admin")
    .eq("id", userId)
    .maybeSingle();

  const handle =
    typeof profile?.["handle"] === "string"
      ? profile["handle"].trim().replace(/^@+/, "").toLowerCase()
      : "";
  if (handle !== OWNER_HANDLE) return false;
  if (profile?.["is_admin"] === true) return true;

  const { data: roleRows } = (await db
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)) as unknown as {
    data: Array<{ role?: unknown }> | null;
  };
  if (
    roleRows?.some((row) => {
      const role = typeof row.role === "string" ? row.role.toLowerCase() : "";
      return role === "admin" || role === "owner";
    })
  ) {
    return true;
  }

  const rpcRes = await db.rpc("is_pending_purchase_owner", { _uid: userId });
  return rpcRes.data === true;
}

async function findOwnerUserId(admin: ServerSupabaseAdmin): Promise<string | null> {
  const db = asUntyped(admin);
  const { data: profile } = await db
    .from("profiles")
    .select("id")
    .ilike("handle", OWNER_HANDLE)
    .limit(1)
    .maybeSingle();
  return typeof profile?.["id"] === "string" ? profile["id"] : null;
}

async function insertNotification(
  admin: ServerSupabaseAdmin,
  row: {
    target_user_id: string;
    actor_user_id?: string | null;
    type: string;
    text: string;
    video_id?: string | null;
  },
): Promise<void> {
  try {
    const db = asUntyped(admin);
    await db.from("notifications").insert({
      target_user_id: row.target_user_id,
      actor_user_id: row.actor_user_id ?? null,
      type: row.type,
      text: row.text,
      video_id: row.video_id ?? null,
      read: false,
    });
  } catch {
    // Notifications should never block a purchase state transition
  }
}

/* -------------------------------------------------------------------------- */
/*  Buyer: Prepare Venmo checkout instructions (no pending row yet)            */
/* -------------------------------------------------------------------------- */

export const preparePendingPurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      itemType: PendingPurchaseItemType;
      itemId: string;
      metadata?: PendingPurchaseMetadata;
    }) => {
      if (!d?.itemType || !d?.itemId) throw new Error("Missing purchase details");
      return d;
    },
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<PreparedVenmoPurchase | { ok: false; message: string }> => {
      const recipient = resolveVenmoRecipient();
      if (!recipient) {
        return { ok: false, message: "Payments are unavailable right now" };
      }
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const spec = await resolvePurchaseSpec({
        admin: supabaseAdmin,
        userId: context.userId,
        itemType: data.itemType,
        itemId: data.itemId,
        metadata: data.metadata,
      });
      if (!spec.ok) return spec;

      const links = buildPendingPurchaseVenmoLinks({
        recipient,
        amountCents: spec.amountCents,
        note: spec.note,
      });

      return {
        ok: true,
        recipient: links.recipient,
        amountCents: spec.amountCents,
        amountUsd: links.amountUsd,
        itemType: spec.itemType,
        itemId: spec.itemId,
        itemLabel: spec.itemLabel,
        note: spec.note,
        venmoUrl: links.venmoUrl,
        appUrl: links.appUrl,
        metadata: spec.metadata,
      };
    },
  );

/* -------------------------------------------------------------------------- */
/*  Buyer: Tap "I Paid" -> create pending_purchases row                       */
/* -------------------------------------------------------------------------- */

export const createPendingPurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      itemType: PendingPurchaseItemType;
      itemId: string;
      metadata?: PendingPurchaseMetadata;
    }) => {
      if (!d?.itemType || !d?.itemId) throw new Error("Missing purchase details");
      return d;
    },
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: true; purchase: PendingPurchaseRow } | { ok: false; message: string }> => {
      try {
        const recipient = resolveVenmoRecipient();
        if (!recipient) {
          return { ok: false, message: "Payments are unavailable right now" };
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const db = asUntyped(supabaseAdmin);
        await ensureProfileExists(supabaseAdmin, context.userId);
        const spec = await resolvePurchaseSpec({
          admin: supabaseAdmin,
          userId: context.userId,
          itemType: data.itemType,
          itemId: data.itemId,
          metadata: data.metadata,
        });
        if (!spec.ok) return spec;

        // Deduplicate if user already has an active pending row for this exact item.
        const { data: existingPending } = await db
          .from("pending_purchases")
          .select("*")
          .eq("user_id", context.userId)
          .eq("item_type", spec.itemType)
          .eq("item_id", spec.itemId)
          .eq("status", "pending")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existingPending) {
          return { ok: true, purchase: normalizeRow(existingPending) };
        }

        const metadata: PendingPurchaseMetadata = { ...spec.metadata };

        // Ensure linked gift_card_orders row exists in "My Gift Cards" while pending.
        if (
          (spec.itemType === "gift" || spec.itemType === "subscription_gift") &&
          !metadata.giftCardOrderId &&
          metadata.recipientEmail
        ) {
          const cardId =
            spec.itemType === "subscription_gift"
              ? `sub-${metadata.planId ?? "plus"}`
              : String(metadata.cardId ?? "gift");
          const { data: orderRow } = await db
            .from("gift_card_orders")
            .insert({
              user_id: context.userId,
              card_id: cardId,
              card_name: spec.itemLabel,
              amount_cents: spec.amountCents,
              recipient_email: metadata.recipientEmail,
              status: "pending",
            })
            .select("id")
            .single();
          if (orderRow?.["id"]) {
            metadata.giftCardOrderId = String(orderRow["id"]);
          }
        }

        const amountNum = Number(amountString(spec.amountCents));
        const { data: inserted, error } = await db
          .from("pending_purchases")
          .insert({
            user_id: context.userId,
            item_type: spec.itemType,
            item_id: spec.itemId,
            item_label: spec.itemLabel,
            amount: amountNum,
            amount_cents: spec.amountCents,
            status: "pending",
            metadata,
          })
          .select("*")
          .single();

        if (error || !inserted) {
          return { ok: false, message: error?.message ?? "Couldn't record your payment." };
        }

        // Notify owner @drewmclawhorn3 in Inbox.
        const ownerId = await findOwnerUserId(supabaseAdmin);
        if (ownerId && ownerId !== context.userId) {
          await insertNotification(supabaseAdmin, {
            target_user_id: ownerId,
            actor_user_id: context.userId,
            type: "gift",
            text: `Pending Venmo purchase ($${amountString(spec.amountCents)}): ${spec.itemLabel}`,
          });
        }

        return { ok: true, purchase: normalizeRow(inserted) };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Payment did not go through",
        };
      }
    },
  );

/* -------------------------------------------------------------------------- */
/*  Buyer: Read my pending_purchases rows                                     */
/* -------------------------------------------------------------------------- */

export const myPendingPurchases = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d?: { itemType?: PendingPurchaseItemType; itemId?: string }) => d ?? {})
  .handler(async ({ data, context }): Promise<PendingPurchaseRow[]> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const db = asUntyped(supabaseAdmin);
      let query = db.from("pending_purchases").select("*").eq("user_id", context.userId);
      if (data.itemType) query = query.eq("item_type", data.itemType);
      if (data.itemId) query = query.eq("item_id", data.itemId);
      const { data: rows, error } = (await query
        .order("created_at", { ascending: false })
        .limit(50)) as unknown as {
        data: Array<Record<string, unknown>> | null;
        error: { message?: string } | null;
      };
      if (error || !Array.isArray(rows)) return [];
      return rows.map(normalizeRow);
    } catch {
      return [];
    }
  });

/* -------------------------------------------------------------------------- */
/*  Owner (@drewmclawhorn3): List pending purchases                           */
/* -------------------------------------------------------------------------- */

export const adminListPendingPurchases = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{ ok: true; rows: AdminPendingPurchaseRow[] } | { ok: false; message: string }> => {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const isOwner = await verifyOwnerAccount(supabaseAdmin, context.userId);
      if (!isOwner) {
        return { ok: false, message: `Only @${OWNER_HANDLE} can review pending purchases.` };
      }

      const db = asUntyped(supabaseAdmin);
      const { data: rows, error } = (await db
        .from("pending_purchases")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200)) as unknown as {
        data: Array<Record<string, unknown>> | null;
        error: { message?: string } | null;
      };

      if (error || !Array.isArray(rows)) {
        return { ok: false, message: error?.message ?? "Couldn't load pending purchases" };
      }

      const parsed = rows.map(normalizeRow);
      const userIds = [...new Set(parsed.map((r) => r.user_id).filter(Boolean))];
      const profileMap = new Map<
        string,
        { handle: string | null; display_name: string | null; avatar_url: string | null }
      >();

      if (userIds.length > 0) {
        const { data: profiles } = (await db
          .from("profiles")
          .select("id, handle, display_name, avatar_url")
          .in("id", userIds)) as unknown as {
          data: Array<Record<string, unknown>> | null;
        };
        for (const p of profiles ?? []) {
          const id = String(p["id"] ?? "");
          if (!id) continue;
          profileMap.set(id, {
            handle: (p["handle"] as string | null) ?? null,
            display_name: (p["display_name"] as string | null) ?? null,
            avatar_url: (p["avatar_url"] as string | null) ?? null,
          });
        }
      }

      // Pending first, then newest reviewed
      const sorted = parsed.sort((a, b) => {
        if (a.status === "pending" && b.status !== "pending") return -1;
        if (a.status !== "pending" && b.status === "pending") return 1;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });

      return {
        ok: true,
        rows: sorted.map((row) => {
          const buyer = profileMap.get(row.user_id);
          return {
            ...row,
            buyer_handle: buyer?.handle ?? null,
            buyer_display_name: buyer?.display_name ?? null,
            buyer_avatar_url: buyer?.avatar_url ?? null,
          };
        }),
      };
    },
  );

/* -------------------------------------------------------------------------- */
/*  Owner (@drewmclawhorn3): Approve or Decline & unlock on account           */
/* -------------------------------------------------------------------------- */

async function unlockApprovedPurchase(
  admin: ServerSupabaseAdmin,
  purchase: PendingPurchaseRow,
  reviewerId: string,
): Promise<{ ok: true; updatedMetadata?: PendingPurchaseMetadata } | { ok: false; message: string }> {
  const db = asUntyped(admin);
  await ensureProfileExists(admin, purchase.user_id);
  const now = new Date();
  const nowIso = now.toISOString();
  const oneMonthLater = new Date(now);
  oneMonthLater.setMonth(oneMonthLater.getMonth() + 1);
  const oneMonthIso = oneMonthLater.toISOString();

  // 1. Plus / Pro / VIP / App Subscription -> public.user_subscriptions
  if (
    purchase.item_type === "plus" ||
    purchase.item_type === "pro" ||
    purchase.item_type === "vip" ||
    purchase.item_type === "subscription"
  ) {
    const planId = (purchase.metadata.planId || purchase.item_id || purchase.item_type).toLowerCase();
    const plan = planById(planId);
    const label = plan?.label ?? planId.toUpperCase();

    const { error } = await db.from("user_subscriptions").upsert(
      {
        user_id: purchase.user_id,
        plan_id: planId,
        plan_name: label,
        status: "active",
        started_at: nowIso,
        expires_at: oneMonthIso,
        auto_renew: false,
        source: "venmo",
        updated_at: nowIso,
      },
      { onConflict: "user_id,plan_id" },
    );

    if (error) {
      return { ok: false, message: error.message ?? "Couldn't unlock subscription" };
    }

    await db
      .from("user_subscriptions")
      .update({ status: "cancelled", auto_renew: false, updated_at: nowIso })
      .eq("user_id", purchase.user_id)
      .neq("plan_id", planId);

    return { ok: true };
  }

  // 2. Creator Membership -> public.creator_memberships
  if (purchase.item_type === "creator_membership") {
    const creatorId = purchase.metadata.creatorId || purchase.item_id;
    const { data: existing } = await db
      .from("creator_memberships")
      .select("id")
      .eq("creator_id", creatorId)
      .eq("subscriber_id", purchase.user_id)
      .eq("environment", "live")
      .maybeSingle();

    if (existing?.["id"]) {
      const { error } = await db
        .from("creator_memberships")
        .update({
          status: "active",
          paid_until: oneMonthIso,
          cancel_at_period_end: false,
          stripe_customer_id: "venmo",
          stripe_subscription_id: `venmo:${purchase.id}`,
          updated_at: nowIso,
        })
        .eq("id", existing["id"]);
      if (error) return { ok: false, message: error.message ?? "Couldn't unlock membership" };
    } else {
      const { error } = await db.from("creator_memberships").insert({
        creator_id: creatorId,
        subscriber_id: purchase.user_id,
        environment: "live",
        status: "active",
        paid_until: oneMonthIso,
        cancel_at_period_end: false,
        stripe_customer_id: "venmo",
        stripe_subscription_id: `venmo:${purchase.id}`,
        updated_at: nowIso,
      });
      if (error) return { ok: false, message: error.message ?? "Couldn't unlock membership" };
    }

    return { ok: true };
  }

  // 3. Paid Video -> public.video_purchases (+ 80% creator diamonds)
  if (purchase.item_type === "paid_video") {
    let kind = purchase.metadata.kind;
    let videoId = purchase.metadata.videoId;
    if ((!kind || !videoId) && purchase.item_id.includes(":")) {
      const [rawKind, rawId] = purchase.item_id.split(":", 2);
      if ((rawKind === "short" || rawKind === "full") && rawId) {
        kind = rawKind;
        videoId = rawId;
      }
    }
    if (!videoId || (kind !== "short" && kind !== "full")) {
      return { ok: false, message: "Invalid paid video reference" };
    }

    const { data: rpcRes, error: rpcErr } = await db.rpc("grant_paid_video_purchase", {
      p_buyer: purchase.user_id,
      p_video_id: videoId,
      p_kind: kind,
      p_payment_ref: `venmo:${purchase.id}`,
    });

    if (rpcErr) {
      return { ok: false, message: rpcErr.message ?? "Couldn't unlock paid video" };
    }
    const row = (rpcRes ?? {}) as { ok?: boolean; error?: string };
    if (!row.ok) {
      return { ok: false, message: row.error ?? "Couldn't unlock paid video" };
    }
    return { ok: true };
  }

  // 4. Coins -> public.user_coins + public.coin_purchases
  if (purchase.item_type === "coins") {
    const packId = purchase.metadata.packId || purchase.item_id;
    const pack = packById(packId);
    const coins = Number(purchase.metadata.coins ?? pack?.coins ?? 0);
    if (!pack || coins <= 0) {
      return { ok: false, message: "Unknown coin pack" };
    }

    const { data: wallet } = await db
      .from("user_coins")
      .select("balance, total_recharged")
      .eq("user_id", purchase.user_id)
      .maybeSingle();

    if (wallet) {
      const curBalance = Number(wallet["balance"] ?? 0);
      const curRecharged = Number(wallet["total_recharged"] ?? 0);
      const { error: walletErr } = await db
        .from("user_coins")
        .update({
          balance: curBalance + coins,
          total_recharged: curRecharged + coins,
          updated_at: nowIso,
        })
        .eq("user_id", purchase.user_id);
      if (walletErr) {
        return { ok: false, message: walletErr.message ?? "Couldn't credit coins" };
      }
    } else {
      const { error: walletErr } = await db.from("user_coins").insert({
        user_id: purchase.user_id,
        balance: coins,
        total_recharged: coins,
        updated_at: nowIso,
      });
      if (walletErr) {
        return { ok: false, message: walletErr.message ?? "Couldn't credit coins" };
      }
    }

    await db.from("coin_purchases").upsert(
      {
        user_id: purchase.user_id,
        pack_id: pack.id,
        coins,
        amount_cents: purchase.amount_cents,
        status: "paid",
        stripe_session_id: `venmo:${purchase.id}`,
        paid_at: nowIso,
      },
      { onConflict: "stripe_session_id" },
    );

    if (purchase.metadata.coinVenmoOrderId) {
      await db
        .from("coin_venmo_orders")
        .update({
          status: "paid",
          reviewed_by: reviewerId,
          reviewed_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", purchase.metadata.coinVenmoOrderId);
    }

    return { ok: true };
  }

  // 5. Coolerup Subscription Gift Card -> subscription_codes + gift_card_orders
  if (purchase.item_type === "subscription_gift") {
    const rawPlanId = (purchase.metadata.planId || "plus").toLowerCase();
    const planId: SubscriptionGiftPlanId =
      rawPlanId === "vip" ? "vip" : rawPlanId === "pro" ? "pro" : "plus";
    const months = Number(purchase.metadata.months ?? 1);
    const dbPlan = planId === "vip" ? "premium" : planId === "pro" ? "pro" : "basic";
    const code = purchase.metadata.generatedCode || generateCoolerupGiftCode(planId);

    const { error: codeErr } = await db.from("subscription_codes").insert({
      code,
      plan: dbPlan,
      months,
      max_uses: 1,
      uses_count: 0,
      active: true,
      created_by: reviewerId,
    });
    if (codeErr) {
      return { ok: false, message: codeErr.message ?? "Couldn't mint subscription gift code" };
    }

    if (purchase.metadata.giftCardOrderId) {
      await db
        .from("gift_card_orders")
        .update({
          status: "delivered",
          code,
          redemption_url: "/redeem",
        })
        .eq("id", purchase.metadata.giftCardOrderId);
    } else if (purchase.metadata.recipientEmail) {
      await db.from("gift_card_orders").insert({
        user_id: purchase.user_id,
        card_id: `sub-${planId}`,
        card_name: purchase.item_label,
        amount_cents: purchase.amount_cents,
        recipient_email: purchase.metadata.recipientEmail,
        status: "delivered",
        code,
        redemption_url: "/redeem",
      });
    }

    return { ok: true, updatedMetadata: { ...purchase.metadata, generatedCode: code } };
  }

  // 6. Retailer / Visa Gift Card -> gift_card_orders
  if (purchase.item_type === "gift") {
    if (purchase.metadata.giftCardOrderId) {
      await db
        .from("gift_card_orders")
        .update({ status: "delivered" })
        .eq("id", purchase.metadata.giftCardOrderId);
    } else if (purchase.metadata.recipientEmail) {
      await db.from("gift_card_orders").insert({
        user_id: purchase.user_id,
        card_id: purchase.metadata.cardId ?? "gift",
        card_name: purchase.item_label,
        amount_cents: purchase.amount_cents,
        recipient_email: purchase.metadata.recipientEmail,
        status: "delivered",
      });
    }
    return { ok: true };
  }

  return { ok: false, message: "Unsupported purchase type" };
}

export const adminReviewPendingPurchase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { purchaseId: string; action: "approve" | "decline" }) => {
    if (!d?.purchaseId || typeof d.purchaseId !== "string") throw new Error("Missing purchase");
    if (d.action !== "approve" && d.action !== "decline") throw new Error("Invalid action");
    return d;
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: true; purchase: PendingPurchaseRow } | { ok: false; message: string }> => {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const isOwner = await verifyOwnerAccount(supabaseAdmin, context.userId);
        if (!isOwner) {
          return { ok: false, message: `Only @${OWNER_HANDLE} can review pending purchases.` };
        }

        const db = asUntyped(supabaseAdmin);
        const nowIso = new Date().toISOString();
        const nextStatus = data.action === "approve" ? "approved" : "declined";

        // Atomically claim the pending row so double-clicking Approve never unlocks twice.
        const { data: claimed, error: claimErr } = await db
          .from("pending_purchases")
          .update({
            status: nextStatus,
            reviewed_by: context.userId,
            reviewed_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", data.purchaseId)
          .eq("status", "pending")
          .select("*")
          .maybeSingle();

        if (claimErr || !claimed) {
          const { data: existing } = await db
            .from("pending_purchases")
            .select("*")
            .eq("id", data.purchaseId)
            .maybeSingle();
          if (!existing) return { ok: false, message: "Purchase not found" };
          return { ok: false, message: `This purchase is already ${String(existing["status"])}` };
        }

        const purchase = normalizeRow(claimed);

        if (data.action === "decline") {
          if (purchase.metadata.giftCardOrderId) {
            await db
              .from("gift_card_orders")
              .update({ status: "failed" })
              .eq("id", purchase.metadata.giftCardOrderId);
          }
          if (purchase.metadata.coinVenmoOrderId) {
            await db
              .from("coin_venmo_orders")
              .update({
                status: "rejected",
                admin_note: "Payment not found",
                reviewed_by: context.userId,
                reviewed_at: nowIso,
                updated_at: nowIso,
              })
              .eq("id", purchase.metadata.coinVenmoOrderId);
          }

          await insertNotification(supabaseAdmin, {
            target_user_id: purchase.user_id,
            actor_user_id: context.userId,
            type: "gift",
            text: `Payment not found for ${purchase.item_label} ($${amountString(purchase.amount_cents)})`,
          });

          return { ok: true, purchase };
        }

        // Approve: grant item on the buyer's account in the database.
        const unlocked = await unlockApprovedPurchase(supabaseAdmin, purchase, context.userId);
        if (!unlocked.ok) {
          // Revert back to pending if DB unlock failed so it isn't marked approved without unlocking.
          await db
            .from("pending_purchases")
            .update({
              status: "pending",
              reviewed_by: null,
              reviewed_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", purchase.id);
          return unlocked;
        }

        let finalPurchase = purchase;
        if (unlocked.updatedMetadata) {
          const { data: updatedRow } = await db
            .from("pending_purchases")
            .update({ metadata: unlocked.updatedMetadata, updated_at: new Date().toISOString() })
            .eq("id", purchase.id)
            .select("*")
            .maybeSingle();
          if (updatedRow) finalPurchase = normalizeRow(updatedRow);
        }

        await insertNotification(supabaseAdmin, {
          target_user_id: purchase.user_id,
          actor_user_id: context.userId,
          type: "gift",
          text: `Approved! ${purchase.item_label} is now unlocked on your account.`,
          video_id: purchase.metadata.kind === "short" ? purchase.metadata.videoId ?? null : null,
        });

        return { ok: true, purchase: finalPurchase };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Couldn't review that purchase",
        };
      }
    },
  );
