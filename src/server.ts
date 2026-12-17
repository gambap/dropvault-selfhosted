import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { app, runScheduledTasks } from './index';
import { Env } from './types';
import { SCHEMA_STATEMENTS } from './db/schema';
import { ensureFileSchema } from './db/fileSchema';
import { SqliteD1Database } from './adapters/sqliteD1';
import { SqliteKvNamespace } from './adapters/sqliteKv';
import { FsR2Bucket } from './adapters/fsR2';
import { StaticAssetsFetcher } from './adapters/staticAssets';
import { FixedLengthStream } from './adapters/fixedLengthStream';

// Expose FixedLengthStream globally for parity with Workers runtime
if (typeof (globalThis as any).FixedLengthStream === 'undefined') {
  (globalThis as any).FixedLengthStream = FixedLengthStream;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

// Load .env if present (without overriding explicit environment variables)
const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  try {
    const content = fs.readFileSync(envFile, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('Warning: failed to read .env file:', err);
  }
}

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(projectRoot, 'data'));
const PUBLIC_DIR = path.resolve(process.env.PUBLIC_DIR || path.join(projectRoot, 'public'));
const TRUST_PROXY = (process.env.TRUST_PROXY ?? 'true').toLowerCase() !== 'false';
const CRON_INTERVAL_MS = Math.max(60_000, Number(process.env.CRON_INTERVAL_MS || 3600_000));
const STORAGE_QUOTA_BYTES = process.env.STORAGE_QUOTA_BYTES ? Number(process.env.STORAGE_QUOTA_BYTES) : undefined;
const DECOY_UNLOCK_DIGEST = process.env.DECOY_UNLOCK_DIGEST || undefined;

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new SqliteD1Database(path.join(DATA_DIR, 'dropvault.db'));
const kv = new SqliteKvNamespace(path.join(DATA_DIR, 'kv.db'));
const r2 = new FsR2Bucket(path.join(DATA_DIR, 'storage'));
const assets = new StaticAssetsFetcher(PUBLIC_DIR);

const baseEnv: Env = {
  DB: db,
  KV: kv,
  R2: r2,
  ASSETS: assets,
  DATA_DIR,
  TRUST_PROXY,
  STORAGE_QUOTA_BYTES: Number.isFinite(STORAGE_QUOTA_BYTES) ? STORAGE_QUOTA_BYTES : undefined,
  DECOY_UNLOCK_DIGEST,
};

async function initializeDatabase(): Promise<void> {
  for (const stmt of SCHEMA_STATEMENTS) {
    await db.prepare(stmt).run();
  }
  await ensureFileSchema(baseEnv);
}

async function runCronTick(): Promise<void> {
  try {
    kv.pruneExpired();
    await runScheduledTasks(baseEnv);
  } catch (err) {
    console.error('[cron] scheduled task error:', err);
  }
}

const pendingBackgroundTasks = new Set<Promise<unknown>>();

function createExecutionCtx() {
  return {
    waitUntil(promise: Promise<unknown>) {
      const tracked = Promise.resolve(promise)
        .catch((err) => console.error('[waitUntil] error:', err))
        .finally(() => pendingBackgroundTasks.delete(tracked));
      pendingBackgroundTasks.add(tracked);
    },
    passThroughOnException() {
      // no-op in Node runtime
    },
  };
}

async function main() {
  await initializeDatabase();

  const server = serve(
    {
      fetch: (request, nodeBindings: any) => {
        const remoteAddress = nodeBindings?.incoming?.socket?.remoteAddress || undefined;
        const reqEnv: Env = remoteAddress
          ? { ...baseEnv, REMOTE_ADDRESS: remoteAddress }
          : baseEnv;
        return app.fetch(request, reqEnv, createExecutionCtx() as any);
      },
      hostname: HOST,
      port: PORT,
    },
    (info) => {
      console.log(`DropVault Self-Hosted listening on http://${info.address}:${info.port}`);
      console.log(`Data directory: ${DATA_DIR}`);
      console.log(`Public assets:  ${PUBLIC_DIR}`);
    }
  );

  // Allow long-running streaming uploads and SSE URL imports without premature socket timeouts
  if ('requestTimeout' in server) {
    (server as any).requestTimeout = 0;
  }
  if ('keepAliveTimeout' in server) {
    (server as any).keepAliveTimeout = 65_000;
  }

  // Run periodic cleanup + GitHub tool sync
  const cronTimer = setInterval(() => {
    void runCronTick();
  }, CRON_INTERVAL_MS);
  cronTimer.unref();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${signal}, shutting down DropVault gracefully...`);
    clearInterval(cronTimer);

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 5000).unref();
    });

    if (pendingBackgroundTasks.size > 0) {
      await Promise.race([
        Promise.allSettled([...pendingBackgroundTasks]),
        new Promise((r) => setTimeout(r, 3000)),
      ]);
    }

    db.close();
    kv.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
