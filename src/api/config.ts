import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { Env, Variables } from '../types';
import { authMiddleware } from '../middleware/auth';
import { generateToken } from '../utils/crypto';
import { SCHEMA_STATEMENTS, EXPECTED_TABLES } from '../db/schema';

const configApi = new Hono<{ Bindings: Env, Variables: Variables }>();

configApi.use('/*', authMiddleware);

configApi.get('/', async (c) => {
  const { results } = await c.env.DB.prepare("SELECT key, value FROM config").all();
  const config = results.reduce((acc: any, row: any) => {
    if (row.key === 'decoy_unlock_digest') {
      acc.has_custom_decoy_pattern = Boolean(row.value);
      return acc;
    }
    acc[row.key] = row.value;
    return acc;
  }, {});
  return c.json(config);
});

configApi.put('/', async (c) => {
  const updates = await c.req.json();
  
  const stmts = [];
  for (const [key, value] of Object.entries(updates)) {
    // Only allow specific keys to be updated
    if (['secret_path', 'redirect_url', 'dev_mode'].includes(key)) {
      stmts.push(c.env.DB.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").bind(key, value as string));
    }
  }

  if (stmts.length > 0) {
    await c.env.DB.batch(stmts);
  }

  return c.json({ success: true });
});

configApi.post('/dev/reset-db', async (c) => {
  // Only allow if dev_mode is enabled
  const devMode = await c.env.DB.prepare("SELECT value FROM config WHERE key = 'dev_mode'").first('value');
  if (devMode !== '1') return c.json({ error: 'Dev mode not enabled' }, 403);

  // Clear all tables
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM downloads"),
    c.env.DB.prepare("DELETE FROM shares"),
    c.env.DB.prepare("DELETE FROM files"),
    c.env.DB.prepare("DELETE FROM folders"),
    c.env.DB.prepare("DELETE FROM users"),
    c.env.DB.prepare("DELETE FROM config WHERE key = 'decoy_unlock_digest'"),
    c.env.DB.prepare("UPDATE config SET value = '0' WHERE key = 'is_setup'"),
    c.env.DB.prepare("UPDATE config SET value = '0' WHERE key = 'dev_mode'"),
  ]);

  // Users are gone, so every session is now orphaned; drop them all so
  // the reload actually lands on first-run setup.
  let cursor: string | undefined;
  do {
    const page = await c.env.KV.list({ prefix: 'session:', cursor });
    await Promise.all(page.keys.map(k => c.env.KV.delete(k.name)));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  deleteCookie(c, 'dropvault_session');

  return c.json({ success: true });
});

configApi.post('/dev/clear-r2', async (c) => {
  const devMode = await c.env.DB.prepare("SELECT value FROM config WHERE key = 'dev_mode'").first('value');
  if (devMode !== '1') return c.json({ error: 'Dev mode not enabled' }, 403);

  let truncated = true;
  let cursor: string | undefined;

  while (truncated) {
    const list = await c.env.R2.list({ cursor });
    if (list.objects.length > 0) {
      await Promise.all(list.objects.map(o => c.env.R2.delete(o.key)));
    }
    truncated = list.truncated;
    cursor = list.truncated ? list.cursor : undefined;
  }

  return c.json({ success: true });
});

// Report which of the expected tables currently exist in D1.
configApi.get('/schema-status', async (c) => {
  const placeholders = EXPECTED_TABLES.map(() => '?').join(',');
  const { results } = await c.env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${placeholders})`
  ).bind(...EXPECTED_TABLES).all();

  const present = new Set(results.map((r: any) => r.name));
  const missing = EXPECTED_TABLES.filter(t => !present.has(t));

  return c.json({
    ok: missing.length === 0,
    expected: EXPECTED_TABLES,
    present: EXPECTED_TABLES.filter(t => present.has(t)),
    missing,
  });
});

// Run every idempotent DDL statement from the runtime schema.
configApi.post('/apply-schema', async (c) => {
  const beforePlaceholders = EXPECTED_TABLES.map(() => '?').join(',');
  const beforeRes = await c.env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${beforePlaceholders})`
  ).bind(...EXPECTED_TABLES).all();
  const before = new Set(beforeRes.results.map((r: any) => r.name));

  const errors: { statement: number; error: string }[] = [];
  for (let i = 0; i < SCHEMA_STATEMENTS.length; i++) {
    try {
      await c.env.DB.prepare(SCHEMA_STATEMENTS[i]).run();
    } catch (err) {
      errors.push({
        statement: i,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const afterRes = await c.env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${beforePlaceholders})`
  ).bind(...EXPECTED_TABLES).all();
  const after = new Set(afterRes.results.map((r: any) => r.name));

  const created = EXPECTED_TABLES.filter(t => !before.has(t) && after.has(t));
  const stillMissing = EXPECTED_TABLES.filter(t => !after.has(t));

  return c.json({
    success: errors.length === 0 && stillMissing.length === 0,
    statementsRun: SCHEMA_STATEMENTS.length,
    created,
    stillMissing,
    errors,
  });
});

configApi.post('/one-time-link', async (c) => {
  const { ttlHours = 1 } = await c.req.json().catch(() => ({}));
  const token = generateToken();
  const userId = c.get('userId');
  
  const ttlSeconds = Math.max(3600, Math.min(Math.floor(ttlHours * 3600), 86400 * 7));
  await c.env.KV.put(`otl:${token}`, userId as string, { expirationTtl: ttlSeconds });
  
  return c.json({ token, url: `/otl/${token}` });
});

export default configApi;
