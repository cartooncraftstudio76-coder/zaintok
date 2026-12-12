import { buildRepairPack } from "../_lib/repair-pack";
import { getSessionUser, recordCrawlUsage, saveCrawlHistory, type SaasEnv, type UserRecord } from "../_lib/auth";

type PagesContext = { request: Request; env?: SaasEnv };

const MAX_PAGES = 50;
const MAX_HTML_BYTES = 1_000_000;
const MAX_SITEMAP_URLS = 1000;
const TIMEOUT_MS = 10_000;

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
export function validateUrl(value: string): URL {
  const u = new URL(value);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || blockedHost(u.hostname)) {
    throw new Error("Only public HTTP/HTTPS website URLs are allowed.");
  }
  return u;
}
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const MAX_FETCH_ATTEMPTS = 3;

export async function getPage(start: URL, origin: string) {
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
        response = await fetch(current.toString(), {
          redirect: "manual", signal: controller.signal,
          headers: { "User-Agent": "ZaintokCrawler/0.2", "Accept": "text/html,application/xhtml+xml,*/*;q=0.4" }
        });
        lastError = null;
      } catch (error) {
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
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'\s]+)["']/gi)) {
    try {
      const u = new URL(decode(m[1]), base);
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
async function getAuditResource(start: URL, origin: string) {
  let current = new URL(start);
  for (let hop = 0; hop <= 3; hop++) {
    validateUrl(current.toString());
    if (current.origin !== origin) throw new Error("Audit resource redirect left the website origin.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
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
export async function readHtmlCapped(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) return { html: "", bytes: 0, truncated: false };
  const decoder = new TextDecoder();
  let result = "", bytes = 0, truncated = false;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) { truncated = true; await reader.cancel(); break; }
    result += decoder.decode(value,{stream:true});
  }
  return { html: truncated ? result : result + decoder.decode(), bytes, truncated };
}
async function readHtml(response: Response) {
  return (await readHtmlCapped(response, MAX_HTML_BYTES)).html;
}

export function detectHostingChallenge(html: string, headers: Headers) {
  const sample = html.slice(0, 20_000).toLowerCase();
  const signals = [
    /<script[^>]+src=["'][^"']*\/aes\.js/i.test(sample) && /document\.cookie/i.test(sample),
    /__test=/.test(sample) && /location\.href|window\.location/i.test(sample),
    /checking your browser|just a moment\.\.\.|attention required|security check|verify you are human/i.test(sample),
    /cf-challenge|cf-browser-verification|challenge-platform/i.test(sample),
    /captcha|robot check|automated requests/i.test(sample)
  ];
  const matched = signals.filter(Boolean).length;
  const server = (headers.get("server") || "").toLowerCase();
  const challenge = matched > 0;
  return {
    detected: challenge,
    reason: challenge ? "Hosting/security challenge HTML was returned instead of the expected page." : "",
    signalsMatched: matched,
    server
  };
}

function safeEvidenceSnippet(html: string) {
  return html.slice(0, 1000)
    .replace(/(document\.cookie\s*=\s*["'][^"']*["'])/gi, "document.cookie=[REDACTED]")
    .replace(/(__test=)[^;"'\s]+/gi, "$1[REDACTED]");
}

// ---- GEO/AEO + extended SEO extraction (transparent, evidence-based) ----
const AI_CRAWLERS = ["GPTBot","OAI-SearchBot","ChatGPT-User","ClaudeBot","Claude-Web","PerplexityBot","Google-Extended","CCBot","Bytespider"];
function attrOf(tag:string,name:string){
  const m=tag.match(new RegExp("\\b"+name+"\\s*=\\s*[\"']([^\"']*)[\"']","i"))||tag.match(new RegExp("\\b"+name+"\\s*=\\s*([^\\s\"'/>]+)","i"));
  return m?decode(m[1].trim()):"";
}
function metaBy(html:string,attrName:string,key:string){
  for(const tag of html.match(/<meta\b[^>]*>/gi)||[]){
    if(attrOf(tag,attrName).toLowerCase()===key.toLowerCase()) return attrOf(tag,"content");
  }
  return "";
}
function collectJsonLd(html:string){
  const types=new Set<string>();let invalid=0,blocks=0;let author="",datePublished="",dateModified="";
  const walk=(node:any,depth:number)=>{
    if(!node||typeof node!=="object"||depth>6)return;
    if(Array.isArray(node)){for(const n of node.slice(0,50))walk(n,depth+1);return;}
    const t=node["@type"];
    if(typeof t==="string")types.add(t);
    if(Array.isArray(t))for(const x of t)if(typeof x==="string")types.add(x);
    const a=node.author;
    if(!author&&a){author=typeof a==="string"?a:(a.name||(Array.isArray(a)?(a[0]?.name||""):""))||"";}
    if(!datePublished&&typeof node.datePublished==="string")datePublished=node.datePublished;
    if(!dateModified&&typeof node.dateModified==="string")dateModified=node.dateModified;
    for(const k of ["@graph","mainEntity","itemListElement","hasPart"])if(node[k])walk(node[k],depth+1);
  };
  for(const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
    blocks++;
    try{walk(JSON.parse(m[1].trim()),0);}catch{invalid++;}
  }
  return {types:[...types].slice(0,30),blocks,invalid,author:String(author).slice(0,120),datePublished:datePublished.slice(0,40),dateModified:dateModified.slice(0,40)};
}
function visibleText(html:string){
  const body=(html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)||[])[1]||html;
  return textOf(body.replace(/<script\b[\s\S]*?<\/script>/gi," ").replace(/<style\b[\s\S]*?<\/style>/gi," ").replace(/<noscript\b[\s\S]*?<\/noscript>/gi," "));
}
function extractGeoSignals(html:string,finalUrl:URL,origin:string){
  const lang=attrOf((html.match(/<html\b[^>]*>/i)||[""])[0],"lang");
  const viewport=metaBy(html,"name","viewport");
  const og={title:metaBy(html,"property","og:title"),description:metaBy(html,"property","og:description"),image:metaBy(html,"property","og:image"),type:metaBy(html,"property","og:type"),url:metaBy(html,"property","og:url")};
  const twitter={card:metaBy(html,"name","twitter:card"),title:metaBy(html,"name","twitter:title"),description:metaBy(html,"name","twitter:description"),image:metaBy(html,"name","twitter:image")};
  const jsonLd=collectJsonLd(html);
  const microdata=/\bitemscope\b/i.test(html),rdfa=/\btypeof\s*=/i.test(html);
  const headingCounts:Record<string,number>={};const headingTexts:string[]=[];
  for(let lvl=1;lvl<=6;lvl++){
    const hs=[...html.matchAll(new RegExp("<h"+lvl+"\\b[^>]*>([\\s\\S]*?)</h"+lvl+">","gi"))].map(m=>textOf(m[1])).filter(Boolean);
    headingCounts["h"+lvl]=hs.length;headingTexts.push(...hs);
  }
  const questionHeadings=headingTexts.filter(h=>/\?\s*$/.test(h)||/^(how|what|why|when|where|which|who|can|does|do|is|are|should)\b/i.test(h)).slice(0,10);
  const text=visibleText(html);
  const wordCount=text?text.split(/\s+/).filter(Boolean).length:0;
  const faqSchema=jsonLd.types.some(t=>/FAQPage|QAPage/i.test(t));
  const faqContent=faqSchema||/frequently asked questions|\bFAQs?\b/i.test(text.slice(0,20000))||questionHeadings.length>=2;
  const externalDomains=new Map<string,number>();let externalLinks=0;
  for(const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'\s]+)["']/gi)){
    try{const u=new URL(decode(m[1]),finalUrl);if(u.origin!==origin&&["http:","https:"].includes(u.protocol)){externalLinks++;externalDomains.set(u.hostname,(externalDomains.get(u.hostname)||0)+1);}}catch{}
  }
  const author=(metaBy(html,"name","author")||metaBy(html,"property","article:author")||jsonLd.author).slice(0,120);
  const datePublished=(metaBy(html,"property","article:published_time")||jsonLd.datePublished).slice(0,40);
  const dateModified=(metaBy(html,"property","article:modified_time")||jsonLd.dateModified).slice(0,40);
  return {
    lang,viewport:!!viewport,openGraph:og,twitter,
    structuredData:{jsonLdTypes:jsonLd.types,jsonLdBlocks:jsonLd.blocks,invalidJsonLd:jsonLd.invalid,microdata,rdfa},
    author,datePublished,dateModified,wordCount,headingCounts,
    questionHeadings,faqSchema,faqContent,
    listCount:(html.match(/<(ul|ol)\b/gi)||[]).length,tableCount:(html.match(/<table\b/gi)||[]).length,
    externalLinks,citationDomains:[...externalDomains.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20).map(([domain,count])=>({domain,count}))
  };
}
function parseAiCrawlerRules(robotsText:string){
  type Group={agents:string[];rules:{type:string;path:string}[]};
  const groups:Group[]=[];let current:Group|null=null;let sawRule=false;
  for(const rawLine of robotsText.split(/\r?\n/)){
    const line=rawLine.replace(/#.*$/,"").trim();if(!line)continue;
    const idx=line.indexOf(":");if(idx<0)continue;
    const field=line.slice(0,idx).trim().toLowerCase(),value=line.slice(idx+1).trim();
    if(field==="user-agent"){
      if(!current||sawRule){current={agents:[],rules:[]};groups.push(current);sawRule=false;}
      current.agents.push(value.toLowerCase());
    }else if((field==="disallow"||field==="allow")&&current){
      sawRule=true;current.rules.push({type:field,path:value});
    }
  }
  return AI_CRAWLERS.map(bot=>{
    const name=bot.toLowerCase();
    const specific=groups.filter(g=>g.agents.includes(name));
    const star=groups.filter(g=>g.agents.includes("*"));
    const applicable=specific.length?specific:star;
    if(!applicable.length)return{bot,status:"unspecified",via:"no matching robots.txt group"};
    const rules=applicable.flatMap(g=>g.rules);
    const blockedAll=rules.some(r=>r.type==="disallow"&&r.path==="/");
    const allowedRoot=rules.some(r=>r.type==="allow"&&(r.path==="/"||r.path==="/$"));
    return{bot,status:blockedAll&&!allowedRoot?"blocked":"allowed",via:specific.length?"specific user-agent group":"* user-agent group"};
  });
}
function validateLlmsTxt(status:number,contentTypeHeader:string,text:string){
  const contentType=(contentTypeHeader||"").split(";")[0].trim().toLowerCase();
  const trimmed=text.trim();
  const sample=trimmed.slice(0,10_000);
  const htmlLike=/^<!doctype\s+html\b/i.test(sample)||/^<html\b/i.test(sample)||/<head\b[^>]*>/i.test(sample)||/<body\b[^>]*>/i.test(sample)||/<title\b[^>]*>/i.test(sample);
  const htmlContentType=contentType==="text/html"||contentType==="application/xhtml+xml";
  const plainContentType=["text/plain","text/markdown","text/x-markdown","application/octet-stream",""].includes(contentType);
  const markdownLike=/^#{1,6}\s+\S/m.test(sample)||/^>\s+\S/m.test(sample)||/\[[^\]]+\]\(https?:\/\/[^)]+\)/.test(sample)||/^[-*]\s+\S/m.test(sample);
  const reasonableSize=trimmed.length>=10&&text.length<=1_000_000;
  const valid=status===200&&reasonableSize&&!htmlLike&&!htmlContentType&&plainContentType&&(contentType!==""||markdownLike);
  let note="llms.txt is an optional, experimental convention. Its presence does not guarantee AI citation or ranking.";
  if(status===200&&(htmlLike||htmlContentType))note="/llms.txt returned HTML instead of plain-text/markdown, likely an SPA/homepage fallback, so it is not counted as a valid llms.txt. "+note;
  else if(status===200&&!valid)note="/llms.txt returned HTTP 200 but the content was not recognised as valid plain-text/markdown llms.txt, so it is not credited. "+note;
  else if(valid)note="Valid plain-text/markdown llms.txt found. "+note;
  return{found:valid,valid,contentType,characters:text.length,note};
}
// Score weights (documented, transparent): each score is out of 100.
// SEO: title 15, description 15, H1 10, canonical 10, indexable 10, HTTPS 5,
//      lang 5, viewport 5, Open Graph 5, image ALT 5, outbound internal 5, inbound internal 5.
// GEO: structured data 15, entity/org schema 10, relevant schema 10, author/date 10,
//      citations 10, content depth 10, question/answer headings 10, OG/social 10,
//      lang/viewport 5, AI crawler access 5, llms.txt 5.
// AEO: question headings 20, FAQ content/schema 20, answer schema 15, content depth 15,
//      structured data 10, author/date 10, lists/tables 5, citations 5.
const ENTITY_TYPES=["Organization","LocalBusiness","Person","WebSite","Brand"];
const RELEVANT_TYPES=["Article","BlogPosting","NewsArticle","Product","FAQPage","QAPage","HowTo","Recipe","Event","Course","SoftwareApplication","WebPage","BreadcrumbList","Review","AggregateRating"];
const ANSWER_TYPES=["FAQPage","QAPage","HowTo"];
function depthPoints(words:number,max:number){return words>=600?max:words>=300?max/2:words>=150?max/4:0;}
function pageScores(page:any,aiAccessRatio:number,llmsValid:boolean){
  const g=page.geo||{};const types:string[]=g.structuredData?.jsonLdTypes||[];
  const has=(list:string[])=>types.some(t=>list.some(x=>t.toLowerCase()===x.toLowerCase()));
  const ogCount=Object.values(g.openGraph||{}).filter(Boolean).length;
  const socialCount=ogCount+Object.values(g.twitter||{}).filter(Boolean).length;
  const authorDate=(g.author?0.5:0)+((g.datePublished||g.dateModified)?0.5:0);
  const citations=g.externalLinks>=3?1:g.externalLinks>=1?0.5:0;
  const seo=Math.round(
    (page.title?15:0)+(page.description?15:0)+(page.h1Count===1?10:page.h1Count>1?5:0)+
    (page.canonical?10:0)+(!page.robots?.noindex?10:0)+(String(page.url).startsWith("https:")?5:0)+
    (g.lang?5:0)+(g.viewport?5:0)+(ogCount>=3?5:ogCount>0?2.5:0)+
    ((page.imagesMissingAlt||0)===0?5:2.5)+((page.outboundInternalLinks||0)>0?5:0)+((page.inboundInternalLinks||0)>0?5:2.5));
  const geo=Math.round(
    (types.length?15:0)+(has(ENTITY_TYPES)?10:0)+(has(RELEVANT_TYPES)?10:0)+authorDate*10+
    citations*10+depthPoints(g.wordCount||0,10)+((g.questionHeadings?.length||0)>=1?10:0)+
    (socialCount>=5?10:socialCount>0?5:0)+((g.lang?2.5:0)+(g.viewport?2.5:0))+
    aiAccessRatio*5+(llmsValid?5:0));
  const aeo=Math.round(
    ((g.questionHeadings?.length||0)>=2?20:(g.questionHeadings?.length||0)===1?10:0)+
    (g.faqContent?20:0)+(has(ANSWER_TYPES)?15:0)+depthPoints(g.wordCount||0,15)+
    (types.length?10:0)+authorDate*10+(((g.listCount||0)+(g.tableCount||0))>0?5:0)+citations*5);
  const gaps:string[]=[];
  if(!types.length)gaps.push("No JSON-LD structured data");
  if(!has(ENTITY_TYPES))gaps.push("No Organization/Person entity schema");
  if(!g.faqContent)gaps.push("No FAQ / question-answer content detected");
  if(!(g.questionHeadings?.length))gaps.push("No question-style headings");
  if((g.wordCount||0)<300)gaps.push("Thin visible content ("+(g.wordCount||0)+" words)");
  if(!g.author&&!g.datePublished&&!g.dateModified)gaps.push("No author/date signals");
  if(!g.externalLinks)gaps.push("No outbound citation links");
  if(ogCount<3)gaps.push("Incomplete Open Graph tags");
  if(!g.lang)gaps.push("Missing html lang");
  if(!g.viewport)gaps.push("Missing viewport meta");
  return{seo,geo,aeo,gaps:gaps.slice(0,8)};
}

export const onRequestPost = async ({request, env}: PagesContext) => {
  // SaaS usage: signed-in dashboard crawls count against the plan limit.
  // Anonymous API crawls remain allowed in Phase 1 (documented in README);
  // the dashboard UI requires sign-in before starting a crawl.
  let signedInUser: UserRecord | null = null;
  if (env?.WP_REPAIR_QUEUE && request.headers.get("Cookie")?.includes("zaintok_session=")) {
    const user = await getSessionUser(request, env);
    if (user) {
      signedInUser = user;
      const limitError = await recordCrawlUsage(env.WP_REPAIR_QUEUE, user);
      if (limitError) return Response.json({error: limitError},{status:429});
    }
  }
  try {
    const body = await request.json() as {url?: string; maxPages?: number};
    if (typeof body.url !== "string" || body.url.length > 2048) return Response.json({error:"Enter a valid website URL."},{status:400});
    const start = validateUrl(body.url.trim());
    const origin = start.origin;
    const limit = Math.min(MAX_PAGES, Math.max(1, Math.floor(Number(body.maxPages) || MAX_PAGES)));
    start.hash = ""; start.search = "";
    const queue = [start.toString()];
    const queued = new Set(queue);
    const visited = new Set<string>();
    const processedFinalUrls = new Set<string>();
    const pages: any[] = [];
    const brokenLinks: any[] = [];
    let discovered = 0;

    while (queue.length && pages.length < limit) {
      const currentString = queue.shift()!;
      if (visited.has(currentString)) continue;
      visited.add(currentString);
      let pageUrl: URL;
      try { pageUrl = validateUrl(currentString); } catch { continue; }
      if (pageUrl.origin !== origin) continue;

      try {
        const {response, finalUrl, attempts} = await getPage(pageUrl, origin);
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
        // Capture the response body and headers before deciding whether it is HTML.
        // Some hosting challenges return HTTP 200 with a non-HTML content type.
        const html = await readHtml(response);
        const challenge = detectHostingChallenge(html, response.headers);
        const responseHeaders = {
          contentType: type,
          server: response.headers.get("server") || "",
          poweredBy: response.headers.get("x-powered-by") || "",
          cacheStatus: response.headers.get("cf-cache-status") || "",
          contentLength: response.headers.get("content-length") || ""
        };
        item.fetchEvidence = {
          status: response.status,
          finalUrl: resolvedUrl,
          responseHeaders,
          responseCharacters: html.length,
          rawSnippet: safeEvidenceSnippet(html),
          challengeDetected: challenge.detected,
          challengeReason: challenge.reason,
          challengeSignalsMatched: challenge.signalsMatched,
          server: challenge.server
        };
        if (challenge.detected) {
          item.checks.push({
            id: "hosting-challenge",
            status: "warning",
            label: "Hosting challenge detected",
            detail: "The server returned a security/interstitial page, not the expected website content. SEO checks were skipped to avoid false findings.",
            classification: "challenge",
            evidence: item.fetchEvidence
          });
          pages.push(item);
          continue;
        }
        if (!/text\/html|application\/xhtml\+xml/i.test(type)) {
          item.checks.push({id:"content",status:"warning",label:"HTML page",detail:"URL did not return HTML content. The response evidence is shown above."});
          pages.push(item);
          continue;
        }
        const title = textOf((html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)||[])[1] || "");
        const description = meta(html,"description");
        const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m=>textOf(m[1])).filter(Boolean);
        const h2s = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map(m=>textOf(m[1])).filter(Boolean);
        const links = extractLinks(html, finalUrl, origin);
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
        item.checks.push({id:"title",status:!title?"error":title.length<10||title.length>60?"warning":"pass",label:"Title",detail:!title?"Missing page title.":`Title found (${title.length} characters).`});
        item.checks.push({id:"description",status:!description?"error":description.length<70||description.length>160?"warning":"pass",label:"Meta description",detail:!description?"Missing meta description.":`Description found (${description.length} characters).`});
        item.checks.push({id:"title-length",status:!title?"error":title.length<30||title.length>60?"warning":"pass",label:"SEO title length",detail:`Title contains ${title.length} characters (recommended: about 30–60).`});
        item.checks.push({id:"description-length",status:!description?"error":description.length<70||description.length>160?"warning":"pass",label:"Meta description length",detail:`Description contains ${description.length} characters (recommended: about 70–160).`});
        item.checks.push({id:"h1",status:h1s.length===0?"error":h1s.length>1?"warning":"pass",label:"H1 heading",detail:h1s.length===0?"No H1 heading found.":`${h1s.length} H1 heading(s) found.`});
        item.checks.push({id:"h2",status:h2s.length===0?"warning":"pass",label:"H2 headings",detail:`${h2s.length} H2 heading(s) found.`});
        let canonicalOrigin = "";
        try { if (item.canonical) canonicalOrigin = new URL(item.canonical).origin; } catch {}
        item.checks.push({id:"canonical",status:!canonicalHref || !item.canonical || !canonicalOrigin || canonicalOrigin!==origin?"warning":"pass",label:"Canonical URL",detail:!canonicalHref?"No canonical link tag found.":!item.canonical || !canonicalOrigin?"Canonical href is invalid.":canonicalOrigin!==origin?`Canonical points to a different origin: ${item.canonical}`:`Canonical URL: ${item.canonical}`});
        item.checks.push({id:"indexability",status:noindex?"warning":"pass",label:"Indexability directives",detail:noindex?`A noindex directive was found. Meta robots: ${robotsMeta || "none"}; Googlebot: ${googlebotMeta || "none"}; X-Robots-Tag: ${xRobotsTag || "none"}`:"No noindex directive detected in meta robots or X-Robots-Tag."});
        item.checks.push({id:"image-alt",status:missingAlt>0?"warning":"pass",label:"Image ALT attributes",detail:`${missingAlt} of ${images.length} images have a missing or empty ALT attribute.`});
        item.checks.push({id:"https",status:finalUrl.protocol==="https:"?"pass":"warning",label:"HTTPS",detail:finalUrl.protocol==="https:"?"Page uses HTTPS.":"Page uses HTTP."});
        const geo=extractGeoSignals(html,finalUrl,origin);
        item.geo=geo;item.parsedContent=true;
        const ogPresent=Object.values(geo.openGraph).filter(Boolean).length;
        const twPresent=Object.values(geo.twitter).filter(Boolean).length;
        item.checks.push({id:"lang",status:geo.lang?"pass":"warning",label:"HTML language",detail:geo.lang?`html lang="${geo.lang}"`:"No lang attribute on the <html> element."});
        item.checks.push({id:"viewport",status:geo.viewport?"pass":"warning",label:"Viewport meta",detail:geo.viewport?"Viewport meta tag found.":"No viewport meta tag found (mobile rendering signal)."});
        item.checks.push({id:"open-graph",status:ogPresent>=3?"pass":"warning",label:"Open Graph tags",detail:`${ogPresent} of 5 Open Graph fields found (title, description, image, type, url).`});
        item.checks.push({id:"twitter-card",status:twPresent>=2?"pass":"warning",label:"Twitter/X card tags",detail:`${twPresent} of 4 Twitter card fields found.`});
        item.checks.push({id:"structured-data",status:geo.structuredData.invalidJsonLd>0?"warning":geo.structuredData.jsonLdTypes.length?"pass":"warning",label:"Structured data (JSON-LD)",detail:geo.structuredData.invalidJsonLd>0?`${geo.structuredData.invalidJsonLd} JSON-LD block(s) could not be parsed.`+ (geo.structuredData.jsonLdTypes.length?` Types found: ${geo.structuredData.jsonLdTypes.join(", ")}`:""):geo.structuredData.jsonLdTypes.length?`Schema types: ${geo.structuredData.jsonLdTypes.join(", ")}`:"No JSON-LD structured data found."});
        pages.push(item);
        for (const link of links) {
          if (!queued.has(link) && !visited.has(link) && queued.size < 5000) { queued.add(link); queue.push(link); discovered++; }
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : "Could not fetch this page.";
        const temporary = message.startsWith("Temporary fetch failure");
        pages.push({url:currentString,finalUrl:currentString,status:0,title:"",description:"",h1Count:0,internalLinks:0,checks:[{id:temporary ? "fetch-transient" : "fetch",status:temporary ? "warning" : "error",label:temporary ? "Temporary fetch failure" : "Page fetch",detail:message,classification:temporary ? "temporary" : "fetch-error"}]});
        if (!temporary) brokenLinks.push({url:currentString,status:0});
      }
    }
    const robotsUrl = new URL("/robots.txt", start);
    let robotsText = "";
    let robotsStatus = 0;
    try {
      const {response,text} = await getAuditResource(robotsUrl, origin);
      robotsStatus = response.status;
      if (response.ok) robotsText = text.slice(0, 250_000);
    } catch {}
    const aiCrawlers=parseAiCrawlerRules(robotsText);
    let llmsTxt:any={url:new URL("/llms.txt",start).toString(),status:0,found:false,valid:false,contentType:"",characters:0,note:"llms.txt is an optional, experimental convention. Its presence does not guarantee AI citation or ranking."};
    try{
      const {response,text}=await getAuditResource(new URL("/llms.txt",start),origin);
      llmsTxt={...llmsTxt,status:response.status,...validateLlmsTxt(response.status,response.headers.get("content-type")||"",text)};
    }catch{}
    const sitemapCandidates = new Set<string>([new URL("/sitemap.xml", start).toString()]);
    for (const match of robotsText.matchAll(/^\s*Sitemap:\s*(\S+)/gim)) {
      try {
        const sitemap = validateUrl(new URL(match[1], start).toString());
        if (sitemap.origin === origin) sitemapCandidates.add(sitemap.toString());
      } catch {}
    }
    const sitemapEntries:string[] = [];
    const sitemapSeen = new Set<string>();
    const sitemapErrors:string[] = [];
    const sitemapQueue = [...sitemapCandidates];
    while (sitemapQueue.length && sitemapSeen.size < 4 && sitemapEntries.length < MAX_SITEMAP_URLS) {
      const sitemapUrl = sitemapQueue.shift()!;
      if (sitemapSeen.has(sitemapUrl)) continue;
      sitemapSeen.add(sitemapUrl);
      try {
        const {response,text} = await getAuditResource(validateUrl(sitemapUrl), origin);
        if (!response.ok) { sitemapErrors.push(`${sitemapUrl} returned HTTP ${response.status}`); continue; }
        const xml = text;
        const locs = [...xml.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)].map((m:any)=>decode(m[1].trim()));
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
        sitemapErrors.push(`${sitemapUrl}: ${error instanceof Error ? error.message : "fetch failed"}`);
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
      sitemap:{found:sitemapEntries.length>0,urlCount:sitemapEntries.length,filesChecked:sitemapSeen.size,errors:sitemapErrors},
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
    const aiAccessRatio=aiCrawlers.length?aiCrawlers.filter(c=>c.status!=="blocked").length/aiCrawlers.length:1;
    const parsedPages=pages.filter((p:any)=>p.parsedContent);
    for(const page of pages){
      if(page.parsedContent){const sc=pageScores(page,aiAccessRatio,llmsTxt.valid);page.scores={seo:sc.seo,geo:sc.geo,aeo:sc.aeo};page.geoGaps=sc.gaps;}
      else{page.scores=null;page.geoGaps=[];}
      delete page.parsedContent;
    }
    const avg=(key:string)=>parsedPages.length?Math.round(parsedPages.reduce((sum:any,p:any)=>sum+(p.scores?.[key]||0),0)/parsedPages.length):null;
    const siteScores={seo:avg("seo"),geo:avg("geo"),aeo:avg("aeo")};
    const structuredDataTypes=[...new Set(parsedPages.flatMap((p:any)=>p.geo?.structuredData?.jsonLdTypes||[]))].slice(0,30);
    const recommendations:any[]=[];
    const rec=(id:string,category:string,priority:string,title:string,evidence:string,impact:string,effort:string,repair:string,affectedPages:number)=>{
      if(affectedPages>0)recommendations.push({id,category,priority,title,evidence,impact,effort,repair,affectedPages});
    };
    const count=(fn:(p:any)=>boolean)=>parsedPages.filter(fn).length;
    const blockedBots=aiCrawlers.filter(c=>c.status==="blocked").map(c=>c.bot);
    rec("ai-crawlers-blocked","GEO","High","Review AI crawler access in robots.txt",blockedBots.length?`Blocked for root path: ${blockedBots.join(", ")}`:"No listed AI crawler is blocked for the root path.","Blocked crawlers cannot fetch pages for their AI/search features; allowing them is a business choice, not a ranking guarantee.","Low","manual",blockedBots.length?parsedPages.length:0);
    rec("missing-structured-data","GEO","High","Add JSON-LD structured data",`${count(p=>!(p.geo?.structuredData?.jsonLdTypes?.length))} of ${parsedPages.length} parsed page(s) have no JSON-LD types.`,"Helps search and AI systems identify page type and entities.","Medium","future-adapter",count(p=>!(p.geo?.structuredData?.jsonLdTypes?.length)));
    rec("invalid-jsonld","GEO","High","Fix invalid JSON-LD",`${count(p=>(p.geo?.structuredData?.invalidJsonLd||0)>0)} page(s) contain JSON-LD that could not be parsed.`,"Invalid structured data is ignored by parsers.","Low","manual",count(p=>(p.geo?.structuredData?.invalidJsonLd||0)>0));
    rec("missing-entity-schema","GEO","Medium","Add Organization/Person entity schema",structuredDataTypes.length?`Types found site-wide: ${structuredDataTypes.join(", ")}`:"No structured data types found site-wide.","Clarifies who publishes the site (entity signal).","Medium","future-adapter",parsedPages.some(p=>(p.geo?.structuredData?.jsonLdTypes||[]).some((t:string)=>ENTITY_TYPES.includes(t)))?0:parsedPages.length);
    rec("missing-faq","AEO","Medium","Add question-answer / FAQ content where genuinely useful",`${count(p=>!p.geo?.faqContent)} of ${parsedPages.length} page(s) show no FAQ or question-answer signals.`,"Direct answers are easier for answer engines to extract and quote.","Medium","manual",count(p=>!p.geo?.faqContent));
    rec("question-headings","AEO","Medium","Use question-style headings with direct answers",`${count(p=>!(p.geo?.questionHeadings?.length))} page(s) have no question-style headings.`,"Matches how users ask AI assistants and search engines.","Low","manual",count(p=>!(p.geo?.questionHeadings?.length)));
    rec("thin-content","SEO","Medium","Expand thin pages with useful depth",`${count(p=>(p.geo?.wordCount||0)<300)} page(s) have under 300 visible words.`,"Very thin pages give search/AI systems little to rank or cite.","High","manual",count(p=>(p.geo?.wordCount||0)<300));
    rec("author-date","GEO","Medium","Add author and publish/update dates",`${count(p=>!p.geo?.author&&!p.geo?.datePublished&&!p.geo?.dateModified)} page(s) have no author/date signals.`,"Supports freshness and accountability signals (E-E-A-T style evidence).","Low","owner-supplied",count(p=>!p.geo?.author&&!p.geo?.datePublished&&!p.geo?.dateModified));
    rec("citations","GEO","Low","Cite authoritative sources with outbound links",`${count(p=>!p.geo?.externalLinks)} page(s) have no outbound links.`,"Citations support verifiability of claims.","Low","manual",count(p=>!p.geo?.externalLinks));
    rec("open-graph","SEO","Low","Complete Open Graph / social tags",`${count(p=>Object.values(p.geo?.openGraph||{}).filter(Boolean).length<3)} page(s) have incomplete Open Graph tags.`,"Improves link previews when pages are shared.","Low","future-adapter",count(p=>Object.values(p.geo?.openGraph||{}).filter(Boolean).length<3));
    rec("lang-viewport","SEO","Medium","Add html lang and viewport meta",`${count(p=>!p.geo?.lang||!p.geo?.viewport)} page(s) miss lang and/or viewport.`,"Basic accessibility, language and mobile signals.","Low","future-adapter",count(p=>!p.geo?.lang||!p.geo?.viewport));
    rec("title-description","SEO","High","Fix missing/weak titles and descriptions",`${count(p=>!p.title||!p.description)} page(s) miss a title or meta description.`,"Titles/descriptions are core search snippet signals.","Low","title-description",count(p=>!p.title||!p.description));
    rec("llms-txt","GEO","Low","Consider adding llms.txt (optional, experimental)",llmsTxt.status===200?`/llms.txt returned HTTP 200 (${llmsTxt.characters} characters, content-type ${llmsTxt.contentType||"unknown"}) but is not valid plain-text/markdown llms.txt${/HTML|SPA/.test(llmsTxt.note)?" — it looks like an HTML/SPA fallback":""}.`:`No valid llms.txt found (HTTP ${llmsTxt.status||"fetch failed"}).`,"Some AI tools may read it; it is not a standard ranking factor and guarantees nothing.","Low","future-adapter",llmsTxt.valid?0:parsedPages.length);
    const prio:any={High:0,Medium:1,Low:2};
    recommendations.sort((a,b)=>prio[a.priority]-prio[b.priority]||b.affectedPages-a.affectedPages);
    const geoAeo={
      scores:siteScores,aiCrawlers,llmsTxt,structuredDataTypes,
      recommendations:recommendations.slice(0,15),
      repairPack:buildRepairPack({origin,pages,llmsTxt,scores:siteScores}),
      disclaimer:"GEO/AEO scores are transparent readiness signals from observable page evidence only. They do not guarantee Google ranking, AI-search inclusion, or citation by any AI system.",
      scoringNote:"SEO/GEO/AEO scores are weighted 0–100 averages of parsed pages; weights are documented in functions/api/crawl.ts and README."
    };
    const allChecks = pages.flatMap(p=>p.checks || []);
    const summary = {
      pagesCrawled:pages.length,
      pagesDiscovered:discovered + 1,
      passed:allChecks.filter(c=>c.status==="pass").length,
      warnings:allChecks.filter(c=>c.status==="warning").length,
      errors:allChecks.filter(c=>c.status==="error").length,
      brokenPages:brokenLinks.length,
      totalChecks:allChecks.length,
      seoScore:siteScores.seo,geoScore:siteScores.geo,aeoScore:siteScores.aeo
    };
    const scannedAt = new Date().toISOString();
    // Reports lite: save a summary for signed-in users (best-effort, never
    // breaks the crawl). Anonymous crawls save nothing.
    if (signedInUser && env?.WP_REPAIR_QUEUE) {
      try {
        await saveCrawlHistory(env.WP_REPAIR_QUEUE, signedInUser.id, {
          url: origin, scannedAt, pagesCrawled: summary.pagesCrawled,
          warnings: summary.warnings, errors: summary.errors,
          seoScore: summary.seoScore ?? null, geoScore: summary.geoScore ?? null,
          aeoScore: summary.aeoScore ?? null,
        });
      } catch { /* history is best-effort */ }
    }
    return Response.json({url:origin,scannedAt,limit,summary,pages,brokenLinks,linkAnalysis,indexability,geoAeo,hasMore:queue.length>0,note:"Crawls same-origin HTML links only. Maximum 50 pages per run. This is a technical audit, not a ranking prediction."},{headers:{"Cache-Control":"no-store"}});
  } catch(e) {
    return Response.json({error:e instanceof Error?e.message:"Crawler failed."},{status:400});
  }
};
