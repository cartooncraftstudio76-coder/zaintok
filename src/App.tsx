import { useState } from 'react'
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
    const confidence = result?.crawlQuality?.reliable === false ? "Low — provisional" : errors > 0 || ["duplicate-title","duplicate-description","http","fetch","https","broken-internal"].includes(entry.id)
      ? "High" : "Medium";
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
    return {...entry,affected,ratio,confidence,evidence,dependency:dependencyMap[entry.id] || "Review this issue alongside related page and URL signals.",scope:result?.crawlQuality?.reliable === false ? "Unverified — incomplete crawl" : ratio >= 50 ? "Site-wide pattern" : affected > 1 ? "Multi-page pattern" : "Page-specific issue"};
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


function FixDependencyMap({ findings }: { findings:any[] }) {
  const stages = [
    {id:"access",title:"Crawl access",ids:["fetch","http","fetch-transient"],help:"Pages must be reachable before their content can be audited."},
    {id:"https",title:"HTTPS & URL versions",ids:["https","canonical"],help:"Secure and normalize URLs before consolidating page signals."},
    {id:"titles",title:"Page titles",ids:["title","title-length","duplicate-title"],help:"Resolve missing titles before refining length or duplicates."},
    {id:"descriptions",title:"Meta descriptions",ids:["description","description-length","duplicate-description"],help:"Add missing descriptions before optimizing length or uniqueness."},
    {id:"headings",title:"Heading structure",ids:["h1","h2"],help:"Clarify the main page topic before refining section hierarchy."},
    {id:"links",title:"Internal links",ids:["broken-internal"],help:"Restore destinations before reviewing navigation and orphan-page signals."},
    {id:"images",title:"Image accessibility",ids:["image-alt"],help:"Add meaningful alternatives to informative images."}
  ];
  const counts = new Map<string,number>();
  for (const item of findings) for (const id of item.pages || []) counts.set(id.check.id,(counts.get(id.check.id)||0)+1);
  const stageData = stages.map((stage,index) => {
    const affected = stage.ids.reduce((sum,id)=>sum+(counts.get(id)||0),0);
    return {...stage,index,affected,matched:stage.ids.filter(id=>counts.has(id))};
  });
  const activeCount = stageData.filter(stage=>stage.affected>0).length;
  return <section className="panel" style={{marginTop:15,padding:17}}>
    <div className="panel-heading"><div><div className="eyebrow"><Link2 size={13}/> FIX DEPENDENCY MAP</div><h3>Recommended repair sequence</h3><p>Rule-based prerequisites from this crawl. A connection means “review this first”, not proof of a shared technical cause.</p></div><span className="workflow-badge">{activeCount} stages need review</span></div>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(210px,1fr))",gap:10,marginTop:15}}>
      {stageData.map((stage)=><article key={stage.id} style={{border:"1px solid "+(stage.affected?"#d9defb":"#e8edf5"),background:stage.affected?"#f7f8ff":"#fbfcfe",borderRadius:10,padding:12,minWidth:0}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}>
          <span style={{fontSize:8,fontWeight:800,letterSpacing:".7px",color:"#777f9b"}}>STEP {String(stage.index+1).padStart(2,"0")}</span>
          <span style={{fontSize:8,fontWeight:700,color:stage.affected?"#bd7a1e":"#299b70",background:stage.affected?"#fff5e6":"#e8f7f0",padding:"4px 6px",borderRadius:5}}>{stage.affected?stage.affected+" finding(s)":"No finding"}</span>
        </div>
        <b style={{display:"block",fontSize:11,color:"#303b59",marginTop:8}}>{stage.title}</b>
        <p style={{fontSize:9,lineHeight:1.5,color:"#78839b",margin:"5px 0 0"}}>{stage.help}</p>
        {stage.matched.length>0 && <div style={{display:"flex",gap:5,flexWrap:"wrap",marginTop:9}}>{stage.matched.map(id=><span key={id} style={{fontSize:8,color:"#5964c9",background:"#eceeff",borderRadius:4,padding:"4px 5px"}}>{id}</span>)}</div>}
        {stage.index<stageData.length-1 && <div style={{fontSize:8,color:"#8b91aa",marginTop:9}}>↓ Review before later-stage fixes</div>}
      </article>)}
    </div>
    <p className="scan-disclaimer">Stages without findings are shown as clear in this crawl, not as independently verified repairs. Review each recommendation before making changes.</p>
  </section>;
}

export default function App() {
  const [active, setActive] = useState('Overview')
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
  const [agentDashboard, setAgentDashboard] = useState<any>(null)
  const [agentDashboardLoading, setAgentDashboardLoading] = useState(false)
  async function loadAgentDashboard() {
    if (!integrationKey.trim()) { setNotice('Enter INTEGRATION_ADMIN_KEY first.'); return }
    setAgentDashboardLoading(true)
    try {
      const response = await fetch('/api/wordpress/agent/dashboard', { headers: { 'X-Zaintok-Admin-Key': integrationKey }, cache: 'no-store' })
      const data = await response.json()
      if (!response.ok || data.ok !== true) throw new Error(data.error || 'Status request failed.')
      setAgentDashboard(data)
      setNotice('WordPress status refreshed.')
    } catch (error) { setAgentDashboard(null); setNotice(error instanceof Error ? error.message : 'Status request failed.') }
    finally { setAgentDashboardLoading(false) }
  }

  const [repairPlatform, setRepairPlatform] = useState('cloudflare-pages')
  const [repairFilePath, setRepairFilePath] = useState('index.html')
  const [selectedRepairUrl, setSelectedRepairUrl] = useState('')
  const [repairTitle, setRepairTitle] = useState('')
  const [repairDescription, setRepairDescription] = useState('')
  const [repairPreview, setRepairPreview] = useState<any>(null)
  const [repairBackupId, setRepairBackupId] = useState('')
  const [repairBusy, setRepairBusy] = useState(false)
  const [repairJobId, setRepairJobId] = useState('')
  async function refreshRepairJob() {
    if (!repairJobId || !integrationKey.trim()) return
    setRepairBusy(true)
    try {
      const response = await fetch('/api/wordpress/agent/dashboard?job_id=' + encodeURIComponent(repairJobId), { headers: { 'X-Zaintok-Admin-Key': integrationKey }, cache: 'no-store' })
      const data = await response.json()
      if (!response.ok || data.ok !== true) {
        // Preserve diagnostic payloads (including completed-but-invalid previews)
        // so the operator can see exactly what the WordPress agent returned.
        setRepairPreview({
          ...data,
          job_id: data.job_id || repairJobId,
          status: data.status || 'error',
          diagnostic: true
        })
        setNotice(data.error || data.result?.message || `Could not read repair job (HTTP ${response.status}).`)
        return
      }
      if (data.status === 'queued' || data.status === 'claimed') {
        setNotice(data.status === 'queued' ? 'Job queued. In WordPress Settings → Zaintok Connection, press Sync now, then check this job again.' : 'WordPress agent is processing this job. Check again shortly.')
        return
      }
      if (data.status === 'failed' || !data.result?.ok) {
        setNotice(data.result?.message || 'WordPress repair job failed. No success was reported.')
        setRepairPreview({ job_id: data.job_id, status: data.status, error: data.result?.message || 'Job failed.' })
        return
      }
      const result = data.result
      const completed = { ...result, platform: 'wordpress', url: selectedRepairUrl, job_id: data.job_id, status: data.status, approval_token: data.approval_token || undefined }
      setRepairPreview(completed)
      if (result.backup_id) setRepairBackupId(result.backup_id)
      if (result.rolled_back) setRepairBackupId('')
      setNotice(data.action === 'preview' ? 'Read-only preview received from WordPress. No content was changed.' : data.action === 'rollback-preview' ? 'Rollback preview received and checked for conflicting edits.' : data.action === 'rollback' ? 'Rollback completed and read-back verified.' : 'Repair completed and read-back verified.')
      setRepairJobId('')
      loadAgentDashboard()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not read repair job.')
    } finally { setRepairBusy(false) }
  }
  async function runRepair(action: 'preview' | 'apply' | 'rollback-preview' | 'rollback') {
    if ((action === 'apply' || action === 'rollback') && !repairPreview?.approval_token) {
      setNotice('Prepare a fresh preview before applying this repair.');
      return;
    }
    if (!integrationKey.trim()) {
      setNotice('Enter the private integration test key before preparing a repair.')
      return
    }
    if (action !== 'rollback' && action !== 'rollback-preview' && (!repairTitle.trim() || !repairDescription.trim())) {
      setNotice('Enter both the proposed SEO title and meta description.')
      return
    }
    setRepairBusy(true)
    try {
      const payload:any = {
        action,
        platform: repairPlatform,
        title: repairTitle,
        description: repairDescription,
        approvalToken: action === 'apply' || action === 'rollback' ? repairPreview?.approval_token : undefined
      }
      if (repairPlatform === 'wordpress') {
        payload.url = selectedRepairUrl
        if (action === 'rollback-preview' || action === 'rollback') payload.backupId = repairBackupId
      } else payload.filePath = repairFilePath
      const response = await fetch('/api/repairs/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Zaintok-Admin-Key': integrationKey },
        body: JSON.stringify(payload)
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || `Repair request failed (HTTP ${response.status}).`)
      if (repairPlatform === 'wordpress' && data.queued && data.job_id) {
        setRepairJobId(data.job_id)
        setRepairPreview({ queued: true, job_id: data.job_id, status: data.status, platform: 'wordpress' })
        setNotice('Job queued securely. Use WordPress Settings → Zaintok Connection → Sync now, then check the result here.')
        return
      }
      setRepairPreview(data)
      if (data.backup_id) setRepairBackupId(data.backup_id)
      if (action === 'rollback' && data.rolled_back) setRepairBackupId('')
      setNotice(action === 'preview' ? 'Repair preview prepared. No website content was changed.' : action === 'rollback-preview' ? 'Rollback preview prepared. No website content was changed.' : action === 'rollback' ? (data.verified ? 'Previous WordPress SEO values restored and verified.' : 'Rollback needs review.') : (data.platform === 'cloudflare-pages-github' ? (data.site_deployed ? 'Repair committed, file verified and Cloudflare deployment succeeded.' : 'Repair committed and repository file verified. Cloudflare live/preview deployment is not yet confirmed.') : (data.verified ? 'Repair applied and verified.' : 'Repair request completed; verification needs review.')))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Repair request failed.')
    } finally {
      setRepairBusy(false)
    }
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
      // Normalize diagnostics from both current and legacy crawl API response shapes.
      const diagnostics = data.indexability?.diagnostics || data.diagnostics || null
      const homepage = diagnostics?.homepage || null
      const qualityWarnings: string[] = []
      if (homepage && (homepage.status < 200 || homepage.status >= 300)) qualityWarnings.push('Homepage did not return a successful response.')
      if (homepage && !/text\/html|application\/xhtml\+xml/i.test(homepage.contentType || '')) qualityWarnings.push('Homepage response was not HTML.')
      if (homepage?.htmlLooksLikeChallenge) qualityWarnings.push('Homepage response resembles a security challenge or access-denied page.')
      if (homepage && homepage.htmlCharacters < 500) qualityWarnings.push('Homepage HTML response is unusually small.')
      if (homepage && homepage.anchorTags > 0 && homepage.extractedInternalLinks === 0) qualityWarnings.push('HTML contains anchor tags but no same-origin links were extracted.')
      const sitemapCount = data.indexability?.sitemap?.urlCount ?? data.sitemap?.urlCount ?? 0
      const linkCount = data.linkAnalysis?.totalInternalLinks ?? 0
      if ((data.pages?.length || 0) <= 1 && linkCount === 0 && sitemapCount === 0) qualityWarnings.push('Only the homepage was crawled; site coverage is unverified.')
      const crawlQuality = data.crawlQuality || {
        reliable: qualityWarnings.length === 0 && (data.pages?.length || 0) > 1,
        status: qualityWarnings.length === 0 && (data.pages?.length || 0) > 1 ? 'reliable' : 'needs-review',
        warnings: qualityWarnings.length ? qualityWarnings : ['Crawler did not return enough coverage evidence to verify the crawl.'],
        homepage
      }
      data.indexability = data.indexability ? { ...data.indexability, diagnostics } : { diagnostics, sitemap: { urlCount: sitemapCount, diagnostics: [] } }
      data.crawlQuality = crawlQuality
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
  return <div className="app-shell">
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
      <div className="brand"><div className="brand-mark">Z</div><span>zaintok</span><button className="close-menu" onClick={() => setMenuOpen(false)}><X size={18}/></button></div>
      <div className="workspace"><div className="workspace-icon">W</div><div><b>Workspace</b><small>Personal workspace</small></div><ChevronDown size={15}/></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{nav.map(item => <button key={item.label} onClick={() => {setActive(item.label);setMenuOpen(false)}} className={active === item.label ? 'nav-item active' : 'nav-item'}><item.icon size={18}/><span>{item.label}</span>{item.label === 'AI Repair Center' && <span className="soon">NEW</span>}</button>)}</nav>
      <div className="sidebar-bottom">
        <button className="nav-item" onClick={() => setActive('Settings')}><Settings size={18}/>Settings</button>
        <div className="help-card"><div className="help-icon"><CircleHelp size={18}/></div><b>Need a hand?</b><p>Explore the Zaintok workspace preview.</p><button onClick={() => setNotice('Help center will be available in a future release.')}>Visit help center <ArrowUpRight size={14}/></button></div>
        <div className="profile"><div className="avatar">Z</div><div><b>Workspace owner</b><small>Free preview</small></div><ChevronDown size={16}/></div>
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
          {crawlResult.crawlQuality?.reliable === false && <section className="panel" style={{marginTop:12,borderColor:"#e9bd72",background:"#fffaf0"}}><div className="panel-heading"><div><div className="eyebrow">CRAWL QUALITY · NEEDS REVIEW</div><h3>Page findings are provisional</h3><p>The crawler could not confirm sufficient site coverage. Do not treat missing title, description, headings, links or sitemap findings as verified issues yet.</p></div><span className="priority priority-medium">Unverified</span></div><ul>{(crawlResult.crawlQuality.warnings || []).map((warning:string,i:number)=><li key={i}>{warning}</li>)}</ul>{crawlResult.crawlQuality.homepage && <p className="scan-disclaimer">Homepage response: HTTP {crawlResult.crawlQuality.homepage.status || "unknown"} · {crawlResult.crawlQuality.homepage.contentType || "unknown content type"} · {crawlResult.crawlQuality.homepage.htmlCharacters || 0} HTML characters · {crawlResult.crawlQuality.homepage.anchorTags || 0} anchor tags · {crawlResult.crawlQuality.homepage.extractedInternalLinks || 0} internal links extracted.</p>}</section>}
          {analysisOpen && <section className="diagnosis-panel"><div className="cluster-intelligence"><div className="cluster-intelligence-head"><div><div className="eyebrow"><Sparkles size={14}/> ROOT CAUSE INTELLIGENCE 2.0</div><h3>Repeated problems, separated from shared causes</h3><p>Exact duplicate content is grouped as a confirmed duplicate. Repeated audit rules are shown separately as patterns, not assumed to share one technical cause.</p></div><span className="diagnosis-count">{buildRootCauseClusters(crawlResult).duplicateGroups.length} confirmed groups</span></div><div className="cluster-stats"><div><b>{buildRootCauseClusters(crawlResult).duplicateGroups.length}</b><span>Duplicate groups</span></div><div><b>{buildRootCauseClusters(crawlResult).duplicateGroups.reduce((n:number,g:any)=>n+g.count,0)}</b><span>Pages in duplicate groups</span></div><div><b>{buildRootCauseClusters(crawlResult).recurringPatterns.length}</b><span>Recurring patterns</span></div></div><FixDependencyMap findings={buildDiagnosis(crawlResult)} />{buildRootCauseClusters(crawlResult).duplicateGroups.length>0 && <div className="cluster-section"><h4>Confirmed duplicate groups</h4>{buildRootCauseClusters(crawlResult).duplicateGroups.map((g:any)=><article className="cluster-card" key={g.id}><div className="cluster-card-head"><b>{g.label}</b><span className="cluster-confirmed">Exact match · High confidence</span><span className="affected-count">{g.count} pages</span></div><p className="cluster-cause">{g.cause}</p><div className="cluster-sample">{g.sample}</div><p className="cluster-action"><b>Suggested fix:</b> {g.action}</p><details><summary>Show pages in this group</summary><ul>{g.pages.map((p:any)=><li key={p.url}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a></li>)}</ul></details></article>)}</div>}{buildRootCauseClusters(crawlResult).recurringPatterns.length>0 && <div className="cluster-section"><h4>Recurring audit patterns</h4>{buildRootCauseClusters(crawlResult).recurringPatterns.map((p:any)=><article className="cluster-card pattern-card" key={p.id}><div className="cluster-card-head"><b>{p.label}</b><span className="cluster-pattern">Repeated rule · Review</span><span className="affected-count">{p.uniquePages} pages</span></div><p className="cluster-cause">{p.explanation}</p><p className="cluster-action"><b>Evidence:</b> {p.count} findings across {p.uniquePages} unique pages.</p><details><summary>Show affected pages</summary><ul>{p.pages.map((page:any,i:number)=><li key={page.url+"-"+i}><a href={page.url} target="_blank" rel="noopener noreferrer">{page.url}</a></li>)}</ul></details></article>)}</div>}{buildRootCauseClusters(crawlResult).duplicateGroups.length===0 && buildRootCauseClusters(crawlResult).recurringPatterns.length===0 && <div className="diagnosis-empty">No multi-page duplicate groups or recurring patterns detected.</div>}<p className="cluster-footnote">Duplicate groups use exact normalized title/description text. Recurring patterns group repeated checks only; they do not prove a common template, plugin or configuration cause.</p></div><div className="diagnosis-heading"><div><div className="eyebrow"><Sparkles size={14}/> RULE-BASED ROOT CAUSE ANALYSIS</div><h3>What is causing these warnings?</h3><p>Findings are grouped by issue type so repeated problems can be prioritized.</p></div><span className="diagnosis-count">{buildDiagnosis(crawlResult).length} issue types</span></div>{buildDiagnosis(crawlResult).length === 0 ? <div className="diagnosis-empty"><CheckCircle2 size={20}/>No warnings or errors were found in this crawl.</div> : <div className="diagnosis-list">{buildDiagnosis(crawlResult).map((item:any)=><article className="diagnosis-item" key={item.id}><div className="diagnosis-item-top"><b>{item.label}</b><span className={'priority priority-'+item.priority.toLowerCase()}>{item.priority} priority</span><span className="affected-count">{item.pages.length} page(s)</span></div><div className="diagnosis-grid"><div><small>LIKELY ROOT CAUSE</small><p>{item.cause}</p></div><div><small>RECOMMENDED ACTION</small><p>{item.action}</p></div></div><div className="diagnosis-intelligence"><div><small>CONFIDENCE</small><b className={"confidence-"+item.confidence.toLowerCase()}>{item.confidence}</b></div><div><small>IMPACT SCOPE</small><b>{item.scope}</b></div><div><small>AFFECTED PAGES</small><b>{item.affected} / {crawlResult.summary?.pagesCrawled ?? 0} ({item.ratio}%)</b></div></div><div className="diagnosis-evidence"><b>CRAWL EVIDENCE</b>{item.evidence.map((evidence:string,index:number)=><span key={index}>{evidence}</span>)}</div><div className="diagnosis-dependency"><b>FIX ORDER</b><p>{item.dependency}</p></div><p className="diagnosis-note">{item.note}</p><details><summary>View affected pages</summary><ul>{item.pages.map((finding:any)=><li className="affected-page-row" key={`${finding.url}-${finding.check.id}`}><a href={finding.url} target="_blank" rel="noopener noreferrer">{finding.url}</a><button type="button" onClick={() => setSelectedFinding({page:finding.page,check:finding.check,rule:finding.rule})}>{selectedFinding?.page === finding.url && selectedFinding?.check?.id === finding.check.id ? "Selected" : "View details"}</button></li>)}</ul></details></article>)}</div>}{selectedFinding && <div className="finding-detail-wrap">{<div className="finding-detail" aria-live="polite"><div className="finding-detail-head"><div><div className="eyebrow"><FileSearch size={13}/> PAGE-LEVEL FINDING</div><h4>{selectedFinding.check.label}</h4><p>{selectedFinding.page.url}</p></div><button type="button" onClick={() => setSelectedFinding(null)}>Close</button></div><div className="finding-page-snapshot"><h5>THIS PAGE’S DATA</h5><div><small>PAGE TITLE</small><p>{selectedFinding.page.title || 'No title found'}</p></div><div><small>META DESCRIPTION</small><p>{selectedFinding.page.description || 'No meta description found'}</p></div><div><small>H1 / H2 HEADINGS</small><p>{selectedFinding.page.h1Count ?? 0} H1 · {selectedFinding.page.h2Count ?? 0} H2</p></div><div><small>HTTP STATUS</small><p>{selectedFinding.page.status || 'Fetch error'}</p></div></div>{(selectedFinding.check.id === 'duplicate-description' || selectedFinding.check.id === 'duplicate-title') && <div className="finding-page-snapshot"><h5>OTHER PAGES WITH THE SAME {selectedFinding.check.id === 'duplicate-description' ? 'META DESCRIPTION' : 'TITLE'}</h5>{crawlResult.pages.filter((p:any) => p.url !== selectedFinding.page.url && (selectedFinding.check.id === 'duplicate-description' ? (p.description || '').trim().toLowerCase() === (selectedFinding.page.description || '').trim().toLowerCase() : (p.title || '').trim().toLowerCase() === (selectedFinding.page.title || '').trim().toLowerCase())).map((p:any)=><p key={p.url}>{p.url}</p>)}</div>}<div className="finding-detail-grid"><div><small>SEVERITY</small><b>{selectedFinding.check.status.toUpperCase()} · {selectedFinding.rule.priority} PRIORITY</b></div><div><small>CRAWLER FINDING</small><p>{selectedFinding.check.detail}</p></div><div><small>LIKELY CAUSE</small><p>{selectedFinding.rule.cause}</p></div><div><small>RECOMMENDED ACTION</small><p>{selectedFinding.rule.action}</p></div></div><p className="finding-detail-note">{selectedFinding.rule.note} Recommendations are guidance only; verify the page and approve any change yourself.</p></div>}</div>}<p className="diagnosis-footnote">This first version uses transparent rule-based analysis. It does not change your website, verify Google ranking impact, or apply fixes automatically. Review every recommendation before making changes.</p></section>}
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
            {crawlResult.indexability.diagnostics && <details style={{marginTop:12}} open>
              <summary>Crawler diagnostics · investigate missing links and sitemap</summary>
              <div className="diagnosis-grid" style={{marginTop:12}}>
                <div><h4>Homepage response</h4>
                  <p>HTTP {crawlResult.indexability.diagnostics.homepage?.status ?? 'Not captured'}</p>
                  <p>Content-Type: {crawlResult.indexability.diagnostics.homepage?.contentType || 'Not available'}</p>
                  <p>HTML characters: {crawlResult.indexability.diagnostics.homepage?.htmlCharacters ?? 0}</p>
                  <p>Anchor tags found: {crawlResult.indexability.diagnostics.homepage?.anchorTags ?? 0}</p>
                  <p>Internal links extracted: {crawlResult.indexability.diagnostics.homepage?.extractedInternalLinks ?? 0}</p>
                  <p>Title detected: {crawlResult.indexability.diagnostics.homepage?.titleFound ? 'Yes' : 'No'}</p>
                  <p>H1 headings: {crawlResult.indexability.diagnostics.homepage?.h1Count ?? 0}</p>
                  <p>Possible security/challenge page: {crawlResult.indexability.diagnostics.homepage?.htmlLooksLikeChallenge ? 'Yes — inspect hosting response' : 'Not detected'}</p>
                </div>
                <div><h4>Sitemap checks</h4>
                  <p>robots.txt bytes: {crawlResult.indexability.diagnostics.robotsBytes ?? 0}</p>
                  <p>Sitemap candidates checked: {crawlResult.indexability.diagnostics.sitemapCandidates?.length ?? 0}</p>
                  {(crawlResult.indexability.sitemap.diagnostics || []).map((item:any)=><p key={item.url}><a href={item.url} target="_blank" rel="noopener noreferrer">{item.url}</a> · HTTP {item.status || '—'} · {item.bytes} bytes · {item.locCount} URLs {item.error ? '· '+item.error : ''}</p>)}
                </div>
              </div>
            </details>}
            <p className="scan-disclaimer">Sitemap comparison uses same-origin sitemap URLs parsed in this run (up to 1,000 entries). A URL missing from the sitemap is a review item, not automatically an indexing error.</p>
          </section>}
          <section className="panel" style={{marginTop:18,padding:18,borderColor:"#9bb7e8"}}>
            <div className="panel-heading"><div><div className="eyebrow">CRAWLER DEBUG DATA</div><h3>Homepage & discovery diagnostics</h3><p>Raw technical evidence from this crawl. Missing values are shown explicitly rather than hidden.</p></div><span className="workflow-badge">{crawlResult.crawlQuality?.status || "unknown"}</span></div>
            <div className="scan-summary">
              <div><b>{crawlResult.indexability?.diagnostics?.homepage?.status ?? "—"}</b><span>Homepage HTTP</span></div>
              <div><b>{crawlResult.indexability?.diagnostics?.homepage?.htmlCharacters ?? "—"}</b><span>HTML characters</span></div>
              <div><b>{crawlResult.indexability?.diagnostics?.homepage?.anchorTags ?? "—"}</b><span>Anchor tags</span></div>
              <div><b>{crawlResult.indexability?.diagnostics?.homepage?.extractedInternalLinks ?? "—"}</b><span>Links extracted</span></div>
            </div>
            <div className="diagnosis-grid" style={{marginTop:12}}>
              <div><h4>Homepage response</h4><p>Final URL: {crawlResult.indexability?.diagnostics?.homepage?.finalUrl || "Not returned"}</p><p>Content-Type: {crawlResult.indexability?.diagnostics?.homepage?.contentType || "Not returned"}</p><p>Title detected: {crawlResult.indexability?.diagnostics?.homepage?.titleFound == null ? "Not returned" : crawlResult.indexability.diagnostics.homepage.titleFound ? "Yes" : "No"}</p><p>H1 headings: {crawlResult.indexability?.diagnostics?.homepage?.h1Count ?? "Not returned"}</p><p>Challenge detected: {crawlResult.indexability?.diagnostics?.homepage?.challengeDetected == null ? "Not returned" : crawlResult.indexability.diagnostics.homepage.challengeDetected ? "Yes — bot challenge marker matched" : "No"}</p><p>Raw HTML incomplete: {crawlResult.indexability?.diagnostics?.homepage?.rawHtmlIncomplete ? "Yes" : "No"}</p><p>Fetch profile: {crawlResult.indexability?.diagnostics?.homepage?.fetchProfile || "Not returned"}</p></div>
              <div><h4>Sitemap discovery</h4><p>robots.txt HTTP: {crawlResult.indexability?.robotsTxt?.status ?? "Not returned"}</p><p>robots.txt bytes: {crawlResult.indexability?.diagnostics?.robotsBytes ?? "Not returned"}</p><p>Sitemap candidates: {crawlResult.indexability?.diagnostics?.sitemapCandidates?.length ?? "Not returned"}</p><p>Sitemap URLs found: {crawlResult.indexability?.sitemap?.urlCount ?? "Not returned"}</p><p>Sitemap fetch details: {JSON.stringify(crawlResult.indexability?.sitemap?.diagnostics || [])}</p></div>
            </div>
            <section style={{marginTop:12,padding:14,border:"1px solid #9bb7e8",borderRadius:10}}><h4>Raw response evidence (first 1,000 characters + selected headers)</h4><p>Evidence status: {crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.primaryRawPreview || crawlResult.indexability?.diagnostics?.homepage?.rawResponsePreview ? "Raw HTML captured" : "Raw HTML not returned by API"}</p><h4>Primary response headers</h4><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.primaryHeaders || crawlResult.indexability?.diagnostics?.homepage?.responseHeaders || {},null,2)}</pre><h4>Primary raw response</h4><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:260,overflow:"auto"}}>{crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.primaryRawPreview || crawlResult.indexability?.diagnostics?.homepage?.rawResponsePreview || "Not returned"}</pre><h4>Alternate User-Agent comparison</h4><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify({status:crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.alternateStatus,htmlCharacters:crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.alternateHtmlCharacters,headers:crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.alternateHeaders,challengeSignal:crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.alternateChallengeSignal,selectedProfile:crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.selectedProfile},null,2)}</pre><h4>Alternate raw response</h4><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:260,overflow:"auto"}}>{crawlResult.indexability?.diagnostics?.homepage?.fetchComparison?.alternateRawPreview || "Not returned"}</pre></section>
            {(crawlResult.crawlQuality?.warnings || []).map((warning:string,i:number)=><p key={i} className="notice">{warning}</p>)}
          </section>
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
        <footer>© 2026 Zaintok <span>SCAN · FIX · GROW</span><a href="#top">Privacy · Terms</a></footer>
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
          <section className="panel" style={{marginTop:18,padding:18,borderColor:"#9bb7e8"}}>
            <div className="panel-heading"><div><div className="eyebrow">CRAWLER DEBUG DATA</div><h3>Homepage & discovery diagnostics</h3><p>Technical evidence from this crawl. Missing values are shown explicitly.</p></div><span className="workflow-badge">{crawlResult.crawlQuality?.status || "unknown"}</span></div>
            <div className="scan-summary">
              <div><b>{crawlResult.indexability?.diagnostics?.homepage?.status ?? "—"}</b><span>Homepage HTTP</span></div>
              <div><b>{crawlResult.indexability?.diagnostics?.homepage?.htmlCharacters ?? "—"}</b><span>HTML characters</span></div>
              <div><b>{crawlResult.indexability?.diagnostics?.homepage?.anchorTags ?? "—"}</b><span>Anchor tags</span></div>
              <div><b>{crawlResult.indexability?.diagnostics?.homepage?.extractedInternalLinks ?? "—"}</b><span>Links extracted</span></div>
            </div>
            <div className="diagnosis-grid" style={{marginTop:12}}>
              <div><h4>Homepage response</h4><p>Final URL: {crawlResult.indexability?.diagnostics?.homepage?.finalUrl || "Not returned"}</p><p>Content-Type: {crawlResult.indexability?.diagnostics?.homepage?.contentType || "Not returned"}</p><p>Title detected: {crawlResult.indexability?.diagnostics?.homepage?.titleFound == null ? "Not returned" : crawlResult.indexability.diagnostics.homepage.titleFound ? "Yes" : "No"}</p><p>H1 headings: {crawlResult.indexability?.diagnostics?.homepage?.h1Count ?? "Not returned"}</p><p>Challenge detected: {crawlResult.indexability?.diagnostics?.homepage?.htmlLooksLikeChallenge == null ? "Not returned" : crawlResult.indexability.diagnostics.homepage.htmlLooksLikeChallenge ? "Yes" : "No"}</p></div>
              <div><h4>Sitemap discovery</h4><p>robots.txt HTTP: {crawlResult.indexability?.robotsTxt?.status ?? "Not returned"}</p><p>robots.txt bytes: {crawlResult.indexability?.diagnostics?.robotsBytes ?? "Not returned"}</p><p>Sitemap candidates: {crawlResult.indexability?.diagnostics?.sitemapCandidates?.length ?? "Not returned"}</p><p>Sitemap URLs found: {crawlResult.indexability?.sitemap?.urlCount ?? "Not returned"}</p></div>
            </div>
            {(crawlResult.crawlQuality?.warnings || []).map((warning:string,i:number)=><p key={i} className="notice">{warning}</p>)}
          </section>
          <div className="crawl-page-list">{crawlResult.pages?.map((page: any) => <details className="crawl-page" key={page.url}>
                    <summary><span className={page.status >= 200 && page.status < 400 ? 'crawl-http good' : 'crawl-http bad'}>{page.status || 'ERR'}</span><span className="crawl-page-title">{page.title || page.url}</span><span className="crawl-page-url">{page.url}</span><span className="crawl-page-count">{page.checks?.filter((c: any) => c.status !== 'pass').length || 0} issues</span></summary>
                    <div className="crawl-checks">{page.checks?.map((item: any) => <div className="scan-check" key={item.id}><span className={`check-status ${item.status}`}>{item.status === 'pass' ? <CheckCircle2 size={15}/> : item.status === 'error' ? <X size={15}/> : <CircleHelp size={15}/>}</span><div><b>{item.label}</b><p>{item.detail}</p></div><span className={`status-label ${item.status}`}>{item.status}</span></div>)}</div>
                  </details>)}</div>
                  {crawlResult.brokenLinks?.length > 0 && <div className="crawl-broken"><b>Pages with fetch errors / broken responses</b>{crawlResult.brokenLinks.map((item: any) => <p key={item.url}>{item.status || 'Error'} · {item.url}</p>)}</div>}
                </section>}
        {!crawlResult && <section className="panel"><b>No crawl report yet</b><p>Start a full website crawl to see crawled pages, warnings, errors and root-cause analysis here.</p></section>}
      </div> : active === 'Website Integrations' ?  <div className="content repair-view">
  <div className="welcome-row"><div><div className="eyebrow"><Globe2 size={14}/> SECURE PLATFORM CONNECTIONS</div><h1>Website Integrations</h1><p className="subhead">Monitor authenticated WordPress agents and controlled repair queues.</p></div><span className="workflow-badge">AGENT STATUS 1.1</span></div>
  <section className="repair-banner"><div className="repair-banner-icon"><ShieldCheck size={22}/></div><div><b>Outbound connection architecture</b><p>WordPress sends signed heartbeats to Zaintok and polls only for approved repair jobs.</p></div></section>
  <section className="panel" style={{marginBottom:18,padding:18}}><div className="repair-toolbar"><div><h3>Private workspace access</h3><p>Enter the existing INTEGRATION_ADMIN_KEY. It is sent only in the request header.</p></div><span className="workflow-badge">PRIVATE</span></div><div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center",marginTop:12}}><input type="password" value={integrationKey} onChange={e=>{setIntegrationKey(e.target.value);setAgentDashboard(null)}} placeholder="INTEGRATION_ADMIN_KEY" autoComplete="off" style={{width:"100%",maxWidth:420}}/><button disabled={agentDashboardLoading} onClick={loadAgentDashboard}>{agentDashboardLoading?"Loading…":"Refresh WordPress status"}</button></div></section>
  <section className="panel" style={{marginBottom:18,padding:18}}><div className="repair-toolbar"><div><h3>WordPress agent heartbeat</h3><p>Last signed status reported by the WordPress plugin.</p></div><span className={agentDashboard?.connection==="online"?"priority priority-low":"priority priority-medium"}>{agentDashboard?.connection==="online"?"Online":agentDashboard?.connection==="stale"?"Stale":"Waiting for heartbeat"}</span></div>
   {agentDashboard?.heartbeat ? <div className="repair-summary-grid" style={{marginTop:16}}><div><small>PLUGIN VERSION</small><b>{agentDashboard.heartbeat.version || "Unknown"}</b><p>{agentDashboard.heartbeat.plugin}</p></div><div><small>WORDPRESS</small><b>{agentDashboard.heartbeat.wordpress || "Unknown"}</b><p>PHP {agentDashboard.heartbeat.php || "Unknown"}</p></div><div><small>SEO PLUGIN</small><b>{agentDashboard.heartbeat.seo_plugin || "Unknown"}</b><p>Reported by plugin</p></div><div><small>LAST RECEIVED</small><b>{agentDashboard.heartbeat.received_at ? new Date(agentDashboard.heartbeat.received_at).toLocaleString() : "Unknown"}</b><p>15-minute online window</p></div></div> : <p style={{marginTop:12}}>No heartbeat received yet. Configure the plugin outbound endpoint and matching signing secret, then use WordPress Settings → Zaintok Connection → Sync now.</p>}
  </section>
  <section className="panel" style={{marginBottom:18,padding:18}}><h3>Repair queue</h3><p className="subhead">Queue counts from the authenticated WordPress agent.</p><div className="repair-summary-grid" style={{marginTop:14}}><div><small>PENDING</small><b>{agentDashboard?.counts?.queued ?? "—"}</b><p>Approved jobs waiting</p></div><div><small>PROCESSING</small><b>{agentDashboard?.counts?.claimed ?? "—"}</b><p>Claimed by plugin</p></div><div><small>COMPLETED</small><b>{agentDashboard?.counts?.completed ?? "—"}</b><p>Reported completed</p></div><div><small>FAILED</small><b>{agentDashboard?.counts?.failed ?? "—"}</b><p>Needs review</p></div></div></section>
  <section className="repair-safety-note"><LockKeyhole size={17}/><div><b>Connection safety</b><p>A missing or stale heartbeat means the plugin has not recently reported in; it does not prove the website is offline. Repairs remain approval-gated. Never share signing secrets or private admin keys.</p></div></section>
  {notice && <div className="notice">{notice}</div>}
 </div> : active === 'AI Repair Center' ? <div className="content repair-view">
        <div className="welcome-row"><div><div className="eyebrow"><WandSparkles size={14}/> CONTROLLED WEBSITE REPAIRS</div><h1>AI Repair Center</h1><p className="subhead">Turn crawl findings into reviewed, traceable repair proposals.</p></div><span className="workflow-badge">REPAIR CENTER 1.0</span></div>
        <section className="repair-banner"><div className="repair-banner-icon"><ShieldCheck size={22}/></div><div><b>Safe-by-design repair workflow</b><p>Review each proposal, approve only what you want, then connect a supported website integration to apply and verify changes.</p></div></section>
        <section className="panel" style={{marginBottom:14,padding:16}}>
          <div className="repair-toolbar"><div><h3>Private workspace access</h3><p>Enter the existing INTEGRATION_ADMIN_KEY from Cloudflare Pages. It is sent only in a secure request header.</p></div><span className="workflow-badge">PRIVATE</span></div>
          <input type="password" value={integrationKey} onChange={e=>setIntegrationKey(e.target.value)} placeholder="INTEGRATION_ADMIN_KEY" autoComplete="off" style={{width:"100%",maxWidth:420,marginTop:10}}/>
        </section>
        <section className="panel repair-execution-panel">
          <div className="panel-heading"><div><h2>Auto-Repair Workspace</h2><p>Prepare an SEO title and meta description repair. Preview is read-only; apply requires explicit approval.</p></div><span className="repair-category approval">CONTROLLED MODE</span></div>
          <div className="repair-execution-grid">
            <label>Website platform<select value={repairPlatform} onChange={e=>{setRepairPlatform(e.target.value);setRepairPreview(null)}}><option value="cloudflare-pages">Cloudflare Pages (GitHub-connected)</option><option value="wordpress">WordPress (Rank Math / Yoast REST fields)</option></select></label>
            {repairPlatform === 'wordpress'
              ? <label>Exact WordPress page URL<input value={selectedRepairUrl} onChange={e=>setSelectedRepairUrl(e.target.value)} placeholder="https://example.com/page/" /></label>
              : <label>Repository HTML file path<input value={repairFilePath} onChange={e=>setRepairFilePath(e.target.value)} placeholder="index.html" /></label>}
            <label>Proposed SEO title<input value={repairTitle} onChange={e=>setRepairTitle(e.target.value)} maxLength={70} placeholder="Clear, descriptive page title" /></label>
            <label>Proposed meta description<textarea value={repairDescription} onChange={e=>setRepairDescription(e.target.value)} maxLength={180} rows={3} placeholder="Accurately summarize this page for search visitors." /></label>
          </div>
          <div className="repair-card-footer"><span>Cloudflare Pages edits go to a dedicated GitHub branch. WordPress creates a metadata backup before applying. WordPress rollback requires a fresh preview and a separate 5-minute approval.</span><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button disabled={repairBusy} onClick={()=>runRepair('preview')}>{repairBusy?'Working…':'Prepare preview'}</button>{repairPlatform==='wordpress' && repairJobId && <button disabled={repairBusy} onClick={refreshRepairJob}>Check queue result</button>}<button className="repair-approved" disabled={repairBusy || !repairPreview?.preview || repairPlatform==='wordpress' && !repairPreview?.approval_token} onClick={()=>runRepair('apply')}>Approve & apply</button>{repairPlatform==='wordpress' && <><button disabled={repairBusy || !repairBackupId} onClick={()=>runRepair('rollback-preview')}>Prepare rollback</button><button className="repair-approved" disabled={repairBusy || !repairPreview?.rollback_preview || !repairPreview?.approval_token} onClick={()=>runRepair('rollback')}>Approve rollback</button></>}</div></div>
          {notice && <div className="notice" role="status" aria-live="polite">{notice}</div>}
          {repairPreview && <div className="repair-action"><small>{repairPreview.applied?'APPLIED & VERIFIED':repairPreview.queued?'QUEUED':'READ-ONLY PREVIEW'}</small><p>{repairPreview.url || repairPreview.filePath || 'Repair target'}</p><pre>{JSON.stringify(repairPreview,null,2)}</pre></div>}
        </section>
        {!crawlResult ? <section className="panel repair-empty"><div className="coming-icon"><FileSearch size={24}/></div><h2>Run a full website crawl first</h2><p>Repair proposals are generated from actual page-level crawl findings. No sample issues or guessed fixes are shown.</p><button onClick={() => setActive('Site Audit')}>Open Site Audit</button></section> : (() => {
          const findings = buildDiagnosis(crawlResult);
          const proposals = crawlResult.crawlQuality?.reliable === false ? [] : findings.flatMap((item:any) => item.pages.map((finding:any) => {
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
      </div> : <div className="content placeholder-view"><div className="eyebrow"><Sparkles size={14}/> ZAINTOK WORKSPACE</div><h1>{active}</h1><p className="subhead">This module is part of the Zaintok product roadmap.</p><div className="coming-card"><div className="coming-icon"><WandSparkles size={25}/></div><h2>Coming in the next build</h2><p>The {active} module is not connected in this frontend preview yet. Core scanning, diagnosis and repair services will be developed next.</p><button onClick={() => setActive('Overview')}>Back to overview</button></div></div>}
    </main>
  </div>
}