import { describe, expect, it } from "vitest";
import { unzipSync, zipSync } from "fflate";
import { buildRepairPack } from "../functions/_lib/repair-pack";
import { detectSiteRootPrefix, repairSiteEntries } from "../functions/_lib/zip-repair";

const enc = new TextEncoder();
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
  ],
  llmsTxt: { valid: false, found: false },
  scores: { seo: 90, geo: 15, aeo: 11 },
});

const home = `<!doctype html><html lang="en"><head><title>BlagTool</title></head><body><main>Home</main></body></html>`;
const tool = `<!doctype html><html lang="en"><head><title>Text Analyzer</title></head><body><main>Tool</main></body></html>`;
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);

describe("ZIP auto-repair core", () => {
  it("repairs a root-level site, preserves binaries, adds llms.txt + report, round-trips through fflate", () => {
    const zipped = zipSync({
      "index.html": enc.encode(home),
      "tools/text-analyzer.html": enc.encode(tool),
      "assets/logo.png": png,
      "style.css": enc.encode("body{color:#111}"),
    });
    const entries = Object.entries(unzipSync(zipped)).map(([path, data]) => ({ path, data }));
    const result = repairSiteEntries(entries, pack);

    expect(result.rootPrefix).toBe("");
    expect(result.plan.summary.matchedPages).toBe(2);
    const out = new Map(result.outputEntries.map((e) => [e.path, e.data]));
    expect(dec.decode(out.get("index.html"))).toContain("application/ld+json");
    expect(dec.decode(out.get("index.html"))).toContain("og:title");
    expect(dec.decode(out.get("tools/text-analyzer.html"))).toContain("SoftwareApplication");
    expect(dec.decode(out.get("tools/text-analyzer.html"))).not.toContain("TODO(owner)");
    expect(out.get("assets/logo.png")).toEqual(png);
    expect(dec.decode(out.get("style.css"))).toBe("body{color:#111}");
    expect(dec.decode(out.get("llms.txt"))).toContain("# BlagTool");
    const report = dec.decode(out.get("zaintok-repair-report.md"));
    expect(report).toContain("Still manual");
    expect(report).toContain("original ZIP was not modified");

    // Output survives a real zip/unzip round-trip.
    const rezipped = zipSync(Object.fromEntries(result.outputEntries.map((e) => [e.path, e.data])));
    expect(Object.keys(unzipSync(rezipped)).sort()).toEqual([...out.keys()].sort());
  });

  it("handles a single wrapping top folder and keeps its structure", () => {
    const result = repairSiteEntries(
      [
        { path: "blagtool/index.html", data: enc.encode(home) },
        { path: "blagtool/tools/text-analyzer.html", data: enc.encode(tool) },
      ],
      pack,
    );
    expect(result.rootPrefix).toBe("blagtool/");
    const paths = result.outputEntries.map((e) => e.path);
    expect(paths).toContain("blagtool/llms.txt");
    expect(paths).toContain("blagtool/zaintok-repair-report.md");
    expect(result.plan.summary.matchedPages).toBe(2);
  });

  it("rejects traversal, missing index.html, duplicates and oversized file counts", () => {
    expect(detectSiteRootPrefix(["index.html", "a/b.html"])).toBe("");
    expect(() => repairSiteEntries([{ path: "../evil.html", data: enc.encode(home) }], pack)).toThrow(/Unsafe/);
    expect(() => repairSiteEntries([{ path: "readme.txt", data: enc.encode("x") }], pack)).toThrow(/index\.html/);
    expect(() =>
      repairSiteEntries(
        [
          { path: "index.html", data: enc.encode(home) },
          { path: "index.html", data: enc.encode(home) },
        ],
        pack,
      ),
    ).toThrow(/Duplicate/);
    const many = Array.from({ length: 2001 }, (_, i) => ({ path: `f${i}.txt`, data: enc.encode("x") }));
    expect(() => repairSiteEntries(many, pack)).toThrow(/limit is 2000/);
  });
});
