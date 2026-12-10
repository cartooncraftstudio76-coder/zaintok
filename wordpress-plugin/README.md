# Zaintok Safe SEO Repair Bridge

This plugin supports the original authenticated WordPress REST repair bridge and a separate signed outbound connection test for shared hosts that redirect or block inbound REST routes.

## Current outbound connection test (v1.1.0)

1. Deploy the Zaintok preview branch containing `/api/wordpress/agent/handshake`.
2. In Cloudflare Pages, add `WP_AGENT_SECRET` as an encrypted secret. Use a new random value of at least 32 characters. Do not reuse `INTEGRATION_ADMIN_KEY`, WordPress Application Passwords, or the existing `REPAIR_SIGNING_SECRET`.
3. In WordPress, open **Settings → Zaintok Connection**.
4. Enter the preview endpoint, for example `https://YOUR-PREVIEW.zaintok.pages.dev/api/wordpress/agent/handshake`.
5. Enter the same `WP_AGENT_SECRET`, save, then press **Test outbound connection**.

The plugin sends a timestamped HMAC-SHA256 signed HTTPS request from the WordPress host to Zaintok. The endpoint verifies the signature and timestamp and returns an authenticated handshake. The signing secret is stored in a non-autoloaded WordPress option and is never rendered back into the settings form. Only administrators can configure or run this test.

**Important:** This is a connection test only. It does not read or change site content and it does not yet deliver queued repair jobs. A successful handshake proves outbound HTTPS reachability, not that automatic repairs are ready.

## Original REST repair bridge

The plugin also registers authenticated REST endpoints under `/wp-json/zaintok/v1` for status and SEO metadata preview/apply/rollback. The original direct integration still requires the WordPress REST API to be reachable from Zaintok and a WordPress Application Password configured as a server-side secret.

## Safety behavior

- Preview does not modify content.
- Apply creates a non-autoloaded backup before changing SEO metadata.
- Apply reads saved values back and verifies them.
- Rollback restores prior values and verifies them.
- WordPress capabilities are checked for the specific post/page.
- The bridge does not edit page body content, headings, URLs, or unrelated metadata.

## Limitations

The outbound handshake is the first step toward a polling-based agent for shared hosts. It is not a workaround for REST restrictions by itself and does not enable repair execution. A later job queue must enforce explicit approval, site binding, replay protection, backups, verification, and rollback before it can apply changes.


Version 1.2.3 adds outbound queue-based read-only preview and rollback-preview jobs. Results are acknowledged back to Zaintok; successful previews receive a short-lived, action-scoped approval token. Apply and rollback continue to require explicit approval and read-back verification.
