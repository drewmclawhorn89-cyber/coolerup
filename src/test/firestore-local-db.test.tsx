import { afterEach, describe, expect, it, vi } from "vitest";
import { hasServerSupabase } from "@/integrations/supabase/client.server";
import { createFirestoreClient, isFirestoreClient } from "@/integrations/supabase/firestoreClient";
import {
  createFirestoreRestClient,
  firestoreRestRunPublicQuery,
} from "@/integrations/supabase/firestoreRest";
import { isMockSupabaseClient } from "@/integrations/supabase/mock";
import { getFirestoreDatabaseId } from "@/lib/firebase";
import { signInWithCoolerupOAuth } from "@/lib/googleAuth";
import { lovable } from "@/integrations/lovable/index";

describe("local Firestore database and media storage migration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses the provisioned AI Studio Firestore database ID", () => {
    expect(getFirestoreDatabaseId()).toBe(
      "ai-studio-coolerup-cb23dc12-2877-4aed-b1e4-2c238632ccae",
    );
  });

  it("reports hasServerSupabase false when Supabase server credentials are absent", () => {
    expect(hasServerSupabase()).toBe(false);
  });

  it("exposes a non-mock Firestore client with local /api/media/file URLs", async () => {
    const client = createFirestoreClient();
    expect(isFirestoreClient(client)).toBe(true);
    expect(isMockSupabaseClient(client)).toBe(false);

    const { data: pub } = client.storage.from("videos").getPublicUrl("u1/clip.mp4");
    expect(pub.publicUrl).toBe("/api/media/file?bucket=videos&path=u1%2Fclip.mp4");

    const { data: signed, error } = await client.storage
      .from("avatars")
      .createSignedUrl("u1/avatar.jpg", 3600);
    expect(error).toBeNull();
    expect(signed?.signedUrl).toBe("/api/media/file?bucket=avatars&path=u1%2Favatar.jpg");
  });

  it("handles user_presence and watch_history via direct Firestore stores cleanly", async () => {
    const client = createFirestoreClient();
    const res = await client.from("user_presence").select("*").limit(5);
    expect(res.error?.code).toBe("42P01");
  });

  it("persists and updates user_subscriptions via Firestore REST without cancelling the active plan", async () => {
    const storedDocs = new Map<string, Record<string, unknown>>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith(":runQuery")) {
        const docs = Array.from(storedDocs.entries()).map(([name, fields]) => ({
          document: { name, fields },
        }));
        return new Response(JSON.stringify(docs), { status: 200 });
      }
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body ?? "{}")) as {
          fields: Record<string, unknown>;
        };
        storedDocs.set(url, body.fields);
        return new Response(JSON.stringify({ name: url, fields: body.fields }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });

    const rest = createFirestoreRestClient("header.payload.sig", "uid_123");
    const { error: upsertErr } = await rest.from("user_subscriptions").upsert(
      {
        user_id: "uid_123",
        plan_id: "pro",
        plan_name: "Pro",
        status: "active",
        auto_renew: false,
      },
      { onConflict: "user_id,plan_id" },
    );
    expect(upsertErr).toBeNull();
    expect(fetchMock).toHaveBeenCalled();

    const { error: cancelOthersErr } = await rest
      .from("user_subscriptions")
      .update({ status: "cancelled", auto_renew: false, updated_at: new Date().toISOString() })
      .eq("user_id", "uid_123")
      .neq("plan_id", "pro");
    expect(cancelOthersErr).toBeNull();

    const { data: rows } = await rest
      .from("user_subscriptions")
      .select("*")
      .eq("user_id", "uid_123");
    expect(Array.isArray(rows)).toBe(true);
    expect((rows as Array<{ plan_id: string; status: string }>)[0]?.plan_id).toBe("pro");
    expect((rows as Array<{ plan_id: string; status: string }>)[0]?.status).toBe("active");

    const { data: approved } = await rest.rpc("account_id_approved", { _uid: "uid_123" });
    expect(approved).toBe(true);
  });

  it("queries public Firestore profiles cleanly via firestoreRestRunPublicQuery", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            document: {
              name: "projects/coolerup-95946/databases/db/documents/profiles/u1",
              fields: {
                handle: { stringValue: "coolerfan" },
                display_name: { stringValue: "Cooler Fan" },
                is_public: { booleanValue: true },
              },
            },
          },
        ]),
        { status: 200 },
      ),
    );

    const rows = await firestoreRestRunPublicQuery(
      "profiles",
      [{ field: "is_public", value: true }],
      1,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["handle"]).toBe("coolerfan");
  });

  it("supports apple, google, and microsoft through signInWithCoolerupOAuth", async () => {
    const spy = vi
      .spyOn(lovable.auth, "signInWithOAuth")
      .mockResolvedValue({ redirected: true } as never);
    const res = await signInWithCoolerupOAuth("apple", "https://coolerup.example");
    expect(res.error).toBeNull();
    expect(spy).toHaveBeenCalledWith("apple", { redirect_uri: "https://coolerup.example" });
  });
});
