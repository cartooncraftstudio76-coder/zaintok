# Zaintok

Zaintok is a React + TypeScript + Vite dashboard with Cloudflare Pages Functions for read-only website scanning and site crawling.

## Run locally

1. Install Node.js (LTS).
2. Run `npm install`.
3. Run `npm run dev` for the frontend preview.

## Build

Run `npm run build`. Static frontend files are generated in `dist/`.

## Current capabilities

- Responsive workspace dashboard and navigation.
- Homepage technical scan through `POST /api/scan`.
- Read-only same-origin HTML crawl through `POST /api/crawl`, capped at 50 pages per run.
- Page-level checks for HTTP status, title, meta description, H1/H2 structure, canonical tags, image ALT attributes and HTTPS.
- Redirect-aware URL normalization and duplicate title/description detection across crawled pages.
- Rule-based issue grouping and root-cause explanations in the dashboard.
- Internal-link intelligence: discovered internal link totals, unique targets, confirmed HTTP-error destinations, unverified targets, potential orphan pages, pages with no outgoing internal links and most-linked pages.
- Integration test UI for WordPress, GitHub and Cloudflare; credentials are expected as server-side Cloudflare Pages secrets.
- WordPress Auto-Repair Workspace: signed plugin handshake and repair queue, read-only preview, single-use approval token, approved apply job, backup ID and verification result.
- WordPress plugin source in `wordpress-plugin/zaintok-safe-repair-bridge/`.

## Important limitations

- Crawling is read-only. It does not edit or publish website content.
- WordPress repair is approval-based. Preview never changes metadata; apply is queued only after the exact preview is approved with a single-use token.
- The crawler only follows same-origin HTML links and does not execute client-side JavaScript.
- A target not reached within the crawl limit is reported as unverified, not automatically classified as broken.
- Orphan-page detection is limited to links discovered in the current crawl.
- SEO title and description character ranges are audit guidelines, not guaranteed Google ranking requirements.
- Root-cause analysis is transparent and rule-based; it does not prove a shared plugin, template or configuration caused repeated findings.
- Repair approvals in the current preview are not website changes. Applying edits requires secure per-site credentials, backups, review, verification and rollback controls.

## Cloudflare Pages build settings

- Framework preset: Vite
- Build command: `npm run build`
- Build output directory: `dist`
- Deploy the `functions/` directory with the Pages project so API routes are available.

## WordPress repair backend

Cloudflare Pages must provide the `WP_REPAIR_QUEUE` KV binding and these server-side secrets:

- `REPAIR_SIGNING_SECRET` (at least 32 characters; master secret used server-side to derive a different plugin secret for every registered website)
- Optional legacy test pair: `WP_AGENT_SECRET` + `WP_SITE_URL` for the first Writebench connection only
- `INTEGRATION_ADMIN_KEY` (protects the repair admin API)
- Optional `PUBLIC_APP_URL` (canonical public app origin, e.g. `https://zaintok.pages.dev`; defaults to `https://zaintok.pages.dev`)

Plugin handshake endpoint: `https://zaintok.pages.dev/api/wordpress/agent/handshake`

Register and rotate responses always return the canonical handshake endpoint from `PUBLIC_APP_URL` (or the production default), never a Cloudflare preview deployment origin. Each registered website has a secret version stored in KV; sites registered before rotation existed are treated as version 1 and keep their current secret until rotated. The admin-protected `rotate-site-secret` action increments the version and returns a new secret once: the old secret stops working immediately, so paste the new secret into that website's plugin right away and never share it in chat or screenshots.

The plugin derives the queue endpoint by replacing `/handshake` with `/queue`. Queue actions are `heartbeat`, `status`, `poll` and `ack`, each HMAC-signed by the plugin. The dashboard uses the admin-key-protected `/api/repairs` endpoint to register websites, rotate site secrets, create previews, read queue results, load per-website repair history (latest 50 jobs, before/after values and backup IDs), issue approval tokens and queue approved apply or rollback jobs. Rollback always starts from a read-only rollback preview and needs approval of that exact preview.

Zaintok is a multi-tenant SaaS for any user and any public website. Audit/crawl is platform-neutral. Repair is adapter-based: WordPress is the first adapter, and other platforms (for example Shopify, Wix, GitHub/custom sites) require their own authenticated adapter before Zaintok can apply changes there. A repair must never be applied to a website without that website owner's approval.

## SEO / GEO / AEO audit

The crawl (`POST /api/crawl`) also extracts, per parsed page: html `lang`, viewport,
Open Graph and Twitter/X tags, JSON-LD structured data types (including `@graph`,
with invalid blocks counted), microdata/RDFa presence, author and publish/modify
date signals, visible word count, heading hierarchy, question-style headings,
FAQ-like content/schema, list/table presence, and outbound citation links/domains.
Site-level checks parse robots.txt rules for AI crawlers (GPTBot, OAI-SearchBot,
ChatGPT-User, ClaudeBot, Claude-Web, PerplexityBot, Google-Extended, CCBot,
Bytespider) as allowed/blocked/unspecified, and check for an optional,
experimental `/llms.txt` (credited only when HTTP 200 returns valid
plain-text/markdown; HTML/SPA fallbacks are reported invalid and earn no GEO
points). AI-crawler and llms.txt recommendations are emitted only when a listed
crawler is actually blocked or llms.txt is missing/invalid.

Transparent 0–100 readiness scores (site score = average of parsed pages):

- **SEO**: title 15, description 15, H1 10, canonical 10, indexable 10, HTTPS 5,
  lang 5, viewport 5, Open Graph 5, image ALT 5, outbound internal links 5,
  inbound internal links 5.
- **GEO**: structured data 15, entity/organization schema 10, relevant schema 10,
  author/date 10, citations 10, content depth 10, question/answer headings 10,
  OG/social metadata 10, lang/viewport 5, AI crawler access 5, llms.txt 5.
- **AEO**: question headings 20, FAQ content/schema 20, answer schema
  (FAQPage/QAPage/HowTo) 15, content depth 15, structured data 10,
  author/date 10, lists/tables 5, citations 5.

Recommendations are generated only from actual crawl findings, each with evidence,
impact/effort, and whether Zaintok can repair it now (title/description via the
WordPress adapter, after preview + approval), later via a future adapter, or only
manually. GEO/AEO scores are readiness signals only: they do not guarantee Google
ranking, AI-search inclusion, or citation by any AI system. llms.txt is an
optional experimental convention, not a ranking factor.

### GEO/AEO repair pack (preview only)

Each crawl also returns `geoAeo.repairPack`, generated by
`functions/_lib/repair-pack.ts` from crawl evidence only:

- `llms.txt` markdown content (main pages/tools/blog links) when llms.txt is
  missing/invalid; marked already-present when a valid file exists.
- Organization + WebSite JSON-LD for the homepage, without invented logo,
  social profiles or contact facts (owner TODOs instead).
- Per-page JSON-LD (`BlogPosting` for blog posts, `SoftwareApplication` for
  tool pages, `WebPage` otherwise) using title/description/URL, with
  author/date only when the crawl found them.
- Per-page Open Graph/Twitter head-tag blocks (plus canonical/viewport when
  missing); `og:image` is included only when evidence exists.
- FAQ/question-answer drafts for tool/blog pages, clearly labelled as draft
  content needing owner approval; no fabricated claims, pricing or features.
- A warning fix plan grouping every warning/error by check, with affected
  pages, fix action, repair route (`auto-pack`,
  `title-description` — platform-neutral, applied via the HTML/GitHub or
  WordPress adapter after preview + approval — `manual-content`,
  `future-github-adapter`)
  and an estimated score impact.
- Estimated SEO/GEO/AEO scores if the pack is applied, labelled as estimates
  with stated assumptions, never as guarantees.

The pack itself is preview-only. For static HTML sites the dashboard GEO &
AEO view can auto-apply it in the browser (next section); GitHub commit/deploy
wiring is still future work. The pack view also has copy/download buttons
(llms.txt, full pack as Markdown/JSON).

### HTML repair adapter core

`functions/_lib/html-repair.ts` is the pure transformer a GitHub/zip adapter
will use to apply a pack to static `.html` files after approval:

- `applyRepairPackToHtml(html, pagePack, sitePack?, options)` injects/replaces
  canonical, Open Graph/Twitter meta (never duplicated), and marked JSON-LD
  (`data-zaintok="repair-pack"` with a stable `data-zaintok-id`, so re-running
  replaces Zaintok's own block — idempotent). Viewport/`lang` are added only
  when missing. The owner's own schema/meta are never removed; invalid JSON-LD
  is skipped. Missing `</head>` skips head changes with a reason instead of
  corrupting the file. FAQ section injection is off by default, uses only
  non-TODO approved answers, and adds FAQPage schema only with a visible FAQ.
- `mapUrlToHtmlPaths(url, siteUrl)` maps URLs to candidate files
  (`/` → `index.html`, `/blog` → `blog.html`/`blog/index.html`, …) and rejects
  traversal, protocol-relative and external URLs.
- `planHtmlRepair(files, pack)` matches pack pages to supplied files and
  returns a preview-only per-file diff summary plus the `llms.txt` file plan
  and unmatched pages/files. It writes nothing; the adapter shows the diff,
  gets approval, commits/deploys, then re-crawls to verify.

### Repaired HTML download from crawl (no upload)

For HTML sites, the customer does not need to upload anything: the
**Download repaired HTML files (no upload)** button in the GEO & AEO
repair-pack section calls `POST /api/repaired-html` with the crawled site
URL. The server runs its own crawl (the pack is never trusted from the
client), fetches each parsed page's HTML same-origin, applies the repair
pack, and returns `zaintok-repaired-html.zip` containing repaired `.html`
files at their mapped paths (`index.html`, `blog.html`,
`tools/text-analyzer.html`, …), `llms.txt`, `zaintok-repair-report.md` and
`README-REPAIRED-HTML.md`. Only HTML files are included — the customer
keeps their existing CSS/JS/images, replaces the matching HTML files,
deploys, and re-crawls to verify. FAQ sections are not injected (answers
must be real and owner-approved); author/date, citations, thin content and
og:image remain manual items in the report.

Security: the endpoint reuses the crawler's SSRF protections
(`validateUrl`/`getPage` in `functions/api/crawl.ts`), only does
credential-free GETs of same-origin HTML, caps pages at 50, per-page HTML
at 2 MB and total HTML at 12 MB, skips hosting-challenge/non-HTML
responses with reasons in the report, and rejects cross-origin browser
requests. Like the crawler it is a public URL-fetching endpoint, so public
SaaS launch still needs accounts/auth and per-user rate limits. The
ZIP-upload panel remains the complete-site alternative (assets preserved).

### HTML ZIP auto-repair (in-browser)

The GEO & AEO repair-pack section has an **Auto-repair HTML website (ZIP)**
panel. The owner uploads the site ZIP (index.html at the root or inside one
top folder; max 25 MB / 2000 files), Zaintok unzips and repairs it entirely
in the browser with `fflate` + `functions/_lib/zip-repair.ts` — nothing is
uploaded to a server and the original ZIP stays untouched as the backup.
It shows the per-file preview diff, requires an approval checkbox, then
downloads `zaintok-repaired-site.zip`: same structure, non-HTML files
preserved byte-for-byte, repaired HTML (schema + OG/Twitter + canonical),
`llms.txt` created/replaced at the root, and `zaintok-repair-report.md`
listing what was auto-fixed and what remains manual (FAQ answers,
author/date, citations, thin content, og:image — facts/content Zaintok does
not invent). Deploy the repaired ZIP (e.g. Cloudflare Pages direct upload),
then re-crawl to verify. Selecting the website folder instead of a ZIP uses
the same core.

### SaaS Foundation Phase 1 (accounts, websites, usage)

Real customer accounts on top of the existing crawl/repair engine:

- **Auth** (`functions/api/auth.ts`, `functions/_lib/auth.ts`): signup/login/
  logout/me. Passwords are PBKDF2-SHA256 (100k iterations, random salt) via
  WebCrypto — never stored in plaintext. Sessions are random 32-byte tokens;
  only their SHA-256 hash is stored, in an HttpOnly Secure SameSite=Lax
  cookie (7 days). Mutating requests must be same-origin. Basic fixed-window
  rate limiting (10 login/signup attempts per email per 15 minutes).
  Email verification and password reset arrived in Phase 3 (below).
- **Websites** (`functions/api/websites.ts`, session required): add/list/
  delete own websites, free-plan limit enforced, duplicates rejected,
  cross-user access returns 404. Ownership verification by
  `<meta name="zaintok-verification" content="…">` on the homepage or
  `/.well-known/zaintok-verification.txt`, fetched SSRF-safely with caps.
  Only verified websites may use repair actions in the UI; the existing
  admin-key Auto-Repair Workspace and signed WordPress queue are unchanged.
- **Plans/usage**: Free = 1 website, 10 crawls/month, 50 pages/crawl.
  Pro/Business billing arrived in Phase 3 (below), env-gated so there is
  never a fake checkout.
  Signed-in dashboard crawls increment `usage:<userId>:<yyyy-mm>` and are
  blocked at the limit; anonymous API crawls remain allowed in Phase 1,
  while the dashboard UI requires sign-in before a full crawl.
- **Storage**: the existing `WP_REPAIR_QUEUE` KV binding with namespaced
  keys (`user:`, `user-email:`, `session:`, `website:<userId>:`, `usage:`,
  `ratelimit:`) — Phase 1 needs **no new Cloudflare binding or secret**.
  KV is eventually consistent, so rate limits/usage counters are
  best-effort brakes, not billing-grade guarantees.

### SaaS Phase 2 (customer repair without admin key + crawl history)

- **Customer repair API** (`functions/api/my-repairs.ts`): session required,
  no admin key. The customer selects their own website by `website_id`; the
  server loads `website:<userId>:<id>` so another user's website is 404 (no
  existence leak) and an own-but-unverified website is 403. Client-supplied
  `site_url` is ignored — the verified record's origin decides. Actions:
  `connection` (register/get canonical handshake endpoint + per-site secret +
  secret version), `rotate-secret`, `status`, `create-preview`,
  `create-rollback-preview`, `job`, `approval-token`, `approve`, `history`.
  All actions share one implementation (`functions/_lib/repair-actions.ts`)
  with the admin-key endpoint, so preview-before-apply, single-use 30-minute
  approval tokens, backup/verify and rollback-preview behaviour are identical.
  Secret reveal/rotation is rate-limited per user. Target URLs must be HTTPS
  on the verified site host.
- **Customer repair workspace** (Account view, `src/CustomerRepair.tsx`):
  verified-website selector, plugin connection panel (show/copy endpoint and
  secret with warning, rotate with confirmation), target + proposed
  title/description with length counters, Prepare preview → Check result →
  review current vs proposed → Approve, repair history with before/after,
  backup ID, verified marker and Prepare rollback preview. The admin-key
  Auto-Repair Workspace is unchanged.
- **Crawl history / reports lite**: signed-in crawls save a summary
  (`crawl-history:<userId>:…`, latest 20, best-effort so history can never
  break a crawl) with site, date, pages, warnings/errors and SEO/GEO/AEO
  scores; `GET /api/reports` returns only the caller's own history and the
  Account view lists it. Anonymous API crawls still work and save nothing.

### SaaS Phase 3 (email verification, password reset, Paddle/Stripe billing)

All Phase 3 features are **env-gated and honest**: until the admin adds the
environment variables below in Cloudflare Pages (Settings → Environment
variables, Production), no email is sent and no checkout exists — the UI
plainly says email sending / payments are not configured yet, and accounts
keep working (existing users are never blocked by pending verification).

**Cloudflare environment variables to add:**

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | Resend API key (resend.com → API Keys) |
| `EMAIL_FROM` | Verified sender, e.g. `Zaintok <hello@yourdomain.com>` (domain must be verified in Resend) |
| `STRIPE_SECRET_KEY` | Stripe secret key (`sk_live_…` or `sk_test_…` for testing) |
| `STRIPE_WEBHOOK_SECRET` | Signing secret (`whsec_…`) of the webhook below |
| `STRIPE_PRICE_PRO` | Stripe Price ID (`price_…`) for the Pro subscription |
| `STRIPE_PRICE_BUSINESS` | Stripe Price ID (`price_…`) for the Business subscription |
| `PADDLE_CLIENT_TOKEN` | Paddle client-side token (public; Developer tools → Authentication) |
| `PADDLE_API_KEY` | Paddle API key (server-only; used for the customer portal) |
| `PADDLE_WEBHOOK_SECRET` | Secret of the Paddle notification destination below |
| `PADDLE_PRICE_PRO` | Paddle Price ID (`pri_…`) for the Pro subscription |
| `PADDLE_PRICE_BUSINESS` | Paddle Price ID (`pri_…`) for the Business subscription |
| `PADDLE_ENV` | `sandbox` while testing, `live` for real payments (default `live`) |

**Stripe webhook to register** (Stripe Dashboard → Developers → Webhooks →
Add endpoint): URL `https://zaintok.pages.dev/api/stripe/webhook`, events
`checkout.session.completed`, `customer.subscription.updated`,
`customer.subscription.deleted`. Copy its signing secret into
`STRIPE_WEBHOOK_SECRET`. Create the Pro/Business products with recurring
prices first and copy their Price IDs. Also enable the Stripe Billing
customer portal (Settings → Billing → Customer portal) for "Manage billing".

**Paddle Billing (primary provider for Oman/Pakistan seller).** Stripe direct
accounts are not available to a business/bank in Oman or Pakistan, so Paddle
is the preferred provider whenever it is configured; Stripe remains as a
fallback. Paddle is the **merchant of record**: it runs checkout, collects
and remits sales tax/VAT, and pays out to the seller (5% + 50¢ per
transaction, monthly payouts with a $100 minimum, to a bank account or
Payoneer). Oman/Pakistan are not on Paddle's unsupported-countries list, but
the seller account still goes through Paddle's review/verification, and the
website/domain must be approved in Paddle (Checkout → Website approval)
before live checkout works on `zaintok.pages.dev` (a custom domain is
recommended for approval and for email sending).

Setup, in order:

1. **Sandbox first.** Create a Paddle sandbox account
   (sandbox-vendors.paddle.com), then a live account when ready. Sandbox and
   live have separate products, prices, tokens, API keys and notification
   destinations — do the whole flow in sandbox with `PADDLE_ENV=sandbox`
   before switching to live.
2. **Products/prices:** Catalog → Products → create "Zaintok Pro" and
   "Zaintok Business", each with a recurring monthly price. Copy the price
   IDs (`pri_…`) into `PADDLE_PRICE_PRO` / `PADDLE_PRICE_BUSINESS`. Decide the
   monthly prices before creating them.
3. **Client-side token:** Developer tools → Authentication → create a
   client-side token → `PADDLE_CLIENT_TOKEN`. This token is public by design
   (Paddle.js runs in the browser); the plan is only changed by the signed
   webhook, never by the browser.
4. **API key:** Developer tools → Authentication → create an API key →
   `PADDLE_API_KEY` (server-only, never exposed; used for "Manage billing"
   customer-portal sessions).
5. **Notification destination (webhook):** Developer tools → Notifications →
   New destination → URL `https://zaintok.pages.dev/api/paddle/webhook`,
   events: `subscription.created`, `subscription.activated`,
   `subscription.updated`, `subscription.canceled`, `subscription.paused`,
   `subscription.past_due`, `transaction.completed`. Copy its secret into
   `PADDLE_WEBHOOK_SECRET`. Checkout is only offered when the client token,
   both price IDs **and** this secret are set, so a payment can always
   upgrade the plan.
6. **Payouts:** complete seller verification and add payout details (bank or
   Payoneer) in Paddle before expecting money; payouts are monthly above the
   $100 minimum.
7. Set `PADDLE_ENV=live` with the live account's token/key/prices/secret
   only after a full sandbox test (upgrade → plan changes, cancel → plan
   drops to Free, Manage billing opens the portal).

Checkout is the Paddle.js overlay (`cdn.paddle.com/paddle/v2/paddle.js`)
opened from the Plans section for signed-in users with
`customData: { userId }`, the account email, and success return to
`https://zaintok.pages.dev/?billing=success`. The webhook verifies the
`Paddle-Signature` HMAC over the raw body (5-minute tolerance): active/
trialing subscriptions and completed transactions set the plan by price ID,
canceled/paused/past-due downgrade to Free. A cancel scheduled for period
end keeps the plan until Paddle sends the final `subscription.canceled`.

- **Email verification**: signup creates a single-use token (SHA-256 hashed
  in KV, 24h expiry) and emails `/?verify_token=…` via Resend when
  configured. The Account view consumes the token on load and marks
  `emailVerifiedAt`. Signed-in users can resend (rate-limited). Verification
  never blocks account use.
- **Password reset**: "Forgot password?" always returns the same generic
  response (no account enumeration). Reset tokens are hashed, single-use,
  1h expiry, emailed as `/?reset_token=…`. Resetting sets a new PBKDF2
  password and bumps the user's `sessionVersion`, invalidating all existing
  sessions.
- **Stripe billing** (`functions/api/billing.ts`,
  `functions/_lib/billing.ts`, REST API via fetch, no SDK): signed-in users
  start a subscription Checkout session for Pro/Business (success/cancel
  return to `https://zaintok.pages.dev/?billing=success|cancelled`) and can
  open the customer portal once they have a Stripe customer. The webhook
  verifies the Stripe HMAC signature over the raw body (5-minute tolerance)
  and sets the user's plan in KV on checkout completion, subscription
  update (by price ID) and downgrades to Free on subscription deletion.
  `GET /api/billing` exposes booleans (`configured`, `paddleConfigured`,
  `emailConfigured`), the preferred `provider` (Paddle > Stripe) and, when
  Paddle is configured, its public checkout config (client-side token, price
  IDs, environment) so the Plans UI never shows a fake checkout. API keys
  and webhook secrets never reach the browser.

Honest remaining work before charging money: add the env vars above and test
with Paddle sandbox (then live seller review/domain approval) + a real Resend domain, D1 migration for
users/websites/usage/history (KV is eventually consistent, so counters,
rate limits and history caps are best-effort), stronger rate limiting
(Cloudflare WAF/Turnstile) and auth/rate limits on the public
crawl/repaired-html endpoints, monitoring/notifications, and adapters beyond
WordPress (Shopify/Wix/GitHub deploy).

## Public landing page

Logged-out visitors at `/` see the public landing page (`src/LandingPage.tsx`): hero with a free website score check (anonymous `POST /api/crawl`, max 10 pages, scores + top issues), features, how-it-works, pricing (Free $0 / Pro $9 / Business $29) and FAQ. Signed-in users go straight to the dashboard; `?app`, `?verify_token=`, `?reset_token=` and `?billing=` open the app/account view directly. Landing CTAs open the Account signup view. Paddle checkout activates from the Account plans section once the Paddle env vars are configured; until then pricing is shown honestly with no checkout.

## Legal pages

Terms of Service (`?page=terms`), Privacy Policy (`?page=privacy`) and
Refund Policy (`?page=refund`) are public pages (no login required),
linked from the landing footer, the in-app footer and the signup form.
Seller is stated honestly as Muhammed Abid trading as Zaintok (individual /
sole trader, no invented address or company registration). They cover
Free/Pro $9/Business $29 pricing, Paddle as merchant of record (payment,
tax, invoices, refunds), approval-based repairs, no ranking/AI-citation
guarantee, a 14-day first-purchase money-back policy, and privacy
(account/website/crawl data in Cloudflare KV, session cookie only, Resend
email when configured, payment data handled by Paddle, deletion on
request). Effective 12 December 2026. Content lives in
`src/legal-content.ts`, view in `src/LegalPages.tsx`.
