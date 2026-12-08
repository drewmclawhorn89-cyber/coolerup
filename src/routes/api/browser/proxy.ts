import { createFileRoute } from "@tanstack/react-router";
import {
  isProxyable,
  proxyErrorPage,
  proxyUrlFor,
  rewriteHtml,
  sanitizeHeaders,
} from "@/lib/browserProxy";
import { isBlockedUrl } from "@/lib/coolerupBrowser";
import {
  isFacebookFamilyHost,
  isMobilePreferredHost,
  isNetflixFamilyHost,
  proxyCookieJar,
  readRequestCookie,
  readSetCookieHeaders,
  sessionIdForHost,
} from "@/lib/proxyCookies";
import {
  PROXY_PASS_COOKIE,
  externalOrigin,
  isHttpsRequest,
  isSameOriginRequest,
  verifyProxyPass,
} from "@/lib/browserProxyAuth.server";

/**
 * Coolerup Browser reverse proxy.
 *
 * Fetches a page server-side, drops the headers that stop it being framed, and
 * streams it back from our own origin. HTML is rewritten so links keep opening
 * inside Coolerup; everything else (JS, CSS, images, fonts, video) streams
 * through untouched so real web apps keep working.
 */

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const TIMEOUT_MS = 20_000;
const MAX_POST_BYTES = 2_000_000;
const SID_COOKIE = "coolerup_proxy_sid";

const BOT_BLOCK_RE =
  /<title>[^<]*(error page|access denied|just a moment|attention required|verify you are human|pardon our interruption|robot check)/i;

const errorResponse = (message: string, target: string, status = 502) =>
  new Response(proxyErrorPage(message, target), {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });

function sidCookieHeader(sid: string, isHttps: boolean): string {
  const attrs = [`${SID_COOKIE}=${sid}`, "Path=/api/browser/proxy", "HttpOnly"];
  if (isHttps) {
    attrs.push("Secure", "SameSite=None", "Partitioned");
  } else {
    attrs.push("SameSite=Lax");
  }
  return attrs.join("; ");
}

async function handle(request: Request): Promise<Response> {
  const requestUrl = new URL(request.url);
  const publicOrigin = externalOrigin(request, requestUrl);
  const isHttps = isHttpsRequest(request);
  const target = requestUrl.searchParams.get("url");

  if (!target || !isProxyable(target)) {
    return errorResponse(
      "That doesn't look like a web address Coolerup can open.",
      target ?? "",
      400,
    );
  }

  if (isBlockedUrl(target)) {
    return errorResponse("Coolerup Browser blocks that site for safety.", target, 403);
  }

  // Require a signed pass issued by Coolerup's same-origin session endpoint.
  const pass = readRequestCookie(request.headers.get("cookie"), PROXY_PASS_COOKIE);
  if (!(await verifyProxyPass(pass))) {
    return errorResponse(
      "Your browser session expired. Tap Refresh to reload this page.",
      target,
      401,
    );
  }

  const targetUrl = new URL(target);
  const isFb = isFacebookFamilyHost(targetUrl.hostname);
  const isNetflix = isNetflixFamilyHost(targetUrl.hostname);
  const method = request.method.toUpperCase();
  if (method === "OPTIONS" && isNetflix) {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
        "access-control-allow-headers": request.headers.get("access-control-request-headers") ?? "*",
      },
    });
  }
  if (method !== "GET" && method !== "HEAD" && method !== "POST") {
    return errorResponse(
      "Coolerup Browser only supports browsing and form submissions.",
      target,
      405,
    );
  }
  if (method === "POST") {
    // A cross-site caller must not be able to use a visitor's isolated proxy
    // session to submit forms. Real frames send at least one of these headers.
    if (!isSameOriginRequest(request, requestUrl)) {
      return errorResponse("This form submission could not be verified.", target, 403);
    }
  }

  const existingSid = readRequestCookie(request.headers.get("cookie"), SID_COOKIE);
  const sid = existingSid ?? crypto.randomUUID();
  const isNewSid = !existingSid;
  const cookieSessionId = sessionIdForHost(sid, targetUrl.hostname);

  const outbound = new Headers();
  outbound.set("user-agent", isMobilePreferredHost(targetUrl.hostname) ? MOBILE_UA : DESKTOP_UA);
  outbound.set("accept", request.headers.get("accept") ?? "text/html,*/*;q=0.8");
  outbound.set("accept-language", request.headers.get("accept-language") ?? "en-US,en;q=0.9");
  outbound.set("accept-encoding", "identity");

  const contentType = request.headers.get("content-type");
  if (contentType) outbound.set("content-type", contentType);
  const range = request.headers.get("range");
  if (range) outbound.set("range", range);

  if (method === "POST") {
    outbound.set("referer", `${targetUrl.origin}/`);
    outbound.set("origin", targetUrl.origin);
  }

  if (isFb) {
    if (method === "GET" || method === "HEAD") outbound.set("referer", `${targetUrl.origin}/`);
    for (const [key, value] of request.headers.entries()) {
      const lower = key.toLowerCase();
      if (lower.startsWith("x-fb-") || lower === "x-asbd-id" || lower === "x-requested-with") {
        outbound.set(lower, value);
      }
    }
  }

  if (isNetflix) {
    outbound.set("referer", `${targetUrl.origin}/`);
    if (method === "POST") outbound.set("origin", targetUrl.origin);
    for (const [key, value] of request.headers.entries()) {
      const lower = key.toLowerCase();
      if (
        lower.startsWith("x-netflix") ||
        lower === "x-requested-with" ||
        lower === "x-csrf-token"
      ) {
        outbound.set(lower, value);
      }
    }
  }

  const cookieHeader = proxyCookieJar.getCookieHeader(cookieSessionId, targetUrl);
  if (cookieHeader) {
    outbound.set("cookie", cookieHeader);
  }

  let body: ArrayBuffer | null = null;
  if (method === "POST") {
    body = (await request.arrayBuffer().catch(() => null)) ?? null;
    if (body && body.byteLength > MAX_POST_BYTES) {
      return errorResponse("That form is too large to submit through Coolerup.", target, 413);
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers: outbound,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && /timeout|abort/i.test(error.name + error.message);
    return errorResponse(
      timedOut
        ? "The site took too long to answer. Try again in a moment."
        : "Coolerup couldn't reach that site. Check the address and try again.",
      target,
    );
  }

  const setCookies = readSetCookieHeaders(upstream.headers);
  if (setCookies.length > 0) {
    proxyCookieJar.setFromHeaders(cookieSessionId, targetUrl, setCookies);
  }

  const headers = sanitizeHeaders(upstream.headers);
  if (isNewSid) {
    headers.append("set-cookie", sidCookieHeader(sid, isHttps));
  }

  // Redirects: keep the browser inside the proxy and block unsafe targets.
  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get("location");
    if (location) {
      let next: string;
      try {
        next = new URL(location, target).href;
      } catch {
        return errorResponse("The site sent an invalid redirect.", target, 502);
      }
      if (!isProxyable(next) || isBlockedUrl(next)) {
        return errorResponse("Coolerup Browser blocked that redirect.", target, 403);
      }
      headers.set("location", proxyUrlFor(next));
    }
    headers.set("cache-control", "no-store");
    return new Response(null, { status: upstream.status, headers });
  }

  // 101/204/205/304 must not carry a body (e.g. YouTube's /error_204 beacon).
  if ([101, 204, 205, 304].includes(upstream.status)) {
    return new Response(null, { status: upstream.status, headers });
  }

  const type = upstream.headers.get("content-type") ?? "";

  if (/text\/html|application\/xhtml\+xml/i.test(type)) {
    const html = await upstream.text().catch(() => "");
    // Sites like eBay or Cloudflare-protected pages return a 403/429 bot wall
    // to server proxies. Show a clean Coolerup page with a 1-tap direct link.
    if (
      (upstream.status === 403 || upstream.status === 429) &&
      (html.length < 12_000 || BOT_BLOCK_RE.test(html))
    ) {
      return errorResponse(
        `${targetUrl.hostname.replace(/^www\./, "")} blocks in-app preview proxies. Tap below to open it directly in your browser.`,
        target,
        200,
      );
    }
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set("cache-control", "no-store");
    return new Response(rewriteHtml(html, target, publicOrigin), {
      status: upstream.status,
      headers,
    });
  }

  // Everything else (CSS, JS, images, fonts, JSON, video) streams straight through.
  return new Response(upstream.body, { status: upstream.status, headers });
}

export const Route = createFileRoute("/api/browser/proxy")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      ANY: ({ request }) => handle(request),
    },
  },
});
