import { afterEach, describe, expect, it, vi } from "vitest";
import { unzipSync } from "fflate";
import { buildRepairPack } from "../functions/_lib/repair-pack";
import { buildRepairedHtmlZip, MAX_PAGE_HTML_BYTES } from "../functions/_lib/repaired-html";
import { onRequestPost } from "../functions/api/repaired-html";

const dec = new TextDecoder();

const pack = buildRepairPack({
  origin: "https://blagtool.pages.dev",
  pages: [
    {
      url: "https://blagtool.pages.dev/", title: "BlagTool — Smarter AI & Online Tools",
      description: "Free online tools from BlagTool.", canonical: "https://blagtool.pages.dev/",
      scores: { seo: 90, geo: 15, aeo: 8 }, checks: [],
      geo: { lang: "en", viewport: true, openGraph: {}, twitter: {}, structuredData: { jsonLdTypes: [] }, questionHeadings: [], wordCount: 400, externalLinks: 0 },
    },
    {
      url: "https://blagtool.pages.dev/tools/text-analyzer", title: "Text Analyzer — BlagTool",
      description: "Analyze text instantly.", canonical: null,
      scores: { seo: 90, geo: 15, aeo: 5 }, checks: [],
      geo: { lang: "en", viewport: true, openGraph: {}, twitter: {}, structuredData: { jsonLdTypes: [] }, questionHeadings: [], wordCount: 120, externalLinks: 0 },
    },
    {
      url: "https://blagtool.pages.dev/blog", title: "BlagTool Blog",
      description: "Guides.", canonical: null,
      scores: { seo: 90, geo: 25, aeo: 10 }, checks: [],
      geo: { lang: "en", viewport: true, openGraph: {}, twitter: {}, structuredData: { jsonLdTypes: [] }, questionHeadings: [], wordCount: 132, externalLinks: 0 },
    },
  ],
  llmsTxt: { valid: false, found: false },
  scores: { seo: 90, geo: 15, aeo: 11 },
});

const home = `<!doctype html><html lang="en"><head><title>BlagTool</title><link rel="stylesheet" href="/style.css"></head><body><main>Home</main></body></html>`;
const tool = `<!doctype html><html lang="en"><head><title>Text Analyzer</title></head><body><main>Tool</main></body></html>`;
const blog = `<!doctype html><html lang="en"><head><title>Blog</title></head><body><main>Blog</main></body></html>`;

describe("repaired HTML ZIP core (no upload)", () => {
  it("builds repaired html files + llms.txt + report + readme from fetched pages", () => {
    const { zip, entries, plan } = buildRepairedHtmlZip(
      [
        { url: "https://blagtool.pages.dev/", html: home },
        { url: "https://blagtool.pages.dev/tools/text-analyzer", html: tool },
        { url: "https://blagtool.pages.dev/blog", html: blog },
      ],
      pack,
    );
    expect(Object.keys(entries).sort()).toEqual([
      "README-REPAIRED-HTML.md",
      "blog.html",
      "index.html",
      "llms.txt",
      "tools/text-analyzer.html",
      "zaintok-repair-report.md",
    ]);
    expect(plan.summary.matchedPages).toBe(3);
    const index = dec.decode(entries["index.html"]);
    expect(index).toContain("application/ld+json");
    expect(index).toContain("Organization");
    expect(index).toContain("og:title");
    expect(index).toContain("/style.css"); // asset reference preserved, asset itself not included
    expect(dec.decode(entries["tools/text-analyzer.html"])).toContain("SoftwareApplication");
    expect(dec.decode(entries["tools/text-analyzer.html"])).not.toContain("TODO(owner)");
    expect(dec.decode(entries["llms.txt"])).toContain("# BlagTool");
    const report = dec.decode(entries["zaintok-repair-report.md"]);
    expect(report).toContain("Still manual");
    expect(report).toContain("nothing was");
    const readme = dec.decode(entries["README-REPAIRED-HTML.md"]);
    expect(readme).toContain("Keep your existing CSS, JS, images");
    expect(readme).toContain("index.html");
    // Real zip round-trip.
    expect(Object.keys(unzipSync(zip)).sort()).toEqual(Object.keys(entries).sort());
  });

  it("skips external/duplicate-path pages with reasons and enforces caps", () => {
    const { entries, skippedPages } = buildRepairedHtmlZip(
      [
        { url: "https://blagtool.pages.dev/", html: home },
        { url: "https://blagtool.pages.dev/index.html", html: home },
        { url: "https://evil.example/phish", html: home },
      ],
      pack,
    );
    expect(Object.keys(entries)).toContain("index.html");
    expect(skippedPages).toHaveLength(2);
    expect(skippedPages.some((s) => /already maps/.test(s.reason))).toBe(true);
    expect(skippedPages.some((s) => /does not map/.test(s.reason))).toBe(true);

    expect(() => buildRepairedHtmlZip([], pack)).toThrow(/No page HTML/);
    expect(() =>
      buildRepairedHtmlZip(
        [{ url: "https://blagtool.pages.dev/", html: "x".repeat(MAX_PAGE_HTML_BYTES + 1) }],
        pack,
      ),
    ).toThrow(/per-page limit/);
    expect(() =>
      buildRepairedHtmlZip(
        Array.from({ length: 51 }, (_, i) => ({ url: `https://blagtool.pages.dev/p${i}`, html: home })),
        pack,
      ),
    ).toThrow(/limit is 50/);
  });
});

describe("POST /api/repaired-html", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rejects SSRF targets and cross-origin browser requests", async () => {
    const ssrf = await onRequestPost({
      request: new Request("https://zaintok.pages.dev/api/repaired-html", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "http://127.0.0.1/admin" }),
      }),
    });
    expect(ssrf.status).toBe(400);
    expect((await ssrf.json()).error).toMatch(/public HTTP\/HTTPS/);

    const crossOrigin = await onRequestPost({
      request: new Request("https://zaintok.pages.dev/api/repaired-html", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.example" },
        body: JSON.stringify({ url: "https://blagtool.pages.dev/" }),
      }),
    });
    expect(crossOrigin.status).toBe(403);
  });

  it("crawls server-side with mocked fetch and returns a repaired ZIP", async () => {
    const siteHome = `<!doctype html><html lang="en"><head><title>Example Site</title><meta name="description" content="An example site for testing repaired HTML downloads."><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><h1>Example</h1><a href="/about">About</a><p>${"Useful content here. ".repeat(30)}</p></body></html>`;
    const siteAbout = `<!doctype html><html lang="en"><head><title>About Example</title><meta name="description" content="About the example site and what it does for visitors."><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><h1>About</h1><a href="/">Home</a><p>${"More useful content. ".repeat(30)}</p></body></html>`;
    const fetchMock = vi.fn(async (input: any) => {
      const url = String(input);
      if (url === "https://example.com/" || url === "https://example.com")
        return new Response(siteHome, { headers: { "content-type": "text/html; charset=utf-8" } });
      if (url === "https://example.com/about")
        return new Response(siteAbout, { headers: { "content-type": "text/html; charset=utf-8" } });
      return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await onRequestPost({
      request: new Request("https://zaintok.pages.dev/api/repaired-html", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://zaintok.pages.dev" },
        body: JSON.stringify({ url: "https://example.com/", maxPages: 10 }),
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toContain("zaintok-repaired-html.zip");
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([
      "README-REPAIRED-HTML.md",
      "about.html",
      "index.html",
      "llms.txt",
      "zaintok-repair-report.md",
    ]);
    expect(dec.decode(files["index.html"])).toContain("application/ld+json");
    expect(dec.decode(files["index.html"])).toContain("og:title");
    expect(dec.decode(files["about.html"])).toContain("canonical");
    // Every fetch stayed on the target origin (same-origin only).
    for (const call of fetchMock.mock.calls) {
      expect(new URL(String(call[0])).origin).toBe("https://example.com");
    }
  });
});
