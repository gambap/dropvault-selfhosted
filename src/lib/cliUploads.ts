// CLI Upload Placements & Streaming / Chunked Ingest
//
// Lets an authenticated user reserve a file placement in DropVault (with local path,
// target vault filename, destination folder, and TTL), generates copy-paste scripts
// for PowerShell, CMD, and Linux/macOS, and tracks real-time upload progress in D1
// as bytes stream into R2 via either:
//   - Single-shot streaming PUT/POST /u/:token (<= 100 MB Worker body limit)
//   - Chunked POST /u/:token/init -> PUT /u/:token/part/:n -> POST /u/:token/complete (any size)

import { Env, R2MultipartUpload, R2UploadedPart } from '../types';
import { ensureFileSchema } from '../db/fileSchema';
import { generateToken } from '../utils/crypto';
import { CHUNK_SIZE, MAX_FILE_SIZE } from './fileUploads';
import { sanitizeFilename, resolveMimeType } from './remoteImport';

const DEFAULT_EXPIRY_HOURS = 2;
const MIN_EXPIRY_HOURS = 0.25;
const MAX_EXPIRY_HOURS = 168; // 7 days
const MAX_LOCAL_PATH_LEN = 1024;
const MAX_NOTES_LEN = 2000;
const PROGRESS_UPDATE_INTERVAL_MS = 400;

export class CliUploadError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

interface StoredPart {
  partNumber: number;
  etag: string;
  size: number;
}

export interface CliUploadView {
  id: string;
  token: string;
  name: string;
  local_path: string;
  folder_id: string | null;
  notes: string | null;
  status: string;
  bytes_uploaded: number;
  total_bytes: number | null;
  percent: number;
  file_id: string | null;
  error_message: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

function computePercent(status: string, bytesUploaded: number, totalBytes: number | null): number {
  if (status === 'completed') return 100;
  if (totalBytes !== null && totalBytes > 0) {
    return Math.max(0, Math.min(99, Math.floor((bytesUploaded * 100) / totalBytes)));
  }
  return 0;
}

function isExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const ts = Date.parse(expiresAt);
  return !Number.isNaN(ts) && ts < Date.now();
}

function serializePlacement(row: any): CliUploadView {
  const bytesUploaded = Number(row.bytes_uploaded || 0);
  const totalBytes = row.total_bytes === null || row.total_bytes === undefined ? null : Number(row.total_bytes);
  const rawStatus = String(row.status || 'waiting');
  const status = (rawStatus === 'waiting' || rawStatus === 'uploading') && isExpired(row.expires_at)
    ? 'expired'
    : rawStatus;

  return {
    id: String(row.id),
    token: String(row.token),
    name: String(row.name),
    local_path: String(row.local_path),
    folder_id: row.folder_id ? String(row.folder_id) : null,
    notes: row.notes ? String(row.notes) : null,
    status,
    bytes_uploaded: bytesUploaded,
    total_bytes: totalBytes,
    percent: computePercent(status, bytesUploaded, totalBytes),
    file_id: row.file_id ? String(row.file_id) : null,
    error_message: row.error_message ? String(row.error_message) : null,
    expires_at: String(row.expires_at),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function normalizeLocalPath(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();
}

function extractBasenameFromLocalPath(localPath: string): string {
  const cleaned = normalizeLocalPath(localPath).replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function parsePartsJson(raw: unknown): StoredPart[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((p: any) => Number.isInteger(p?.partNumber) && typeof p?.etag === 'string')
      .map((p: any) => ({
        partNumber: Number(p.partNumber),
        etag: String(p.etag),
        size: Number(p.size || 0),
      }));
  } catch {
    return [];
  }
}

function concatBytes(chunks: Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1 && chunks[0].byteLength === totalLength) return chunks[0];
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function takeExactBytes(chunks: Uint8Array[], count: number): { part: Uint8Array; remaining: Uint8Array[]; remainingBytes: number } {
  const part = new Uint8Array(count);
  let filled = 0;
  const remaining: Uint8Array[] = [];
  let remainingBytes = 0;

  for (const chunk of chunks) {
    if (filled === count) {
      remaining.push(chunk);
      remainingBytes += chunk.byteLength;
      continue;
    }
    const needed = count - filled;
    if (chunk.byteLength <= needed) {
      part.set(chunk, filled);
      filled += chunk.byteLength;
    } else {
      part.set(chunk.subarray(0, needed), filled);
      filled += needed;
      const tail = chunk.subarray(needed);
      remaining.push(tail);
      remainingBytes += tail.byteLength;
    }
  }

  return { part, remaining, remainingBytes };
}

export async function createCliUpload(env: Env, body: any): Promise<CliUploadView> {
  await ensureFileSchema(env);

  const localPath = normalizeLocalPath(body?.local_path);
  if (!localPath || localPath.length > MAX_LOCAL_PATH_LEN) {
    throw new CliUploadError(400, 'Full local file path is required');
  }

  const rawName = typeof body?.name === 'string' && body.name.trim()
    ? body.name.trim().replace(/^["']+|["']+$/g, '').trim()
    : extractBasenameFromLocalPath(localPath);
  const name = sanitizeFilename(rawName);
  if (!name) {
    throw new CliUploadError(400, 'Valid file name is required');
  }

  const folderId = typeof body?.folder_id === 'string' && body.folder_id.trim()
    ? body.folder_id.trim()
    : null;
  if (folderId) {
    const folder = await env.DB.prepare('SELECT id FROM folders WHERE id = ?').bind(folderId).first();
    if (!folder) throw new CliUploadError(400, 'Target folder not found');
  }

  const rawHours = Number(body?.expires_hours);
  const expiryHours = Number.isFinite(rawHours)
    ? Math.min(MAX_EXPIRY_HOURS, Math.max(MIN_EXPIRY_HOURS, rawHours))
    : DEFAULT_EXPIRY_HOURS;
  const expiresAt = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();

  const notes = typeof body?.notes === 'string' && body.notes.trim()
    ? body.notes.trim().slice(0, MAX_NOTES_LEN)
    : null;

  const id = generateToken();
  const token = generateToken();
  const r2Key = `file_${id}`;
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO cli_uploads (id, token, name, local_path, folder_id, notes, r2_key, status, bytes_uploaded, total_bytes, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', 0, NULL, ?, ?, ?)`
  ).bind(id, token, name, localPath, folderId, notes, r2Key, expiresAt, nowIso, nowIso).run();

  return serializePlacement({
    id,
    token,
    name,
    local_path: localPath,
    folder_id: folderId,
    notes,
    status: 'waiting',
    bytes_uploaded: 0,
    total_bytes: null,
    file_id: null,
    error_message: null,
    expires_at: expiresAt,
    created_at: nowIso,
    updated_at: nowIso,
  });
}

export async function listCliUploads(env: Env, folderId?: string | null): Promise<CliUploadView[]> {
  await ensureFileSchema(env);

  let sql = `SELECT * FROM cli_uploads WHERE (status IN ('waiting', 'uploading', 'failed') OR (status = 'completed' AND updated_at >= ?))`;
  const recentCutoff = new Date(Date.now() - 30_000).toISOString();
  const params: any[] = [recentCutoff];

  if (folderId === '') {
    sql += ' AND folder_id IS NULL';
  } else if (typeof folderId === 'string' && folderId.length > 0) {
    sql += ' AND folder_id = ?';
    params.push(folderId);
  }

  sql += ' ORDER BY created_at DESC';

  const { results } = await env.DB.prepare(sql).bind(...params).all();
  return (results || [])
    .map(serializePlacement)
    .filter((p) => p.status !== 'expired');
}

export async function getCliUpload(env: Env, id: string): Promise<CliUploadView> {
  await ensureFileSchema(env);
  const row = await env.DB.prepare('SELECT * FROM cli_uploads WHERE id = ?').bind(id).first();
  if (!row) throw new CliUploadError(404, 'CLI upload placement not found');
  return serializePlacement(row);
}

export async function deleteCliUpload(env: Env, id: string): Promise<{ success: true }> {
  await ensureFileSchema(env);
  const row = await env.DB.prepare('SELECT * FROM cli_uploads WHERE id = ?').bind(id).first<any>();
  if (!row) return { success: true };

  if (row.upload_id && row.status !== 'completed') {
    try {
      await env.R2.resumeMultipartUpload(row.r2_key, row.upload_id).abort();
    } catch {
      // already aborted or expired
    }
  }

  await env.DB.prepare('DELETE FROM cli_uploads WHERE id = ?').bind(id).run();
  return { success: true };
}

async function getActivePlacementByToken(env: Env, token: string): Promise<any> {
  await ensureFileSchema(env);
  if (!token || token.length < 8) {
    throw new CliUploadError(404, 'Invalid upload token');
  }
  const row = await env.DB.prepare('SELECT * FROM cli_uploads WHERE token = ?').bind(token).first<any>();
  if (!row) {
    throw new CliUploadError(404, 'Upload slot not found');
  }
  if (row.status === 'completed') {
    throw new CliUploadError(409, 'This upload slot has already been completed');
  }
  if (isExpired(row.expires_at)) {
    throw new CliUploadError(410, 'This upload slot has expired');
  }
  return row;
}

export async function initCliUploadByToken(env: Env, token: string, req: Request) {
  const row = await getActivePlacementByToken(env, token);

  let size: number | null = null;
  const headerSize = req.headers.get('x-file-size');
  if (headerSize && /^\d+$/.test(headerSize.trim())) {
    size = Number(headerSize.trim());
  } else {
    const body: any = await req.json().catch(() => null);
    if (body && Number.isSafeInteger(body.size)) {
      size = body.size;
    }
  }

  if (size === null || !Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_SIZE) {
    throw new CliUploadError(400, 'Valid X-File-Size header (or JSON size) is required');
  }

  // If restarting an interrupted chunked upload, abort the prior multipart cleanly.
  if (row.upload_id) {
    try {
      await env.R2.resumeMultipartUpload(row.r2_key, row.upload_id).abort();
    } catch {
      // ignore
    }
  }

  const mimeType = resolveMimeType(req.headers.get('x-file-mime'), row.name);
  let uploadId: string | null = null;
  if (size > 0) {
    const mp = await env.R2.createMultipartUpload(row.r2_key, {
      httpMetadata: { contentType: mimeType },
    });
    uploadId = mp.uploadId;
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE cli_uploads
     SET upload_id = ?, parts_json = '[]', status = 'uploading', bytes_uploaded = 0, total_bytes = ?, error_message = NULL, updated_at = ?
     WHERE id = ?`
  ).bind(uploadId, size, nowIso, row.id).run();

  return {
    ok: true,
    id: row.id,
    name: row.name,
    chunk_size: CHUNK_SIZE,
    total_bytes: size,
  };
}

export async function uploadCliPartByToken(env: Env, token: string, partParam: string, req: Request) {
  const row = await getActivePlacementByToken(env, token);
  if (!row.upload_id) {
    throw new CliUploadError(400, 'Chunked upload not initialized (call POST /init first)');
  }

  const partNumber = Number(partParam);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
    throw new CliUploadError(400, 'Invalid part number');
  }

  if (!req.body) {
    throw new CliUploadError(400, 'Missing part body');
  }

  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new CliUploadError(400, 'Part body cannot be empty');
  }

  const uploaded = await env.R2.resumeMultipartUpload(row.r2_key, row.upload_id).uploadPart(partNumber, bytes);

  const existingParts = parsePartsJson(row.parts_json).filter((p) => p.partNumber !== partNumber);
  existingParts.push({
    partNumber: uploaded.partNumber,
    etag: uploaded.etag,
    size: bytes.byteLength,
  });
  existingParts.sort((a, b) => a.partNumber - b.partNumber);

  const totalUploaded = existingParts.reduce((sum, p) => sum + p.size, 0);
  const totalBytes = row.total_bytes === null || row.total_bytes === undefined ? null : Number(row.total_bytes);
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE cli_uploads
     SET parts_json = ?, status = 'uploading', bytes_uploaded = ?, updated_at = ?
     WHERE id = ?`
  ).bind(JSON.stringify(existingParts), totalUploaded, nowIso, row.id).run();

  return {
    ok: true,
    part_number: uploaded.partNumber,
    bytes_uploaded: totalUploaded,
    total_bytes: totalBytes,
    percent: computePercent('uploading', totalUploaded, totalBytes),
  };
}

export async function completeCliUploadByToken(env: Env, token: string) {
  const row = await getActivePlacementByToken(env, token);
  const mimeType = resolveMimeType(null, row.name);
  const parts = parsePartsJson(row.parts_json).sort((a, b) => a.partNumber - b.partNumber);

  let finalSize = 0;

  try {
    if (row.total_bytes === 0 && !row.upload_id) {
      await env.R2.put(row.r2_key, new Uint8Array(0), {
        httpMetadata: { contentType: mimeType },
      });
      finalSize = 0;
    } else {
      if (!row.upload_id || parts.length === 0) {
        throw new CliUploadError(400, 'No uploaded parts found to complete');
      }
      if (parts.some((p, i) => p.partNumber !== i + 1 || !p.etag)) {
        throw new CliUploadError(400, 'Missing or non-contiguous upload parts');
      }
      await env.R2.resumeMultipartUpload(row.r2_key, row.upload_id).complete(
        parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag }))
      );
      finalSize = parts.reduce((sum, p) => sum + p.size, 0);
    }
  } catch (err) {
    if (!(err instanceof CliUploadError)) {
      const msg = err instanceof Error ? err.message : 'Failed to finalize upload';
      await env.DB.prepare(
        `UPDATE cli_uploads SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`
      ).bind(msg.slice(0, 500), new Date().toISOString(), row.id).run().catch(() => { });
    }
    throw err;
  }

  const nowIso = new Date().toISOString();
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO files (id, name, folder_id, size, mime_type, r2_key, is_enabled, is_encrypted, is_temp, is_one_time, expires_at, notes, is_html_package, pkg_meta, is_tool)
         VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, 0, NULL, ?, 0, NULL, 0)`
      ).bind(row.id, row.name, row.folder_id || null, finalSize, mimeType, row.r2_key, row.notes || null),
      env.DB.prepare(
        `UPDATE cli_uploads
         SET status = 'completed', bytes_uploaded = ?, total_bytes = ?, file_id = ?, error_message = NULL, updated_at = ?
         WHERE id = ?`
      ).bind(finalSize, finalSize, row.id, nowIso, row.id),
    ]);
  } catch (err) {
    await env.R2.delete(row.r2_key).catch(() => { });
    throw err;
  }

  return {
    ok: true,
    id: row.id,
    name: row.name,
    size: finalSize,
    mime_type: mimeType,
    folder_id: row.folder_id || null,
  };
}

export async function uploadCliDirectByToken(env: Env, token: string, req: Request) {
  const row = await getActivePlacementByToken(env, token);

  const reqContentType = (req.headers.get('content-type') || '').toLowerCase();
  let stream: ReadableStream<Uint8Array> | null = req.body;
  let declaredSize: number | null = null;
  let detectedMimeHeader: string | null = req.headers.get('content-type');

  // Support `curl -F file=@path` as a convenience alongside raw PUT/POST streaming.
  if (reqContentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const entry = form.get('file') || Array.from(form.values()).find((v) => v instanceof File);
    if (!entry || !(entry instanceof File)) {
      throw new CliUploadError(400, 'No file field found in multipart upload');
    }
    stream = entry.stream();
    declaredSize = entry.size;
    detectedMimeHeader = entry.type || null;
  } else {
    const rawLen = req.headers.get('x-file-size') || req.headers.get('content-length');
    if (rawLen && /^\d+$/.test(rawLen.trim())) {
      const n = Number(rawLen.trim());
      if (Number.isSafeInteger(n) && n >= 0) declaredSize = n;
    }
  }

  if (declaredSize !== null && declaredSize > MAX_FILE_SIZE) {
    throw new CliUploadError(413, 'File exceeds maximum allowed size');
  }

  const mimeType = resolveMimeType(detectedMimeHeader, row.name);
  const startIso = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE cli_uploads
     SET status = 'uploading', bytes_uploaded = 0, total_bytes = ?, error_message = NULL, updated_at = ?
     WHERE id = ?`
  ).bind(declaredSize, startIso, row.id).run();

  let multipart: R2MultipartUpload | null = null;
  let storedInR2 = false;
  const uploadedParts: R2UploadedPart[] = [];
  let partNumber = 1;
  let chunks: Uint8Array[] = [];
  let bufferedBytes = 0;
  let totalReceived = 0;
  let lastDbUpdate = Date.now();

  const reader = stream?.getReader();

  try {
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        totalReceived += value.byteLength;
        if (totalReceived > MAX_FILE_SIZE) {
          throw new CliUploadError(413, 'File exceeds maximum allowed size');
        }

        chunks.push(value);
        bufferedBytes += value.byteLength;

        while (bufferedBytes > CHUNK_SIZE) {
          const split = takeExactBytes(chunks, CHUNK_SIZE);
          chunks = split.remaining;
          bufferedBytes = split.remainingBytes;

          if (!multipart) {
            multipart = await env.R2.createMultipartUpload(row.r2_key, {
              httpMetadata: { contentType: mimeType },
            });
          }
          const uploaded = await multipart.uploadPart(partNumber, split.part);
          uploadedParts.push({ partNumber: uploaded.partNumber, etag: uploaded.etag });
          partNumber++;
        }

        const now = Date.now();
        if (now - lastDbUpdate >= PROGRESS_UPDATE_INTERVAL_MS) {
          lastDbUpdate = now;
          await env.DB.prepare(
            `UPDATE cli_uploads SET bytes_uploaded = ?, updated_at = ? WHERE id = ?`
          ).bind(totalReceived, new Date(now).toISOString(), row.id).run();
        }
      }
    }

    if (multipart) {
      if (bufferedBytes > 0) {
        const finalPart = concatBytes(chunks, bufferedBytes);
        const uploaded = await multipart.uploadPart(partNumber, finalPart);
        uploadedParts.push({ partNumber: uploaded.partNumber, etag: uploaded.etag });
      }
      await multipart.complete(uploadedParts);
      multipart = null;
      storedInR2 = true;
    } else {
      const fullBody = concatBytes(chunks, bufferedBytes);
      await env.R2.put(row.r2_key, fullBody, {
        httpMetadata: { contentType: mimeType },
      });
      storedInR2 = true;
    }

    const doneIso = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO files (id, name, folder_id, size, mime_type, r2_key, is_enabled, is_encrypted, is_temp, is_one_time, expires_at, notes, is_html_package, pkg_meta, is_tool)
         VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, 0, NULL, ?, 0, NULL, 0)`
      ).bind(row.id, row.name, row.folder_id || null, totalReceived, mimeType, row.r2_key, row.notes || null),
      env.DB.prepare(
        `UPDATE cli_uploads
         SET status = 'completed', bytes_uploaded = ?, total_bytes = ?, file_id = ?, error_message = NULL, updated_at = ?
         WHERE id = ?`
      ).bind(totalReceived, totalReceived, row.id, doneIso, row.id),
    ]);

    return {
      ok: true,
      id: row.id,
      name: row.name,
      size: totalReceived,
      mime_type: mimeType,
      folder_id: row.folder_id || null,
    };
  } catch (err) {
    if (reader) {
      await reader.cancel().catch(() => { });
    }
    if (multipart) {
      await multipart.abort().catch(() => { });
    } else if (storedInR2) {
      await env.R2.delete(row.r2_key).catch(() => { });
    }
    const msg = err instanceof Error ? err.message : 'Upload failed';
    await env.DB.prepare(
      `UPDATE cli_uploads SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`
    ).bind(msg.slice(0, 500), new Date().toISOString(), row.id).run().catch(() => { });
    throw err;
  }
}

export async function cleanupStaleCliUploads(env: Env): Promise<void> {
  await ensureFileSchema(env);
  const nowIso = new Date().toISOString();
  const completedCutoff = new Date(Date.now() - 3600_000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id FROM cli_uploads
     WHERE (status != 'completed' AND expires_at < ?)
        OR (status = 'completed' AND updated_at < ?)`
  ).bind(nowIso, completedCutoff).all<any>();

  for (const r of results || []) {
    await deleteCliUpload(env, r.id);
  }
}
