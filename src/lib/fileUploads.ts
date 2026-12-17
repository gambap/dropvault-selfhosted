// Chunked uploads for regular files (All Files / Temp Files).
//
// The browser sends one chunk per request and the Worker streams each one
// straight into an R2 multipart upload, so it never buffers a file: any
// size works within the 128 MB isolate and 100 MB request limits.
//
// Formats:
//   plain        - raw 8 MiB chunks
//   cbc-hmac-v1  - encrypted in the browser; each chunk stored as
//                  IV(16) || AES-256-CBC(PKCS7) || HMAC-SHA256(32)

import { Env } from '../types';
import { ensureFileSchema } from '../db/fileSchema';
import { generateToken } from '../utils/crypto';
import { FixedLengthStream } from '../adapters/fixedLengthStream';

export const CHUNK_SIZE = 8 * 1024 * 1024;           // R2 parts must be >= 5 MiB (except the last)
export const MAX_FILE_SIZE = 50 * 1024 ** 3;          // 50 GiB per file
export const FORMATS = ['plain', 'cbc-hmac-v1'] as const;
type Format = typeof FORMATS[number];

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export class UploadError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function partCount(size: number, format: Format): number {
  if (format === 'plain' && size === 0) return 0;     // empty file: no parts
  return Math.max(1, Math.ceil(size / CHUNK_SIZE));
}

// Stored bytes for a chunk holding `len` plaintext bytes.
function storedChunk(len: number, format: Format): number {
  if (format === 'plain') return len;
  return 16 + (Math.floor(len / 16) + 1) * 16 + 32;
}

function expectedPart(part: number, size: number, format: Format): number {
  const n = partCount(size, format);
  const len = part < n ? CHUNK_SIZE : size - (n - 1) * CHUNK_SIZE;
  return storedChunk(len, format);
}

export function storedSize(size: number, format: Format): number {
  const n = partCount(size, format);
  let total = 0;
  for (let i = 1; i <= n; i++) total += expectedPart(i, size, format);
  return total;
}

export async function createFileUpload(env: Env, body: any) {
  await ensureFileSchema(env);
  const format: Format = body?.is_encrypted ? 'cbc-hmac-v1' : 'plain';
  const size = body?.size;
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_SIZE) throw new UploadError(400, 'Invalid file size');
  if (body?.chunk_size !== CHUNK_SIZE) throw new UploadError(400, 'Unsupported chunk size');
  const name = typeof body?.name === 'string' ? body.name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  if (!name || name.length > 255) throw new UploadError(400, 'Invalid file name');
  const mime = typeof body?.mime_type === 'string' && body.mime_type.length <= 255 ? body.mime_type : 'application/octet-stream';
  const folderId = body?.folder_id || null;
  if (folderId) {
    const f = await env.DB.prepare('SELECT id FROM folders WHERE id = ?').bind(folderId).first();
    if (!f) throw new UploadError(400, 'Folder not found');
  }
  let expiresAt: string | null = null;
  if (body?.expires_at) {
    const t = new Date(body.expires_at);
    if (isNaN(t.getTime())) throw new UploadError(400, 'Invalid expiry');
    expiresAt = t.toISOString();
  }
  const pkgMeta = typeof body?.pkg_meta === 'string' && body.pkg_meta.length <= 16384 ? body.pkg_meta : null;
  const meta: any = {
    name, mime, folder_id: folderId,
    is_temp: body?.is_temp ? 1 : 0, is_one_time: body?.is_one_time ? 1 : 0, expires_at: expiresAt,
    is_html_package: body?.is_html_package ? 1 : 0, pkg_meta: pkgMeta,
    is_tool: body?.is_tool ? 1 : 0,
  };
  if (format === 'cbc-hmac-v1') {
    const { enc_salt, enc_iterations, enc_check } = body;
    if (typeof enc_salt !== 'string' || !B64.test(enc_salt) || enc_salt.length > 64
      || !Number.isInteger(enc_iterations) || enc_iterations < 100000 || enc_iterations > 5000000
      || typeof enc_check !== 'string' || !B64.test(enc_check) || enc_check.length > 128) {
      throw new UploadError(400, 'Invalid encryption parameters');
    }
    Object.assign(meta, { enc_salt, enc_iterations, enc_check });
  }

  const id = generateToken();
  const r2Key = `file_${id}`;
  const parts = partCount(size, format);
  const uploadId = parts > 0
    ? (await env.R2.createMultipartUpload(r2Key, { httpMetadata: { contentType: format === 'plain' ? mime : 'application/octet-stream' } })).uploadId
    : '';
  await env.DB.prepare(
    `INSERT INTO file_uploads (id, r2_key, upload_id, meta, size, stored_size, part_count, format) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, r2Key, uploadId, JSON.stringify(meta), size, storedSize(size, format), parts, format).run();
  return { upload_id: id, chunk_size: CHUNK_SIZE, part_count: parts };
}

async function getPending(env: Env, id: string): Promise<any> {
  await ensureFileSchema(env);
  const row = await env.DB.prepare('SELECT * FROM file_uploads WHERE id = ?').bind(id).first();
  if (!row) throw new UploadError(404, 'Upload not found');
  return row;
}

export async function uploadFilePart(env: Env, id: string, partParam: string, req: Request) {
  const pending = await getPending(env, id);
  const part = Number(partParam);
  if (!Number.isInteger(part) || part < 1 || part > pending.part_count) throw new UploadError(400, 'Invalid part number');
  const expected = expectedPart(part, pending.size, pending.format);
  const length = Number(req.headers.get('content-length'));
  if (length !== expected || !req.body) throw new UploadError(400, `Part ${part} must be ${expected} bytes`);
  // FixedLengthStream gives R2 a known length and rejects a mismatching body.
  const { readable, writable } = new FixedLengthStream(expected);
  const pump = req.body.pipeTo(writable);
  const uploaded = await env.R2.resumeMultipartUpload(pending.r2_key, pending.upload_id).uploadPart(part, readable);
  await pump;
  return { part_number: uploaded.partNumber, etag: uploaded.etag };
}

export async function completeFileUpload(env: Env, id: string, body: any) {
  const pending = await getPending(env, id);
  const meta = JSON.parse(pending.meta);
  if (pending.part_count === 0) {
    await env.R2.put(pending.r2_key, new Uint8Array(0), { httpMetadata: { contentType: meta.mime } });
  } else {
    const parts = Array.isArray(body?.parts) ? body.parts : [];
    if (parts.length !== pending.part_count) throw new UploadError(400, 'Missing parts');
    const sorted = parts
      .map((p: any) => ({ partNumber: Number(p?.part_number), etag: String(p?.etag ?? '') }))
      .sort((a: any, b: any) => a.partNumber - b.partNumber);
    if (sorted.some((p: any, i: number) => p.partNumber !== i + 1 || !p.etag)) throw new UploadError(400, 'Invalid parts');
    await env.R2.resumeMultipartUpload(pending.r2_key, pending.upload_id).complete(sorted);
  }
  const encrypted = pending.format === 'cbc-hmac-v1';
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO files (id, name, folder_id, size, mime_type, r2_key, is_enabled, is_encrypted, is_temp, is_one_time, expires_at,
                          enc_format, chunk_size, enc_salt, enc_iterations, enc_check, is_html_package, pkg_meta, is_tool)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(pending.id, meta.name, meta.folder_id, pending.size, encrypted ? 'application/octet-stream' : meta.mime, pending.r2_key,
      encrypted ? 1 : 0, meta.is_temp, meta.is_one_time, meta.expires_at,
      encrypted ? pending.format : null, encrypted ? CHUNK_SIZE : null,
      meta.enc_salt ?? null, meta.enc_iterations ?? null, meta.enc_check ?? null,
      meta.is_html_package ?? 0, meta.pkg_meta ?? null, meta.is_tool ?? 0),
    env.DB.prepare('DELETE FROM file_uploads WHERE id = ?').bind(pending.id),
  ]);
  return { success: true, id: pending.id, name: meta.name };
}

export async function abortFileUpload(env: Env, id: string) {
  await ensureFileSchema(env);
  const pending = await env.DB.prepare('SELECT * FROM file_uploads WHERE id = ?').bind(id).first<any>();
  if (!pending) return { success: true };
  if (pending.upload_id) {
    try { await env.R2.resumeMultipartUpload(pending.r2_key, pending.upload_id).abort(); } catch (_) { }
  }
  await env.DB.prepare('DELETE FROM file_uploads WHERE id = ?').bind(id).run();
  return { success: true };
}

// Abandoned uploads (tab closed mid-way). R2 also expires them after 7 days.
export async function cleanupStaleFileUploads(env: Env) {
  await ensureFileSchema(env);
  const { results } = await env.DB.prepare(
    "SELECT id FROM file_uploads WHERE created_at < datetime('now', '-1 day')"
  ).all<any>();
  for (const r of results) await abortFileUpload(env, r.id);
}
