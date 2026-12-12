import { useEffect, useRef, useState } from 'react'
import AccountView from './AccountView'
import LandingPage from './LandingPage'
import LegalPageView, { legalPageFromSearch } from './LegalPages'
import { unzipSync, zipSync } from 'fflate'
import { MAX_ZIP_BYTES, repairSiteEntries } from '../functions/_lib/zip-repair'
import {
  Activity, ArrowUpRight, BarChart3, Bot, CheckCircle2, ChevronDown,
  CircleHelp, FileSearch, Globe2, LayoutDashboard, Link2, LockKeyhole,
  Menu, Plus, Search, Settings, ShieldCheck, Sparkles, WandSparkles,
  X, Zap
} from 'lucide-react'

const nav = [
  { label: 'Overview', icon: LayoutDashboard },
  { label: 'Website Integrations', icon: Globe2 },
  { label: 'Site Audit', icon: FileSearch },
  { label: 'AI Repair Center', icon: WandSparkles },
  { label: 'GEO & AEO', icon: Bot },
  { label: 'Reports', icon: BarChart3 },
  { label: 'Account', icon: LockKeyhole },
]
const metrics = [
  { label: 'Websites connected', value: '—', note: 'Connect your first website', icon: Globe2 },
  { label: 'SEO health score', value: '—', note: 'Waiting for first scan', icon: Activity },
  { label: 'Issues detected', value: '0', note: 'No scan data yet', icon: FileSearch },
  { label: 'Fixes verified', value: '0', note: 'No repairs completed', icon: ShieldCheck },
]
const steps = [
  ['01', 'Scan', 'Crawl your website and collect technical signals.'],
  ['02', 'Diagnose', 'Find root causes, dependencies and priorities.'],
  ['03', 'Repair', 'Review proposed changes before approving them.'],
  ['04', 'Verify & monitor', 'Confirm fixes and watch for regressions.'],
]

const diagnosisRules: Record<string, {priority:string; cause:string; action:string; note:string}> = {
  title: {priority:'High',cause:'The page has no title, or its title length falls outside the audit guideline.',action:'Write a unique, descriptive title that accurately describes the page. Aim for roughly 30–60 characters.',note:'The length range is a guideline, not a Google ranking rule.'},
  'title-length': {priority:'Medium',cause:'The title may be too short or too long for a typical search snippet.',action:'Review the title and make it concise, specific and unique. Avoid changing it only to hit an exact character count.',note:'Google may display a different title link.'},
  description: {priority:'Medium',cause:'The page is missing a meta description or its description is outside the audit guideline.',action:'Add a useful, page-specific summary that explains what visitors will find.',note:'Google may generate a different snippet; meta descriptions are not a direct ranking factor.'},
  'description-length': {priority:'Low',cause:'The description length is outside the tool’s suggested range.',action:'Make the summary clear and useful, then review how it appears in search previews.',note:'Do not add filler just to reach a character target.'},
  h1: {priority:'High',cause:'The page has no H1, or multiple H1 headings were detected.',action:'Use one clear main page heading and structure supporting sections with H2/H3 headings.',note:'Multiple H1s are not automatically a Google penalty; review the page structure.'},
  h2: {priority:'Low',cause:'No H2 section headings were detected.',action:'If the page is long or has distinct topics, add descriptive H2 headings to organize the content.',note:'A short page may not need H2 headings.'},
  canonical: {priority:'Medium',cause:'The crawler did not find a canonical link tag.',action:'Check whether the page has duplicate or alternate URL versions. If needed, add a self-referencing canonical pointing to the preferred URL.',note:'Do not add canonicals blindly; verify URL variants and indexation intent first.'},
  'image-alt': {priority:'Medium',cause:'One or more images have missing or empty ALT attributes.',action:'Add concise, meaningful ALT text to informative images. Use empty alt="" for purely decorative images.',note:'Do not stuff keywords into ALT text.'},
  https: {priority:'High',cause:'The crawled page uses HTTP rather than HTTPS.',action:'Enable HTTPS with a valid certificate and redirect HTTP URLs to their HTTPS equivalents consistently.',note:'Check redirects and canonical URLs after migration.'},
  'duplicate-title': {priority:'Medium',cause:'Two or more crawled pages share the same title.',action:'Give each important page a distinct title that reflects its own topic and purpose.',note:'The crawler compares only pages found in this crawl.'},
  'duplicate-description': {priority:'Low',cause:'Two or more crawled pages share the same meta description.',action:'Write page-specific descriptions for pages where a search snippet is useful.',note:'Prioritize important indexable pages first.'},
  'broken-internal': {priority:'High',cause:'A link points to an internal page that returned an HTTP error during this crawl.',action:'Open the source page and target URL. Correct the link, restore the destination, or use an appropriate redirect.',note:'Only links to pages actually crawled can be confirmed by this check.'},
  http: {priority:'High',cause:'The requested page returned an HTTP error response.',action:'Check the URL, hosting response and intended redirect. Restore the page or update links to its correct destination.',note:'Confirm the response manually before making changes.'},
  fetch: {priority:'High',cause:'The crawler could not fetch this page.',action:'Retry the URL in a browser and check server availability, firewall rules and redirects.',note:'A crawler fetch failure does not always mean visitors or search engines cannot access it.'},
  lang: {priority:'Medium',cause:'The <html> element has no lang attribute.',action:'Set the correct language code, e.g. <html lang="en">.',note:'Helps browsers, screen readers and search engines identify page language.'},
  viewport: {priority:'Medium',cause:'No viewport meta tag was found.',action:'Add <meta name="viewport" content="width=device-width, initial-scale=1">.',note:'Required for proper mobile rendering.'},
  'open-graph': {priority:'Low',cause:'Open Graph tags are incomplete.',action:'Add og:title, og:description, og:image, og:type and og:url.',note:'Improves shared-link previews; not a direct ranking factor.'},
  'twitter-card': {priority:'Low',cause:'Twitter/X card tags are incomplete.',action:'Add twitter:card, twitter:title, twitter:description and twitter:image.',note:'Improves X/Twitter link previews.'},
  'structured-data': {priority:'Medium',cause:'No valid JSON-LD structured data was found, or a block failed to parse.',action:'Add valid schema.org JSON-LD describing the page, organization and content type.',note:'Structured data helps machines understand entities; it does not guarantee rich results or AI citation.'},
  content: {priority:'Low',cause:'The URL did not return HTML content.',action:'Confirm whether this URL should be an HTML page. If it is a file or media asset, it may not need an HTML-page audit.',note:'This is informational for non-HTML resources.'}
};
function buildDiagnosis(result:any) {
  const grouped = new Map<string, any>();
  const pages = result?.pages || [];
  const totalPages = pages.length || 1;
  const dependencyMap: Record<string,string> = {
    fetch: "Resolve crawl access first; other page checks cannot be trusted until this URL is reachable.",
    http: "Restore the destination before reviewing its content or on-page SEO.",
    https: "Secure the site and normalize HTTP/HTTPS URLs before canonical and indexation cleanup.",
    canonical: "Confirm preferred URL versions before consolidating duplicate titles or descriptions.",
    "duplicate-title": "After URL/canonical decisions, write unique titles for important indexable pages.",
    "duplicate-description": "After URL/canonical decisions, write page-specific descriptions for important pages.",
    title: "Fix missing titles before fine-tuning title length.",
    description: "Add missing descriptions before optimizing their length.",
    "broken-internal": "Restore or redirect broken destinations, then update links on source pages.",
    h1: "Clarify the main page topic before refining section headings.",
    h2: "Review content structure after the main page topic is clear.",
    "image-alt": "Add descriptive alternatives to meaningful images; decorative images can keep empty alt text."
  };
  for (const page of pages) for (const check of page.checks || []) {
    if (check.status === "pass") continue;
    const base = diagnosisRules[check.id] || {priority:check.status === "error" ? "High" : "Low",cause:check.detail || "An audit check needs review.",action:"Review this finding on the affected page and confirm the correct fix.",note:"This is a rule-based suggestion, not an automatic repair."};
    const key = check.id || check.label;
    if (!grouped.has(key)) grouped.set(key,{id:key,label:check.label,priority:base.priority,cause:base.cause,action:base.action,note:base.note,pages:[]});
    const entry = grouped.get(key);
    entry.pages.push({url:page.url,check,rule:base,page});
    if (check.status === "error") entry.priority = "High";
  }
  const rank:any = {High:0,Medium:1,Low:2};
  return [...grouped.values()].map((entry:any) => {
    const affected = entry.pages.length;
    const ratio = Math.round((affected / totalPages) * 100);
    const errors = entry.pages.filter((p:any) => p.check.status === "error").length;
    const confidence = errors > 0 || ["duplicate-title","duplicate-description","http","fetch","https","broken-internal"].includes(entry.id)
      ? "High" : affected >= 3 ? "Medium" : "Medium";
    const evidence = entry.pages.slice(0,3).map((finding:any) => {
      const p = finding.page;
      if (entry.id === "title" || entry.id === "title-length") return p.title ? `Title length: ${p.title.length} characters` : "Title element is missing";
      if (entry.id === "description" || entry.id === "description-length") return p.description ? `Description length: ${p.description.length} characters` : "Meta description is missing";
      if (entry.id === "h1") return `${p.h1Count || 0} H1 heading(s) detected`;
      if (entry.id === "h2") return `${p.h2Count || 0} H2 heading(s) detected`;
      if (entry.id === "image-alt") return `${p.imagesMissingAlt || 0} image(s) missing ALT out of ${p.imageCount || 0}`;
      if (entry.id === "canonical") return p.canonical ? `Canonical: ${p.canonical}` : "No canonical tag detected";
      if (entry.id === "http" || entry.id === "fetch" || entry.id === "broken-internal") return `HTTP status: ${p.status || "Fetch failed"}`;
      return finding.check.detail || entry.label;
    });
    return {...entry,affected,ratio,confidence,evidence,dependency:dependencyMap[entry.id] || "Review this issue alongside related page and URL signals.",scope:ratio >= 50 ? "Site-wide pattern" : affected > 1 ? "Multi-page pattern" : "Page-specific issue"};
  }).sort((a:any,b:any)=>rank[a.priority]-rank[b.priority] || b.ratio-a.ratio || b.pages.length-a.pages.length);
}


function buildRootCauseClusters(result:any) {
  const pages = result?.pages || [];
  const duplicateGroups:any[] = [];
  const recurring = new Map<string, any>();
  const normalize = (value:string) => (value || "").replace(/\s+/g," ").trim().toLowerCase();
  for (const field of [{id:"duplicate-title",label:"Duplicate page titles",key:"title"},{id:"duplicate-description",label:"Duplicate meta descriptions",key:"description"}]) {
    const values = new Map<string, any[]>();
    for (const page of pages) {
      const value = normalize(page[field.key] || "");
      if (!value) continue;
      if (!values.has(value)) values.set(value,[]);
      values.get(value)!.push(page);
    }
    for (const matches of values.values()) if (matches.length >= 2) duplicateGroups.push({
      id:field.id+":"+matches.map((p:any)=>p.url).sort().join("|"),
      label:field.label,count:matches.length,pages:matches,
      sample:matches[0][field.key],
      cause:field.key==="title"?"These pages use identical non-empty title text.":"These pages use identical non-empty meta description text.",
      action:field.key==="title"?"Write a distinct, descriptive title for each important indexable page.":"Write page-specific descriptions that distinguish each page.",
      confidence:"High"
    });
  }
  for (const page of pages) for (const check of page.checks || []) {
    if (check.status==="pass" || ["duplicate-title","duplicate-description"].includes(check.id)) continue;
    if (!recurring.has(check.id)) recurring.set(check.id,{id:check.id,label:check.label,count:0,pages:[]});
    const item=recurring.get(check.id); item.count++; item.pages.push(page);
  }
  const recurringPatterns=[...recurring.values()].filter((x:any)=>new Set(x.pages.map((p:any)=>p.url)).size>=2).map((x:any)=>({...x,uniquePages:new Set(x.pages.map((p:any)=>p.url)).size,explanation:"The same audit rule appears on multiple pages. This is a recurring pattern, but the crawl alone cannot prove one shared template or configuration caused it."})).sort((a:any,b:any)=>b.uniquePages-a.uniquePages);
  return {duplicateGroups:duplicateGroups.sort((a:any,b:any)=>b.count-a.count),recurringPatterns};
}

function FetchEvidencePanel({result}:{result:any}) {
  const pages = (result?.pages || []).filter((page:any) => page.fetchEvidence);
  if (!pages.length) return null;
  return <section className="panel" style={{marginTop:16,padding:18}}>
    <div className="panel-heading"><div><h3>Backend fetch evidence</h3><p>Raw response captured by the crawler before SEO parsing.</p></div><span className="workflow-badge">FETCH DIAGNOSTICS</span></div>
    {pages.map((page:any) => <article key={page.url} className="finding-detail" style={{marginTop:12}}>
      <h4>{page.url}</h4>
      <div className="diagnosis-grid">
        <div><small>HTTP STATUS</small><p>{page.fetchEvidence.status}</p></div>
        <div><small>RESPONSE CHARACTERS</small><p>{page.fetchEvidence.responseCharacters}</p></div>
        <div><small>CONTENT TYPE</small><p>{page.fetchEvidence.responseHeaders?.contentType || 'Not supplied'}</p></div>
        <div><small>SERVER</small><p>{page.fetchEvidence.responseHeaders?.server || 'Not supplied'}</p></div>
        <div><small>CHALLENGE DETECTED</small><p>{page.fetchEvidence.challengeDetected ? 'Yes' : 'No'}</p></div>
        <div><small>CHALLENGE SIGNALS</small><p>{page.fetchEvidence.challengeSignalsMatched ?? 0}</p></div>
      </div>
      {page.fetchEvidence.challengeReason && <p className="diagnosis-note">{page.fetchEvidence.challengeReason}</p>}
      <details style={{marginTop:10}}><summary>Show first 1,000 response characters (sensitive tokens redacted)</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:320,overflow:'auto',padding:12,background:'rgba(100,116,139,.10)',borderRadius:8}}>{page.fetchEvidence.rawSnippet || 'No response snippet captured.'}</pre></details>
    </article>)}
  </section>;
}


function ScorePanel({result}:{result:any}) {
  const g=result?.geoAeo; if(!g) return null;
  return <section className="panel" style={{marginTop:16,padding:18}}>
    <div className="panel-heading"><div><h3>SEO · GEO · AEO readiness</h3><p>Transparent evidence-based scores from this crawl. Open GEO &amp; AEO for details.</p></div><span className="workflow-badge">READINESS SIGNALS</span></div>
    <div className="scan-summary">
      <div><b>{g.scores?.seo ?? '—'}/100</b><span>SEO score</span></div>
      <div><b>{g.scores?.geo ?? '—'}/100</b><span>GEO readiness</span></div>
      <div><b>{g.scores?.aeo ?? '—'}/100</b><span>AEO readiness</span></div>
    </div>
    <p className="scan-disclaimer">{g.disclaimer}</p>
  </section>;
}

function downloadText(filename:string,text:string,type='text/plain') {
  const url=URL.createObjectURL(new Blob([text],{type}));
  const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function CodeBlock({label,code,copied,onCopy}:{label:string;code:string;copied:string;onCopy:(label:string,text:string)=>void}) {
  return <div style={{marginTop:10}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10}}>
      <small style={{fontSize:8,letterSpacing:.8,fontWeight:700,color:'#929bb1'}}>{label.toUpperCase()}</small>
      <button type="button" onClick={()=>onCopy(label,code)} style={{border:'1px solid #dfe4fb',background:'#f2f4ff',color:'#5964c9',borderRadius:6,padding:'5px 9px',font:'600 9px DM Sans',cursor:'pointer'}}>{copied===label?'Copied ✓':'Copy'}</button>
    </div>
    <details style={{marginTop:6}}><summary style={{fontSize:10,color:'#5964c9',cursor:'pointer'}}>Show code</summary>
      <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:340,overflow:'auto',padding:12,background:'rgba(100,116,139,.10)',borderRadius:8,fontSize:10,lineHeight:1.55}}>{code}</pre>
    </details>
  </div>;
}
function RepairedHtmlDownloadPanel({pack}:{pack:any}) {
  const [approved,setApproved]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [done,setDone]=useState(false);
  const btn={border:'1px solid #dfe4fb',background:'linear-gradient(100deg,#397bff,#8055e9)',color:'white',borderRadius:7,padding:'9px 14px',font:'600 11px DM Sans',cursor:'pointer'} as const;
  const btnOff={...btn,opacity:.45,cursor:'not-allowed'} as const;
  const download=async()=>{
    if(!approved||busy) return;
    setBusy(true); setError(''); setDone(false);
    try{
      const res=await fetch('/api/repaired-html',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:pack.origin,maxPages:50})});
      if(!res.ok){
        let msg='Repaired HTML generation failed.';
        try{ const data=await res.json(); if(data?.error) msg=data.error; }catch{}
        throw new Error(msg);
      }
      const blob=await res.blob();
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download='zaintok-repaired-html.zip';document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      setDone(true);
    }catch(e:any){ setError(e?.message||'Repaired HTML generation failed.'); }
    setBusy(false);
  };
  return <article className="finding-detail" style={{marginTop:14,border:'1px solid #dfe4fb',background:'linear-gradient(100deg,rgba(57,123,255,.07),rgba(128,85,233,.09))',borderRadius:10,padding:16}}>
    <h4>Download repaired HTML files (no upload)</h4>
    <p className="diagnosis-note">Zaintok checks your public website itself, fixes the SEO / GEO / AEO warnings it safely can, and creates new repaired HTML files for you — you upload nothing. The ZIP contains the repaired .html files (schema, Open Graph/Twitter tags, canonical), llms.txt, a repair report and a README. Keep your existing CSS/JS/images and replace only the matching HTML files, then deploy and re-crawl here to verify. FAQ answers, author/date, citations and thin content stay manual because Zaintok does not invent your facts or content.</p>
    <label style={{display:'flex',gap:8,alignItems:'flex-start',marginTop:12,fontSize:11,lineHeight:1.6,color:'#3d4a7a',cursor:'pointer'}}>
      <input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)} style={{marginTop:2}}/>
      <span>I reviewed the repair pack above and approve generating repaired HTML files from this crawl. I understand assets are not included, my live site is not changed by the download, and I will back up my current files before replacing them.</span>
    </label>
    <div style={{marginTop:12,display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
      <button type="button" style={approved&&!busy?btn:btnOff} disabled={!approved||busy} onClick={download}>{busy?'Crawling and repairing…':'Download repaired HTML files'}</button>
      {busy&&<span className="scan-disclaimer">Fetching public pages and applying repairs…</span>}
      {done&&<span className="diagnosis-note">Downloaded zaintok-repaired-html.zip — read README-REPAIRED-HTML.md inside it.</span>}
    </div>
    {error&&<p className="scan-disclaimer" style={{marginTop:8,color:'#b42318'}}>{error}</p>}
  </article>;
}

function HtmlAdapterPanel({pack}:{pack:any}) {
  const [plan,setPlan]=useState<any>(null);
  const [outputEntries,setOutputEntries]=useState<{path:string;data:Uint8Array}[]>([]);
  const [sourceName,setSourceName]=useState('');
  const [approved,setApproved]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const folderRef=useRef<HTMLInputElement|null>(null);
  const btn={border:'1px solid #dfe4fb',background:'linear-gradient(100deg,#397bff,#8055e9)',color:'white',borderRadius:7,padding:'8px 12px',font:'600 10px DM Sans',cursor:'pointer'} as const;
  const btnOff={...btn,opacity:.45,cursor:'not-allowed'} as const;

  const applyEntries=(entries:{path:string;data:Uint8Array}[],name:string)=>{
    const result=repairSiteEntries(entries,pack);
    setPlan(result.plan); setOutputEntries(result.outputEntries); setSourceName(name);
  };
  const onZip=async(list:FileList|null)=>{
    const file=list?.[0]; if(!file) return;
    setBusy(true); setError(''); setPlan(null); setApproved(false);
    try{
      if(file.size>MAX_ZIP_BYTES) throw new Error(`ZIP is ${(file.size/1024/1024).toFixed(1)} MB; the limit is 25 MB. Zip only the website files (without videos or backups).`);
      let unzipped:Record<string,Uint8Array>;
      try{ unzipped=unzipSync(new Uint8Array(await file.arrayBuffer())); }
      catch{ throw new Error('Could not unzip that file. Make sure it is a valid .zip of your website.'); }
      const entries=Object.entries(unzipped).filter(([path])=>!path.endsWith('/')).map(([path,data])=>({path,data}));
      applyEntries(entries,file.name);
    }catch(e:any){ setError(e?.message||'Could not repair that ZIP.'); }
    setBusy(false);
  };
  const onFiles=async(list:FileList|null)=>{
    if(!list||!list.length) return;
    setBusy(true); setError(''); setPlan(null); setApproved(false);
    try{
      const files=[...list];
      const total=files.reduce((sum,f)=>sum+f.size,0);
      if(total>MAX_ZIP_BYTES) throw new Error('Selected files are over 25 MB. Select the website folder only (without videos or backups), or zip it first.');
      const entries:{path:string;data:Uint8Array}[]=[];
      for(const file of files){
        const rel=(file as any).webkitRelativePath as string|undefined;
        const path=rel&&rel.includes('/')?rel.split('/').slice(1).join('/'):file.name;
        if(!path) continue;
        entries.push({path,data:new Uint8Array(await file.arrayBuffer())});
      }
      applyEntries(entries,'selected files');
    }catch(e:any){ setError(e?.message||'Could not read the selected files.'); }
    setBusy(false);
  };

  const downloadZip=()=>{
    if(!plan||!approved||!outputEntries.length) return;
    const zip=zipSync(Object.fromEntries(outputEntries.map(e=>[e.path,e.data])));
    const url=URL.createObjectURL(new Blob([zip.buffer as ArrayBuffer],{type:'application/zip'}));
    const a=document.createElement('a');a.href=url;a.download='zaintok-repaired-site.zip';document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  };

  return <article className="finding-detail" style={{marginTop:14}}>
    <h4>Auto-repair HTML website (ZIP)</h4>
    <p className="diagnosis-note">Upload your website ZIP (index.html at the root, or inside one top folder). Zaintok repairs it in your browser — schema, Open Graph/Twitter tags and llms.txt are applied automatically; nothing is uploaded to a server, and your original ZIP stays untouched as the backup. Review the preview, approve, then download the repaired ZIP ready to deploy (e.g. Cloudflare Pages). FAQ answers, author/date, citations and thin content stay manual because Zaintok does not invent your facts or content.</p>
    <div style={{display:'flex',gap:9,flexWrap:'wrap',marginTop:10}}>
      <label style={{...btn,display:'inline-block'}}>Upload website ZIP
        <input type="file" accept=".zip,application/zip" style={{display:'none'}} onChange={e=>onZip(e.target.files)}/>
      </label>
      <button type="button" style={btn} disabled={busy} onClick={()=>folderRef.current?.click()}>Or select website folder</button>
      <label style={{...btn,display:'inline-block'}}>Select HTML files
        <input type="file" accept=".html,.htm,.txt" multiple style={{display:'none'}} onChange={e=>onFiles(e.target.files)}/>
      </label>
      <input ref={el=>{folderRef.current=el; if(el){el.setAttribute('webkitdirectory',''); el.setAttribute('directory','');}}}
        type="file" multiple style={{display:'none'}} onChange={e=>onFiles(e.target.files)}/>
    </div>
    {busy&&<p className="scan-disclaimer" style={{marginTop:8}}>Repairing in your browser and building preview…</p>}
    {error&&<p className="scan-disclaimer" style={{marginTop:8,color:'#b42318'}}>{error}</p>}
    {plan&&<>
      <p className="diagnosis-note" style={{marginTop:12}}>
        {sourceName&&<>Source: <b>{sourceName}</b> · </>}Matched <b>{plan.summary.matchedPages}</b> page(s) · <b>{plan.summary.changedFiles}</b> file(s) will change · {plan.summary.totalChanges} change(s)
        {plan.summary.unmatchedPages?` · ${plan.summary.unmatchedPages} crawled page(s) had no matching file`:''}
        {plan.summary.unmatchedFiles?` · ${plan.summary.unmatchedFiles} selected file(s) unchanged`:''}
      </p>
      {plan.unmatchedPages?.length>0&&<p className="scan-disclaimer" style={{color:'#b54708'}}>Warning: some crawled pages have no matching file, so this ZIP is not a complete repaired copy of the site. Use a ZIP of the full website before deploying it as a whole-site upload.</p>}
      {plan.files.map((f:any)=><div key={f.path} style={{borderTop:'1px solid #edf0f7',paddingTop:10,marginTop:10}}>
        <p><b>{f.path}</b> <span className="scan-disclaimer">{f.url} · {f.changed?'will change':'no change'}</span></p>
        {f.changes.map((c:string)=><p key={c} className="diagnosis-note">+ {c}</p>)}
        {f.skipped.map((c:string)=><p key={c} className="scan-disclaimer">Skipped: {c}</p>)}
        {f.preview?.added?.length>0&&<details style={{marginTop:6}}><summary style={{fontSize:10,color:'#5964c9',cursor:'pointer'}}>Preview added lines</summary>
          <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:260,overflow:'auto',padding:12,background:'rgba(100,116,139,.10)',borderRadius:8,fontSize:10,lineHeight:1.55}}>{f.preview.added.join('\n')}</pre></details>}
      </div>)}
      {plan.llmsTxt?.changed&&<p className="diagnosis-note" style={{marginTop:10}}>+ llms.txt will be {plan.llmsTxt.action==='create'?'created':'replaced'} at the site root.</p>}
      <label style={{display:'flex',gap:8,alignItems:'flex-start',marginTop:14,fontSize:11,lineHeight:1.6,color:'#3d4a7a',cursor:'pointer'}}>
        <input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)} style={{marginTop:2}}/>
        <span>I reviewed this preview and approve these exact changes. I understand the downloaded ZIP is my site with the approved repairs applied (plus zaintok-repair-report.md), my original ZIP is the backup, and deploying it is my step — after deploy I will re-crawl here to verify the new scores.</span>
      </label>
      <div style={{marginTop:12}}>
        <button type="button" style={approved?btn:btnOff} disabled={!approved} onClick={downloadZip}>Download repaired ZIP</button>
      </div>
    </>}
  </article>;
}

function RepairPackSection({pack}:{pack:any}) {
  const [copied,setCopied]=useState('');
  if(!pack) return null;
  const copy=async(label:string,text:string)=>{
    try{await navigator.clipboard.writeText(text);setCopied(label);setTimeout(()=>setCopied(''),2000);}
    catch{setCopied('Copy failed — select the code manually');}
  };
  const routeLabel=(r:string)=>r==='auto-pack'?'In this repair pack':(r==='title-description'||r==='wordpress-title-description')?'Title/description repair (HTML/GitHub or WordPress adapter, preview + approval)':r==='future-github-adapter'?'Future GitHub/static adapter':'Manual content / owner decision';
  const btn={border:'1px solid #dfe4fb',background:'linear-gradient(100deg,#397bff,#8055e9)',color:'white',borderRadius:7,padding:'8px 12px',font:'600 10px DM Sans',cursor:'pointer'} as const;
  return <section className="panel" style={{marginTop:16,padding:18}}>
    <div className="panel-heading"><div><h3>GEO/AEO repair pack</h3><p>Generated from this crawl's evidence. Preview only — nothing has been applied to the website.</p></div><span className="workflow-badge">PREVIEW ONLY</span></div>
    <div className="notice" style={{color:'#596681',background:'#f2f4ff',border:'1px solid #dfe4fb',borderRadius:8,padding:'10px 12px',lineHeight:1.6}}>
      {pack.applyNote}
    </div>
    <div className="notice" style={{color:'#3d4a7a',background:'linear-gradient(100deg,rgba(57,123,255,.10),rgba(128,85,233,.12))',border:'1px solid #dfe4fb',borderRadius:8,padding:'10px 12px',lineHeight:1.6,marginTop:10}}>
      <b>HTML websites:</b> static HTML sites (like BlagTool) can be auto-repaired below — either download repaired HTML files generated from the crawl (no upload), or upload the complete website ZIP for a full-site repaired copy. It maps each URL to its .html file, injects/replaces schema and Open Graph/Twitter tags without duplicating them, and never removes your own tags. Your files never leave this browser. FAQ sections are only added after you approve real answers.
    </div>
    {pack.estimatedScores&&<div className="scan-summary">
      <div><b>{pack.currentScores?.seo ?? '—'} → {pack.estimatedScores.seo}/100</b><span>SEO score (estimate)</span></div>
      <div><b>{pack.currentScores?.geo ?? '—'} → {pack.estimatedScores.geo}/100</b><span>GEO readiness (estimate)</span></div>
      <div><b>{pack.currentScores?.aeo ?? '—'} → {pack.estimatedScores.aeo}/100</b><span>AEO readiness (estimate)</span></div>
    </div>}
    {pack.estimatedScores&&<p className="scan-disclaimer">{pack.estimatedScores.note}</p>}
    <div style={{display:'flex',gap:9,flexWrap:'wrap',marginTop:12}}>
      <button type="button" style={btn} onClick={()=>downloadText('zaintok-repair-pack.md',pack.markdown||'','text/markdown')}>Download full pack (.md)</button>
      <button type="button" style={btn} onClick={()=>downloadText('zaintok-repair-pack.json',JSON.stringify(pack,null,2),'application/json')}>Download pack (.json)</button>
      {pack.llmsTxt?.content&&<button type="button" style={btn} onClick={()=>downloadText('llms.txt',pack.llmsTxt.content)}>Download llms.txt</button>}
    </div>
    {copied&&copied!=='llms.txt'&&<p className="scan-disclaimer" style={{marginTop:8}}>{copied.includes('failed')?copied:`Copied: ${copied}`}</p>}
    <RepairedHtmlDownloadPanel pack={pack}/>
    <HtmlAdapterPanel pack={pack}/>

    <article className="finding-detail" style={{marginTop:14}}>
      <h4>llms.txt</h4>
      <p className="diagnosis-note">{pack.llmsTxt?.note}</p>
      {pack.llmsTxt?.content
        ? <CodeBlock label="llms.txt" code={pack.llmsTxt.content} copied={copied} onCopy={copy}/>
        : <p className="diagnosis-note">Status: {pack.llmsTxt?.status}</p>}
      {(pack.llmsTxt?.todos||[]).map((t:string)=><p key={t} className="diagnosis-note">{t}</p>)}
    </article>

    <article className="finding-detail" style={{marginTop:12}}>
      <h4>Organization + WebSite JSON-LD (homepage)</h4>
      <p className="diagnosis-note">{pack.organizationSchema?.note}</p>
      {pack.organizationSchema?.code&&<CodeBlock label="Organization/WebSite JSON-LD" code={pack.organizationSchema.code} copied={copied} onCopy={copy}/>}
      {(pack.organizationSchema?.todos||[]).map((t:string)=><p key={t} className="diagnosis-note">{t}</p>)}
    </article>

    <article className="finding-detail" style={{marginTop:12}}>
      <h4>Warning fix plan</h4>
      <p className="diagnosis-note">Every warning/error from this crawl, grouped by check. Expected impact is an estimate, not a guarantee.</p>
      {pack.warningPlan?.length?pack.warningPlan.map((w:any)=><div key={w.id} className="diagnosis-grid" style={{borderTop:'1px solid #edf0f7',paddingTop:10}}>
        <div><small>{String(w.id).toUpperCase()} · {w.count} FINDING(S) · {w.affectedCount} PAGE(S){w.errors?` · ${w.errors} ERROR(S)`:''}</small>
          <p><b>{w.label}</b><br/>{w.action}</p>
          <p className="scan-disclaimer">{(w.affectedPages||[]).slice(0,5).join(' · ')}{w.affectedCount>5?` · +${w.affectedCount-5} more`:''}</p>
        </div>
        <div><small>REPAIR ROUTE</small><p>{routeLabel(w.route)}</p><small style={{display:'block',marginTop:8}}>EXPECTED IMPACT (ESTIMATE)</small><p>{w.impact}</p></div>
      </div>):<p>No warnings or errors in this crawl.</p>}
    </article>

    {(pack.pages||[]).map((page:any)=><article key={page.url} className="finding-detail" style={{marginTop:12}}>
      <h4>{page.title||page.url}</h4>
      <p className="scan-disclaimer">{page.url}</p>
      <p className="diagnosis-note">Schema: <b>{page.schema?.type}</b> ({page.schema?.status}). {page.schema?.note}</p>
      {page.schema?.code&&<CodeBlock label={`JSON-LD ${page.url}`} code={page.schema.code} copied={copied} onCopy={copy}/>}
      {(page.schema?.todos||[]).map((t:string)=><p key={t} className="diagnosis-note">{t}</p>)}
      <p className="diagnosis-note" style={{marginTop:12}}>Head tags: <b>{page.meta?.status}</b>. {page.meta?.note}</p>
      {page.meta?.code&&<CodeBlock label={`OG/Twitter ${page.url}`} code={page.meta.code} copied={copied} onCopy={copy}/>}
      {(page.meta?.todos||[]).map((t:string)=><p key={t} className="diagnosis-note">{t}</p>)}
      {page.faqDraft&&<>
        <p className="diagnosis-note" style={{marginTop:12}}>FAQ draft: <b>{page.faqDraft.status}</b>. {page.faqDraft.note}</p>
        {page.faqDraft.draft&&<CodeBlock label={`FAQ draft ${page.url}`} code={page.faqDraft.draft} copied={copied} onCopy={copy}/>}
      </>}
      {(page.todos||[]).map((t:string)=><p key={t} className="diagnosis-note">{t}</p>)}
    </article>)}
  </section>;
}

function GeoAeoView({result,onGoAudit}:{result:any;onGoAudit:()=>void}) {
  if(!result?.geoAeo) return <div className="content placeholder-view">
    <div className="eyebrow"><Bot size={14}/> GEO &amp; AEO</div>
    <h1>GEO &amp; AEO readiness</h1>
    <p className="subhead">Generative Engine Optimization and Answer Engine Optimization checks run on your latest full website crawl.</p>
    <div className="coming-card"><div className="coming-icon"><Bot size={25}/></div>
      <h2>Run a Site Audit crawl first</h2>
      <p>Zaintok will check structured data, entity schema, FAQ/question-answer content, author/date signals, citations, AI crawler access in robots.txt, llms.txt and social metadata — then show GEO/AEO readiness scores with evidence.</p>
      <button onClick={onGoAudit}>Go to Site Audit</button>
    </div>
  </div>;
  const g=result.geoAeo;
  const repairLabel=(r:string)=>(r==='title-description'||r==='wordpress-title-description')?'Title/description repair via HTML/GitHub or WordPress adapter (preview + approval)':r==='future-adapter'?'Included in the repair pack below as preview; static/GitHub apply adapter is next':r==='owner-supplied'?'Pack TODO only — owner must supply the real facts; Zaintok does not invent them':'Manual content or site-owner decision';
  return <div className="content">
    <div className="eyebrow"><Bot size={14}/> GEO &amp; AEO</div>
    <h1 style={{font:'800 27px Manrope',letterSpacing:'-1px',margin:'8px 0 5px'}}>GEO &amp; AEO readiness</h1>
    <p className="subhead">{result.url} · {new Date(result.scannedAt).toLocaleString()} · {result.summary?.pagesCrawled ?? 0} pages crawled</p>
    <section className="panel" style={{marginTop:18,padding:18}}>
      <div className="panel-heading"><div><h3>Readiness scores</h3><p>{g.scoringNote}</p></div><span className="workflow-badge">EVIDENCE-BASED</span></div>
      <div className="scan-summary">
        <div><b>{g.scores?.seo ?? '—'}/100</b><span>SEO score</span></div>
        <div><b>{g.scores?.geo ?? '—'}/100</b><span>GEO readiness</span></div>
        <div><b>{g.scores?.aeo ?? '—'}/100</b><span>AEO readiness</span></div>
      </div>
      <p className="scan-disclaimer">{g.disclaimer}</p>
    </section>
    <section className="panel" style={{marginTop:16,padding:18}}>
      <div className="panel-heading"><div><h3>AI crawler access (robots.txt)</h3><p>Whether listed AI crawlers are blocked for the root path. Allowing or blocking them is the site owner's choice.</p></div><span className="workflow-badge">ROBOTS.TXT</span></div>
      <div className="diagnosis-grid">
        {(g.aiCrawlers||[]).map((c:any)=><div key={c.bot}><small>{c.bot.toUpperCase()}</small><p><b>{c.status}</b> · {c.via}</p></div>)}
      </div>
      <p className="scan-disclaimer" style={{marginTop:12}}>llms.txt: <b>{g.llmsTxt?.valid?'Valid':'Not valid / not found'}</b> (HTTP {g.llmsTxt?.status||'—'}{g.llmsTxt?.characters?`, ${g.llmsTxt.characters} characters`:''}{g.llmsTxt?.contentType?`, ${g.llmsTxt.contentType}`:''}). {g.llmsTxt?.note}</p>
      <p className="scan-disclaimer">Structured data types found: {g.structuredDataTypes?.length?g.structuredDataTypes.join(', '):'None detected in this crawl.'}</p>
    </section>
    <section className="panel" style={{marginTop:16,padding:18}}>
      <div className="panel-heading"><div><h3>Prioritized recommendations</h3><p>Derived only from findings in this crawl. Nothing is applied without preview and your approval.</p></div><span className="workflow-badge">{g.recommendations?.length||0} ACTIONS</span></div>
      {g.recommendations?.length?g.recommendations.map((r:any)=><article key={r.id} className="finding-detail" style={{marginTop:12}}>
        <div className="diagnosis-item-top"><b>[{r.category}] {r.title}</b><span className={'priority priority-'+String(r.priority).toLowerCase()}>{r.priority} priority</span><span className="affected-count">{r.affectedPages} page(s)</span></div>
        <div className="diagnosis-grid">
          <div><small>EVIDENCE</small><p>{r.evidence}</p></div>
          <div><small>IMPACT · EFFORT</small><p>{r.impact} Effort: {r.effort}.</p></div>
        </div>
        <p className="diagnosis-note">{repairLabel(r.repair)}</p>
      </article>):<p>No GEO/AEO gaps detected in this crawl.</p>}
    </section>
    <RepairPackSection pack={g.repairPack}/>
    <section className="panel" style={{marginTop:16,padding:18}}>
      <div className="panel-heading"><div><h3>Per-page GEO/AEO</h3><p>Scores and key gaps for each parsed page.</p></div><span className="workflow-badge">PAGE LEVEL</span></div>
      {(result.pages||[]).map((page:any)=><article key={page.url} className="finding-detail" style={{marginTop:12}}>
        <h4>{page.title||page.url}</h4>
        <p className="scan-disclaimer">{page.url}</p>
        {page.scores?<>
          <div className="diagnosis-grid">
            <div><small>SCORES</small><p>SEO {page.scores.seo}/100 · GEO {page.scores.geo}/100 · AEO {page.scores.aeo}/100</p></div>
            <div><small>CONTENT SIGNALS</small><p>{page.geo?.wordCount??0} words · {page.geo?.questionHeadings?.length??0} question headings · FAQ: {page.geo?.faqContent?'yes':'no'} · {page.geo?.externalLinks??0} outbound links</p></div>
            <div><small>STRUCTURED DATA</small><p>{page.geo?.structuredData?.jsonLdTypes?.length?page.geo.structuredData.jsonLdTypes.join(', '):'None'}{page.geo?.structuredData?.invalidJsonLd?` · ${page.geo.structuredData.invalidJsonLd} invalid block(s)`:''}</p></div>
            <div><small>AUTHOR / DATE</small><p>{page.geo?.author||'No author'} · {page.geo?.dateModified||page.geo?.datePublished||'No date'}</p></div>
          </div>
          {page.geoGaps?.length>0&&<p className="diagnosis-note">Gaps: {page.geoGaps.join(' · ')}</p>}
        </>:<p>Page could not be parsed (HTTP {page.status||'error'}), so no GEO/AEO score was calculated.</p>}
      </article>)}
    </section>
  </div>;
}

export default function App() {
  const [active, setActive] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      return params.has('verify_token') || params.has('reset_token') || params.has('billing') ? 'Account' : 'Overview'
    } catch { return 'Overview' }
  })
  const [url, setUrl] = useState('')
  const [notice, setNotice] = useState('')
  const [scanning, setScanning] = useState(false)
  const [scanResult, setScanResult] = useState<any>(null)
  const [crawlResult, setCrawlResult] = useState<any>(null)
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const [selectedFinding, setSelectedFinding] = useState<any>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [repairFilter, setRepairFilter] = useState('All proposals')
  const [approvedFixes, setApprovedFixes] = useState<string[]>([])
  const [integrationKey, setIntegrationKey] = useState('')
  const [integrationTesting, setIntegrationTesting] = useState('')
  const [integrationResult, setIntegrationResult] = useState<Record<string, any>>({})
  const [repairAdminKey, setRepairAdminKey] = useState('')
  const [repairSiteUrl, setRepairSiteUrl] = useState('')
  const [repairTarget, setRepairTarget] = useState('')
  const [repairTitle, setRepairTitle] = useState('')
  const [repairDescription, setRepairDescription] = useState('')
  const [repairJob, setRepairJob] = useState<any>(null)
  const [repairApprovalToken, setRepairApprovalToken] = useState('')
  const [repairBusy, setRepairBusy] = useState('')
  const [repairNotice, setRepairNotice] = useState('')
  const [repairSiteSecret, setRepairSiteSecret] = useState('')
  const [repairHandshakeEndpoint, setRepairHandshakeEndpoint] = useState('')
  const [repairSecretVersion, setRepairSecretVersion] = useState<number | null>(null)
  const [repairHistory, setRepairHistory] = useState<any[]>([])
  const [repairHistoryLoaded, setRepairHistoryLoaded] = useState(false)
  const [accountUser, setAccountUser] = useState<any>(null)
  const [accountUsage, setAccountUsage] = useState<any>(null)
  const [authChecked, setAuthChecked] = useState(false)
  const [showApp, setShowApp] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      return params.has('verify_token') || params.has('reset_token') || params.has('billing') || params.has('app')
    } catch { return false }
  })
  useEffect(() => {
    fetch('/api/auth').then(async r => { if (r.ok) { const d = await r.json(); setAccountUser(d.user); setAccountUsage(d.usage) } }).catch(() => {}).finally(() => setAuthChecked(true))
  }, [])
  async function repairRequest(payload:any) {
    if (!repairAdminKey.trim()) throw new Error('Enter the private INTEGRATION_ADMIN_KEY first.')
    const response = await fetch('/api/repairs', {method:'POST',headers:{'Content-Type':'application/json','X-Zaintok-Admin-Key':repairAdminKey},body:JSON.stringify({site_url:repairSiteUrl,...payload})})
    const raw = await response.text(); let data:any
    try { data = JSON.parse(raw) } catch { data = {error: raw.slice(0,240) || 'Repair API returned an empty response.'} }
    if (!response.ok || data.ok !== true) throw new Error(data.error || `Repair API returned HTTP ${response.status}.`)
    return data
  }
  async function registerRepairSite() {
    if (!repairSiteUrl.trim()) { setRepairNotice('Enter the website URL first.'); return }
    setRepairBusy('register'); setRepairNotice('')
    try { const data = await repairRequest({action:'register-site'}); setRepairSiteSecret(data.site_secret); setRepairHandshakeEndpoint(data.handshake_endpoint); setRepairSecretVersion(data.secret_version ?? null); if (!repairTarget) setRepairTarget(repairSiteUrl.replace(/\/$/,'') + '/'); setRepairNotice(data.message) }
    catch (error:any) { setRepairNotice(error.message || 'Website could not be registered.') } finally { setRepairBusy('') }
  }
  async function rotateRepairSiteSecret() {
    if (!repairSiteUrl.trim()) { setRepairNotice('Enter the website URL first.'); return }
    if (!window.confirm('Rotate this website secret?\n\nThe old secret will stop working immediately. You must paste the new secret into the Zaintok plugin on this website right away, or the plugin cannot connect.')) return
    setRepairBusy('rotate'); setRepairNotice('')
    try { const data = await repairRequest({action:'rotate-site-secret'}); setRepairSiteSecret(data.site_secret); setRepairHandshakeEndpoint(data.handshake_endpoint); setRepairSecretVersion(data.secret_version ?? null); setRepairNotice(data.message) }
    catch (error:any) { setRepairNotice(error.message || 'Site secret could not be rotated.') } finally { setRepairBusy('') }
  }
  async function loadRepairHistory(silent = false) {
    if (!repairSiteUrl.trim()) { if (!silent) setRepairNotice('Enter the website URL first.'); return }
    if (!silent) { setRepairBusy('history'); setRepairNotice('') }
    try {
      const data = await repairRequest({action:'history',limit:50})
      setRepairHistory(data.jobs || data.history || []); setRepairHistoryLoaded(true)
      if (!silent) setRepairNotice((data.jobs || []).length ? 'Repair history loaded for this website.' : 'No repair history yet for this website.')
    } catch (error:any) { if (!silent) setRepairNotice(error.message || 'Repair history could not be loaded.') }
    finally { if (!silent) setRepairBusy('') }
  }
  async function prepareRollbackPreview(job:any) {
    if (!job?.backup_id) { setRepairNotice('This repair has no backup ID, so rollback preview is not available.'); return }
    if (job.already_rolled_back) { setRepairNotice('This backup has already been rolled back.'); return }
    setRepairBusy('rollback-preview-' + job.id); setRepairApprovalToken(''); setRepairNotice('')
    try {
      const data = await repairRequest({action:'create-rollback-preview',target:job.target,backup_id:job.backup_id})
      setRepairJob(data.job)
      setRepairNotice('Rollback preview job queued. Nothing has been rolled back. Run Sync now in WordPress, then Check queue result here and review current vs restore values.')
      if (repairHistoryLoaded) await loadRepairHistory(true)
    } catch (error:any) { setRepairNotice(error.message || 'Rollback preview could not be created.') }
    finally { setRepairBusy('') }
  }
  async function prepareRepairPreview() {
    setRepairBusy('preview'); setRepairApprovalToken(''); setRepairNotice('')
    try { const data = await repairRequest({action:'create-preview',target:repairTarget,title:repairTitle,description:repairDescription}); setRepairJob(data.job); setRepairNotice(data.message + ' Then run Sync now in WordPress and check the queue result here.') }
    catch (error:any) { setRepairNotice(error.message || 'Preview job could not be created.') } finally { setRepairBusy('') }
  }
  async function checkRepairQueue() {
    if (!repairJob?.id) { setRepairNotice('Prepare a preview first.'); return }
    setRepairBusy('check'); setRepairNotice('')
    try {
      const data = await repairRequest({action:'job',job_id:repairJob.id}); setRepairJob(data.job)
      if (data.job.status === 'completed' && (data.job.result?.preview || data.job.result?.rollback_preview) && !repairApprovalToken) {
        const tokenData = await repairRequest({action:'approval-token',job_id:data.job.id}); setRepairApprovalToken(tokenData.approval_token); setRepairJob(tokenData.job)
        setRepairNotice(data.job.action === 'rollback-preview'
          ? 'Rollback preview completed. Review current vs restore values. Nothing has been rolled back yet; approve only if the restore values are correct.'
          : 'Preview completed. Review current vs proposed values, then approve only if they are correct.')
      } else setRepairNotice(`Queue result: ${data.job.status}. ${data.job.result?.message || 'Run Sync now in WordPress, then check again.'}`)
      if (repairHistoryLoaded) await loadRepairHistory(true)
    } catch (error:any) { setRepairNotice(error.message || 'Queue result could not be checked.') } finally { setRepairBusy('') }
  }
  async function approveRepair() {
    if (!repairJob?.id || !repairApprovalToken) { setRepairNotice('A successful preview and approval token are required first.'); return }
    if (repairJob.action === 'rollback-preview' && !window.confirm('Approve this exact rollback preview?\n\nThis queues a rollback that restores the backup title and description shown in the preview. Run Sync now in WordPress afterwards to apply it.')) return
    setRepairBusy('approve'); setRepairNotice('')
    try { const data = await repairRequest({action:'approve',job_id:repairJob.id,approval_token:repairApprovalToken}); setRepairJob(data.job); setRepairApprovalToken(''); setRepairNotice(data.message + ' Run Sync now in WordPress, then check the queue result here.'); if (repairHistoryLoaded) await loadRepairHistory(true) }
    catch (error:any) { setRepairNotice(error.message || 'Repair could not be approved.') } finally { setRepairBusy('') }
  }
  async function testIntegration(platform: 'wordpress' | 'github' | 'cloudflare') {
    if (!integrationKey.trim()) {
      setNotice('Enter the private integration test key configured in Cloudflare Pages.')
      return
    }
    setIntegrationTesting(platform)
    setIntegrationResult(current => ({ ...current, [platform]: null }))
    try {
      const response = await fetch('/api/integrations/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Zaintok-Admin-Key': integrationKey },
        body: JSON.stringify({ platform })
      })
      const raw = await response.text()
      let data: any
      try { data = JSON.parse(raw) } catch { data = { error: raw.slice(0, 240) || 'The API returned an empty or non-JSON response.' } }
      const result = { ...data, httpStatus: response.status, ok: response.ok && data.ok === true }
      setIntegrationResult(current => ({ ...current, [platform]: result }))
      setNotice(data.message || data.error || `Connection test returned HTTP ${response.status}.`)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown network error.'
      const result = { ok: false, message: `Connection test could not reach the Zaintok API: ${message}` }
      setIntegrationResult(current => ({ ...current, [platform]: result }))
      setNotice(result.message)
    } finally {
      setIntegrationTesting('')
    }
  }
  const isOverview = active === 'Overview'
  async function crawlWebsite() {
    if (!accountUser) { setActive('Account'); setNotice('Sign in or create a free account to run a full website crawl.'); return }
    const normalized = url.trim()
    if (!/^https?:\/\/.+\..+/.test(normalized)) {
      setNotice('Please enter a valid website URL, including https://')
      return
    }
    try { new URL(normalized) } catch {
      setNotice('Please enter a valid website URL, including https://')
      return
    }
    setScanning(true)
    setCrawlResult(null)
    setNotice('Crawling internal pages… This may take a little time.')
    try {
      const response = await fetch('/api/crawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: normalized, maxPages: 50 })
      })
      const raw = await response.text()
      let data: any
      try { data = JSON.parse(raw) } catch { data = { error: raw.slice(0, 300) || 'The crawl API returned an empty response.' } }
      if (!response.ok) throw new Error(data.error || `Crawl API returned HTTP ${response.status}.`)
      if (!data || !Array.isArray(data.pages)) throw new Error(data.error || `Crawl API returned an unexpected response (HTTP ${response.status}).`)
      setCrawlResult(data)
      setNotice('Full website crawl completed. Review page-level findings below.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The website crawl could not be completed.')
    } finally {
      setScanning(false)
    }
  }
  async function connect() {
    const normalized = url.trim()
    if (!/^https?:\/\/.+\..+/.test(normalized)) {
      setNotice('Please enter a valid website URL, including https://')
      return
    }
    try { new URL(normalized) } catch {
      setNotice('Please enter a valid website URL, including https://')
      return
    }
    setScanning(true)
    setScanResult(null)
    setNotice('Scanning homepage technical signals…')
    try {
      const response = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: normalized })
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The scan could not be completed.')
      setScanResult(data)
      setNotice('Scan completed. Review the findings below.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The scan could not be completed.')
    } finally {
      setScanning(false)
    }
  }
  const legalPage = legalPageFromSearch(window.location.search)
  if (legalPage) return <LegalPageView page={legalPage} />
  if (!authChecked && !showApp) return <div className="landing-splash">Loading Zaintok…</div>
  if (!accountUser && !showApp) return <LandingPage
    onGetStarted={() => { setActive('Account'); setShowApp(true) }}
    onSignIn={() => { setActive('Account'); setShowApp(true) }} />
  return <div className="app-shell">
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
      <div className="brand"><div className="brand-mark">Z</div><span>zaintok</span><button className="close-menu" onClick={() => setMenuOpen(false)}><X size={18}/></button></div>
      <div className="workspace"><div className="workspace-icon">W</div><div><b>Workspace</b><small>Personal workspace</small></div><ChevronDown size={15}/></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{nav.map(item => <button key={item.label} onClick={() => {setActive(item.label);setMenuOpen(false)}} className={active === item.label ? 'nav-item active' : 'nav-item'}><item.icon size={18}/><span>{item.label}</span>{item.label === 'AI Repair Center' && <span className="soon">NEW</span>}</button>)}</nav>
      <div className="sidebar-bottom">
        <button className="nav-item" onClick={() => setActive('Settings')}><Settings size={18}/>Settings</button>
        <div className="help-card"><div className="help-icon"><CircleHelp size={18}/></div><b>Need a hand?</b><p>Explore the Zaintok workspace preview.</p><button onClick={() => setNotice('Help center will be available in a future release.')}>Visit help center <ArrowUpRight size={14}/></button></div>
        <button className="profile" style={{background:'none',border:0,borderTop:'1px solid #ffffff15',width:'100%',textAlign:'left',cursor:'pointer'}} onClick={() => setActive('Account')}><div className="avatar">{accountUser ? accountUser.name.slice(0,1).toUpperCase() : 'Z'}</div><div><b>{accountUser ? accountUser.name : 'Sign in'}</b><small>{accountUser ? String(accountUser.plan).toUpperCase() + ' plan' : 'Free account'}</small></div><ChevronDown size={16}/></button>
      </div>
    </aside>
    {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}
    <main className="main">
      <header className="topbar"><button className="mobile-menu" onClick={() => setMenuOpen(true)}><Menu/></button><div className="crumb">Workspace <span>/</span> <b>{active}</b></div><div className="top-actions"><span className="preview-pill"><span/> Preview environment</span><button className="icon-button"><CircleHelp size={18}/></button><div className="mini-avatar">Z</div></div></header>
      {isOverview ? <div className="content">
        <div className="welcome-row"><div><div className="eyebrow"><Sparkles size={14}/> AI WEBSITE INTELLIGENCE</div><h1>Good to see you.</h1><p className="subhead">Your website intelligence starts here. Connect a site to begin.</p></div><button className="date-button">Last 30 days <ChevronDown size={15}/></button></div>
        <section className="hero">
          <div className="hero-copy"><div className="hero-tag"><Zap size={14}/> YOUR WEBSITE, UNDERSTOOD</div><h2>From website issues<br/>to <span>intelligent action.</span></h2><p>Scan, diagnose, repair and verify — all from one intelligent workspace.</p><div className="connect-form"><Link2 size={18}/><input value={url} onChange={e => {setUrl(e.target.value);setNotice('')}} onKeyDown={e => e.key === 'Enter' && connect()} placeholder="https://yourwebsite.com"/><button onClick={connect} disabled={scanning}>{scanning ? "Working…" : "Homepage scan"} <ArrowUpRight size={16}/></button><button className="crawl-button" onClick={crawlWebsite} disabled={scanning}>{scanning ? "Crawling…" : "Full website crawl"} <Globe2 size={15}/></button></div>{notice && <div className="notice">{notice}</div>}<small className="safe-note"><LockKeyhole size={13}/> Your website won't be changed in this preview.</small></div>
          <div className="hero-art"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="glow-core"><div className="core-z">Z</div></div><div className="float-card scan-card"><span className="dot blue-dot"/><div><b>Website intelligence</b><small>Ready to get started</small></div></div><div className="float-card shield-card"><ShieldCheck size={18}/><span>Safe by design</span></div><div className="float-card ai-card"><Sparkles size={16}/><span>AI powered</span></div></div>
        </section>
        {crawlResult && <section className="scan-results crawl-results">
          <div className="scan-results-head">
            <div><div className="eyebrow"><Globe2 size={14}/> FULL WEBSITE CRAWL</div><h3>Website crawl report</h3><p>{crawlResult.url} · {new Date(crawlResult.scannedAt).toLocaleString()}</p></div>
            <div className="crawl-head-actions"><div className="scan-score"><strong>{crawlResult.summary?.pagesCrawled ?? 0}</strong><span>pages crawled</span></div><button className="analyze-button" onClick={() => setAnalysisOpen(v => !v)}><Sparkles size={14}/>{analysisOpen ? 'Hide diagnosis' : 'Analyze root causes'}</button></div>
          </div>
          <div className="scan-summary">
            <div><b>{crawlResult.summary?.pagesCrawled ?? 0}</b><span>Pages crawled</span></div>
            <div><b>{crawlResult.summary?.warnings ?? 0}</b><span>Warnings</span></div>
            <div><b>{crawlResult.summary?.errors ?? 0}</b><span>Errors</span></div>
          </div>
          <p className="scan-disclaimer">{crawlResult.note} {crawlResult.hasMore ? 'The page limit was reached with more URLs remaining; run another crawl to continue.' : ''}</p>
          <ScorePanel result={crawlResult} /><FetchEvidencePanel result={crawlResult} />
          {analysisOpen && <section className="diagnosis-panel"><div className="cluster-intelligence"><div className="cluster-intelligence-head"><div><div className="eyebrow"><Sparkles size={14}/> ROOT CAUSE INTELLIGENCE 2.0</div><h3>Repeated problems, separated from shared causes</h3><p>Exact duplicate content is grouped as a confirmed duplicate. Repeated audit rules are shown separately as patterns, not assumed to share one technical cause.</p></div><span className="diagnosis-count">{buildRootCauseClusters(crawlResult).duplicateGroups.length} confirmed groups</span></div><div className="cluster-stats"><div><b>{buildRootCauseClusters(crawlResult).duplicateGroups.length}</b><span>Duplicate groups</span></div><div><b>{buildRootCauseClusters(crawlResult).duplicateGroups.reduce((n:number,g:any)=>n+g.count,0)}</b><span>Pages in duplicate groups</span></div><div><b>{buildRootCauseClusters(crawlResult).recurringPatterns.length}</b><span>Recurring patterns</span></div></div>{buildRootCauseClusters(crawlResult).duplicateGroups.length>0 && <div className="cluster-section"><h4>Confirmed duplicate groups</h4>{buildRootCauseClusters(crawlResult).duplicateGroups.map((g:any)=><article className="cluster-card" key={g.id}><div className="cluster-card-head"><b>{g.label}</b><span className="cluster-confirmed">Exact match · High confidence</span><span className="affected-count">{g.count} pages</span></div><p className="cluster-cause">{g.cause}</p><div className="cluster-sample">{g.sample}</div><p className="cluster-action"><b>Suggested fix:</b> {g.action}</p><details><summary>Show pages in this group</summary><ul>{g.pages.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></li>)}</ul></details></article>)}</div>}{buildRootCauseClusters(crawlResult).recurringPatterns.length>0 && <div className="cluster-section"><h4>Recurring audit patterns</h4>{buildRootCauseClusters(crawlResult).recurringPatterns.map((p:any)=><article className="cluster-card pattern-card" key={p.id}><div className="cluster-card-head"><b>{p.label}</b><span className="cluster-pattern">Repeated rule · Review</span><span className="affected-count">{p.uniquePages} pages</span></div><p className="cluster-cause">{p.explanation}</p><p className="cluster-action"><b>Evidence:</b> {p.count} findings across {p.uniquePages} unique pages.</p><details><summary>Show affected pages</summary><ul>{p.pages.map((page:any,i:number)=><li key={page.url+"-"+i}><a href={page.url} target="_blank" rel="noopener noreferrer">{page.url}</a></li>)}</ul></details></article>)}</div>}{buildRootCauseClusters(crawlResult).duplicateGroups.length===0 && buildRootCauseClusters(crawlResult).recurringPatterns.length===0 && <div className="diagnosis-empty">No multi-page duplicate groups or recurring patterns detected.</div>}<p className="cluster-footnote">Duplicate groups use exact normalized title/description text. Recurring patterns group repeated checks only; they do not prove a common template, plugin or configuration cause.</p></div><div className="diagnosis-heading"><div><div className="eyebrow"><Sparkles size={14}/> RULE-BASED ROOT CAUSE ANALYSIS</div><h3>What is causing these warnings?</h3><p>Findings are grouped by issue type so repeated problems can be prioritized.</p></div><span className="diagnosis-count">{buildDiagnosis(crawlResult).length} issue types</span></div>{buildDiagnosis(crawlResult).length === 0 ? <div className="diagnosis-empty"><CheckCircle2 size={20}/>No warnings or errors were found in this crawl.</div> : <div className="diagnosis-list">{buildDiagnosis(crawlResult).map((item:any)=><article className="diagnosis-item" key={item.id}><div className="diagnosis-item-top"><b>{item.label}</b><span className={'priority priority-'+item.priority.toLowerCase()}>{item.priority} priority</span><span className="affected-count">{item.pages.length} page(s)</span></div><div className="diagnosis-grid"><div><small>LIKELY ROOT CAUSE</small><p>{item.cause}</p></div><div><small>RECOMMENDED ACTION</small><p>{item.action}</p></div></div><div className="diagnosis-intelligence"><div><small>CONFIDENCE</small><b className={"confidence-"+item.confidence.toLowerCase()}>{item.confidence}</b></div><div><small>IMPACT SCOPE</small><b>{item.scope}</b></div><div><small>AFFECTED PAGES</small><b>{item.affected} / {crawlResult.summary?.pagesCrawled ?? 0} ({item.ratio}%)</b></div></div><div className="diagnosis-evidence"><b>CRAWL EVIDENCE</b>{item.evidence.map((evidence:string,index:number)=><span key={index}>{evidence}</span>)}</div><div className="diagnosis-dependency"><b>FIX ORDER</b><p>{item.dependency}</p></div><p className="diagnosis-note">{item.note}</p><details><summary>View affected pages</summary><ul>{item.pages.map((finding:any)=><li className="affected-page-row" key={`${finding.url}-${finding.check.id}`}><a href={finding.url} target="_blank" rel="noopener noreferrer">{finding.url}</a><button type="button" onClick={() => setSelectedFinding({page:finding.page,check:finding.check,rule:finding.rule})}>{selectedFinding?.page === finding.url && selectedFinding?.check?.id === finding.check.id ? "Selected" : "View details"}</button></li>)}</ul></details></article>)}</div>}{selectedFinding && <div className="finding-detail-wrap">{<div className="finding-detail" aria-live="polite"><div className="finding-detail-head"><div><div className="eyebrow"><FileSearch size={13}/> PAGE-LEVEL FINDING</div><h4>{selectedFinding.check.label}</h4><p>{selectedFinding.page.url}</p></div><button type="button" onClick={() => setSelectedFinding(null)}>Close</button></div><div className="finding-page-snapshot"><h5>THIS PAGE’S DATA</h5><div><small>PAGE TITLE</small><p>{selectedFinding.page.title || 'No title found'}</p></div><div><small>META DESCRIPTION</small><p>{selectedFinding.page.description || 'No meta description found'}</p></div><div><small>H1 / H2 HEADINGS</small><p>{selectedFinding.page.h1Count ?? 0} H1 · {selectedFinding.page.h2Count ?? 0} H2</p></div><div><small>HTTP STATUS</small><p>{selectedFinding.page.status || 'Fetch error'}</p></div></div>{(selectedFinding.check.id === 'duplicate-description' || selectedFinding.check.id === 'duplicate-title') && <div className="finding-page-snapshot"><h5>OTHER PAGES WITH THE SAME {selectedFinding.check.id === 'duplicate-description' ? 'META DESCRIPTION' : 'TITLE'}</h5>{crawlResult.pages.filter((p:any) => p.url !== selectedFinding.page.url && (selectedFinding.check.id === 'duplicate-description' ? (p.description || '').trim().toLowerCase() === (selectedFinding.page.description || '').trim().toLowerCase() : (p.title || '').trim().toLowerCase() === (selectedFinding.page.title || '').trim().toLowerCase())).map((p:any)=><p key={p.url}>{p.url}</p>)}</div>}<div className="finding-detail-grid"><div><small>SEVERITY</small><b>{selectedFinding.check.status.toUpperCase()} · {selectedFinding.rule.priority} PRIORITY</b></div><div><small>CRAWLER FINDING</small><p>{selectedFinding.check.detail}</p></div><div><small>LIKELY CAUSE</small><p>{selectedFinding.rule.cause}</p></div><div><small>RECOMMENDED ACTION</small><p>{selectedFinding.rule.action}</p></div></div><p className="finding-detail-note">{selectedFinding.rule.note} Recommendations are guidance only; verify the page and approve any change yourself.</p></div>}</div>}<p className="diagnosis-footnote">This first version uses transparent rule-based analysis. It does not change your website, verify Google ranking impact, or apply fixes automatically. Review every recommendation before making changes.</p></section>}
          {crawlResult.linkAnalysis && <section className="panel" style={{marginTop:18,padding:18}}>
            <div className="panel-heading"><div><h3>Internal link intelligence</h3><p>Links found on crawled pages. Unresolved targets were not confirmed as broken.</p></div><span className="workflow-badge">LINK GRAPH</span></div>
            <div className="scan-summary">
              <div><b>{crawlResult.linkAnalysis.totalInternalLinks}</b><span>Internal links</span></div>
              <div><b>{crawlResult.linkAnalysis.uniqueTargets}</b><span>Unique targets</span></div>
              <div><b>{crawlResult.linkAnalysis.confirmedBrokenLinks}</b><span>Confirmed broken</span></div>
              <div><b>{crawlResult.linkAnalysis.unresolvedLinks}</b><span>Not verified</span></div>
            </div>
            <div className="diagnosis-grid" style={{marginTop:16}}>
              <div><h4>Potential orphan pages ({crawlResult.linkAnalysis.orphanPages.length})</h4>
                {crawlResult.linkAnalysis.orphanPages.length ? crawlResult.linkAnalysis.orphanPages.map((p:any)=><p key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.title}</a></p>) : <p>No orphan pages detected among successfully crawled pages.</p>}
              </div>
              <div><h4>Most internally linked pages</h4>
                {crawlResult.linkAnalysis.topLinkedPages.length ? crawlResult.linkAnalysis.topLinkedPages.map((p:any)=><p key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.title}</a> · {p.inbound} inbound</p>) : <p>No inbound internal links detected.</p>}
              </div>
            </div>
            {crawlResult.linkAnalysis.pagesWithoutOutgoing.length>0 && <details style={{marginTop:12}}><summary>Pages with no outgoing internal links ({crawlResult.linkAnalysis.pagesWithoutOutgoing.length})</summary><ul>{crawlResult.linkAnalysis.pagesWithoutOutgoing.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></li>)}</ul></details>}
            <p className="scan-disclaimer">Orphan detection is limited to links discovered within this crawl and its page limit. Links not crawled are labelled unverified, not broken.</p>
          </section>}
          {crawlResult.indexability && <section className="panel" style={{marginTop:18,padding:18}}>
            <div className="panel-heading"><div><h3>Indexability & sitemap audit</h3><p>Robots directives and sitemap coverage found during this crawl.</p></div><span className="workflow-badge">TECHNICAL SEO</span></div>
            <div className="scan-summary">
              <div><b>{crawlResult.indexability.robotsTxt.found ? 'Found' : 'Not found'}</b><span>robots.txt · HTTP {crawlResult.indexability.robotsTxt.status || '—'}</span></div>
              <div><b>{crawlResult.indexability.sitemap.urlCount}</b><span>Sitemap URLs</span></div>
              <div><b>{crawlResult.indexability.pagesWithNoindex.length}</b><span>Noindex pages</span></div>
              <div><b>{crawlResult.indexability.crawledPagesMissingFromSitemap.length}</b><span>Crawled pages missing from sitemap</span></div>
            </div>
            <div className="diagnosis-grid" style={{marginTop:16}}>
              <div><h4>Pages with noindex</h4>
                {crawlResult.indexability.pagesWithNoindex.length ? crawlResult.indexability.pagesWithNoindex.map((p:any)=><p key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></p>) : <p>No noindex directives detected on crawled pages.</p>}
              </div>
              <div><h4>Pages not listed in sitemap</h4>
                {crawlResult.indexability.crawledPagesMissingFromSitemap.length ? crawlResult.indexability.crawledPagesMissingFromSitemap.slice(0,10).map((p:any)=><p key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></p>) : <p>All successfully crawled pages were found in the parsed sitemap.</p>}
              </div>
            </div>
            {crawlResult.indexability.canonicalIssues.length>0 && <details style={{marginTop:12}}><summary>Canonical URLs to review ({crawlResult.indexability.canonicalIssues.length})</summary><ul>{crawlResult.indexability.canonicalIssues.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a> → {p.canonical} · {p.issue}</li>)}</ul></details>}
            {crawlResult.indexability.sitemapUrlsNotCrawled.length>0 && <details style={{marginTop:12}}><summary>Sitemap URLs not crawled ({crawlResult.indexability.sitemapUrlsNotCrawled.length})</summary><ul>{crawlResult.indexability.sitemapUrlsNotCrawled.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></li>)}</ul></details>}
            {crawlResult.indexability.sitemap.errors.length>0 && <div className="notice">{crawlResult.indexability.sitemap.errors.join(' · ')}</div>}
            <p className="scan-disclaimer">Sitemap comparison uses same-origin sitemap URLs parsed in this run (up to 1,000 entries). A URL missing from the sitemap is a review item, not automatically an indexing error.</p>
          </section>}
          <div className="crawl-page-list">{crawlResult.pages?.map((page: any) => <details className="crawl-page" key={page.url}>
            <summary><span className={page.status >= 200 && page.status < 400 ? 'crawl-http good' : 'crawl-http bad'}>{page.status || 'ERR'}</span><span className="crawl-page-title">{page.title || page.url}</span><span className="crawl-page-url">{page.url}</span><span className="crawl-page-count">{page.checks?.filter((c: any) => c.status !== 'pass').length || 0} issues</span></summary>
            <div className="crawl-checks">{page.checks?.map((item: any) => <div className="scan-check" key={item.id}><span className={`check-status ${item.status}`}>{item.status === 'pass' ? <CheckCircle2 size={15}/> : item.status === 'error' ? <X size={15}/> : <CircleHelp size={15}/>}</span><div><b>{item.label}</b><p>{item.detail}</p></div><span className={`status-label ${item.status}`}>{item.status}</span></div>)}</div>
          </details>)}</div>
          {crawlResult.brokenLinks?.length > 0 && <div className="crawl-broken"><b>Pages with fetch errors / broken responses</b>{crawlResult.brokenLinks.map((item: any) => <p key={item.url}>{item.status || 'Error'} · {item.url}</p>)}</div>}
        </section>}
        {scanResult && <section className="scan-results">
          <div className="scan-results-head">
            <div><div className="eyebrow"><FileSearch size={14}/> FIRST TECHNICAL SCAN</div><h3>Scan results</h3><p>{scanResult.url} · HTTP {scanResult.httpStatus} · {new Date(scanResult.scannedAt).toLocaleString()}</p></div>
            <div className="scan-score"><strong>{scanResult.summary?.passed ?? 0}</strong><span>checks passed</span></div>
          </div>
          <div className="scan-summary">
            <div><b>{scanResult.summary?.passed ?? 0}</b><span>Passed</span></div>
            <div><b>{scanResult.summary?.warnings ?? 0}</b><span>Warnings</span></div>
            <div><b>{scanResult.summary?.errors ?? 0}</b><span>Errors</span></div>
          </div>
          <div className="scan-check-list">{scanResult.checks?.map((item: any) => <div className="scan-check" key={item.id}>
            <span className={`check-status ${item.status}`}>{item.status === 'pass' ? <CheckCircle2 size={16}/> : item.status === 'error' ? <X size={16}/> : <CircleHelp size={16}/>}</span>
            <div><b>{item.label}</b><p>{item.detail}</p></div>
            <span className={`status-label ${item.status}`}>{item.status}</span>
          </div>)}</div>
          <p className="scan-disclaimer">{scanResult.note || 'Initial homepage scan only. This is not a full-site crawl or ranking prediction.'}</p>
        </section>}
        <div className="section-heading"><div><h3>Workspace overview</h3><p>Your website performance at a glance</p></div><span className="muted-label">AWAITING FIRST SCAN</span></div>
        <div className="metric-grid">{metrics.map((m,i)=><div className="metric-card" key={m.label}><div className="metric-top"><span>{m.label}</span><div className={`metric-icon tone-${i}`}><m.icon size={17}/></div></div><strong>{m.value}</strong><small>{m.note}</small></div>)}</div>
        <div className="lower-grid"><section className="panel workflow-panel"><div className="panel-heading"><div><h3>How Zaintok works</h3><p>A safer workflow for website improvement</p></div><span className="workflow-badge">4-STEP WORKFLOW</span></div><div className="workflow-list">{steps.map((s,i)=><div className="workflow-step" key={s[0]}><div className="step-number">{s[0]}</div><div className="step-copy"><b>{s[1]}</b><small>{s[2]}</small></div>{i < 3 && <div className="step-line"/>}</div>)}</div></section><section className="panel activity-panel"><div className="panel-heading"><div><h3>Recent activity</h3><p>Your latest workspace updates</p></div><button className="more-button">•••</button></div><div className="empty-activity"><div className="empty-icon"><Activity size={22}/></div><b>No activity yet</b><p>Connect a website to start building your activity history.</p></div></section></div>
        <footer>© 2026 Zaintok <span>SCAN · FIX · GROW</span><span><a href="/?page=terms">Terms</a> · <a href="/?page=privacy">Privacy</a> · <a href="/?page=refund">Refunds</a></span></footer>
      </div> : active === 'Site Audit' ? <div className="content placeholder-view">
        <div className="eyebrow"><Globe2 size={14}/> FULL WEBSITE AUDIT</div>
        <h1>Site Audit</h1>
        <p className="subhead">Crawl your website, review page-level findings and investigate root causes.</p>
        <section className="panel">
          <div className="panel-heading"><div><h3>Start a full website crawl</h3><p>Enter the website URL you want Zaintok to inspect.</p></div></div>
          <div className="connect-form"><Link2 size={18}/><input value={url} onChange={e => {setUrl(e.target.value);setNotice('')}} onKeyDown={e => e.key === 'Enter' && crawlWebsite()} placeholder="https://yourwebsite.com"/><button className="crawl-button" onClick={crawlWebsite} disabled={scanning}>{scanning ? "Crawling…" : "Full website crawl"} <Globe2 size={15}/></button></div>
          {notice && <div className="notice">{notice}</div>}
          <small className="safe-note"><LockKeyhole size={13}/> Read-only crawl. Zaintok will not change your website.</small>
        </section>
                {crawlResult && <section className="scan-results crawl-results">
                  <div className="scan-results-head">
                    <div><div className="eyebrow"><Globe2 size={14}/> FULL WEBSITE CRAWL</div><h3>Website crawl report</h3><p>{crawlResult.url} · {new Date(crawlResult.scannedAt).toLocaleString()}</p></div>
                    <div className="crawl-head-actions"><div className="scan-score"><strong>{crawlResult.summary?.pagesCrawled ?? 0}</strong><span>pages crawled</span></div><button className="analyze-button" onClick={() => setAnalysisOpen(v => !v)}><Sparkles size={14}/>{analysisOpen ? 'Hide diagnosis' : 'Analyze root causes'}</button></div>
                  </div>
                  <div className="scan-summary">
                    <div><b>{crawlResult.summary?.pagesCrawled ?? 0}</b><span>Pages crawled</span></div>
                    <div><b>{crawlResult.summary?.warnings ?? 0}</b><span>Warnings</span></div>
                    <div><b>{crawlResult.summary?.errors ?? 0}</b><span>Errors</span></div>
                  </div>
                  <p className="scan-disclaimer">{crawlResult.note} {crawlResult.hasMore ? 'The page limit was reached with more URLs remaining; run another crawl to continue.' : ''}</p>
                  <ScorePanel result={crawlResult} /><FetchEvidencePanel result={crawlResult} />
                  {analysisOpen && <section className="diagnosis-panel"><div className="cluster-intelligence"><div className="cluster-intelligence-head"><div><div className="eyebrow"><Sparkles size={14}/> ROOT CAUSE INTELLIGENCE 2.0</div><h3>Repeated problems, separated from shared causes</h3><p>Exact duplicate content is grouped as a confirmed duplicate. Repeated audit rules are shown separately as patterns, not assumed to share one technical cause.</p></div><span className="diagnosis-count">{buildRootCauseClusters(crawlResult).duplicateGroups.length} confirmed groups</span></div><div className="cluster-stats"><div><b>{buildRootCauseClusters(crawlResult).duplicateGroups.length}</b><span>Duplicate groups</span></div><div><b>{buildRootCauseClusters(crawlResult).duplicateGroups.reduce((n:number,g:any)=>n+g.count,0)}</b><span>Pages in duplicate groups</span></div><div><b>{buildRootCauseClusters(crawlResult).recurringPatterns.length}</b><span>Recurring patterns</span></div></div>{buildRootCauseClusters(crawlResult).duplicateGroups.length>0 && <div className="cluster-section"><h4>Confirmed duplicate groups</h4>{buildRootCauseClusters(crawlResult).duplicateGroups.map((g:any)=><article className="cluster-card" key={g.id}><div className="cluster-card-head"><b>{g.label}</b><span className="cluster-confirmed">Exact match · High confidence</span><span className="affected-count">{g.count} pages</span></div><p className="cluster-cause">{g.cause}</p><div className="cluster-sample">{g.sample}</div><p className="cluster-action"><b>Suggested fix:</b> {g.action}</p><details><summary>Show pages in this group</summary><ul>{g.pages.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></li>)}</ul></details></article>)}</div>}{buildRootCauseClusters(crawlResult).recurringPatterns.length>0 && <div className="cluster-section"><h4>Recurring audit patterns</h4>{buildRootCauseClusters(crawlResult).recurringPatterns.map((p:any)=><article className="cluster-card pattern-card" key={p.id}><div className="cluster-card-head"><b>{p.label}</b><span className="cluster-pattern">Repeated rule · Review</span><span className="affected-count">{p.uniquePages} pages</span></div><p className="cluster-cause">{p.explanation}</p><p className="cluster-action"><b>Evidence:</b> {p.count} findings across {p.uniquePages} unique pages.</p><details><summary>Show affected pages</summary><ul>{p.pages.map((page:any,i:number)=><li key={page.url+"-"+i}><a href={page.url} target="_blank" rel="noopener noreferrer">{page.url}</a></li>)}</ul></details></article>)}</div>}{buildRootCauseClusters(crawlResult).duplicateGroups.length===0 && buildRootCauseClusters(crawlResult).recurringPatterns.length===0 && <div className="diagnosis-empty">No multi-page duplicate groups or recurring patterns detected.</div>}<p className="cluster-footnote">Duplicate groups use exact normalized title/description text. Recurring patterns group repeated checks only; they do not prove a common template, plugin or configuration cause.</p></div><div className="diagnosis-heading"><div><div className="eyebrow"><Sparkles size={14}/> RULE-BASED ROOT CAUSE ANALYSIS</div><h3>What is causing these warnings?</h3><p>Findings are grouped by issue type so repeated problems can be prioritized.</p></div><span className="diagnosis-count">{buildDiagnosis(crawlResult).length} issue types</span></div>{buildDiagnosis(crawlResult).length === 0 ? <div className="diagnosis-empty"><CheckCircle2 size={20}/>No warnings or errors were found in this crawl.</div> : <div className="diagnosis-list">{buildDiagnosis(crawlResult).map((item:any)=><article className="diagnosis-item" key={item.id}><div className="diagnosis-item-top"><b>{item.label}</b><span className={'priority priority-'+item.priority.toLowerCase()}>{item.priority} priority</span><span className="affected-count">{item.pages.length} page(s)</span></div><div className="diagnosis-grid"><div><small>LIKELY ROOT CAUSE</small><p>{item.cause}</p></div><div><small>RECOMMENDED ACTION</small><p>{item.action}</p></div></div><div className="diagnosis-intelligence"><div><small>CONFIDENCE</small><b className={"confidence-"+item.confidence.toLowerCase()}>{item.confidence}</b></div><div><small>IMPACT SCOPE</small><b>{item.scope}</b></div><div><small>AFFECTED PAGES</small><b>{item.affected} / {crawlResult.summary?.pagesCrawled ?? 0} ({item.ratio}%)</b></div></div><div className="diagnosis-evidence"><b>CRAWL EVIDENCE</b>{item.evidence.map((evidence:string,index:number)=><span key={index}>{evidence}</span>)}</div><div className="diagnosis-dependency"><b>FIX ORDER</b><p>{item.dependency}</p></div><p className="diagnosis-note">{item.note}</p><details><summary>View affected pages</summary><ul>{item.pages.map((finding:any)=><li className="affected-page-row" key={`${finding.url}-${finding.check.id}`}><a href={finding.url} target="_blank" rel="noopener noreferrer">{finding.url}</a><button type="button" onClick={() => setSelectedFinding({page:finding.page,check:finding.check,rule:finding.rule})}>{selectedFinding?.page === finding.url && selectedFinding?.check?.id === finding.check.id ? "Selected" : "View details"}</button></li>)}</ul></details></article>)}</div>}{selectedFinding && <div className="finding-detail-wrap">{<div className="finding-detail" aria-live="polite"><div className="finding-detail-head"><div><div className="eyebrow"><FileSearch size={13}/> PAGE-LEVEL FINDING</div><h4>{selectedFinding.check.label}</h4><p>{selectedFinding.page.url}</p></div><button type="button" onClick={() => setSelectedFinding(null)}>Close</button></div><div className="finding-page-snapshot"><h5>THIS PAGE’S DATA</h5><div><small>PAGE TITLE</small><p>{selectedFinding.page.title || 'No title found'}</p></div><div><small>META DESCRIPTION</small><p>{selectedFinding.page.description || 'No meta description found'}</p></div><div><small>H1 / H2 HEADINGS</small><p>{selectedFinding.page.h1Count ?? 0} H1 · {selectedFinding.page.h2Count ?? 0} H2</p></div><div><small>HTTP STATUS</small><p>{selectedFinding.page.status || 'Fetch error'}</p></div></div>{(selectedFinding.check.id === 'duplicate-description' || selectedFinding.check.id === 'duplicate-title') && <div className="finding-page-snapshot"><h5>OTHER PAGES WITH THE SAME {selectedFinding.check.id === 'duplicate-description' ? 'META DESCRIPTION' : 'TITLE'}</h5>{crawlResult.pages.filter((p:any) => p.url !== selectedFinding.page.url && (selectedFinding.check.id === 'duplicate-description' ? (p.description || '').trim().toLowerCase() === (selectedFinding.page.description || '').trim().toLowerCase() : (p.title || '').trim().toLowerCase() === (selectedFinding.page.title || '').trim().toLowerCase())).map((p:any)=><p key={p.url}>{p.url}</p>)}</div>}<div className="finding-detail-grid"><div><small>SEVERITY</small><b>{selectedFinding.check.status.toUpperCase()} · {selectedFinding.rule.priority} PRIORITY</b></div><div><small>CRAWLER FINDING</small><p>{selectedFinding.check.detail}</p></div><div><small>LIKELY CAUSE</small><p>{selectedFinding.rule.cause}</p></div><div><small>RECOMMENDED ACTION</small><p>{selectedFinding.rule.action}</p></div></div><p className="finding-detail-note">{selectedFinding.rule.note} Recommendations are guidance only; verify the page and approve any change yourself.</p></div>}</div>}<p className="diagnosis-footnote">This first version uses transparent rule-based analysis. It does not change your website, verify Google ranking impact, or apply fixes automatically. Review every recommendation before making changes.</p></section>}
                  {crawlResult.linkAnalysis && <section className="panel" style={{marginTop:18,padding:18}}>
            <div className="panel-heading"><div><h3>Internal link intelligence</h3><p>Links found on crawled pages. Unresolved targets were not confirmed as broken.</p></div><span className="workflow-badge">LINK GRAPH</span></div>
            <div className="scan-summary">
              <div><b>{crawlResult.linkAnalysis.totalInternalLinks}</b><span>Internal links</span></div>
              <div><b>{crawlResult.linkAnalysis.uniqueTargets}</b><span>Unique targets</span></div>
              <div><b>{crawlResult.linkAnalysis.confirmedBrokenLinks}</b><span>Confirmed broken</span></div>
              <div><b>{crawlResult.linkAnalysis.unresolvedLinks}</b><span>Not verified</span></div>
            </div>
            <div className="diagnosis-grid" style={{marginTop:16}}>
              <div><h4>Potential orphan pages ({crawlResult.linkAnalysis.orphanPages.length})</h4>
                {crawlResult.linkAnalysis.orphanPages.length ? crawlResult.linkAnalysis.orphanPages.map((p:any)=><p key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.title}</a></p>) : <p>No orphan pages detected among successfully crawled pages.</p>}
              </div>
              <div><h4>Most internally linked pages</h4>
                {crawlResult.linkAnalysis.topLinkedPages.length ? crawlResult.linkAnalysis.topLinkedPages.map((p:any)=><p key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.title}</a> · {p.inbound} inbound</p>) : <p>No inbound internal links detected.</p>}
              </div>
            </div>
            {crawlResult.linkAnalysis.pagesWithoutOutgoing.length>0 && <details style={{marginTop:12}}><summary>Pages with no outgoing internal links ({crawlResult.linkAnalysis.pagesWithoutOutgoing.length})</summary><ul>{crawlResult.linkAnalysis.pagesWithoutOutgoing.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></li>)}</ul></details>}
            <p className="scan-disclaimer">Orphan detection is limited to links discovered within this crawl and its page limit. Links not crawled are labelled unverified, not broken.</p>
          </section>}
          {crawlResult.indexability && <section className="panel" style={{marginTop:18,padding:18}}>
            <div className="panel-heading"><div><h3>Indexability & sitemap audit</h3><p>Robots directives and sitemap coverage found during this crawl.</p></div><span className="workflow-badge">TECHNICAL SEO</span></div>
            <div className="scan-summary">
              <div><b>{crawlResult.indexability.robotsTxt.found ? 'Found' : 'Not found'}</b><span>robots.txt · HTTP {crawlResult.indexability.robotsTxt.status || '—'}</span></div>
              <div><b>{crawlResult.indexability.sitemap.urlCount}</b><span>Sitemap URLs</span></div>
              <div><b>{crawlResult.indexability.pagesWithNoindex.length}</b><span>Noindex pages</span></div>
              <div><b>{crawlResult.indexability.crawledPagesMissingFromSitemap.length}</b><span>Crawled pages missing from sitemap</span></div>
            </div>
            <div className="diagnosis-grid" style={{marginTop:16}}>
              <div><h4>Pages with noindex</h4>
                {crawlResult.indexability.pagesWithNoindex.length ? crawlResult.indexability.pagesWithNoindex.map((p:any)=><p key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></p>) : <p>No noindex directives detected on crawled pages.</p>}
              </div>
              <div><h4>Pages not listed in sitemap</h4>
                {crawlResult.indexability.crawledPagesMissingFromSitemap.length ? crawlResult.indexability.crawledPagesMissingFromSitemap.slice(0,10).map((p:any)=><p key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></p>) : <p>All successfully crawled pages were found in the parsed sitemap.</p>}
              </div>
            </div>
            {crawlResult.indexability.canonicalIssues.length>0 && <details style={{marginTop:12}}><summary>Canonical URLs to review ({crawlResult.indexability.canonicalIssues.length})</summary><ul>{crawlResult.indexability.canonicalIssues.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a> → {p.canonical} · {p.issue}</li>)}</ul></details>}
            {crawlResult.indexability.sitemapUrlsNotCrawled.length>0 && <details style={{marginTop:12}}><summary>Sitemap URLs not crawled ({crawlResult.indexability.sitemapUrlsNotCrawled.length})</summary><ul>{crawlResult.indexability.sitemapUrlsNotCrawled.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></li>)}</ul></details>}
            {crawlResult.indexability.sitemap.errors.length>0 && <div className="notice">{crawlResult.indexability.sitemap.errors.join(' · ')}</div>}
            <p className="scan-disclaimer">Sitemap comparison uses same-origin sitemap URLs parsed in this run (up to 1,000 entries). A URL missing from the sitemap is a review item, not automatically an indexing error.</p>
          </section>}
          <div className="crawl-page-list">{crawlResult.pages?.map((page: any) => <details className="crawl-page" key={page.url}>
                    <summary><span className={page.status >= 200 && page.status < 400 ? 'crawl-http good' : 'crawl-http bad'}>{page.status || 'ERR'}</span><span className="crawl-page-title">{page.title || page.url}</span><span className="crawl-page-url">{page.url}</span><span className="crawl-page-count">{page.checks?.filter((c: any) => c.status !== 'pass').length || 0} issues</span></summary>
                    <div className="crawl-checks">{page.checks?.map((item: any) => <div className="scan-check" key={item.id}><span className={`check-status ${item.status}`}>{item.status === 'pass' ? <CheckCircle2 size={15}/> : item.status === 'error' ? <X size={15}/> : <CircleHelp size={15}/>}</span><div><b>{item.label}</b><p>{item.detail}</p></div><span className={`status-label ${item.status}`}>{item.status}</span></div>)}</div>
                  </details>)}</div>
                  {crawlResult.brokenLinks?.length > 0 && <div className="crawl-broken"><b>Pages with fetch errors / broken responses</b>{crawlResult.brokenLinks.map((item: any) => <p key={item.url}>{item.status || 'Error'} · {item.url}</p>)}</div>}
                </section>}
        {!crawlResult && <section className="panel"><b>No crawl report yet</b><p>Start a full website crawl to see crawled pages, warnings, errors and root-cause analysis here.</p></section>}
      </div> : active === 'Website Integrations' ? <div className="content repair-view">
        <div className="welcome-row"><div><div className="eyebrow"><Globe2 size={14}/> SECURE PLATFORM CONNECTIONS</div><h1>Website Integrations</h1><p className="subhead">Connect WordPress and Cloudflare + GitHub to prepare controlled repairs.</p></div><span className="workflow-badge">INTEGRATIONS 1.0</span></div>
        <section className="repair-banner"><div className="repair-banner-icon"><ShieldCheck size={22}/></div><div><b>Credentials stay server-side</b><p>Never paste passwords or API tokens into chat or website URLs. Add them as encrypted Cloudflare Pages environment secrets.</p></div></section>
        <section className="panel" style={{marginBottom:18,padding:18}}>
          <div className="repair-toolbar"><div><h3>Private connection test access</h3><p>For a single-owner test workspace only. This key is checked server-side and is not saved by Zaintok.</p></div><span className="workflow-badge">READ-ONLY</span></div>
          <input type="password" value={integrationKey} onChange={e=>setIntegrationKey(e.target.value)} placeholder="Enter INTEGRATION_ADMIN_KEY" autoComplete="off" style={{width:'100%',maxWidth:460,marginTop:10}} />
          <p className="muted-label" style={{marginTop:8}}>First add INTEGRATION_ADMIN_KEY as an encrypted Cloudflare Pages secret. Never use this single-key mode for public multi-user accounts.</p>
          {Object.entries(integrationResult).filter(([, value]) => value).map(([platform, value]: [string, any]) => <div key={platform} role="status" style={{marginTop:12,padding:12,borderRadius:10,border:'1px solid var(--border, #dbe3ef)',background:value.ok?'#effaf4':'#fff7ed',color:'#172033'}}>
            <b>{platform.toUpperCase()} test · {value.ok ? 'Connected' : 'Needs attention'}</b>
            <p style={{margin:'5px 0 0'}}>{value.message || value.error || 'The test returned no details.'}</p>
            {value.httpStatus && <small>HTTP {value.httpStatus}</small>}
          </div>)}
        </section>
        <div className="repair-summary-grid">
          <div><small>WORDPRESS</small><b>Connector setup</b><p>Application Password + site URL</p></div>
          <div><small>CLOUDFLARE PAGES</small><b>Connector setup</b><p>Account ID + API token</p></div>
          <div><small>GITHUB</small><b>Connector setup</b><p>Fine-grained repository token</p></div>
          <div><small>REPAIR SAFETY</small><b>Approval required</b><p>No silent publishing</p></div>
        </div>
        <div className="repair-list">
          <article className="repair-card"><div className="repair-card-top"><div><span className="repair-category approval">WORDPRESS</span><h4>WordPress site connection</h4></div><span className="priority priority-medium">Not connected</span></div>
            <p>Use a dedicated WordPress user with only the permissions needed for approved SEO updates. Generate an Application Password from that user's profile.</p>
            <div className="repair-action"><small>CLOUDFLARE PAGES ENVIRONMENT SECRETS</small><p><code>WP_SITE_URL</code> · <code>WP_USERNAME</code> · <code>WP_APP_PASSWORD</code></p><small>For multiple sites, credentials must be stored per authenticated workspace; global single-site secrets are only suitable for a private test environment.</small></div>
            <div className="repair-card-footer"><span>{integrationResult.wordpress?.message || 'Read-only credential check; no changes are made.'}</span><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button disabled={integrationTesting==='wordpress'} onClick={()=>testIntegration('wordpress')}>{integrationTesting==='wordpress'?'Testing…':'Test WordPress'}</button><button onClick={()=>setNotice('WordPress setup: create a dedicated user, generate an Application Password, then add WP_SITE_URL, WP_USERNAME and WP_APP_PASSWORD as encrypted Cloudflare Pages secrets. Never paste credentials here.')}>Show setup steps</button></div></div>
          </article>
          <article className="repair-card"><div className="repair-card-top"><div><span className="repair-category approval">CLOUDFLARE + GITHUB</span><h4>Static website connection</h4></div><span className="priority priority-medium">Not connected</span></div>
            <p>Repairs should be committed to a separate branch first, built and previewed, then merged only after approval. Rollback uses a prior verified commit.</p>
            <div className="repair-action"><small>REQUIRED SERVER-SIDE SECRETS</small><p><code>GITHUB_TOKEN</code> · <code>GITHUB_OWNER</code> · <code>GITHUB_REPO</code> · <code>CF_ACCOUNT_ID</code> · <code>CF_API_TOKEN</code></p><small>Use least-privilege access limited to the target repository and required Pages operations.</small></div>
            <div className="repair-card-footer"><span>{integrationResult.github?.message || integrationResult.cloudflare?.message || 'Read-only access checks; no branch, commit or deployment is created.'}</span><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button disabled={integrationTesting==='github'} onClick={()=>testIntegration('github')}>{integrationTesting==='github'?'Testing…':'Test GitHub'}</button><button disabled={integrationTesting==='cloudflare'} onClick={()=>testIntegration('cloudflare')}>{integrationTesting==='cloudflare'?'Testing…':'Test Cloudflare'}</button><button onClick={()=>setNotice('GitHub setup: create a fine-grained token restricted to the target repository. Cloudflare token should be limited to the target account and Pages project. Add GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO, CF_ACCOUNT_ID and CF_API_TOKEN as encrypted Cloudflare Pages secrets.')}>Show setup steps</button></div></div>
          </article>
        </div>
        {notice && <div className="notice">{notice}</div>}
        <section className="repair-safety-note"><LockKeyhole size={17}/><div><b>Connection status & safety</b><p>Connection tests only verify read access. WordPress user identity, GitHub repository metadata and Cloudflare Pages project access may be displayed; no website content, branch, commit or deployment is changed. Write access remains disabled until authenticated per-workspace credential storage, backups, approval records, audit logs, preview diffs, verification and rollback are implemented and tested.</p></div></section>
      </div> : active === 'AI Repair Center' ? <div className="content repair-view">
        <div className="welcome-row"><div><div className="eyebrow"><WandSparkles size={14}/> CONTROLLED WEBSITE REPAIRS</div><h1>AI Repair Center</h1><p className="subhead">Turn crawl findings into reviewed, traceable repair proposals.</p></div><span className="workflow-badge">REPAIR CENTER 1.0</span></div>
        <section className="repair-banner"><div className="repair-banner-icon"><ShieldCheck size={22}/></div><div><b>Safe-by-design repair workflow</b><p>Review each proposal, approve only what you want, then connect a supported website integration to apply and verify changes.</p></div></section>
        <section className="panel" style={{marginBottom:18,padding:18}}>
          <div className="repair-toolbar"><div><h3>Auto-Repair Workspace</h3><p>For any registered WordPress website: SEO title and description repair with preview, approval token, signed queue and verification. Audit works for any public website; repair adapters are added per platform.</p></div><span className="workflow-badge">WORDPRESS BRIDGE</span></div>
          <div style={{display:'grid',gap:10,marginTop:14}}>
            <input type="password" value={repairAdminKey} onChange={e=>setRepairAdminKey(e.target.value)} placeholder="Enter INTEGRATION_ADMIN_KEY" autoComplete="off" />
            <input value={repairSiteUrl} onChange={e=>setRepairSiteUrl(e.target.value)} placeholder="Website URL, e.g. https://example.com" />
            <input value={repairTarget} onChange={e=>setRepairTarget(e.target.value)} placeholder="Target page URL" />
            <input value={repairTitle} onChange={e=>setRepairTitle(e.target.value)} placeholder="Proposed SEO title (10-70 characters)" />
            <textarea value={repairDescription} onChange={e=>setRepairDescription(e.target.value)} placeholder="Proposed SEO description (50-180 characters)" rows={3} />
          </div>
          <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:14}}>
            <button disabled={!!repairBusy} onClick={registerRepairSite}>{repairBusy==='register'?'Registering…':'Register website'}</button>
            <button disabled={!!repairBusy} onClick={rotateRepairSiteSecret}>{repairBusy==='rotate'?'Rotating…':'Rotate site secret'}</button>
            <button disabled={!!repairBusy} onClick={prepareRepairPreview}>{repairBusy==='preview'?'Preparing…':'Prepare preview'}</button>
            <button disabled={!repairJob || !!repairBusy} onClick={checkRepairQueue}>{repairBusy==='check'?'Checking…':'Check queue result'}</button>
            <button disabled={!repairApprovalToken || !!repairBusy} onClick={approveRepair}>{repairBusy==='approve'?'Approving…':repairJob?.action==='rollback-preview'?'Approve & queue rollback':'Approve & queue repair'}</button>
            <button disabled={!!repairBusy} onClick={()=>loadRepairHistory()}>{repairBusy==='history'?'Loading history…':'Load repair history'}</button>
          </div>
          {repairNotice && <div className="notice" style={{marginTop:12}}>{repairNotice}</div>}
          {repairSiteSecret && <div className="finding-detail" style={{marginTop:12}}><h4>Plugin connection for this website only</h4><p>Handshake endpoint</p><code style={{overflowWrap:'anywhere'}}>{repairHandshakeEndpoint}</code><p style={{marginTop:10}}>Site secret{repairSecretVersion ? ` (version ${repairSecretVersion})` : ''}</p><code style={{overflowWrap:'anywhere'}}>{repairSiteSecret}</code><p className="diagnosis-note">Paste these into the Zaintok plugin settings on this website. Every website gets a different secret. Never share this secret in chat or screenshots. Rotating the secret makes the old one stop working immediately.</p></div>}
          {repairJob && <div className="finding-detail" style={{marginTop:14}}><h4>{repairJob.action === 'rollback-preview' ? 'Rollback preview' : repairJob.action} job · {repairJob.status}</h4><p>{repairJob.target}</p>
            {repairJob.result?.current && <div className="diagnosis-grid"><div><small>CURRENT TITLE</small><p>{repairJob.result.current.title || 'Empty'}</p><small>CURRENT DESCRIPTION</small><p>{repairJob.result.current.description || 'Empty'}</p></div><div><small>{repairJob.action === 'rollback-preview' ? 'RESTORE TITLE' : 'PROPOSED TITLE'}</small><p>{repairJob.result.proposed?.title || repairJob.title || '—'}</p><small>{repairJob.action === 'rollback-preview' ? 'RESTORE DESCRIPTION' : 'PROPOSED DESCRIPTION'}</small><p>{repairJob.result.proposed?.description || repairJob.description || '—'}</p></div></div>}
            {repairJob.result?.message && <p className="diagnosis-note">{repairJob.result.message}</p>}
            {(repairJob.result?.backup_id || repairJob.backupId) && <p>Backup ID: <code>{repairJob.result?.backup_id || repairJob.backupId}</code></p>}
            {repairApprovalToken && <p className="diagnosis-note">Approval token received and held only in this browser session. It expires in 30 minutes and can be used once.</p>}
          </div>}
          {repairHistoryLoaded && <div style={{marginTop:18}}>
            <div className="repair-toolbar"><div><h3>Repair history</h3><p>Latest 50 jobs for this website only, newest first. Rollback always needs a fresh preview and your approval.</p></div><span className="workflow-badge">{repairHistory.length} JOBS</span></div>
            {repairHistory.length === 0 ? <div className="repair-empty panel" style={{marginTop:12}}><b>No repair history yet</b><p>Preview, apply and rollback jobs for this website will appear here.</p></div> :
            <div className="repair-list" style={{marginTop:12}}>{repairHistory.map((job:any) => <article className="repair-card" key={job.id}>
              <div className="repair-card-top"><div><span className={'repair-category '+(job.status==='completed'?'safe':job.status==='failed'?'manual':'approval')}>{job.action.replace('-',' ').toUpperCase()}</span><h4>{job.action === 'rollback-preview' ? 'Rollback preview' : job.action} · {job.status}</h4></div><span className={'priority '+(job.status==='completed'?'priority-low':job.status==='failed'?'priority-high':'priority-medium')}>{job.status}</span></div>
              <p>{job.target}</p>
              <small>{new Date(job.created_at).toLocaleString()}{job.completed_at ? ' · completed ' + new Date(job.completed_at).toLocaleString() : ''}</small>
              {(job.before || job.after) && <div className="diagnosis-grid" style={{marginTop:10}}><div><small>BEFORE / CURRENT TITLE</small><p>{job.before?.title || '—'}</p><small>BEFORE / CURRENT DESCRIPTION</small><p>{job.before?.description || '—'}</p></div><div><small>{job.action === 'rollback-preview' || job.action === 'rollback' ? 'RESTORE TITLE' : 'AFTER / PROPOSED TITLE'}</small><p>{job.after?.title || '—'}</p><small>{job.action === 'rollback-preview' || job.action === 'rollback' ? 'RESTORE DESCRIPTION' : 'AFTER / PROPOSED DESCRIPTION'}</small><p>{job.after?.description || '—'}</p></div></div>}
              {job.message && <p className="diagnosis-note">{job.message}</p>}
              <div className="repair-card-footer"><span>{job.backup_id ? <>Backup ID: <code style={{overflowWrap:'anywhere'}}>{job.backup_id}</code></> : 'No backup ID'}{job.verified ? ' · Verified ✓' : ''}{job.applied ? ' · Applied' : ''}{job.rolled_back ? ' · Rolled back' : ''}</span>
              {job.action === 'apply' && job.status === 'completed' && job.backup_id && (job.already_rolled_back
                ? <span className="workflow-badge">ALREADY ROLLED BACK</span>
                : <button disabled={!!repairBusy} onClick={()=>prepareRollbackPreview(job)}>{repairBusy==='rollback-preview-'+job.id?'Preparing…':'Prepare rollback preview'}</button>)}
              </div>
            </article>)}</div>}
          </div>}
          <p className="muted-label" style={{marginTop:10}}>Preview is read-only. Nothing is applied until you approve the exact preview. After approval, WordPress creates a backup, applies the change and read-back verifies it.</p>
        </section>
        {!crawlResult ? <section className="panel repair-empty"><div className="coming-icon"><FileSearch size={24}/></div><h2>Run a full website crawl first</h2><p>Repair proposals are generated from actual page-level crawl findings. No sample issues or guessed fixes are shown.</p><button onClick={() => setActive('Site Audit')}>Open Site Audit</button></section> : (() => {
          const findings = buildDiagnosis(crawlResult);
          const proposals = findings.flatMap((item:any) => item.pages.map((finding:any) => {
            const safeIds:string[] = [];
            const approvalIds = ['title','title-length','description','description-length','h1','h2','duplicate-title','duplicate-description'];
            const category = safeIds.includes(item.id) ? 'Safe to Repair' : approvalIds.includes(item.id) ? 'Approval Required' : 'Manual Review';
            const id = item.id + '|' + finding.url;
            return {id,label:item.label,url:finding.url,category,priority:item.priority,detail:finding.check.detail,action:item.action,note:item.note};
          }));
          const visible = repairFilter === 'All proposals' ? proposals : proposals.filter((p:any)=>p.category===repairFilter);
          const counts = {'Safe to Repair':proposals.filter((p:any)=>p.category==='Safe to Repair').length,'Approval Required':proposals.filter((p:any)=>p.category==='Approval Required').length,'Manual Review':proposals.filter((p:any)=>p.category==='Manual Review').length};
          return <><div className="repair-summary-grid"><div><small>TOTAL PROPOSALS</small><b>{proposals.length}</b></div><div><small>SAFE CANDIDATES</small><b>{counts['Safe to Repair']}</b></div><div><small>APPROVAL REQUIRED</small><b>{counts['Approval Required']}</b></div><div><small>MANUAL REVIEW</small><b>{counts['Manual Review']}</b></div></div>
            <div className="repair-toolbar"><div><h3>Repair proposals</h3><p>{crawlResult.summary?.pagesCrawled ?? 0} crawled pages · Based on latest in-session crawl</p></div><select value={repairFilter} onChange={e=>setRepairFilter(e.target.value)}><option>All proposals</option><option>Safe to Repair</option><option>Approval Required</option><option>Manual Review</option></select></div>
            {visible.length===0 ? <div className="repair-empty panel"><CheckCircle2 size={22}/><b>No proposals in this category</b><p>Run or review another crawl to refresh the findings.</p></div> : <div className="repair-list">{visible.map((p:any)=><article className="repair-card" key={p.id}><div className="repair-card-top"><div><span className={'repair-category '+(p.category==='Safe to Repair'?'safe':p.category==='Approval Required'?'approval':'manual')}>{p.category}</span><h4>{p.label}</h4></div><span className={'priority priority-'+p.priority.toLowerCase()}>{p.priority}</span></div><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a><p className="repair-evidence">{p.detail}</p><div className="repair-action"><small>PROPOSED ACTION</small><p>{p.action}</p><small>{p.note}</small></div><div className="repair-card-footer">{p.category==='Manual Review' ? <span>Requires a human decision; no approval action is offered.</span> : <><span>{approvedFixes.includes(p.id)?'Marked approved in this session':'Proposal only — website not changed'}</span><button className={approvedFixes.includes(p.id)?'repair-approved':''} onClick={()=>setApprovedFixes(v=>v.includes(p.id)?v.filter(x=>x!==p.id):[...v,p.id])}>{approvedFixes.includes(p.id)?'Undo approval':'Approve proposal'}</button></>}</div></article>)}</div>}
            <section className="repair-safety-note"><LockKeyhole size={17}/><div><b>Important: approval is not execution</b><p>Approvals are currently saved only in this open browser session. This build does not write to your website, create backups, apply changes, verify fixes, or roll back edits. Those require a secure site connection and write-enabled integration. No website content has been modified.</p></div></section>
          </>;
        })()}
      </div> : active === 'Account' ? <AccountView user={accountUser} usage={accountUsage} onAuthChange={(u:any,us:any)=>{setAccountUser(u);setAccountUsage(us)}} /> : active === 'GEO & AEO' ? <GeoAeoView result={crawlResult} onGoAudit={() => setActive('Site Audit')} /> : <div className="content placeholder-view"><div className="eyebrow"><Sparkles size={14}/> ZAINTOK WORKSPACE</div><h1>{active}</h1><p className="subhead">This module is part of the Zaintok product roadmap.</p><div className="coming-card"><div className="coming-icon"><WandSparkles size={25}/></div><h2>Coming in the next build</h2><p>The {active} module is not connected in this frontend preview yet. Core scanning, diagnosis and repair services will be developed next.</p><button onClick={() => setActive('Overview')}>Back to overview</button></div></div>}
    </main>
  </div>
}