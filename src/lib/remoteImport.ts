// Direct URL-to-R2 remote file importer.
//
// Streams remote HTTP/HTTPS resources straight from a Cloudflare Worker into R2
// using single-put (<= 8 MiB) or R2 multipart upload (> 8 MiB), so Worker memory
// stays flat regardless of file size and works even without Content-Length.

import { Env, R2MultipartUpload, R2UploadedPart } from '../types';
import { ensureFileSchema } from '../db/fileSchema';
import { generateToken } from '../utils/crypto';
import { CHUNK_SIZE } from './fileUploads';

export const MAX_IMPORT_SIZE = 2 * 1024 ** 3; // 2 GiB safety cap
export const MAX_REDIRECTS = 10;
const MAX_URL_LENGTH = 2048;
const USER_AGENT = 'DropVault/1.0';

export class ImportError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface GitHubReleaseRef {
  owner: string;
  repo: string;
  tag: string | null;
}

export interface GitHubReleaseAsset {
  name: string;
  size: number;
  content_type: string;
  download_url: string;
}

export type InspectResult =
  | {
      kind: 'github_release';
      repo: string;
      tag: string;
      title: string;
      assets: GitHubReleaseAsset[];
    }
  | {
      kind: 'direct';
      url: string;
      rewritten: boolean;
      suggested_filename: string;
    };

export type ImportEvent =
  | { type: 'status'; stage: 'connecting' | 'downloading' | 'saving' }
  | { type: 'meta'; filename: string; size: number | null; mime_type: string; rewritten: boolean; final_url: string }
  | { type: 'progress'; loaded: number; total: number | null }
  | { type: 'done'; file: { id: string; name: string; size: number; mime_type: string; folder_id: string | null } }
  | { type: 'error'; error: string };

const EXT_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.tgz': 'application/gzip',
  '.tar': 'application/x-tar',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.msi': 'application/x-msdownload',
  '.dll': 'application/x-msdownload',
  '.deb': 'application/vnd.debian.binary-package',
  '.rpm': 'application/x-rpm',
  '.dmg': 'application/x-apple-diskimage',
  '.apk': 'application/vnd.android.package-archive',
  '.iso': 'application/x-iso9660-image',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.ts': 'text/typescript',
  '.py': 'text/x-python',
  '.sh': 'text/x-shellscript',
  '.ps1': 'application/x-powershell',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
};

function isBlockedIpv4(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0) return true;                           // 0.0.0.0/8
  if (a === 10) return true;                          // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true;  // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true;                         // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true;            // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true;   // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true;   // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true;   // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true;            // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true;  // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true;   // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true;                          // multicast & reserved
  return false;
}

function isBlockedIpv6(rawHost: string): boolean {
  const host = rawHost.toLowerCase();
  if (host === '::' || host === '::1') return true;
  if (/^(?:0+:){7}0*1?$/.test(host)) return true;

  // IPv4-mapped IPv6 in dotted form: ::ffff:127.0.0.1
  const mappedDotted = host.match(/^(?:0+:){0,5}ffff:(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (mappedDotted) {
    return isBlockedIpv4(
      Number(mappedDotted[1]),
      Number(mappedDotted[2]),
      Number(mappedDotted[3]),
      Number(mappedDotted[4]),
    );
  }

  // IPv4-mapped IPv6 in normalized hex form: ::ffff:7f00:1 (WHATWG URL output)
  const mappedHex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isBlockedIpv4((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
  }

  // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  const firstGroup = host.split(':')[0] || '';
  if (/^f[cd][0-9a-f]{2}$/.test(firstGroup)) return true;
  if (/^fe[89ab][0-9a-f]$/.test(firstGroup)) return true;
  if (/^ff[0-9a-f]{2}$/.test(firstGroup)) return true;

  return false;
}

export function validateExternalUrl(raw: unknown): URL {
  if (typeof raw !== 'string') {
    throw new ImportError(400, 'Download URL is required');
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) {
    throw new ImportError(400, 'Please enter a valid HTTP or HTTPS URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ImportError(400, 'Invalid URL format');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ImportError(400, 'Only http:// and https:// URLs are supported');
  }

  if (parsed.username || parsed.password) {
    throw new ImportError(400, 'URLs with embedded credentials are not supported');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host) {
    throw new ImportError(400, 'URL must include a hostname');
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    throw new ImportError(400, 'Private or loopback addresses are not allowed');
  }

  // IPv6 hostnames in WHATWG URL are bracketed: [::1]
  if (host.startsWith('[') && host.endsWith(']')) {
    const ipv6 = host.slice(1, -1);
    if (isBlockedIpv6(ipv6)) {
      throw new ImportError(400, 'Private or loopback IPv6 addresses are not allowed');
    }
    return parsed;
  }

  // Dotted IPv4 (WHATWG URL normalizes hex/octal/integer IPv4 into dotted quad)
  const ipv4Match = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    if (isBlockedIpv4(
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4]),
    )) {
      throw new ImportError(400, 'Private or loopback IP addresses are not allowed');
    }
    return parsed;
  }

  // Require at least one dot for non-IP hostnames to block bare intranet hostnames
  if (!host.includes('.')) {
    throw new ImportError(400, 'URL must use a public domain name');
  }

  return parsed;
}

export function parseGitHubReleaseUrl(url: URL): GitHubReleaseRef | null {
  const host = url.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;

  const tagMatch = url.pathname.match(/^\/([^/]+)\/([^/]+)\/releases\/tag\/([^/]+)\/?$/);
  if (tagMatch) {
    return {
      owner: tagMatch[1],
      repo: tagMatch[2],
      tag: decodeURIComponent(tagMatch[3]),
    };
  }

  const latestMatch = url.pathname.match(/^\/([^/]+)\/([^/]+)\/releases(?:\/latest)?\/?$/);
  if (latestMatch) {
    return {
      owner: latestMatch[1],
      repo: latestMatch[2],
      tag: null,
    };
  }

  return null;
}

export function rewriteGitHubBlobUrl(url: URL): { url: URL; rewritten: boolean } {
  const host = url.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    return { url, rewritten: false };
  }

  const blobMatch = url.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/);
  if (!blobMatch) {
    return { url, rewritten: false };
  }

  const rawUrl = new URL(`https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}/${blobMatch[4]}`);
  return { url: rawUrl, rewritten: true };
}

export function sanitizeFilename(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return cleaned.slice(0, 255);
}

export function parseContentDispositionFilename(header: string | null): string {
  if (!header) return '';

  // RFC 5987 filename*=UTF-8''encoded
  const extMatch = header.match(/filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;\r\n]+)/i);
  if (extMatch && extMatch[1]) {
    try {
      const decoded = decodeURIComponent(extMatch[1].trim().replace(/^["']|["']$/g, ''));
      const safe = sanitizeFilename(decoded);
      if (safe) return safe;
    } catch {
      // fall through
    }
  }

  // Standard filename="foo.zip" or filename=foo.zip
  const stdMatch = header.match(/filename\s*=\s*"([^"]+)"/i) || header.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (stdMatch && stdMatch[1]) {
    const safe = sanitizeFilename(stdMatch[1].trim().replace(/^["']|["']$/g, ''));
    if (safe) return safe;
  }

  return '';
}

export function extractFilenameFromUrl(url: URL): string {
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return '';
  const last = segments[segments.length - 1];
  try {
    return sanitizeFilename(decodeURIComponent(last));
  } catch {
    return sanitizeFilename(last);
  }
}

export function resolveMimeType(headerValue: string | null, filename: string): string {
  const cleanHeader = (headerValue || '').split(';')[0].trim().toLowerCase();
  if (cleanHeader && cleanHeader !== 'application/octet-stream' && cleanHeader !== 'binary/octet-stream') {
    return cleanHeader.slice(0, 255);
  }
  const dot = filename.lastIndexOf('.');
  if (dot !== -1) {
    const ext = filename.slice(dot).toLowerCase();
    if (EXT_MIME_MAP[ext]) return EXT_MIME_MAP[ext];
  }
  return cleanHeader || 'application/octet-stream';
}

export async function inspectRemoteUrl(rawUrl: unknown, signal?: AbortSignal): Promise<InspectResult> {
  const validated = validateExternalUrl(rawUrl);

  const releaseRef = parseGitHubReleaseUrl(validated);
  if (releaseRef) {
    const apiUrl = releaseRef.tag
      ? `https://api.github.com/repos/${encodeURIComponent(releaseRef.owner)}/${encodeURIComponent(releaseRef.repo)}/releases/tags/${encodeURIComponent(releaseRef.tag)}`
      : `https://api.github.com/repos/${encodeURIComponent(releaseRef.owner)}/${encodeURIComponent(releaseRef.repo)}/releases/latest`;

    const res = await fetch(apiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': USER_AGENT,
      },
      signal,
    });

    if (res.status === 404) {
      throw new ImportError(404, `GitHub release not found for ${releaseRef.owner}/${releaseRef.repo}`);
    }
    if (!res.ok) {
      throw new ImportError(502, `GitHub API returned ${res.status} ${res.statusText}`);
    }

    const data: any = await res.json();
    const assets: GitHubReleaseAsset[] = Array.isArray(data?.assets)
      ? data.assets
          .filter((a: any) => typeof a?.browser_download_url === 'string' && a.browser_download_url)
          .map((a: any) => ({
            name: String(a.name || 'asset'),
            size: Number(a.size || 0),
            content_type: String(a.content_type || 'application/octet-stream'),
            download_url: String(a.browser_download_url),
          }))
      : [];

    return {
      kind: 'github_release',
      repo: `${releaseRef.owner}/${releaseRef.repo}`,
      tag: String(data?.tag_name || releaseRef.tag || 'latest'),
      title: String(data?.name || data?.tag_name || 'Release'),
      assets,
    };
  }

  const { url: targetUrl, rewritten } = rewriteGitHubBlobUrl(validated);
  return {
    kind: 'direct',
    url: targetUrl.toString(),
    rewritten,
    suggested_filename: extractFilenameFromUrl(targetUrl),
  };
}

async function fetchWithSafeRedirects(initialUrl: URL, signal?: AbortSignal): Promise<{ response: Response; finalUrl: URL }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    validateExternalUrl(currentUrl.toString());

    const res = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: '*/*',
      },
      signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new ImportError(502, `Remote server returned redirect (${res.status}) without Location header`);
      }
      // Drain/cancel redirect body so Workers don't retain the connection.
      await res.body?.cancel().catch(() => {});

      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        throw new ImportError(502, 'Remote server returned an invalid redirect URL');
      }
      currentUrl = nextUrl;
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new ImportError(502, 'Too many redirects while fetching URL');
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

export async function validateImportRequest(env: Env, body: any) {
  await ensureFileSchema(env);
  const validated = validateExternalUrl(body?.url);

  if (parseGitHubReleaseUrl(validated)) {
    throw new ImportError(400, 'This is a GitHub release page — select a release asset to import');
  }

  const { url: targetUrl, rewritten } = rewriteGitHubBlobUrl(validated);

  const customFilename = typeof body?.filename === 'string' ? sanitizeFilename(body.filename) : '';
  const folderId = typeof body?.folder_id === 'string' && body.folder_id.trim() ? body.folder_id.trim() : null;

  if (folderId) {
    const folder = await env.DB.prepare('SELECT id FROM folders WHERE id = ?').bind(folderId).first();
    if (!folder) {
      throw new ImportError(400, 'Target folder not found');
    }
  }

  return { targetUrl, rewritten, customFilename, folderId };
}

export async function streamRemoteImport(
  env: Env,
  params: { targetUrl: URL; rewritten: boolean; customFilename: string; folderId: string | null },
  emit: (event: ImportEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { targetUrl, rewritten, customFilename, folderId } = params;
  emit({ type: 'status', stage: 'connecting' });

  const { response, finalUrl } = await fetchWithSafeRedirects(targetUrl, signal);

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ImportError(502, `Remote server returned ${response.status} ${response.statusText || 'Error'}`);
  }

  const rawContentLength = response.headers.get('content-length');
  const parsedLength = rawContentLength && /^\d+$/.test(rawContentLength.trim())
    ? Number(rawContentLength.trim())
    : null;
  const knownTotal = parsedLength !== null && Number.isSafeInteger(parsedLength) ? parsedLength : null;

  if (knownTotal !== null && knownTotal > MAX_IMPORT_SIZE) {
    await response.body?.cancel().catch(() => {});
    throw new ImportError(413, `File exceeds maximum import size (${Math.round(MAX_IMPORT_SIZE / (1024 ** 3))} GiB)`);
  }

  const detectedFilename =
    customFilename ||
    parseContentDispositionFilename(response.headers.get('content-disposition')) ||
    extractFilenameFromUrl(finalUrl) ||
    extractFilenameFromUrl(targetUrl) ||
    'download';

  const mimeType = resolveMimeType(response.headers.get('content-type'), detectedFilename);

  emit({
    type: 'meta',
    filename: detectedFilename,
    size: knownTotal,
    mime_type: mimeType,
    rewritten,
    final_url: finalUrl.toString(),
  });
  emit({ type: 'status', stage: 'downloading' });

  const id = generateToken();
  const r2Key = `file_${id}`;
  let multipart: R2MultipartUpload | null = null;
  let storedInR2 = false;
  const uploadedParts: R2UploadedPart[] = [];
  let partNumber = 1;
  let chunks: Uint8Array[] = [];
  let bufferedBytes = 0;
  let totalReceived = 0;
  let lastProgressAt = 0;

  const reader = response.body?.getReader();

  try {
    if (reader) {
      while (true) {
        if (signal?.aborted) {
          throw new ImportError(499, 'Import cancelled');
        }

        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        totalReceived += value.byteLength;
        if (totalReceived > MAX_IMPORT_SIZE) {
          throw new ImportError(413, `File exceeds maximum import size (${Math.round(MAX_IMPORT_SIZE / (1024 ** 3))} GiB)`);
        }

        chunks.push(value);
        bufferedBytes += value.byteLength;

        // Strictly > CHUNK_SIZE ensures:
        // - Files <= 8 MiB use a single R2.put
        // - Non-final multipart parts are always exactly 8 MiB (>= 5 MiB R2 min)
        // - Final multipart part is always 1..8 MiB
        while (bufferedBytes > CHUNK_SIZE) {
          const split = takeExactBytes(chunks, CHUNK_SIZE);
          chunks = split.remaining;
          bufferedBytes = split.remainingBytes;

          if (!multipart) {
            multipart = await env.R2.createMultipartUpload(r2Key, {
              httpMetadata: { contentType: mimeType },
            });
          }
          const uploaded = await multipart.uploadPart(partNumber, split.part);
          uploadedParts.push({ partNumber: uploaded.partNumber, etag: uploaded.etag });
          partNumber++;
        }

        const now = Date.now();
        if (now - lastProgressAt >= 200) {
          lastProgressAt = now;
          emit({
            type: 'progress',
            loaded: totalReceived,
            total: knownTotal !== null && totalReceived <= knownTotal ? knownTotal : null,
          });
        }
      }
    }

    emit({
      type: 'progress',
      loaded: totalReceived,
      total: knownTotal !== null && totalReceived <= knownTotal ? knownTotal : totalReceived,
    });
    emit({ type: 'status', stage: 'saving' });

    if (multipart) {
      if (bufferedBytes > 0) {
        const finalPart = concatBytes(chunks, bufferedBytes);
        const uploaded = await multipart.uploadPart(partNumber, finalPart);
        uploadedParts.push({ partNumber: uploaded.partNumber, etag: uploaded.etag });
      }
      await multipart.complete(uploadedParts);
      multipart = null; // completed; do not abort on subsequent errors
      storedInR2 = true;
    } else {
      const fullBody = concatBytes(chunks, bufferedBytes);
      await env.R2.put(r2Key, fullBody, {
        httpMetadata: { contentType: mimeType },
      });
      storedInR2 = true;
    }

    await env.DB.prepare(
      `INSERT INTO files (id, name, folder_id, size, mime_type, r2_key, is_enabled, is_encrypted, is_temp, is_one_time, expires_at, is_html_package, pkg_meta, is_tool)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, 0, NULL, 0, NULL, 0)`
    ).bind(id, detectedFilename, folderId, totalReceived, mimeType, r2Key).run();

    emit({
      type: 'done',
      file: {
        id,
        name: detectedFilename,
        size: totalReceived,
        mime_type: mimeType,
        folder_id: folderId,
      },
    });
  } catch (err) {
    if (reader) {
      await reader.cancel().catch(() => {});
    }
    if (multipart) {
      await multipart.abort().catch(() => {});
    } else if (storedInR2) {
      await env.R2.delete(r2Key).catch(() => {});
    }
    throw err;
  }
}
