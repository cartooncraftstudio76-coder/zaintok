import { useState } from 'react'
import { PRICING_PLANS } from './pricing'
import {
  ArrowRight, Bot, CheckCircle2, FileSearch, Globe2, History,
  Link2, LockKeyhole, Menu, ShieldCheck, Sparkles, WandSparkles, X, Zap,
} from 'lucide-react'


const FEATURES = [
  { icon: FileSearch, title: 'Full website crawl', text: 'Crawl up to 50 pages and find title, description, canonical, heading, image ALT, duplicate and broken-link issues with evidence.' },
  { icon: Bot, title: 'GEO & AEO readiness', text: 'See how ready your site is for AI search: structured data, entity schema, FAQ signals, author/date, citations and AI-crawler access.' },
  { icon: WandSparkles, title: 'Repair pack generator', text: 'Get ready-to-use llms.txt, JSON-LD schema and Open Graph/Twitter tags generated from your real crawl — preview only, nothing applied silently.' },
  { icon: ShieldCheck, title: 'WordPress approval repair', text: 'Connect the Zaintok plugin, preview the exact change, approve it, and only then is it applied — with backup and read-back verification.' },
  { icon: Globe2, title: 'HTML repaired download', text: 'For static HTML sites, download repaired HTML files with schema and social tags fixed. You review, deploy, and re-crawl to verify.' },
  { icon: History, title: 'History & rollback', text: 'Every repair keeps before/after values and a backup ID, so you can prepare a rollback preview if you ever need to undo a change.' },
]

const STEPS = [
  ['01', 'Audit', 'Enter your website URL. Zaintok crawls it and scores SEO, GEO and AEO readiness from real evidence.'],
  ['02', 'Preview', 'See the exact proposed fixes — title, description, schema, tags — before anything changes.'],
  ['03', 'Approve', 'Nothing is applied without your approval of the exact preview. You stay in control.'],
  ['04', 'Repair & verify', 'Approved repairs are applied with a backup, then read back and verified. Re-crawl to see your new score.'],
]

const FAQS = [
  ['Will Zaintok change my website without asking?', 'No. Repairs are approval-based. Zaintok shows a read-only preview first, and a change is queued only after you approve that exact preview with a single-use approval token. Every applied repair keeps a backup and is read back to verify it.'],
  ['Which platforms does Zaintok support?', 'Auditing works for any public website. WordPress sites can use the Zaintok plugin for approval-based title/description repair. Static HTML sites can download repaired HTML files or upload a site ZIP for a repaired copy. More platform adapters are planned.'],
  ['Does a high GEO/AEO score guarantee AI citations or rankings?', 'No. SEO, GEO and AEO scores are transparent readiness signals based on crawl evidence — structured data, FAQ content, author/date, citations and similar signals. They help you fix real gaps, but no tool can guarantee Google rankings or inclusion in AI answers.'],
  ['What does the free plan include?', 'One website, 10 crawls per month and full SEO/GEO/AEO scoring with a repair pack preview. No card required. You can also run the free score check on this page without an account.'],
  ['Can I cancel anytime?', 'Yes. Paid plans are monthly subscriptions managed through our payment provider; you can cancel from billing settings and keep using Zaintok until the end of the paid period.'],
  ['Does Zaintok invent content like FAQs or author names?', 'No. Zaintok never invents author/date, contact details, prices or FAQ answers. Where your facts are needed, it leaves a clear TODO or a draft for your approval.'],
]

function normalizeUrl(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (!url.hostname.includes('.')) return null
    return url.toString()
  } catch { return null }
}

export default function LandingPage({ onGetStarted, onSignIn }: { onGetStarted: () => void; onSignIn: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [checkUrl, setCheckUrl] = useState('')
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')
  const [checkResult, setCheckResult] = useState<any>(null)

  async function runFreeCheck() {
    const normalized = normalizeUrl(checkUrl)
    if (!normalized) { setCheckError('Please enter a valid website URL, for example yourwebsite.com'); return }
    setChecking(true); setCheckError(''); setCheckResult(null)
    try {
      const response = await fetch('/api/crawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: normalized, maxPages: 10 }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !Array.isArray(data.pages)) throw new Error(data.error || 'The free check could not be completed. Please try again.')
      setCheckResult(data)
    } catch (error: any) {
      setCheckError(error?.message || 'The free check could not be completed. Please try again.')
    } finally { setChecking(false) }
  }

  const summary = checkResult?.summary
  const topIssues: any[] = (checkResult?.geoAeo?.recommendations || []).slice(0, 4)

  return <div className="landing">
    <header className="landing-nav">
      <a className="landing-brand" href="#top" aria-label="Zaintok home"><span className="brand-mark">Z</span>zaintok</a>
      <nav className={menuOpen ? 'landing-links open' : 'landing-links'} aria-label="Main">
        <a href="#features" onClick={() => setMenuOpen(false)}>Features</a>
        <a href="#how" onClick={() => setMenuOpen(false)}>How it works</a>
        <a href="#pricing" onClick={() => setMenuOpen(false)}>Pricing</a>
        <a href="#faq" onClick={() => setMenuOpen(false)}>FAQ</a>
        <button type="button" className="landing-signin" onClick={onSignIn}>Sign in</button>
        <button type="button" className="landing-cta" onClick={onGetStarted}>Get started free</button>
      </nav>
      <button type="button" className="landing-menu" aria-label="Toggle menu" onClick={() => setMenuOpen(v => !v)}>{menuOpen ? <X size={20} /> : <Menu size={20} />}</button>
    </header>

    <main id="top">
      <section className="landing-hero">
        <div className="landing-hero-copy">
          <span className="hero-tag"><Zap size={14} /> AI SEO AUTO-REPAIR</span>
          <h1>Your website has SEO issues. <span>Zaintok fixes them — with your approval.</span></h1>
          <p>Audit → preview → approve → repair → verify. Zaintok crawls your website, scores SEO, GEO and AEO readiness, and prepares real fixes for schema, meta tags and AI-search signals. Nothing changes until you approve the exact preview.</p>
          <div className="landing-check" role="form" aria-label="Free website score check">
            <Link2 size={18} />
            <input value={checkUrl} onChange={e => { setCheckUrl(e.target.value); setCheckError('') }}
              onKeyDown={e => e.key === 'Enter' && runFreeCheck()}
              placeholder="yourwebsite.com" aria-label="Your website URL" inputMode="url" />
            <button type="button" onClick={runFreeCheck} disabled={checking}>{checking ? 'Checking…' : 'Check my score free'} <ArrowRight size={16} /></button>
          </div>
          <small className="landing-note"><LockKeyhole size={13} /> Free check, no account needed. Your website is only read, never changed.</small>
          {checkError && <p className="landing-error" role="alert">{checkError}</p>}
          {summary && <div className="landing-result" aria-live="polite">
            <h2>Your free score for {checkResult.url}</h2>
            <div className="landing-scores">
              <div><b>{summary.seoScore ?? '—'}<small>/100</small></b><span>SEO score</span></div>
              <div><b>{summary.geoScore ?? '—'}<small>/100</small></b><span>GEO readiness</span></div>
              <div><b>{summary.aeoScore ?? '—'}<small>/100</small></b><span>AEO readiness</span></div>
              <div><b>{(summary.warnings ?? 0) + (summary.errors ?? 0)}</b><span>Issues found</span></div>
            </div>
            {topIssues.length > 0 && <>
              <h3>Top things to fix</h3>
              <ul>{topIssues.map((issue: any) => <li key={issue.id}><CheckCircle2 size={15} /><span><b>{issue.title}</b> — {issue.evidence}</span></li>)}</ul>
            </>}
            <button type="button" className="landing-cta large" onClick={onGetStarted}>Create free account to fix these</button>
            <p className="landing-disclaimer">Scores are readiness signals from crawl evidence, not a guarantee of rankings or AI citations.</p>
          </div>}
        </div>
      </section>

      <section className="landing-section" aria-labelledby="problem-title">
        <div className="eyebrow"><Sparkles size={14} /> THE PROBLEM</div>
        <h2 id="problem-title">Audit tools tell you what is broken. Then leave you to fix it alone.</h2>
        <p className="landing-lead">Missing schema, incomplete social tags, no FAQ signals, weak entity data — most websites lose visibility in Google and AI search for fixable technical reasons. Zaintok does not stop at a report: it prepares the repair, shows you the preview, and verifies the fix after you approve it.</p>
      </section>

      <section className="landing-section" id="how" aria-labelledby="how-title">
        <div className="eyebrow"><Zap size={14} /> HOW IT WORKS</div>
        <h2 id="how-title">Four steps. You approve every change.</h2>
        <div className="landing-steps">
          {STEPS.map(([num, title, text]) => <article key={num} className="landing-step">
            <span className="step-number">{num}</span><h3>{title}</h3><p>{text}</p>
          </article>)}
        </div>
      </section>

      <section className="landing-section" id="features" aria-labelledby="features-title">
        <div className="eyebrow"><Sparkles size={14} /> FEATURES</div>
        <h2 id="features-title">Everything you need to repair, not just report</h2>
        <div className="landing-features">
          {FEATURES.map(feature => <article key={feature.title} className="landing-feature">
            <span className="landing-feature-icon"><feature.icon size={20} /></span>
            <h3>{feature.title}</h3><p>{feature.text}</p>
          </article>)}
        </div>
      </section>

      <section className="landing-section" id="pricing" aria-labelledby="pricing-title">
        <div className="eyebrow"><CheckCircle2 size={14} /> PRICING</div>
        <h2 id="pricing-title">Start free. Upgrade when it pays for itself.</h2>
        <p className="landing-lead">Simple monthly pricing in USD. The free plan needs no card — our goal is for people to actually use the tool.</p>
        <div className="landing-pricing">
          {PRICING_PLANS.map(plan => <article key={plan.id} className={'landing-plan' + ('popular' in plan && plan.popular ? ' popular' : '')}>
            {'popular' in plan && plan.popular && <span className="landing-popular">Most popular</span>}
            <h3>{plan.name}</h3>
            <p className="landing-price">${plan.price}<small>/month</small></p>
            <p className="landing-plan-tagline">{plan.tagline}</p>
            <ul>{plan.features.map(f => <li key={f}><CheckCircle2 size={15} />{f}</li>)}</ul>
            <button type="button" className="landing-cta" onClick={onGetStarted}>{plan.price === 0 ? 'Get started free' : `Start with ${plan.name}`}</button>
          </article>)}
        </div>
      </section>

      <section className="landing-section" id="faq" aria-labelledby="faq-title">
        <div className="eyebrow"><ShieldCheck size={14} /> FAQ</div>
        <h2 id="faq-title">Questions, answered honestly</h2>
        <div className="landing-faqs">
          {FAQS.map(([question, answer]) => <details key={question} className="landing-faq">
            <summary>{question}</summary><p>{answer}</p>
          </details>)}
        </div>
      </section>

      <section className="landing-final">
        <h2>Check your website score now — it is free.</h2>
        <p>See your SEO, GEO and AEO readiness, then fix what matters with approval-based repair.</p>
        <button type="button" className="landing-cta large light" onClick={onGetStarted}>Get started free <ArrowRight size={16} /></button>
      </section>
    </main>

    <footer className="landing-footer">
      <span className="landing-brand"><span className="brand-mark">Z</span>zaintok</span>
      <p>AI SEO auto-repair with approval. Scores are readiness signals, not ranking guarantees.</p>
      <nav aria-label="Footer">
        <a href="#features">Features</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a>
        <a href="/?page=terms">Terms of Service</a><a href="/?page=privacy">Privacy Policy</a><a href="/?page=refund">Refund Policy</a>
        <button type="button" onClick={onSignIn}>Sign in</button>
      </nav>
    </footer>
  </div>
}
