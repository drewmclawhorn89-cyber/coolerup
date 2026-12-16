import { open, stat } from "node:fs/promises";
import path from "node:path";
import { createFileRoute } from "@tanstack/react-router";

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

const UPLOADS_ROOT = path.resolve(process.cwd(), ".coolerup-uploads");

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".gif": "image/gif",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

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

function resolveMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export const Route = createFileRoute("/api/media/file")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const bucket = sanitizeBucket(url.searchParams.get("bucket"));
        const relPath = sanitizeRelativePath(url.searchParams.get("path"));
        if (!bucket || !relPath) {
          return new Response("Invalid media path", { status: 400 });
        }

        const bucketRoot = path.resolve(UPLOADS_ROOT, bucket);
        const targetFile = path.resolve(bucketRoot, relPath);
        if (!targetFile.startsWith(`${bucketRoot}${path.sep}`)) {
          return new Response("Forbidden", { status: 403 });
        }

        let info: Awaited<ReturnType<typeof stat>>;
        try {
          info = await stat(targetFile);
          if (!info.isFile()) {
            return new Response("Not found", { status: 404 });
          }
        } catch {
          return new Response("Not found", { status: 404 });
        }

        const totalSize = info.size;
        const mimeType = resolveMimeType(targetFile);
        const downloadName = url.searchParams.get("download");
        const baseHeaders: Record<string, string> = {
          "content-type": mimeType,
          "accept-ranges": "bytes",
          "cache-control": "public, max-age=3600",
        };
        if (downloadName) {
          const cleanName = downloadName.replace(/[^a-zA-Z0-9._\- ]/g, "_");
          baseHeaders["content-disposition"] = `attachment; filename="${cleanName}"`;
        }

        const rangeHeader = request.headers.get("range");
        if (rangeHeader && rangeHeader.startsWith("bytes=")) {
          const [startStr, endStr] = rangeHeader.slice(6).split("-", 2);
          let start = startStr ? Number.parseInt(startStr, 10) : 0;
          let end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;
          if (!Number.isFinite(start) || start < 0) start = 0;
          if (!Number.isFinite(end) || end >= totalSize) end = totalSize - 1;
          if (start > end || start >= totalSize) {
            return new Response(null, {
              status: 416,
              headers: { "content-range": `bytes */${totalSize}` },
            });
          }

          const length = end - start + 1;
          const handle = await open(targetFile, "r");
          try {
            const buffer = Buffer.allocUnsafe(length);
            await handle.read(buffer, 0, length, start);
            return new Response(buffer, {
              status: 206,
              headers: {
                ...baseHeaders,
                "content-length": String(length),
                "content-range": `bytes ${start}-${end}/${totalSize}`,
              },
            });
          } finally {
            await handle.close();
          }
        }

        const handle = await open(targetFile, "r");
        try {
          const buffer = Buffer.allocUnsafe(totalSize);
          if (totalSize > 0) {
            await handle.read(buffer, 0, totalSize, 0);
          }
          return new Response(buffer, {
            status: 200,
            headers: {
              ...baseHeaders,
              "content-length": String(totalSize),
            },
          });
        } finally {
          await handle.close();
        }
      },
    },
  },
});
