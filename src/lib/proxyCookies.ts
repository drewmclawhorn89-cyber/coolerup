import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Lightweight per-session server-side cookie jar for Coolerup's in-app proxy.
 *
 * Proxied sites (especially Facebook) rely on HTTP cookies (`datr`, `sb`,
 * `c_user`, `xs`, `fr`) for login and navigation. Forwarding raw `Set-Cookie`
 * headers to the browser would fail (domain mismatch) or risk colliding with
 * Coolerup's own cookies, so cookies stay isolated per proxy session on the
 * server and are scoped strictly by target host and path.
 */

export type StoredCookie = {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
  expiresAt: number | null;
  httpOnly?: boolean;
};

const MAX_SESSIONS = 300;
const MAX_COOKIES_PER_SESSION = 150;
const GLOBAL_JAR_KEY = "__coolerup_proxy_cookie_jar__";
const COOKIE_STORE_FILE = path.join(os.tmpdir(), "coolerup-proxy-cookies-v1.json");

export function isMobilePreferredHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "m.facebook.com" ||
    host === "mbasic.facebook.com" ||
    host === "touch.facebook.com" ||
    host === "m.instagram.com"
  );
}

export function isFacebookFamilyHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "facebook.com" ||
    host.endsWith(".facebook.com") ||
    host === "fb.com" ||
    host.endsWith(".fb.com") ||
    host === "fb.watch" ||
    host.endsWith(".fb.watch") ||
    host === "messenger.com" ||
    host.endsWith(".messenger.com") ||
    host === "auth.meta.com" ||
    host === "accountscenter.meta.com"
  );
}

/** Facebook pages plus static/CDN hosts that serve Facebook's login/app scripts. */
export function isFacebookAssetHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return isFacebookFamilyHost(host) || host === "fbcdn.net" || host.endsWith(".fbcdn.net");
}

/** Shared server-side cookie session key so one Netflix sign-in persists for everyone in Coolerup. */
export const SHARED_NETFLIX_SESSION_ID = "coolerup-shared-netflix";

export function isNetflixFamilyHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "netflix.com" ||
    host.endsWith(".netflix.com") ||
    host === "nflxext.com" ||
    host.endsWith(".nflxext.com") ||
    host === "nflxvideo.net" ||
    host.endsWith(".nflxvideo.net") ||
    host === "nflxso.net" ||
    host.endsWith(".nflxso.net") ||
    host === "nflximg.net" ||
    host.endsWith(".nflximg.net")
  );
}

/** Resolve which server-side cookie jar session to use for a proxied host. */
export function sessionIdForHost(sid: string, hostname: string): string {
  return isNetflixFamilyHost(hostname) ? SHARED_NETFLIX_SESSION_ID : sid;
}

function defaultPathFor(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  const idx = pathname.lastIndexOf("/");
  if (idx <= 0) return "/";
  return pathname.slice(0, idx);
}

function domainMatches(requestHost: string, cookieDomain: string, hostOnly: boolean): boolean {
  const req = requestHost.toLowerCase();
  const dom = cookieDomain.toLowerCase();
  if (hostOnly) return req === dom;
  return req === dom || req.endsWith(`.${dom}`);
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  if (cookiePath.endsWith("/")) return true;
  return requestPath.charAt(cookiePath.length) === "/";
}

/** Validate that the target host is permitted to set a cookie for `cookieDomain`. */
function isPermittedCookieDomain(targetHost: string, cookieDomain: string): boolean {
  const target = targetHost.toLowerCase();
  const dom = cookieDomain.toLowerCase().replace(/^\.+/, "");
  if (!dom || !dom.includes(".")) return false;
  return target === dom || target.endsWith(`.${dom}`);
}

export function parseSetCookie(raw: string, targetUrl: URL): StoredCookie | null {
  const parts = raw.split(";").map((p) => p.trim());
  const first = parts.shift();
  if (!first) return null;
  const eq = first.indexOf("=");
  if (eq <= 0) return null;
  const name = first.slice(0, eq).trim();
  const value = first.slice(eq + 1).trim();
  if (!name) return null;

  let domain = targetUrl.hostname.toLowerCase();
  let hostOnly = true;
  let path = defaultPathFor(targetUrl.pathname);
  let expiresAt: number | null = null;
  let httpOnly = false;

  for (const attr of parts) {
    if (!attr) continue;
    const sep = attr.indexOf("=");
    const key = (sep === -1 ? attr : attr.slice(0, sep)).trim().toLowerCase();
    const val = sep === -1 ? "" : attr.slice(sep + 1).trim();

    if (key === "domain" && val) {
      const cleaned = val.toLowerCase().replace(/^\.+/, "");
      if (!isPermittedCookieDomain(targetUrl.hostname, cleaned)) return null;
      domain = cleaned;
      hostOnly = false;
    } else if (key === "path" && val.startsWith("/")) {
      path = val;
    } else if (key === "max-age" && val) {
      const secs = Number(val);
      if (Number.isFinite(secs)) {
        expiresAt = secs <= 0 ? 0 : Date.now() + secs * 1000;
      }
    } else if (key === "expires" && val && expiresAt === null) {
      const ms = Date.parse(val);
      if (Number.isFinite(ms)) expiresAt = ms;
    } else if (key === "httponly") {
      httpOnly = true;
    }
  }

  return { name, value, domain, hostOnly, path, expiresAt, httpOnly };
}

/** Extract Set-Cookie header lines from standard Headers (Node 20+ or fallback). */
export function readSetCookieHeaders(headers: Headers): string[] {
  const typed = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof typed.getSetCookie === "function") {
    return typed.getSetCookie();
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

/** Parse a specific cookie value from an incoming `Cookie` request header. */
export function readRequestCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim();
    }
  }
  return null;
}

type PersistedSessions = Array<[string, Array<[string, StoredCookie]>]>;

function canPersistToDisk(): boolean {
  return (
    typeof process !== "undefined" &&
    !process.env["VITEST"] &&
    typeof fs.readFileSync === "function"
  );
}

export class ProxyCookieJar {
  private sessions = new Map<string, Map<string, StoredCookie>>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistEnabled: boolean;

  constructor(options?: { persist?: boolean }) {
    this.persistEnabled = options?.persist ?? canPersistToDisk();
    if (this.persistEnabled) {
      this.hydrateFromDisk();
    }
  }

  private hydrateFromDisk(): void {
    try {
      if (!fs.existsSync(COOKIE_STORE_FILE)) return;
      const raw = fs.readFileSync(COOKIE_STORE_FILE, "utf8");
      const parsed = JSON.parse(raw) as PersistedSessions;
      if (!Array.isArray(parsed)) return;
      const now = Date.now();
      for (const [sid, entries] of parsed) {
        if (typeof sid !== "string" || !Array.isArray(entries)) continue;
        const map = new Map<string, StoredCookie>();
        for (const [k, c] of entries) {
          if (
            typeof k === "string" &&
            c &&
            typeof c.name === "string" &&
            typeof c.value === "string" &&
            (c.expiresAt === null || c.expiresAt > now)
          ) {
            map.set(k, c);
          }
        }
        if (map.size > 0) this.sessions.set(sid, map);
      }
    } catch {
      /* ignore corrupt or unavailable temp cache */
    }
  }

  private schedulePersist(): void {
    if (!this.persistEnabled || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
        const snapshot: PersistedSessions = [];
        for (const [sid, jar] of this.sessions.entries()) {
          if (jar.size > 0) {
            snapshot.push([sid, Array.from(jar.entries())]);
          }
        }
        fs.writeFileSync(COOKIE_STORE_FILE, JSON.stringify(snapshot), "utf8");
      } catch {
        /* best-effort persistence */
      }
    }, 250);
    if (typeof this.persistTimer.unref === "function") {
      this.persistTimer.unref();
    }
  }

  private touchSession(sessionId: string): Map<string, StoredCookie> {
    let jar = this.sessions.get(sessionId);
    if (jar) {
      this.sessions.delete(sessionId);
      this.sessions.set(sessionId, jar);
      return jar;
    }
    if (this.sessions.size >= MAX_SESSIONS) {
      for (const candidate of this.sessions.keys()) {
        if (candidate !== SHARED_NETFLIX_SESSION_ID) {
          this.sessions.delete(candidate);
          break;
        }
      }
    }
    jar = new Map();
    this.sessions.set(sessionId, jar);
    return jar;
  }

  setFromHeaders(sessionId: string, targetUrl: URL, setCookieHeaders: string[]): void {
    if (!sessionId || setCookieHeaders.length === 0) return;
    const jar = this.touchSession(sessionId);
    const now = Date.now();
    let changed = false;
    for (const raw of setCookieHeaders) {
      const parsed = parseSetCookie(raw, targetUrl);
      if (!parsed) continue;
      const key = `${parsed.domain}|${parsed.path}|${parsed.name}`;
      if (
        parsed.value === "" ||
        parsed.value.toLowerCase() === "deleted" ||
        (parsed.expiresAt !== null && parsed.expiresAt <= now)
      ) {
        if (jar.delete(key)) changed = true;
        continue;
      }
      if (!jar.has(key) && jar.size >= MAX_COOKIES_PER_SESSION) {
        const oldestKey = jar.keys().next().value;
        if (oldestKey) jar.delete(oldestKey);
      }
      jar.delete(key);
      jar.set(key, parsed);
      changed = true;
    }
    if (changed) this.schedulePersist();
  }

  /**
   * Apply non-HttpOnly cookies set by page JS (`document.cookie = ...`) to the
   * server jar. Existing HttpOnly cookies cannot be read or overwritten by JS.
   */
  setClientCookies(sessionId: string, targetUrl: URL, rawCookies: string[]): void {
    if (!sessionId || rawCookies.length === 0) return;
    const jar = this.touchSession(sessionId);
    const now = Date.now();
    let changed = false;
    for (const raw of rawCookies) {
      const parsed = parseSetCookie(raw, targetUrl);
      if (!parsed) continue;
      // Never honor HttpOnly flag from client JS, and never overwrite an existing HttpOnly cookie.
      parsed.httpOnly = false;
      const key = `${parsed.domain}|${parsed.path}|${parsed.name}`;
      const existing = jar.get(key);
      if (existing?.httpOnly) continue;
      // Also guard against a path/subdomain override shadowing an HttpOnly cookie of the same name.
      let blockedByHttpOnly = false;
      for (const candidate of jar.values()) {
        if (
          candidate.httpOnly &&
          candidate.name === parsed.name &&
          domainMatches(targetUrl.hostname, candidate.domain, candidate.hostOnly)
        ) {
          blockedByHttpOnly = true;
          break;
        }
      }
      if (blockedByHttpOnly) continue;

      if (
        parsed.value === "" ||
        parsed.value.toLowerCase() === "deleted" ||
        (parsed.expiresAt !== null && parsed.expiresAt <= now)
      ) {
        if (jar.delete(key)) changed = true;
        continue;
      }
      if (!jar.has(key) && jar.size >= MAX_COOKIES_PER_SESSION) {
        const oldestKey = jar.keys().next().value;
        if (oldestKey) jar.delete(oldestKey);
      }
      jar.delete(key);
      jar.set(key, parsed);
      changed = true;
    }
    if (changed) this.schedulePersist();
  }

  private matchingCookies(sessionId: string, targetUrl: URL): StoredCookie[] {
    const jar = this.sessions.get(sessionId);
    if (!jar || jar.size === 0) return [];
    const now = Date.now();
    const matched: StoredCookie[] = [];

    for (const [key, cookie] of jar.entries()) {
      if (cookie.expiresAt !== null && cookie.expiresAt <= now) {
        jar.delete(key);
        continue;
      }
      if (!domainMatches(targetUrl.hostname, cookie.domain, cookie.hostOnly)) continue;
      if (!pathMatches(targetUrl.pathname || "/", cookie.path)) continue;
      matched.push(cookie);
    }

    // More specific paths first per RFC 6265.
    matched.sort((a, b) => b.path.length - a.path.length);
    return matched;
  }

  getCookieHeader(sessionId: string, targetUrl: URL): string | null {
    const matched = this.matchingCookies(sessionId, targetUrl);
    if (matched.length === 0) return null;
    return matched.map((c) => `${c.name}=${c.value}`).join("; ");
  }

  /** Returns non-HttpOnly cookies visible to `document.cookie` on the target page. */
  getClientCookies(sessionId: string, targetUrl: URL): Record<string, string> {
    const matched = this.matchingCookies(sessionId, targetUrl);
    const out: Record<string, string> = {};
    // Iterate reverse so more specific paths win if duplicated in the flat map.
    for (let i = matched.length - 1; i >= 0; i -= 1) {
      const c = matched[i];
      if (c && !c.httpOnly) {
        out[c.name] = c.value;
      }
    }
    return out;
  }
}

function resolveSharedJar(): ProxyCookieJar {
  if (typeof process !== "undefined" && process.env["VITEST"]) {
    return new ProxyCookieJar({ persist: false });
  }
  const g = globalThis as Record<string, unknown>;
  if (!(g[GLOBAL_JAR_KEY] instanceof ProxyCookieJar)) {
    g[GLOBAL_JAR_KEY] = new ProxyCookieJar();
  }
  return g[GLOBAL_JAR_KEY] as ProxyCookieJar;
}

export const proxyCookieJar = resolveSharedJar();
