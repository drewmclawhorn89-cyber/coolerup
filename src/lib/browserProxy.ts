import { isFacebookAssetHost, isFacebookFamilyHost } from "@/lib/proxyCookies";

/**
 * Coolerup Browser — reverse proxy helpers.
 *
 * Why a proxy at all?
 * -------------------
 * A normal `<iframe src="https://site.com">` is refused by most sites: they send
 * `X-Frame-Options: DENY` or a CSP `frame-ancestors` rule, and the browser shows
 * a blank rectangle. That is the single reason "some sites don't load".
 *
 * So Coolerup fetches the page itself, strips only the *frame-blocking* headers,
 * and serves it back from our own origin. The page's own JavaScript is left
 * untouched for normal sites, while Facebook-family login flows also get
 * virtual `location`/`top`/`parent` isolation and client cookie bridging so
 * Facebook's CSRF/origin/redirect checks succeed inside the Coolerup frame.
 */

/** Path of the server endpoint that does the actual fetching. */
export const PROXY_PATH = "/api/browser/proxy";

/** Blocks loopback, private, link-local and metadata hosts so the proxy can't reach internal services. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (
    !h ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  )
    return true;
  if (h === "metadata.google.internal") return true;
  if (h.includes(":")) {
    return (
      h === "::" ||
      h === "::1" ||
      h.startsWith("fc") ||
      h.startsWith("fd") ||
      h.startsWith("fe80") ||
      h.startsWith("::ffff:")
    );
  }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  if (/^\d+$/.test(h) || /^0x/i.test(h)) return true;
  return false;
}

export function isProxyable(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    return !isPrivateHost(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Wrap a target URL in the Coolerup proxy URL.
 *
 * `origin` should be passed whenever the result is embedded in a proxied page,
 * because those pages carry a base tag pointing at the real site. A
 * root-relative `/api/browser/proxy?...` would resolve against *that* base and
 * escape to the real site; an absolute URL is immune to the base tag.
 */
export function proxyUrlFor(target: string, origin?: string): string {
  const path = `${PROXY_PATH}?url=${encodeURIComponent(target)}`;
  return origin ? `${origin.replace(/\/+$/, "")}${path}` : path;
}

/** Pull the target back out of a proxy URL (or null if it isn't one). */
export function targetFromProxyUrl(url: string): string | null {
  try {
    const parsed = new URL(url, "https://coolerup.local");
    if (parsed.pathname !== PROXY_PATH) return null;
    const target = parsed.searchParams.get("url");
    return target && isProxyable(target) ? target : null;
  } catch {
    return null;
  }
}

const escapeAttr = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const NON_NAV = /^(#|javascript:|mailto:|tel:|data:|blob:|about:|sms:|whatsapp:)/i;

/**
 * Resolve a link found in the page and route it through the proxy.
 * Anything that isn't a normal web navigation is left exactly as it was.
 */
export function rewriteNavUrl(href: string, baseUrl: string, origin?: string): string {
  const trimmed = href.trim();
  if (!trimmed || NON_NAV.test(trimmed)) return href;
  let absolute: string;
  try {
    absolute = new URL(trimmed, baseUrl).href;
  } catch {
    return href;
  }
  if (!isProxyable(absolute)) return href;
  return proxyUrlFor(absolute, origin);
}

const LOC_PROPS = new Set([
  "href",
  "origin",
  "hostname",
  "host",
  "pathname",
  "search",
  "hash",
  "protocol",
  "port",
  "assign",
  "replace",
  "reload",
  "toString",
  "valueOf",
]);

const RE_PREFIX_WORDS = new Set([
  "return",
  "typeof",
  "void",
  "delete",
  "throw",
  "in",
  "instanceof",
  "new",
  "case",
  "else",
  "do",
  "yield",
  "await",
  "export",
  "default",
  "of",
]);

/**
 * Rewrite `window.location`, `document.location`, `self.location`, bare `location.<prop>`,
 * `window.top`, and `window.parent` inside Facebook/Meta JavaScript so their client code
 * sees the real upstream Facebook URL and top-level browsing context while running inside
 * Coolerup's proxy iframe.
 *
 * Uses a lexical scanner so string literals, template text, comments, and regex literals
 * are never corrupted.
 */
export function rewriteFacebookJs(code: string): string {
  if (
    !code ||
    (!code.includes("location") && !code.includes(".top") && !code.includes(".parent"))
  ) {
    return code;
  }
  const out: string[] = [];
  const len = code.length;
  let i = 0;
  let lastChunk = 0;
  let prevChar = "";
  let prevWord = "";
  const tplBraceStack: number[] = [];

  function canPrecedeRegex(): boolean {
    if (!prevChar) return true;
    if ("([{:;,=!?&|+-*%^~<>".includes(prevChar)) return true;
    if (prevWord && RE_PREFIX_WORDS.has(prevWord)) return true;
    return false;
  }

  function scanTemplateBody(): void {
    while (i < len) {
      const c = code[i];
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "`") {
        i += 1;
        prevChar = "`";
        prevWord = "";
        return;
      }
      if (c === "$" && code[i + 1] === "{") {
        i += 2;
        tplBraceStack.push(1);
        prevChar = "{";
        prevWord = "";
        return;
      }
      i += 1;
    }
  }

  while (i < len) {
    const ch = code.charAt(i);

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }

    if (ch === "/" && code[i + 1] === "/") {
      i += 2;
      while (i < len && code[i] !== "\n" && code[i] !== "\r") i += 1;
      continue;
    }

    if (ch === "/" && code[i + 1] === "*") {
      i += 2;
      while (i < len && !(code[i] === "*" && code[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      while (i < len) {
        if (code[i] === "\\") {
          i += 2;
          continue;
        }
        if (code[i] === q) {
          i += 1;
          break;
        }
        i += 1;
      }
      prevChar = q;
      prevWord = "";
      continue;
    }

    if (ch === "`") {
      i += 1;
      scanTemplateBody();
      continue;
    }

    if (tplBraceStack.length > 0) {
      if (ch === "{") {
        const top = tplBraceStack.length - 1;
        tplBraceStack[top] = (tplBraceStack[top] ?? 0) + 1;
        prevChar = "{";
        prevWord = "";
        i += 1;
        continue;
      }
      if (ch === "}") {
        const top = tplBraceStack.length - 1;
        tplBraceStack[top] = (tplBraceStack[top] ?? 0) - 1;
        if (tplBraceStack[tplBraceStack.length - 1] === 0) {
          tplBraceStack.pop();
          i += 1;
          scanTemplateBody();
          continue;
        }
        prevChar = "}";
        prevWord = "";
        i += 1;
        continue;
      }
    }

    if (ch === "/" && canPrecedeRegex()) {
      i += 1;
      let inClass = false;
      while (i < len) {
        if (code[i] === "\\") {
          i += 2;
          continue;
        }
        if (code[i] === "[") inClass = true;
        else if (code[i] === "]") inClass = false;
        else if (code[i] === "/" && !inClass) {
          i += 1;
          break;
        } else if (code[i] === "\n" || code[i] === "\r") {
          break;
        }
        i += 1;
      }
      while (i < len && /[a-z]/i.test(code.charAt(i))) i += 1;
      prevChar = "/";
      prevWord = "";
      continue;
    }

    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$") {
      const start = i;
      i += 1;
      while (i < len) {
        const c = code.charAt(i);
        if (
          (c >= "a" && c <= "z") ||
          (c >= "A" && c <= "Z") ||
          (c >= "0" && c <= "9") ||
          c === "_" ||
          c === "$"
        ) {
          i += 1;
        } else {
          break;
        }
      }
      const word = code.slice(start, i);
      const isProperty = prevChar === ".";

      if (word === "window" || word === "document" || word === "self" || word === "globalThis") {
        let j = i;
        while (j < len && (code[j] === " " || code[j] === "\t")) j += 1;
        if (code[j] === ".") {
          j += 1;
          while (j < len && (code[j] === " " || code[j] === "\t")) j += 1;
          const mStart = j;
          while (j < len && /[a-zA-Z0-9_$]/.test(code.charAt(j))) j += 1;
          const prop = code.slice(mStart, j);
          if (prop === "location") {
            out.push(code.slice(lastChunk, mStart), "__coolerupLoc");
            lastChunk = j;
            i = j;
            prevChar = "d";
            prevWord = "__coolerupLoc";
            continue;
          }
          if (!isProperty && (word === "window" || word === "self" || word === "globalThis")) {
            if (prop === "top") {
              out.push(code.slice(lastChunk, mStart), "__coolerupTop");
              lastChunk = j;
              i = j;
              prevChar = "d";
              prevWord = "__coolerupTop";
              continue;
            }
            if (prop === "parent") {
              out.push(code.slice(lastChunk, mStart), "__coolerupParent");
              lastChunk = j;
              i = j;
              prevChar = "d";
              prevWord = "__coolerupParent";
              continue;
            }
          }
        }
      }

      if (!isProperty && word === "location") {
        let j = i;
        while (j < len && (code[j] === " " || code[j] === "\t")) j += 1;
        if (code[j] === ".") {
          j += 1;
          while (j < len && (code[j] === " " || code[j] === "\t")) j += 1;
          const mStart = j;
          while (j < len && /[a-zA-Z0-9_$]/.test(code.charAt(j))) j += 1;
          const prop = code.slice(mStart, j);
          if (LOC_PROPS.has(prop)) {
            out.push(code.slice(lastChunk, start), "window.__coolerupLoc");
            lastChunk = i;
            prevChar = "d";
            prevWord = "location";
            continue;
          }
        }
      }

      prevChar = "d";
      prevWord = word;
      continue;
    }

    prevChar = ch;
    prevWord = "";
    i += 1;
  }

  if (lastChunk === 0) return code;
  out.push(code.slice(lastChunk));
  return out.join("");
}

/**
 * The runtime injected into every proxied page.
 *
 * Keeps Coolerup's own Supabase keys & auth cookies isolated while preserving
 * the proxied site's own cookies, storage, virtual location, fetch/XHR,
 * history, and form submissions inside the frame.
 */
export const PROXY_SHIM = `<script>(function(){
  var BASE = document.baseURI || location.href;
  var PROXY = "${PROXY_PATH}";
  var REAL_PARENT = window.parent;
  function abs(u){ try { return new URL(u, BASE).href; } catch(e){ return u; } }
  function isProxyUrl(p){ try { return p.origin === location.origin && p.pathname === PROXY; } catch(e){ return false; } }
  function prox(u){
    try {
      if (u == null) return u;
      var a = abs(String(u));
      if (!/^https?:/i.test(a)) return u;
      var parsed = new URL(a);
      // Already one of ours (an anchor we rewrote) \u2014 never wrap twice.
      if (isProxyUrl(parsed)) return a;
      // If a page script built an absolute URL using window.location.origin,
      // point it back at the real upstream origin before proxying.
      if (parsed.origin === location.origin) {
        var baseOrigin = new URL(BASE).origin;
        a = baseOrigin + parsed.pathname + parsed.search + parsed.hash;
      }
      // Absolute on purpose: this document has a base tag pointing at the real
      // site, so a root-relative proxy path would resolve to the wrong host.
      return location.origin + PROXY + "?url=" + encodeURIComponent(a);
    } catch(e){ return u; }
  }
  // The real site URL behind any URL we might be handed.
  function target(u){
    try {
      var p = new URL(abs(String(u)));
      if (isProxyUrl(p)) {
        var t = p.searchParams.get("url");
        if (t) return t;
      }
      return p.href;
    } catch(e){ return String(u); }
  }
  function tell(url){
    try { if (REAL_PARENT !== window) REAL_PARENT.postMessage({ coolerupAddress: url }, "*"); } catch(e){}
  }
  function safe(fn){ try { fn(); } catch(e){} }
  function isFbHost(h){
    h = String(h || "").toLowerCase();
    return h === "facebook.com" || h.endsWith(".facebook.com") || h === "fb.com" || h.endsWith(".fb.com") || h === "fb.watch" || h.endsWith(".fb.watch") || h === "messenger.com" || h.endsWith(".messenger.com") || h === "fbcdn.net" || h.endsWith(".fbcdn.net") || h === "auth.meta.com" || h === "accountscenter.meta.com";
  }
  var IS_FB = false;
  safe(function(){ IS_FB = isFbHost(new URL(BASE).hostname); });

  // --- Virtual top/parent/location for proxied scripts ----------------------
  function go(u, replace){
    try {
      var resolved = abs(String(u));
      if (/^https?:/i.test(resolved)) {
        var currentNoHash = BASE.split("#")[0];
        var nextNoHash = resolved.split("#")[0];
        var nextHash = new URL(resolved).hash;
        if (currentNoHash === nextNoHash && nextHash) {
          BASE = resolved;
          location.hash = nextHash;
          tell(BASE);
          return;
        }
        var dest = prox(resolved);
        if (replace) location.replace(dest);
        else location.href = dest;
      } else {
        if (replace) location.replace(resolved);
        else location.href = resolved;
      }
    } catch(e){}
  }
  var locFacade = {
    get href(){ return BASE; },
    set href(v){ go(v, false); },
    get origin(){ try { return new URL(BASE).origin; } catch(e){ return location.origin; } },
    get protocol(){ try { return new URL(BASE).protocol; } catch(e){ return location.protocol; } },
    get host(){ try { return new URL(BASE).host; } catch(e){ return location.host; } },
    get hostname(){ try { return new URL(BASE).hostname; } catch(e){ return location.hostname; } },
    get port(){ try { return new URL(BASE).port; } catch(e){ return ""; } },
    get pathname(){ try { return new URL(BASE).pathname; } catch(e){ return "/"; } },
    set pathname(v){ try { var u = new URL(BASE); u.pathname = v; go(u.href, false); } catch(e){} },
    get search(){ try { return new URL(BASE).search; } catch(e){ return ""; } },
    set search(v){ try { var u = new URL(BASE); u.search = v; go(u.href, false); } catch(e){} },
    get hash(){ try { return new URL(BASE).hash; } catch(e){ return ""; } },
    set hash(v){ try { var u = new URL(BASE); u.hash = v; BASE = u.href; location.hash = v; tell(BASE); } catch(e){} },
    assign: function(v){ go(v, false); },
    replace: function(v){ go(v, true); },
    reload: function(){ location.reload(); },
    toString: function(){ return BASE; },
    valueOf: function(){ return BASE; }
  };
  safe(function(){
    Object.defineProperty(window, "__coolerupTop", { configurable: true, get: function(){ return window; } });
    Object.defineProperty(window, "__coolerupParent", { configurable: true, get: function(){ return window; } });
    Object.defineProperty(window, "__coolerupLoc", { configurable: true, get: function(){ return locFacade; }, set: function(v){ go(v, false); } });
    Object.defineProperty(document, "__coolerupLoc", { configurable: true, get: function(){ return locFacade; }, set: function(v){ go(v, false); } });
  });

  // --- Keep Coolerup's own storage & cookies out of reach of proxied sites -
  var cookieJar = {};
  var pendingRawCookies = [];
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  var cookieSyncTimer = null;

  function applyCookiePair(name, val, expired){
    if (!name) return;
    if (expired) delete cookieJar[name];
    else cookieJar[name] = val;
  }

  function applyRawCookieString(raw){
    var parts = String(raw || "").split(";");
    var pair = parts[0] || "";
    var eq = pair.indexOf("=");
    if (eq <= 0) return null;
    var name = pair.slice(0, eq).trim();
    var val = pair.slice(eq + 1).trim();
    if (!name) return null;
    var expired = /max-age\\s*=\\s*0\\b/i.test(raw) || /expires\\s*=\\s*Thu,\\s*01[- ]Jan[- ]1970/i.test(raw);
    if (!expired) {
      for (var idx = 1; idx < parts.length; idx++) {
        var attr = parts[idx].trim();
        var sep = attr.indexOf("=");
        if (sep > 0) {
          var ak = attr.slice(0, sep).trim().toLowerCase();
          var av = attr.slice(sep + 1).trim();
          if (ak === "max-age" && Number(av) <= 0) expired = true;
          else if (ak === "expires") {
            var ms = Date.parse(av);
            if (!isNaN(ms) && ms <= Date.now()) expired = true;
          }
        }
      }
    }
    applyCookiePair(name, val, expired);
    return String(raw || "").replace(/[\\r\\n]+/g, " ");
  }

  function drainPendingCookiesHeader(){
    if (!pendingRawCookies.length) return null;
    var copy = pendingRawCookies.slice(0, 40);
    pendingRawCookies = pendingRawCookies.slice(40);
    return JSON.stringify(copy);
  }

  function flushCookiesNow(){
    if (!pendingRawCookies.length || !nativeFetch) return;
    var payload = drainPendingCookiesHeader();
    if (!payload) return;
    try {
      nativeFetch(location.origin + PROXY + "?url=" + encodeURIComponent(BASE) + "&__coolerup_ck=1", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "content-type": "application/json", "x-coolerup-cookie-sync": "1" },
        body: payload
      }).catch(function(){});
    } catch(e){}
  }

  function scheduleCookieSync(){
    if (cookieSyncTimer) return;
    cookieSyncTimer = setTimeout(function(){
      cookieSyncTimer = null;
      flushCookiesNow();
    }, 30);
  }

  function ingestResponseSetCookies(rawHeader){
    if (!rawHeader) return;
    try {
      var list = JSON.parse(rawHeader);
      if (!Array.isArray(list)) return;
      for (var i = 0; i < list.length; i++) {
        applyRawCookieString(list[i]);
      }
    } catch(e){}
  }

  safe(function(){
    var cfg = document.getElementById("__coolerup_cfg");
    if (cfg && cfg.textContent) {
      var parsedCfg = JSON.parse(cfg.textContent);
      if (parsedCfg && parsedCfg.cookies && typeof parsedCfg.cookies === "object") {
        Object.keys(parsedCfg.cookies).forEach(function(k){
          cookieJar[k] = String(parsedCfg.cookies[k]);
        });
      }
      cfg.remove();
    }
  });

  safe(function(){
    var siteOrigin = "site";
    try { siteOrigin = new URL(BASE).origin; } catch(e){}
    var keyPrefix = "__cl_site:" + siteOrigin + ":";
    function makeScopedStorage(backing){
      var mem = {};
      function ownKeys(){
        if (backing) {
          try {
            var out = [];
            for (var i = 0; i < backing.length; i++) {
              var k = backing.key(i);
              if (k && k.indexOf(keyPrefix) === 0) out.push(k.slice(keyPrefix.length));
            }
            return out;
          } catch(e){}
        }
        return Object.keys(mem);
      }
      return {
        getItem: function(k){
          var name = String(k);
          if (backing) {
            try { return backing.getItem(keyPrefix + name); } catch(e){}
          }
          return Object.prototype.hasOwnProperty.call(mem, name) ? mem[name] : null;
        },
        setItem: function(k, v){
          var name = String(k), val = String(v);
          if (backing) {
            try { backing.setItem(keyPrefix + name, val); return; } catch(e){}
          }
          mem[name] = val;
        },
        removeItem: function(k){
          var name = String(k);
          if (backing) {
            try { backing.removeItem(keyPrefix + name); } catch(e){}
          }
          delete mem[name];
        },
        clear: function(){
          if (backing) {
            try {
              ownKeys().forEach(function(shortKey){ backing.removeItem(keyPrefix + shortKey); });
              return;
            } catch(e){}
          }
          mem = {};
        },
        key: function(i){
          var list = ownKeys();
          return i >= 0 && i < list.length ? list[i] : null;
        },
        get length(){ return ownKeys().length; }
      };
    }
    var realLS = null, realSS = null;
    try { realLS = window.localStorage; } catch(e){}
    try { realSS = window.sessionStorage; } catch(e){}
    try { Object.defineProperty(window, "localStorage", { value: makeScopedStorage(realLS), configurable: true }); } catch(e){}
    try { Object.defineProperty(window, "sessionStorage", { value: makeScopedStorage(realSS), configurable: true }); } catch(e){}
    try {
      Object.defineProperty(document, "cookie", {
        configurable: true,
        get: function(){
          return Object.keys(cookieJar).map(function(k){ return k + "=" + cookieJar[k]; }).join("; ");
        },
        set: function(raw){
          var normalized = applyRawCookieString(raw);
          if (normalized) {
            pendingRawCookies.push(normalized);
            scheduleCookieSync();
          }
        }
      });
    } catch(e){}
  });

  // --- fetch ---------------------------------------------------------------
  safe(function(){
    var f = window.fetch;
    if (!f) return;
    window.fetch = function(input, init){
      var nextInit = init ? Object.assign({}, init) : undefined;
      try {
        if (typeof input === "string") {
          input = prox(input);
        } else if (input instanceof URL) {
          input = prox(input.href);
        } else if (input && input.url) {
          var pUrl = prox(input.url);
          var reqInit = {
            method: (nextInit && nextInit.method) || input.method || "GET",
            headers: new Headers((nextInit && nextInit.headers) || input.headers),
            credentials: "same-origin",
            cache: (nextInit && nextInit.cache) || input.cache,
            redirect: (nextInit && nextInit.redirect) || input.redirect,
            referrerPolicy: (nextInit && nextInit.referrerPolicy) || input.referrerPolicy,
            keepalive: (nextInit && nextInit.keepalive) || input.keepalive,
            signal: (nextInit && nextInit.signal) || input.signal
          };
          if (nextInit && nextInit.body !== undefined) reqInit.body = nextInit.body;
          else if (input.body != null && reqInit.method !== "GET" && reqInit.method !== "HEAD") {
            reqInit.body = input.body;
            reqInit.duplex = "half";
          }
          input = new Request(pUrl, reqInit);
          nextInit = undefined;
        }
        var hdrSource = input instanceof Request ? input.headers : new Headers((nextInit && nextInit.headers) || undefined);
        var ckHeader = drainPendingCookiesHeader();
        if (ckHeader) hdrSource.set("x-coolerup-client-cookies", ckHeader);
        if (input instanceof Request) {
          if (input.credentials === "omit") {
            input = new Request(input, { credentials: "same-origin" });
          }
        } else {
          nextInit = nextInit || {};
          if (nextInit.credentials === "omit" || !nextInit.credentials) nextInit.credentials = "same-origin";
          if (nextInit.integrity) delete nextInit.integrity;
          if (ckHeader) nextInit.headers = hdrSource;
        }
      } catch(e){}
      return f.call(this, input, nextInit).then(function(res){
        try { ingestResponseSetCookies(res.headers.get("x-coolerup-set-cookies")); } catch(e){}
        return res;
      });
    };
  });

  // --- Response.url & XMLHttpRequest.responseURL ---------------------------
  safe(function(){
    var rDesc = typeof Response !== "undefined" ? Object.getOwnPropertyDescriptor(Response.prototype, "url") : null;
    if (rDesc && rDesc.get) {
      Object.defineProperty(Response.prototype, "url", {
        configurable: true,
        get: function(){
          var raw = rDesc.get.call(this);
          return raw ? target(raw) : raw;
        }
      });
    }
  });

  // --- sendBeacon ----------------------------------------------------------
  safe(function(){
    if (!navigator || typeof navigator.sendBeacon !== "function") return;
    var origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function(url, data){
      try { return origBeacon(prox(url), data); } catch(e){ return true; }
    };
  });

  // --- XMLHttpRequest ------------------------------------------------------
  safe(function(){
    var open = XMLHttpRequest.prototype.open;
    var send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url){
      try { arguments[1] = prox(url); } catch(e){}
      return open.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function(){
      try {
        var ckHeader = drainPendingCookiesHeader();
        if (ckHeader) this.setRequestHeader("x-coolerup-client-cookies", ckHeader);
        this.addEventListener("readystatechange", function(){
          if (this.readyState === 2 || this.readyState === 4) {
            try { ingestResponseSetCookies(this.getResponseHeader("x-coolerup-set-cookies")); } catch(e){}
          }
        });
      } catch(e){}
      return send.apply(this, arguments);
    };
    var xDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, "responseURL");
    if (xDesc && xDesc.get) {
      Object.defineProperty(XMLHttpRequest.prototype, "responseURL", {
        configurable: true,
        get: function(){
          var raw = xDesc.get.call(this);
          return raw ? target(raw) : raw;
        }
      });
    }
  });

  // --- Dynamic Facebook/Meta bootloader scripts ----------------------------
  safe(function(){
    if (!IS_FB || typeof HTMLScriptElement === "undefined") return;
    function shouldProxyScript(u){
      try {
        var resolved = new URL(String(u), BASE);
        if (!/^https?:/i.test(resolved.protocol)) return false;
        if (isProxyUrl(resolved)) return false;
        return isFbHost(resolved.hostname);
      } catch(e){ return false; }
    }
    var srcDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, "src");
    if (srcDesc && srcDesc.set && srcDesc.get) {
      Object.defineProperty(HTMLScriptElement.prototype, "src", {
        configurable: true,
        get: function(){ return srcDesc.get.call(this); },
        set: function(val){
          try {
            if (shouldProxyScript(val)) {
              this.removeAttribute("crossorigin");
              this.removeAttribute("integrity");
              return srcDesc.set.call(this, prox(val));
            }
          } catch(e){}
          return srcDesc.set.call(this, val);
        }
      });
    }
    var origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(name, value){
      try {
        if (this.tagName === "SCRIPT") {
          var lname = String(name).toLowerCase();
          if ((lname === "crossorigin" || lname === "integrity") && this.__coolerupProxied) return;
          if (lname === "src" && shouldProxyScript(value)) {
            this.__coolerupProxied = true;
            this.removeAttribute("crossorigin");
            this.removeAttribute("integrity");
            value = prox(value);
          }
        }
      } catch(e){}
      return origSetAttr.call(this, name, value);
    };
  });

  // --- history -------------------------------------------------------------
  // Always keep the frame on /api/browser/proxy?url=.... Replacing it with the
  // site's own path (for example /search?q=...) makes a refresh load Coolerup's
  // route with that path instead of the website. Proxy URLs also make reload,
  // back/forward and SPA navigation resolve to the correct upstream page.
  safe(function(){
    try {
      var locParsed = new URL(location.href);
      if (isProxyUrl(locParsed)) {
        var realInit = locParsed.searchParams.get("url");
        if (realInit) {
          var initUrl = new URL(realInit);
          BASE = initUrl.href;
          tell(initUrl.href);
        }
      }
    } catch(e){}

    ["pushState", "replaceState"].forEach(function(k){
      var orig = history[k];
      if (!orig) return;
      history[k] = function(state, title, url){
        var real = url == null ? null : target(url);
        try {
          if (url != null) {
            var t = new URL(real);
            if (/^https?:/i.test(t.protocol)) {
              BASE = t.href;
              arguments[2] = location.origin + PROXY + "?url=" + encodeURIComponent(t.href);
            }
          }
        } catch(e){}
        var out = orig.apply(this, arguments);
        if (real) tell(real);
        return out;
      };
    });
  });

  // --- back/forward: keep the address bar in sync ---------------------------
  safe(function(){
    window.addEventListener("popstate", function(){
      try {
        var t = target(location.href);
        if (/^https?:/i.test(t)) BASE = t;
        tell(t);
      } catch(e){}
    });
  });

  // --- location.assign / replace -------------------------------------------
  safe(function(){
    ["assign", "replace"].forEach(function(k){
      var orig = location[k];
      if (typeof orig !== "function") return;
      try {
        location[k] = function(url){ return orig.call(location, prox(url)); };
      } catch(e){}
    });
  });

  // --- window.open ---------------------------------------------------------
  safe(function(){
    var o = window.open;
    if (typeof o !== "function") return;
    window.open = function(url){
      try { arguments[0] = prox(url); } catch(e){}
      return o.apply(window, arguments);
    };
  });

  // --- Dynamic links: keep JS-rendered <a> navigations inside Coolerup -----
  safe(function(){
    document.addEventListener("click", function(ev){
      if (ev.defaultPrevented) return;
      var node = ev.target;
      var anchor = node && node.closest ? node.closest("a[href]") : null;
      if (!anchor) return;
      var rawHref = anchor.getAttribute("href") || "";
      if (!rawHref || /^(#|javascript:|mailto:|tel:|data:|blob:|about:|sms:|whatsapp:)/i.test(rawHref.trim())) return;
      try {
        var resolved = new URL(rawHref, BASE);
        if (!/^https?:/i.test(resolved.protocol)) return;
        if (isProxyUrl(resolved)) return;
        ev.preventDefault();
        anchor.removeAttribute("target");
        location.href = prox(resolved.href);
      } catch(e){}
    }, false);
  });

  // --- Forms: send GET and POST forms through the proxy too ----------------
  function prepareFormSubmission(form, ev){
    var method = (form.getAttribute("method") || "get").toLowerCase();
    var rawAction = form.getAttribute("action") || target(location.href);
    if (method !== "get") {
      try {
        var nextAction = prox(target(rawAction));
        if (nextAction) form.setAttribute("action", nextAction);
      } catch(e){}
      flushCookiesNow();
      return false;
    }
    try {
      // Form fields belong inside the encoded upstream URL. Appending them
      // after the proxy's own ?url=... sends them to Coolerup instead.
      var actionUrl = new URL(target(rawAction), BASE);
      var params = new URLSearchParams();
      new FormData(form).forEach(function(value, key){
        if (typeof value === "string") params.append(key, value);
      });
      actionUrl.search = params.toString();
      if (ev) ev.preventDefault();
      flushCookiesNow();
      location.href = prox(actionUrl.href);
      return true;
    } catch(e){ return false; }
  }
  safe(function(){
    document.addEventListener("submit", function(ev){
      var form = ev.target;
      if (!form || form.tagName !== "FORM") return;
      prepareFormSubmission(form, ev);
    }, true);
    if (typeof HTMLFormElement !== "undefined") {
      var origSubmit = HTMLFormElement.prototype.submit;
      HTMLFormElement.prototype.submit = function(){
        if (prepareFormSubmission(this, null)) return;
        return origSubmit.apply(this, arguments);
      };
    }
  });
})();</script>`;

/** Strip attributes that would let a link escape the in-app browser. */
function stripTargetBlank(tag: string): string {
  return tag
    .replace(/\s+target\s*=\s*(["'])_blank\1/gi, "")
    .replace(/\s+target\s*=\s*_blank\b/gi, "");
}

function stripCrossoriginAndIntegrity(tag: string): string {
  return tag
    .replace(/\s+crossorigin(?:\s*=\s*(?:(["']).*?\1|[^\s>]+))?/gi, "")
    .replace(/\s+integrity(?:\s*=\s*(?:(["']).*?\1|[^\s>]+))?/gi, "");
}

function safeJsonForHtml(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function shouldRewriteFacebookAssets(baseUrl: string): boolean {
  try {
    return isFacebookFamilyHost(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

function rewriteDataScriptUrl(dataUrl: string): string {
  const match = dataUrl.match(
    /^(data:(?:text|application)\/(?:x-)?javascript[^,]*;base64,)([A-Za-z0-9+/=_-]+)$/i,
  );
  if (!match?.[1] || !match[2]) return dataUrl;
  try {
    const decoded = Buffer.from(match[2], "base64").toString("utf8");
    const rewritten = rewriteFacebookJs(decoded);
    if (rewritten === decoded) return dataUrl;
    return `${match[1]}${Buffer.from(rewritten, "utf8").toString("base64")}`;
  } catch {
    return dataUrl;
  }
}

function isExecutableScriptOpenTag(openTag: string): boolean {
  const typeMatch = /\btype\s*=\s*(?:(["'])(.*?)\1|([^\s>]+))/i.exec(openTag);
  if (!typeMatch) return true;
  const mime = (typeMatch[2] ?? typeMatch[3] ?? "").trim().toLowerCase();
  if (!mime) return true;
  return /^(?:text|application)\/(?:x-)?(?:java|ecma)script$|^module$/i.test(mime);
}

export type RewriteHtmlOptions = {
  initialCookies?: Record<string, string>;
};

/**
 * Rewrite a proxied HTML document.
 *
 * For standard websites, subresources (scripts, styles, images) are left alone
 * and resolved via `<base>`. For Facebook-family pages, scripts and preload links
 * are also routed through the proxy and scrubbed of CORS/integrity mismatch
 * attributes so `window.location`/`window.top` checks succeed inside the frame.
 */
export function rewriteHtml(
  html: string,
  baseUrl: string,
  origin?: string,
  options?: RewriteHtmlOptions,
): string {
  let out = html;
  const fbMode = shouldRewriteFacebookAssets(baseUrl);

  // Drop any existing base tag or meta CSP so ours is the only policy.
  out = out.replace(/<base\b[^>]*>/gi, "");
  out = out.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, "");

  // Rewrite <meta http-equiv="refresh" content="0;url=...">
  out = out.replace(/<meta\b[^>]*http-equiv\s*=\s*(["']?)refresh\1[^>]*>/gi, (tag) =>
    tag.replace(
      /(\bcontent\s*=\s*)(["'])([^"']*\burl\s*=\s*)([^"';\s]+)([^"']*)\2/i,
      (_m, pre: string, q: string, prefix: string, urlPart: string, suffix: string) =>
        `${pre}${q}${prefix}${rewriteNavUrl(urlPart, baseUrl, origin)}${suffix}${q}`,
    ),
  );

  // For Facebook-family documents, rewrite executable inline/external scripts & script preloads
  // BEFORE injecting PROXY_SHIM so PROXY_SHIM itself keeps its real `location`/`parent` hooks.
  if (fbMode) {
    out = out.replace(
      /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi,
      (_full, openTag: string, body: string, closeTag: string) => {
        const srcMatch = /(\bsrc\s*=\s*)(["'])(.*?)\2/i.exec(openTag);
        if (srcMatch?.[3] !== undefined) {
          const rawSrc = srcMatch[3];
          if (/^data:/i.test(rawSrc.trim())) {
            const nextData = rewriteDataScriptUrl(rawSrc.trim());
            const nextTag = openTag.replace(
              /(\bsrc\s*=\s*)(["'])(.*?)\2/i,
              (_m, pre: string, q: string) => `${pre}${q}${nextData}${q}`,
            );
            return `${nextTag}${body}${closeTag}`;
          }
          let absSrc = "";
          try {
            absSrc = new URL(rawSrc.trim(), baseUrl).href;
          } catch {
            return `${openTag}${body}${closeTag}`;
          }
          if (!/^https?:/i.test(absSrc) || !isFacebookAssetHost(new URL(absSrc).hostname)) {
            return `${openTag}${body}${closeTag}`;
          }
          const cleanedOpen = stripCrossoriginAndIntegrity(openTag).replace(
            /(\bsrc\s*=\s*)(["'])(.*?)\2/i,
            (_m, pre: string, q: string, srcVal: string) =>
              `${pre}${q}${rewriteNavUrl(srcVal, baseUrl, origin)}${q}`,
          );
          return `${cleanedOpen}${body}${closeTag}`;
        }
        if (body && isExecutableScriptOpenTag(openTag)) {
          return `${openTag}${rewriteFacebookJs(body)}${closeTag}`;
        }
        return `${openTag}${body}${closeTag}`;
      },
    );

    out = out.replace(/<link\b[^>]*>/gi, (tag) => {
      if (!/\bas\s*=\s*(["']?)script\1/i.test(tag)) return tag;
      const hrefMatch = /\bhref\s*=\s*(["'])(.*?)\1/i.exec(tag);
      if (hrefMatch?.[2] === undefined) return tag;
      try {
        const absHref = new URL(hrefMatch[2].trim(), baseUrl).href;
        if (!isFacebookAssetHost(new URL(absHref).hostname)) return tag;
      } catch {
        return tag;
      }
      return stripCrossoriginAndIntegrity(tag).replace(
        /(\bhref\s*=\s*)(["'])(.*?)\2/i,
        (_m, pre: string, q: string, hrefVal: string) =>
          `${pre}${q}${rewriteNavUrl(hrefVal, baseUrl, origin)}${q}`,
      );
    });
  }

  const hasInitCookies = options?.initialCookies && Object.keys(options.initialCookies).length > 0;
  const cfgTag = hasInitCookies
    ? `<script id="__coolerup_cfg" type="application/json">${safeJsonForHtml({ cookies: options.initialCookies })}</script>`
    : "";

  const inject = `<base href="${escapeAttr(baseUrl)}">${cfgTag}${PROXY_SHIM}`;
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}${inject}`);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${inject}</head>`);
  } else {
    out = inject + out;
  }

  // <a href="...">  →  proxy URL
  out = out.replace(/<a\b[^>]*>/gi, (tag) =>
    stripTargetBlank(tag).replace(
      /(\bhref\s*=\s*)(["'])(.*?)\2/i,
      (_m, pre: string, quote: string, href: string) =>
        `${pre}${quote}${rewriteNavUrl(href, baseUrl, origin)}${quote}`,
    ),
  );

  // <form action="...">  →  proxy URL (also inject action when missing so <base> can't hijack submits)
  const fallbackFormAction = escapeAttr(proxyUrlFor(baseUrl, origin));
  out = out.replace(/<form\b[^>]*>/gi, (tag) => {
    if (/\baction\s*=\s*/i.test(tag)) {
      return tag.replace(
        /(\baction\s*=\s*)(["'])(.*?)\2/i,
        (_m, pre: string, quote: string, action: string) =>
          `${pre}${quote}${action.trim() ? rewriteNavUrl(action, baseUrl, origin) : fallbackFormAction}${quote}`,
      );
    }
    return tag.replace(/^<form\b/i, `<form action="${fallbackFormAction}"`);
  });

  return out;
}

/** Response headers that must never be forwarded to the in-app browser. */
const DROP_HEADERS = new Set([
  "x-frame-options",
  "content-security-policy",
  "content-security-policy-report-only",
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "set-cookie",
  "strict-transport-security",
  "cross-origin-opener-policy",
  "cross-origin-embedder-policy",
  "cross-origin-resource-policy",
  "access-control-allow-credentials",
]);

/** Copy a site's headers, dropping the ones that would block or corrupt us. */
export function sanitizeHeaders(source: Headers): Headers {
  const headers = new Headers();
  source.forEach((value, key) => {
    if (!DROP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
  });
  headers.set("access-control-allow-origin", "*");
  headers.set("x-coolerup-proxy", "1");
  return headers;
}

/** A friendly, Coolerup-branded error page instead of a raw stack trace. */
export function proxyErrorPage(message: string, target: string): string {
  const safeMessage = escapeAttr(message);
  const safeTarget = escapeAttr(target);
  const openLink = isProxyable(target)
    ? `<a href="${safeTarget}" target="_blank" rel="noopener noreferrer">Open the site directly</a>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Coolerup Browser</title>
<style>
  html,body{margin:0;height:100%;background:#000;color:#fff;
    font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  .wrap{height:100%;display:flex;flex-direction:column;align-items:center;
    justify-content:center;gap:12px;padding:24px;text-align:center}
  .badge{font-size:34px}
  h1{font-size:15px;margin:0;font-weight:800}
  p{margin:0;max-width:340px;font-size:12px;line-height:1.6;color:rgba(255,255,255,.55)}
  code{font-size:11px;color:rgba(255,255,255,.4);word-break:break-all}
  a{margin-top:6px;background:#fff;color:#000;text-decoration:none;
    padding:8px 16px;border-radius:999px;font-size:12px;font-weight:700}
</style></head><body><div class="wrap">
  <div class="badge">🌐</div>
  <h1>Coolerup Browser couldn't load this page</h1>
  <p>${safeMessage}</p>
  <code>${safeTarget}</code>
  ${openLink}
</div></body></html>`;
}
