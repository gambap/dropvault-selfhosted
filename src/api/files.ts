import fs from 'node:fs';
import { Hono } from 'hono';
import { Env, Variables } from '../types';
import { authMiddleware } from '../middleware/auth';
import { generateToken } from '../utils/crypto';
import { ensureFileSchema } from '../db/fileSchema';
import { buildDownloadHeaders } from '../routes/downloads';
import {
  UploadError, createFileUpload, uploadFilePart, completeFileUpload, abortFileUpload,
} from '../lib/fileUploads';
import {
  ImportError, ImportEvent, inspectRemoteUrl, validateImportRequest, streamRemoteImport,
} from '../lib/remoteImport';
import {
  CliUploadError, createCliUpload, listCliUploads, getCliUpload, deleteCliUpload,
} from '../lib/cliUploads';

const filesApi = new Hono<{ Bindings: Env, Variables: Variables }>();

filesApi.use('/*', authMiddleware);

filesApi.onError((err, c) => {
  if (err instanceof UploadError) return c.json({ error: err.message }, err.status as any);
  if (err instanceof ImportError) return c.json({ error: err.message }, err.status as any);
  if (err instanceof CliUploadError) return c.json({ error: err.message }, err.status as any);
  throw err;
});

// ── Chunked uploads (any size; see src/lib/fileUploads.ts) ──
filesApi.post('/uploads', async (c) => c.json(await createFileUpload(c.env, await c.req.json().catch(() => ({})))));
filesApi.put('/uploads/:id/parts/:n', async (c) => c.json(await uploadFilePart(c.env, c.req.param('id'), c.req.param('n'), c.req.raw)));
filesApi.post('/uploads/:id/complete', async (c) => c.json(await completeFileUpload(c.env, c.req.param('id'), await c.req.json().catch(() => ({})))));
filesApi.delete('/uploads/:id', async (c) => c.json(await abortFileUpload(c.env, c.req.param('id'))));

// ── CLI Upload placements (see src/lib/cliUploads.ts & src/routes/cliUpload.ts) ──
filesApi.get('/cli-uploads', async (c) => {
  const folderId = c.req.query('folder_id');
  const uploads = await listCliUploads(c.env, folderId);
  return c.json({ uploads });
});
filesApi.post('/cli-uploads', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const upload = await createCliUpload(c.env, body);
  return c.json({ upload }, 201);
});
filesApi.get('/cli-uploads/:id', async (c) => {
  const upload = await getCliUpload(c.env, c.req.param('id'));
  return c.json({ upload });
});
filesApi.delete('/cli-uploads/:id', async (c) => {
  return c.json(await deleteCliUpload(c.env, c.req.param('id')));
});

// ── Direct URL import (streams external URL straight into R2; see src/lib/remoteImport.ts) ──
filesApi.post('/import-url/inspect', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const result = await inspectRemoteUrl(body?.url, c.req.raw.signal);
  return c.json(result);
});

filesApi.post('/import-url', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const params = await validateImportRequest(c.env, body);

  const encoder = new TextEncoder();
  const abortController = new AbortController();
  const reqSignal = c.req.raw.signal;
  const onReqAbort = () => abortController.abort();
  if (reqSignal) {
    if (reqSignal.aborted) abortController.abort();
    else reqSignal.addEventListener('abort', onReqAbort, { once: true });
  }

  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: ImportEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        await streamRemoteImport(c.env, params, emit, abortController.signal);
      } catch (err) {
        if (!abortController.signal.aborted) {
          const msg = err instanceof Error ? err.message : 'Failed to import file from URL';
          emit({ type: 'error', error: msg });
        }
      } finally {
        if (reqSignal) reqSignal.removeEventListener('abort', onReqAbort);
        if (!closed) {
          closed = true;
          try { controller.close(); } catch { /* already closed */ }
        }
      }
    },
    cancel() {
      closed = true;
      abortController.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

filesApi.get('/', async (c) => {
  await ensureFileSchema(c.env);
  const folderId = c.req.query('folder_id');
  const isTemp = c.req.query('is_temp') === '1' ? 1 : 0;
  const isHtmlPackage = c.req.query('is_html_package') === '1' ? 1 : 0;
  const isTool = c.req.query('is_tool') === '1' ? 1 : 0;

  if (isHtmlPackage === 1) {
    const { results } = await c.env.DB.prepare(
      "SELECT * FROM files WHERE COALESCE(is_html_package, 0) = 1 ORDER BY created_at DESC"
    ).all();
    return c.json({ files: results });
  }

  if (isTool === 1) {
    const { results } = await c.env.DB.prepare(
      "SELECT * FROM files WHERE COALESCE(is_tool, 0) = 1 ORDER BY created_at DESC"
    ).all();
    return c.json({ files: results });
  }
  
  let query = "SELECT * FROM files WHERE is_temp = ? AND COALESCE(is_html_package, 0) = 0 AND COALESCE(is_tool, 0) = 0";
  let params: any[] = [isTemp];
  
  if (folderId) {
    query += " AND folder_id = ?";
    params.push(folderId);
  } else if (folderId === '') {
    query += " AND folder_id IS NULL";
  }
  
  query += " ORDER BY created_at DESC";
  
  const { results } = await c.env.DB.prepare(query).bind(...params).all();
  return c.json({ files: results });
});

// Total stored bytes (regular + temp files) + disk/configured capacity for the sidebar storage meter.
filesApi.get('/stats', async (c) => {
  await ensureFileSchema(c.env);
  const row = await c.env.DB.prepare(
    "SELECT COUNT(*) AS file_count, COALESCE(SUM(size), 0) AS total_bytes FROM files"
  ).first();

  let quotaBytes = c.env.STORAGE_QUOTA_BYTES || 0;
  let diskFreeBytes: number | null = null;
  if (c.env.DATA_DIR) {
    try {
      const fsStats = fs.statfsSync(c.env.DATA_DIR);
      const totalDisk = Number(fsStats.blocks) * Number(fsStats.bsize);
      diskFreeBytes = Number(fsStats.bavail) * Number(fsStats.bsize);
      if (!quotaBytes && Number.isFinite(totalDisk) && totalDisk > 0) {
        quotaBytes = totalDisk;
      }
    } catch {
      // fall back to default quota
    }
  }
  if (!quotaBytes) quotaBytes = 10 * 1024 ** 3;

  return c.json({
    fileCount: Number(row?.file_count ?? 0),
    totalBytes: Number(row?.total_bytes ?? 0),
    quotaBytes,
    diskFreeBytes,
  });
});

filesApi.post('/', async (c) => {
  await ensureFileSchema(c.env);
  const formData = await c.req.parseBody();
  const file = formData['file'] as File;
  const folderId = formData['folder_id'] as string || null;
  
  const isEncrypted = formData['is_encrypted'] === 'true' ? 1 : 0;
  const isTemp = formData['is_temp'] === 'true' ? 1 : 0;
  const isOneTime = formData['is_one_time'] === 'true' ? 1 : 0;
  const expiresAt = formData['expires_at'] as string || null;
  const isHtmlPackage = formData['is_html_package'] === 'true' ? 1 : 0;
  const isTool = formData['is_tool'] === 'true' ? 1 : 0;
  const rawPkgMeta = formData['pkg_meta'];
  const pkgMeta = typeof rawPkgMeta === 'string' && rawPkgMeta.length <= 16384 ? rawPkgMeta : null;
  
  if (!file) {
    return c.json({ error: 'No file uploaded' }, 400);
  }

  const id = generateToken();
  const r2Key = `file_${id}`;
  
  // Upload to R2
  await c.env.R2.put(r2Key, file.stream(), {
    httpMetadata: { contentType: file.type }
  });

  // Save metadata to DB
  await c.env.DB.prepare(
    `INSERT INTO files (id, name, folder_id, size, mime_type, r2_key, is_enabled, is_encrypted, is_temp, is_one_time, expires_at, is_html_package, pkg_meta, is_tool) 
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, file.name, folderId, file.size, file.type, r2Key, isEncrypted, isTemp, isOneTime, expiresAt, isHtmlPackage, pkgMeta, isTool).run();

  return c.json({ success: true, id, name: file.name });
});

filesApi.get('/:id/content', async (c) => {
  await ensureFileSchema(c.env);
  const id = c.req.param('id');
  const file = await c.env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
  if (!file) {
    return c.json({ error: 'Not found' }, 404);
  }

  const object = await c.env.R2.get((file.facade_r2_key || file.r2_key) as string);
  if (!object) {
    return c.json({ error: 'File not found in storage' }, 404);
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Content-Type', (file.mime_type as string) || 'application/octet-stream');
  headers.set('Cache-Control', 'no-store');
  return new Response(object.body, { headers });
});

filesApi.get('/:id/view', async (c) => {
  await ensureFileSchema(c.env);
  const id = c.req.param('id');
  const file = await c.env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
  if (!file) {
    return c.json({ error: 'Not found' }, 404);
  }

  const object = await c.env.R2.get((file.facade_r2_key || file.r2_key) as string);
  if (!object) {
    return c.json({ error: 'File not found in storage' }, 404);
  }

  const headers = buildDownloadHeaders(file, object, false, true);
  return new Response(object.body, { headers });
});

filesApi.put('/:id', async (c) => {
  await ensureFileSchema(c.env);
  const id = c.req.param('id');
  const updates = await c.req.json();
  
  const allowedFields = ['name', 'folder_id', 'custom_url_path', 'mime_type', 'redirect_url', 'notes', 'is_encrypted', 'is_html_package', 'pkg_meta', 'is_tool'];
  const sets = [];
  const params = [];
  
  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      sets.push(`${field} = ?`);
      params.push(updates[field]);
    }
  }
  
  if (sets.length === 0) return c.json({ success: true });
  
  params.push(id);
  await c.env.DB.prepare(`UPDATE files SET ${sets.join(', ')} WHERE id = ?`).bind(...params).run();
  
  return c.json({ success: true });
});

filesApi.post('/:id/zip', async (c) => {
  const id = c.req.param('id');
  let password = '';

  try {
    const contentType = c.req.header('content-type') || '';
    if (contentType.includes('application/json')) {
      const body = await c.req.json();
      password = body.password;
    } else {
      const body = await c.req.parseBody();
      password = body['password'] as string;
    }
  } catch (e) {
    // ignore
  }

  if (!password) {
    return c.json({ error: 'Password is required' }, 400);
  }

  const file = await c.env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first();
  if (!file) {
    return c.json({ error: 'Not found' }, 404);
  }

  if (file.is_encrypted) {
    return c.json({ error: 'Cannot zip already encrypted files' }, 400);
  }

  const object = await c.env.R2.get((file.facade_r2_key || file.r2_key) as string);
  if (!object) {
    return c.json({ error: 'File not found in storage' }, 404);
  }

  const { ZipWriter, Uint8ArrayWriter, Uint8ArrayReader } = await import('@zip.js/zip.js');

  const zipWriter = new ZipWriter(new Uint8ArrayWriter());

  const buffer = await object.arrayBuffer();
  const uint8Array = new Uint8Array(buffer);

  await zipWriter.add(file.name as string, new Uint8ArrayReader(uint8Array), {
    password: password
  });

  const zipData = await zipWriter.close();

  const headers = new Headers();
  headers.set('Content-Type', 'application/zip');
  headers.set('Content-Disposition', `attachment; filename="${file.name}.zip"`);

  return new Response(zipData, { headers });
});


filesApi.post('/zip-multiple', async (c) => {
  let password = '';
  let fileIds: string[] = [];
  let folderIds: string[] = [];

  try {
    const body = await c.req.json();
    password = body.password || '';
    fileIds = body.file_ids || [];
    folderIds = body.folder_ids || [];
  } catch (e) {
    return c.json({ error: 'Invalid request body' }, 400);
  }

  if (fileIds.length === 0 && folderIds.length === 0) {
    return c.json({ error: 'No items selected' }, 400);
  }

  // Use a CTE to get all nested files for the given folder IDs
  let folderFiles: any[] = [];
  if (folderIds.length > 0) {
    const placeholders = folderIds.map(() => '?').join(',');
    const query = `
      WITH RECURSIVE folder_tree(id, name, parent_id, path) AS (
        SELECT id, name, parent_id, name as path
        FROM folders
        WHERE id IN (${placeholders})
        UNION ALL
        SELECT f.id, f.name, f.parent_id, ft.path || '/' || f.name
        FROM folders f
        INNER JOIN folder_tree ft ON f.parent_id = ft.id
      )
      SELECT f.id, f.name, f.r2_key, f.facade_r2_key, f.is_encrypted, ft.path || '/' || f.name as full_path
      FROM files f
      INNER JOIN folder_tree ft ON f.folder_id = ft.id
    `;
    const { results } = await c.env.DB.prepare(query).bind(...folderIds).all();
    folderFiles = results;
  }

  // Get individually selected files
  let directFiles: any[] = [];
  if (fileIds.length > 0) {
    const placeholders = fileIds.map(() => '?').join(',');
    const query = `SELECT id, name, r2_key, facade_r2_key, is_encrypted, name as full_path FROM files WHERE id IN (${placeholders})`;
    const { results } = await c.env.DB.prepare(query).bind(...fileIds).all();
    directFiles = results;
  }

  // Merge results, removing duplicates based on file ID
  const allFilesMap = new Map();
  for (const f of folderFiles) allFilesMap.set(f.id, f);
  // Direct files overwrite folder files to ensure they are at the root level if selected explicitly,
  // or we can just keep them as is. We'll let folder paths take precedence if they are in both to maintain structure.
  for (const f of directFiles) {
    if (!allFilesMap.has(f.id)) {
      allFilesMap.set(f.id, f);
    }
  }

  const finalFiles = Array.from(allFilesMap.values());

  if (finalFiles.length === 0) {
    return c.json({ error: 'No valid files found' }, 404);
  }

  // Check for encrypted files
  const encryptedFile = finalFiles.find(f => f.is_encrypted);
  if (encryptedFile) {
    return c.json({ error: `Cannot zip already encrypted file: ${encryptedFile.name}` }, 400);
  }

  const { ZipWriter, Uint8ArrayWriter, Uint8ArrayReader } = await import('@zip.js/zip.js');
  const zipWriter = new ZipWriter(new Uint8ArrayWriter());

  for (const file of finalFiles) {
    const object = await c.env.R2.get((file.facade_r2_key || file.r2_key) as string);
    if (!object) continue;

    const buffer = await object.arrayBuffer();
    const uint8Array = new Uint8Array(buffer);

    await zipWriter.add(file.full_path, new Uint8ArrayReader(uint8Array), {
      password: password || undefined
    });
  }

  const zipData = await zipWriter.close();

  const headers = new Headers();
  headers.set('Content-Type', 'application/zip');
  headers.set('Content-Disposition', `attachment; filename="archive.zip"`);

  return new Response(zipData, { headers });
});

filesApi.post('/batch-delete', async (c) => {
  let fileIds: string[] = [];
  let folderIds: string[] = [];

  try {
    const body = await c.req.json();
    fileIds = Array.isArray(body.file_ids) ? body.file_ids : [];
    folderIds = Array.isArray(body.folder_ids) ? body.folder_ids : [];
  } catch (e) {
    return c.json({ error: 'Invalid request body' }, 400);
  }

  if (fileIds.length === 0 && folderIds.length === 0) {
    return c.json({ error: 'No items selected' }, 400);
  }

  // D1 caps bound parameters at 100 per query, so every IN (...) list is
  // chunked.
  const CHUNK = 50;
  const chunks = <T>(arr: T[]) => {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += CHUNK) out.push(arr.slice(i, i + CHUNK));
    return out;
  };

  const folderIdSet = new Set<string>();
  for (const chunk of chunks(folderIds)) {
    const placeholders = chunk.map(() => '?').join(',');
    // UNION (not UNION ALL) so a parent_id cycle can't recurse forever.
    const folderTreeQuery = `
      WITH RECURSIVE folder_tree(id, parent_id) AS (
        SELECT id, parent_id
        FROM folders
        WHERE id IN (${placeholders})
        UNION
        SELECT f.id, f.parent_id
        FROM folders f
        INNER JOIN folder_tree ft ON f.parent_id = ft.id
      )
      SELECT id FROM folder_tree
    `;
    const { results } = await c.env.DB.prepare(folderTreeQuery).bind(...chunk).all();
    results.forEach(r => folderIdSet.add(r.id as string));
  }
  const allFolderIds = Array.from(folderIdSet);

  const allFiles: any[] = [];
  for (const chunk of chunks(allFolderIds)) {
    const placeholders = chunk.map(() => '?').join(',');
    const { results } = await c.env.DB.prepare(
      `SELECT id, r2_key, facade_r2_key FROM files WHERE folder_id IN (${placeholders})`
    ).bind(...chunk).all();
    allFiles.push(...results);
  }
  for (const chunk of chunks(fileIds)) {
    const placeholders = chunk.map(() => '?').join(',');
    const { results } = await c.env.DB.prepare(
      `SELECT id, r2_key, facade_r2_key FROM files WHERE id IN (${placeholders})`
    ).bind(...chunk).all();
    allFiles.push(...results);
  }

  const allFileIds = Array.from(new Set(allFiles.map(f => f.id as string)));
  const keysToDelete = Array.from(new Set(
    allFiles.flatMap(f => [f.r2_key as string, f.facade_r2_key as string].filter(Boolean))
  ));

  const deleteStmts = [];
  for (const chunk of chunks(allFileIds)) {
    const placeholders = chunk.map(() => '?').join(',');
    deleteStmts.push(
      c.env.DB.prepare(`DELETE FROM shares WHERE file_id IN (${placeholders})`).bind(...chunk)
    );
    deleteStmts.push(
      c.env.DB.prepare(`DELETE FROM downloads WHERE file_id IN (${placeholders})`).bind(...chunk)
    );
    deleteStmts.push(
      c.env.DB.prepare(`DELETE FROM files WHERE id IN (${placeholders})`).bind(...chunk)
    );
  }
  for (const chunk of chunks(allFolderIds)) {
    const placeholders = chunk.map(() => '?').join(',');
    deleteStmts.push(
      c.env.DB.prepare(`DELETE FROM folders WHERE id IN (${placeholders})`).bind(...chunk)
    );
  }

  if (deleteStmts.length > 0) {
    await c.env.DB.batch(deleteStmts);
  }

  // Remove R2 objects only after the rows are gone: a failure here leaves
  // orphaned objects rather than file rows pointing at missing data.
  // R2 accepts up to 1000 keys per delete call.
  for (let i = 0; i < keysToDelete.length; i += 1000) {
    try {
      await c.env.R2.delete(keysToDelete.slice(i, i + 1000));
    } catch (e) {
      console.error('batch-delete: R2 cleanup failed', e);
    }
  }

  return c.json({ success: true, deletedFiles: allFileIds.length, deletedFolders: allFolderIds.length });
});

filesApi.delete('/:id', async (c) => {
  const id = c.req.param('id');
  
  const file = await c.env.DB.prepare("SELECT r2_key, facade_r2_key FROM files WHERE id = ?").bind(id).first();
  if (!file) {
    return c.json({ error: 'Not found' }, 404);
  }

  // Delete from R2
  const keysToDelete = [file.r2_key as string];
  if (file.facade_r2_key) keysToDelete.push(file.facade_r2_key as string);
  await Promise.all(keysToDelete.map(k => c.env.R2.delete(k)));

  // Delete from DB
  await c.env.DB.prepare("DELETE FROM files WHERE id = ?").bind(id).run();
  
  return c.json({ success: true });
});

filesApi.post('/:id/toggle', async (c) => {
  const id = c.req.param('id');
  const file = await c.env.DB.prepare("SELECT is_enabled FROM files WHERE id = ?").bind(id).first();
  
  if (!file) return c.json({ error: 'Not found' }, 404);
  
  const newState = file.is_enabled ? 0 : 1;
  await c.env.DB.prepare("UPDATE files SET is_enabled = ? WHERE id = ?").bind(newState, id).run();
  
  return c.json({ success: true, is_enabled: newState });
});

// Search files and folders by name
filesApi.get('/search/:query', async (c) => {
  const q = `%${c.req.param('query')}%`;
  
  const [fileResults, folderResults] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT * FROM files WHERE name LIKE ? ORDER BY created_at DESC LIMIT 50").bind(q),
    c.env.DB.prepare("SELECT * FROM folders WHERE name LIKE ? ORDER BY name ASC LIMIT 20").bind(q),
  ]);

  return c.json({
    files: fileResults.results,
    folders: folderResults.results,
  });
});

export default filesApi;
