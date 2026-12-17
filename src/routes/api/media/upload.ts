import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import firebaseConfig from "../../../../firebase-applet-config.json";
import { resolveSupabaseUrl } from "@/integrations/supabase/project";

const ALLOWED_BUCKETS = new Set([
  "videos",
  "avatars",
  "dating-photos",
  "dm-media",
  "direct-messages",
  "profile-covers",
  "profile-backgrounds",
  "gifs",
  "sounds",
  "members-only",
  "age-verification",
  "marketplace",
]);

const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;
const UPLOADS_ROOT = path.resolve(process.cwd(), ".coolerup-uploads");

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sanitizeBucket(raw: string | null | undefined): string | null {
  const b = (raw ?? "").trim().toLowerCase();
  return ALLOWED_BUCKETS.has(b) ? b : null;
}

function sanitizeRelativePath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized || normalized.length > 400 || normalized.includes("\0")) return null;
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === "." || seg === ".." || !/^[a-zA-Z0-9._\-+()@ ]+$/.test(seg)) {
      return null;
    }
  }
  return segments.join("/");
}

async function verifyCaller(authHeader: string | null): Promise<{ userId: string } | null> {
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.split(".").length !== 3) return null;

  const supabaseUrl = resolveSupabaseUrl(
    process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"],
  );
  const publishableKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (supabaseUrl && publishableKey) {
    try {
      const client = createClient(supabaseUrl, publishableKey, {
        auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await client.auth.getUser(token);
      if (!error && data?.user?.id) return { userId: data.user.id };
    } catch {
      // Fall through to Firebase ID token verification.
    }
  }

  const firebaseApiKey = process.env["VITE_FIREBASE_API_KEY"]?.trim() || firebaseConfig.apiKey;
  if (firebaseApiKey) {
    try {
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ idToken: token }),
        },
      );
      if (res.ok) {
        const data = (await res.json()) as { users?: Array<{ localId?: string }> };
        const uid = data.users?.[0]?.localId;
        if (uid) return { userId: uid };
      }
    } catch {
      // Invalid Firebase token.
    }
  }

  return null;
}

export const Route = createFileRoute("/api/media/upload")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const caller = await verifyCaller(request.headers.get("authorization"));
        if (!caller) {
          return json(401, { ok: false, error: "Sign in to upload media." });
        }

        const url = new URL(request.url);
        const contentType = request.headers.get("content-type") ?? "";

        let bucket: string | null = null;
        let relPath: string | null = null;
        let bytes: Uint8Array | null = null;

        if (contentType.includes("multipart/form-data")) {
          const form = await request.formData();
          const fileEntry = form.get("file");
          bucket = sanitizeBucket(
            (typeof form.get("bucket") === "string" ? (form.get("bucket") as string) : null) ??
              url.searchParams.get("bucket"),
          );
          relPath = sanitizeRelativePath(
            (typeof form.get("path") === "string" ? (form.get("path") as string) : null) ??
              url.searchParams.get("path"),
          );
          if (!(fileEntry instanceof Blob)) {
            return json(400, { ok: false, error: "Missing media file." });
          }
          if (fileEntry.size > MAX_UPLOAD_BYTES) {
            return json(413, { ok: false, error: "File exceeds 150 MB upload limit." });
          }
          bytes = new Uint8Array(await fileEntry.arrayBuffer());
        } else {
          bucket = sanitizeBucket(
            request.headers.get("x-coolerup-bucket") ?? url.searchParams.get("bucket"),
          );
          relPath = sanitizeRelativePath(
            request.headers.get("x-coolerup-path") ?? url.searchParams.get("path"),
          );
          const buf = await request.arrayBuffer();
          if (buf.byteLength === 0) {
            return json(400, { ok: false, error: "Empty media upload." });
          }
          if (buf.byteLength > MAX_UPLOAD_BYTES) {
            return json(413, { ok: false, error: "File exceeds 150 MB upload limit." });
          }
          bytes = new Uint8Array(buf);
        }

        if (!bucket || !relPath) {
          return json(400, { ok: false, error: "Invalid bucket or file path." });
        }

        const bucketRoot = path.resolve(UPLOADS_ROOT, bucket);
        const targetFile = path.resolve(bucketRoot, relPath);
        if (!targetFile.startsWith(`${bucketRoot}${path.sep}`)) {
          return json(400, { ok: false, error: "Invalid destination path." });
        }

        await mkdir(path.dirname(targetFile), { recursive: true });
        await writeFile(targetFile, bytes);

        const publicUrl = `/api/media/file?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(relPath)}`;
        return json(200, {
          ok: true,
          bucket,
          path: relPath,
          url: publicUrl,
          size: bytes.byteLength,
          uploadedBy: caller.userId,
        });
      },
    },
  },
});
