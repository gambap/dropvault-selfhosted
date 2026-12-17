// Chunked uploads and streaming encrypted downloads for All Files /
// Temp Files. One 8 MiB chunk is read (and encrypted, if requested) and
// sent at a time, so browser memory stays flat for any file size; XHR
// upload events give a smooth byte-level progress bar.

import {
    FORMAT, CHUNK_SIZE, partCount, newFileEncryption, encryptChunk, decryptChunk, storedChunkSize,
} from './fileCrypto.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function jsonFetch(url, method, body) {
    const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
    });
    if (res.status === 401) throw Object.assign(new Error('Unauthorized'), { fatal: true });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
}

function xhrPut(url, data, onBytes) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url, true);
        xhr.withCredentials = true;
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) onBytes(e.loaded); };
        xhr.onload = () => {
            let out = {};
            try { out = JSON.parse(xhr.responseText); } catch (_) {}
            if (xhr.status >= 200 && xhr.status < 300) return resolve(out);
            const err = new Error(out.error || `Upload failed (${xhr.status})`);
            err.fatal = xhr.status < 500; // 4xx won't succeed on retry
            reject(err);
        };
        xhr.onerror = () => reject(new Error('Network error during upload'));
        xhr.onabort = () => reject(Object.assign(new Error('Upload cancelled'), { fatal: true }));
        xhr.send(data);
    });
}

/**
 * PUT one chunk with progress, retrying transient failures (network drops,
 * 5xx) with backoff. onBytes(loadedBytesOfThisChunk).
 */
export async function putPart(url, data, onBytes = () => {}, attempts = 4) {
    for (let a = 1; ; a++) {
        try {
            return await xhrPut(url, data, onBytes);
        } catch (err) {
            if (err.fatal || a >= attempts) throw err;
            onBytes(0);
            await sleep(500 * 2 ** (a - 1));
        }
    }
}

/**
 * Smooth progress for chunked uploads. Over HTTP/2-3 the browser hands a
 * whole chunk to the network stack almost at once, so XHR byte counts jump
 * per chunk. Instead, measure real throughput from finished chunks and
 * advance the bar continuously at that speed while a chunk is in flight —
 * never past what the server has confirmed, never backwards.
 */
export function smoothProgress(total, onProgress) {
    let base = 0, len = 0, started = 0, rate = 0, xhr = 0, reported = 0, timer = null;
    const emit = (value) => {
        reported = Math.max(reported, Math.min(total, value));
        onProgress(total ? reported / total : 1, reported, total);
    };
    const tick = () => {
        const elapsed = (performance.now() - started) / 1000;
        // Before the first chunk finishes there is no rate yet: trust XHR, capped.
        const inChunk = rate ? Math.min(len * 0.97, elapsed * rate) : Math.min(len * 0.9, xhr);
        emit(base + inChunk);
    };
    return {
        start(chunkBase, chunkLen) {
            base = chunkBase; len = chunkLen; xhr = 0; started = performance.now();
            clearInterval(timer); timer = setInterval(tick, 100);
        },
        bytes(scaledLoaded) { xhr = scaledLoaded; if (!rate) tick(); },
        end() {
            clearInterval(timer);
            const secs = Math.max((performance.now() - started) / 1000, 0.001);
            rate = rate ? rate * 0.6 + (len / secs) * 0.4 : len / secs;
            emit(base + len);
        },
        stop() { clearInterval(timer); },
    };
}

/**
 * Upload a file in chunks. Pass `password` to encrypt it in the browser.
 * tempOpts: { is_one_time, expires_at } for Temp Files.
 * onProgress(fraction 0..1, bytesDone, total)
 */
export async function uploadFileChunked({ file, folderId = null, tempOpts = null, password = null, isHtmlPackage = false, isTool = false, pkgMeta = null, onProgress = () => {} }) {
    const enc = password ? await newFileEncryption(password) : null;
    const init = await jsonFetch('/api/files/uploads', 'POST', {
        name: file.name,
        size: file.size,
        mime_type: file.type || 'application/octet-stream',
        chunk_size: CHUNK_SIZE,
        folder_id: folderId,
        is_temp: !!tempOpts,
        is_one_time: !!(tempOpts && tempOpts.is_one_time),
        expires_at: tempOpts && tempOpts.expires_at ? tempOpts.expires_at : null,
        is_html_package: !!isHtmlPackage,
        is_tool: !!isTool,
        pkg_meta: pkgMeta || null,
        is_encrypted: !!enc,
        ...(enc ? enc.fields : {}),
    });
    const base = `/api/files/uploads/${encodeURIComponent(init.upload_id)}`;
    const total = file.size;
    const parts = [];
    const progress = smoothProgress(total, onProgress);
    try {
        onProgress(0, 0, total);
        for (let i = 0; i < init.part_count; i++) {
            const plain = await file.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE).arrayBuffer();
            const body = enc ? await encryptChunk(enc.keys, i, i === init.part_count - 1, plain) : plain;
            // Map sent bytes of this chunk onto plaintext bytes for the bar.
            const scale = body.byteLength ? plain.byteLength / body.byteLength : 1;
            progress.start(i * CHUNK_SIZE, plain.byteLength);
            const res = await putPart(`${base}/parts/${i + 1}`, body, (loaded) => progress.bytes(loaded * scale));
            progress.end();
            parts.push({ part_number: res.part_number, etag: res.etag });
        }
        const result = await jsonFetch(`${base}/complete`, 'POST', { parts });
        onProgress(1, total, total);
        return result;
    } catch (err) {
        progress.stop();
        fetch(base, { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
        throw err;
    }
}

// ── Streaming decryption (cbc-hmac-v1) ──────────────────────────────────

let workerPromise = null;

function getDownloadWorker() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    if (!workerPromise) {
        workerPromise = navigator.serviceWorker.register('/dv-sw.js', { scope: '/' })
            .then(() => navigator.serviceWorker.ready)
            .then(reg => reg.active)
            .catch(() => null);
    }
    return workerPromise;
}

export function prepareFileDownloads() {
    getDownloadWorker();
}

function postToWorker(worker, msg) {
    return new Promise((resolve, reject) => {
        const ch = new MessageChannel();
        const timer = setTimeout(() => reject(new Error('Download worker not responding')), 5000);
        ch.port1.onmessage = () => { clearTimeout(timer); resolve(); };
        worker.postMessage(msg, [ch.port2]);
    });
}

/**
 * Decrypt and save an encrypted file. `keys` come from openFileEncryption();
 * rawUrl serves the stored (encrypted) bytes. Streams through the Service
 * Worker when available, otherwise decrypts in memory.
 */
export async function downloadDecrypted({ keys, name, size, chunkSize = CHUNK_SIZE, rawUrl }) {
    const worker = await getDownloadWorker();
    if (worker) {
        const id = crypto.randomUUID();
        await postToWorker(worker, {
            type: 'dv-register', id, format: FORMAT, rawUrl: new URL(rawUrl, location.href).href,
            encKey: keys.encKey, macKey: keys.macKey, name, size, chunkSize,
        });
        const frame = document.createElement('iframe');
        frame.style.display = 'none';
        frame.src = `/__dvdl/${id}/${encodeURIComponent(name)}`;
        document.body.appendChild(frame);
        setTimeout(() => frame.remove(), 60000);
        return 'stream';
    }
    const res = await fetch(rawUrl, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Download failed');
    const data = new Uint8Array(await res.arrayBuffer());
    const n = partCount(size);
    const out = [];
    for (let i = 0, off = 0; i < n; i++) {
        const len = storedChunkSize(i === n - 1 ? size - (n - 1) * chunkSize : chunkSize);
        out.push(new Blob([await decryptChunk(keys, i, i === n - 1, data.subarray(off, off + len))]));
        off += len;
    }
    const url = URL.createObjectURL(new Blob(out, { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return 'memory';
}
