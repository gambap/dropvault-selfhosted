import { Hono } from 'hono';
import { Env, Variables } from '../types';
import { authMiddleware } from '../middleware/auth';
import { generateToken } from '../utils/crypto';

const MAX_TEMPLATE_BYTES = 2 * 1024 * 1024; // 2 MB

const htmlTemplatesApi = new Hono<{ Bindings: Env; Variables: Variables }>();

htmlTemplatesApi.use('/*', authMiddleware);

async function ensureTable(env: Env) {
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS html_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
}

function validateTemplateFields(body: any, requireAll: boolean) {
  const name = body.name !== undefined ? String(body.name).trim().slice(0, 120) : undefined;
  const description = body.description !== undefined ? String(body.description).trim().slice(0, 300) : undefined;
  const content = body.content !== undefined ? String(body.content) : undefined;

  if (requireAll && !name) return { error: 'Template name is required' };
  if (name !== undefined && !name) return { error: 'Template name cannot be empty' };
  if (requireAll && (!content || !content.trim())) return { error: 'HTML content is required' };
  if (content !== undefined) {
    if (!content.trim()) return { error: 'HTML content cannot be empty' };
    if (new TextEncoder().encode(content).byteLength > MAX_TEMPLATE_BYTES) {
      return { error: 'HTML template exceeds the 2 MB size limit' };
    }
  }
  return { name, description, content };
}

// List saved HTML templates (metadata only)
htmlTemplatesApi.get('/', async (c) => {
  await ensureTable(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, description, length(content) as content_length, created_at, updated_at
     FROM html_templates
     ORDER BY updated_at DESC`
  ).all();
  return c.json({ templates: results });
});

// Fetch a single template including HTML content
htmlTemplatesApi.get('/:id', async (c) => {
  await ensureTable(c.env);
  const id = c.req.param('id');
  const template = await c.env.DB.prepare(
    'SELECT * FROM html_templates WHERE id = ?'
  ).bind(id).first();

  if (!template) return c.json({ error: 'Template not found' }, 404);
  return c.json({ template });
});

// Create a new HTML template
htmlTemplatesApi.post('/', async (c) => {
  await ensureTable(c.env);
  const body = await c.req.json().catch(() => ({}));
  const parsed = validateTemplateFields(body, true);
  if ('error' in parsed) return c.json({ error: parsed.error }, 400);

  const id = generateToken();
  const description = parsed.description ?? '';
  await c.env.DB.prepare(
    'INSERT INTO html_templates (id, name, description, content) VALUES (?, ?, ?, ?)'
  ).bind(id, parsed.name, description, parsed.content).run();

  const created = await c.env.DB.prepare(
    `SELECT id, name, description, length(content) as content_length, created_at, updated_at
     FROM html_templates WHERE id = ?`
  ).bind(id).first();

  return c.json({ success: true, template: created }, 201);
});

// Update an existing HTML template
htmlTemplatesApi.put('/:id', async (c) => {
  await ensureTable(c.env);
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const parsed = validateTemplateFields(body, false);
  if ('error' in parsed) return c.json({ error: parsed.error }, 400);

  let query = 'UPDATE html_templates SET updated_at = CURRENT_TIMESTAMP';
  const params: unknown[] = [];

  if (parsed.name !== undefined) {
    query += ', name = ?';
    params.push(parsed.name);
  }
  if (parsed.description !== undefined) {
    query += ', description = ?';
    params.push(parsed.description);
  }
  if (parsed.content !== undefined) {
    query += ', content = ?';
    params.push(parsed.content);
  }

  query += ' WHERE id = ?';
  params.push(id);

  const res = await c.env.DB.prepare(query).bind(...params).run();
  if (!res.meta.changes) return c.json({ error: 'Template not found' }, 404);
  return c.json({ success: true });
});

// Delete an HTML template
htmlTemplatesApi.delete('/:id', async (c) => {
  await ensureTable(c.env);
  const id = c.req.param('id');
  await c.env.DB.prepare('DELETE FROM html_templates WHERE id = ?').bind(id).run();
  return c.json({ success: true });
});

export default htmlTemplatesApi;
