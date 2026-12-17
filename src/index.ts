import { Hono } from 'hono';
import { createSession } from './lib/sessions';
import { Env, Variables } from './types';
import { isMissingTableError } from './db/schema';

// Import APIs
import authApi from './api/auth';
import configApi from './api/config';
import filesApi from './api/files';
import foldersApi from './api/folders';
import sharesApi from './api/shares';
import toolsApi from './api/tools';
import pasteApi from './api/paste';
import htmlTemplatesApi from './api/htmlTemplates';
import cliUploadRoutes from './routes/cliUpload';
import githubWebhookRoutes from './routes/githubWebhook';
import { cleanupStaleFileUploads } from './lib/fileUploads';
import { cleanupStaleCliUploads } from './lib/cliUploads';
import { runScheduledGitHubSync } from './lib/githubToolSync';
import { buildDownloadHeaders } from './routes/downloads';
import { getAuthenticatedUserId } from './middleware/auth';
import { getClientIp } from './lib/requestInfo';

const app = new Hono<{ Bindings: Env, Variables: Variables }>();

// Healthcheck endpoint for Docker, systemd, and reverse proxies
app.get('/healthz', (c) => c.json({
  status: 'ok',
  uptime: Math.floor(process.uptime()),
  mode: 'selfhosted',
}));

// Global error handler — turn D1's terse "no such table: pastes"
// message into an actionable hint so the frontend can point users to
// the "Apply / Repair Schema" button in Settings.
app.onError((err, c) => {
  const missing = isMissingTableError(err);
  if (missing) {
    return c.json({
      error: `Database table "${missing.missing}" is missing.`,
      hint: 'schema_missing',
      missing: missing.missing,
      fix: 'Open Settings → Database Schema → Apply / Repair Schema. Existing data is preserved.',
    }, 503);
  }
  console.error('Unhandled error:', err);
  return c.json({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
});

// Mount API routes
app.route('/api/auth', authApi);
app.route('/api/config', configApi);
app.route('/api/files', filesApi);
app.route('/api/folders', foldersApi);
app.route('/api/shares', sharesApi);
app.route('/api/tools', toolsApi);
app.route('/api/pastes', pasteApi);
app.route('/api/html-templates', htmlTemplatesApi);
app.route('/api/webhooks/github-tools', githubWebhookRoutes);

// Token-authenticated CLI upload ingest (/u/:token)
app.route('/u', cliUploadRoutes);

// Decrypting downloads are served by the Service Worker (public/dv-sw.js).
// Reaching the network here means the worker lost the job (e.g. it was
// restarted); ask the user to retry instead of returning ciphertext.
app.get('/__dvdl/*', (c) => c.html(
  '<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;background:#0a0a0c;color:#ddd;padding:2rem">Download session expired — go back and click download again.</body>',
  410
));

// Handle one-time links
app.get('/otl/:token', async (c) => {
  const token = c.req.param('token');
  const userId = await c.env.KV.get(`otl:${token}`);
  
  if (!userId) {
    return c.text('Invalid or expired link', 404);
  }

  // Create real session
  await createSession(c, userId, 'link');

  // Burn the token
  await c.env.KV.delete(`otl:${token}`);

  return c.redirect('/');
});

// Handle custom URL downloads & Share links
app.get('/*', async (c) => {
  const url = new URL(c.req.url);
  const path = url.pathname;

  // Root path -> Serve SPA
  if (path === '/') {
    return c.env.ASSETS.fetch(c.req.raw);
  }

  // Fetch config to check secret path
  const secretPathQuery = await c.env.DB.prepare("SELECT value FROM config WHERE key = 'secret_path'").first('value');
  const secretPath = secretPathQuery || '/dropvault-admin';

  if (path === secretPath) {
    // Return SPA which will handle login based on route
    return c.env.ASSETS.fetch(new Request(new URL('/', url.origin), c.req.raw));
  }

  // File names are user-controlled: escape for HTML, and for inline <script>
  // also neutralise "</script>" (JSON.stringify alone doesn't).
  const escHtml = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
  const jsStr = (v: unknown) => JSON.stringify(String(v ?? '')).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

  // Chunked encrypted files (cbc-hmac-v1): decrypted in the browser while
  // streaming to disk (public/js/decryptPage.js + Service Worker).
  const renderChunkedDecryptPage = (file: any) => {
    const meta = {
      name: file.name, size: file.size, chunk_size: file.chunk_size,
      enc_salt: file.enc_salt, enc_iterations: file.enc_iterations, enc_check: file.enc_check,
    };
    const metaJson = JSON.stringify(meta).replace(/</g, '\\u003c');
    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>Secure Download - ${escHtml(file.name)}</title>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <link rel="stylesheet" href="/css/style.css">
</head>
<body class="decrypt-page-body">
    <div class="decrypt-card">
        <div class="decrypt-icon">🔒</div>
        <h2>Secure Transfer</h2>
        <p class="decrypt-name"><strong>${escHtml(file.name)}</strong></p>
        <p class="decrypt-sub">This file is end-to-end encrypted. It is decrypted in your browser.</p>
        <div id="pwd-container" style="display:none;">
            <input type="password" id="pwd" class="form-input" placeholder="Enter decryption password" autocomplete="off">
        </div>
        <button id="dl-btn" class="btn btn-primary decrypt-btn">Decrypt & Download</button>
        <button id="dl-zip-btn" class="btn btn-secondary decrypt-btn">Download Offline Kit (ZIP)</button>
        <div id="status" class="decrypt-status"></div>
    </div>
    <script type="application/json" id="dv-meta">${metaJson}</script>
    <script type="module" src="/js/decryptPage.js"></script>
</body>
</html>`;
  };

  const renderDecryptPage = (file: any) => file.enc_format === 'cbc-hmac-v1' ? renderChunkedDecryptPage(file) : `<!DOCTYPE html>
<html>
<head>
    <title>Secure Download - ${escHtml(file.name)}</title>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
        body { background: #0a0a0c; color: white; font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
        .box { background: #1a1a24; padding: 2rem; border-radius: 12px; text-align: center; border: 1px solid #333; max-width: 400px; width: 90%; }
        .btn { background: #5a32fa; color: white; border: none; padding: 0.8rem 1.5rem; border-radius: 8px; cursor: pointer; font-size: 1rem; margin-top: 1rem; width: 100%; font-weight: bold; }
        .btn:hover { background: #6b45ff; }
        .btn:disabled { background: #333; cursor: not-allowed; }
        #pwd { background: #000; border: 1px solid #333; color: white; padding: 0.8rem; border-radius: 8px; margin-top: 1rem; width: 100%; box-sizing: border-box; }
        #status { margin-top: 1rem; color: #aaa; font-size: 0.9rem; }
    </style>
</head>
<body>
    <div class="box">
        <div style="font-size:3rem; margin-bottom:1rem;">🔒</div>
        <h2 style="margin:0 0 0.5rem 0;">Secure Transfer</h2>
        <p style="margin:0 0 1.5rem 0; color:#ccc; word-break: break-all;"><strong>${escHtml(file.name)}</strong></p>
        <p style="color:#888;font-size:0.85rem;margin-bottom:1rem;">This file is end-to-end encrypted.</p>
        <div id="pwd-container" style="display:none;">
            <input type="password" id="pwd" placeholder="Enter decryption password">
        </div>
        <button id="dl-btn" class="btn">Decrypt & Download</button>
        <button id="dl-zip-btn" class="btn" style="background:#333; margin-top:0.5rem; border:1px solid #555;">Download Offline Kit (ZIP)</button>
        <div id="status"></div>
    </div>
    <script type="module">
        import { decryptFile } from '/js/utils/crypto.js';
        import * as fflate from 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js';
        
        const btn = document.getElementById('dl-btn');
        const zipBtn = document.getElementById('dl-zip-btn');
        const status = document.getElementById('status');
        const pwdInput = document.getElementById('pwd');
        const pwdContainer = document.getElementById('pwd-container');

        const psScriptTemplate = \`param(
    [string]$InFile,
    [string]$OutFile,
    [Parameter(Mandatory=$true)][string]$Password
)

# $PSScriptRoot is empty inside param() defaults on Windows PowerShell 5.1.
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $InFile) { $InFile = Join-Path $here 'payload.enc' }
if (-not $OutFile) { $OutFile = Join-Path $here 'payload.decrypted' }

if (-not [System.IO.Path]::IsPathRooted($InFile)) { $InFile = Join-Path (Get-Location).Path $InFile }
if (-not [System.IO.Path]::IsPathRooted($OutFile)) { $OutFile = Join-Path (Get-Location).Path $OutFile }

if (-not (Test-Path $InFile)) { Write-Error "Could not find input file: $InFile"; exit }

$bytes = [IO.File]::ReadAllBytes($InFile)
if ($bytes.Length -lt 16) { Write-Error "Invalid file"; exit }
$iv = $bytes[0..15]
$ciphertext = $bytes[16..($bytes.Length-1)]

$salt = [byte[]]@(1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16)
$derive = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $salt, 100000, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
$key = $derive.GetBytes(32)

$aes = [System.Security.Cryptography.Aes]::Create()
$aes.Mode = [System.Security.Cryptography.CipherMode]::CBC
$aes.Padding = [System.Security.Cryptography.PaddingMode]::PKCS7
$aes.Key = $key
$aes.IV = $iv

$decryptor = $aes.CreateDecryptor()
$plain = $decryptor.TransformFinalBlock($ciphertext, 0, $ciphertext.Length)
[IO.File]::WriteAllBytes($OutFile, $plain)
Write-Host "Decrypted successfully to $OutFile"\`;

        let hashPwd = '';
        if (window.location.hash.length > 1) {
            hashPwd = decodeURIComponent(window.location.hash.substring(1));
        } else {
            pwdContainer.style.display = 'block';
        }

        const setStatus = (msg, color='#aaa') => {
            status.textContent = msg;
            status.style.color = color;
        };

        btn.addEventListener('click', async () => {
            const pwd = hashPwd || pwdInput.value;
            if (!pwd) { setStatus('Password required.', '#ff4444'); return; }
            
            btn.disabled = true; zipBtn.disabled = true;
            setStatus('Fetching encrypted file...');
            
            try {
                const url = new URL(window.location.href);
                url.searchParams.set('raw', '1');
                const res = await fetch(url.toString());
                if (!res.ok) throw new Error('Failed to fetch file');
                
                const blob = await res.blob();
                setStatus('Decrypting...');
                
                const decrypted = await decryptFile(blob, pwd);
                
                const dlUrl = URL.createObjectURL(decrypted);
                const a = document.createElement('a');
                a.href = dlUrl;
                a.download = ${jsStr(file.name)};
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                
                setStatus('Download complete!', '#00ff88');
                setTimeout(() => URL.revokeObjectURL(dlUrl), 10000);
            } catch (err) {
                console.error(err);
                setStatus('Decryption failed. Incorrect password?', '#ff4444');
            }
            btn.disabled = false; zipBtn.disabled = false;
        });

        zipBtn.addEventListener('click', async () => {
            btn.disabled = true; zipBtn.disabled = true;
            setStatus('Generating ZIP...');
            
            try {
                const url = new URL(window.location.href);
                url.searchParams.set('raw', '1');
                const res = await fetch(url.toString());
                if (!res.ok) throw new Error('Failed to fetch file');
                
                const buffer = new Uint8Array(await res.arrayBuffer());
                
                const zipData = {
                    'payload.enc': buffer,
                    'decrypt.ps1': fflate.strToU8(psScriptTemplate)
                };
                
                const zipped = fflate.zipSync(zipData);
                const blob = new Blob([zipped], { type: 'application/zip' });
                
                const dlUrl = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = dlUrl;
                a.download = ${jsStr(file.name + "_OfflineKit.zip")};
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                
                setStatus('ZIP Downloaded!', '#00ff88');
                setTimeout(() => URL.revokeObjectURL(dlUrl), 10000);
            } catch (err) {
                console.error(err);
                setStatus('Failed to generate ZIP.', '#ff4444');
            }
            btn.disabled = false; zipBtn.disabled = false;
        });
    </script>
</body>
</html>`;

  // Wrap a download stream so one-time files are deleted right after the
  // recipient finishes reading (or cancels), preventing premature unlink races.
  const wrapOneTimeStream = (body: ReadableStream<Uint8Array>, file: any) => {
    let burned = false;
    const burn = () => {
      if (burned) return;
      burned = true;
      const task = (async () => {
        const keysToDelete = [file.r2_key as string];
        if (file.facade_r2_key) keysToDelete.push(file.facade_r2_key as string);
        await c.env.DB.prepare("DELETE FROM files WHERE id = ?").bind(file.id).run();
        await Promise.all(keysToDelete.map(k => c.env.R2.delete(k)));
      })().catch(err => console.error(`Failed to burn one-time file ${file.id}:`, err));
      try {
        c.executionCtx.waitUntil(task);
      } catch {
        // standalone fetch without executionCtx
      }
    };

    const reader = body.getReader();
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            burn();
            return;
          }
          controller.enqueue(value);
        } catch (err) {
          controller.error(err);
          burn();
        }
      },
      async cancel(reason) {
        await reader.cancel(reason).catch(() => {});
        burn();
      },
    });
  };

  // Handle share tokens: /s/:token
  if (path.startsWith('/s/')) {
    const token = path.split('/')[2];
    const share = await c.env.DB.prepare(
      "SELECT * FROM shares WHERE token = ?"
    ).bind(token).first();

    if (!share) return c.text('Not Found', 404);

    if (share.expires_at && new Date(share.expires_at as string) < new Date()) {
      return c.text('Link Expired', 410);
    }

    const file = await c.env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(share.file_id).first();
    if (!file || !file.is_enabled) return c.text('Not Found', 404);

    const inlineView = c.req.query('view') === '1';
    if (inlineView && !await getAuthenticatedUserId(c)) {
      return c.text('Unauthorized', 401);
    }

    if (!file.is_html_package && file.is_encrypted && c.req.query('raw') !== '1') {
      return c.html(renderDecryptPage(file));
    }

    // Track download
    await c.env.DB.prepare(
      "INSERT INTO downloads (id, file_id, ip_address, user_agent) VALUES (?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), file.id, getClientIp(c), c.req.header('User-Agent') || 'unknown').run();

    // Serve from storage
    const object = await c.env.R2.get((file.facade_r2_key || file.r2_key) as string);
    if (!object) return c.text('Not Found', 404);

    const forceAttachment = c.req.query('download') === '1' || c.req.query('raw') === '1';
    const headers = buildDownloadHeaders(file, object, forceAttachment, inlineView);

    const body = !inlineView && file.is_one_time
      ? wrapOneTimeStream(object.body, file)
      : object.body;

    return new Response(body, { headers });
  }

  // Handle Custom URLs
  const file = await c.env.DB.prepare("SELECT * FROM files WHERE custom_url_path = ? AND is_enabled = 1").bind(path).first();
  
  if (file) {
    if (file.redirect_url) {
      return c.redirect(file.redirect_url as string, 302);
    }

    const inlineView = c.req.query('view') === '1';
    if (inlineView && !await getAuthenticatedUserId(c)) {
      return c.text('Unauthorized', 401);
    }

    if (!file.is_html_package && file.is_encrypted && c.req.query('raw') !== '1') {
      return c.html(renderDecryptPage(file));
    }

    // Track download
    await c.env.DB.prepare(
      "INSERT INTO downloads (id, file_id, ip_address, user_agent) VALUES (?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), file.id, getClientIp(c), c.req.header('User-Agent') || 'unknown').run();

    // Serve from storage
    const object = await c.env.R2.get((file.facade_r2_key || file.r2_key) as string);
    if (!object) return c.text('Not Found', 404);

    const forceAttachment = c.req.query('download') === '1' || c.req.query('raw') === '1';
    const headers = buildDownloadHeaders(file, object, forceAttachment, inlineView);

    const body = !inlineView && file.is_one_time
      ? wrapOneTimeStream(object.body, file)
      : object.body;

    return new Response(body, { headers });
  }

  // Fallback -> Serve static assets (js, css, etc)
  try {
    const assetRes = await c.env.ASSETS.fetch(c.req.raw);
    if (assetRes.status !== 404) {
      return assetRes;
    }
  } catch {
    // fall through to redirect_url or 404
  }

  // If not an asset, return redirect url if set, else 404
  const redirectUrl = await c.env.DB.prepare("SELECT value FROM config WHERE key = 'redirect_url'").first('value');
  if (redirectUrl && (redirectUrl as string).length > 0) {
    return c.redirect(redirectUrl as string, 302);
  }
  return c.text('Not Found', 404);
});

export async function runScheduledTasks(env: Env): Promise<void> {
  try {
    await cleanupStaleFileUploads(env);
  } catch (err) {
    console.error('Failed to clean up stale file uploads', err);
  }

  try {
    await cleanupStaleCliUploads(env);
  } catch (err) {
    console.error('Failed to clean up stale CLI uploads', err);
  }

  try {
    await runScheduledGitHubSync(env);
  } catch (err) {
    console.error('Failed to run scheduled GitHub tools sync', err);
  }

  const { results } = await env.DB.prepare(
    "SELECT id, r2_key, facade_r2_key FROM files WHERE expires_at IS NOT NULL AND expires_at < datetime('now')"
  ).all();

  for (const file of results) {
    const keysToDelete = [file.r2_key as string];
    if (file.facade_r2_key) keysToDelete.push(file.facade_r2_key as string);

    try {
      await Promise.all(keysToDelete.map(k => env.R2.delete(k)));
      await env.DB.prepare("DELETE FROM files WHERE id = ?").bind(file.id).run();
    } catch (err) {
      console.error(`Failed to delete expired file ${file.id}`, err);
    }
  }
}

export { app };

export default {
  fetch: app.fetch,
  scheduled: (_event: any, env: Env, _ctx: any) => runScheduledTasks(env),
};
