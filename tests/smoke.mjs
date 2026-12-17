import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverEntry = path.join(rootDir, 'dist', 'server.mjs');
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dropvault-selfhosted-test-'));
const PORT = 34567;
const BASE = `http://127.0.0.1:${PORT}`;

// Compute test decoy unlock digest for sequence ['R0C0', 'R1C1', 'R2C2']
async function computeDecoyDigest(seq) {
  const salt = new TextEncoder().encode('iis-10.0.14393-telemetry');
  const key = await crypto.webcrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(seq.join(':')),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.webcrypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  ingest(res) {
    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (!value || /max-age=0/i.test(raw)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }
  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

async function req(jar, pathname, init = {}) {
  const headers = new Headers(init.headers || {});
  const cookieHeader = jar?.header();
  if (cookieHeader) headers.set('Cookie', cookieHeader);
  const res = await fetch(`${BASE}${pathname}`, {
    redirect: 'manual',
    ...init,
    headers,
  });
  jar?.ingest(res);
  return res;
}

function startServer() {
  const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', serverEntry], {
    cwd: rootDir,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DATA_DIR: tempDataDir,
      PUBLIC_DIR: path.join(rootDir, 'public'),
      TRUST_PROXY: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write(d));
  return child;
}

async function waitHealthy() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/healthz`);
      if (r.ok) return await r.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server failed to become healthy');
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

const TEST_SEQ = ['R0C0', 'R1C1', 'R2C2'];
const ROTATED_SEQ = ['R3C2', 'R2C6_5', 'R0C3'];
let child = null;

try {
  child = startServer();
  const health = await waitHealthy();
  assert.equal(health.status, 'ok');
  assert.equal(health.mode, 'selfhosted');
  console.log('✓ 1. /healthz OK');

  // 2. Static assets including spaced directory name & Service Worker
  const indexRes = await fetch(`${BASE}/`);
  assert.equal(indexRes.status, 200);
  const iisImgRes = await fetch(`${BASE}/IIS%20Windows%20Server_files/iisstart.png`);
  assert.equal(iisImgRes.status, 200);
  assert.equal(iisImgRes.headers.get('content-type'), 'image/png');
  const swRes = await fetch(`${BASE}/dv-sw.js`);
  assert.equal(swRes.status, 200);
  console.log('✓ 2. Static assets & Service Worker served properly');

  // 3. Fresh install bypasses decoy so admin goes straight to first-run setup + pattern picker
  const jar = new CookieJar();
  let r = await req(jar, '/api/auth/decoy');
  assert.deepEqual(await r.json(), { unlocked: true, setupRequired: true });
  r = await req(jar, '/api/auth/status');
  assert.deepEqual(await r.json(), { setupRequired: true });

  // Setup must reject missing decoySequence
  r = await req(jar, '/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'SuperSecretPassword123!' }),
  });
  assert.equal(r.status, 400);

  // Setup with admin account + chosen 3-tile decoy pattern logs in immediately
  r = await req(jar, '/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.42', 'User-Agent': 'SmokeTest/1.0' },
    body: JSON.stringify({ username: 'admin', password: 'SuperSecretPassword123!', decoySequence: TEST_SEQ }),
  });
  assert.equal(r.status, 200);

  // Now that setup is complete, a fresh visitor MUST hit the decoy gate
  const visitorJar = new CookieJar();
  r = await req(visitorJar, '/api/auth/decoy');
  assert.deepEqual(await r.json(), { unlocked: false });
  r = await req(visitorJar, '/api/auth/status');
  assert.equal(r.status, 404);

  // Wrong pattern must fail
  r = await req(visitorJar, '/api/auth/decoy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.99' },
    body: JSON.stringify({ sequence: ['R0C2', 'R0C3', 'R3C3'] }),
  });
  assert.equal(r.status, 404);

  // Chosen per-instance pattern must unlock
  r = await req(visitorJar, '/api/auth/decoy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.99' },
    body: JSON.stringify({ sequence: TEST_SEQ }),
  });
  assert.equal(r.status, 200);
  r = await req(visitorJar, '/api/auth/decoy');
  assert.deepEqual(await r.json(), { unlocked: true });
  console.log('✓ 3. Zero-decoy first-run setup & per-instance IIS decoy pattern verified');

  // 4. Verify session from setup, pattern rotation, active sessions, OTL
  r = await req(jar, '/api/auth/me');
  const me = await r.json();
  assert.equal(me.authenticated, true);

  // Rotate decoy pattern in Settings
  r = await req(jar, '/api/auth/decoy-pattern', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword: 'SuperSecretPassword123!', decoySequence: ROTATED_SEQ }),
  });
  assert.equal(r.status, 200);

  const rotatedVisitor = new CookieJar();
  r = await req(rotatedVisitor, '/api/auth/decoy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.88' },
    body: JSON.stringify({ sequence: TEST_SEQ }),
  });
  assert.equal(r.status, 404);
  r = await req(rotatedVisitor, '/api/auth/decoy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.88' },
    body: JSON.stringify({ sequence: ROTATED_SEQ }),
  });
  assert.equal(r.status, 200);

  r = await req(jar, '/api/auth/sessions');
  const sessions = (await r.json()).sessions;
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].ip, '203.0.113.42');
  assert.equal(sessions[0].current, true);

  // One-Time Link
  r = await req(jar, '/api/config/one-time-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttlHours: 1 }),
  });
  const otl = await r.json();
  assert.ok(otl.url.startsWith('/otl/'));
  const otlJar = new CookieJar();
  r = await req(otlJar, otl.url);
  assert.equal(r.status, 302);
  r = await req(otlJar, '/api/auth/me');
  assert.equal((await r.json()).authenticated, true);
  // Second use must fail (burned)
  r = await fetch(`${BASE}${otl.url}`, { redirect: 'manual' });
  assert.equal(r.status, 404);
  console.log('✓ 4. Auth setup, login, sessions, and OTL verified');

  // 5. Schema status & repair
  r = await req(jar, '/api/config/schema-status');
  const schemaStatus = await r.json();
  assert.equal(schemaStatus.ok, true);
  assert.equal(schemaStatus.missing.length, 0);
  r = await req(jar, '/api/config/apply-schema', { method: 'POST' });
  assert.equal((await r.json()).success, true);
  console.log('✓ 5. Database schema health & idempotent repair verified');

  // 6. Folders CRUD
  r = await req(jar, '/api/folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Engagements' }),
  });
  const folder = await r.json();
  assert.equal(folder.success, true);

  // 7. Regular file upload, content fetch, stats
  const form = new FormData();
  form.append('file', new Blob(['hello selfhosted dropvault!'], { type: 'text/plain' }), 'hello.txt');
  form.append('folder_id', folder.id);
  r = await req(jar, '/api/files', { method: 'POST', body: form });
  const uploaded = await r.json();
  assert.equal(uploaded.success, true);

  r = await req(jar, `/api/files/${uploaded.id}/content`);
  assert.equal(await r.text(), 'hello selfhosted dropvault!');

  r = await req(jar, '/api/files/stats');
  const stats = await r.json();
  assert.equal(stats.fileCount, 1);
  assert.ok(stats.quotaBytes > 0);
  console.log('✓ 6-7. Folders, regular upload, download & real disk quota stats verified');

  // 8. Chunked multipart upload (tests FixedLengthStream + FsR2Bucket multipart)
  const chunkPayload = crypto.randomBytes(256 * 1024); // 256 KiB single-part chunked upload
  r = await req(jar, '/api/files/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'chunked.bin',
      size: chunkPayload.byteLength,
      chunk_size: 8 * 1024 * 1024,
      mime_type: 'application/octet-stream',
      is_encrypted: false,
    }),
  });
  const up = await r.json();
  assert.equal(up.part_count, 1);

  r = await req(jar, `/api/files/uploads/${up.upload_id}/parts/1`, {
    method: 'PUT',
    headers: { 'Content-Length': String(chunkPayload.byteLength) },
    body: chunkPayload,
  });
  const partRes = await r.json();
  assert.equal(partRes.part_number, 1);

  r = await req(jar, `/api/files/uploads/${up.upload_id}/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parts: [partRes] }),
  });
  const compRes = await r.json();
  assert.equal(compRes.success, true);

  r = await req(jar, `/api/files/${compRes.id}/content`);
  const downloadedChunk = Buffer.from(await r.arrayBuffer());
  assert.equal(Buffer.compare(downloadedChunk, chunkPayload), 0);
  console.log('✓ 8. Chunked multipart upload & FixedLengthStream byte-for-byte verified');

  // 9. Custom URL + Share link + One-Time Burn link
  r = await req(jar, `/api/files/${uploaded.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ custom_url_path: '/hello-custom.txt' }),
  });
  assert.equal(r.status, 200);
  r = await fetch(`${BASE}/hello-custom.txt`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'hello selfhosted dropvault!');

  r = await req(jar, '/api/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: uploaded.id }),
  });
  const share = await r.json();
  r = await fetch(`${BASE}/s/${share.token}`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'hello selfhosted dropvault!');

  // One-time burn file
  const burnForm = new FormData();
  burnForm.append('file', new Blob(['burn-after-reading-secret'], { type: 'text/plain' }), 'burn.txt');
  burnForm.append('is_temp', 'true');
  burnForm.append('is_one_time', 'true');
  r = await req(jar, '/api/files', { method: 'POST', body: burnForm });
  const burnFile = await r.json();
  r = await req(jar, '/api/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: burnFile.id }),
  });
  const burnShare = await r.json();

  r = await fetch(`${BASE}/s/${burnShare.token}`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'burn-after-reading-secret');
  await new Promise((res) => setTimeout(res, 200));
  r = await fetch(`${BASE}/s/${burnShare.token}`);
  assert.equal(r.status, 404);
  console.log('✓ 9. Custom URL, Share links, and One-Time Burn link verified');

  // 10. CLI Upload placement (direct + chunked)
  r = await req(jar, '/api/files/cli-uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ local_path: '/tmp/loot.txt', name: 'loot.txt' }),
  });
  assert.equal(r.status, 201);
  const cliSlot = (await r.json()).upload;
  r = await fetch(`${BASE}/u/${cliSlot.token}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'text/plain' },
    body: 'cli-uploaded-payload',
  });
  const cliDone = await r.json();
  assert.equal(cliDone.ok, true);
  r = await req(jar, `/api/files/${cliDone.id}/content`);
  assert.equal(await r.text(), 'cli-uploaded-payload');
  console.log('✓ 10. CLI Upload placement & /u/:token streaming ingest verified');

  // 11. Pastebin + HTML Templates + Password ZIP + Search
  r = await req(jar, '/api/pastes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notes', content: 'echo pwned' }),
  });
  const paste = await r.json();
  assert.equal(paste.success, true);

  r = await req(jar, '/api/html-templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Invoice', content: '<html><body>Test</body></html>' }),
  });
  assert.equal(r.status, 201);

  r = await req(jar, `/api/files/${uploaded.id}/zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'infected' }),
  });
  assert.equal(r.status, 200);
  const zipBytes = new Uint8Array(await r.arrayBuffer());
  assert.equal(zipBytes[0], 0x50); // 'P'
  assert.equal(zipBytes[1], 0x4b); // 'K'

  r = await req(jar, '/api/files/search/hello');
  const search = await r.json();
  assert.ok(search.files.some((f) => f.id === uploaded.id));
  console.log('✓ 11. Pastebin, HTML Templates, Password ZIP, and Global Search verified');

  // 12. Fallback redirect_url
  r = await req(jar, '/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_url: 'https://example.com/fallback' }),
  });
  assert.equal(r.status, 200);
  r = await fetch(`${BASE}/does-not-exist-anywhere`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), 'https://example.com/fallback');
  console.log('✓ 12. Fallback redirect_url verified');

  // 13. Persistence across full server restart
  await stopServer(child);
  child = startServer();
  await waitHealthy();

  r = await req(jar, '/api/auth/me');
  assert.equal((await r.json()).authenticated, true);
  r = await req(jar, `/api/files/${uploaded.id}/content`);
  assert.equal(await r.text(), 'hello selfhosted dropvault!');
  console.log('✓ 13. Session & file persistence across server restart verified');

  console.log('\nALL 13 SELF-HOSTED SMOKE TESTS PASSED!');
} finally {
  await stopServer(child);
  fs.rmSync(tempDataDir, { recursive: true, force: true });
}
