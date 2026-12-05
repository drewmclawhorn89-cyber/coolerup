/**
 * Signed pass that lets a signed-in account use the Coolerup Browser proxy.
 * The pass lives in an HttpOnly cookie scoped to /api/browser so the framed
 * pages (which can't send a bearer token) carry it on every request.
 */
export const PROXY_PASS_COOKIE = "coolerup_proxy_pass";
const PASS_TTL_SECONDS = 12 * 60 * 60;

function secret(): string | null {
  const value = process.env["BROWSER_PROXY_SECRET"];
  return value && value.length >= 32 ? value : null;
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

export async function issueProxyPass(userId: string): Promise<string | null> {
  const key = secret();
  if (!key) return null;
  const exp = Math.floor(Date.now() / 1000) + PASS_TTL_SECONDS;
  const body = `${userId}.${exp}`;
  return `${body}.${await hmac(body, key)}`;
}

export async function verifyProxyPass(value: string | null | undefined): Promise<boolean> {
  const key = secret();
  if (!key || !value) return false;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  const [userId, expRaw, sig] = parts as [string, string, string];
  const exp = Number(expRaw);
  if (!userId || !Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = await hmac(`${userId}.${expRaw}`, key);
  return expected === sig;
}

export function proxyPassCookie(value: string): string {
  return `${PROXY_PASS_COOKIE}=${value}; Path=/api/browser; Max-Age=${PASS_TTL_SECONDS}; HttpOnly; Secure; SameSite=None; Partitioned`;
}
