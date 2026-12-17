import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { KVListKey, KVListOptions, KVListResult, KVNamespace, KVPutOptions } from '../types';

export class SqliteKvNamespace implements KVNamespace {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        metadata TEXT,
        expires_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_kv_expires ON kv_store(expires_at) WHERE expires_at IS NOT NULL;
    `);
  }

  private nowSec(): number {
    return Math.floor(Date.now() / 1000);
  }

  async get(key: string): Promise<string | null> {
    const row = this.db
      .prepare('SELECT value, expires_at FROM kv_store WHERE key = ?')
      .get(key) as { value: string; expires_at: number | null } | undefined;

    if (!row) return null;
    if (row.expires_at !== null && row.expires_at <= this.nowSec()) {
      this.db.prepare('DELETE FROM kv_store WHERE key = ?').run(key);
      return null;
    }
    return row.value;
  }

  async put(key: string, value: string, options?: KVPutOptions): Promise<void> {
    let expiresAt: number | null = null;
    if (options?.expirationTtl !== undefined) {
      expiresAt = this.nowSec() + Math.max(1, Math.floor(options.expirationTtl));
    } else if (options?.expiration !== undefined) {
      expiresAt = Math.floor(options.expiration);
    }

    const metadata = options?.metadata !== undefined ? JSON.stringify(options.metadata) : null;
    this.db
      .prepare('INSERT OR REPLACE INTO kv_store (key, value, metadata, expires_at) VALUES (?, ?, ?, ?)')
      .run(key, String(value), metadata, expiresAt);
  }

  async delete(key: string): Promise<void> {
    this.db.prepare('DELETE FROM kv_store WHERE key = ?').run(key);
  }

  async list(options?: KVListOptions): Promise<KVListResult> {
    const prefix = options?.prefix ?? '';
    const limit = Math.max(1, Math.min(options?.limit ?? 1000, 1000));
    const cursor = options?.cursor;
    const now = this.nowSec();

    const conditions: string[] = ['(expires_at IS NULL OR expires_at > ?)'];
    const params: (string | number)[] = [now];

    if (prefix) {
      const escaped = prefix.replace(/[\\%_]/g, (ch) => `\\${ch}`);
      conditions.push("key LIKE ? ESCAPE '\\'");
      params.push(`${escaped}%`);
    }

    if (cursor) {
      conditions.push('key > ?');
      params.push(cursor);
    }

    params.push(limit + 1);
    const rows = this.db
      .prepare(`SELECT key, metadata, expires_at FROM kv_store WHERE ${conditions.join(' AND ')} ORDER BY key ASC LIMIT ?`)
      .all(...params) as { key: string; metadata: string | null; expires_at: number | null }[];

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    const keys: KVListKey[] = slice.map((r) => {
      let metadata: unknown = undefined;
      if (r.metadata) {
        try {
          metadata = JSON.parse(r.metadata);
        } catch {
          metadata = undefined;
        }
      }
      return {
        name: r.key,
        expiration: r.expires_at ?? undefined,
        metadata,
      };
    });

    return {
      keys,
      list_complete: !hasMore,
      cursor: hasMore && keys.length > 0 ? keys[keys.length - 1].name : undefined,
    };
  }

  pruneExpired(): number {
    const res = this.db
      .prepare('DELETE FROM kv_store WHERE expires_at IS NOT NULL AND expires_at <= ?')
      .run(this.nowSec());
    return Number(res.changes ?? 0);
  }

  close(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // ignore
    }
    this.db.close();
  }
}
