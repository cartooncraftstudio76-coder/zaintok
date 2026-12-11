// In-browser HTML ZIP auto-repair core.
//
// Pure logic: caller unzips (browser), passes entries in, gets a preview
// plan plus the repaired entries out. Nothing is uploaded anywhere; the
// original ZIP the owner selected stays untouched and acts as the backup.
// Only schema/meta/llms.txt are auto-applied. FAQ answers, author/date,
// citations and thin-content depth are owner facts/content, so they are
// reported as manual items instead of being invented.

import { planHtmlRepair } from "./html-repair";

export interface SiteFileEntry {
  path: string;
  data: Uint8Array;
}

export const MAX_ZIP_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_FILES = 2000;
export const REPORT_PATH = "zaintok-repair-report.md";

type AnyRecord = Record<string, any>;

function normalizeEntryPath(raw: string): string {
  const path = String(raw || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (
    !path ||
    path.startsWith("/") ||
    /^[a-zA-Z]:\//.test(path) ||
    /[\u0000-\u001f]/.test(path) ||
    path.split("/").some((s) => s === ".." || s === ".")
  ) {
    throw new Error(`Unsafe path in ZIP: ${raw}`);
  }
  return path;
}

/** "" when index.html is at root, "folder/" for a single wrapping folder. */
export function detectSiteRootPrefix(paths: string[]): string {
  const clean = paths.map((p) => p.replace(/\\/g, "/").replace(/^\.\//, ""));
  if (clean.includes("index.html")) return "";
  const tops = new Set(clean.map((p) => p.split("/")[0]).filter(Boolean));
  if (tops.size === 1) {
    const top = [...tops][0];
    if (clean.includes(`${top}/index.html`)) return `${top}/`;
  }
  throw new Error(
    "No index.html found at the ZIP root or inside a single top folder. Zip the website folder itself (the one containing index.html) and try again.",
  );
}

export function repairReportMarkdown(pack: AnyRecord, plan: AnyRecord, rootPrefix: string): string {
  const cur = pack?.currentScores || {};
  const est = pack?.estimatedScores || {};
  const lines: string[] = [
    "# Zaintok repair report",
    "",
    `Site: ${pack?.origin || pack?.siteUrl || "(crawled site)"}`,
    `Generated: ${new Date().toISOString()}`,
    "",
    "Your original ZIP was not modified — keep it as the backup. This ZIP is the repaired copy, ready to deploy (e.g. Cloudflare Pages direct upload). After deploying, re-crawl the site in Zaintok to verify the new scores.",
    "",
    "## Scores (estimate)",
    "",
    `- SEO: ${cur.seo ?? "—"} → ${est.seo ?? "—"}/100`,
    `- GEO readiness: ${cur.geo ?? "—"} → ${est.geo ?? "—"}/100`,
    `- AEO readiness: ${cur.aeo ?? "—"} → ${est.aeo ?? "—"}/100`,
    "",
    "Estimate only: assumes this pack is deployed as-is and FAQ drafts are later completed/approved/published with matching FAQPage schema. Not a ranking or AI-citation guarantee.",
    "",
    "## Auto-fixed in this ZIP",
    "",
  ];
  const changed = (plan.files || []).filter((f: AnyRecord) => f.changed);
  if (!changed.length && !plan.llmsTxt?.changed) lines.push("- No file changes were needed.");
  for (const f of changed) {
    lines.push(`### ${rootPrefix}${f.path}`, "");
    for (const c of f.changes) lines.push(`- ${c}`);
    for (const s of f.skipped || []) lines.push(`- Skipped: ${s}`);
    lines.push("");
  }
  if (plan.llmsTxt?.changed) {
    lines.push(`### ${rootPrefix}llms.txt`, "", `- ${plan.llmsTxt.action === "create" ? "Created" : "Replaced"} llms.txt at the site root.`, "");
  }
  if (plan.unmatchedPages?.length) {
    lines.push("## Crawled pages with no matching file (not repaired)", "");
    for (const p of plan.unmatchedPages) lines.push(`- ${p.url} — ${p.reason}`);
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
    "",
  );
  const manualWarnings = (pack?.warningPlan || []).filter(
    (w: AnyRecord) => w.route === "manual" || w.route === "owner-supplied",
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
 * Apply a repair pack to unzipped site entries.
 * Returns the preview plan and the full repaired entry list (all original
 * files preserved byte-for-byte except repaired HTML, llms.txt, and the
 * added report). Throws with a user-readable message on unsafe input.
 */
export function repairSiteEntries(entries: SiteFileEntry[], pack: AnyRecord) {
  const files = (entries || []).filter((e) => e && e.path && !e.path.endsWith("/"));
  if (!files.length) throw new Error("The ZIP is empty.");
  if (files.length > MAX_ZIP_FILES) {
    throw new Error(`ZIP has ${files.length} files; the limit is ${MAX_ZIP_FILES}. Zip only the website files.`);
  }
  const normalized: SiteFileEntry[] = [];
  const seen = new Set<string>();
  for (const entry of files) {
    const path = normalizeEntryPath(entry.path);
    if (seen.has(path)) throw new Error(`Duplicate file in ZIP: ${path}`);
    seen.add(path);
    normalized.push({ path, data: entry.data });
  }

  const rootPrefix = detectSiteRootPrefix(normalized.map((e) => e.path));
  const decoder = new TextDecoder();
  const textFiles: { path: string; content: string }[] = [];
  for (const entry of normalized) {
    if (!entry.path.startsWith(rootPrefix)) continue;
    const rel = entry.path.slice(rootPrefix.length);
    if (/\.html?$/i.test(rel) || rel === "llms.txt") {
      textFiles.push({ path: rel, content: decoder.decode(entry.data) });
    }
  }
  if (!textFiles.some((f) => /\.html?$/i.test(f.path))) {
    throw new Error("No .html files found in the ZIP.");
  }

  // FAQ injection stays OFF: TODO answers must never be published.
  const plan = planHtmlRepair(textFiles, pack, { includeFaqSection: false });

  const encoder = new TextEncoder();
  const replaced = new Map<string, Uint8Array>();
  for (const f of plan.files) {
    if (f.changed) replaced.set(rootPrefix + f.path, encoder.encode(f.content));
  }
  if (plan.llmsTxt?.changed && plan.llmsTxt.content) {
    replaced.set(rootPrefix + "llms.txt", encoder.encode(plan.llmsTxt.content));
  }
  const report = repairReportMarkdown(pack, plan, rootPrefix);
  replaced.set(rootPrefix + REPORT_PATH, encoder.encode(report));

  const outputEntries: SiteFileEntry[] = normalized.map((e) => ({
    path: e.path,
    data: replaced.get(e.path) ?? e.data,
  }));
  for (const [path, data] of replaced) {
    if (!seen.has(path)) outputEntries.push({ path, data });
  }

  return { plan, rootPrefix, report, outputEntries };
}
