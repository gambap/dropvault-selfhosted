import { Hono } from 'hono';
import { Env, Variables } from '../types';
import { authMiddleware } from '../middleware/auth';
import { generateToken } from '../utils/crypto';

const pasteApi = new Hono<{ Bindings: Env, Variables: Variables }>();

pasteApi.use('/*', authMiddleware);

// Get all pastes
pasteApi.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, substr(content, 1, 140) as preview, length(content) as content_length, created_at, updated_at FROM pastes ORDER BY updated_at DESC"
  ).all();
  return c.json({ pastes: results });
});

// Create a new paste
pasteApi.post('/', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = generateToken();
  const name = body.name || 'Untitled Paste';
  const content = body.content || '';

  await c.env.DB.prepare(
    "INSERT INTO pastes (id, name, content) VALUES (?, ?, ?)"
  ).bind(id, name, content).run();

  return c.json({ success: true, id, name, content });
});

// Get a specific paste
pasteApi.get('/:id', async (c) => {
  const id = c.req.param('id');
  const paste = await c.env.DB.prepare("SELECT * FROM pastes WHERE id = ?").bind(id).first();

  if (!paste) return c.json({ error: 'Not found' }, 404);

  return c.json({ paste });
});

// Update a paste (sync content)
pasteApi.put('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();

  let query = "UPDATE pastes SET updated_at = CURRENT_TIMESTAMP";
  const params: any[] = [];

  if (body.content !== undefined) {
    query += ", content = ?";
    params.push(body.content);
  }

  if (body.name !== undefined) {
    query += ", name = ?";
    params.push(body.name);
  }

  query += " WHERE id = ?";
  params.push(id);

  await c.env.DB.prepare(query).bind(...params).run();

  return c.json({ success: true });
});

// Delete a paste
pasteApi.delete('/:id', async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare("DELETE FROM pastes WHERE id = ?").bind(id).run();
  return c.json({ success: true });
});

// Batch delete pastes
pasteApi.post('/batch-delete', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ids: string[] = Array.isArray(body.ids) ? body.ids.filter((id: unknown) => typeof id === 'string') : [];
  if (ids.length === 0) return c.json({ success: true, deleted: 0 });

  // D1 caps bound parameters at 100 per query, so delete in chunks.
  const stmts = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(',');
    stmts.push(c.env.DB.prepare(`DELETE FROM pastes WHERE id IN (${placeholders})`).bind(...chunk));
  }
  await c.env.DB.batch(stmts);
  return c.json({ success: true, deleted: ids.length });
});

export default pasteApi;
