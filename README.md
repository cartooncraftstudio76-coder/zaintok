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

## Important limitations

- Crawling is read-only. It does not edit or publish website content.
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
