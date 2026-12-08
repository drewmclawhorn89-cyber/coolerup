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

type DbErr = { code?: string; message?: string } | null;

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
  maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: DbErr }>;
  single: () => Promise<{ data: Record<string, unknown> | null; error: DbErr }>;
  then: (
    onFulfilled?: ((value: { data: Array<Record<string, unknown>> | null; error: DbErr }) => unknown) | null,
    onRejected?: ((reason: unknown) => unknown) | null,
  ) => Promise<unknown>;
};

type UntypedAdmin = {
  from: (table: string) => UntypedTableQuery;
  rpc: (
    fn: string,
    params?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: DbErr }>;
};

function isMissingColumnError(error: DbErr | undefined): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  const msg = (error.message ?? "").toLowerCase();
  return (
    msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("could not find")
  );
}

function addMonthsFrom(baseDate: Date, months: number, currentIso?: string | null): string {
  const parsedCurrent = currentIso ? Date.parse(currentIso) : Number.NaN;
  const start =
    !Number.isNaN(parsedCurrent) && parsedCurrent > baseDate.getTime()
      ? new Date(parsedCurrent)
      : new Date(baseDate.getTime());
  start.setMonth(start.getMonth() + months);
  return start.toISOString();
}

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
          const { data: orderRow, error: orderErr } = await db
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
          if (orderErr) {
            return { ok: false, message: orderErr.message ?? "Couldn't record gift card order." };
          }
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

    const { data: existingRows } = (await db
      .from("user_subscriptions")
      .select("id, status, started_at, expires_at")
      .eq("user_id", purchase.user_id)
      .eq("plan_id", planId)
      .order("updated_at", { ascending: false })) as unknown as {
      data: Array<Record<string, unknown>> | null;
    };

    const existing = existingRows?.[0] ?? null;
    const isCurrentlyLive =
      existing &&
      (existing["status"] === "active" || existing["status"] === "trialing");
    const nextExpiresIso = addMonthsFrom(
      now,
      1,
      isCurrentlyLive ? ((existing?.["expires_at"] as string | null) ?? null) : null,
    );
    const startedAtIso =
      isCurrentlyLive && typeof existing?.["started_at"] === "string"
        ? String(existing["started_at"])
        : nowIso;

    const basePayload = {
      user_id: purchase.user_id,
      plan_id: planId,
      plan_name: label,
      status: "active",
      started_at: startedAtIso,
      expires_at: nextExpiresIso,
      auto_renew: false,
      updated_at: nowIso,
    };
    const extendedPayload = { ...basePayload, source: "venmo" };

    let writeErr: DbErr = null;
    if (existing?.["id"]) {
      const first = (await db
        .from("user_subscriptions")
        .update(extendedPayload)
        .eq("id", existing["id"])) as unknown as { error: DbErr };
      writeErr = first.error;
      if (isMissingColumnError(writeErr)) {
        const retry = (await db
          .from("user_subscriptions")
          .update(basePayload)
          .eq("id", existing["id"])) as unknown as { error: DbErr };
        writeErr = retry.error;
      }
      // Deduplicate any stale duplicate rows for the same (user_id, plan_id)
      if (!writeErr && existingRows && existingRows.length > 1) {
        for (const extra of existingRows.slice(1)) {
          if (extra["id"]) {
            await db
              .from("user_subscriptions")
              .update({ status: "cancelled", auto_renew: false, updated_at: nowIso })
              .eq("id", extra["id"]);
          }
        }
      }
    } else {
      const first = (await db
        .from("user_subscriptions")
        .insert(extendedPayload)) as unknown as { error: DbErr };
      writeErr = first.error;
      if (isMissingColumnError(writeErr)) {
        const retry = (await db
          .from("user_subscriptions")
          .insert(basePayload)) as unknown as { error: DbErr };
        writeErr = retry.error;
      }
      if (writeErr?.code === "23505") {
        const fallback = (await db
          .from("user_subscriptions")
          .update(basePayload)
          .eq("user_id", purchase.user_id)
          .eq("plan_id", planId)) as unknown as { error: DbErr };
        writeErr = fallback.error;
      }
    }

    if (writeErr) {
      return { ok: false, message: writeErr.message ?? "Couldn't unlock subscription" };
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
    if (!creatorId) {
      return { ok: false, message: "Missing creator reference" };
    }
    await ensureProfileExists(admin, creatorId);

    const { data: existing, error: selErr } = await db
      .from("creator_memberships")
      .select("id, status, paid_until")
      .eq("creator_id", creatorId)
      .eq("subscriber_id", purchase.user_id)
      .eq("environment", "live")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (selErr) {
      return { ok: false, message: selErr.message ?? "Couldn't check membership" };
    }

    const paidUntilIso = addMonthsFrom(
      now,
      1,
      (existing?.["paid_until"] as string | null | undefined) ?? null,
    );

    if (existing?.["id"]) {
      const { error } = (await db
        .from("creator_memberships")
        .update({
          status: "active",
          paid_until: paidUntilIso,
          cancel_at_period_end: false,
          stripe_customer_id: "venmo",
          stripe_subscription_id: `venmo:${purchase.id}`,
          updated_at: nowIso,
        })
        .eq("id", existing["id"])) as unknown as { error: DbErr };
      if (error) return { ok: false, message: error.message ?? "Couldn't unlock membership" };
    } else {
      const { error } = (await db.from("creator_memberships").insert({
        creator_id: creatorId,
        subscriber_id: purchase.user_id,
        environment: "live",
        status: "active",
        paid_until: paidUntilIso,
        cancel_at_period_end: false,
        stripe_customer_id: "venmo",
        stripe_subscription_id: `venmo:${purchase.id}`,
        updated_at: nowIso,
      })) as unknown as { error: DbErr };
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

    const table = kind === "full" ? "full_videos" : "videos";
    const { data: videoRow } = await db
      .from(table)
      .select("id, user_id, is_paid, price_cents")
      .eq("id", videoId)
      .maybeSingle();

    const creatorId = typeof videoRow?.["user_id"] === "string" ? videoRow["user_id"] : null;
    if (creatorId) {
      await ensureProfileExists(admin, creatorId);
    }

    const { data: rpcRes, error: rpcErr } = await db.rpc("grant_paid_video_purchase", {
      p_buyer: purchase.user_id,
      p_video_id: videoId,
      p_kind: kind,
      p_payment_ref: `venmo:${purchase.id}`,
    });

    const row = (rpcRes ?? {}) as { ok?: boolean; error?: string };
    if (!rpcErr && row.ok) {
      return { ok: true };
    }

    if (
      !rpcErr &&
      (row.error === "video_not_found" ||
        row.error === "not_a_paid_video" ||
        row.error === "cannot_buy_own_video")
    ) {
      return { ok: false, message: row.error };
    }

    // Fallback when RPC / schema is out of sync (e.g. old paid_with constraint before latest SQL):
    // grant ownership directly in public.video_purchases so buyer is never left locked.
    const { data: existingVideoPurchase } = await db
      .from("video_purchases")
      .select("id")
      .eq("video_id", videoId)
      .eq("kind", kind)
      .eq("buyer_id", purchase.user_id)
      .maybeSingle();
    if (existingVideoPurchase?.["id"]) {
      return { ok: true };
    }

    const priceCents = Number(videoRow?.["price_cents"] ?? purchase.amount_cents);
    if (!videoRow || videoRow["is_paid"] !== true || !creatorId || priceCents <= 0) {
      return {
        ok: false,
        message: rpcErr?.message ?? row.error ?? "Couldn't unlock paid video",
      };
    }
    if (creatorId === purchase.user_id) {
      return { ok: false, message: "cannot_buy_own_video" };
    }

    const creatorCents = Math.floor(priceCents * 0.8);
    const platformCents = priceCents - creatorCents;

    let { error: vpErr } = (await db.from("video_purchases").insert({
      video_id: videoId,
      kind,
      buyer_id: purchase.user_id,
      creator_id: creatorId,
      amount_cents: priceCents,
      creator_cents: creatorCents,
      platform_cents: platformCents,
      paid_with: "venmo",
      coins_spent: 0,
    })) as unknown as { error: DbErr };

    if (vpErr?.code === "23514") {
      // Older database migration before adding 'venmo' to video_purchases_paid_with_check
      const retry = (await db.from("video_purchases").insert({
        video_id: videoId,
        kind,
        buyer_id: purchase.user_id,
        creator_id: creatorId,
        amount_cents: priceCents,
        creator_cents: creatorCents,
        platform_cents: platformCents,
        paid_with: "card",
        coins_spent: 0,
      })) as unknown as { error: DbErr };
      vpErr = retry.error;
    }

    if (vpErr && vpErr.code !== "23505") {
      return { ok: false, message: vpErr.message ?? "Couldn't unlock paid video" };
    }

    if (!vpErr && creatorCents > 0) {
      const { data: creatorWallet } = await db
        .from("user_coins")
        .select("diamonds, total_earned")
        .eq("user_id", creatorId)
        .maybeSingle();
      if (creatorWallet) {
        await db
          .from("user_coins")
          .update({
            diamonds: Number(creatorWallet["diamonds"] ?? 0) + creatorCents,
            total_earned: Number(creatorWallet["total_earned"] ?? 0) + creatorCents,
            updated_at: nowIso,
          })
          .eq("user_id", creatorId);
      } else {
        await db.from("user_coins").insert({
          user_id: creatorId,
          balance: 0,
          diamonds: creatorCents,
          total_earned: creatorCents,
          updated_at: nowIso,
        });
      }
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

    const { data: creditRes, error: creditRpcErr } = await db.rpc("credit_user_coins", {
      p_user_id: purchase.user_id,
      p_coins: coins,
    });
    const creditOk =
      !creditRpcErr &&
      creditRes &&
      typeof creditRes === "object" &&
      (creditRes as { ok?: boolean }).ok === true;

    if (!creditOk) {
      const { data: wallet, error: walletSelErr } = await db
        .from("user_coins")
        .select("balance, total_recharged")
        .eq("user_id", purchase.user_id)
        .maybeSingle();

      if (walletSelErr) {
        return { ok: false, message: walletSelErr.message ?? "Couldn't read coin wallet" };
      }

      if (wallet) {
        const curBalance = Number(wallet["balance"] ?? 0);
        const curRecharged = Number(wallet["total_recharged"] ?? 0);
        const { error: walletErr } = (await db
          .from("user_coins")
          .update({
            balance: curBalance + coins,
            total_recharged: curRecharged + coins,
            updated_at: nowIso,
          })
          .eq("user_id", purchase.user_id)) as unknown as { error: DbErr };
        if (walletErr) {
          return { ok: false, message: walletErr.message ?? "Couldn't credit coins" };
        }
      } else {
        const { error: walletErr } = (await db.from("user_coins").insert({
          user_id: purchase.user_id,
          balance: coins,
          total_recharged: coins,
          updated_at: nowIso,
        })) as unknown as { error: DbErr };
        if (walletErr?.code === "23505") {
          const { data: racedWallet } = await db
            .from("user_coins")
            .select("balance, total_recharged")
            .eq("user_id", purchase.user_id)
            .maybeSingle();
          const { error: retryErr } = (await db
            .from("user_coins")
            .update({
              balance: Number(racedWallet?.["balance"] ?? 0) + coins,
              total_recharged: Number(racedWallet?.["total_recharged"] ?? 0) + coins,
              updated_at: nowIso,
            })
            .eq("user_id", purchase.user_id)) as unknown as { error: DbErr };
          if (retryErr) {
            return { ok: false, message: retryErr.message ?? "Couldn't credit coins" };
          }
        } else if (walletErr) {
          return { ok: false, message: walletErr.message ?? "Couldn't credit coins" };
        }
      }
    }

    const venmoRef = `venmo:${purchase.id}`;
    const { data: existingReceipt } = await db
      .from("coin_purchases")
      .select("id")
      .eq("stripe_session_id", venmoRef)
      .maybeSingle();

    if (!existingReceipt?.["id"]) {
      await db.from("coin_purchases").insert({
        user_id: purchase.user_id,
        pack_id: pack.id,
        coins,
        amount_cents: purchase.amount_cents,
        status: "paid",
        stripe_session_id: venmoRef,
        paid_at: nowIso,
      });
    }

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

    let code = purchase.metadata.generatedCode || generateCoolerupGiftCode(planId);
    let codeInserted = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { error: codeErr } = (await db.from("subscription_codes").insert({
        code,
        plan: dbPlan,
        months,
        max_uses: 1,
        uses_count: 0,
        active: true,
        created_by: `@${OWNER_HANDLE}`,
      })) as unknown as { error: DbErr };

      if (!codeErr) {
        codeInserted = true;
        break;
      }
      if (codeErr.code === "23505" && !purchase.metadata.generatedCode) {
        code = generateCoolerupGiftCode(planId);
        continue;
      }
      if (codeErr.code === "23505" && purchase.metadata.generatedCode) {
        codeInserted = true;
        break;
      }
      return {
        ok: false,
        message:
          codeErr.code === "23514"
            ? "Database needs the latest SQL migration to mint Pro subscription gift codes."
            : (codeErr.message ?? "Couldn't mint subscription gift code"),
      };
    }

    if (!codeInserted) {
      return { ok: false, message: "Couldn't mint subscription gift code" };
    }

    let orderId = purchase.metadata.giftCardOrderId;
    if (orderId) {
      const { data: updatedOrder, error: updErr } = await db
        .from("gift_card_orders")
        .update({
          status: "delivered",
          code,
          redemption_url: "/redeem",
        })
        .eq("id", orderId)
        .select("id")
        .maybeSingle();
      if (updErr) {
        return { ok: false, message: updErr.message ?? "Couldn't deliver gift card order" };
      }
      if (!updatedOrder?.["id"]) {
        orderId = undefined;
      }
    }

    if (!orderId) {
      const recipientEmail = purchase.metadata.recipientEmail || `${purchase.user_id}@coolerup.app`;
      const { data: insertedOrder, error: insErr } = await db
        .from("gift_card_orders")
        .insert({
          user_id: purchase.user_id,
          card_id: `sub-${planId}`,
          card_name: purchase.item_label,
          amount_cents: purchase.amount_cents,
          recipient_email: recipientEmail,
          status: "delivered",
          code,
          redemption_url: "/redeem",
        })
        .select("id")
        .single();
      if (insErr) {
        return { ok: false, message: insErr.message ?? "Couldn't save gift card order" };
      }
      if (insertedOrder?.["id"]) {
        orderId = String(insertedOrder["id"]);
      }
    }

    return {
      ok: true,
      updatedMetadata: {
        ...purchase.metadata,
        generatedCode: code,
        ...(orderId ? { giftCardOrderId: orderId } : {}),
      },
    };
  }

  // 6. Retailer / Visa Gift Card -> gift_card_orders
  if (purchase.item_type === "gift") {
    let orderId = purchase.metadata.giftCardOrderId;
    if (orderId) {
      const { data: updatedOrder, error: updErr } = await db
        .from("gift_card_orders")
        .update({ status: "delivered" })
        .eq("id", orderId)
        .select("id")
        .maybeSingle();
      if (updErr) {
        return { ok: false, message: updErr.message ?? "Couldn't deliver gift card order" };
      }
      if (!updatedOrder?.["id"]) {
        orderId = undefined;
      }
    }

    if (!orderId) {
      const recipientEmail = purchase.metadata.recipientEmail || `${purchase.user_id}@coolerup.app`;
      const { data: insertedOrder, error: insErr } = await db
        .from("gift_card_orders")
        .insert({
          user_id: purchase.user_id,
          card_id: purchase.metadata.cardId ?? "gift",
          card_name: purchase.item_label,
          amount_cents: purchase.amount_cents,
          recipient_email: recipientEmail,
          status: "delivered",
        })
        .select("id")
        .single();
      if (insErr) {
        return { ok: false, message: insErr.message ?? "Couldn't deliver gift card order" };
      }
      if (insertedOrder?.["id"]) {
        orderId = String(insertedOrder["id"]);
      }
    }

    return {
      ok: true,
      ...(orderId && orderId !== purchase.metadata.giftCardOrderId
        ? { updatedMetadata: { ...purchase.metadata, giftCardOrderId: orderId } }
        : {}),
    };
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

        const notificationText =
          finalPurchase.item_type === "subscription_gift" && finalPurchase.metadata.generatedCode
            ? `Approved! Your ${finalPurchase.item_label} code is ${finalPurchase.metadata.generatedCode}. Redeem it in Shop or /redeem.`
            : `Approved! ${finalPurchase.item_label} is now unlocked on your account.`;

        await insertNotification(supabaseAdmin, {
          target_user_id: purchase.user_id,
          actor_user_id: context.userId,
          type: "gift",
          text: notificationText,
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
