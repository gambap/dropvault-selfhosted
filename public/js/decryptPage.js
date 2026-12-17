// Share-link page for chunked encrypted files (cbc-hmac-v1). The password
// can come from the URL fragment (never sent to the server) or be typed.

import { openFileEncryption } from './utils/fileCrypto.js';
import { downloadDecrypted, prepareFileDownloads } from './utils/fileTransfer.js';
import * as fflate from 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js';

const meta = JSON.parse(document.getElementById('dv-meta').textContent);
const btn = document.getElementById('dl-btn');
const zipBtn = document.getElementById('dl-zip-btn');
const status = document.getElementById('status');
const pwdInput = document.getElementById('pwd');
const pwdContainer = document.getElementById('pwd-container');

const hashPwd = location.hash.length > 1 ? decodeURIComponent(location.hash.substring(1)) : '';
if (!hashPwd) pwdContainer.style.display = 'block';
prepareFileDownloads();

const setStatus = (msg, kind = '') => { status.textContent = msg; status.dataset.kind = kind; };
const rawUrl = () => { const u = new URL(location.href); u.hash = ''; u.searchParams.set('raw', '1'); return u.toString(); };

btn.addEventListener('click', async () => {
    const pwd = hashPwd || pwdInput.value;
    if (!pwd) return setStatus('Password required.', 'error');
    btn.disabled = true; zipBtn.disabled = true;
    try {
        setStatus('Checking password…');
        let keys;
        try { keys = await openFileEncryption(pwd, meta); } catch (_) { throw new Error('Wrong password.'); }
        setStatus('Downloading and decrypting…');
        await downloadDecrypted({ keys, name: meta.name, size: meta.size, chunkSize: meta.chunk_size, rawUrl: rawUrl() });
        setStatus('Download started — check your downloads.', 'ok');
    } catch (err) {
        setStatus(err.message || 'Download failed.', 'error');
    }
    btn.disabled = false; zipBtn.disabled = false;
});

// Encrypted payload + PowerShell decryptor (Windows PowerShell 5.1+).
zipBtn.addEventListener('click', async () => {
    btn.disabled = true; zipBtn.disabled = true;
    setStatus('Generating Offline Kit…');
    try {
        const [res, tpl] = await Promise.all([fetch(rawUrl()), fetch('/offline/decrypt-chunked.ps1')]);
        if (!res.ok || !tpl.ok) throw new Error('Failed to fetch file');
        const safeName = meta.name.replace(/[\\/:*?"<>|'`$\u0000-\u001f]/g, '_');
        const script = (await tpl.text())
            .replace('__OUT_NAME__', safeName)
            .replace('__SALT__', meta.enc_salt)
            .replace('__ITERATIONS__', String(Number(meta.enc_iterations)))
            .replace('__CHUNK_SIZE__', String(Number(meta.chunk_size)))
            .replace('__SIZE__', String(Number(meta.size)))
            .replace('__CHECK__', meta.enc_check);
        const zipped = fflate.zipSync({
            'payload.enc': new Uint8Array(await res.arrayBuffer()),
            'decrypt.ps1': fflate.strToU8(script),
        });
        const url = URL.createObjectURL(new Blob([zipped], { type: 'application/zip' }));
        const a = document.createElement('a');
        a.href = url; a.download = `${meta.name}_OfflineKit.zip`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        setStatus('Offline Kit downloaded. Run decrypt.ps1 -Password "…"', 'ok');
    } catch (err) {
        setStatus('Failed to generate the Offline Kit.', 'error');
    }
    btn.disabled = false; zipBtn.disabled = false;
});
