/**
 * Signed pass that lets Coolerup Browser use the server proxy.
 * The pass lives in an HttpOnly cookie scoped to /api/browser so framed pages
 * (which can't send a bearer token) carry it on every request.
 */
export const PROXY_PASS_COOKIE = "coolerup_proxy_pass";
export const USER_PASS_TTL_SECONDS = 12 * 60 * 60;
export const GUEST_PASS_TTL_SECONDS = 2 * 60 * 60;

const EPHEMERAL_SECRET_KEY = "__coolerup_browser_proxy_secret__";

function secret(): string {
  const value = process.env["BROWSER_PROXY_SECRET"];
  if (value && value.length >= 32) return value;
  const g = globalThis as Record<string, unknown>;
  if (typeof g[EPHEMERAL_SECRET_KEY] !== "string") {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    g[EPHEMERAL_SECRET_KEY] = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return g[EPHEMERAL_SECRET_KEY] as string;
}

async function hmac(data: string, key: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** True when the incoming request arrived over HTTPS (directly or behind a proxy). */
export function isHttpsRequest(request: Request): boolean {
  const fwdProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (fwdProto === "https") return true;
  if (fwdProto === "http") return false;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

/** Resolve the public origin visible to the browser, honoring reverse-proxy headers. */
export function externalOrigin(request: Request, requestUrl: URL): string {
  const fwdHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = fwdHost || request.headers.get("host")?.trim() || requestUrl.host;
  const proto = isHttpsRequest(request) ? "https" : "http";
  return `${proto}://${host}`;
}

/** Verify that a browser request came from the same Coolerup origin. */
export function isSameOriginRequest(request: Request, requestUrl: URL): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "same-origin") return true;
  const origin = request.headers.get("origin")?.trim();
  if (!origin) return false;
  const publicOrigin = externalOrigin(request, requestUrl);
  return origin === publicOrigin || origin === requestUrl.origin;
}

export async function issueProxyPass(
  subject: string,
  ttlSeconds = USER_PASS_TTL_SECONDS,
): Promise<string> {
  const key = secret();
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = `${subject}.${exp}`;
  return `${body}.${await hmac(body, key)}`;
}

export async function verifyProxyPass(value: string | null | undefined): Promise<boolean> {
  if (!value) return false;
  const key = secret();
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  const [subject, expRaw, sig] = parts as [string, string, string];
  const exp = Number(expRaw);
  if (!subject || !Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = await hmac(`${subject}.${expRaw}`, key);
  return constantTimeEqual(expected, sig);
}

export function proxyPassCookie(
  value: string,
  isHttps = true,
  ttlSeconds = USER_PASS_TTL_SECONDS,
): string {
  const attrs = [
    `${PROXY_PASS_COOKIE}=${value}`,
    "Path=/api/browser",
    `Max-Age=${ttlSeconds}`,
    "HttpOnly",
  ];
  if (isHttps) {
    attrs.push("Secure", "SameSite=None", "Partitioned");
  } else {
    attrs.push("SameSite=Lax");
  }
  return attrs.join("; ");
}
