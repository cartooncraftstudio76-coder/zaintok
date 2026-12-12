<?php
/**
 * Plugin Name: Zaintok Safe SEO Repair Bridge
 * Description: Authenticated REST bridge for Zaintok SEO metadata preview, backup, apply and rollback.
 * Version: 1.2.7
 * Author: Zaintok
 */

if (!defined('ABSPATH')) { exit; }

final class Zaintok_Safe_Repair_Bridge {
    const NS = 'zaintok/v1';

    public static function init() {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
        add_action('admin_menu', [__CLASS__, 'admin_menu']);
        add_filter('cron_schedules', [__CLASS__, 'cron_schedules']);
        add_action('zaintok_process_repair_queue', [__CLASS__, 'process_repair_queue']);
        add_action('admin_post_zaintok_sync_now', [__CLASS__, 'handle_sync_now']);
        add_action('wp_head', [__CLASS__, 'verification_meta'], 1);
        if (!wp_next_scheduled('zaintok_process_repair_queue')) wp_schedule_event(time() + 60, 'zaintok_five_minutes', 'zaintok_process_repair_queue');
    }

    public static function verification_meta() {
        $token = trim((string) get_option('zaintok_verification_token', ''));
        if ($token !== '' && preg_match('/^zaintok-verify-[a-f0-9]{16,64}$/', $token)) {
            echo '<meta name="zaintok-verification" content="' . esc_attr($token) . '">' . "\n";
        }
    }

    public static function cron_schedules($schedules) {
        $schedules['zaintok_five_minutes'] = ['interval' => 300, 'display' => 'Every five minutes'];
        return $schedules;
    }

    public static function admin_menu() {
        add_options_page('Zaintok Connection', 'Zaintok Connection', 'manage_options', 'zaintok-connection', [__CLASS__, 'settings_page']);
    }

    public static function settings_page() {
        if (!current_user_can('manage_options')) return;
        $endpoint = esc_url_raw((string) get_option('zaintok_agent_endpoint', ''));
        $secret = (string) get_option('zaintok_agent_secret', '');
        $notice = '';
        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['zaintok_agent_save'])) {
            check_admin_referer('zaintok_agent_save');
            $new_endpoint = isset($_POST['zaintok_agent_endpoint']) ? esc_url_raw(trim(wp_unslash($_POST['zaintok_agent_endpoint']))) : '';
            $new_secret = isset($_POST['zaintok_agent_secret']) ? trim((string) wp_unslash($_POST['zaintok_agent_secret'])) : '';
            $saved_secret = (string) get_option('zaintok_agent_secret', '');
            $new_token = isset($_POST['zaintok_verification_token']) ? trim((string) wp_unslash($_POST['zaintok_verification_token'])) : '';
            if ($new_token === '' || preg_match('/^zaintok-verify-[a-f0-9]{16,64}$/', $new_token)) {
                update_option('zaintok_verification_token', $new_token, false);
            }
            if ($new_secret === '') $new_secret = $saved_secret;
            $parsed = wp_parse_url($new_endpoint);
            if (!$parsed || empty($parsed['scheme']) || $parsed['scheme'] !== 'https' || empty($parsed['host']) || !empty($parsed['user']) || !empty($parsed['pass']) || !empty($parsed['port']) || strlen($new_secret) < 32) {
                $notice = 'Enter the HTTPS Zaintok handshake endpoint and the same signing secret (at least 32 characters).';
            } else {
                update_option('zaintok_agent_endpoint', $new_endpoint, false);
                update_option('zaintok_agent_secret', $new_secret, false);
                $endpoint = $new_endpoint;
                $secret = $new_secret;
                $notice = 'Settings saved. Use Test outbound connection to verify the handshake.';
            }
        }
        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['zaintok_queue_test'])) {
            check_admin_referer('zaintok_queue_test');
            $result = self::queue_request('status');
            if (is_wp_error($result)) {
                $notice = 'Queue test failed: ' . $result->get_error_message();
            } else {
                $counts = isset($result['counts']) && is_array($result['counts']) ? $result['counts'] : [];
                $notice = 'Queue connected. Pending: ' . (int) ($counts['queued'] ?? 0) . ', processing: ' . (int) ($counts['claimed'] ?? 0) . ', completed: ' . (int) ($counts['completed'] ?? 0) . ', failed: ' . (int) ($counts['failed'] ?? 0) . '.';
            }
        }
        $sync_notice = get_transient('zaintok_sync_notice_' . get_current_user_id());
        if ($sync_notice) { $notice = $sync_notice; delete_transient('zaintok_sync_notice_' . get_current_user_id()); }
        if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['zaintok_agent_test'])) {
            check_admin_referer('zaintok_agent_test');
            $result = self::test_outbound_agent($endpoint, $secret);
            $notice = is_wp_error($result) ? $result->get_error_message() : 'Connected: Zaintok authenticated this WordPress site. No content was changed.';
        }
        echo '<div class="wrap"><h1>Zaintok outbound connection</h1>';
        if ($notice) echo '<div class="notice notice-info"><p>' . esc_html($notice) . '</p></div>';
        echo '<p>This outbound test does not edit pages or SEO metadata. Use the WP_AGENT_SECRET configured in Zaintok Cloudflare Pages. Leave the secret field blank to keep the saved secret.</p>';
        echo '<form method="post">';
        wp_nonce_field('zaintok_agent_save');
        echo '<table class="form-table"><tr><th><label for="zaintok_agent_endpoint">Handshake endpoint</label></th><td><input class="regular-text" id="zaintok_agent_endpoint" name="zaintok_agent_endpoint" type="url" value="' . esc_attr($endpoint) . '" placeholder="https://YOUR-ZAINTOK.pages.dev/api/wordpress/agent/handshake" required></td></tr>';
        echo '<tr><th><label for="zaintok_agent_secret">Signing secret</label></th><td><input class="regular-text" id="zaintok_agent_secret" name="zaintok_agent_secret" type="password" value="" minlength="32" autocomplete="new-password"><p class="description">Keep this secret private. It must match Zaintok WP_AGENT_SECRET.</p></td></tr>';
        $verification_token = (string) get_option('zaintok_verification_token', '');
        echo '<tr><th><label for="zaintok_verification_token">Ownership verification token</label></th><td><input class="regular-text" id="zaintok_verification_token" name="zaintok_verification_token" type="text" value="' . esc_attr($verification_token) . '" placeholder="zaintok-verify-..."><p class="description">Paste the token from your Zaintok Account page, save, click Sync now below, then click Verify ownership there.</p></td></tr></table>';
        echo '<p><button class="button button-primary" name="zaintok_agent_save" value="1">Save connection</button></p></form>';
        echo '<form method="post">';
        wp_nonce_field('zaintok_agent_test');
        echo '<p><button class="button" name="zaintok_agent_test" value="1">Test outbound connection</button></p></form>';
        echo '<form method="post">';
        wp_nonce_field('zaintok_queue_test');
        echo '<p><button class="button" name="zaintok_queue_test" value="1">Test repair queue</button></p></form>';
        echo '<hr><h2>Manual synchronization</h2><p>Send signed site status to Zaintok and immediately check for approved repair or rollback jobs.</p>';
        echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">';
        echo '<input type="hidden" name="action" value="zaintok_sync_now">';
        wp_nonce_field('zaintok_sync_now');
        echo '<p><button class="button button-primary" type="submit">Sync now</button></p></form>';
        $last_ack = get_option('zaintok_last_acknowledgement', []);
        echo '<hr><h2>Last acknowledgement</h2>';
        if (is_array($last_ack) && !empty($last_ack)) {
            echo '<p>Latest response received from Zaintok queue endpoint:</p><pre style="max-width:100%;overflow:auto;background:#f6f7f7;padding:12px;">' . esc_html(wp_json_encode($last_ack, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)) . '</pre>';
        } else {
            echo '<p>No acknowledgement has been recorded yet. Run Sync now after a repair job has been processed.</p>';
        }
        echo '</div>';
    }

    public static function handle_sync_now() {
        if (!current_user_can('manage_options')) wp_die('You are not allowed to run Zaintok synchronization.');
        check_admin_referer('zaintok_sync_now');
        $result = self::sync_now();
        $message = is_wp_error($result) ? $result->get_error_message() : $result;
        set_transient('zaintok_sync_notice_' . get_current_user_id(), $message, 60);
        wp_safe_redirect(add_query_arg(['page' => 'zaintok-connection'], admin_url('options-general.php')));
        exit;
    }

    private static function sync_now() {
        $status = self::send_signed_status();
        if (is_wp_error($status)) return $status;
        self::process_repair_queue();
        $counts = self::queue_request('status');
        if (is_wp_error($counts)) return new WP_Error('zaintok_sync_partial', 'Signed status was sent, but queue status could not be read: ' . $counts->get_error_message());
        $c = isset($counts['counts']) && is_array($counts['counts']) ? $counts['counts'] : [];
        return 'Sync complete. Signed status sent. Queue — pending: ' . (int) ($c['queued'] ?? 0) . ', processing: ' . (int) ($c['claimed'] ?? 0) . ', completed: ' . (int) ($c['completed'] ?? 0) . ', failed: ' . (int) ($c['failed'] ?? 0) . '.';
    }

    private static function send_signed_status() {
        $seo = defined('RANK_MATH_VERSION') ? 'Rank Math' : (defined('WPSEO_VERSION') ? 'Yoast SEO' : 'none');
        $payload = ['plugin' => 'Zaintok Safe SEO Repair Bridge', 'version' => '1.2.7', 'wordpress' => get_bloginfo('version'), 'php' => PHP_VERSION, 'seo_plugin' => $seo, 'queue_worker' => 'available', 'sent_at' => gmdate('c')];
        // Ownership token entered by the WP admin; sent only inside this
        // HMAC-signed heartbeat so Zaintok can verify ownership even when
        // hosting challenges block server-side homepage fetches.
        $verification_token = trim((string) get_option('zaintok_verification_token', ''));
        if (preg_match('/^zaintok-verify-[a-f0-9]{16,64}$/', $verification_token)) {
            $payload['verification_token'] = $verification_token;
        }
        return self::queue_request('heartbeat', '', $payload);
    }

    private static function test_outbound_agent($endpoint, $secret) {
        if (!$endpoint || strlen($secret) < 32) return new WP_Error('zaintok_agent_not_configured', 'Save the HTTPS endpoint and matching signing secret first.');
        $site = untrailingslashit(home_url('/'));
        $timestamp = (string) time();
        $signature = hash_hmac('sha256', $timestamp . "\n" . strtolower($site), $secret);
        $response = wp_remote_post($endpoint, [
            'timeout' => 15,
            'redirection' => 0,
            'headers' => ['Content-Type' => 'application/json', 'Accept' => 'application/json', 'X-Zaintok-Timestamp' => $timestamp, 'X-Zaintok-Signature' => $signature, 'X-Zaintok-Key-Id' => substr(hash('sha256', $secret), 0, 24)],
            'body' => wp_json_encode(['site_url' => $site]),
        ]);
        if (is_wp_error($response)) return new WP_Error('zaintok_agent_request_failed', 'Outbound HTTPS request failed: ' . $response->get_error_message());
        $status = (int) wp_remote_retrieve_response_code($response);
        $body = json_decode(wp_remote_retrieve_body($response), true);
        if ($status !== 200 || !is_array($body) || empty($body['ok'])) {
            $message = is_array($body) && !empty($body['error']) ? sanitize_text_field($body['error']) : 'Zaintok returned HTTP ' . $status . ' or a non-JSON response.';
            return new WP_Error('zaintok_agent_rejected', $message);
        }
        return $body;
    }

    private static function queue_endpoint() {
        $endpoint = (string) get_option('zaintok_agent_endpoint', '');
        return preg_replace('~/handshake/?$~', '/queue', $endpoint);
    }

    private static function queue_request($action, $job_id = '', $result = null) {
        $endpoint = self::queue_endpoint();
        $secret = (string) get_option('zaintok_agent_secret', '');
        if (!$endpoint || $endpoint === (string) get_option('zaintok_agent_endpoint', '') || strlen($secret) < 32) return new WP_Error('zaintok_queue_config', 'Save a valid Zaintok handshake endpoint and shared signing secret first.');
        $site = untrailingslashit(home_url('/'));
        $timestamp = (string) time();
        $signature = hash_hmac('sha256', $timestamp . "\n" . strtolower($site) . "\n" . $action . "\n" . $job_id, $secret);
        $body = ['site_url' => $site, 'action' => $action, 'job_id' => $job_id];
        if ($result !== null) $body['result'] = $result;
        $response = wp_remote_post($endpoint, [
            'timeout' => 20, 'redirection' => 0,
            'headers' => ['Content-Type' => 'application/json', 'Accept' => 'application/json', 'X-Zaintok-Timestamp' => $timestamp, 'X-Zaintok-Signature' => $signature, 'X-Zaintok-Key-Id' => substr(hash('sha256', $secret), 0, 24)],
            'body' => wp_json_encode($body),
        ]);
        if (is_wp_error($response)) return $response;
        $code = (int) wp_remote_retrieve_response_code($response);
        $data = json_decode(wp_remote_retrieve_body($response), true);
        if ($code !== 200 || !is_array($data)) return new WP_Error('zaintok_queue_http', 'Zaintok queue returned HTTP ' . $code . ' or invalid JSON.');
        return $data;
    }

    public static function process_repair_queue() {
        $lock_key = 'zaintok_agent_worker_lock';
        if (get_option($lock_key, false)) {
            $lock = (int) get_option($lock_key, 0);
            if ($lock > 0 && time() - $lock < 240) return;
            delete_option($lock_key);
        }
        if (!add_option($lock_key, time(), '', false)) return;
        try {
            self::send_signed_status();
            $poll = self::queue_request('poll');
            if (is_wp_error($poll) || empty($poll['job']) || !is_array($poll['job'])) return;
        $job = $poll['job'];
        $job_id = isset($job['id']) ? sanitize_text_field($job['id']) : '';
        $result = self::execute_agent_job($job);
        $ack = [
            'ok' => !is_wp_error($result),
            'message' => is_wp_error($result) ? $result->get_error_message() : (isset($result['message']) ? $result['message'] : 'WordPress agent job completed.'),
            'backup_id' => !is_wp_error($result) && !empty($result['backup_id']) ? $result['backup_id'] : '',
            'preview' => !is_wp_error($result) && !empty($result['preview']),
            'rollback_preview' => !is_wp_error($result) && !empty($result['rollback_preview']),
            'applied' => !is_wp_error($result) && !empty($result['applied']),
            'rolled_back' => !is_wp_error($result) && !empty($result['rolled_back']),
            'verified' => !is_wp_error($result) && !empty($result['verified']),
            'post_id' => !is_wp_error($result) && !empty($result['post_id']) ? (int) $result['post_id'] : null,
            'seo_plugin' => !is_wp_error($result) && !empty($result['seo_plugin']) ? $result['seo_plugin'] : '',
            'current' => !is_wp_error($result) && !empty($result['current']) ? $result['current'] : null,
            'proposed' => !is_wp_error($result) && !empty($result['proposed']) ? $result['proposed'] : null,
        ];
            $ack_response = self::queue_request('ack', $job_id, $ack);
            $diagnostic = [
                'recorded_at' => gmdate('c'),
                'job_id' => $job_id,
                'sent_fields' => array_keys($ack),
                'response' => is_wp_error($ack_response) ? ['error' => $ack_response->get_error_message()] : $ack_response,
            ];
            update_option('zaintok_last_acknowledgement', $diagnostic, false);
        } finally {
            delete_option($lock_key);
        }
    }

    private static function execute_agent_job($job) {
        $action = isset($job['action']) ? sanitize_key($job['action']) : '';
        $target = isset($job['target']) ? esc_url_raw($job['target']) : '';
        $post_id = self::target_id_from_url($target);
        if (!$post_id) return new WP_Error('zaintok_queue_target', 'Queued target did not match a page or post on this WordPress site.');
        $keys = self::seo_keys();
        if (is_wp_error($keys)) return $keys;

        if ($action === 'preview') {
            $title = sanitize_text_field(isset($job['title']) ? $job['title'] : '');
            $description = sanitize_textarea_field(isset($job['description']) ? $job['description'] : '');
            if (strlen($title) < 10 || strlen($title) > 70 || strlen($description) < 50 || strlen($description) > 180) return new WP_Error('zaintok_queue_invalid', 'Preview title or description is outside the permitted length.');
            return ['preview' => true, 'post_id' => $post_id, 'seo_plugin' => $keys['plugin'],
                'current' => ['title' => (string) get_post_meta($post_id, $keys['title'], true), 'description' => (string) get_post_meta($post_id, $keys['description'], true)],
                'proposed' => ['title' => $title, 'description' => $description],
                'message' => 'Read-only preview completed. No WordPress metadata was changed.'];
        }

        if ($action === 'rollback-preview') {
            $backup_id = sanitize_text_field(isset($job['backup_id']) ? $job['backup_id'] : '');
            if (!wp_is_uuid($backup_id)) return new WP_Error('zaintok_backup_invalid', 'Rollback preview backup ID is invalid.');
            $backup = get_option('zaintok_repair_backup_' . $backup_id);
            if (!is_array($backup) || (int) ($backup['post_id'] ?? 0) !== $post_id || !empty($backup['rolled_back_at']) || empty($backup['keys']) || empty($backup['values'])) return new WP_Error('zaintok_backup_missing', 'Rollback preview backup is missing, mismatched or already used.');
            if (empty($backup['applied_values']) || !is_array($backup['applied_values'])) return new WP_Error('zaintok_rollback_legacy_backup', 'Rollback preview blocked: backup lacks applied values.');
            $live = ['title' => (string) get_post_meta($post_id, $backup['keys']['title'], true), 'description' => (string) get_post_meta($post_id, $backup['keys']['description'], true)];
            if ($live['title'] !== (string) $backup['applied_values']['title'] || $live['description'] !== (string) $backup['applied_values']['description']) return new WP_Error('zaintok_rollback_conflict', 'Rollback preview blocked to protect newer manual SEO edits.');
            return ['rollback_preview' => true, 'backup_id' => $backup_id, 'post_id' => $post_id,
                'current' => $live, 'proposed' => ['title' => (string) $backup['values']['title'], 'description' => (string) $backup['values']['description']],
                'message' => 'Read-only rollback preview completed. No metadata was changed.'];
        }

        if ($action === 'apply') {
            $title = sanitize_text_field(isset($job['title']) ? $job['title'] : '');
            $description = sanitize_textarea_field(isset($job['description']) ? $job['description'] : '');
            if (strlen($title) < 10 || strlen($title) > 70 || strlen($description) < 50 || strlen($description) > 180) return new WP_Error('zaintok_queue_invalid', 'Queued SEO title or description is outside the permitted length.');
            $current = ['title' => (string) get_post_meta($post_id, $keys['title'], true), 'description' => (string) get_post_meta($post_id, $keys['description'], true)];
            $backup_id = wp_generate_uuid4();
            $backup = ['post_id' => $post_id, 'keys' => ['title' => $keys['title'], 'description' => $keys['description']], 'values' => $current, 'applied_values' => ['title' => $title, 'description' => $description], 'created_at' => gmdate('c'), 'created_by' => 0, 'agent_job_id' => sanitize_text_field($job['id'])];
            if (!add_option('zaintok_repair_backup_' . $backup_id, $backup, '', false)) return new WP_Error('zaintok_backup_failed', 'Could not create backup; no SEO metadata was changed.');
            update_post_meta($post_id, $keys['title'], $title);
            update_post_meta($post_id, $keys['description'], $description);
            $verified = (string) get_post_meta($post_id, $keys['title'], true) === $title && (string) get_post_meta($post_id, $keys['description'], true) === $description;
            if (!$verified) {
                update_post_meta($post_id, $keys['title'], $current['title']);
                update_post_meta($post_id, $keys['description'], $current['description']);
                return new WP_Error('zaintok_verify_failed', 'Read-back verification failed; original SEO metadata was restored.');
            }
            return ['backup_id' => $backup_id, 'applied' => true, 'verified' => true, 'message' => 'Approved repair applied and read-back verified.'];
        }

        if ($action === 'rollback') {
            $backup_id = sanitize_text_field(isset($job['backup_id']) ? $job['backup_id'] : '');
            if (!wp_is_uuid($backup_id)) return new WP_Error('zaintok_backup_invalid', 'Rollback backup ID is invalid.');
            $option_key = 'zaintok_repair_backup_' . $backup_id;
            $backup = get_option($option_key);
            if (!is_array($backup) || (int) $backup['post_id'] !== $post_id || !empty($backup['rolled_back_at'])) return new WP_Error('zaintok_backup_missing', 'Rollback backup is missing, mismatched or already used.');
            if (empty($backup['applied_values']) || !is_array($backup['applied_values'])) return new WP_Error('zaintok_rollback_legacy_backup', 'This older backup has no recorded applied values. Automatic rollback is blocked to protect newer manual edits.');
            $live_title = (string) get_post_meta($post_id, $backup['keys']['title'], true);
            $live_description = (string) get_post_meta($post_id, $backup['keys']['description'], true);
            if ($live_title !== (string) $backup['applied_values']['title'] || $live_description !== (string) $backup['applied_values']['description']) return new WP_Error('zaintok_rollback_conflict', 'Current SEO metadata differs from the Zaintok repair. Rollback was blocked to protect newer edits.');
            update_post_meta($post_id, $backup['keys']['title'], $backup['values']['title']);
            update_post_meta($post_id, $backup['keys']['description'], $backup['values']['description']);
            $verified = (string) get_post_meta($post_id, $backup['keys']['title'], true) === (string) $backup['values']['title'] && (string) get_post_meta($post_id, $backup['keys']['description'], true) === (string) $backup['values']['description'];
            if (!$verified) return new WP_Error('zaintok_rollback_verify_failed', 'Rollback read-back verification failed.');
            $backup['rolled_back_at'] = gmdate('c');
            update_option($option_key, $backup, false);
            return ['backup_id' => $backup_id, 'rolled_back' => true, 'verified' => true, 'message' => 'Rollback completed and read-back verified.'];
        }
        return new WP_Error('zaintok_queue_action', 'Unsupported queued repair action.');
    }

    private static function target_id_from_url($url) {
        $url = esc_url_raw((string) $url);
        $home = wp_parse_url(home_url('/'));
        $target = wp_parse_url($url);
        if (empty($target['host']) || strtolower($target['host']) !== strtolower($home['host']) || (isset($target['scheme']) && $target['scheme'] !== 'https')) return 0;
        $path = isset($target['path']) ? trim($target['path'], '/') : '';
        if ($path === '') return (int) get_option('page_on_front');
        $post = get_page_by_path($path, OBJECT, ['page', 'post']);
        return $post ? (int) $post->ID : 0;
    }

    public static function can_view_status($request) {
        // Keep normal authenticated WordPress-admin access, but also allow the
        // Zaintok server to verify this bridge with the shared agent secret.
        if (current_user_can('edit_posts')) return true;

        $secret = (string) get_option('zaintok_agent_secret', '');
        $timestamp = (string) $request->get_header('x-zaintok-timestamp');
        $signature = strtolower((string) $request->get_header('x-zaintok-signature'));
        $key_id = strtolower((string) $request->get_header('x-zaintok-key-id'));
        if (strlen($secret) < 32 || !preg_match('/^\\d{10,13}$/', $timestamp) || !preg_match('/^[a-f0-9]{64}$/', $signature)) return false;

        $millis = strlen($timestamp) === 10 ? ((int) $timestamp * 1000) : (int) $timestamp;
        if (abs((int) (microtime(true) * 1000) - $millis) > 5 * 60 * 1000) return false;

        $expected_key_id = substr(hash('sha256', $secret), 0, 24);
        if (!hash_equals($expected_key_id, $key_id)) return false;

        $site = untrailingslashit(home_url('/'));
        $expected = hash_hmac('sha256', $timestamp . "\n" . strtolower($site), $secret);
        return hash_equals($expected, $signature);
    }

    public static function register_routes() {
        register_rest_route(self::NS, '/status', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'status'],
            'permission_callback' => [__CLASS__, 'can_view_status'],
        ]);

        register_rest_route(self::NS, '/repair', [
            'methods' => 'POST',
            'callback' => [__CLASS__, 'repair'],
            'permission_callback' => [__CLASS__, 'can_edit_target'],
            'args' => [
                'action' => ['required' => true, 'type' => 'string'],
                'url' => ['required' => false, 'type' => 'string'],
                'title' => ['required' => false, 'type' => 'string'],
                'description' => ['required' => false, 'type' => 'string'],
                'backup_id' => ['required' => false, 'type' => 'string'],
            ],
        ]);
    }

    public static function status() {
        $seo_plugin = 'none';
        if (defined('RANK_MATH_VERSION')) {
            $seo_plugin = 'Rank Math';
        } elseif (defined('WPSEO_VERSION')) {
            $seo_plugin = 'Yoast SEO';
        }

        return rest_ensure_response([
            'ok' => true,
            'plugin' => 'Zaintok Safe SEO Repair Bridge',
            'version' => '1.2.7',
            'queued_repairs' => true,
            'seo_plugin' => $seo_plugin,
            'can_edit_posts' => current_user_can('edit_posts'),
            'authenticated_agent' => !current_user_can('edit_posts'),
        ]);
    }

    private static function target_id($request) {
        $url = esc_url_raw((string) $request->get_param('url'));
        if (!$url) return 0;
        $home = wp_parse_url(home_url('/'));
        $target = wp_parse_url($url);
        if (empty($target['host']) || strtolower($target['host']) !== strtolower($home['host'])) return 0;
        $path = isset($target['path']) ? trim($target['path'], '/') : '';
        if ($path === '') return (int) get_option('page_on_front');
        $post = get_page_by_path($path, OBJECT, ['page', 'post']);
        return $post ? (int) $post->ID : 0;
    }

    public static function can_edit_target($request) {
        $action = (string) $request->get_param('action');
        if ($action === 'rollback' || $action === 'rollback-preview') {
            $backup_id = sanitize_text_field((string) $request->get_param('backup_id'));
            $backup = get_option('zaintok_repair_backup_' . $backup_id);
            if (!is_array($backup) || empty($backup['post_id']) || !current_user_can('edit_post', (int) $backup['post_id'])) return false;
            if (!empty($backup['rolled_back_at'])) return false;
            $target_id = self::target_id($request);
            return $target_id === (int) $backup['post_id'];
        }
        $post_id = self::target_id($request);
        return $post_id > 0 && current_user_can('edit_post', $post_id);
    }

    private static function seo_keys() {
        if (defined('RANK_MATH_VERSION')) return ['title' => 'rank_math_title', 'description' => 'rank_math_description', 'plugin' => 'Rank Math'];
        if (defined('WPSEO_VERSION')) return ['title' => '_yoast_wpseo_title', 'description' => '_yoast_wpseo_metadesc', 'plugin' => 'Yoast SEO'];
        return new WP_Error('zaintok_seo_plugin_missing', 'Install and activate Rank Math or Yoast SEO before repairing SEO metadata.', ['status' => 400]);
    }

    public static function repair($request) {
        $action = sanitize_key((string) $request->get_param('action'));
        if ($action === 'rollback-preview') return self::preview_rollback($request);
        if ($action === 'rollback') return self::rollback($request);
        $post_id = self::target_id($request);
        if (!$post_id) return new WP_Error('zaintok_target_not_found', 'The target URL did not match a page or post on this WordPress site.', ['status' => 404]);
        $keys = self::seo_keys();
        if (is_wp_error($keys)) return $keys;

        $title = sanitize_text_field((string) $request->get_param('title'));
        $description = sanitize_textarea_field((string) $request->get_param('description'));
        if (strlen($title) < 10 || strlen($title) > 70 || strlen($description) < 50 || strlen($description) > 180) {
            return new WP_Error('zaintok_invalid_snippet', 'SEO title must be 10-70 characters and description 50-180 characters.', ['status' => 400]);
        }
        $current = [
            'title' => (string) get_post_meta($post_id, $keys['title'], true),
            'description' => (string) get_post_meta($post_id, $keys['description'], true),
        ];
        $proposed = ['title' => $title, 'description' => $description];
        if ($action === 'preview') {
            return rest_ensure_response(['preview' => true, 'platform' => 'wordpress', 'post_id' => $post_id, 'url' => get_permalink($post_id), 'seo_plugin' => $keys['plugin'], 'current' => $current, 'proposed' => $proposed, 'backup' => 'A backup is created automatically before apply.']);
        }
        if ($action !== 'apply') return new WP_Error('zaintok_invalid_action', 'Action must be preview, apply or rollback.', ['status' => 400]);

        $backup_id = wp_generate_uuid4();
        $backup = [
            'post_id' => $post_id,
            'keys' => ['title' => $keys['title'], 'description' => $keys['description']],
            'values' => $current,
            'applied_values' => $proposed,
            'created_at' => gmdate('c'),
            'created_by' => get_current_user_id(),
        ];
        if (!add_option('zaintok_repair_backup_' . $backup_id, $backup, '', false)) {
            return new WP_Error('zaintok_backup_failed', 'Could not create the SEO metadata backup. No changes were made.', ['status' => 500]);
        }

        update_post_meta($post_id, $keys['title'], $title);
        update_post_meta($post_id, $keys['description'], $description);
        $saved_title = (string) get_post_meta($post_id, $keys['title'], true);
        $saved_description = (string) get_post_meta($post_id, $keys['description'], true);
        if ($saved_title !== $title || $saved_description !== $description) {
            update_post_meta($post_id, $keys['title'], $current['title']);
            update_post_meta($post_id, $keys['description'], $current['description']);
            return new WP_Error('zaintok_verify_failed', 'Saved values did not match. Previous metadata was restored from the backup.', ['status' => 500, 'backup_id' => $backup_id]);
        }
        return rest_ensure_response(['applied' => true, 'verified' => true, 'platform' => 'wordpress', 'post_id' => $post_id, 'url' => get_permalink($post_id), 'seo_plugin' => $keys['plugin'], 'backup_id' => $backup_id, 'current' => $current, 'saved' => ['title' => $saved_title, 'description' => $saved_description]]);
    }

    private static function preview_rollback($request) {
        $backup_id = sanitize_text_field((string) $request->get_param('backup_id'));
        if (!wp_is_uuid($backup_id)) return new WP_Error('zaintok_backup_invalid', 'Backup ID is invalid.', ['status' => 400]);
        $backup = get_option('zaintok_repair_backup_' . $backup_id);
        if (!is_array($backup) || empty($backup['post_id']) || empty($backup['keys']) || !is_array($backup['values']) || !array_key_exists('title', $backup['values']) || !array_key_exists('description', $backup['values'])) {
            return new WP_Error('zaintok_backup_missing', 'Backup was not found or is incomplete.', ['status' => 404]);
        }
        if (!empty($backup['rolled_back_at'])) return new WP_Error('zaintok_backup_used', 'This backup has already been rolled back.', ['status' => 409]);
        $post_id = (int) $backup['post_id'];
        return rest_ensure_response([
            'rollback_preview' => true,
            'platform' => 'wordpress',
            'backup_id' => $backup_id,
            'post_id' => $post_id,
            'url' => get_permalink($post_id),
            'current' => [
                'title' => (string) get_post_meta($post_id, $backup['keys']['title'], true),
                'description' => (string) get_post_meta($post_id, $backup['keys']['description'], true),
            ],
            'proposed' => [
                'title' => (string) $backup['values']['title'],
                'description' => (string) $backup['values']['description'],
            ],
            'backup_created_at' => isset($backup['created_at']) ? $backup['created_at'] : null,
            'note' => 'Read-only rollback preview. No metadata has been changed.',
        ]);
    }

    private static function rollback($request) {
        $backup_id = sanitize_text_field((string) $request->get_param('backup_id'));
        $option_key = 'zaintok_repair_backup_' . $backup_id;
        $backup = get_option($option_key);
        if (!wp_is_uuid($backup_id) || !is_array($backup) || empty($backup['post_id']) || empty($backup['keys']) || !is_array($backup['values']) || !array_key_exists('title', $backup['values']) || !array_key_exists('description', $backup['values'])) {
            return new WP_Error('zaintok_backup_missing', 'Backup was not found.', ['status' => 404]);
        }
        if (!empty($backup['rolled_back_at'])) return new WP_Error('zaintok_backup_used', 'This backup has already been rolled back.', ['status' => 409]);
        $post_id = (int) $backup['post_id'];
        update_post_meta($post_id, $backup['keys']['title'], $backup['values']['title']);
        update_post_meta($post_id, $backup['keys']['description'], $backup['values']['description']);
        $verified = (string) get_post_meta($post_id, $backup['keys']['title'], true) === (string) $backup['values']['title']
            && (string) get_post_meta($post_id, $backup['keys']['description'], true) === (string) $backup['values']['description'];
        if (!$verified) return new WP_Error('zaintok_rollback_verify_failed', 'Rollback was attempted but read-back verification failed. Manual review is required.', ['status' => 500]);
        $backup['rolled_back_at'] = gmdate('c');
        update_option($option_key, $backup, false);
        return rest_ensure_response(['rolled_back' => true, 'verified' => true, 'backup_id' => $backup_id, 'post_id' => $post_id, 'url' => get_permalink($post_id)]);
    }
}
Zaintok_Safe_Repair_Bridge::init();
