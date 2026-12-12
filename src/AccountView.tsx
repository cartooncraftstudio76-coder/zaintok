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

// Paddle.js overlay checkout (Paddle is merchant of record). Loaded lazily
// only when the admin has configured Paddle; the plan itself is changed
// server-side by the signed Paddle webhook, never by this browser code.
let paddleReady: Promise<any> | null = null
function loadPaddle(config: any): Promise<any> {
  if ((window as any).Paddle) return Promise.resolve((window as any).Paddle)
  if (!paddleReady) {
    paddleReady = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://cdn.paddle.com/paddle/v2/paddle.js'
      script.onload = () => {
        const paddle = (window as any).Paddle
        if (!paddle) { reject(new Error('Paddle checkout failed to load.')); return }
        if (config.environment === 'sandbox') paddle.Environment.set('sandbox')
        paddle.Initialize({ token: config.clientToken })
        resolve(paddle)
      }
      script.onerror = () => { paddleReady = null; reject(new Error('Paddle checkout failed to load.')) }
      document.head.appendChild(script)
    })
  }
  return paddleReady
}

export default function AccountView({ user, usage, onAuthChange }: {
  user: any; usage: any; onAuthChange: (user: any, usage: any) => void
}) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('signup')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [websites, setWebsites] = useState<any[]>([])
  const [siteUrl, setSiteUrl] = useState('')
  const [reports, setReports] = useState<any[]>([])
  const [billing, setBilling] = useState<any>(null)
  const [resetToken, setResetToken] = useState('')
  const [newPassword, setNewPassword] = useState('')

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
  useEffect(() => { api('/api/billing').then(setBilling).catch(() => setBilling(null)) }, [user?.id, user?.plan])
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const verifyToken = params.get('verify_token')
    const reset = params.get('reset_token')
    const billingParam = params.get('billing')
    if (billingParam === 'success') setNotice('Payment received. Your plan updates within a few seconds — refresh if it still shows the old plan.')
    if (billingParam === 'cancelled') setNotice('Checkout cancelled. No payment was taken.')
    if (reset) setResetToken(reset)
    if (verifyToken) {
      api('/api/auth', { action: 'verify-email', token: verifyToken })
        .then((d) => { setNotice(d.message || 'Email verified.'); if (d.user) onAuthChange(d.user, usage) })
        .catch((e) => setNotice(e instanceof Error ? e.message : 'Verification failed.'))
    }
    if (verifyToken || reset || billingParam) window.history.replaceState({}, '', window.location.pathname)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function submitAuth() {
    setBusy('auth'); setNotice('')
    try {
      if (mode === 'forgot') {
        const data = await api('/api/auth', { action: 'forgot-password', email })
        setNotice(data.emailConfigured === false
          ? 'Email sending is not configured by the admin yet, so password reset emails cannot be sent right now.'
          : data.message)
        return
      }
      const data = await api('/api/auth', mode === 'signup'
        ? { action: 'signup', name, email, password }
        : { action: 'login', email, password })
      setPassword('')
      onAuthChange(data.user, data.usage)
      setNotice(mode === 'signup'
        ? data.verificationEmailSent
          ? 'Account created. We sent a verification email — you can use your account right away. Add your website below.'
          : 'Account created. Email sending is not configured by the admin yet, so verification is pending — your account still works. Add your website below.'
        : 'Signed in.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Sign-in failed.') }
    finally { setBusy('') }
  }
  async function logout() {
    try { await api('/api/auth', { action: 'logout' }) } catch { /* cookie cleared server-side when reachable */ }
    onAuthChange(null, null); setWebsites([]); setNotice('Signed out.')
  }
  async function resendVerification() {
    setBusy('resend'); setNotice('')
    try {
      const data = await api('/api/auth', { action: 'resend-verification' })
      setNotice(data.message || 'Done.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not resend verification email.') }
    finally { setBusy('') }
  }
  async function submitReset() {
    setBusy('reset'); setNotice('')
    try {
      const data = await api('/api/auth', { action: 'reset-password', token: resetToken, password: newPassword })
      setResetToken(''); setNewPassword(''); setMode('login')
      onAuthChange(null, null)
      setNotice(data.message || 'Password reset. Please sign in.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Password reset failed.') }
    finally { setBusy('') }
  }
  async function billingAction(action: string, plan?: string) {
    setBusy('billing' + (plan || action)); setNotice('')
    try {
      const data = await api('/api/billing', { action, plan })
      if (data.url) window.location.href = data.url
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Billing is unavailable.') }
    finally { setBusy('') }
  }
  async function paddleCheckout(plan: string) {
    if (!user || !billing?.paddle) return
    setBusy('billing' + plan); setNotice('')
    try {
      const paddle = await loadPaddle(billing.paddle)
      paddle.Checkout.open({
        items: [{ priceId: billing.paddle.prices[plan], quantity: 1 }],
        customer: { email: user.email },
        customData: { userId: user.id },
        settings: { successUrl: 'https://zaintok.pages.dev/?billing=success' },
      })
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Paddle checkout is unavailable.') }
    finally { setBusy('') }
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

    {resetToken && <section className="panel" style={{ marginTop: 18, padding: 18, maxWidth: 520 }}>
      <div className="panel-heading"><div><h3>Set a new password</h3>
        <p>Choose a new password (at least 10 characters). This signs you out everywhere.</p></div>
        <span className="workflow-badge"><LockKeyhole size={12}/> RESET</span></div>
      <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
        <input value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="New password (min. 10 characters)" type="password"
          autoComplete="new-password" onKeyDown={e => e.key === 'Enter' && submitReset()} />
        <button onClick={submitReset} disabled={busy === 'reset'} style={{ border: 0, borderRadius: 8, background: 'linear-gradient(110deg,#2869f5,#7953e8)', color: '#fff', fontWeight: 650, padding: '10px 14px', cursor: 'pointer' }}>
          {busy === 'reset' ? 'Working…' : 'Reset password'}
        </button>
      </div>
    </section>}

    {!user ? <section className="panel" style={{ marginTop: 18, padding: 18, maxWidth: 520 }}>
      <div className="panel-heading"><div><h3>{mode === 'signup' ? 'Create your free account' : mode === 'forgot' ? 'Forgot your password?' : 'Sign in'}</h3>
        <p>{mode === 'forgot' ? 'Enter your account email and we will send a reset link if an account exists.' : 'Free plan: 1 website, 10 crawls per month. Password must be at least 10 characters.'}</p></div>
        <span className="workflow-badge"><LockKeyhole size={12}/> SECURE</span></div>
      <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
        {mode === 'signup' && <input value={name} onChange={e => setName(e.target.value)} placeholder="Your name" autoComplete="name" />}
        <input value={email} onChange={e => setEmail(e.target.value)} placeholder="Email address" type="email" autoComplete="email" />
        {mode !== 'forgot' && <input value={password} onChange={e => setPassword(e.target.value)} placeholder="Password (min. 10 characters)" type="password"
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          onKeyDown={e => e.key === 'Enter' && submitAuth()} />}
        <button onClick={submitAuth} disabled={busy === 'auth'} style={{ border: 0, borderRadius: 8, background: 'linear-gradient(110deg,#2869f5,#7953e8)', color: '#fff', fontWeight: 650, padding: '10px 14px', cursor: 'pointer' }}>
          {busy === 'auth' ? 'Working…' : mode === 'signup' ? 'Create free account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}
        </button>
        <button onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')} style={{ border: 0, background: 'none', color: '#4c3fd6', cursor: 'pointer', fontSize: 12 }}>
          {mode === 'signup' ? 'Already have an account? Sign in' : 'New to Zaintok? Create a free account'}
        </button>
        {mode === 'login' && <button onClick={() => setMode('forgot')} style={{ border: 0, background: 'none', color: '#4c3fd6', cursor: 'pointer', fontSize: 12 }}>
          Forgot password?
        </button>}
        {mode === 'signup' && <small style={{ color: '#929bb1' }}>By creating an account you agree to our <a href="/?page=terms">Terms of Service</a>, <a href="/?page=privacy">Privacy Policy</a> and <a href="/?page=refund">Refund Policy</a>.</small>}
        <small style={{ color: '#929bb1' }}>{billing?.emailConfigured
          ? 'We email a verification link when you sign up. Your account works while verification is pending.'
          : 'Email sending is not configured by the admin yet, so verification and reset emails cannot be sent right now. Accounts still work.'}</small>
      </div>
    </section> : <>
      <section className="panel" style={{ marginTop: 18, padding: 18 }}>
        <div className="panel-heading"><div><h3>{user.name}</h3><p>{user.email} · {String(user.plan).toUpperCase()} plan</p></div>
          <button onClick={logout} style={{ border: '1px solid #e8ebf4', background: 'white', borderRadius: 8, padding: '8px 12px', cursor: 'pointer' }}>Sign out</button></div>
        {usage && <p style={{ fontSize: 12, color: '#65738d' }}>Crawls this month ({usage.month}): <b>{usage.crawls} / {usage.limits.crawlsPerMonth}</b> · Websites included: <b>{usage.limits.websites}</b> · Pages per crawl: <b>{usage.limits.maxPagesPerCrawl}</b></p>}
        <p style={{ fontSize: 12, color: user.emailVerified ? '#1d9d74' : '#c47b12', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {user.emailVerified ? <><CheckCircle2 size={13}/> Email verified</> : <>Email not verified yet{billing && !billing.emailConfigured ? ' — email sending is not configured by the admin yet, your account still works' : ''}</>}
          {!user.emailVerified && billing?.emailConfigured && <button onClick={resendVerification} disabled={busy === 'resend'}
            style={{ border: '1px solid #e8ebf4', background: 'white', borderRadius: 8, padding: '5px 10px', cursor: 'pointer', fontSize: 12 }}>
            {busy === 'resend' ? 'Sending…' : 'Resend verification email'}</button>}
        </p>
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
      <div className="panel-heading"><div><h3>Plans</h3><p>{billing?.provider === 'paddle'
        ? 'Upgrade securely with Paddle (merchant of record — taxes handled for you). Cancel anytime from Manage billing.'
        : billing?.configured
        ? 'Upgrade securely with Stripe. Cancel anytime from Manage billing.'
        : 'Payments are not enabled yet — no checkout, no card required.'}</p></div>
        <span className="workflow-badge"><ShieldCheck size={12}/> PHASE 3</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12, marginTop: 14 }}>
        {([['free', 'Free', '$0/month · 1 website · 10 crawls/month · 50 pages per crawl'],
          ['pro', 'Pro', '$9/month · 5 websites · 100 crawls/month'],
          ['business', 'Business', '$29/month · 20 websites · 500 crawls/month']] as const).map(([id, plan, detail]) =>
          <div key={id} style={{ border: '1px solid #edf0f7', borderRadius: 12, padding: 14 }}>
            <b>{plan}</b><span style={{ float: 'right', fontSize: 9, fontWeight: 700, color: '#7973d5' }}>
              {user?.plan === id ? 'YOUR PLAN' : id === 'free' ? 'AVAILABLE' : (billing?.paddleConfigured || billing?.configured) ? 'UPGRADE' : 'COMING SOON'}</span>
            <p style={{ fontSize: 12, color: '#65738d' }}>{detail}</p>
            {id !== 'free' && (billing?.paddleConfigured || billing?.configured) && user && user.plan !== id &&
              <button onClick={() => billing.provider === 'paddle' ? paddleCheckout(id) : billingAction('checkout', id)} disabled={busy === 'billing' + id}
                style={{ border: 0, borderRadius: 8, background: 'linear-gradient(110deg,#2869f5,#7953e8)', color: '#fff', fontWeight: 650, padding: '8px 12px', cursor: 'pointer', fontSize: 12 }}>
                {busy === 'billing' + id ? 'Opening checkout…' : `Upgrade to ${plan}`}</button>}
            {id !== 'free' && (billing?.paddleConfigured || billing?.configured) && !user &&
              <p style={{ fontSize: 12, color: '#929bb1' }}>Sign in to upgrade.</p>}
          </div>)}
      </div>
      {user && (billing?.hasPaddleCustomer || (billing?.configured && billing.hasBillingCustomer)) &&
        <button onClick={() => billingAction('portal')} disabled={busy === 'billingportal'}
          style={{ marginTop: 12, border: '1px solid #e8ebf4', background: 'white', borderRadius: 8, padding: '8px 12px', cursor: 'pointer', fontSize: 12 }}>
          {busy === 'billingportal' ? 'Opening…' : 'Manage billing'}</button>}
    </section>
  </div>
}
