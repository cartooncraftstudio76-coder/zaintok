# Zaintok Safe SEO Repair Bridge

This plugin adds an authenticated WordPress REST endpoint used by Zaintok to preview, back up, apply and roll back SEO title and meta description repairs.

## Requirements
- WordPress with REST API reachable from the Zaintok server.
- Rank Math or Yoast SEO active.
- A WordPress user with permission to edit the target page/post.
- An Application Password configured in Zaintok server-side environment secrets.

## Install
1. In WordPress, open **Plugins → Add New Plugin → Upload Plugin**.
2. Upload the ZIP package produced by the Zaintok validation workflow artifact, or package this PHP file in a folder named `zaintok-safe-repair-bridge` and zip that folder.
3. Activate **Zaintok Safe SEO Repair Bridge**.
4. Confirm the REST route is reachable at `https://YOUR-SITE/wp-json/zaintok/v1/repair` (POST only; authentication is required).

## Zaintok server-side secrets
Set these in the Zaintok Cloudflare Pages project, never in browser code:
- `INTEGRATION_ADMIN_KEY`
- `WP_SITE_URL`
- `WP_USERNAME`
- `WP_APP_PASSWORD`

The integration endpoint proxies WordPress requests from the server and does not expose the WordPress Application Password to the browser.

## Safety behavior
- Preview does not modify content.
- Apply creates a non-autoloaded backup record of the previous SEO metadata before changing it.
- Apply reads the metadata back and verifies the saved values.
- Rollback restores the values from the selected backup and verifies them.
- WordPress capabilities are checked for the specific post/page.
- The plugin does not edit page body content, headings, URLs, or other metadata.

## Important limitation
Some shared hosts block server-to-server REST API requests. If Zaintok cannot reach the WordPress REST endpoint from its Cloudflare Worker, this plugin cannot bypass that hosting restriction. Test the connection before attempting a repair.
