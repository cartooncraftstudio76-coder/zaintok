// HTML repair adapter core.
//
// Pure, dependency-free transformer that a GitHub/zip adapter can use to
// apply a Zaintok repair pack (see repair-pack.ts) to static .html files
// after owner approval. Nothing here reads or writes files: callers pass
// file contents in and get previewable results back.
//
// Safety rules:
// - Only exact meta/link keys being repaired are replaced; the site owner's
//   own schema and other head tags are never removed.
// - Injected JSON-LD is marked data-zaintok="repair-pack" with a stable
//   data-zaintok-id, so re-running replaces Zaintok's own block instead of
//   duplicating it (idempotent).
// - FAQ section injection is OFF by default and only uses non-TODO answers.
// - Outside the regions being changed, the file is preserved byte-for-byte
//   as much as possible (string surgery, no DOM re-serialisation).

type AnyRecord = Record<string, any>;

export interface HtmlRepairOptions {
  /** Inject the visible FAQ section (+ FAQPage schema). Default false. */
  includeFaqSection?: boolean;
  /** Language code for <html lang="..."> when missing. Owner-confirmed. */
  lang?: string;
  /** Force Organization/WebSite schema injection on/off. Default: homepage only. */
  includeOrganizationSchema?: boolean;
  /** Treat this page as the homepage (for Organization/WebSite schema). */
  isHomepage?: boolean;
  /** Override FAQ items instead of pagePack.faqDraft.questions. */
  faqItems?: { question: string; answer: string }[];
}

export interface HtmlRepairResult {
  html: string;
  changed: boolean;
  changes: string[];
  skipped: string[];
}

const TAG = (name: string) =>
  new RegExp(`<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, "gi");

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
export function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
export function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function parseAttrs(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) {
    attrs.set(m[1].toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return attrs;
}

function pathOf(url: string): string {
  try { return new URL(url).pathname; } catch { return url.startsWith("/") ? url.split(/[?#]/)[0] : "/"; }
}
function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "page";
}

// ---------------------------------------------------------------------------
// URL -> candidate static file paths
// ---------------------------------------------------------------------------

export function mapUrlToHtmlPaths(url: string, siteUrl?: string): string[] {
  if (!url || typeof url !== "string") return [];
  const raw = url.trim();
  if (!raw || raw.startsWith("//") || raw.includes("\\") || /[\u0000-\u001f]/.test(raw)) return [];

  // Reject encoded traversal before URL parsing normalises it away
  // (e.g. /%2e%2e/secret would otherwise become /secret).
  const rawPath = raw.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]*/, "").split(/[?#]/)[0];
  try {
    if (decodeURIComponent(rawPath).split("/").some((s) => s === "." || s === "..")) return [];
  } catch { return []; }

  let pathname: string;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    let parsed: URL;
    try { parsed = new URL(raw); } catch { return []; }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (siteUrl) {
      let site: URL;
      try { site = new URL(siteUrl); } catch { return []; }
      if (parsed.origin !== site.origin) return []; // external
    }
    pathname = parsed.pathname;
  } else {
    pathname = raw.split(/[?#]/)[0];
    if (!pathname.startsWith("/")) pathname = `/${pathname}`;
  }

  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return []; }
  const segments = decoded.split("/").filter(Boolean);
  if (segments.some((s) => s === "." || s === "..")) return []; // traversal
  if (segments.some((s) => /[\u0000-\u001f<>:"|?*]/.test(s))) return [];

  if (!segments.length) return ["index.html"];
  const joined = segments.join("/");
  const last = segments[segments.length - 1];
  if (/\.html?$/i.test(last)) return [joined];
  if (/\.[a-z0-9]+$/i.test(last)) return []; // asset / non-HTML file
  if (decoded.endsWith("/")) return [`${joined}/index.html`, `${joined}.html`];
  return [`${joined}.html`, `${joined}/index.html`];
}

// ---------------------------------------------------------------------------
// Pack extraction helpers
// ---------------------------------------------------------------------------

interface HeadTag { kind: "meta" | "link"; key: string; html: string; onlyIfMissing?: boolean }

function headTagsFromPack(pagePack: AnyRecord): HeadTag[] {
  const tags: HeadTag[] = [];
  const seen = new Set<string>();
  const push = (tag: HeadTag) => {
    if (seen.has(tag.key)) return;
    seen.add(tag.key);
    tags.push(tag);
  };

  if (pagePack.canonical) {
    push({ kind: "link", key: "link:canonical", html: `<link rel="canonical" href="${escapeAttr(String(pagePack.canonical))}">` });
  }
  if (pagePack.viewport) {
    push({ kind: "meta", key: "meta:name:viewport", onlyIfMissing: true, html: `<meta name="viewport" content="${escapeAttr(String(pagePack.viewport))}">` });
  }

  const code: string = pagePack.meta?.code || pagePack.metaCode || "";
  for (const match of code.matchAll(TAG("meta"))) {
    const attrs = parseAttrs(match[0]);
    const property = attrs.get("property");
    const name = attrs.get("name");
    const content = attrs.get("content");
    if (content === undefined || (!property && !name)) continue;
    const keyName = (property || name)!.toLowerCase();
    // Only repair social/viewport keys from the pack; never touch e.g.
    // description/charset/robots through this route.
    if (!/^(og:|twitter:|viewport$)/.test(keyName)) continue;
    const attr = property ? "property" : "name";
    push({
      kind: "meta",
      key: `meta:${attr}:${keyName}`,
      onlyIfMissing: keyName === "viewport",
      html: `<meta ${attr}="${escapeAttr(keyName)}" content="${escapeAttr(content)}">`,
    });
  }
  for (const match of code.matchAll(TAG("link"))) {
    const attrs = parseAttrs(match[0]);
    if ((attrs.get("rel") || "").toLowerCase() !== "canonical" || !attrs.get("href")) continue;
    push({ kind: "link", key: "link:canonical", html: `<link rel="canonical" href="${escapeAttr(attrs.get("href")!)}">` });
  }
  return tags;
}

interface SchemaBlock { id: string; types: string[]; html: string }

function schemaTypes(value: any): string[] {
  if (!value || typeof value !== "object") return [];
  const types: string[] = [];
  const collect = (node: any) => {
    if (!node || typeof node !== "object") return;
    const t = node["@type"];
    if (typeof t === "string") types.push(t);
    else if (Array.isArray(t)) types.push(...t.filter((x) => typeof x === "string"));
  };
  collect(value);
  if (Array.isArray(value["@graph"])) value["@graph"].forEach(collect);
  return types;
}

function validateSchema(value: any): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "not a JSON object";
  if (!value["@context"]) return "missing @context";
  if (!schemaTypes(value).length) return "missing @type";
  return null;
}

function schemaBlockFromCode(code: string, pagePath: string, label: string, skipped: string[]): SchemaBlock | null {
  const scriptRe = /<script\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/script\s*>/gi;
  let found: SchemaBlock | null = null;
  for (const match of code.matchAll(scriptRe)) {
    const attrs = parseAttrs(match[0].slice(0, match[0].indexOf(">") + 1));
    if ((attrs.get("type") || "").toLowerCase() !== "application/ld+json") continue;
    let parsed: any;
    try { parsed = JSON.parse(match[1].trim()); }
    catch { skipped.push(`${label} JSON-LD skipped: invalid JSON.`); continue; }
    const problem = validateSchema(parsed);
    if (problem) { skipped.push(`${label} JSON-LD skipped: ${problem}.`); continue; }
    const types = schemaTypes(parsed);
    const id = `zaintok:${slug(types.join("-"))}:${pagePath}`;
    const json = JSON.stringify(parsed, null, 2).replace(/</g, "\\u003c");
    found = {
      id,
      types,
      html: `<script type="application/ld+json" data-zaintok="repair-pack" data-zaintok-id="${escapeAttr(id)}">\n${json}\n</script>`,
    };
  }
  if (!found && code.trim()) skipped.push(`${label} JSON-LD skipped: no valid application/ld+json block found.`);
  return found;
}

function faqSchemaBlock(items: { question: string; answer: string }[], pagePath: string): SchemaBlock {
  const value = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
  const id = `zaintok:faqpage:${pagePath}`;
  const json = JSON.stringify(value, null, 2).replace(/</g, "\\u003c");
  return {
    id,
    types: ["FAQPage"],
    html: `<script type="application/ld+json" data-zaintok="repair-pack" data-zaintok-id="${escapeAttr(id)}">\n${json}\n</script>`,
  };
}

// ---------------------------------------------------------------------------
// Head surgery
// ---------------------------------------------------------------------------

function findHead(html: string): { start: number; openEnd: number; closeStart: number } | null {
  const open = /<head\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(html);
  if (!open) return null;
  const closeRe = /<\/head\s*>/gi;
  closeRe.lastIndex = open.index + open[0].length;
  const close = closeRe.exec(html);
  if (!close) return null;
  return { start: open.index, openEnd: open.index + open[0].length, closeStart: close.index };
}

function existingHeadTags(head: string, kind: "meta" | "link"): { tag: string; index: number; key: string }[] {
  const out: { tag: string; index: number; key: string }[] = [];
  for (const match of head.matchAll(TAG(kind))) {
    const attrs = parseAttrs(match[0]);
    let key = "";
    if (kind === "meta") {
      if (attrs.get("property")) key = `meta:property:${attrs.get("property")!.toLowerCase()}`;
      else if (attrs.get("name")) key = `meta:name:${attrs.get("name")!.toLowerCase()}`;
    } else if ((attrs.get("rel") || "").toLowerCase() === "canonical") {
      key = "link:canonical";
    }
    if (key) out.push({ tag: match[0], index: match.index!, key });
  }
  return out;
}

interface ExistingScript { tag: string; index: number; zaintokId: string | null; types: string[] }

function existingScripts(head: string): ExistingScript[] {
  const out: ExistingScript[] = [];
  const re = /<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script\s*>/gi;
  for (const match of head.matchAll(re)) {
    const openTag = match[0].slice(0, match[0].indexOf(">") + 1);
    const attrs = parseAttrs(openTag);
    if ((attrs.get("type") || "").toLowerCase() !== "application/ld+json") continue;
    let types: string[] = [];
    const inner = match[0].slice(openTag.length, match[0].toLowerCase().lastIndexOf("</script"));
    try { types = schemaTypes(JSON.parse(inner.trim())); } catch { /* owner's invalid schema: leave untouched */ }
    out.push({ tag: match[0], index: match.index!, zaintokId: attrs.get("data-zaintok-id") || null, types });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main transformer
// ---------------------------------------------------------------------------

export function applyRepairPackToHtml(
  html: string,
  pagePack: AnyRecord,
  sitePack?: AnyRecord | null,
  options: HtmlRepairOptions = {},
): HtmlRepairResult {
  const changes: string[] = [];
  const skipped: string[] = [];
  let out = String(html ?? "");
  const pagePath = pathOf(pagePack?.url || "/");
  const isHomepage = options.isHomepage ?? pagePath === "/";

  // 1. <html lang="..."> only when missing.
  const lang = options.lang || pagePack?.lang || sitePack?.lang;
  const htmlTag = /<html\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(out);
  if (lang) {
    if (!htmlTag) {
      skipped.push(`lang skipped: no <html> tag found.`);
    } else if (parseAttrs(htmlTag[0]).get("lang")) {
      skipped.push(`lang skipped: <html> already has a lang attribute.`);
    } else {
      const replaced = htmlTag[0].replace(/<html/i, `<html lang="${escapeAttr(String(lang))}"`);
      out = out.slice(0, htmlTag.index) + replaced + out.slice(htmlTag.index + htmlTag[0].length);
      changes.push(`Added lang="${lang}" to <html>.`);
    }
  }

  // Collect schema blocks to inject.
  const schemaBlocks: SchemaBlock[] = [];
  const pageSchemaCode: string = pagePack?.schema?.code || "";
  if (pageSchemaCode) {
    const block = schemaBlockFromCode(pageSchemaCode, pagePath, pagePack?.schema?.type || "Page", skipped);
    if (block) schemaBlocks.push(block);
  }
  const orgCode: string =
    sitePack?.organizationSchema?.code || (sitePack?.types ? sitePack?.code : "") || "";
  const wantOrg = options.includeOrganizationSchema ?? isHomepage;
  if (orgCode && wantOrg) {
    const block = schemaBlockFromCode(orgCode, "/", "Organization/WebSite", skipped);
    if (block) schemaBlocks.push(block);
  } else if (orgCode && !wantOrg) {
    skipped.push("Organization/WebSite schema skipped: only injected on the homepage.");
  }

  // FAQ items (visible section is opt-in; schema only with visible FAQ).
  let faqItems: { question: string; answer: string }[] = [];
  if (options.includeFaqSection) {
    const rawItems = options.faqItems || pagePack?.faqDraft?.questions || pagePack?.faq || [];
    faqItems = (Array.isArray(rawItems) ? rawItems : [])
      .map((item: any) => ({
        question: String(item?.question || "").replace(/\s+/g, " ").trim(),
        answer: String(item?.answer || "").replace(/\s+/g, " ").trim(),
      }))
      .filter((item) => item.question && item.answer && !/TODO/i.test(item.answer) && !/TODO/i.test(item.question));
    const dropped = (Array.isArray(rawItems) ? rawItems.length : 0) - faqItems.length;
    if (dropped > 0) skipped.push(`${dropped} FAQ item(s) skipped: incomplete or TODO answers need owner approval first.`);
    if (faqItems.length) schemaBlocks.push(faqSchemaBlock(faqItems, pagePath));
    else if (rawItems?.length) skipped.push("FAQ section skipped: no approved (non-TODO) answers.");
  }

  // 2. Head changes.
  const headTags = headTagsFromPack(pagePack || {});
  const head = findHead(out);
  if (!head) {
    if (headTags.length) skipped.push(`Head tags skipped (${headTags.map((t) => t.key).join(", ")}): no complete <head>...</head> found.`);
    if (schemaBlocks.length) skipped.push(`JSON-LD skipped (${schemaBlocks.map((b) => b.types.join("/")).join(", ")}): no complete <head>...</head> found.`);
  } else {
    let headHtml = out.slice(head.openEnd, head.closeStart);
    const insertions: string[] = [];

    for (const tag of headTags) {
      const existing = existingHeadTags(headHtml, tag.kind).filter((e) => e.key === tag.key);
      if (!existing.length) {
        insertions.push(tag.html);
        changes.push(`Added ${tag.key.replace(/^(meta|link):(property:|name:)?/, "")} to <head>.`);
        continue;
      }
      if (tag.onlyIfMissing) {
        skipped.push(`${tag.key} skipped: already present (only added when missing).`);
        continue;
      }
      // Replace first occurrence in place; remove any duplicates.
      let replaced = false;
      headHtml = headHtml.replace(TAG(tag.kind), (match) => {
        const attrs = parseAttrs(match);
        const key = tag.kind === "meta"
          ? attrs.get("property")
            ? `meta:property:${attrs.get("property")!.toLowerCase()}`
            : attrs.get("name")
              ? `meta:name:${attrs.get("name")!.toLowerCase()}`
              : ""
          : (attrs.get("rel") || "").toLowerCase() === "canonical"
            ? "link:canonical"
            : "";
        if (key !== tag.key) return match;
        if (!replaced) {
          replaced = true;
          if (match !== tag.html) changes.push(`Replaced ${tag.key.replace(/^(meta|link):(property:|name:)?/, "")} in <head>.`);
          return tag.html;
        }
        changes.push(`Removed duplicate ${tag.key.replace(/^(meta|link):(property:|name:)?/, "")} from <head>.`);
        return "";
      });
    }

    for (const block of schemaBlocks) {
      const scripts = existingScripts(headHtml);
      const own = scripts.find((s) => s.zaintokId === block.id);
      if (own) {
        if (own.tag !== block.html) {
          headHtml = headHtml.slice(0, own.index) + block.html + headHtml.slice(own.index + own.tag.length);
          changes.push(`Updated Zaintok ${block.types.join("/")} JSON-LD (${block.id}).`);
        }
        continue;
      }
      const owners = scripts.filter(
        (s) => !s.zaintokId && s.types.some((t) => block.types.some((bt) => bt.toLowerCase() === t.toLowerCase())),
      );
      if (owners.length) {
        skipped.push(`${block.types.join("/")} JSON-LD skipped: page already has its own ${owners[0].types.join("/")} schema (never removed or duplicated).`);
        continue;
      }
      insertions.push(block.html);
      changes.push(`Added ${block.types.join("/")} JSON-LD (${block.id}).`);
    }

    if (insertions.length) {
      const sep = headHtml.endsWith("\n") || headHtml === "" ? "" : "\n";
      headHtml = `${headHtml}${sep}${insertions.join("\n")}\n`;
    }
    out = out.slice(0, head.openEnd) + headHtml + out.slice(head.closeStart);
  }

  // 3. Visible FAQ section (opt-in only).
  if (options.includeFaqSection && faqItems.length) {
    const section =
      `<section data-zaintok="faq">\n<h2>Frequently asked questions</h2>\n` +
      faqItems.map((item) => `<h3>${escapeText(item.question)}</h3>\n<p>${escapeText(item.answer)}</p>`).join("\n") +
      `\n</section>`;
    const existingFaq = /<section\b(?:[^>"']|"[^"]*"|'[^']*')*data-zaintok\s*=\s*(?:"faq"|'faq')(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/section\s*>/i.exec(out);
    if (existingFaq) {
      if (existingFaq[0] !== section) {
        out = out.slice(0, existingFaq.index) + section + out.slice(existingFaq.index + existingFaq[0].length);
        changes.push("Updated Zaintok FAQ section.");
      }
    } else {
      const mainClose = /<\/main\s*>/i.exec(out);
      const bodyClose = /<\/body\s*>/i.exec(out);
      const at = mainClose?.index ?? bodyClose?.index ?? out.length;
      const before = out.slice(0, at);
      out = `${before}${before.endsWith("\n") || before === "" ? "" : "\n"}${section}\n${out.slice(at)}`;
      changes.push(`Added FAQ section with ${faqItems.length} question(s) before ${mainClose ? "</main>" : bodyClose ? "</body>" : "end of file"}.`);
    }
  }

  return { html: out, changed: out !== String(html ?? ""), changes, skipped };
}

// ---------------------------------------------------------------------------
// Repair planner (preview only, no writing)
// ---------------------------------------------------------------------------

function normalizeFilePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "");
}

function boundedLineDiff(before: string, after: string, limit = 12): { added: string[]; removed: string[] } {
  const counts = new Map<string, number>();
  for (const line of before.split("\n")) counts.set(line, (counts.get(line) || 0) + 1);
  const added: string[] = [];
  for (const line of after.split("\n")) {
    const n = counts.get(line) || 0;
    if (n > 0) counts.set(line, n - 1);
    else if (line.trim()) added.push(line.trim().slice(0, 200));
  }
  const removed: string[] = [];
  for (const [line, n] of counts) {
    for (let i = 0; i < n && line.trim(); i++) removed.push(line.trim().slice(0, 200));
  }
  return { added: added.slice(0, limit), removed: removed.slice(0, limit) };
}

export function planHtmlRepair(
  files: { path: string; content: string }[],
  pack: AnyRecord,
  options: HtmlRepairOptions = {},
) {
  const fileMap = new Map<string, { path: string; content: string }>();
  for (const file of files || []) fileMap.set(normalizeFilePath(file.path), file);
  const siteUrl = pack?.origin || pack?.siteUrl || undefined;
  const claimed = new Set<string>();
  const filePlans: AnyRecord[] = [];
  const unmatchedPages: AnyRecord[] = [];

  for (const pagePack of pack?.pages || []) {
    const candidates = mapUrlToHtmlPaths(pagePack.url, siteUrl);
    const matchedPath = candidates.find((c) => fileMap.has(c) && !claimed.has(c));
    if (!matchedPath) {
      unmatchedPages.push({
        url: pagePack.url,
        candidates,
        reason: candidates.length
          ? "No matching HTML file supplied (or file already matched to another page)."
          : "URL does not map to a static HTML file on this site.",
      });
      continue;
    }
    claimed.add(matchedPath);
    const file = fileMap.get(matchedPath)!;
    const result = applyRepairPackToHtml(file.content, pagePack, pack, options);
    filePlans.push({
      path: matchedPath,
      url: pagePack.url,
      changed: result.changed,
      changes: result.changes,
      skipped: result.skipped,
      beforeLength: file.content.length,
      afterLength: result.html.length,
      preview: boundedLineDiff(file.content, result.html),
      // Full repaired content for the adapter to write after approval.
      content: result.html,
    });
  }

  const llmsContent: string | null = pack?.llmsTxt?.content || null;
  const llmsExisting = fileMap.get("llms.txt");
  const llmsTxtPlan = llmsContent
    ? {
        path: "llms.txt",
        action: llmsExisting ? "replace" : "create",
        changed: !llmsExisting || llmsExisting.content !== llmsContent,
        beforeLength: llmsExisting?.content.length ?? 0,
        afterLength: llmsContent.length,
        preview: llmsContent.split("\n").slice(0, 12).join("\n"),
        content: llmsContent,
      }
    : {
        path: "llms.txt",
        action: "none",
        changed: false,
        beforeLength: llmsExisting?.content.length ?? 0,
        afterLength: llmsExisting?.content.length ?? 0,
        preview: "",
        content: null as string | null,
        reason: pack?.llmsTxt?.note || "Pack does not generate llms.txt (already valid or not applicable).",
      };
  if (llmsExisting) claimed.add("llms.txt");

  const unmatchedFiles = [...fileMap.keys()].filter((p) => !claimed.has(p));
  return {
    status: "preview-only",
    files: filePlans,
    llmsTxt: llmsTxtPlan,
    unmatchedPages,
    unmatchedFiles,
    summary: {
      matchedPages: filePlans.length,
      changedFiles: filePlans.filter((f) => f.changed).length + (llmsTxtPlan.changed ? 1 : 0),
      totalChanges: filePlans.reduce((sum, f) => sum + f.changes.length, 0),
      unmatchedPages: unmatchedPages.length,
      unmatchedFiles: unmatchedFiles.length,
    },
    applyNote:
      "Preview only — no files have been written. Show this diff to the site owner, get approval, then commit/deploy through the GitHub or zip adapter and re-crawl to verify.",
  };
}
