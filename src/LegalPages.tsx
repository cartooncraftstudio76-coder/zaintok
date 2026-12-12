import { LEGAL_EFFECTIVE_DATE, LEGAL_PAGES, LEGAL_SELLER, type LegalPageId } from './legal-content'

export { legalPageFromSearch } from './legal-content'

export default function LegalPageView({ page }: { page: LegalPageId }) {
  const doc = LEGAL_PAGES[page]
  return <div className="legal-page">
    <header className="legal-header">
      <a className="landing-brand" href="/"><span className="brand-mark">Z</span>zaintok</a>
      <nav aria-label="Legal">
        <a href="/?page=terms" aria-current={page === 'terms' ? 'page' : undefined}>Terms</a>
        <a href="/?page=privacy" aria-current={page === 'privacy' ? 'page' : undefined}>Privacy</a>
        <a href="/?page=refund" aria-current={page === 'refund' ? 'page' : undefined}>Refunds</a>
        <a href="/?app=1">Sign in</a>
      </nav>
    </header>
    <main className="legal-main">
      <h1>{doc.title}</h1>
      <p className="legal-effective">Effective date: {LEGAL_EFFECTIVE_DATE} · {LEGAL_SELLER}</p>
      <p className="legal-intro">{doc.intro}</p>
      {doc.sections.map(section => <section key={section.heading}>
        <h2>{section.heading}</h2>
        {section.body.map((paragraph, i) => <p key={i}>{paragraph}</p>)}
      </section>)}
    </main>
    <footer className="landing-footer">
      <span className="landing-brand"><span className="brand-mark">Z</span>zaintok</span>
      <p>AI SEO auto-repair with approval. Scores are readiness signals, not ranking guarantees.</p>
      <nav aria-label="Footer">
        <a href="/">Home</a>
        <a href="/?page=terms">Terms of Service</a>
        <a href="/?page=privacy">Privacy Policy</a>
        <a href="/?page=refund">Refund Policy</a>
      </nav>
    </footer>
  </div>
}
