// Runtime source of truth for the DB schema.
//
// KEEP IN SYNC with src/db/schema.sql — that file is used by setup.js
// during the initial `wrangler d1 execute --file=...` provisioning.
// Every statement below is deliberately idempotent (CREATE TABLE
// IF NOT EXISTS / INSERT OR IGNORE) so this can be re-applied
// against a partially-migrated database without wiping data.

export const SCHEMA_STATEMENTS: string[] = [
    `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
        size INTEGER NOT NULL,
        mime_type TEXT,
        r2_key TEXT NOT NULL UNIQUE,
        custom_url_path TEXT UNIQUE,
        is_enabled BOOLEAN DEFAULT 1,
        is_encrypted BOOLEAN DEFAULT 0,
        is_temp BOOLEAN DEFAULT 0,
        is_one_time BOOLEAN DEFAULT 0,
        expires_at DATETIME,
        facade_r2_key TEXT,
        facade_mime_type TEXT,
        redirect_url TEXT,
        notes TEXT,
        is_html_package BOOLEAN DEFAULT 0,
        pkg_meta TEXT,
        is_tool BOOLEAN DEFAULT 0,
        tool_source_id TEXT,
        tool_source_path TEXT,
        tool_source_sha TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS shares (
        id TEXT PRIMARY KEY,
        file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        token TEXT UNIQUE NOT NULL,
        expires_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS downloads (
        id TEXT PRIMARY KEY,
        file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        ip_address TEXT,
        user_agent TEXT,
        downloaded_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS pastes (
        id TEXT PRIMARY KEY,
        name TEXT DEFAULT 'Untitled Paste',
        content TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS html_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS tool_sources (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL DEFAULT 'github',
        repo TEXT NOT NULL,
        branch TEXT NOT NULL DEFAULT 'main',
        path_prefix TEXT NOT NULL DEFAULT '',
        token TEXT NOT NULL DEFAULT '',
        webhook_secret TEXT NOT NULL,
        auto_sync_cron INTEGER NOT NULL DEFAULT 1,
        prune_deleted INTEGER NOT NULL DEFAULT 1,
        last_commit_sha TEXT,
        last_synced_at DATETIME,
        last_sync_status TEXT,
        last_sync_summary TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS html_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`,

    // Seed the config table with defaults the app expects to exist.
    `INSERT OR IGNORE INTO config (key, value) VALUES ('secret_path', '/dropvault-admin')`,
    `INSERT OR IGNORE INTO config (key, value) VALUES ('redirect_url', '')`,
    `INSERT OR IGNORE INTO config (key, value) VALUES ('is_setup', '0')`,
];

// The exhaustive list of tables the app expects — used by the health
// check so we can report which ones are missing.
export const EXPECTED_TABLES = [
    'users',
    'folders',
    'files',
    'shares',
    'downloads',
    'config',
    'pastes',
    'tool_sources',
    'html_templates',
];

// Detect the D1 "no such table" error shape. D1 wraps SQLite errors
// in an Error whose message includes the underlying SQLITE_ERROR text.
// We match loosely so it works across Wrangler versions.
export function isMissingTableError(err: unknown): { missing: string } | null {
    const msg = err instanceof Error ? err.message : String(err);
    const m = /no such table:\s*([A-Za-z0-9_]+)/i.exec(msg);
    return m ? { missing: m[1] } : null;
}
