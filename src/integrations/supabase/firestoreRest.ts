import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import firebaseConfig from "../../../firebase-applet-config.json";

type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string };

type FsDocument = {
  name?: string;
  fields?: Record<string, FsValue>;
};

function firestoreDocIdFromName(name?: string): string {
  if (!name) return "";
  const idx = name.lastIndexOf("/");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function encodeFsValue(val: unknown): FsValue {
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (val === null || val === undefined) return { stringValue: "" };
  return { stringValue: String(val) };
}

function decodeFsValue(val: FsValue | undefined): unknown {
  if (!val) return null;
  if ("stringValue" in val) return val.stringValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return val.doubleValue;
  if ("booleanValue" in val) return val.booleanValue;
  if ("timestampValue" in val) return val.timestampValue;
  return null;
}

function decodeFsDoc(doc: FsDocument): Record<string, unknown> {
  const out: Record<string, unknown> = { id: firestoreDocIdFromName(doc.name) };
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = decodeFsValue(v);
  }
  return out;
}

function encodeFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = encodeFsValue(v);
  }
  return fields;
}

function makeDocId(raw?: unknown): string {
  if (typeof raw === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(raw)) return raw;
  return crypto.randomUUID();
}

function normHandle(raw: unknown, fallback = "creator"): string {
  const s = typeof raw === "string" ? raw.trim().replace(/^@/, "").toLowerCase() : "";
  return s.replace(/[^a-z0-9._]/g, "").slice(0, 40) || fallback;
}

function clampStr(v: unknown, maxLen: number, fallback = ""): string {
  if (typeof v !== "string") return v == null ? fallback : String(v).slice(0, maxLen);
  return v.length > maxLen ? v.slice(0, maxLen) : v;
}

function nonNegInt(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function hashId(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(36)}_${h2.toString(36)}`;
}

const PUBLIC_APP_RECORD_TABLES = new Set([
  "story_highlights",
  "story_highlight_items",
  "story_views",
  "creator_member_posts",
  "creator_memberships",
  "creator_subscription_settings",
  "marketplace_items",
  "dating_profiles",
  "live_room_state",
  "live_gifts",
  "live_mods",
  "live_mutes",
  "live_join_requests",
  "live_guests",
  "stage_state",
  "stage_performers",
  "profile_customization",
  "profile_backgrounds",
  "bot_accounts",
  "beta_features",
  "app_status",
  "christmas_live_event",
  "tiktok_imports",
  "tiktok_publishes",
  "tiktok_sources",
  "pexels_sources",
]);

export function firestoreRestBaseRoot(): string {
  const projectId =
    process.env["VITE_FIREBASE_PROJECT_ID"]?.trim() || firebaseConfig.projectId || "coolerup-95946";
  const databaseId =
    process.env["VITE_FIREBASE_FIRESTORE_DATABASE_ID"]?.trim() ||
    firebaseConfig.firestoreDatabaseId ||
    "(default)";
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
}

export async function firestoreRestGetPublicDoc(
  col: string,
  docId: string,
  timeoutMs = 2500,
): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `${firestoreRestBaseRoot()}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}`,
      { signal: controller.signal },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as FsDocument;
    return decodeFsDoc(json);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function firestoreRestRunPublicQuery(
  col: string,
  filters: Array<{ field: string; value: unknown }>,
  limit?: number,
): Promise<Record<string, unknown>[]> {
  const fieldFilters = filters.map((f) => ({
    fieldFilter: {
      field: { fieldPath: f.field },
      op: "EQUAL",
      value: encodeFsValue(f.value),
    },
  }));
  const whereClause =
    fieldFilters.length === 1
      ? fieldFilters[0]
      : { compositeFilter: { op: "AND", filters: fieldFilters } };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${firestoreRestBaseRoot()}:runQuery`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: col }],
          ...(filters.length > 0 ? { where: whereClause } : {}),
          ...(limit ? { limit } : {}),
        },
      }),
    });
    if (!res.ok) return [];
    const items = (await res.json()) as Array<{ document?: FsDocument }>;
    return items.filter((i) => Boolean(i.document)).map((i) => decodeFsDoc(i.document!));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

type RestFilterOp =
  | { type: "eq"; col: string; val: unknown }
  | { type: "neq"; col: string; val: unknown }
  | { type: "gt"; col: string; val: unknown }
  | { type: "gte"; col: string; val: unknown }
  | { type: "lt"; col: string; val: unknown }
  | { type: "lte"; col: string; val: unknown }
  | { type: "is"; col: string; val: unknown }
  | { type: "in"; col: string; vals: unknown[] };

function matchRestFilter(row: Record<string, unknown>, f: RestFilterOp): boolean {
  const v = row[f.col];
  switch (f.type) {
    case "eq":
      return v === f.val;
    case "neq":
      return v !== f.val;
    case "gt":
      return v !== null && v !== undefined && (v as number | string) > (f.val as number | string);
    case "gte":
      return v !== null && v !== undefined && (v as number | string) >= (f.val as number | string);
    case "lt":
      return v !== null && v !== undefined && (v as number | string) < (f.val as number | string);
    case "lte":
      return v !== null && v !== undefined && (v as number | string) <= (f.val as number | string);
    case "is":
      return f.val === null ? v === null || v === undefined || v === "" : v === f.val;
    case "in":
      return f.vals.includes(v);
  }
}

/**
 * Lightweight server-side Firestore REST adapter authenticated strictly with the
 * signed-in caller's Firebase ID token (`Authorization: Bearer <idToken>`).
 * No Admin SDK / service account IAM is needed or used.
 */
export function createFirestoreRestClient(idToken: string, uid: string): SupabaseClient<Database> {
  const baseRoot = firestoreRestBaseRoot();

  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${idToken}`,
  };

  async function fsGet(col: string, docId: string): Promise<Record<string, unknown> | null> {
    const res = await fetch(`${baseRoot}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}`, {
      headers,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as FsDocument;
    return decodeFsDoc(json);
  }

  async function fsSet(
    col: string,
    docId: string,
    data: Record<string, unknown>,
  ): Promise<{ error: { message: string } | null }> {
    const res = await fetch(`${baseRoot}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ fields: encodeFsFields(data) }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "Firestore write failed");
      return { error: { message: txt } };
    }
    return { error: null };
  }

  async function fsDelete(col: string, docId: string): Promise<void> {
    await fetch(`${baseRoot}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}`, {
      method: "DELETE",
      headers,
    }).catch(() => undefined);
  }

  async function fsRunQuery(
    col: string,
    filters: Array<{ field: string; value: unknown }>,
  ): Promise<Record<string, unknown>[]> {
    const fieldFilters = filters.map((f) => ({
      fieldFilter: {
        field: { fieldPath: f.field },
        op: "EQUAL",
        value: encodeFsValue(f.value),
      },
    }));
    const whereClause =
      fieldFilters.length === 1
        ? fieldFilters[0]
        : { compositeFilter: { op: "AND", filters: fieldFilters } };

    const res = await fetch(`${baseRoot}:runQuery`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: col }],
          ...(filters.length > 0 ? { where: whereClause } : {}),
        },
      }),
    });
    if (!res.ok) return [];
    const items = (await res.json()) as Array<{ document?: FsDocument }>;
    return items.filter((i) => Boolean(i.document)).map((i) => decodeFsDoc(i.document!));
  }

  function mapCollection(table: string): string {
    if (
      table === "profiles" ||
      table === "videos" ||
      table === "full_videos" ||
      table === "sounds" ||
      table === "push_subscriptions" ||
      table === "follows" ||
      table === "notifications" ||
      table === "direct_messages" ||
      table === "reports"
    ) {
      return table;
    }
    return "app_records";
  }

  function buildDoc(table: string, row: Record<string, unknown>, existingId?: string) {
    const ts = clampStr(row["created_at"], 64) || new Date().toISOString();
    const updated = clampStr(row["updated_at"], 64) || new Date().toISOString();

    if (table === "full_videos") {
      const id = existingId ?? makeDocId(row["id"]);
      const isYt =
        row["source"] === "youtube" || row["is_youtube"] === true || Boolean(row["youtube_id"]);
      const ytUrl = clampStr(row["youtube_url"] || (isYt ? row["video_url"] : ""), 1500);
      return {
        col: "full_videos",
        docId: id,
        data: {
          uid,
          id,
          user_id: uid,
          username: normHandle(row["username"], "creator"),
          title: clampStr(row["title"], 300) || "Untitled video",
          description: clampStr(row["description"], 4000),
          video_url: clampStr(row["video_url"] || ytUrl, 1500),
          thumbnail_url: clampStr(row["thumbnail_url"], 1500),
          duration_seconds: nonNegInt(row["duration_seconds"] ?? row["duration"], 0),
          views_count: nonNegInt(row["views_count"], 0),
          likes_count: nonNegInt(row["likes_count"], 0),
          comments_count: nonNegInt(row["comments_count"], 0),
          is_mature: Boolean(row["is_mature"]),
          is_paid: Boolean(row["is_paid"]),
          price_cents: nonNegInt(row["price_cents"], 0),
          is_private: Boolean(row["is_private"]),
          source: isYt ? "youtube" : "upload",
          youtube_url: ytUrl,
          youtube_id: clampStr(row["youtube_id"], 64),
          ad_video_url: clampStr(row["ad_video_url"], 1500),
          hidden: Boolean(row["hidden"]),
          created_at: ts,
          updated_at: updated,
        },
      };
    }

    if (table === "sounds") {
      const id = existingId ?? makeDocId(row["id"]);
      const src =
        row["source"] === "youtube" ? "youtube" : row["source"] === "uploaded" ? "uploaded" : "own";
      return {
        col: "sounds",
        docId: id,
        data: {
          uid,
          id,
          title: clampStr(row["title"], 200) || "Sound",
          audio_url: clampStr(row["audio_url"], 1500),
          creator_username: clampStr(row["creator_username"], 40),
          cover_url: clampStr(row["cover_url"], 1500),
          youtube_url: clampStr(row["youtube_url"], 1500),
          source: src,
          original_video_id: clampStr(row["original_video_id"], 128),
          uses_count: nonNegInt(row["uses_count"], 0),
          plays_count: nonNegInt(row["plays_count"], 0),
          is_public: true,
          created_at: ts,
        },
      };
    }

    if (table === "push_subscriptions") {
      const endpoint = clampStr(row["endpoint"], 1500);
      const id = existingId ?? `ps_${uid.slice(0, 16)}_${hashId(endpoint)}`;
      return {
        col: "push_subscriptions",
        docId: id,
        data: {
          uid,
          id,
          endpoint,
          p256dh: clampStr(row["p256dh"], 512),
          auth: clampStr(row["auth"], 512),
          created_at: ts,
        },
      };
    }

    const deterministicId =
      table === "user_settings" || table === "user_coins" || table === "parent_controls"
        ? uid
        : table === "user_subscriptions"
          ? `${uid}_${makeDocId(row["plan_id"] || "default")}`
          : undefined;
    const rowId = makeDocId(row["id"] ?? row["row_id"] ?? deterministicId);
    const id = existingId ?? `ar_${table.slice(0, 20)}_${hashId(`${uid}|${rowId}`)}`;
    const targetUid = clampStr(row["target_user_id"] ?? row["to_id"] ?? row["creator_id"], 128);
    const isPublic = PUBLIC_APP_RECORD_TABLES.has(table) && row["is_private"] !== true;
    const payload = {
      ...row,
      id: row["id"] ?? rowId,
      user_id: row["user_id"] ?? uid,
      created_at: ts,
      updated_at: updated,
    };
    return {
      col: "app_records",
      docId: id,
      data: {
        uid,
        id,
        table_name: table.slice(0, 64),
        row_id: rowId.slice(0, 128),
        target_uid: targetUid,
        is_public: isPublic,
        payload_json: clampStr(JSON.stringify(payload), 32768),
        created_at: ts,
        updated_at: updated,
      },
    };
  }

  function makeBuilder(table: string) {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let body: unknown = null;
    const filters: RestFilterOp[] = [];
    const orders: Array<{ col: string; ascending: boolean }> = [];
    let limitNum: number | null = null;
    let isSingle = false;
    let isHead = false;
    let wantCount = false;

    const run = async (): Promise<{
      data: unknown;
      error: { message: string } | null;
      count?: number | null;
    }> => {
      const col = mapCollection(table);

      if (op === "insert" || op === "upsert") {
        const items = Array.isArray(body) ? body : [body];
        const saved: Record<string, unknown>[] = [];
        for (const item of items) {
          if (!item || typeof item !== "object") continue;
          const built = buildDoc(table, item as Record<string, unknown>);
          const { error } = await fsSet(built.col, built.docId, built.data);
          if (error) return { data: null, error };
          saved.push(
            col === "app_records"
              ? (JSON.parse(String(built.data["payload_json"] ?? "{}")) as Record<string, unknown>)
              : built.data,
          );
        }
        return {
          data: isSingle ? (saved[0] ?? null) : saved,
          error: null,
          count: saved.length,
        };
      }

      let entries: Array<{
        fsDocId: string;
        rawDoc: Record<string, unknown>;
        row: Record<string, unknown>;
      }> = [];
      const idFilter = filters.find(
        (e): e is Extract<RestFilterOp, { type: "eq" }> => e.type === "eq" && e.col === "id",
      );
      if (idFilter && typeof idFilter.val === "string" && col !== "app_records") {
        const doc = await fsGet(col, idFilter.val);
        if (doc) entries = [{ fsDocId: String(doc["id"] ?? idFilter.val), rawDoc: doc, row: doc }];
      } else if (col === "app_records") {
        const seen = new Map<string, Record<string, unknown>>();
        const [ownRaw, publicRaw] = await Promise.all([
          fsRunQuery("app_records", [
            { field: "table_name", value: table },
            { field: "uid", value: uid },
          ]),
          PUBLIC_APP_RECORD_TABLES.has(table)
            ? fsRunQuery("app_records", [
                { field: "table_name", value: table },
                { field: "is_public", value: true },
              ])
            : Promise.resolve([]),
        ]);
        for (const r of [...publicRaw, ...ownRaw]) {
          seen.set(String(r["id"] ?? ""), r);
        }
        entries = Array.from(seen.values()).map((r) => {
          let parsed: Record<string, unknown> = r;
          try {
            parsed = JSON.parse(String(r["payload_json"] ?? "{}")) as Record<string, unknown>;
          } catch {
            parsed = r;
          }
          return { fsDocId: String(r["id"] ?? ""), rawDoc: r, row: parsed };
        });
      } else if (col === "sounds") {
        const raw = await fsRunQuery("sounds", [{ field: "is_public", value: true }]);
        entries = raw.map((r) => ({ fsDocId: String(r["id"] ?? ""), rawDoc: r, row: r }));
      } else if (col === "notifications") {
        const raw = await fsRunQuery("notifications", [{ field: "target_user_id", value: uid }]);
        entries = raw.map((r) => ({ fsDocId: String(r["id"] ?? ""), rawDoc: r, row: r }));
      } else if (col === "direct_messages") {
        const [sentRaw, recRaw] = await Promise.all([
          fsRunQuery("direct_messages", [{ field: "from_id", value: uid }]),
          fsRunQuery("direct_messages", [{ field: "to_id", value: uid }]),
        ]);
        const merged = new Map<string, Record<string, unknown>>();
        for (const r of [...sentRaw, ...recRaw]) merged.set(String(r["id"] ?? ""), r);
        entries = Array.from(merged.values()).map((r) => ({
          fsDocId: String(r["id"] ?? ""),
          rawDoc: r,
          row: r,
        }));
      } else {
        const raw = await fsRunQuery(col, [{ field: "uid", value: uid }]);
        entries = raw.map((r) => ({ fsDocId: String(r["id"] ?? ""), rawDoc: r, row: r }));
      }

      let filteredEntries = entries.filter(({ row }) =>
        filters.every((f) => matchRestFilter(row, f)),
      );

      if (op === "delete") {
        for (const e of filteredEntries) {
          if (e.fsDocId) await fsDelete(col, e.fsDocId);
        }
        const deletedRows = filteredEntries.map((e) => e.row);
        return {
          data: isSingle ? (deletedRows[0] ?? null) : deletedRows,
          error: null,
          count: deletedRows.length,
        };
      }

      if (op === "update" && body && typeof body === "object") {
        const patch = body as Record<string, unknown>;
        const updatedRows: Record<string, unknown>[] = [];
        for (const e of filteredEntries) {
          const built = buildDoc(table, { ...e.row, ...patch }, e.fsDocId || undefined);
          const nextFields: Record<string, unknown> = { ...built.data };
          if ("created_at" in e.rawDoc) nextFields["created_at"] = e.rawDoc["created_at"];
          if ("row_id" in e.rawDoc) nextFields["row_id"] = e.rawDoc["row_id"];
          if ("uid" in e.rawDoc) nextFields["uid"] = e.rawDoc["uid"];
          await fsSet(built.col, built.docId, nextFields);
          updatedRows.push(
            col === "app_records"
              ? (JSON.parse(String(built.data["payload_json"] ?? "{}")) as Record<string, unknown>)
              : built.data,
          );
        }
        return {
          data: isSingle ? (updatedRows[0] ?? null) : updatedRows,
          error: null,
          count: updatedRows.length,
        };
      }

      if (orders.length > 0) {
        filteredEntries = [...filteredEntries].sort((a, b) => {
          for (const ord of orders) {
            const av = a.row[ord.col];
            const bv = b.row[ord.col];
            if (av === bv) continue;
            if (av === null || av === undefined) return 1;
            if (bv === null || bv === undefined) return -1;
            const cmp = av < bv ? -1 : 1;
            return ord.ascending ? cmp : -cmp;
          }
          return 0;
        });
      }

      const total = filteredEntries.length;
      if (limitNum !== null) {
        filteredEntries = filteredEntries.slice(0, limitNum);
      }

      if (isHead) {
        return { data: null, error: null, count: wantCount ? total : null };
      }

      const selectedRows = filteredEntries.map((e) => e.row);
      return {
        data: isSingle ? (selectedRows[0] ?? null) : selectedRows,
        error: null,
        ...(wantCount ? { count: total } : {}),
      };
    };

    const builder: Record<string, unknown> = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.count) wantCount = true;
        if (opts?.head) isHead = true;
        return builder;
      },
      insert: (v: unknown) => {
        op = "insert";
        body = v;
        return builder;
      },
      update: (v: unknown) => {
        op = "update";
        body = v;
        return builder;
      },
      upsert: (v: unknown) => {
        op = "upsert";
        body = v;
        return builder;
      },
      delete: () => {
        op = "delete";
        return builder;
      },
      eq: (c: string, v: unknown) => {
        filters.push({ type: "eq", col: c, val: v });
        return builder;
      },
      neq: (c: string, v: unknown) => {
        filters.push({ type: "neq", col: c, val: v });
        return builder;
      },
      gt: (c: string, v: unknown) => {
        filters.push({ type: "gt", col: c, val: v });
        return builder;
      },
      gte: (c: string, v: unknown) => {
        filters.push({ type: "gte", col: c, val: v });
        return builder;
      },
      lt: (c: string, v: unknown) => {
        filters.push({ type: "lt", col: c, val: v });
        return builder;
      },
      lte: (c: string, v: unknown) => {
        filters.push({ type: "lte", col: c, val: v });
        return builder;
      },
      is: (c: string, v: unknown) => {
        filters.push({ type: "is", col: c, val: v });
        return builder;
      },
      in: (c: string, vals: unknown[]) => {
        filters.push({ type: "in", col: c, vals });
        return builder;
      },
      or: () => builder,
      order: (c: string, opts?: { ascending?: boolean }) => {
        orders.push({ col: c, ascending: opts?.ascending !== false });
        return builder;
      },
      limit: (n: number) => {
        limitNum = n;
        return builder;
      },
      single: () => {
        isSingle = true;
        return builder;
      },
      maybeSingle: () => {
        isSingle = true;
        return builder;
      },
      then: (onF?: ((v: unknown) => unknown) | null, onR?: ((r: unknown) => unknown) | null) =>
        run().then(onF, onR),
    };
    return builder;
  }

  const client = {
    from: (table: string) => makeBuilder(table),
    rpc: async (fn: string, _args?: Record<string, unknown>) => {
      if (fn === "follower_count") {
        const prof = await fsGet("profiles", uid);
        const handle = typeof prof?.["handle"] === "string" ? prof["handle"] : "";
        if (!handle) return { data: 0, error: null };
        const rows = await fsRunQuery("follows", [
          { field: "is_public", value: true },
          { field: "following_username", value: handle },
        ]);
        return { data: rows.length, error: null };
      }
      if (fn === "account_id_required" || fn === "am_i_admin" || fn === "is_banned") {
        return { data: false, error: null };
      }
      if (fn === "account_id_approved") {
        return { data: true, error: null };
      }
      if (fn === "my_country_test_mode") {
        return { data: "off", error: null };
      }
      return { data: null, error: null };
    },
  };

  return client as unknown as SupabaseClient<Database>;
}
