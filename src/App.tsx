import { useState } from 'react'
import {
  Activity, ArrowUpRight, BarChart3, Bot, CheckCircle2, ChevronDown,
  CircleHelp, FileSearch, Globe2, LayoutDashboard, Link2, LockKeyhole,
  Menu, Plus, Search, Settings, ShieldCheck, Sparkles, WandSparkles,
  X, Zap
} from 'lucide-react'

const nav = [
  { label: 'Overview', icon: LayoutDashboard },
  { label: 'Websites', icon: Globe2 },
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
export default function App() {
  const [active, setActive] = useState('Overview')
  const [url, setUrl] = useState('')
  const [notice, setNotice] = useState('')
  const [scanning, setScanning] = useState(false)
  const [scanResult, setScanResult] = useState<any>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const isOverview = active === 'Overview'
  async function connect() {
    const normalized = url.trim()
    if (!/^https?:\\/\\/.+\\..+/.test(normalized)) {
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
          <div className="hero-copy"><div className="hero-tag"><Zap size={14}/> YOUR WEBSITE, UNDERSTOOD</div><h2>From website issues<br/>to <span>intelligent action.</span></h2><p>Scan, diagnose, repair and verify — all from one intelligent workspace.</p><div className="connect-form"><Link2 size={18}/><input value={url} onChange={e => {setUrl(e.target.value);setNotice('')}} onKeyDown={e => e.key === 'Enter' && connect()} placeholder="https://yourwebsite.com"/><button onClick={connect} disabled={scanning}>{scanning ? "Scanning…" : "Scan website"} <ArrowUpRight size={16}/></button></div>{notice && <div className="notice">{notice}</div>}<small className="safe-note"><LockKeyhole size={13}/> Your website won't be changed in this preview.</small></div>
          <div className="hero-art"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="glow-core"><div className="core-z">Z</div></div><div className="float-card scan-card"><span className="dot blue-dot"/><div><b>Website intelligence</b><small>Ready to get started</small></div></div><div className="float-card shield-card"><ShieldCheck size={18}/><span>Safe by design</span></div><div className="float-card ai-card"><Sparkles size={16}/><span>AI powered</span></div></div>
        </section>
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
      </div> : <div className="content placeholder-view"><div className="eyebrow"><Sparkles size={14}/> ZAINTOK WORKSPACE</div><h1>{active}</h1><p className="subhead">This module is part of the Zaintok product roadmap.</p><div className="coming-card"><div className="coming-icon"><WandSparkles size={25}/></div><h2>Coming in the next build</h2><p>The {active} module is not connected in this frontend preview yet. Core scanning, diagnosis and repair services will be developed next.</p><button onClick={() => setActive('Overview')}>Back to overview</button></div></div>}
    </main>
  </div>
}