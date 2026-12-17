import { Hono } from 'hono';
import { Env, Variables } from '../types';
import { authMiddleware } from '../middleware/auth';
import { generateToken } from '../utils/crypto';

const sharesApi = new Hono<{ Bindings: Env, Variables: Variables }>();

sharesApi.use('/*', authMiddleware);

sharesApi.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT shares.*, files.name as file_name FROM shares JOIN files ON shares.file_id = files.id ORDER BY shares.created_at DESC"
  ).all();
  return c.json({ shares: results });
});

sharesApi.post('/', async (c) => {
  const { file_id, expires_at } = await c.req.json();
  
  if (!file_id) return c.json({ error: 'file_id is required' }, 400);

  const token = generateToken();
  const id = generateToken();
  
  await c.env.DB.prepare(
    "INSERT INTO shares (id, file_id, token, expires_at) VALUES (?, ?, ?, ?)"
  ).bind(id, file_id, token, expires_at || null).run();

  return c.json({ success: true, token, id });
});

sharesApi.delete('/:id', async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare("DELETE FROM shares WHERE id = ?").bind(id).run();
  return c.json({ success: true });
});

export default sharesApi;
