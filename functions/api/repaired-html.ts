// POST /api/repaired-html — repaired HTML download from a public crawl.
//
// The customer uploads nothing: Zaintok runs its own crawl (reusing the
// crawler's SSRF protections), fetches each parsed page's HTML same-origin,
// applies the repair pack, and returns a ZIP of repaired .html files plus
// llms.txt, a repair report and a README. Assets are not included.
//
// Abuse note: this is a public endpoint that fetches public URLs, like the
// crawler. It only does credential-free GETs of same-origin HTML with page
// and byte caps, and rejects cross-origin browser requests. Before public
// SaaS launch it still needs accounts/auth and per-user rate limits.

import { detectHostingChallenge, getPage, onRequestPost as crawlPost, readHtmlCapped, validateUrl } from "./crawl";
import {
  buildRepairedHtmlZip,
  MAX_PAGE_HTML_BYTES,
  MAX_REPAIRED_PAGES,
  MAX_TOTAL_HTML_BYTES,
  type FetchedPageHtml,
  type SkippedPage,
} from "../_lib/repaired-html";

type PagesContext = { request: Request };

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const onRequestPost = async ({ request }: PagesContext) => {
  try {
    // Browser requests must come from the Zaintok dashboard itself.
    const originHeader = request.headers.get("origin");
    if (originHeader) {
      let requestOrigin = "";
      try { requestOrigin = new URL(request.url).origin; } catch {}
      if (originHeader !== requestOrigin) {
        return jsonError("Cross-origin requests are not allowed for repaired HTML downloads.", 403);
      }
    }

    let body: { url?: unknown; maxPages?: unknown };
    try { body = await request.json(); } catch { return jsonError("Enter a valid website URL.", 400); }
    if (typeof body.url !== "string" || body.url.length > 2048) {
      return jsonError("Enter a valid website URL.", 400);
    }
    const start = validateUrl(body.url.trim()); // SSRF guard, shared with crawler
    const limit = Math.min(MAX_REPAIRED_PAGES, Math.max(1, Math.floor(Number(body.maxPages) || MAX_REPAIRED_PAGES)));

    // Server-side crawl: the pack is built from our own fetch evidence,
    // never from a client-supplied pack.
    const crawlResponse = await crawlPost({
      request: new Request("https://zaintok.internal/api/crawl", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: start.toString(), maxPages: limit }),
      }),
    });
    const crawl = await crawlResponse.json().catch(() => null) as any;
    if (!crawlResponse.ok || !crawl) {
      return jsonError(crawl?.error || "Crawl failed, so repaired HTML could not be generated.", crawlResponse.status || 400);
    }
    const pack = crawl.geoAeo?.repairPack;
    const parsedPages = (crawl.pages || []).filter((p: any) => p.scores && p.url);
    if (!pack || !parsedPages.length) {
      return jsonError(
        "No readable HTML pages were found in the crawl (the site may return a hosting challenge or block crawlers), so there is nothing to repair.",
        422,
      );
    }

    const origin = new URL(crawl.url || start.toString()).origin;
    const fetched: FetchedPageHtml[] = [];
    const skipped: SkippedPage[] = [];
    let totalBytes = 0;

    const fetchOne = async (page: any) => {
      try {
        const pageUrl = validateUrl(page.url);
        if (pageUrl.origin !== origin) {
          skipped.push({ url: page.url, reason: "Page is not on the crawled site origin." });
          return;
        }
        const { response, finalUrl } = await getPage(pageUrl, origin);
        if (!response.ok) {
          skipped.push({ url: page.url, reason: `Fetch returned HTTP ${response.status}.` });
          return;
        }
        const type = response.headers.get("content-type") || "";
        if (!/text\/html|application\/xhtml\+xml/i.test(type)) {
          skipped.push({ url: page.url, reason: `URL did not return HTML (${type || "unknown content type"}).` });
          return;
        }
        const { html, bytes, truncated } = await readHtmlCapped(response, MAX_PAGE_HTML_BYTES);
        if (truncated) {
          skipped.push({ url: page.url, reason: `Page HTML is larger than the ${MAX_PAGE_HTML_BYTES / 1_000_000} MB per-page limit.` });
          return;
        }
        if (detectHostingChallenge(html, response.headers).detected) {
          skipped.push({ url: page.url, reason: "Hosting/security challenge HTML was returned instead of the real page." });
          return;
        }
        totalBytes += bytes;
        if (totalBytes > MAX_TOTAL_HTML_BYTES) {
          skipped.push({ url: page.url, reason: `Total HTML limit (${MAX_TOTAL_HTML_BYTES / 1_000_000} MB) reached for this download.` });
          return;
        }
        fetched.push({ url: finalUrl.toString(), html });
      } catch (e) {
        skipped.push({ url: page.url, reason: e instanceof Error ? e.message : "Fetch failed." });
      }
    };

    // Small batches: polite to the target site, bounded total work.
    for (let i = 0; i < parsedPages.length; i += 5) {
      await Promise.all(parsedPages.slice(i, i + 5).map(fetchOne));
    }
    // Keep crawl order in the ZIP regardless of fetch completion order.
    const order = new Map<string, number>(parsedPages.map((p: any, i: number) => [String(p.url), i]));
    fetched.sort((a, b) => (order.get(a.url) ?? 0) - (order.get(b.url) ?? 0));

    if (!fetched.length) {
      const first = skipped[0];
      return jsonError(
        `No page HTML could be fetched for repair.${first ? ` First problem: ${first.url} — ${first.reason}` : ""}`,
        422,
      );
    }

    const { zip } = buildRepairedHtmlZip(fetched, pack, skipped);
    return new Response(zip as BodyInit, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": 'attachment; filename="zaintok-repaired-html.zip"',
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return jsonError(e instanceof Error ? e.message : "Repaired HTML generation failed.", 400);
  }
};
