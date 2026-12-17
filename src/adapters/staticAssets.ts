import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { StaticFetcher } from '../types';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

export class StaticAssetsFetcher implements StaticFetcher {
  private readonly rootDir: string;

  constructor(publicDir: string) {
    this.rootDir = path.resolve(publicDir);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response('Bad Request', { status: 400 });
    }

    if (pathname === '/') {
      pathname = '/index.html';
    }

    const normalized = path.posix.normalize(pathname).replace(/^\/+/, '');
    const fullPath = path.resolve(this.rootDir, normalized);

    // Block path traversal outside publicDir
    if (fullPath !== this.rootDir && !fullPath.startsWith(this.rootDir + path.sep)) {
      return new Response('Forbidden', { status: 403 });
    }

    let stat: fs.Stats;
    try {
      stat = await fsp.stat(fullPath);
    } catch {
      return new Response('Not Found', { status: 404 });
    }

    if (!stat.isFile()) {
      return new Response('Not Found', { status: 404 });
    }

    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

    const headers = new Headers({
      'Content-Type': contentType,
      'Content-Length': String(stat.size),
      'ETag': etag,
      'Cache-Control': ext === '.html' || path.basename(fullPath) === 'dv-sw.js'
        ? 'no-cache'
        : 'public, max-age=300',
    });

    const ifNoneMatch = request.headers.get('if-none-match');
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new Response(null, { status: 304, headers });
    }

    if (request.method === 'HEAD') {
      return new Response(null, { status: 200, headers });
    }

    const stream = Readable.toWeb(fs.createReadStream(fullPath)) as unknown as ReadableStream<Uint8Array>;
    return new Response(stream, { status: 200, headers });
  }
}
