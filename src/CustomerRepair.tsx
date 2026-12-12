import { useEffect, useState } from 'react'
import { Wrench } from 'lucide-react'

async function api(body: unknown) {
  const response = await fetch('/api/my-repairs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status}).`)
  return data
}

const btn = { border: 0, borderRadius: 8, background: 'linear-gradient(110deg,#2869f5,#7953e8)', color: '#fff', fontWeight: 650, padding: '9px 13px', cursor: 'pointer' } as const
const ghost = { border: '1px solid #dfe4f2', background: 'white', color: '#4c3fd6', borderRadius: 8, padding: '9px 13px', cursor: 'pointer', fontWeight: 600 } as const
const small = { fontSize: 12, color: '#65738d', lineHeight: 1.7 } as const

// Customer repair workspace (Phase 2): signed-in owner, own VERIFIED website,
// no admin key. Preview first, approval token, then apply — same safety flow
// as the admin workspace.
export default function CustomerRepair({ websites }: { websites: any[] }) {
  const verified = websites.filter((s) => s.verified)
  const [websiteId, setWebsiteId] = useState('')
  const [connection, setConnection] = useState<any>(null)
  const [showSecret, setShowSecret] = useState(false)
  const [target, setTarget] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [job, setJob] = useState<any>(null)
  const [approvalToken, setApprovalToken] = useState('')
  const [history, setHistory] = useState<any[]>([])
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')

  const site = verified.find((s) => s.id === websiteId) || verified[0]
  useEffect(() => {
    if (site && websiteId !== site.id) setWebsiteId(site.id)
    if (site && !target) setTarget(site.url)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site?.id])

  if (!verified.length) return null

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setNotice('')
    try { await fn() } catch (e) { setNotice(e instanceof Error ? e.message : 'Request failed.') }
    finally { setBusy('') }
  }
  const call = (action: string, extra: any = {}) => api({ action, website_id: site.id, ...extra })

  const loadConnection = () => run('connection', async () => {
    const data = await call('connection'); setConnection(data); setShowSecret(false)
    setNotice('Connection ready. Paste the handshake endpoint and site secret into the Zaintok plugin on this website only.')
  })
  const rotate = () => {
    if (!window.confirm('Rotate the site secret? The old secret stops working immediately. You must paste the new secret into the plugin on this website right away.')) return
    run('rotate', async () => {
      const data = await call('rotate-secret'); setConnection(data); setShowSecret(true)
      setNotice(data.message || 'Secret rotated.')
    })
  }
  const preparePreview = () => run('preview', async () => {
    const data = await call('create-preview', { target, title, description })
    setJob(data.job); setApprovalToken('')
    setNotice('Preview queued (read-only). Click Sync now in the WordPress plugin, then Check result here.')
  })
  const checkJob = (jobId?: string) => run('check', async () => {
    const data = await call('job', { job_id: jobId || job?.id })
    setJob(data.job)
    const j = data.job
    const isPreview = j.status === 'completed' && (j.result?.preview || j.result?.rollback_preview)
    if (isPreview && !approvalToken) {
      const tokenData = await call('approval-token', { job_id: j.id })
      setApprovalToken(tokenData.approval_token)
      setNotice('Preview ready below. Review current vs proposed, then approve only if exact.')
    } else {
      setNotice(j.result?.message || `Job status: ${j.status}. If queued, click Sync now in the plugin and check again.`)
    }
    loadHistory(true)
  })
  const approve = () => {
    const isRollback = job?.action === 'rollback-preview'
    if (!window.confirm(isRollback
      ? 'Approve this exact rollback? The recorded backup values will be restored.'
      : 'Approve this exact preview? The proposed title/description will be applied with backup and verification.')) return
    run('approve', async () => {
      const data = await call('approve', { job_id: job.id, approval_token: approvalToken })
      setJob(data.job); setApprovalToken('')
      setNotice('Approved and queued. Click Sync now in the plugin, then Check result.')
    })
  }
  const loadHistory = (quiet = false) => run('history', async () => {
    const data = await call('history')
    setHistory(data.history || data.jobs || [])
    if (!quiet) setNotice((data.history || []).length ? 'Repair history loaded.' : 'No repair jobs yet for this website.')
  })
  const rollbackPreview = (entry: any) => run('rollback', async () => {
    const data = await call('create-rollback-preview', { target: entry.target, backup_id: entry.backup_id })
    setJob(data.job); setApprovalToken('')
    setNotice('Rollback preview queued. Click Sync now in the plugin, then Check result. Nothing is restored until you approve the preview.')
  })
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setNotice('Copied.') }
    catch { setNotice('Copy failed — select and copy manually.') }
  }

  const result = job?.result || {}
  const current = result.current; const proposed = result.proposed
  const canApprove = Boolean(approvalToken && job?.status === 'completed' && (result.preview || result.rollback_preview))

  return <section className="panel" style={{ marginTop: 14, padding: 18 }}>
    <div className="panel-heading"><div><h3>Repair my website</h3>
      <p>WordPress title/description repair for your verified website. Preview first — nothing applies without your approval.</p></div>
      <span className="workflow-badge"><Wrench size={12}/> MY REPAIR</span></div>
    {notice && <div className="notice" style={{ color: '#4c3fd6', marginTop: 10 }}>{notice}</div>}

    <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
      <label style={small}>Verified website
        <select value={site.id} onChange={(e) => { setWebsiteId(e.target.value); setConnection(null); setJob(null); setHistory([]); setTarget(verified.find((s) => s.id === e.target.value)?.url || '') }}
          style={{ display: 'block', width: '100%', marginTop: 4, padding: '9px 10px', borderRadius: 8, border: '1px solid #dfe4f2' }}>
          {verified.map((s) => <option key={s.id} value={s.id}>{s.name} — {s.url}</option>)}
        </select>
      </label>

      <div style={{ border: '1px solid #edf0f7', borderRadius: 12, padding: 14 }}>
        <b style={{ fontSize: 13 }}>WordPress plugin connection</b>
        <p style={small}>Install the Zaintok Safe SEO Repair Bridge plugin, then paste this endpoint and secret in Settings → Zaintok Connection.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={btn} disabled={busy === 'connection'} onClick={loadConnection}>{busy === 'connection' ? 'Loading…' : 'Show connection details'}</button>
          {connection && <button style={ghost} disabled={busy === 'rotate'} onClick={rotate}>Rotate site secret</button>}
        </div>
        {connection && <div style={{ marginTop: 10, display: 'grid', gap: 6 }}>
          <div style={small}>Handshake endpoint (secret version {connection.secret_version})</div>
          <code style={{ overflowWrap: 'anywhere', fontSize: 12 }}>{connection.handshake_endpoint}</code>
          <div><button style={ghost} onClick={() => copy(connection.handshake_endpoint)}>Copy endpoint</button></div>
          <div style={small}>Site secret — only for this website. Never share it in chat or screenshots.</div>
          <code style={{ overflowWrap: 'anywhere', fontSize: 12 }}>{showSecret ? connection.site_secret : '••••••••••••••••••••••••••••••••'}</code>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button style={ghost} onClick={() => setShowSecret(!showSecret)}>{showSecret ? 'Hide secret' : 'Show secret'}</button>
            <button style={ghost} onClick={() => copy(connection.site_secret)}>Copy secret</button>
          </div>
        </div>}
      </div>

      <label style={small}>Target page URL (on this website)
        <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={site.url} style={{ display: 'block', width: '100%', marginTop: 4, boxSizing: 'border-box' }} />
      </label>
      <label style={small}>Proposed SEO title (10–70 characters) · {title.trim().length}
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Your page title | Brand" style={{ display: 'block', width: '100%', marginTop: 4, boxSizing: 'border-box' }} />
      </label>
      <label style={small}>Proposed meta description (50–180 characters) · {description.trim().length}
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3}
          placeholder="A clear, honest description of this page for search results."
          style={{ display: 'block', width: '100%', marginTop: 4, boxSizing: 'border-box', borderRadius: 8, border: '1px solid #dfe4f2', padding: 10, font: 'inherit' }} />
      </label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button style={btn} disabled={busy === 'preview'} onClick={preparePreview}>{busy === 'preview' ? 'Queueing…' : 'Prepare preview'}</button>
        {job && <button style={ghost} disabled={busy === 'check'} onClick={() => checkJob()}>{busy === 'check' ? 'Checking…' : 'Check result'}</button>}
        {canApprove && <button style={btn} disabled={busy === 'approve'} onClick={approve}>
          {job.action === 'rollback-preview' ? 'Approve & queue rollback' : 'Approve & queue repair'}</button>}
        <button style={ghost} disabled={busy === 'history'} onClick={() => loadHistory()}>Load repair history</button>
      </div>

      {job && <div style={{ borderTop: '1px solid #edf0f7', paddingTop: 12 }}>
        <b style={{ fontSize: 13 }}>{job.action} · {job.status}</b>
        <div style={small}>{job.target}</div>
        {result.message && <p style={small}>{result.message}</p>}
        {current && <p style={small}><b>Current:</b> {current.title}<br />{current.description}</p>}
        {proposed && <p style={small}><b>{job.action === 'rollback-preview' ? 'Restore:' : 'Proposed:'}</b> {proposed.title}<br />{proposed.description}</p>}
        {result.backup_id && <p style={small}>Backup ID: <code>{result.backup_id}</code>{result.verified ? ' · Verified ✓' : ''}</p>}
      </div>}

      {history.map((entry) => <article key={entry.id} style={{ borderTop: '1px solid #edf0f7', padding: '10px 0' }}>
        <b style={{ fontSize: 13 }}>{entry.action} · {entry.status}</b>
        <span style={{ ...small, marginLeft: 8 }}>{entry.created_at ? new Date(entry.created_at).toLocaleString() : ''}</span>
        <div style={small}>{entry.target}</div>
        {entry.before && <div style={small}>Before: {entry.before.title}</div>}
        {entry.after && <div style={small}>After: {entry.after.title}</div>}
        {entry.message && <div style={small}>{entry.message}</div>}
        {entry.backup_id && <div style={small}>Backup ID: <code>{entry.backup_id}</code>{entry.verified ? ' · Verified ✓' : ''}</div>}
        {entry.action === 'apply' && entry.status === 'completed' && entry.backup_id && !entry.already_rolled_back &&
          <button style={{ ...ghost, marginTop: 6 }} disabled={busy === 'rollback'} onClick={() => rollbackPreview(entry)}>Prepare rollback preview</button>}
        {entry.already_rolled_back && <div style={{ ...small, fontWeight: 700 }}>ALREADY ROLLED BACK</div>}
      </article>)}
    </div>
  </section>
}
