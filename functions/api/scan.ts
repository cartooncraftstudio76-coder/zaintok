type PagesContext = { request: Request };

type Check = {
  id: string;
  label: string;
  status: "pass" | "warning" | "error" | "info";
  detail: string;
};

const MAX_HTML_BYTES = 1_500_000;
const TIMEOUT_MS = 12_000;

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" || host.endsWith(".localhost") ||
    host.endsWith(".local") || host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) return true;

  // Block IPv6 literals entirely for the first public scanner release.
  if (host.includes(":")) return true;

  const parts = host.split(".");
  if (parts.length === 4 && parts.every(p => /^\d+$/.test(p))) {
    const octets = parts.map(Number);
    if (octets.some(n => n < 0 || n > 255)) return true;
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return !host.includes(".") || host.endsWith(".");
}

function safeUrl(input: string): URL {
  const url = new URL(input);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only public HTTP or HTTPS websites can be scanned.");
  }
  if (url.username || url.password || isBlockedHost(url.hostname)) {
    throw new Error("This website address is not allowed by the scanner.");
  }
  return url;
}

async function fetchPublic(url: URL, method: "GET" | "HEAD" = "GET"): Promise<Response> {
  let current = new URL(url.toString());
  for (let hop = 0; hop <= 3; hop++) {
    safeUrl(current.toString());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(current.toString(), {
        method,
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "ZaintokBot/0.1 (+https://zaintok.pages.dev)", "Accept": "text/html,application/xhtml+xml,text/plain,*/*;q=0.5" }
      });
    } finally {
      clearTimeout(timer);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || hop === 3) return response;
      current = safeUrl(new URL(location, current).toString());
      continue;
    }
    return response;
  }
  throw new Error("Too many redirects.");
}

function decodeHtml(input: string): string {
  return input
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function firstMatch(html: string, regex: RegExp): string {
  const match = html.match(regex);
  return match?.[1] ? decodeHtml(match[1].replace(/<[^>]*>/g, "").trim()) : "";
}

function metaContent(html: string, name: string): string {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const key = tag.match(/\bname\s*=\s*["']?([^\s"'/>]+)/i)?.[1] ||
      tag.match(/\bproperty\s*=\s*["']?([^\s"'/>]+)/i)?.[1];
    if (key?.toLowerCase() === name.toLowerCase()) {
      return decodeHtml(tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1] || "");
    }
  }
  return "";
}

function check(status: Check["status"], id: string, label: string, detail: string): Check {
  return { id, label, status, detail };
}

export const onRequestPost = async ({ request }: PagesContext) => {
  try {
    const body = await request.json() as { url?: string };
    if (typeof body.url !== "string" || body.url.length > 2048) {
      return Response.json({ error: "Please provide a valid website URL." }, { status: 400 });
    }
    let target: URL;
    try {
      target = safeUrl(body.url.trim());
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Invalid website URL." }, { status: 400 });
    }
    if (!target.pathname || target.pathname === "/") target.pathname = "/";

    const response = await fetchPublic(target);
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok) {
      return Response.json({
        url: target.origin,
        scannedAt: new Date().toISOString(),
        httpStatus: response.status,
        checks: [
          check("error", "availability", "Website availability", `The server returned HTTP ${response.status}.`),
          check("warning", "content", "HTML content", "The homepage could not be read as a successful page.")
        ],
        summary: { passed: 0, warnings: 1, errors: 1, total: 2 }
      });
    }
    if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      return Response.json({ error: "The URL did not return an HTML page. Enter the website homepage URL." }, { status: 422 });
    }

    const reader = response.body?.getReader();
    let html = "";
    let bytes = 0;
    if (reader) {
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_HTML_BYTES) {
          await reader.cancel();
          break;
        }
        html += decoder.decode(value, { stream: true });
      }
      html += decoder.decode();
    }

    const title = firstMatch(html, /<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const description = metaContent(html, "description");
    const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m => decodeHtml(m[1].replace(/<[^>]*>/g, "").trim())).filter(Boolean);
    const canonical = (html.match(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*href\s*=\s*["']([^"']+)/i) ||
      html.match(/<link\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*rel\s*=\s*["']canonical["']/i))?.[1] || "";
    const viewport = /<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html);
    const lang = html.match(/<html\b[^>]*lang\s*=\s*["']([^"']+)["']/i)?.[1] || "";
    const robotsMeta = metaContent(html, "robots");
    const checks: Check[] = [];

    checks.push(check("pass", "availability", "Website availability", `Homepage returned HTTP ${response.status}.`));
    checks.push(check(target.protocol === "https:" ? "pass" : "warning", "https", "HTTPS security", target.protocol === "https:" ? "The homepage uses HTTPS." : "The homepage uses HTTP, not HTTPS."));
    checks.push(check(title ? (title.length >= 10 && title.length <= 60 ? "pass" : "warning") : "error", "title", "Page title", title ? `Found “${title.slice(0, 140)}” (${title.length} characters).` : "No HTML title tag was found."));
    checks.push(check(description ? (description.length >= 70 && description.length <= 160 ? "pass" : "warning") : "error", "description", "Meta description", description ? `Found a description (${description.length} characters).` : "No meta description was found."));
    checks.push(check(h1s.length === 1 ? "pass" : h1s.length === 0 ? "error" : "warning", "h1", "H1 heading", h1s.length === 1 ? `One H1 found: “${h1s[0].slice(0, 120)}”.` : h1s.length === 0 ? "No H1 heading was found." : `${h1s.length} H1 headings were found. Review the page's heading structure.`));
    checks.push(check(canonical ? "pass" : "warning", "canonical", "Canonical URL", canonical ? `Canonical tag found: ${new URL(canonical, target).toString()}` : "No canonical link tag was found."));
    checks.push(check(viewport ? "pass" : "warning", "viewport", "Mobile viewport", viewport ? "Viewport meta tag is present." : "Viewport meta tag is missing."));
    checks.push(check(lang ? "pass" : "warning", "language", "HTML language", lang ? `HTML language is set to “${lang}”.` : "The html element has no lang attribute."));
    checks.push(check(/noindex/i.test(robotsMeta) ? "warning" : "pass", "robots", "Indexability directive", /noindex/i.test(robotsMeta) ? `Robots meta contains “noindex”: ${robotsMeta}` : robotsMeta ? `Robots meta found: ${robotsMeta}` : "No meta robots noindex directive found."));
    const links = [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)].map(m => m[1]);
    const internalLinks = links.filter(href => {
      try { return new URL(href, target).hostname === target.hostname && ["http:", "https:"].includes(new URL(href, target).protocol); } catch { return false; }
    });
    checks.push(check(internalLinks.length ? "pass" : "warning", "internal-links", "Internal links", `${internalLinks.length} internal link(s) detected on the homepage.`));

    const robotsUrl = new URL("/robots.txt", target);
    const sitemapUrl = new URL("/sitemap.xml", target);
    const [robotsResponse, sitemapResponse] = await Promise.all([
      fetchPublic(robotsUrl).catch(() => null),
      fetchPublic(sitemapUrl).catch(() => null)
    ]);
    checks.push(check(robotsResponse?.ok ? "pass" : "warning", "robots-file", "robots.txt", robotsResponse?.ok ? "robots.txt is reachable." : "robots.txt was not found at /robots.txt."));
    checks.push(check(sitemapResponse?.ok ? "pass" : "warning", "sitemap", "XML sitemap", sitemapResponse?.ok ? "sitemap.xml is reachable at /sitemap.xml." : "sitemap.xml was not found at /sitemap.xml."));

    const counts = {
      passed: checks.filter(c => c.status === "pass").length,
      warnings: checks.filter(c => c.status === "warning").length,
      errors: checks.filter(c => c.status === "error").length,
      total: checks.length
    };
    return Response.json({
      url: target.origin,
      scannedAt: new Date().toISOString(),
      httpStatus: response.status,
      pageTitle: title,
      checks,
      summary: counts,
      note: bytes > MAX_HTML_BYTES ? "The homepage HTML exceeded the 1.5 MB scan limit; analysis used the first 1.5 MB." : "This is an initial homepage technical scan, not a full-site crawl or ranking prediction."
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError"
      ? "The website took too long to respond. Try again later."
      : error instanceof Error ? error.message : "The scan could not be completed.";
    return Response.json({ error: message }, { status: 502 });
  }
};

export const onRequestOptions = async () => new Response(null, {
  status: 204,
  headers: { "Allow": "POST, OPTIONS" }
});
