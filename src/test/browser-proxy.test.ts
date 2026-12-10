import { describe, expect, it } from "vitest";
import {
  PROXY_PATH,
  isProxyable,
  proxyErrorPage,
  proxyUrlFor,
  rewriteFacebookJs,
  rewriteHtml,
  rewriteNavUrl,
  sanitizeHeaders,
  targetFromProxyUrl,
} from "@/lib/browserProxy";

describe("isProxyable", () => {
  it("accepts http and https", () => {
    expect(isProxyable("https://example.com")).toBe(true);
    expect(isProxyable("http://example.com/a?b=1")).toBe(true);
  });

  it("rejects everything else", () => {
    expect(isProxyable("javascript:alert(1)")).toBe(false);
    expect(isProxyable("mailto:a@b.com")).toBe(false);
    expect(isProxyable("about:blank")).toBe(false);
    expect(isProxyable("not a url")).toBe(false);
  });
});

describe("proxyUrlFor / targetFromProxyUrl", () => {
  it("round-trips a target", () => {
    const target = "https://en.wikipedia.org/wiki/Web_browser?x=1&y=2";
    const proxied = proxyUrlFor(target);
    expect(proxied.startsWith(PROXY_PATH)).toBe(true);
    expect(targetFromProxyUrl(proxied)).toBe(target);
  });

  it("prefixes an origin when given one", () => {
    expect(proxyUrlFor("https://example.com", "http://localhost:8099")).toBe(
      `http://localhost:8099${PROXY_PATH}?url=https%3A%2F%2Fexample.com`,
    );
  });

  it("strips trailing slashes from the origin", () => {
    expect(proxyUrlFor("https://example.com", "http://localhost:8099/")).toBe(
      `http://localhost:8099${PROXY_PATH}?url=https%3A%2F%2Fexample.com`,
    );
  });

  it("returns null for non-proxy URLs", () => {
    expect(targetFromProxyUrl("https://example.com")).toBeNull();
    expect(targetFromProxyUrl(`${PROXY_PATH}?url=javascript:alert(1)`)).toBeNull();
    expect(targetFromProxyUrl(`${PROXY_PATH}`)).toBeNull();
  });
});

describe("rewriteNavUrl", () => {
  const base = "https://en.wikipedia.org/wiki/Web_browser";

  it("routes relative links through the proxy", () => {
    expect(rewriteNavUrl("/wiki/Browser_war", base)).toBe(
      `${PROXY_PATH}?url=${encodeURIComponent("https://en.wikipedia.org/wiki/Browser_war")}`,
    );
  });

  it("resolves protocol-relative and absolute links", () => {
    expect(rewriteNavUrl("//example.com/x", base)).toBe(
      `${PROXY_PATH}?url=${encodeURIComponent("https://example.com/x")}`,
    );
    expect(rewriteNavUrl("https://example.com/y", base)).toBe(
      `${PROXY_PATH}?url=${encodeURIComponent("https://example.com/y")}`,
    );
  });

  it("emits absolute proxy URLs when an origin is supplied", () => {
    expect(rewriteNavUrl("/wiki/Browser_war", base, "http://localhost:8099")).toBe(
      `http://localhost:8099${PROXY_PATH}?url=${encodeURIComponent(
        "https://en.wikipedia.org/wiki/Browser_war",
      )}`,
    );
  });

  it("leaves non-navigational links untouched", () => {
    for (const href of ["#top", "mailto:a@b.com", "javascript:void(0)", "tel:+15551234"]) {
      expect(rewriteNavUrl(href, base)).toBe(href);
    }
  });
});

describe("rewriteHtml", () => {
  const html = `<!doctype html><html><head><title>T</title></head><body>
    <a href="/next" target="_blank">Next</a>
    <a href="#anchor">Anchor</a>
    <form action="/search"><input name="q"></form>
    <img src="/logo.png"><script src="/app.js"></script>
  </body></html>`;

  const out = rewriteHtml(html, "https://example.com/page", "http://localhost:8099");

  it("injects exactly one base tag pointing at the real site", () => {
    expect(out.match(/<base\b/gi)).toHaveLength(1);
    expect(out).toContain('<base href="https://example.com/page">');
  });

  it("injects the runtime shim", () => {
    expect(out).toContain("coolerupAddress");
    expect(out).toContain(PROXY_PATH);
  });

  it("keeps frame history on proxy URLs instead of Coolerup app paths", () => {
    expect(out).toContain('location.origin + PROXY + "?url=" + encodeURIComponent(t.href)');
    expect(out).not.toContain("location.origin + initUrl.pathname");
    expect(out).not.toContain("location.origin + t.pathname");
  });

  it("encodes GET form fields into the upstream target", () => {
    expect(out).toContain("actionUrl.search = params.toString()");
    expect(out).toContain("location.href = prox(actionUrl.href)");
    expect(out).not.toContain('t + (t.indexOf("?") >= 0 ? "&" : "?") + params');
  });

  it("rewrites anchors through the proxy and drops target=_blank", () => {
    expect(out).toContain(
      `href="http://localhost:8099${PROXY_PATH}?url=${encodeURIComponent(
        "https://example.com/next",
      )}"`,
    );
    expect(out).not.toContain('target="_blank"');
  });

  it("leaves in-page anchors alone", () => {
    expect(out).toContain('href="#anchor"');
  });

  it("rewrites form actions", () => {
    expect(out).toContain(
      `action="http://localhost:8099${PROXY_PATH}?url=${encodeURIComponent(
        "https://example.com/search",
      )}"`,
    );
  });

  it("does not rewrite subresources on standard sites", () => {
    expect(out).toContain('src="/logo.png"');
    expect(out).toContain('src="/app.js"');
  });

  it("replaces an existing base tag instead of adding a second one", () => {
    const withBase = rewriteHtml(
      '<html><head><base href="https://evil.test/"></head><body></body></html>',
      "https://example.com/",
    );
    expect(withBase.match(/<base\b/gi)).toHaveLength(1);
    expect(withBase).not.toContain("evil.test");
  });

  it("handles documents without a head", () => {
    const out2 = rewriteHtml("<p>hi</p>", "https://example.com/");
    expect(out2).toContain("<base href=");
    expect(out2).toContain("<p>hi</p>");
  });

  it("rewrites Facebook login scripts, preloads, missing-action forms, and seeds client cookies", () => {
    const fbHtml = `<!doctype html><html><head>
      <link rel="preload" href="https://z-m-static.xx.fbcdn.net/rsrc.php/app.js" as="script" crossorigin="anonymous" />
      <script src="https://z-m-static.xx.fbcdn.net/rsrc.php/app.js" crossorigin="anonymous" integrity="sha256-abc"></script>
      <script type="application/json" data-sjs>{"origin":"window.location.origin"}</script>
      <script>var h = window.location.hostname; var firstParty = window.self === window.top;</script>
    </head><body>
      <form id="login_form" method="POST"><input name="email"></form>
    </body></html>`;

    const rewritten = rewriteHtml(
      fbHtml,
      "https://www.facebook.com/login/",
      "http://localhost:8099",
      {
        initialCookies: { c_user: "1000123" },
      },
    );

    expect(rewritten).toContain(
      `src="http://localhost:8099${PROXY_PATH}?url=${encodeURIComponent(
        "https://z-m-static.xx.fbcdn.net/rsrc.php/app.js",
      )}"`,
    );
    expect(rewritten).not.toContain("crossorigin=");
    expect(rewritten).not.toContain("integrity=");
    expect(rewritten).toContain('{"origin":"window.location.origin"}');
    expect(rewritten).toContain("window.__coolerupLoc.hostname");
    expect(rewritten).toContain("window.self === window.__coolerupTop");
    expect(rewritten).toContain(
      `action="http://localhost:8099${PROXY_PATH}?url=${encodeURIComponent(
        "https://www.facebook.com/login/",
      )}"`,
    );
    expect(rewritten).toContain('id="__coolerup_cfg"');
    expect(rewritten).toContain('"c_user":"1000123"');
  });
});

describe("rewriteFacebookJs", () => {
  it("rewrites window/document/self location, top, and parent without corrupting strings, comments, regexes, or object properties", () => {
    const input = [
      "var a = window.location.origin + '/' + document.location.hostname;",
      "var b = location.href;",
      "window.location.href = '/home.php';",
      "var inTop = window.self === window.top && window.parent !== window;",
      "var safeStr = 'window.location.origin';",
      "var safeRe = /window\\.location\\.href/;",
      "// window.location.href comment",
      "var obj = { location: 1, href: item.location.href };",
      "var tpl = `https://${window.location.hostname}/api`;",
    ].join("\n");

    const output = rewriteFacebookJs(input);
    expect(output).toContain("window.__coolerupLoc.origin");
    expect(output).toContain("document.__coolerupLoc.hostname");
    expect(output).toContain("var b = window.__coolerupLoc.href;");
    expect(output).toContain("window.__coolerupLoc.href = '/home.php';");
    expect(output).toContain(
      "window.self === window.__coolerupTop && window.__coolerupParent !== window",
    );
    expect(output).toContain("'window.location.origin'");
    expect(output).toContain("/window\\.location\\.href/");
    expect(output).toContain("// window.location.href comment");
    expect(output).toContain("{ location: 1, href: item.location.href }");
    expect(output).toContain("`https://${window.__coolerupLoc.hostname}/api`");
  });
});

describe("sanitizeHeaders", () => {
  it("drops frame-blocking and hop-by-hop headers", () => {
    const source = new Headers({
      "content-type": "text/html",
      "x-frame-options": "DENY",
      "content-security-policy": "frame-ancestors 'none'",
      "content-encoding": "gzip",
      "content-length": "123",
      "set-cookie": "a=b",
      "strict-transport-security": "max-age=1",
      "cross-origin-opener-policy": "same-origin",
    });
    const out = sanitizeHeaders(source);
    expect(out.get("content-type")).toBe("text/html");
    for (const key of [
      "x-frame-options",
      "content-security-policy",
      "content-encoding",
      "content-length",
      "set-cookie",
      "strict-transport-security",
      "cross-origin-opener-policy",
    ]) {
      expect(out.get(key)).toBeNull();
    }
  });

  it("marks the response as coming from Coolerup", () => {
    const out = sanitizeHeaders(new Headers());
    expect(out.get("access-control-allow-origin")).toBe("*");
    expect(out.get("x-coolerup-proxy")).toBe("1");
  });
});

describe("proxyErrorPage", () => {
  it("escapes the message and target", () => {
    const page = proxyErrorPage("<script>alert(1)</script>", "https://x.test/<b>");
    expect(page).not.toContain("<script>alert(1)</script>");
    expect(page).toContain("&lt;script&gt;");
    expect(page).toContain("Coolerup Browser");
  });
});
