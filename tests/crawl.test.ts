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

describe("Zaintok GEO/AEO audit", () => {
  it("extracts structured data, social tags, AI crawler rules and llms.txt", async () => {
    const words = Array.from({length: 650}, (_, i) => "useful" + i).join(" ");
    const page = `<!doctype html><html lang="en"><head><title>Complete Guide To Writing Tools</title>
      <meta name="description" content="A complete guide to writing tools with answers, examples and sources for readers.">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta property="og:title" content="Guide"><meta property="og:description" content="Desc">
      <meta property="og:image" content="https://example.com/i.png"><meta property="og:type" content="article">
      <meta property="og:url" content="https://example.com/">
      <meta name="twitter:card" content="summary"><meta name="twitter:title" content="Guide">
      <meta name="author" content="Jane Writer"><meta property="article:published_time" content="2026-12-01">
      <link rel="canonical" href="https://example.com/">
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Example"},{"@type":"FAQPage","mainEntity":[]},{"@type":"Article","author":{"@type":"Person","name":"Jane Writer"},"datePublished":"2026-12-01"}]}</script>
      </head><body><h1>Writing Tools Guide</h1><h2>What is a word counter?</h2><p>It counts words.</p>
      <h2>How do I use it?</h2><ul><li>Step one</li></ul><p>${words}</p>
      <a href="https://www.wikipedia.org/wiki/Writing">Source</a>
      <a href="https://developer.mozilla.org/">Reference</a>
      <a href="https://www.w3.org/">Standard</a></body></html>`;
    const data = await crawl("https://example.com/", {
      "https://example.com/": () => response(page),
      "https://example.com/robots.txt": () => response("User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml", {headers:{"content-type":"text/plain"}}),
      "https://example.com/llms.txt": () => response("# Example\n> Guide for AI tools", {headers:{"content-type":"text/plain"}}),
    });
    const p = data.pages[0];
    expect(p.geo.lang).toBe("en");
    expect(p.geo.viewport).toBe(true);
    expect(p.geo.structuredData.jsonLdTypes).toContain("Organization");
    expect(p.geo.structuredData.jsonLdTypes).toContain("FAQPage");
    expect(p.geo.questionHeadings.length).toBeGreaterThanOrEqual(2);
    expect(p.geo.faqContent).toBe(true);
    expect(p.geo.externalLinks).toBe(3);
    expect(p.scores.geo).toBeGreaterThan(70);
    expect(p.scores.aeo).toBeGreaterThan(70);
    expect(data.geoAeo.aiCrawlers.find((c:any)=>c.bot==="GPTBot").status).toBe("blocked");
    expect(data.geoAeo.aiCrawlers.find((c:any)=>c.bot==="ClaudeBot").status).toBe("allowed");
    expect(data.geoAeo.llmsTxt.found).toBe(true);
    expect(data.geoAeo.llmsTxt.valid).toBe(true);
    expect(data.geoAeo.llmsTxt.contentType).toBe("text/plain");
    expect(data.geoAeo.recommendations.some((r:any)=>r.id==="llms-txt")).toBe(false);
    const blockedRec=data.geoAeo.recommendations.find((r:any)=>r.id==="ai-crawlers-blocked");
    expect(blockedRec).toBeTruthy();
    expect(blockedRec.evidence).toContain("GPTBot");
    expect(data.summary.geoScore).toBe(p.scores.geo);
  });

  it("reports GEO/AEO gaps and survives invalid JSON-LD", async () => {
    const page = `<!doctype html><html><head><title>Short Page</title>
      <script type="application/ld+json">{not valid json</script></head>
      <body><h1>Short</h1><p>Very little content here.</p></body></html>`;
    const data = await crawl("https://example.com/", {
      "https://example.com/": () => response(page),
    });
    const p = data.pages[0];
    expect(p.geo.structuredData.invalidJsonLd).toBe(1);
    expect(p.geoGaps.join(" ")).toContain("No JSON-LD");
    expect(p.scores.geo).toBeLessThan(40);
    expect(data.geoAeo.llmsTxt.found).toBe(false);
    expect(data.geoAeo.llmsTxt.valid).toBe(false);
    expect(data.geoAeo.recommendations.some((r:any)=>r.id==="llms-txt")).toBe(true);
    expect(data.geoAeo.recommendations.some((r:any)=>r.id==="ai-crawlers-blocked")).toBe(false);
    expect(data.geoAeo.aiCrawlers.every((c:any)=>c.status==="unspecified")).toBe(true);
    expect(data.geoAeo.recommendations.some((r:any)=>r.id==="invalid-jsonld")).toBe(true);
    expect(data.geoAeo.recommendations.some((r:any)=>r.id==="missing-faq")).toBe(true);
    expect(data.geoAeo.disclaimer).toContain("do not guarantee");
  });
  it("does not recommend AI crawler or llms.txt fixes when both are already fine", async () => {
    const data = await crawl("https://example.com/", {
      "https://example.com/": () => response(htmlPage("Allowed Crawlers Page")),
      "https://example.com/robots.txt": () => response("User-agent: *\nAllow: /", {headers:{"content-type":"text/plain"}}),
      "https://example.com/llms.txt": () => response("# Example\n> Guide for AI tools\n- [Home](https://example.com/)", {headers:{"content-type":"text/markdown; charset=utf-8"}}),
    });
    expect(data.geoAeo.aiCrawlers.every((c:any)=>c.status==="allowed")).toBe(true);
    expect(data.geoAeo.llmsTxt.valid).toBe(true);
    expect(data.geoAeo.llmsTxt.found).toBe(true);
    expect(data.geoAeo.recommendations.some((r:any)=>r.id==="ai-crawlers-blocked")).toBe(false);
    expect(data.geoAeo.recommendations.some((r:any)=>r.id==="llms-txt")).toBe(false);
  });

  it("rejects an HTML SPA fallback served as llms.txt and does not credit GEO points", async () => {
    const homepage = htmlPage("SPA Homepage Title");
    const routes = (llms: () => Response) => ({
      "https://example.com/": () => response(homepage),
      "https://example.com/robots.txt": () => response("User-agent: *\nAllow: /", {headers:{"content-type":"text/plain"}}),
      "https://example.com/llms.txt": llms,
    });
    const fallback = await crawl("https://example.com/", routes(
      () => response(homepage, {headers:{"content-type":"text/html; charset=utf-8"}}),
    ));
    expect(fallback.geoAeo.llmsTxt.status).toBe(200);
    expect(fallback.geoAeo.llmsTxt.found).toBe(false);
    expect(fallback.geoAeo.llmsTxt.valid).toBe(false);
    expect(fallback.geoAeo.llmsTxt.contentType).toBe("text/html");
    expect(fallback.geoAeo.llmsTxt.characters).toBe(homepage.length);
    expect(fallback.geoAeo.llmsTxt.note).toMatch(/HTML|SPA/);
    const rec = fallback.geoAeo.recommendations.find((r:any)=>r.id==="llms-txt");
    expect(rec).toBeTruthy();
    expect(rec.evidence).toMatch(/HTML\/SPA fallback/);
    expect(fallback.geoAeo.recommendations.some((r:any)=>r.id==="ai-crawlers-blocked")).toBe(false);

    const valid = await crawl("https://example.com/", routes(
      () => response("# Example\n> Guide for AI tools", {headers:{"content-type":"text/plain"}}),
    ));
    expect(valid.geoAeo.llmsTxt.valid).toBe(true);
    // Same page, same everything else: valid llms.txt is worth exactly the 5 GEO points.
    expect(valid.pages[0].scores.geo - fallback.pages[0].scores.geo).toBe(5);
  });

});
