// Repaired-HTML download core (no upload).
//
// Zaintok crawls the public site itself, fetches each page's HTML, applies
// the repair pack (schema / Open Graph / Twitter / canonical / lang /
// viewport / llms.txt) and returns a ZIP of repaired .html files the
// customer can drop into their existing site. Assets (CSS/JS/images) are
// NOT included: the customer keeps their existing asset files and replaces
// only the matching HTML files. FAQ injection stays OFF — TODO answers
// must never be published; FAQ/author/date/citations/thin content remain
// manual, owner-approved items listed in the report.

import { zipSync } from "fflate";
import { mapUrlToHtmlPaths, planHtmlRepair } from "./html-repair";

export const MAX_REPAIRED_PAGES = 50;
export const MAX_PAGE_HTML_BYTES = 2_000_000;
export const MAX_TOTAL_HTML_BYTES = 12_000_000;
export const REPAIRED_REPORT_PATH = "zaintok-repair-report.md";
export const REPAIRED_README_PATH = "README-REPAIRED-HTML.md";

type AnyRecord = Record<string, any>;

export interface FetchedPageHtml {
  url: string;
  html: string;
}
export interface SkippedPage {
  url: string;
  reason: string;
}

export function repairedHtmlReadme(pack: AnyRecord, filePaths: string[]): string {
  return [
    "# Zaintok repaired HTML files",
    "",
    `Site: ${pack?.origin || "(crawled site)"}`,
    `Generated: ${new Date().toISOString()}`,
    "",
    "Zaintok crawled your public website, checked SEO / GEO / AEO warnings,",
    "and repaired the HTML files in this ZIP for you. No upload was needed.",
    "",
    "## How to use",
    "",
    "1. Keep a backup of your current website files first.",
    "2. Replace the matching .html files in your site with the files in this",
    "   ZIP (same folder structure), and add llms.txt at the site root.",
    "3. Keep your existing CSS, JS, images and other assets — they are NOT",
    "   included in this ZIP, only HTML files are.",
    "4. Deploy (e.g. Cloudflare Pages) and re-crawl the site in Zaintok to",
    "   verify the new SEO / GEO / AEO scores.",
    "",
    "If your host serves clean URLs (e.g. /blog from blog.html or",
    "blog/index.html), keep whichever file layout your site already uses;",
    "the file names here follow the standard mapping for each crawled URL.",
    "",
    "## Files in this ZIP",
    "",
    ...filePaths.map((p) => `- ${p}`),
    "",
    "See zaintok-repair-report.md for what was auto-fixed and what still",
    "needs your own content/facts (FAQ answers, author/date, citations,",
    "thin pages, og:image). Zaintok does not invent those.",
    "",
  ].join("\n");
}

export function repairedHtmlReport(
  pack: AnyRecord,
  plan: AnyRecord,
  skippedPages: SkippedPage[],
): string {
  const cur = pack?.currentScores || {};
  const est = pack?.estimatedScores || {};
  const lines: string[] = [
    "# Zaintok repair report (repaired HTML download)",
    "",
    `Site: ${pack?.origin || "(crawled site)"}`,
    `Generated: ${new Date().toISOString()}`,
    "",
    "These HTML files were generated from a public crawl — nothing was",
    "uploaded and nothing on your live site was changed. Back up your",
    "current files, replace the matching HTML files (keep your CSS/JS/",
    "images), deploy, then re-crawl in Zaintok to verify.",
    "",
    "## Scores (estimate)",
    "",
    `- SEO: ${cur.seo ?? "—"} → ${est.seo ?? "—"}/100`,
    `- GEO readiness: ${cur.geo ?? "—"} → ${est.geo ?? "—"}/100`,
    `- AEO readiness: ${cur.aeo ?? "—"} → ${est.aeo ?? "—"}/100`,
    "",
    "Estimate only: assumes these files are deployed as-is and FAQ drafts",
    "are later completed/approved/published with matching FAQPage schema.",
    "Not a ranking or AI-citation guarantee.",
    "",
    "## Auto-fixed in these HTML files",
    "",
  ];
  const changed = (plan.files || []).filter((f: AnyRecord) => f.changed);
  if (!changed.length && !plan.llmsTxt?.changed) lines.push("- No file changes were needed.");
  for (const f of changed) {
    lines.push(`### ${f.path} (${f.url})`, "");
    for (const c of f.changes) lines.push(`- ${c}`);
    for (const s of f.skipped || []) lines.push(`- Skipped: ${s}`);
    lines.push("");
  }
  const unchanged = (plan.files || []).filter((f: AnyRecord) => !f.changed);
  if (unchanged.length) {
    lines.push("## Included unchanged (no repair needed)", "");
    for (const f of unchanged) lines.push(`- ${f.path} (${f.url})`);
    lines.push("");
  }
  if (plan.llmsTxt?.changed) {
    lines.push("### llms.txt", "", `- ${plan.llmsTxt.action === "create" ? "Created" : "Replaced"} llms.txt at the site root.`, "");
  }
  const notRepaired = [
    ...(plan.unmatchedPages || []).map((p: AnyRecord) => ({ url: p.url, reason: p.reason })),
    ...skippedPages,
  ];
  if (notRepaired.length) {
    lines.push("## Pages not repaired", "");
    for (const p of notRepaired) lines.push(`- ${p.url} — ${p.reason}`);
    lines.push("");
  }
  lines.push(
    "## Still manual (Zaintok does not invent these)",
    "",
    "- FAQ / question-answer sections: drafts are in the Zaintok repair pack; publish only real, owner-approved answers, then add FAQPage schema.",
    "- Author name and publish/update dates on articles: owner-supplied facts.",
    "- Outbound citations to authoritative sources where claims need support.",
    "- Thin pages (under ~300 words): expand with genuinely useful content, examples and direct answers.",
    "- og:image / twitter:image: supply a real 1200×630 image URL; Zaintok does not invent image URLs.",
    "- Logo, social profiles and contact details in Organization schema: add only if public and correct.",
    "- Title/description wording, H1/H2 structure and image ALT text: review the warning plan in the repair pack and approve exact text.",
    "",
  );
  const manualWarnings = (pack?.warningPlan || []).filter(
    (w: AnyRecord) => w.route === "manual-content" || w.route === "owner-supplied",
  );
  if (manualWarnings.length) {
    lines.push("### Manual warnings from the crawl", "");
    for (const w of manualWarnings) {
      lines.push(`- ${w.label || w.id}: ${w.count ?? ""} finding(s). ${w.action || ""}`.trim());
    }
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Pure core: fetched page HTML + repair pack -> repaired ZIP bytes.
 * Throws with a user-readable message on cap violations / no usable pages.
 */
export function buildRepairedHtmlZip(
  pagesHtml: FetchedPageHtml[],
  pack: AnyRecord,
  skippedPages: SkippedPage[] = [],
) {
  const pages = (pagesHtml || []).filter((p) => p && p.url && typeof p.html === "string");
  if (!pages.length) {
    throw new Error("No page HTML could be fetched for repair. The site may block crawlers or return a hosting challenge.");
  }
  if (pages.length > MAX_REPAIRED_PAGES) {
    throw new Error(`Too many pages (${pages.length}); the limit is ${MAX_REPAIRED_PAGES} per download.`);
  }
  const encoder = new TextEncoder();
  let totalBytes = 0;
  for (const page of pages) {
    const bytes = encoder.encode(page.html).byteLength;
    if (bytes > MAX_PAGE_HTML_BYTES) {
      throw new Error(`Page ${page.url} is larger than the ${MAX_PAGE_HTML_BYTES / 1_000_000} MB per-page limit.`);
    }
    totalBytes += bytes;
  }
  if (totalBytes > MAX_TOTAL_HTML_BYTES) {
    throw new Error(`Total page HTML exceeds the ${MAX_TOTAL_HTML_BYTES / 1_000_000} MB limit for one download.`);
  }

  const origin = pack?.origin || pack?.siteUrl || undefined;
  const files: { path: string; content: string }[] = [];
  const usedPaths = new Set<string>();
  const skipped: SkippedPage[] = [...skippedPages];
  for (const page of pages) {
    const candidates = mapUrlToHtmlPaths(page.url, origin);
    const path = candidates[0];
    if (!path) {
      skipped.push({ url: page.url, reason: "URL does not map to a static HTML file on this site (external, asset, or unsafe path)." });
      continue;
    }
    if (usedPaths.has(path)) {
      skipped.push({ url: page.url, reason: `Another crawled page already maps to ${path}; kept the first one.` });
      continue;
    }
    usedPaths.add(path);
    files.push({ path, content: page.html });
  }
  if (!files.length) {
    throw new Error("None of the crawled pages map to static HTML files on this site.");
  }

  // FAQ injection stays OFF: TODO answers must never be published.
  const plan = planHtmlRepair(files, pack, { includeFaqSection: false });

  const entries: Record<string, Uint8Array> = {};
  for (const f of plan.files) entries[f.path] = encoder.encode(f.content);
  if (plan.llmsTxt?.changed && plan.llmsTxt.content) {
    entries["llms.txt"] = encoder.encode(plan.llmsTxt.content);
  }
  const report = repairedHtmlReport(pack, plan, skipped);
  entries[REPAIRED_REPORT_PATH] = encoder.encode(report);
  const readme = repairedHtmlReadme(pack, Object.keys(entries).sort());
  entries[REPAIRED_README_PATH] = encoder.encode(readme);

  return { zip: zipSync(entries), entries, plan, report, readme, skippedPages: skipped };
}
