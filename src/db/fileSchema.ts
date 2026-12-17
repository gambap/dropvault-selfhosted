// Schema for chunked uploads of regular files (All Files / Temp Files),
// applied lazily so an existing database upgrades itself on first use.

import { D1Database, Env } from '../types';

// enc_format: NULL = plain file or legacy whole-file encryption,
// 'cbc-hmac-v1' = chunked encryption (see public/js/utils/fileCrypto.js).
const FILE_COLUMNS: [string, string][] = [
  ['enc_format', 'TEXT'],
  ['chunk_size', 'INTEGER'],
  ['enc_salt', 'TEXT'],
  ['enc_iterations', 'INTEGER'],
  ['enc_check', 'TEXT'],
  ['is_html_package', 'INTEGER DEFAULT 0'],
  ['pkg_meta', 'TEXT'],
  ['is_tool', 'INTEGER DEFAULT 0'],
  ['tool_source_id', 'TEXT'],
  ['tool_source_path', 'TEXT'],
  ['tool_source_sha', 'TEXT'],
];

export const TOOL_SOURCES_TABLE = `CREATE TABLE IF NOT EXISTS tool_sources (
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
)`;

export const FILE_UPLOADS_TABLE = `CREATE TABLE IF NOT EXISTS file_uploads (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL UNIQUE,
  upload_id TEXT NOT NULL,
  meta TEXT NOT NULL,
  size INTEGER NOT NULL,
  stored_size INTEGER NOT NULL,
  part_count INTEGER NOT NULL,
  format TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`;

export const CLI_UPLOADS_TABLE = `CREATE TABLE IF NOT EXISTS cli_uploads (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  local_path TEXT NOT NULL,
  folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  notes TEXT,
  r2_key TEXT NOT NULL UNIQUE,
  upload_id TEXT,
  parts_json TEXT DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'waiting',
  bytes_uploaded INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER,
  file_id TEXT,
  error_message TEXT,
  expires_at DATETIME NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`;

const readyByDb = new WeakMap<D1Database, Promise<void>>();

export function ensureFileSchema(env: Env): Promise<void> {
  let ready = readyByDb.get(env.DB);
  if (!ready) {
    ready = (async () => {
      await env.DB.prepare(FILE_UPLOADS_TABLE).run();
      await env.DB.prepare(CLI_UPLOADS_TABLE).run();
      await env.DB.prepare(TOOL_SOURCES_TABLE).run();
      const { results } = await env.DB.prepare('PRAGMA table_info(files)').all();
      for (const [name, type] of FILE_COLUMNS) {
        if (!results.some((r: any) => r.name === name)) {
          await env.DB.prepare(`ALTER TABLE files ADD COLUMN ${name} ${type}`).run();
        }
      }
    })().catch(err => {
      readyByDb.delete(env.DB); // retry on the next request
      throw err;
    });
    readyByDb.set(env.DB, ready);
  }
  return ready;
}
