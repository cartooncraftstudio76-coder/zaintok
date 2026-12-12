import { useEffect, useState } from 'react'
import { CheckCircle2, Globe2, LockKeyhole, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import CustomerRepair from './CustomerRepair'

async function api(path: string, body?: unknown) {
  const response = await fetch(path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status}).`)
  return data
}

export default function AccountView({ user, usage, onAuthChange }: {
  user: any; usage: any; onAuthChange: (user: any, usage: any) => void
}) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [websites, setWebsites] = useState<any[]>([])
  const [siteUrl, setSiteUrl] = useState('')
  const [reports, setReports] = useState<any[]>([])

  async function loadWebsites() {
    try {
      const loaded = (await api('/api/websites')).websites || []
      // Cloudflare KV is eventually consistent: a just-added website can be
      // missing from the list for a few seconds. Merge instead of replacing
      // so the new website (and its verification token) never disappears.
      setWebsites(prev => {
        const byId = new Map(prev.map((s: any) => [s.id, s]))
        for (const site of loaded) byId.set(site.id, site)
        return [...byId.values()]
      })
    } catch { /* keep current list */ }
  }
  useEffect(() => { if (user) loadWebsites() }, [user?.id])
  useEffect(() => {
    if (!user) { setReports([]); return }
    api('/api/reports').then((d) => setReports(d.reports || [])).catch(() => setReports([]))
  }, [user?.id])

  async function submitAuth() {
    setBusy('auth'); setNotice('')
    try {
      const data = await api('/api/auth', mode === 'signup'
        ? { action: 'signup', name, email, password }
        : { action: 'login', email, password })
      setPassword('')
      onAuthChange(data.user, data.usage)
      setNotice(mode === 'signup' ? 'Account created. Add your website below.' : 'Signed in.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Sign-in failed.') }
    finally { setBusy('') }
  }
  async function logout() {
    try { await api('/api/auth', { action: 'logout' }) } catch { /* cookie cleared server-side when reachable */ }
    onAuthChange(null, null); setWebsites([]); setNotice('Signed out.')
  }
  async function addWebsite() {
    setBusy('add'); setNotice('')
    try {
      const data = await api('/api/websites', { action: 'add', url: siteUrl })
      setSiteUrl('')
      if (data.website) setWebsites(prev => [...prev.filter((s: any) => s.id !== data.website.id), data.website])
      loadWebsites()
      setNotice('Website added. Verify ownership using the instructions below.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not add website.') }
    finally { setBusy('') }
  }
  async function websiteAction(action: string, id: string) {
    setBusy(id + action); setNotice('')
    try {
      const data = await api('/api/websites', { action, id })
      if (action === 'delete') setWebsites(prev => prev.filter((s: any) => s.id !== id))
      else if (data.website) setWebsites(prev => prev.map((s: any) => s.id === id ? data.website : s))
      setNotice(data.message || (action === 'delete' ? 'Website removed.' : 'Done.'))
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Action failed.') }
    finally { setBusy('') }
  }

  return <div className="content repair-view">
    <div className="eyebrow"><Sparkles size={14}/> ZAINTOK ACCOUNT</div>
    <h1 style={{ font: '800 27px Manrope,sans-serif', letterSpacing: '-1px', margin: '8px 0 5px' }}>Account &amp; websites</h1>
    <p className="subhead">Sign in, add your website, verify ownership, then crawl and repair with your approval. Repairs are never applied without your approval of the exact preview.</p>
    {notice && <div className="notice" style={{ color: '#4c3fd6', marginTop: 12 }}>{notice}</div>}

    {!user ? <section className="panel" style={{ marginTop: 18, padding: 18, maxWidth: 520 }}>
      <div className="panel-heading"><div><h3>{mode === 'signup' ? 'Create your free account' : 'Sign in'}</h3>
        <p>Free plan: 1 website, 10 crawls per month. Password must be at least 10 characters.</p></div>
        <span className="workflow-badge"><LockKeyhole size={12}/> SECURE</span></div>
      <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
        {mode === 'signup' && <input value={name} onChange={e => setName(e.target.value)} placeholder="Your name" autoComplete="name" />}
        <input value={email} onChange={e => setEmail(e.target.value)} placeholder="Email address" type="email" autoComplete="email" />
        <input value={password} onChange={e => setPassword(e.target.value)} placeholder="Password (min. 10 characters)" type="password"
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          onKeyDown={e => e.key === 'Enter' && submitAuth()} />
        <button onClick={submitAuth} disabled={busy === 'auth'} style={{ border: 0, borderRadius: 8, background: 'linear-gradient(110deg,#2869f5,#7953e8)', color: '#fff', fontWeight: 650, padding: '10px 14px', cursor: 'pointer' }}>
          {busy === 'auth' ? 'Working…' : mode === 'signup' ? 'Create free account' : 'Sign in'}
        </button>
        <button onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')} style={{ border: 0, background: 'none', color: '#4c3fd6', cursor: 'pointer', fontSize: 12 }}>
          {mode === 'signup' ? 'Already have an account? Sign in' : 'New to Zaintok? Create a free account'}
        </button>
        <small style={{ color: '#929bb1' }}>Email verification and password reset are coming in the next phase — keep your password safe.</small>
      </div>
    </section> : <>
      <section className="panel" style={{ marginTop: 18, padding: 18 }}>
        <div className="panel-heading"><div><h3>{user.name}</h3><p>{user.email} · {String(user.plan).toUpperCase()} plan</p></div>
          <button onClick={logout} style={{ border: '1px solid #e8ebf4', background: 'white', borderRadius: 8, padding: '8px 12px', cursor: 'pointer' }}>Sign out</button></div>
        {usage && <p style={{ fontSize: 12, color: '#65738d' }}>Crawls this month ({usage.month}): <b>{usage.crawls} / {usage.limits.crawlsPerMonth}</b> · Websites included: <b>{usage.limits.websites}</b> · Pages per crawl: <b>{usage.limits.maxPagesPerCrawl}</b></p>}
      </section>

      <section className="panel" style={{ marginTop: 14, padding: 18 }}>
        <div className="panel-heading"><div><h3>My websites</h3><p>Only verified websites can use repair actions.</p></div><span className="workflow-badge"><Globe2 size={12}/> {websites.length} SITE(S)</span></div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <input value={siteUrl} onChange={e => setSiteUrl(e.target.value)} placeholder="https://yourwebsite.com" style={{ flex: 1, minWidth: 220 }}
            onKeyDown={e => e.key === 'Enter' && addWebsite()} />
          <button onClick={addWebsite} disabled={busy === 'add'} style={{ border: 0, borderRadius: 8, background: 'linear-gradient(110deg,#2869f5,#7953e8)', color: '#fff', fontWeight: 650, padding: '10px 14px', cursor: 'pointer' }}>
            {busy === 'add' ? 'Adding…' : 'Add website'}
          </button>
        </div>
        {websites.map(site => <article key={site.id} style={{ borderTop: '1px solid #edf0f7', padding: '14px 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div><b>{site.name}</b><div style={{ fontSize: 12, color: '#65738d' }}>{site.url}</div></div>
            <span style={{ fontSize: 11, fontWeight: 700, color: site.verified ? '#1d9d74' : '#c47b12' }}>
              {site.verified ? <><CheckCircle2 size={13}/> VERIFIED</> : 'NOT VERIFIED'}
            </span>
          </div>
          {!site.verified && <div style={{ fontSize: 12, color: '#65738d', lineHeight: 1.7, marginTop: 8 }}>
            <p>Prove this website is yours — choose one:</p>
            <p><b>WordPress:</b> paste this token in <b>Settings → Zaintok Connection → Ownership verification token</b> in the Zaintok plugin, click <b>Save connection</b>, then <b>Sync now</b> in the plugin, then click Verify ownership here:</p>
            <code style={{ display: 'block', overflowWrap: 'anywhere' }}>{site.verificationToken}</code>
            <p>1. Or add this tag inside your homepage <code>&lt;head&gt;</code>, deploy, then click Verify:</p>
            <code style={{ display: 'block', overflowWrap: 'anywhere' }}>{site.verificationMetaTag}</code>
            <p>2. Or create the file <code>{site.verificationFilePath}</code> containing only:</p>
            <code style={{ display: 'block', overflowWrap: 'anywhere' }}>{site.verificationToken}</code>
          </div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            {!site.verified && <button onClick={() => websiteAction('verify', site.id)} disabled={busy === site.id + 'verify'}
              style={{ border: 0, borderRadius: 8, background: 'linear-gradient(110deg,#2869f5,#7953e8)', color: '#fff', fontWeight: 650, padding: '8px 12px', cursor: 'pointer' }}>
              {busy === site.id + 'verify' ? 'Checking…' : 'Verify ownership'}</button>}
            <button onClick={() => websiteAction('delete', site.id)} disabled={busy === site.id + 'delete'}
              style={{ border: '1px solid #f0d7d7', background: 'white', color: '#b03a3a', borderRadius: 8, padding: '8px 12px', cursor: 'pointer' }}>
              <Trash2 size={13}/> Remove</button>
          </div>
        </article>)}
        {!websites.length && <p style={{ fontSize: 12, color: '#929bb1' }}>No websites yet. Add your first website above.</p>}
      </section>

      <CustomerRepair websites={websites} />

      <section className="panel" style={{ marginTop: 14, padding: 18 }}>
        <div className="panel-heading"><div><h3>Crawl history</h3><p>Your latest 20 signed-in crawls with SEO / GEO / AEO scores.</p></div>
          <span className="workflow-badge">{reports.length} REPORT(S)</span></div>
        {reports.map((r) => <article key={r.id} style={{ borderTop: '1px solid #edf0f7', padding: '10px 0', fontSize: 12, color: '#65738d' }}>
          <b style={{ color: '#1c2440' }}>{r.url}</b> · {new Date(r.scannedAt).toLocaleString()}<br />
          {r.pagesCrawled} pages · {r.warnings} warnings · {r.errors} errors ·
          SEO {r.seoScore ?? '—'} · GEO {r.geoScore ?? '—'} · AEO {r.aeoScore ?? '—'}
        </article>)}
        {!reports.length && <p style={{ fontSize: 12, color: '#929bb1' }}>No crawls saved yet. Run a full website crawl while signed in and it will appear here.</p>}
      </section>
    </>}

    <section className="panel" style={{ marginTop: 14, padding: 18 }}>
      <div className="panel-heading"><div><h3>Plans</h3><p>Payments are not enabled yet — no checkout, no card required.</p></div><span className="workflow-badge"><ShieldCheck size={12}/> PHASE 2</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12, marginTop: 14 }}>
        {[['Free', '1 website · 10 crawls/month · 50 pages per crawl', user?.plan === 'free' ? 'YOUR PLAN' : 'AVAILABLE'],
          ['Pro', '5 websites · 100 crawls/month', 'COMING SOON'],
          ['Business', '20 websites · 500 crawls/month', 'COMING SOON']].map(([plan, detail, badge]) =>
          <div key={plan} style={{ border: '1px solid #edf0f7', borderRadius: 12, padding: 14 }}>
            <b>{plan}</b><span style={{ float: 'right', fontSize: 9, fontWeight: 700, color: '#7973d5' }}>{badge}</span>
            <p style={{ fontSize: 12, color: '#65738d' }}>{detail}</p>
          </div>)}
      </div>
    </section>
  </div>
}
