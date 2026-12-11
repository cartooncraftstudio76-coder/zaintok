import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestPost } from "../functions/api/crawl";

function htmlPage(title: string, body = "") {
  return `<!doctype html><html><head><title>${title}</title>` +
    `<meta name="description" content="A useful page description that is long enough for the crawler audit checks to pass cleanly.">` +
    `<link rel="canonical" href="https://example.com/"></head>` +
    `<body><h1>${title}</h1><h2>Section</h2>${body}</body></html>`;
}

function response(body: string, init: ResponseInit = {}) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", server: "test" },
    ...init,
  });
}

async function crawl(url: string, routes: Record<string, () => Response>) {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const route = routes[target];
    if (route) return route();
    if (target.endsWith("/robots.txt") || target.endsWith("/sitemap.xml")) {
      return response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
    }
    return response("Not found", { status: 404 });
  }));

  const result = await onRequestPost({
    request: new Request("https://zaintok.test/api/crawl", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url, maxPages: 10 }),
    }),
  } as any);
  return result.json() as Promise<any>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Zaintok crawler", () => {
  it("crawls normal HTML and detects duplicate titles", async () => {
    const data = await crawl("https://example.com/", {
      "https://example.com/": () => response(htmlPage("Same Useful Page Title", '<a href="/about">About</a>')),
      "https://example.com/about": () => response(htmlPage("Same Useful Page Title")),
    });

    expect(data.summary.pagesCrawled).toBe(2);
    expect(data.pages[0].fetchEvidence.challengeDetected).toBe(false);
    expect(data.pages.every((page: any) => page.checks.some((check: any) => check.id === "duplicate-title"))).toBe(true);
  });

  it("detects an InfinityFree-style hosting challenge and skips SEO parsing", async () => {
    const challenge = '<html><body><script src="/aes.js"></script><script>document.cookie="__test=secret";</script></body></html>';
    const data = await crawl("https://example.com/", {
      "https://example.com/": () => response(challenge),
    });

    expect(data.summary.pagesCrawled).toBe(1);
    expect(data.pages[0].internalLinks).toBe(0);
    expect(data.pages[0].fetchEvidence.challengeDetected).toBe(true);
    expect(data.pages[0].fetchEvidence.rawSnippet).not.toContain("__test=secret");
    expect(data.pages[0].checks.map((check: any) => check.id)).toEqual(["hosting-challenge"]);
  });

  it("captures fetch evidence for a non-HTML HTTP 200 response", async () => {
    const data = await crawl("https://example.com/robots.txt", {
      "https://example.com/robots.txt": () => response("User-agent: *\nAllow: /", {
        headers: { "content-type": "text/plain; charset=utf-8", server: "test" },
      }),
    });

    expect(data.pages[0].checks[0].id).toBe("content");
    expect(data.pages[0].fetchEvidence.responseHeaders.contentType).toContain("text/plain");
    expect(data.pages[0].fetchEvidence.challengeDetected).toBe(false);
  });

  it("reports a confirmed broken internal link", async () => {
    const data = await crawl("https://example.com/", {
      "https://example.com/": () => response(htmlPage("Homepage With A Broken Link", '<a href="/missing">Missing</a>')),
      "https://example.com/missing": () => response("Missing", { status: 404 }),
    });

    expect(data.summary.brokenPages).toBe(1);
    expect(data.linkAnalysis.confirmedBrokenLinks).toBe(1);
    expect(data.pages[0].checks.some((check: any) => check.id === "broken-internal")).toBe(true);
  });
});
