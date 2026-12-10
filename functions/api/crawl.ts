type PagesContext = { request: Request };

const MAX_PAGES = 50;
const MAX_HTML_BYTES = 1_000_000;
const MAX_SITEMAP_URLS = 1000;
const TIMEOUT_MS = 10_000;
// Cloudflare Workers Free allows a limited number of outbound subrequests per invocation.
// Keep a safety margin for redirects/retries instead of letting the platform abort the Worker.
const MAX_SUBREQUESTS = 48;
type RequestBudget = { used: number; limit: number };
function consumeRequest(budget: RequestBudget) {
  if (budget.used >= budget.limit) throw new Error("CRAWL_REQUEST_BUDGET_REACHED");
  budget.used++;
}

function blockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host.includes(":")) return true;
  const p = host.split(".");
  if (p.length === 4 && p.every(x => /^\d+$/.test(x))) {
    const n = p.map(Number);
    if (n.some(x => x > 255)) return true;
    const [a,b] = n;
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return !host.includes(".") || host.endsWith(".");
}
function validateUrl(value: string): URL {
  const u = new URL(value);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || blockedHost(u.hostname)) {
    throw new Error("Only public HTTP/HTTPS website URLs are allowed.");
  }
  return u;
}
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const MAX_FETCH_ATTEMPTS = 3;

async function getPage(start: URL, origin: string, budget: RequestBudget, userAgent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36") {
  let current = new URL(start);
  let attemptsUsed = 0;
  for (let hop = 0; hop <= 3; hop++) {
    validateUrl(current.toString());
    if (current.origin !== origin) throw new Error("Redirect left the website origin.");
    let response: Response | null = null;
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt++) {
      attemptsUsed = attempt;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        consumeRequest(budget);
        response = await fetch(current.toString(), {
          redirect: "manual", signal: controller.signal,
          headers: { "User-Agent": userAgent, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9", "Cache-Control": "no-cache" }
        });
        lastError = null;
      } catch (error) {
        if (error instanceof Error && error.message === "CRAWL_REQUEST_BUDGET_REACHED") throw error;
        lastError = error;
      } finally {
        clearTimeout(timer);
      }
      if (response && !RETRYABLE_STATUS.has(response.status)) break;
      if (attempt < MAX_FETCH_ATTEMPTS) {
        const retryAfter = response?.headers.get("retry-after");
        const retrySeconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 0;
        const delay = Math.min(2000, retrySeconds * 1000 || attempt * 700);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
    if (!response) {
      const message = lastError instanceof Error ? lastError.message : "Could not fetch this page after 3 attempts.";
      throw new Error(`Temporary fetch failure after 3 attempts: ${message}`);
    }
    if ([301,302,303,307,308].includes(response.status)) {
      const loc = response.headers.get("location");
      if (!loc || hop === 3) return { response, finalUrl: current, attempts: attemptsUsed };
      current = validateUrl(new URL(loc, current).toString());
      continue;
    }
    return { response, finalUrl: current, attempts: attemptsUsed };
  }
  throw new Error("Too many redirects.");
}
function decode(s: string) {
  return s.replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,"<").replace(/&gt;/gi,">");
}
function textOf(s: string) { return decode(s.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim()); }
function meta(html: string, key: string) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const name = tag.match(/\bname\s*=\s*["']?([^\s"'/>]+)/i)?.[1];
    if (name?.toLowerCase() === key.toLowerCase()) return decode(tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1] || "");
  }
  return "";
}
function extractLinks(html: string, base: URL, origin: string): string[] {
  const found = new Set<string>();
  // Accept quoted and unquoted href values; WordPress themes and builders do not all serialize attributes identically.
  for (const tag of html.matchAll(/<(?:a|area)\b[^>]*>/gi)) {
    const hrefMatch = tag[0].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3];
    if (!rawHref) continue;
    try {
      const u = new URL(decode(rawHref.trim()), base);
      if (u.origin !== origin || !["http:","https:"].includes(u.protocol)) continue;
      if (/\.(?:jpg|jpeg|png|gif|webp|svg|pdf|zip|mp4|mp3|css|js|xml|json|ico|woff2?)(?:$|\?)/i.test(u.pathname)) continue;
      u.hash = "";
      u.search = "";
      if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/$/,"");
      found.add(u.toString());
    } catch {}
  }
  return [...found];
}
async function getAuditResource(start: URL, origin: string, budget: RequestBudget) {
  let current = new URL(start);
  for (let hop = 0; hop <= 3; hop++) {
    validateUrl(current.toString());
    if (current.origin !== origin) throw new Error("Audit resource redirect left the website origin.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      consumeRequest(budget);
      const response = await fetch(current.toString(), {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "ZaintokCrawler/0.3", "Accept": "text/plain,application/xml,text/xml,*/*;q=0.3" }
      });
      if ([301,302,303,307,308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || hop === 3) return {response,text:""};
        current = validateUrl(new URL(location,current).toString());
        continue;
      }
      if (!response.ok) return {response,text:""};
      const text = await response.text();
      return {response,text:text.slice(0,2_000_000)};
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Too many audit-resource redirects.");
}
async function readHtml(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let result = "", bytes = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_HTML_BYTES) { await reader.cancel(); break; }
    result += decoder.decode(value,{stream:true});
  }
  return result + decoder.decode();
}
export const onRequestPost = async ({request}: PagesContext) => {
  try {
    const body = await request.json() as {url?: string; maxPages?: number};
    if (typeof body.url !== "string" || body.url.length > 2048) return Response.json({error:"Enter a valid website URL."},{status:400});
    const start = validateUrl(body.url.trim());
    const origin = start.origin;
    const requestBudget: RequestBudget = { used: 0, limit: MAX_SUBREQUESTS };
    const limit = Math.min(MAX_PAGES, Math.max(1, Math.floor(Number(body.maxPages) || MAX_PAGES)));
    // Users sometimes paste the WordPress dashboard URL. Audit the public site, never /wp-admin/.
    if (/^\/wp-admin(?:\/|$)/i.test(start.pathname) || /^\/wp-login\.php$/i.test(start.pathname)) start.pathname = "/";
    start.hash = ""; start.search = "";
    const queue = [start.toString()];
    const queued = new Set(queue);
    const visited = new Set<string>();
    const processedFinalUrls = new Set<string>();
    const pages: any[] = [];
    const brokenLinks: any[] = [];
    let discovered = 0;
    let budgetReached = false;

    const robotsUrl = new URL("/robots.txt", start);
    let robotsText = "";
    let robotsStatus = 0;
    try {
      const {response,text} = await getAuditResource(robotsUrl, origin, requestBudget);
      robotsStatus = response.status;
      if (response.ok) robotsText = text.slice(0, 250_000);
    } catch {}
    const sitemapCandidates = new Set<string>([new URL("/sitemap.xml", start).toString(), new URL("/sitemap_index.xml", start).toString(), new URL("/wp-sitemap.xml", start).toString()]);
    for (const match of robotsText.matchAll(/^\s*Sitemap:\s*(\S+)/gim)) {
      try {
        const sitemap = validateUrl(new URL(match[1], start).toString());
        if (sitemap.origin === origin) sitemapCandidates.add(sitemap.toString());
      } catch {}
    }
    const sitemapEntries:string[] = [];
    const sitemapSeen = new Set<string>();
    const sitemapErrors:string[] = [];
    const sitemapDiagnostics:any[] = [];
    const homepageDiagnostics:any = { robotsStatus, robotsBytes: robotsText.length, sitemapCandidates: [...sitemapCandidates], sitemapFiles: sitemapDiagnostics, homepage: null };
    const sitemapQueue = [...sitemapCandidates];
    while (sitemapQueue.length && sitemapSeen.size < 4 && sitemapEntries.length < MAX_SITEMAP_URLS) {
      const sitemapUrl = sitemapQueue.shift()!;
      if (sitemapSeen.has(sitemapUrl)) continue;
      sitemapSeen.add(sitemapUrl);
      try {
        const {response,text} = await getAuditResource(validateUrl(sitemapUrl), origin, requestBudget);
        if (!response.ok) { sitemapErrors.push(`${sitemapUrl} returned HTTP ${response.status}`); sitemapDiagnostics.push({url:sitemapUrl,status:response.status,contentType:response.headers.get("content-type")||"",bytes:text.length,locCount:0,error:"Non-success HTTP response"}); continue; }
        const xml = text;
        const locs = [...xml.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)].map((m:any)=>decode(m[1].trim()));
        sitemapDiagnostics.push({url:sitemapUrl,status:response.status,contentType:response.headers.get("content-type")||"",bytes:text.length,locCount:locs.length,isIndex:/<sitemapindex\b/i.test(xml)});
        const isIndex = /<sitemapindex\b/i.test(xml);
        for (const loc of locs) {
          try {
            const parsed = validateUrl(new URL(loc, sitemapUrl).toString());
            if (parsed.origin !== origin) continue;
            parsed.hash = ""; parsed.search = "";
            if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) parsed.pathname = parsed.pathname.slice(0,-1);
            if (isIndex) { if (!sitemapSeen.has(parsed.toString()) && sitemapQueue.length < 4) sitemapQueue.push(parsed.toString()); }
            else if (sitemapEntries.length < MAX_SITEMAP_URLS) sitemapEntries.push(parsed.toString());
          } catch {}
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "fetch failed";
        sitemapErrors.push(`${sitemapUrl}: ${message}`);
        sitemapDiagnostics.push({url:sitemapUrl,status:0,contentType:"",bytes:0,locCount:0,error:message});
      }
    }
    // Seed the crawl queue with same-origin URLs discovered in robots.txt/sitemaps.
    for (const sitemapEntry of sitemapEntries) {
      if (!queued.has(sitemapEntry) && !visited.has(sitemapEntry) && queued.size < 5000) {
        queued.add(sitemapEntry); queue.push(sitemapEntry); discovered++;
      }
    }
    while (queue.length && pages.length < limit) {
      const currentString = queue.shift()!;
      if (visited.has(currentString)) continue;
      visited.add(currentString);
      let pageUrl: URL;
      try { pageUrl = validateUrl(currentString); } catch { continue; }
      if (pageUrl.origin !== origin) continue;

      const isHomepageRequest = currentString === start.toString();
      try {
        const {response, finalUrl, attempts} = await getPage(pageUrl, origin, requestBudget);
        // Normalize the redirect destination the same way discovered links are normalized.
        // This prevents .html aliases, query variants, and trailing-slash variants being recrawled.
        const normalizedFinalUrl = new URL(finalUrl.toString());
        normalizedFinalUrl.hash = "";
        normalizedFinalUrl.search = "";
        if (normalizedFinalUrl.pathname.length > 1 && normalizedFinalUrl.pathname.endsWith("/")) normalizedFinalUrl.pathname = normalizedFinalUrl.pathname.slice(0, -1);
        const resolvedUrl = normalizedFinalUrl.toString();
        // A different requested URL may redirect to a final URL already crawled.
        // Keep one page record per final URL so aliases cannot create false duplicates.
        if (processedFinalUrls.has(resolvedUrl)) continue;
        processedFinalUrls.add(resolvedUrl);
        visited.add(resolvedUrl);
        const type = response.headers.get("content-type") || "";
        const item: any = {url:resolvedUrl, requestedUrl:currentString, finalUrl:resolvedUrl, status:response.status, title:"", description:"", h1Count:0, h2Count:0, internalLinks:0, checks:[], linkUrls:[]};
        if (isHomepageRequest) homepageDiagnostics.homepage = {requestedUrl:currentString,finalUrl:resolvedUrl,status:response.status,contentType:type,attempts,htmlCharacters:0,anchorTags:0,extractedInternalLinks:0,titleFound:false,h1Count:0,htmlLooksLikeChallenge:false};
        if (!response.ok) {
          const transient = [408, 425, 429, 500, 502, 503, 504].includes(response.status);
          const detail = response.status === 503
            ? `The server returned 503 Service Unavailable after ${attempts} attempt(s). This is a temporary fetch/availability signal, not a confirmed on-page SEO issue.`
            : response.status === 429
              ? `The website rate-limited the crawler (HTTP 429) after ${attempts} attempt(s). Reduce crawl frequency and retry later.`
              : response.status === 403
                ? "The website or its security layer denied the crawler request (HTTP 403). Check bot/firewall rules; this does not prove the page is broken."
                : `Server returned HTTP ${response.status} after ${attempts} attempt(s).`;
          item.checks.push({id:transient ? "fetch-transient" : "http",status:transient || response.status === 403 ? "warning" : "error",label:transient ? "Temporary fetch failure" : "HTTP status",detail,attempts,classification:transient ? "temporary" : response.status === 403 ? "access-blocked" : "permanent-response"});
          if (!transient && response.status !== 403) brokenLinks.push({url:currentString,status:response.status});
          pages.push(item);
          continue;
        }
        if (!/text\/html|application\/xhtml\+xml/i.test(type)) {
          item.checks.push({id:"content",status:"warning",label:"HTML page",detail:"URL did not return HTML content."});
          pages.push(item);
          continue;
        }
        let html = await readHtml(response);
        const primaryHtml = html;
        const safeResponseHeaders: Record<string,string> = {};
        for (const name of ["content-type","server","cf-ray","cf-cache-status","cache-control","location","via","x-powered-by","date"]) {
          const value = response.headers.get(name);
          if (value) safeResponseHeaders[name] = value;
        }
        const challengePattern = /aes\\.js|__test\\s*=|[?&]i=1|document\\.cookie/i;
        const primaryChallengeSignal = html.length < 2000 && challengePattern.test(html);
        let fetchProfile = "desktop-browser-like";
        let fetchComparison: any = { primaryHtmlCharacters: html.length, primaryStatus: response.status, primaryHeaders: safeResponseHeaders, primaryRawPreview: html.slice(0,1000), primaryChallengeSignal };
        // Compare a conventional search crawler UA when the first raw HTML looks incomplete.
        // This is an HTTP comparison only; neither request executes client-side JavaScript.
        const primaryLooksIncomplete = html.length < 1500 || !/<title\b/i.test(html) ||
          (!/<(?:a|area)\b/i.test(html) && !/<h1\b/i.test(html));
        if (primaryLooksIncomplete && requestBudget.used < requestBudget.limit) {
          try {
            const alternate = await getPage(finalUrl, origin, requestBudget, "ZaintokCrawler/0.4");
            const alternateHtml = alternate.response.ok && /text\/html|application\/xhtml\+xml/i.test(alternate.response.headers.get("content-type") || "")
              ? await readHtml(alternate.response) : "";
            fetchComparison.alternateStatus = alternate.response.status;
            fetchComparison.alternateHtmlCharacters = alternateHtml.length;
            fetchComparison.alternateUserAgent = "ZaintokCrawler/0.4";
            fetchComparison.alternateRawPreview = alternateHtml.slice(0,1000);
            const alternateHeaders: Record<string,string> = {};
            for (const name of ["content-type","server","cf-ray","cf-cache-status","cache-control","location","via","x-powered-by","date"]) {
              const value = alternate.response.headers.get(name);
              if (value) alternateHeaders[name] = value;
            }
            fetchComparison.alternateHeaders = alternateHeaders;
            fetchComparison.alternateChallengeSignal = alternateHtml.length < 2000 && challengePattern.test(alternateHtml);
            const score = (value: string) => (/<title\b/i.test(value) ? 100 : 0) + (/<h1\b/i.test(value) ? 30 : 0) + ((value.match(/<(?:a|area)\b/gi) || []).length * 2) + Math.min(value.length, 10000) / 1000;
            if (score(alternateHtml) > score(html)) {
              html = alternateHtml;
              fetchProfile = "crawler-fallback";
            }
            fetchComparison.selectedProfile = fetchProfile;
          } catch (error) {
            fetchComparison.alternateError = error instanceof Error ? error.message : "Alternate request failed";
          }
        }
        const challengeDetected = fetchComparison.primaryChallengeSignal === true ||
          (fetchComparison.alternateChallengeSignal === true && fetchComparison.selectedProfile === "crawler-fallback");
        const rawHtmlIncomplete = html.length < 1000 && !/<title\b/i.test(html) &&
          !/<(?:a|area)\b/i.test(html) && !/<h1\b/i.test(html);
        if (isHomepageRequest) homepageDiagnostics.homepage = {
          requestedUrl:currentString,finalUrl:resolvedUrl,status:response.status,contentType:type,attempts,
          fetchProfile,fetchComparison,htmlCharacters:html.length,anchorTags:(html.match(/<(?:a|area)\b/gi)||[]).length,
          extractedInternalLinks:0,titleFound:false,h1Count:0,htmlLooksLikeChallenge:challengeDetected,
          challengeDetected,rawHtmlIncomplete,rawResponsePreview:html.slice(0,1000),responseHeaders:safeResponseHeaders
        };
        if (challengeDetected || rawHtmlIncomplete) {
          const label = challengeDetected ? "Bot challenge detected — results unverified" : "Crawl blocked or incomplete";
          const detail = challengeDetected
            ? "The short HTML response contains a known JavaScript challenge marker (aes.js, __test, document.cookie or ?i=1). Zaintok cannot execute this challenge, so page-level SEO checks were skipped."
            : "The server returned unusually small raw HTML with no detectable title, headings or links. The response is insufficient to verify page-level SEO; this is not a confirmed website SEO defect.";
          item.verification = "unverified";
          item.fetchLimitation = challengeDetected ? "bot-challenge" : "incomplete-response";
          item.checks.push({id:"fetch-limitation",status:"warning",label,detail,classification:"unverified"});
          pages.push(item);
          continue;
        }
        const title = textOf((html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)||[])[1] || "");
        const description = meta(html,"description");
        const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m=>textOf(m[1])).filter(Boolean);
        const h2s = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map(m=>textOf(m[1])).filter(Boolean);
        const links = extractLinks(html, finalUrl, origin);
        if (isHomepageRequest) homepageDiagnostics.homepage = {requestedUrl:currentString,finalUrl:resolvedUrl,status:response.status,contentType:type,attempts,fetchProfile,fetchComparison,htmlCharacters:html.length,anchorTags:(html.match(/<(?:a|area)\b/gi)||[]).length,extractedInternalLinks:links.length,titleFound:!!title,h1Count:h1s.length,htmlLooksLikeChallenge:challengeDetected || /cloudflare|captcha|security check|just a moment|access denied/i.test(html.slice(0,12000)),challengeDetected,rawHtmlIncomplete,rawResponsePreview:html.slice(0,1000),responseHeaders:safeResponseHeaders,likelyJavaScriptShell:html.length < 1500 && !title && (html.match(/<script\b/gi)||[]).length > 0};
        const canonicalTag = (html.match(/<link\b[^>]*>/gi) || []).find((tag:string) => /\brel\s*=\s*["'][^"']*canonical[^"']*["']/i.test(tag)) || "";
        const canonicalHref = canonicalTag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1] || "";
        const robotsMeta = meta(html,"robots");
        const googlebotMeta = meta(html,"googlebot");
        const xRobotsTag = response.headers.get("x-robots-tag") || "";
        const noindex = /\bnoindex\b/i.test(robotsMeta + " " + googlebotMeta + " " + xRobotsTag);
        const nofollow = /\bnofollow\b/i.test(robotsMeta + " " + googlebotMeta + " " + xRobotsTag);
        const images = [...html.matchAll(/<img\b[^>]*>/gi)].map(m=>m[0]);
        const missingAlt = images.filter(tag => !/\balt\s*=\s*["'][^"']*["']/i.test(tag) || tag.match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1].trim()==="").length;
        item.title = title;
        item.description = description;
        item.h1Count = h1s.length;
        item.h2Count = h2s.length;
        item.internalLinks = links.length;
        item.linkUrls = links;
        try { item.canonical = canonicalHref ? new URL(canonicalHref, finalUrl).toString() : ""; } catch { item.canonical = ""; }
        item.robots = {meta:robotsMeta,googlebot:googlebotMeta,xRobotsTag,noindex,nofollow};
        item.imageCount = images.length;
        item.imagesMissingAlt = missingAlt;
        const unverifiedRaw = html.length < 1500 && !title && h1s.length === 0;
        item.verification = unverifiedRaw ? "unverified" : "verified";
        item.checks.push({id:"title",status:!title?(unverifiedRaw?"warning":"error"):"pass",label:unverifiedRaw&&!title?"Title (unverified)":"Title",detail:!title?(unverifiedRaw?"Could not verify from incomplete raw HTML; not a confirmed SEO defect.":"Missing page title."):`Title found (${title.length} characters).`,classification:unverifiedRaw&&!title?"unverified":"confirmed"});
        item.checks.push({id:"description",status:!description?(unverifiedRaw?"warning":"error"):"pass",label:unverifiedRaw&&!description?"Meta description (unverified)":"Meta description",detail:!description?(unverifiedRaw?"Could not verify from incomplete raw HTML; not a confirmed SEO defect.":"Missing meta description."):`Description found (${description.length} characters).`,classification:unverifiedRaw&&!description?"unverified":"confirmed"});
        item.checks.push({id:"title-length",status:!title?(unverifiedRaw?"warning":"error"):title.length<30||title.length>60?"warning":"pass",label:"SEO title length",detail:!title&&unverifiedRaw?"Cannot assess title length until the title is verifiable.":`Title contains ${title.length} characters (recommended: about 30–60).`,classification:!title&&unverifiedRaw?"unverified":"confirmed"});
        item.checks.push({id:"description-length",status:unverifiedRaw?"warning":!description?"error":description.length<70||description.length>160?"warning":"pass",label:unverifiedRaw?"Meta description length (unverified)":"Meta description length",detail:unverifiedRaw?"Cannot assess description length until complete HTML is available.":!description?"Meta description is missing.":`Description contains ${description.length} characters (recommended: about 70–160).`,classification:unverifiedRaw?"unverified":"confirmed"});
        item.checks.push({id:"h1",status:h1s.length===0?(unverifiedRaw?"warning":"error"):h1s.length>1?"warning":"pass",label:unverifiedRaw&&h1s.length===0?"H1 heading (unverified)":"H1 heading",detail:h1s.length===0?(unverifiedRaw?"Could not verify from incomplete raw HTML; not a confirmed SEO defect.":"No H1 heading found."):`${h1s.length} H1 heading(s) found.`,classification:unverifiedRaw&&h1s.length===0?"unverified":"confirmed"});
        item.checks.push({id:"h2",status:unverifiedRaw?"warning":h2s.length===0?"warning":"pass",label:unverifiedRaw?"H2 headings (unverified)":"H2 headings",detail:unverifiedRaw?"Cannot verify heading structure from incomplete raw HTML.":`${h2s.length} H2 heading(s) found.`,classification:unverifiedRaw?"unverified":"confirmed"});
        let canonicalOrigin = "";
        try { if (item.canonical) canonicalOrigin = new URL(item.canonical).origin; } catch {}
        item.checks.push({id:"canonical",status:unverifiedRaw?"warning":!canonicalHref || !item.canonical || !canonicalOrigin || canonicalOrigin!==origin?"warning":"pass",label:unverifiedRaw?"Canonical URL (unverified)":"Canonical URL",detail:unverifiedRaw?"Cannot verify canonical URL from incomplete raw HTML.":!canonicalHref?"No canonical link tag found.":!item.canonical || !canonicalOrigin?"Canonical href is invalid.":canonicalOrigin!==origin?`Canonical points to a different origin: ${item.canonical}`:`Canonical URL: ${item.canonical}`,classification:unverifiedRaw?"unverified":"confirmed"});
        item.checks.push({id:"indexability",status:unverifiedRaw?"warning":noindex?"warning":"pass",label:unverifiedRaw?"Indexability directives (unverified)":"Indexability directives",detail:unverifiedRaw?"Cannot confirm page-level robots directives from incomplete raw HTML.":noindex?`A noindex directive was found. Meta robots: ${robotsMeta || "none"}; Googlebot: ${googlebotMeta || "none"}; X-Robots-Tag: ${xRobotsTag || "none"}`:"No noindex directive detected in meta robots or X-Robots-Tag.",classification:unverifiedRaw?"unverified":"confirmed"});
        item.checks.push({id:"image-alt",status:unverifiedRaw?"warning":missingAlt>0?"warning":"pass",label:unverifiedRaw?"Image ALT attributes (unverified)":"Image ALT attributes",detail:unverifiedRaw?"Cannot assess image ALT attributes from incomplete raw HTML.":`${missingAlt} of ${images.length} images have a missing or empty ALT attribute.`,classification:unverifiedRaw?"unverified":"confirmed"});
        item.checks.push({id:"https",status:finalUrl.protocol==="https:"?"pass":"warning",label:"HTTPS",detail:finalUrl.protocol==="https:"?"Page uses HTTPS.":"Page uses HTTP."});
        pages.push(item);
        for (const link of links) {
          if (!queued.has(link) && !visited.has(link) && queued.size < 5000) { queued.add(link); queue.push(link); discovered++; }
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : "Could not fetch this page.";
        if (message === "CRAWL_REQUEST_BUDGET_REACHED") {
          budgetReached = true;
          visited.delete(currentString);
          break;
        }
        const temporary = message.startsWith("Temporary fetch failure");
        pages.push({url:currentString,finalUrl:currentString,status:0,title:"",description:"",h1Count:0,internalLinks:0,checks:[{id:temporary ? "fetch-transient" : "fetch",status:temporary ? "warning" : "error",label:temporary ? "Temporary fetch failure" : "Page fetch",detail:message,classification:temporary ? "temporary" : "fetch-error"}]});
        if (!temporary) brokenLinks.push({url:currentString,status:0});
      }
    }
    const crawledUrlSet = new Set(pages.map((page:any)=>page.url));
    const canonicalIssues:any[] = [];
    for (const page of pages) {
      if (!page.canonical) continue;
      let canonicalUrl = "";
      try {
        const parsed = validateUrl(page.canonical);
        parsed.hash = "";
        if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) parsed.pathname = parsed.pathname.slice(0,-1);
        canonicalUrl = parsed.toString();
      } catch {}
      if (!canonicalUrl) {
        page.checks.push({id:"canonical-invalid",status:"warning",label:"Canonical URL validity",detail:"The canonical href is not a valid public HTTP/HTTPS URL."});
        canonicalIssues.push({url:page.url,canonical:page.canonical,issue:"Invalid canonical URL"});
      } else if (new URL(canonicalUrl).origin !== origin) {
        canonicalIssues.push({url:page.url,canonical:canonicalUrl,issue:"Cross-origin canonical"});
      } else if (canonicalUrl !== page.url) {
        canonicalIssues.push({url:page.url,canonical:canonicalUrl,issue:crawledUrlSet.has(canonicalUrl)?"Canonical points to another crawled page":"Canonical target was not crawled"});
      }
    }
    const sitemapSet = new Set(sitemapEntries);
    const crawledSet = new Set(pages.map((page:any)=>page.url));
    const missingFromSitemap = pages.filter((page:any)=>page.status>=200 && page.status<400 && !sitemapSet.has(page.url)).map((page:any)=>({url:page.url,title:page.title || page.url}));
    const sitemapNotCrawled = [...sitemapSet].filter(url=>!crawledSet.has(url)).slice(0,100).map(url=>({url}));
    const indexability = {
      robotsTxt:{url:robotsUrl.toString(),status:robotsStatus,found:robotsStatus>=200 && robotsStatus<300,sitemapDirectives:sitemapCandidates.size-1},
      sitemap:{found:sitemapEntries.length>0,urlCount:sitemapEntries.length,filesChecked:sitemapSeen.size,errors:sitemapErrors,diagnostics:sitemapDiagnostics},
      diagnostics:homepageDiagnostics,
      crawledPagesMissingFromSitemap:missingFromSitemap,
      sitemapUrlsNotCrawled:sitemapNotCrawled,
      pagesWithNoindex:pages.filter((page:any)=>page.robots?.noindex).map((page:any)=>({url:page.url,robots:page.robots})),
      pagesWithNofollow:pages.filter((page:any)=>page.robots?.nofollow).map((page:any)=>({url:page.url,robots:page.robots})),
      canonicalIssues
    };
    const titleGroups = new Map<string, any[]>();
    const descriptionGroups = new Map<string, any[]>();
    for (const page of pages) {
      if (page.title) titleGroups.set(page.title.trim().toLowerCase(), [...(titleGroups.get(page.title.trim().toLowerCase())||[]), page]);
      if (page.description) descriptionGroups.set(page.description.trim().toLowerCase(), [...(descriptionGroups.get(page.description.trim().toLowerCase())||[]), page]);
    }
    for (const group of titleGroups.values()) if (group.length > 1) for (const page of group) page.checks.push({id:"duplicate-title",status:"warning",label:"Duplicate SEO title",detail:`This title is shared by ${group.length} crawled pages.`});
    for (const group of descriptionGroups.values()) if (group.length > 1) for (const page of group) page.checks.push({id:"duplicate-description",status:"warning",label:"Duplicate meta description",detail:`This description is shared by ${group.length} crawled pages.`});
    const statusByUrl = new Map<string, number>();
    for (const page of pages) {
      statusByUrl.set(page.url, page.status);
      if (page.requestedUrl) statusByUrl.set(page.requestedUrl, page.status);
    }
    const inboundCounts = new Map<string, number>();
    const uniqueInternalTargets = new Set<string>();
    const linkAnalysisPages = pages.map((page:any) => {
      const links:string[] = page.linkUrls || [];
      const broken = links.filter((link:string) => statusByUrl.has(link) && (statusByUrl.get(link) as number) >= 400);
      const unresolved = links.filter((link:string) => !statusByUrl.has(link) || statusByUrl.get(link) === 0);
      for (const link of links) {
        uniqueInternalTargets.add(link);
        if (statusByUrl.has(link) && (statusByUrl.get(link) as number) < 400) inboundCounts.set(link, (inboundCounts.get(link) || 0) + 1);
      }
      page.outboundInternalLinks = links.length;
      page.brokenInternalLinks = broken.length;
      page.unresolvedInternalLinks = unresolved.length;
      if (broken.length) page.checks.push({id:"broken-internal",status:"error",label:"Broken internal links",detail:`${broken.length} linked internal page(s) returned an HTTP error.`});
      return {url:page.url,title:page.title || page.url,outbound:links.length,broken:broken.length,unresolved:unresolved.length};
    });
    for (const page of pages) {
      page.inboundInternalLinks = inboundCounts.get(page.url) || inboundCounts.get(page.requestedUrl) || 0;
      delete page.linkUrls;
    }
    const homepage = pages.find((page:any) => {
      try { return new URL(page.url).pathname === "/"; } catch { return false; }
    }) || pages[0];
    const orphanPages = pages.filter((page:any) => page !== homepage && page.status >= 200 && page.status < 400 && (page.inboundInternalLinks || 0) === 0);
    const pagesWithoutOutgoing = pages.filter((page:any) => page.status >= 200 && page.status < 400 && (page.outboundInternalLinks || 0) === 0);
    const linkAnalysis = {
      totalInternalLinks:linkAnalysisPages.reduce((sum:any,page:any)=>sum+page.outbound,0),
      uniqueTargets:uniqueInternalTargets.size,
      confirmedBrokenLinks:linkAnalysisPages.reduce((sum:any,page:any)=>sum+page.broken,0),
      unresolvedLinks:linkAnalysisPages.reduce((sum:any,page:any)=>sum+page.unresolved,0),
      orphanPages:orphanPages.map((page:any)=>({url:page.url,title:page.title || page.url,inbound:0})),
      pagesWithoutOutgoing:pagesWithoutOutgoing.map((page:any)=>({url:page.url,title:page.title || page.url})),
      topLinkedPages:pages.map((page:any)=>({url:page.url,title:page.title || page.url,inbound:page.inboundInternalLinks || 0})).filter((page:any)=>page.inbound>0).sort((a:any,b:any)=>b.inbound-a.inbound).slice(0,5)
    };
    const allChecks = pages.flatMap(p=>p.checks || []);
    const homepageQuality = homepageDiagnostics.homepage;
    const crawlQualityWarnings:string[] = [];
    if (!homepageQuality || homepageQuality.status < 200 || homepageQuality.status >= 300) crawlQualityWarnings.push("Homepage did not return a successful response.");
    if (homepageQuality && !/text\/html|application\/xhtml\+xml/i.test(homepageQuality.contentType || "")) crawlQualityWarnings.push("Homepage response was not HTML.");
    if (homepageQuality?.challengeDetected) crawlQualityWarnings.push("Bot challenge detected, results unverified. Page-level SEO checks were skipped.");
    else if (homepageQuality?.rawHtmlIncomplete) crawlQualityWarnings.push("Crawl blocked or incomplete. Page-level SEO checks were skipped because the raw HTML response was insufficient.");
    if (homepageQuality && homepageQuality.htmlCharacters < 500) crawlQualityWarnings.push("Homepage HTML response is unusually small.");
    if (homepageQuality?.likelyJavaScriptShell) crawlQualityWarnings.push("Homepage raw HTML is incomplete. Page-level SEO findings are unverified, not confirmed errors.");
    if (homepageQuality && homepageQuality.htmlCharacters < 1500 && !homepageQuality.titleFound && homepageQuality.h1Count === 0) crawlQualityWarnings.push("The fetched homepage has no detectable title or H1 in raw HTML. Confirm the public, logged-out source before treating missing metadata as a verified SEO defect.");
    if (homepageQuality && homepageQuality.anchorTags > 0 && homepageQuality.extractedInternalLinks === 0) crawlQualityWarnings.push("HTML contains anchor tags but no same-origin links were extracted.");
    if (homepageQuality && homepageQuality.extractedInternalLinks === 0 && sitemapEntries.length === 0) crawlQualityWarnings.push("No internal links or sitemap URLs were discovered; site coverage cannot be confirmed.");
    if (pages.length === 1 && discovered === 0 && (homepageQuality?.extractedInternalLinks || 0) === 0 && sitemapEntries.length === 0) crawlQualityWarnings.push("Only the homepage was crawled. Treat page-level SEO findings as provisional.");
    const crawlQuality = {
      reliable: crawlQualityWarnings.length === 0,
      status: crawlQualityWarnings.length === 0 ? "reliable" : "needs-review",
      warnings: [...new Set(crawlQualityWarnings)],
      homepage: homepageQuality || null,
      pagesDiscovered: discovered + 1,
      pagesCrawled: pages.length,
      sitemapUrls: sitemapEntries.length
    };
    const summary = {
      pagesCrawled:pages.length,
      pagesDiscovered:discovered + 1,
      passed:allChecks.filter(c=>c.status==="pass").length,
      warnings:allChecks.filter(c=>c.status==="warning").length,
      errors:allChecks.filter(c=>c.status==="error").length,
      brokenPages:brokenLinks.length,
      totalChecks:allChecks.length
    };
    const hasMore = queue.length > 0 || budgetReached;
    return Response.json({url:origin,scannedAt:new Date().toISOString(),limit,summary,pages,brokenLinks,linkAnalysis,indexability,crawlQuality,hasMore,budgetReached,requestBudget:{used:requestBudget.used,limit:requestBudget.limit},note:"Crawls the public website from its homepage, same-origin HTML links and sitemap URLs discovered in robots.txt or the default sitemap. Each run is capped by both the 50-page limit and a safe outbound-request budget to avoid Cloudflare Worker subrequest failures. If the request budget is reached, the crawl stops safely and reports whether undiscovered work remained; a later run starts a fresh crawl. This is a technical audit, not a ranking prediction."},{headers:{"Cache-Control":"no-store"}});
  } catch(e) {
    return Response.json({error:e instanceof Error?e.message:"Crawler failed."},{status:400});
  }
};
