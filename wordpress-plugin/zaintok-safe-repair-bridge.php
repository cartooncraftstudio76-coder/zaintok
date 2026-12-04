<?php
/**
 * Plugin Name: Zaintok Safe SEO Repair Bridge
 * Description: Authenticated REST bridge for Zaintok SEO metadata preview, backup, apply and rollback.
 * Version: 1.0.0
 * Author: Zaintok
 */

if (!defined('ABSPATH')) { exit; }

final class Zaintok_Safe_Repair_Bridge {
    const NS = 'zaintok/v1';

    public static function init() {
        add_action('rest_api_init', [__CLASS__, 'register_routes']);
    }

    public static function register_routes() {
        register_rest_route(self::NS, '/status', [
            'methods' => 'GET',
            'callback' => [__CLASS__, 'status'],
            'permission_callback' => function () {
                return current_user_can('edit_posts');
            },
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
            'version' => '1.0.0',
            'seo_plugin' => $seo_plugin,
            'can_edit_posts' => current_user_can('edit_posts'),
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
