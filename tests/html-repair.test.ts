import { describe, expect, it } from "vitest";
import { applyRepairPackToHtml, mapUrlToHtmlPaths, planHtmlRepair } from "../functions/_lib/html-repair";
import { buildRepairPack } from "../functions/_lib/repair-pack";

const pagePack = (overrides: Record<string, any> = {}) => ({
  url: "https://blagtool.pages.dev/tools/text-analyzer",
  title: "Text Analyzer — BlagTool",
  schema: {
    status: "generated",
    type: "SoftwareApplication",
    code: `<script type="application/ld+json">\n${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "Text Analyzer",
      url: "https://blagtool.pages.dev/tools/text-analyzer",
    }, null, 2)}\n</script>`,
  },
  meta: {
    status: "generated",
    code: [
      `<meta name="viewport" content="width=device-width, initial-scale=1">`,
      `<link rel="canonical" href="https://blagtool.pages.dev/tools/text-analyzer">`,
      `<meta property="og:title" content="Text Analyzer &quot;Pro&quot; &amp; More">`,
      `<meta property="og:type" content="website">`,
      `<meta property="og:url" content="https://blagtool.pages.dev/tools/text-analyzer">`,
      `<meta name="twitter:card" content="summary">`,
      `<meta name="twitter:title" content="Text Analyzer">`,
    ].join("\n"),
  },
  faqDraft: {
    status: "draft-needs-approval",
    questions: [
      { question: "What is Text Analyzer?", answer: "It counts words and characters in your text." },
      { question: "How do I use it?", answer: "TODO(owner): add the real steps." },
    ],
  },
  ...overrides,
});

const baseHtml = `<!doctype html>
<html>
<head>
<title>Text Analyzer — BlagTool</title>
<meta name="description" content="Keep me exactly.">
<meta property="og:title" content="Old title">
<meta property="og:title" content="Duplicate old title">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[]}</script>
</head>
<body><main><h1>Text Analyzer</h1><p>Body stays.</p></main></body>
</html>`;

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe("HTML repair adapter core", () => {
  it("replaces OG/Twitter meta without duplicates and preserves owner tags/schema", () => {
    const result = applyRepairPackToHtml(baseHtml, pagePack(), null, { lang: "en" });
    expect(result.changed).toBe(true);
    expect(count(result.html, `property="og:title"`)).toBe(1);
    expect(result.html).toContain(`content="Text Analyzer &quot;Pro&quot; &amp; More"`);
    expect(result.html).not.toContain("Old title");
    expect(result.html).toContain(`<meta name="description" content="Keep me exactly.">`);
    expect(result.html).toContain(`"@type":"BreadcrumbList"`); // owner schema preserved
    expect(result.html).toContain(`<html lang="en">`);
    expect(result.html).toContain(`<link rel="canonical" href="https://blagtool.pages.dev/tools/text-analyzer">`);
    expect(result.html).toContain(`<p>Body stays.</p>`);
  });

  it("injects marked JSON-LD and is idempotent on re-run", () => {
    const first = applyRepairPackToHtml(baseHtml, pagePack());
    expect(first.html).toContain(`data-zaintok="repair-pack"`);
    expect(first.html).toContain(`data-zaintok-id="zaintok:softwareapplication:/tools/text-analyzer"`);
    const second = applyRepairPackToHtml(first.html, pagePack());
    expect(second.changed).toBe(false);
    expect(second.html).toBe(first.html);
    expect(count(second.html, "SoftwareApplication")).toBe(1);
    expect(count(second.html, `property="og:title"`)).toBe(1);
  });

  it("replaces its own schema block when the pack changes, and skips owner schema of same type", () => {
    const first = applyRepairPackToHtml(baseHtml, pagePack());
    const updated = pagePack();
    updated.schema.code = updated.schema.code.replace("Text Analyzer", "Text Analyzer V2");
    const second = applyRepairPackToHtml(first.html, updated);
    expect(second.changed).toBe(true);
    expect(count(second.html, "SoftwareApplication")).toBe(1);
    expect(second.html).toContain("Text Analyzer V2");

    const ownerHtml = baseHtml.replace("BreadcrumbList", "SoftwareApplication");
    const skipped = applyRepairPackToHtml(ownerHtml, pagePack());
    expect(count(skipped.html, "SoftwareApplication")).toBe(1);
    expect(skipped.html).not.toContain("data-zaintok-id");
    expect(skipped.skipped.some((s) => s.includes("already has its own"))).toBe(true);
  });

  it("skips invalid JSON-LD and schema without @context/@type", () => {
    const bad = pagePack({ schema: { type: "WebPage", code: `<script type="application/ld+json">{not json</script>` } });
    const result = applyRepairPackToHtml(baseHtml, bad);
    expect(result.html).not.toContain("data-zaintok-id");
    expect(result.skipped.some((s) => s.includes("invalid JSON"))).toBe(true);

    const noType = pagePack({ schema: { type: "WebPage", code: `<script type="application/ld+json">{"@context":"https://schema.org"}</script>` } });
    expect(applyRepairPackToHtml(baseHtml, noType).skipped.some((s) => s.includes("missing @type"))).toBe(true);
  });

  it("FAQ is off by default; on with approved answers it injects section + FAQPage schema idempotently", () => {
    const off = applyRepairPackToHtml(baseHtml, pagePack());
    expect(off.html).not.toContain(`data-zaintok="faq"`);
    expect(off.html).not.toContain("FAQPage");

    const on = applyRepairPackToHtml(baseHtml, pagePack(), null, { includeFaqSection: true });
    expect(on.html).toContain(`<section data-zaintok="faq">`);
    expect(on.html.indexOf(`data-zaintok="faq"`)).toBeLessThan(on.html.indexOf("</main>"));
    expect(on.html).toContain("It counts words and characters");
    expect(on.html).not.toContain("TODO(owner)"); // TODO answer dropped
    expect(on.html).toContain("FAQPage");
    expect(on.skipped.some((s) => s.includes("TODO"))).toBe(true);

    const again = applyRepairPackToHtml(on.html, pagePack(), null, { includeFaqSection: true });
    expect(again.changed).toBe(false);
    expect(count(again.html, `data-zaintok="faq"`)).toBe(1);
    expect(count(again.html, "FAQPage")).toBe(1);
  });

  it("skips FAQ entirely when every answer is TODO", () => {
    const pack = pagePack({
      faqDraft: { questions: [{ question: "What is it?", answer: "TODO(owner): describe it." }] },
    });
    const result = applyRepairPackToHtml(baseHtml, pack, null, { includeFaqSection: true });
    expect(result.html).not.toContain(`data-zaintok="faq"`);
    expect(result.html).not.toContain("FAQPage");
    expect(result.skipped.some((s) => s.includes("FAQ section skipped"))).toBe(true);
  });

  it("only adds viewport/lang when missing and replaces canonical", () => {
    const html = `<!doctype html><html lang="ur"><head><meta name="viewport" content="width=600"><link rel="canonical" href="https://old.example/x"></head><body></body></html>`;
    const result = applyRepairPackToHtml(html, pagePack(), null, { lang: "en" });
    expect(result.html).toContain(`<html lang="ur">`);
    expect(result.html).toContain(`content="width=600"`);
    expect(count(result.html, `name="viewport"`)).toBe(1);
    expect(result.html).toContain(`href="https://blagtool.pages.dev/tools/text-analyzer"`);
    expect(result.html).not.toContain("old.example");
  });

  it("skips head changes gracefully when </head> is missing", () => {
    const malformed = `<!doctype html><html><head><title>Broken</title><body><main>Hi</main></body></html>`;
    const result = applyRepairPackToHtml(malformed, pagePack());
    expect(result.skipped.some((s) => s.includes("Head tags skipped"))).toBe(true);
    expect(result.skipped.some((s) => s.includes("JSON-LD skipped"))).toBe(true);
    expect(result.html).toContain("<main>Hi</main>");
  });

  it("injects Organization/WebSite schema only on the homepage", () => {
    const sitePack = {
      organizationSchema: {
        code: `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"BlagTool"},{"@type":"WebSite","name":"BlagTool"}]}</script>`,
      },
    };
    const home = pagePack({ url: "https://blagtool.pages.dev/" });
    const homeResult = applyRepairPackToHtml(baseHtml, home, sitePack);
    expect(homeResult.html).toContain(`data-zaintok-id="zaintok:organization-website:/"`);
    const toolResult = applyRepairPackToHtml(baseHtml, pagePack(), sitePack);
    expect(toolResult.html).not.toContain("organization-website");
    expect(toolResult.skipped.some((s) => s.includes("only injected on the homepage"))).toBe(true);
  });

  it("maps URLs to static HTML candidate paths and rejects traversal/external", () => {
    const site = "https://blagtool.pages.dev";
    expect(mapUrlToHtmlPaths("https://blagtool.pages.dev/", site)).toEqual(["index.html"]);
    expect(mapUrlToHtmlPaths("https://blagtool.pages.dev/blog", site)).toEqual(["blog.html", "blog/index.html"]);
    expect(mapUrlToHtmlPaths("https://blagtool.pages.dev/blog/post", site)).toEqual(["blog/post.html", "blog/post/index.html"]);
    expect(mapUrlToHtmlPaths("https://blagtool.pages.dev/tools/x.html", site)).toEqual(["tools/x.html"]);
    expect(mapUrlToHtmlPaths("https://blagtool.pages.dev/blog/", site)).toEqual(["blog/index.html", "blog.html"]);
    expect(mapUrlToHtmlPaths("https://evil.example/blog", site)).toEqual([]);
    expect(mapUrlToHtmlPaths("/../secret.html", site)).toEqual([]);
    expect(mapUrlToHtmlPaths("https://blagtool.pages.dev/%2e%2e/secret", site)).toEqual([]);
    expect(mapUrlToHtmlPaths("//evil.example/blog", site)).toEqual([]);
    expect(mapUrlToHtmlPaths("javascript:alert(1)", site)).toEqual([]);
    expect(mapUrlToHtmlPaths("https://blagtool.pages.dev/style.css", site)).toEqual([]);
  });

  it("plans file repairs + llms.txt from a real repair pack without writing", () => {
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
          url: "https://blagtool.pages.dev/missing-page", title: "Missing — BlagTool",
          description: "No file for this page.", canonical: null,
          scores: { seo: 90, geo: 15, aeo: 0 }, checks: [],
          geo: { lang: "en", viewport: true, openGraph: {}, twitter: {}, structuredData: { jsonLdTypes: [] }, questionHeadings: [], wordCount: 400, externalLinks: 0 },
        },
      ],
      llmsTxt: { valid: false, found: false },
      scores: { seo: 90, geo: 15, aeo: 11 },
    });
    const plan = planHtmlRepair(
      [
        { path: "index.html", content: `<!doctype html><html lang="en"><head><title>BlagTool</title></head><body><main>Home</main></body></html>` },
        { path: "./tools/text-analyzer.html", content: baseHtml },
        { path: "orphan.html", content: "<html><head></head><body>Orphan</body></html>" },
      ],
      pack,
    );
    expect(plan.status).toBe("preview-only");
    expect(plan.summary.matchedPages).toBe(2);
    expect(plan.files.map((f: any) => f.path)).toEqual(["index.html", "tools/text-analyzer.html"]);
    expect(plan.files[0].content).toContain("organization-website");
    expect(plan.files[1].changed).toBe(true);
    expect(plan.files[1].preview.added.length).toBeGreaterThan(0);
    expect(plan.files[1].afterLength).toBeGreaterThan(plan.files[1].beforeLength);
    expect(plan.llmsTxt.action).toBe("create");
    expect(plan.llmsTxt.content).toContain("# BlagTool");
    expect(plan.unmatchedPages).toHaveLength(1);
    expect(plan.unmatchedPages[0].url).toContain("missing-page");
    expect(plan.unmatchedFiles).toEqual(["orphan.html"]);
  });
});
