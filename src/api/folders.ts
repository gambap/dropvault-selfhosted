import { Hono } from 'hono';
import { Env, Variables } from '../types';
import { authMiddleware } from '../middleware/auth';
import { generateToken } from '../utils/crypto';

const foldersApi = new Hono<{ Bindings: Env, Variables: Variables }>();

foldersApi.use('/*', authMiddleware);

foldersApi.get('/', async (c) => {
  const parentId = c.req.query('parent_id');

  let query: string;
  let params: any[] = [];

  if (parentId === undefined) {
    // No filter — return all folders
    query = "SELECT * FROM folders ORDER BY name ASC";
  } else if (parentId === '') {
    // Root-level folders only
    query = "SELECT * FROM folders WHERE parent_id IS NULL ORDER BY name ASC";
  } else {
    // Children of a specific folder
    query = "SELECT * FROM folders WHERE parent_id = ? ORDER BY name ASC";
    params.push(parentId);
  }

  const { results } = await c.env.DB.prepare(query).bind(...params).all();
  return c.json({ folders: results });
});

foldersApi.post('/', async (c) => {
  const { name, parent_id } = await c.req.json();
  
  if (!name) {
    return c.json({ error: 'Name is required' }, 400);
  }

  const id = generateToken();
  await c.env.DB.prepare(
    "INSERT INTO folders (id, name, parent_id) VALUES (?, ?, ?)"
  ).bind(id, name, parent_id || null).run();

  return c.json({ success: true, id, name });
});

foldersApi.put('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();

  // Only touch fields the caller actually sent. The previous version
  // always overwrote parent_id, so renaming a subfolder silently moved
  // it to root.
  const sets: string[] = [];
  const params: any[] = [];
  if (Object.prototype.hasOwnProperty.call(body, 'name')) {
    sets.push('name = ?');
    params.push(body.name);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'parent_id')) {
    sets.push('parent_id = ?');
    params.push(body.parent_id);
  }

  if (sets.length === 0) return c.json({ success: true });

  params.push(id);
  await c.env.DB.prepare(
    `UPDATE folders SET ${sets.join(', ')} WHERE id = ?`
  ).bind(...params).run();

  return c.json({ success: true });
});

foldersApi.delete('/:id', async (c) => {
  const id = c.req.param('id');
  
  // 1. Get all subfolders recursively
  async function getAllSubfolderIds(parentId: string): Promise<string[]> {
    const { results } = await c.env.DB.prepare("SELECT id FROM folders WHERE parent_id = ?").bind(parentId).all();
    let ids = results.map(r => r.id as string);
    for (const subId of ids) {
      const childIds = await getAllSubfolderIds(subId);
      ids = ids.concat(childIds);
    }
    return ids;
  }

  const allFolderIds = [id, ...(await getAllSubfolderIds(id))];

  // 2. Get all files in those folders
  // Handle case with many folders by chunking or using a simpler join if possible
  // For now, we assume the number of subfolders isn't astronomical
  const placeholders = allFolderIds.map(() => '?').join(',');
  const { results: files } = await c.env.DB.prepare(
    `SELECT r2_key, facade_r2_key FROM files WHERE folder_id IN (${placeholders})`
  ).bind(...allFolderIds).all();

  // 3. Delete from R2
  const r2Keys = files.flatMap(f => [f.r2_key as string, f.facade_r2_key as string].filter(Boolean));
  if (r2Keys.length > 0) {
    await Promise.all(r2Keys.map(k => c.env.R2.delete(k)));
  }

  // 4. Explicitly delete files and subfolders from DB
  // Can't rely on ON DELETE CASCADE since the live DB may still have ON DELETE SET NULL
  const deleteStmts = [];
  deleteStmts.push(
    c.env.DB.prepare(`DELETE FROM files WHERE folder_id IN (${placeholders})`).bind(...allFolderIds)
  );
  deleteStmts.push(
    c.env.DB.prepare(`DELETE FROM folders WHERE id IN (${placeholders})`).bind(...allFolderIds)
  );
  await c.env.DB.batch(deleteStmts);
  
  return c.json({ success: true });
});

export default foldersApi;
