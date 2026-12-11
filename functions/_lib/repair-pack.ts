// GEO/AEO repair pack generator.
//
// Builds a *previewable* pack from crawl evidence only: llms.txt content,
// Organization/WebSite JSON-LD, per-page JSON-LD + Open Graph/Twitter blocks,
// FAQ draft content, and a warning fix plan. Nothing here applies changes.
// Static/GitHub sites still need an apply adapter (or the site owner) to put
// these files/tags in place after approval; WordPress title/description
// repair already exists separately in the AI Repair Center.
//
// Evidence rule: unknown facts (logo, social profiles, contact details,
// author, dates, pricing, og:image) are never invented. They are omitted
// from code and listed as TODOs for the site owner.

type AnyPage = Record<string, any>;

const ENTITY_TYPES = ["Organization", "LocalBusiness", "Person", "WebSite", "Brand"];
const RELEVANT_TYPES = ["Article", "BlogPosting", "NewsArticle", "Product", "FAQPage", "QAPage", "HowTo", "Recipe", "Event", "Course", "SoftwareApplication", "WebApplication", "WebPage", "BreadcrumbList", "Review", "AggregateRating"];

function clean(value: unknown, max = 300): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}
function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
function pathOf(url: string): string {
  try { return new URL(url).pathname; } catch { return "/"; }
}
function isBlogPost(page: AnyPage): boolean {
  const p = pathOf(page.url);
  return /^\/blog\/[^/]+\/?$/.test(p) || /^\/posts?\/[^/]+\/?$/.test(p) || /^\/articles?\/[^/]+\/?$/.test(p);
}
function isToolPage(page: AnyPage): boolean {
  return /^\/tools?\/[^/]+\/?$/.test(pathOf(page.url));
}
function pageName(page: AnyPage): string {
  const title = clean(page.title, 160);
  if (title) return title.split(/\s+[|—–-]\s+/)[0].trim() || title;
  const slug = pathOf(page.url).split("/").filter(Boolean).pop() || "Home";
  return slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
function siteNameFrom(homepage: AnyPage | undefined, origin: string): string {
  if (homepage?.title) {
    const parts = clean(homepage.title, 160).split(/\s+[|—–-]\s+/).map((s) => s.trim()).filter(Boolean);
    // Prefer the shortest brand-like segment, e.g. "BlagTool" from
    // "BlagTool — Smarter AI & Online Tools".
    const brand = parts.sort((a, b) => a.length - b.length)[0];
    if (brand) return brand;
  }
  try { return new URL(origin).hostname.replace(/^www\./, ""); } catch { return origin; }
}
function jsonLdScript(value: unknown): string {
  return `<script type="application/ld+json">\n${JSON.stringify(value, null, 2)}\n</script>`;
}

function buildLlmsTxt(origin: string, siteName: string, homepage: AnyPage | undefined, pages: AnyPage[], llmsTxt: AnyPage) {
  if (llmsTxt?.valid) {
    return {
      status: "already-present",
      filename: "llms.txt",
      content: null as string | null,
      note: "A valid llms.txt already exists, so the pack does not generate a replacement.",
      todos: [] as string[],
    };
  }
  const summary = clean(homepage?.description, 300);
  const section = (label: string, list: AnyPage[]) => list.length
    ? `\n## ${label}\n\n${list.map((p) => `- [${pageName(p)}](${p.url})${p.description ? `: ${clean(p.description, 200)}` : ""}`).join("\n")}\n`
    : "";
  const tools = pages.filter(isToolPage);
  const blog = pages.filter(isBlogPost);
  const main = pages.filter((p) => !isToolPage(p) && !isBlogPost(p));
  const content =
    `# ${siteName}\n\n` +
    (summary ? `> ${summary}\n` : `> TODO(owner): add a one-line summary of what ${siteName} offers.\n`) +
    section("Main pages", main) +
    section("Tools", tools) +
    section("Blog", blog) +
    `\n## Notes\n\n- Canonical site URL: ${origin}/\n`;
  return {
    status: "generated",
    filename: "llms.txt",
    content,
    note: "Place this file at the site root as /llms.txt. llms.txt is optional and experimental; it does not guarantee AI citation or ranking.",
    todos: summary ? [] : ["Add a one-line site summary where marked TODO(owner)."],
  };
}

function buildOrganizationSchema(origin: string, siteName: string, homepage: AnyPage | undefined, existingTypes: string[]) {
  const hasEntity = existingTypes.some((t) => ENTITY_TYPES.includes(t));
  const todos = [
    "TODO(owner): add logo URL if available (not invented by Zaintok).",
    "TODO(owner): add sameAs social profile URLs if available (not invented by Zaintok).",
    "TODO(owner): add contact details only if they are public and correct.",
  ];
  if (hasEntity) {
    return { status: "already-present", code: null as string | null, types: existingTypes.filter((t) => ENTITY_TYPES.includes(t)), todos: [] as string[], note: "Entity schema already exists in this crawl, so no duplicate Organization/WebSite block is generated." };
  }
  const description = clean(homepage?.description, 300);
  const graph: AnyPage[] = [
    { "@type": "Organization", "@id": `${origin}/#organization`, name: siteName, url: `${origin}/`, ...(description ? { description } : {}) },
    { "@type": "WebSite", "@id": `${origin}/#website`, name: siteName, url: `${origin}/`, ...(description ? { description } : {}), publisher: { "@id": `${origin}/#organization` } },
  ];
  return {
    status: "generated",
    code: jsonLdScript({ "@context": "https://schema.org", "@graph": graph }),
    types: ["Organization", "WebSite"],
    todos,
    note: "Add to the homepage <head>. Logo, social profiles and contact facts are omitted until the owner supplies them.",
  };
}

function suggestedSchemaType(page: AnyPage): string {
  if (isBlogPost(page)) return "BlogPosting";
  if (isToolPage(page)) return "SoftwareApplication";
  return "WebPage";
}

function buildPageSchema(origin: string, page: AnyPage) {
  const type = suggestedSchemaType(page);
  const existing: string[] = page.geo?.structuredData?.jsonLdTypes || [];
  const todos: string[] = [];
  if (existing.some((t) => t.toLowerCase() === type.toLowerCase())) {
    return { status: "already-present", type, code: null as string | null, todos, note: `${type} schema already exists on this page.` };
  }
  const name = pageName(page);
  const description = clean(page.description, 300);
  const base: AnyPage = { "@context": "https://schema.org", "@type": type, name, url: page.url };
  if (description) base.description = description;
  else todos.push("TODO(owner): add a page description; none was found in the crawl.");
  if (type === "BlogPosting") {
    base.headline = clean(page.title, 200) || name;
    base.mainEntityOfPage = { "@type": "WebPage", "@id": page.url };
    base.isPartOf = { "@id": `${origin}/#website` };
    base.publisher = { "@id": `${origin}/#organization` };
    if (page.geo?.author) base.author = { "@type": "Person", name: clean(page.geo.author, 120) };
    else todos.push("TODO(owner): add the real author; Zaintok does not invent authors.");
    if (page.geo?.datePublished) base.datePublished = page.geo.datePublished;
    else todos.push("TODO(owner): add the real publish date; Zaintok does not invent dates.");
    if (page.geo?.dateModified) base.dateModified = page.geo.dateModified;
  } else if (type === "SoftwareApplication") {
    base.applicationCategory = "WebApplication";
    base.operatingSystem = "Web";
    base.isPartOf = { "@id": `${origin}/#website` };
    todos.push("TODO(owner): confirm application category and add offers/pricing only if accurate; Zaintok does not invent pricing or features.");
  } else {
    base.isPartOf = { "@id": `${origin}/#website` };
  }
  if (existing.length) todos.push(`Page already has JSON-LD types (${existing.join(", ")}); merge carefully instead of duplicating entities.`);
  return { status: "generated", type, code: jsonLdScript(base), todos, note: "Add to this page's <head> after owner approval." };
}

function buildMetaBlock(page: AnyPage) {
  const og = page.geo?.openGraph || {};
  const tw = page.geo?.twitter || {};
  const title = clean(page.title, 200) || pageName(page);
  const description = clean(page.description, 300);
  const image = clean(og.image || tw.image, 500);
  const todos: string[] = [];
  if (!image) todos.push("TODO(owner): supply a real og:image / twitter:image URL (1200×630 recommended); Zaintok does not invent image URLs.");
  if (!description) todos.push("TODO(owner): add a meta description; none was found in the crawl.");
  const lines: string[] = [];
  if (!page.geo?.viewport) lines.push(`<meta name="viewport" content="width=device-width, initial-scale=1">`);
  if (!page.canonical) lines.push(`<link rel="canonical" href="${escapeAttr(page.url)}">`);
  lines.push(`<meta property="og:title" content="${escapeAttr(title)}">`);
  if (description) lines.push(`<meta property="og:description" content="${escapeAttr(description)}">`);
  lines.push(`<meta property="og:type" content="${isBlogPost(page) ? "article" : "website"}">`);
  lines.push(`<meta property="og:url" content="${escapeAttr(page.url)}">`);
  if (image) lines.push(`<meta property="og:image" content="${escapeAttr(image)}">`);
  lines.push(`<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`);
  lines.push(`<meta name="twitter:title" content="${escapeAttr(title)}">`);
  if (description) lines.push(`<meta name="twitter:description" content="${escapeAttr(description)}">`);
  if (image) lines.push(`<meta name="twitter:image" content="${escapeAttr(image)}">`);
  const complete = Object.values(og).filter(Boolean).length >= 4 && Object.values(tw).filter(Boolean).length >= 3 && !!page.canonical && !!page.geo?.viewport;
  return {
    status: complete ? "already-complete" : "generated",
    code: complete ? null : lines.join("\n"),
    todos,
    note: complete
      ? "Open Graph/Twitter, canonical and viewport already look complete on this page."
      : "Replace/merge these tags in this page's <head>; do not duplicate existing tags.",
  };
}

function buildFaqDraft(page: AnyPage) {
  if (!isToolPage(page) && !isBlogPost(page)) return null;
  if (page.geo?.faqSchema) {
    return { status: "already-present", draft: null as string | null, questions: [] as { question: string; answer: string }[], note: "FAQPage/QAPage schema already exists on this page." };
  }
  const name = pageName(page);
  const description = clean(page.description, 300);
  const questions: { question: string; answer: string }[] = [];
  const existingQuestions: string[] = (page.geo?.questionHeadings || []).slice(0, 3);
  for (const q of existingQuestions) {
    questions.push({ question: q.endsWith("?") ? q : `${q}?`, answer: "TODO(owner): write the direct answer from the page content and approve it before publishing." });
  }
  if (!questions.length) {
    if (isToolPage(page)) {
      questions.push({ question: `What is ${name}?`, answer: description || "TODO(owner): describe what this tool does in one or two sentences." });
      questions.push({ question: `How do I use ${name}?`, answer: "TODO(owner): add the real steps for using this tool; Zaintok does not invent features or instructions." });
      questions.push({ question: `Who is ${name} for?`, answer: "TODO(owner): name the intended audience and confirm any pricing/free-use claim before publishing." });
    } else {
      questions.push({ question: `What does “${name}” cover?`, answer: description || "TODO(owner): summarise the article in one or two sentences." });
      questions.push({ question: "What are the key takeaways?", answer: "TODO(owner): list the article's real key points; Zaintok does not invent claims." });
      questions.push({ question: "Who should read this article?", answer: "TODO(owner): name the intended audience." });
    }
  }
  const draft = questions.map((q) => `### ${q.question}\n\n${q.answer}`).join("\n\n");
  return {
    status: "draft-needs-approval",
    draft,
    questions,
    note: "Draft content only. The owner must complete TODO answers and approve before publishing; add FAQPage schema only after the visible FAQ is live and accurate.",
  };
}

const WARNING_PLAN: Record<string, { action: string; route: string; impact: string }> = {
  "structured-data": { action: "Add the per-page JSON-LD from this repair pack (merge with any existing schema).", route: "auto-pack", impact: "GEO +15 structured data, +10 relevant schema per fixed page (estimate)." },
  "open-graph": { action: "Add/complete the Open Graph block from this repair pack.", route: "auto-pack", impact: "SEO +2.5–5 and GEO social points per fixed page (estimate)." },
  "twitter-card": { action: "Add/complete the Twitter/X card block from this repair pack.", route: "auto-pack", impact: "GEO social points per fixed page (estimate)." },
  lang: { action: "Set the correct lang attribute on the <html> element (owner confirms language).", route: "auto-pack", impact: "SEO +5, GEO +2.5 per fixed page (estimate)." },
  viewport: { action: "Add the viewport meta tag included in this repair pack.", route: "auto-pack", impact: "SEO +5, GEO +2.5 per fixed page (estimate)." },
  canonical: { action: "Confirm the preferred URL, then add the self-referencing canonical from this repair pack.", route: "auto-pack", impact: "SEO +10 per fixed page if canonical was missing (estimate)." },
  title: { action: "Write a unique, descriptive page title and approve the exact preview.", route: "wordpress-title-description", impact: "SEO +15 if title was missing (estimate)." },
  "title-length": { action: "Review and tighten/expand the title; approve the exact preview before applying.", route: "wordpress-title-description", impact: "Snippet quality; no direct score change in current weights (estimate)." },
  description: { action: "Write a useful page-specific meta description and approve the exact preview.", route: "wordpress-title-description", impact: "SEO +15 if description was missing (estimate)." },
  "description-length": { action: "Review description length and usefulness; approve the exact preview before applying.", route: "wordpress-title-description", impact: "Snippet quality; no direct score change in current weights (estimate)." },
  h1: { action: "Use one clear main heading that matches the page topic.", route: "manual-content", impact: "SEO up to +10 per fixed page (estimate)." },
  h2: { action: "Add descriptive H2 section headings where the page has distinct sections.", route: "manual-content", impact: "Content structure; no direct score change in current weights (estimate)." },
  "image-alt": { action: "Add meaningful ALT text to informative images; keep decorative images empty.", route: "manual-content", impact: "SEO up to +2.5 per fixed page (estimate)." },
  "duplicate-title": { action: "Give each important page a distinct title.", route: "wordpress-title-description", impact: "Snippet uniqueness; no direct score change in current weights (estimate)." },
  "duplicate-description": { action: "Write page-specific meta descriptions.", route: "wordpress-title-description", impact: "Snippet uniqueness; no direct score change in current weights (estimate)." },
  https: { action: "Enable HTTPS and redirect HTTP URLs consistently.", route: "future-github-adapter", impact: "SEO +5 per fixed page (estimate)." },
  indexability: { action: "Review noindex directives; remove only if the page should be indexed.", route: "future-github-adapter", impact: "SEO +10 per fixed page if noindex was unintended (estimate)." },
  "broken-internal": { action: "Correct the link, restore the destination, or add an appropriate redirect.", route: "future-github-adapter", impact: "Crawlability and user experience (estimate)." },
  http: { action: "Restore the page or update links/redirects to the correct destination.", route: "future-github-adapter", impact: "Page availability (estimate)." },
  fetch: { action: "Check server availability, firewall rules and redirects, then re-crawl.", route: "manual-content", impact: "Audit reliability (estimate)." },
  "fetch-transient": { action: "Retry the crawl; investigate only if the failure repeats.", route: "manual-content", impact: "Audit reliability (estimate)." },
  "hosting-challenge": { action: "Allowlist the crawler or move to hosting that serves real HTML to bots; re-crawl after.", route: "manual-content", impact: "Scores cannot be calculated until real HTML is served (estimate)." },
  content: { action: "Confirm whether this URL should be an HTML page or a file/asset.", route: "manual-content", impact: "Informational (estimate)." },
};

function buildWarningPlan(pages: AnyPage[]) {
  const grouped = new Map<string, any>();
  for (const page of pages) {
    for (const check of page.checks || []) {
      if (check.status === "pass") continue;
      const id = check.id || check.label;
      if (!grouped.has(id)) {
        const plan = WARNING_PLAN[id] || { action: "Review this finding and confirm the correct fix.", route: "manual-content", impact: "Depends on the fix (estimate)." };
        grouped.set(id, { id, label: check.label, count: 0, errors: 0, affectedPages: [] as string[], ...plan });
      }
      const entry = grouped.get(id);
      entry.count++;
      if (check.status === "error") entry.errors++;
      if (!entry.affectedPages.includes(page.url)) entry.affectedPages.push(page.url);
    }
  }
  return [...grouped.values()]
    .map((e) => ({ ...e, affectedPages: e.affectedPages.slice(0, 20), affectedCount: e.affectedPages.length }))
    .sort((a, b) => b.errors - a.errors || b.count - a.count);
}

function estimateScores(pages: AnyPage[], llmsStatus: string, orgStatus: string) {
  const parsed = pages.filter((p) => p.scores);
  if (!parsed.length) return null;
  const sim = parsed.map((page) => {
    const g = page.geo || {};
    const types: string[] = g.structuredData?.jsonLdTypes || [];
    const hasRelevant = types.some((t) => RELEVANT_TYPES.includes(t));
    const hasEntity = types.some((t) => ENTITY_TYPES.includes(t));
    const ogCount = Object.values(g.openGraph || {}).filter(Boolean).length;
    const socialCount = ogCount + Object.values(g.twitter || {}).filter(Boolean).length;
    const isHome = pathOf(page.url) === "/";
    const faqDraft = isToolPage(page) || isBlogPost(page);
    let { seo, geo, aeo } = page.scores;
    // SEO: complete OG, lang, viewport via pack.
    if (ogCount < 3) seo += ogCount > 0 ? 2.5 : 5;
    if (!g.lang) seo += 5;
    if (!g.viewport) seo += 5;
    // GEO: valid llms.txt, structured + relevant schema, social, lang/viewport.
    // llms.txt points are site-wide; only add when the pack generates it
    // (already-valid sites already have the points in their current score).
    if (llmsStatus === "generated") geo += 5;
    if (!types.length) geo += 15;
    if (!hasRelevant) geo += 10;
    if (!hasEntity && isHome && orgStatus === "generated") geo += 10;
    if (socialCount < 5) geo += socialCount > 0 ? 5 : 10;
    if (!g.lang) geo += 2.5;
    if (!g.viewport) geo += 2.5;
    // AEO: structured data everywhere; FAQ draft published + FAQPage schema
    // only on tool/blog pages, and only after owner approval.
    if (!types.length) aeo += 10;
    if (faqDraft && !g.faqSchema) {
      const q = g.questionHeadings?.length || 0;
      aeo += q >= 2 ? 0 : q === 1 ? 10 : 20;
      if (!g.faqContent) aeo += 20;
      aeo += 15; // FAQPage schema after visible FAQ is approved/live
    }
    const cap = (n: number) => Math.min(100, Math.round(n));
    return { seo: cap(seo), geo: cap(geo), aeo: cap(aeo) };
  });
  const avg = (key: "seo" | "geo" | "aeo") => Math.round(sim.reduce((s, p) => s + p[key], 0) / sim.length);
  return {
    seo: avg("seo"), geo: avg("geo"), aeo: avg("aeo"),
    note: "Estimate only: assumes the whole pack is applied correctly, FAQ drafts are completed/approved/published with matching FAQPage schema, and no other signals change. It is not a ranking or AI-citation guarantee. Author/date, citations and thin-content depth are not credited because the pack cannot invent them.",
  };
}

export function buildRepairPack(input: {
  origin: string;
  pages: AnyPage[];
  llmsTxt: AnyPage;
  scores: AnyPage;
}) {
  const { origin, pages, llmsTxt, scores } = input;
  const parsed = pages.filter((p) => p.scores || p.geo);
  const homepage = parsed.find((p) => pathOf(p.url) === "/") || parsed[0];
  const siteName = siteNameFrom(homepage, origin);
  const existingTypes = [...new Set(parsed.flatMap((p) => p.geo?.structuredData?.jsonLdTypes || []))];
  const llms = buildLlmsTxt(origin, siteName, homepage, parsed, llmsTxt || {});
  const organization = buildOrganizationSchema(origin, siteName, homepage, existingTypes);
  const pagePacks = parsed.map((page) => ({
    url: page.url,
    title: clean(page.title, 200),
    schema: buildPageSchema(origin, page),
    meta: buildMetaBlock(page),
    faqDraft: buildFaqDraft(page),
    todos: [
      ...(!page.geo?.lang ? [`TODO(owner): set <html lang="..."> with the correct language code.`] : []),
      ...(!page.geo?.author && isBlogPost(page) ? ["TODO(owner): add a real author byline."] : []),
      ...(!page.geo?.externalLinks ? ["TODO(owner): cite authoritative sources where claims need support."] : []),
      ...((page.geo?.wordCount || 0) < 300 ? [`Content is thin (${page.geo?.wordCount || 0} words); expand with genuinely useful depth.`] : []),
    ],
  }));
  const warningPlan = buildWarningPlan(pages);
  const estimatedScores = estimateScores(pages, llms.status, organization.status);
  const pack: AnyPage = {
    status: "preview-only",
    generatedAt: new Date().toISOString(),
    siteName,
    origin,
    currentScores: scores,
    estimatedScores,
    llmsTxt: llms,
    organizationSchema: organization,
    pages: pagePacks,
    warningPlan,
    applyNote: "Preview only — nothing has been applied. A static/GitHub apply adapter is the next step; until then the site owner applies this pack after approval. WordPress title/description repair is already available in the AI Repair Center with preview, approval, backup and verification.",
  };
  pack.markdown = repairPackMarkdown(pack);
  return pack;
}

export function repairPackMarkdown(pack: AnyPage): string {
  const lines: string[] = [
    `# Zaintok GEO/AEO repair pack — ${pack.siteName}`,
    "",
    `Site: ${pack.origin}/`,
    `Status: preview only, nothing applied.`,
    `Current scores: SEO ${pack.currentScores?.seo ?? "—"}, GEO ${pack.currentScores?.geo ?? "—"}, AEO ${pack.currentScores?.aeo ?? "—"}`,
    pack.estimatedScores
      ? `Estimated scores if pack is applied: SEO ${pack.estimatedScores.seo}, GEO ${pack.estimatedScores.geo}, AEO ${pack.estimatedScores.aeo} (estimate, not a guarantee)`
      : "Estimated scores: not available (no parsed pages).",
    "",
    pack.applyNote,
    "",
    "## llms.txt",
    "",
    pack.llmsTxt.content ? "```markdown\n" + pack.llmsTxt.content + "```" : pack.llmsTxt.note,
    "",
    "## Organization + WebSite JSON-LD (homepage)",
    "",
    pack.organizationSchema.code ? "```html\n" + pack.organizationSchema.code + "\n```" : pack.organizationSchema.note,
    ...(pack.organizationSchema.todos || []).map((t: string) => `- ${t}`),
    "",
    "## Warning fix plan",
    "",
    ...pack.warningPlan.map((w: AnyPage) => `- **${w.label}** (${w.id}) — ${w.count} finding(s), ${w.affectedCount} page(s), route: ${w.route}. ${w.action} Expected impact: ${w.impact}`),
    "",
    "## Per-page pack",
  ];
  for (const page of pack.pages) {
    lines.push("", `### ${page.title || page.url}`, "", page.url, "");
    lines.push(`#### JSON-LD (${page.schema.type})`, "", page.schema.code ? "```html\n" + page.schema.code + "\n```" : page.schema.note);
    for (const t of page.schema.todos || []) lines.push(`- ${t}`);
    lines.push("", "#### Open Graph / Twitter / head tags", "", page.meta.code ? "```html\n" + page.meta.code + "\n```" : page.meta.note);
    for (const t of page.meta.todos || []) lines.push(`- ${t}`);
    if (page.faqDraft) {
      lines.push("", "#### FAQ draft (needs owner approval)", "", page.faqDraft.draft || page.faqDraft.note);
    }
    for (const t of page.todos || []) lines.push(`- ${t}`);
  }
  return lines.join("\n") + "\n";
}
