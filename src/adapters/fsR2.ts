import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  R2Bucket,
  R2HttpMetadata,
  R2ListOptions,
  R2MultipartUpload,
  R2Object,
  R2ObjectBody,
  R2Objects,
  R2PutOptions,
  R2UploadedPart,
} from '../types';

interface StoredMeta {
  key: string;
  size: number;
  etag: string;
  httpMetadata?: R2HttpMetadata;
  uploadedAt: string;
}

interface MultipartMeta {
  key: string;
  uploadId: string;
  httpMetadata?: R2HttpMetadata;
  createdAt: string;
}

function encodeKey(key: string): string {
  return Buffer.from(key, 'utf8').toString('base64url');
}

function applyHttpMetadata(headers: Headers, meta?: R2HttpMetadata): void {
  if (!meta) return;
  if (meta.contentType) headers.set('content-type', meta.contentType);
  if (meta.contentLanguage) headers.set('content-language', meta.contentLanguage);
  if (meta.contentDisposition) headers.set('content-disposition', meta.contentDisposition);
  if (meta.contentEncoding) headers.set('content-encoding', meta.contentEncoding);
  if (meta.cacheControl) headers.set('cache-control', meta.cacheControl);
}

function makeR2Object(meta: StoredMeta): R2Object {
  return {
    key: meta.key,
    size: meta.size,
    etag: meta.etag,
    httpEtag: `"${meta.etag}"`,
    httpMetadata: meta.httpMetadata,
    uploaded: new Date(meta.uploadedAt),
    writeHttpMetadata(headers: Headers) {
      applyHttpMetadata(headers, meta.httpMetadata);
    },
  };
}

async function safeUnlink(filePath: string, retries = 5): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      await fsp.unlink(filePath);
      return;
    } catch (err: any) {
      if (err?.code === 'ENOENT') return;
      if ((err?.code === 'EBUSY' || err?.code === 'EPERM') && i < retries - 1) {
        await new Promise((r) => setTimeout(r, 150 * (i + 1)));
        continue;
      }
      if (i === retries - 1) return;
    }
  }
}

async function writeInputToFile(
  destPath: string,
  value: ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Blob | null
): Promise<{ size: number; etag: string }> {
  const hash = crypto.createHash('md5');
  let size = 0;

  const out = fs.createWriteStream(destPath);
  const finishStream = () =>
    new Promise<void>((resolve, reject) => {
      out.once('error', reject);
      out.end(() => resolve());
    });

  const writeChunk = async (chunk: Buffer | Uint8Array) => {
    size += chunk.byteLength;
    hash.update(chunk);
    if (!out.write(chunk)) {
      await new Promise<void>((resolve, reject) => {
        const onDrain = () => {
          out.off('error', onError);
          resolve();
        };
        const onError = (err: Error) => {
          out.off('drain', onDrain);
          reject(err);
        };
        out.once('drain', onDrain);
        out.once('error', onError);
      });
    }
  };

  try {
    if (value === null || value === undefined) {
      // empty file
    } else if (typeof value === 'string') {
      await writeChunk(Buffer.from(value, 'utf8'));
    } else if (value instanceof ArrayBuffer) {
      await writeChunk(new Uint8Array(value));
    } else if (ArrayBuffer.isView(value)) {
      await writeChunk(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    } else if (typeof Blob !== 'undefined' && value instanceof Blob) {
      const reader = value.stream().getReader();
      try {
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          if (chunk && chunk.byteLength > 0) await writeChunk(chunk);
        }
      } finally {
        reader.releaseLock();
      }
    } else if (typeof (value as ReadableStream<Uint8Array>).getReader === 'function') {
      const reader = (value as ReadableStream<Uint8Array>).getReader();
      try {
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          if (chunk && chunk.byteLength > 0) await writeChunk(chunk);
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      throw new TypeError('Unsupported value type for storage put');
    }

    await finishStream();
    return { size, etag: hash.digest('hex') };
  } catch (err) {
    out.destroy();
    await safeUnlink(destPath, 2);
    throw err;
  }
}

export class FsR2Bucket implements R2Bucket {
  private readonly objectsDir: string;
  private readonly multipartDir: string;

  constructor(storageRoot: string) {
    this.objectsDir = path.join(storageRoot, 'objects');
    this.multipartDir = path.join(storageRoot, 'multipart');
    fs.mkdirSync(this.objectsDir, { recursive: true });
    fs.mkdirSync(this.multipartDir, { recursive: true });
  }

  private objectBinPath(key: string): string {
    return path.join(this.objectsDir, `${encodeKey(key)}.bin`);
  }

  private objectMetaPath(key: string): string {
    return path.join(this.objectsDir, `${encodeKey(key)}.meta.json`);
  }

  private uploadDir(uploadId: string): string {
    const safeId = uploadId.replace(/[^A-Za-z0-9_-]/g, '');
    if (!safeId) throw new Error('Invalid multipart uploadId');
    return path.join(this.multipartDir, safeId);
  }

  async put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Blob | null,
    options?: R2PutOptions
  ): Promise<R2Object> {
    const binPath = this.objectBinPath(key);
    const metaPath = this.objectMetaPath(key);
    const tmpBin = `${binPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const tmpMeta = `${metaPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;

    const { size, etag } = await writeInputToFile(tmpBin, value);
    const meta: StoredMeta = {
      key,
      size,
      etag,
      httpMetadata: options?.httpMetadata,
      uploadedAt: new Date().toISOString(),
    };

    try {
      await fsp.writeFile(tmpMeta, JSON.stringify(meta), 'utf8');
      await fsp.rename(tmpBin, binPath);
      await fsp.rename(tmpMeta, metaPath);
      return makeR2Object(meta);
    } catch (err) {
      await safeUnlink(tmpBin, 2);
      await safeUnlink(tmpMeta, 2);
      throw err;
    }
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const binPath = this.objectBinPath(key);
    const metaPath = this.objectMetaPath(key);

    let stat: fs.Stats;
    try {
      stat = await fsp.stat(binPath);
    } catch (err: any) {
      if (err?.code === 'ENOENT') return null;
      throw err;
    }

    let meta: StoredMeta;
    try {
      meta = JSON.parse(await fsp.readFile(metaPath, 'utf8')) as StoredMeta;
    } catch {
      meta = {
        key,
        size: stat.size,
        etag: `${stat.size}-${Math.floor(stat.mtimeMs)}`,
        uploadedAt: stat.mtime.toISOString(),
      };
    }

    const base = makeR2Object(meta);
    let cachedBody: ReadableStream<Uint8Array> | null = null;

    return {
      ...base,
      get body(): ReadableStream<Uint8Array> {
        if (!cachedBody) {
          const nodeStream = fs.createReadStream(binPath);
          cachedBody = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
        }
        return cachedBody;
      },
      async arrayBuffer(): Promise<ArrayBuffer> {
        const buf = await fsp.readFile(binPath);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      },
    };
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    await Promise.all(
      list.map(async (k) => {
        if (!k) return;
        await safeUnlink(this.objectBinPath(k));
        await safeUnlink(this.objectMetaPath(k));
      })
    );
  }

  async list(options?: R2ListOptions): Promise<R2Objects> {
    const prefix = options?.prefix ?? '';
    const limit = Math.max(1, Math.min(options?.limit ?? 1000, 1000));
    const cursor = options?.cursor;

    const entries = await fsp.readdir(this.objectsDir);
    const metaFiles = entries.filter((f) => f.endsWith('.meta.json'));

    const allObjects: R2Object[] = [];
    for (const file of metaFiles) {
      try {
        const raw = await fsp.readFile(path.join(this.objectsDir, file), 'utf8');
        const meta = JSON.parse(raw) as StoredMeta;
        if (prefix && !meta.key.startsWith(prefix)) continue;
        allObjects.push(makeR2Object(meta));
      } catch {
        // skip unreadable or mid-delete metadata
      }
    }

    allObjects.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    const filtered = cursor ? allObjects.filter((o) => o.key > cursor) : allObjects;
    const truncated = filtered.length > limit;
    const objects = truncated ? filtered.slice(0, limit) : filtered;

    return {
      objects,
      truncated,
      cursor: truncated && objects.length > 0 ? objects[objects.length - 1].key : undefined,
    };
  }

  async createMultipartUpload(key: string, options?: R2PutOptions): Promise<R2MultipartUpload> {
    const uploadId = crypto.randomUUID().replace(/-/g, '');
    const dir = this.uploadDir(uploadId);
    await fsp.mkdir(dir, { recursive: true });

    const meta: MultipartMeta = {
      key,
      uploadId,
      httpMetadata: options?.httpMetadata,
      createdAt: new Date().toISOString(),
    };
    await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta), 'utf8');
    return this.resumeMultipartUpload(key, uploadId);
  }

  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload {
    const dir = this.uploadDir(uploadId);
    const binPath = this.objectBinPath(key);
    const metaPath = this.objectMetaPath(key);

    return {
      key,
      uploadId,
      uploadPart: async (partNumber, value): Promise<R2UploadedPart> => {
        if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
          throw new Error(`Invalid partNumber: ${partNumber}`);
        }
        try {
          await fsp.access(path.join(dir, 'meta.json'));
        } catch {
          throw new Error('Multipart upload not found or aborted');
        }

        const partPath = path.join(dir, `part-${String(partNumber).padStart(5, '0')}`);
        const tmpPath = `${partPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        const { etag } = await writeInputToFile(tmpPath, value);
        await fsp.rename(tmpPath, partPath);
        return { partNumber, etag };
      },

      abort: async (): Promise<void> => {
        await fsp.rm(dir, { recursive: true, force: true });
      },

      complete: async (uploadedParts: R2UploadedPart[]): Promise<R2Object> => {
        let mpMeta: MultipartMeta;
        try {
          mpMeta = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8')) as MultipartMeta;
        } catch {
          throw new Error('Multipart upload not found');
        }

        const sorted = [...uploadedParts].sort((a, b) => a.partNumber - b.partNumber);
        const tmpBin = `${binPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
        const tmpMeta = `${metaPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
        const combinedHash = crypto.createHash('md5');
        let totalSize = 0;

        const out = fs.createWriteStream(tmpBin);

        try {
          for (const part of sorted) {
            const partPath = path.join(dir, `part-${String(part.partNumber).padStart(5, '0')}`);
            const stat = await fsp.stat(partPath);
            totalSize += stat.size;
            combinedHash.update(part.etag);

            await new Promise<void>((resolve, reject) => {
              const inp = fs.createReadStream(partPath);
              inp.on('error', reject);
              out.once('error', reject);
              inp.on('end', () => {
                out.off('error', reject);
                resolve();
              });
              inp.pipe(out, { end: false });
            });
          }

          await new Promise<void>((resolve, reject) => {
            out.once('error', reject);
            out.end(() => resolve());
          });

          const etag = `${combinedHash.digest('hex')}-${sorted.length}`;
          const finalMeta: StoredMeta = {
            key,
            size: totalSize,
            etag,
            httpMetadata: mpMeta.httpMetadata,
            uploadedAt: new Date().toISOString(),
          };

          await fsp.writeFile(tmpMeta, JSON.stringify(finalMeta), 'utf8');
          await fsp.rename(tmpBin, binPath);
          await fsp.rename(tmpMeta, metaPath);
          await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});

          return makeR2Object(finalMeta);
        } catch (err) {
          out.destroy();
          await safeUnlink(tmpBin, 2);
          await safeUnlink(tmpMeta, 2);
          throw err;
        }
      },
    };
  }
}
