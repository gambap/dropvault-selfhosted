// DropVault download worker: decrypts files while the browser's download
// manager writes them to disk, so memory use stays flat no matter how large
// the file is. Only handles /__dvdl/<id>/... URLs; every other request
// passes through untouched.
//
// Format cbc-hmac-v1 (must match public/js/utils/fileCrypto.js).

const jobs = new Map();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.type !== 'dv-register') return;
    jobs.set(d.id, d);
    setTimeout(() => jobs.delete(d.id), 120000); // unclaimed jobs expire
    if (e.ports[0]) e.ports[0].postMessage({ ok: true });
});

self.addEventListener('fetch', (e) => {
    const url = new URL(e.request.url);
    if (url.origin !== self.location.origin || !url.pathname.startsWith('/__dvdl/')) return;
    const id = url.pathname.split('/')[2];
    const job = jobs.get(id);
    if (!job) return; // server answers with a "please retry" page
    jobs.delete(id);
    e.respondWith(decryptingResponse(job));
});

function macInput(index, isLast, iv, ct) {
    const out = new Uint8Array(5 + iv.length + ct.length);
    new DataView(out.buffer).setUint32(0, index);
    out[4] = isLast ? 1 : 0;
    out.set(iv, 5);
    out.set(ct, 5 + iv.length);
    return out;
}

const FORMATS = {
    'cbc-hmac-v1': {
        stored: (len) => 16 + (Math.floor(len / 16) + 1) * 16 + 32,
        decrypt: async (job, index, isLast, part) => {
            const iv = part.subarray(0, 16);
            const ct = part.subarray(16, part.length - 32);
            const mac = part.subarray(part.length - 32);
            const ok = await crypto.subtle.verify('HMAC', job.macKey, mac, macInput(index, isLast, iv, ct));
            if (!ok) throw new Error('integrity check failed');
            return crypto.subtle.decrypt({ name: 'AES-CBC', iv }, job.encKey, ct);
        },
    },
};

async function decryptingResponse(job) {
    const fmt = FORMATS[job.format];
    if (!fmt) return new Response('Unsupported format', { status: 400 });
    const res = await fetch(job.rawUrl, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok || !res.body) return new Response('Download failed', { status: 502 });

    const parts = Math.max(1, Math.ceil(job.size / job.chunkSize));
    const reader = res.body.getReader();
    let pending = [];      // buffered Uint8Arrays
    let buffered = 0;
    let index = 0;
    let done = false;

    // Take exactly n bytes from the buffered pieces.
    const take = (n) => {
        const out = new Uint8Array(n);
        let off = 0;
        while (off < n) {
            const head = pending[0];
            const need = n - off;
            if (head.length <= need) {
                out.set(head, off); off += head.length; pending.shift();
            } else {
                out.set(head.subarray(0, need), off); pending[0] = head.subarray(need); off += need;
            }
        }
        buffered -= n;
        return out;
    };

    const body = new ReadableStream({
        async pull(ctrl) {
            try {
                if (index >= parts) {
                    if (buffered > 0) throw new Error('unexpected trailing data');
                    ctrl.close();
                    return;
                }
                const isLast = index === parts - 1;
                const plainLen = isLast ? job.size - (parts - 1) * job.chunkSize : job.chunkSize;
                const want = fmt.stored(plainLen);
                while (buffered < want && !done) {
                    const r = await reader.read();
                    if (r.done) { done = true; break; }
                    pending.push(r.value);
                    buffered += r.value.length;
                }
                if (buffered < want) throw new Error('file is truncated');
                const plain = await fmt.decrypt(job, index, isLast, take(want));
                index++;
                ctrl.enqueue(new Uint8Array(plain));
            } catch (err) {
                reader.cancel().catch(() => {});
                ctrl.error(err);
            }
        },
        cancel() { reader.cancel().catch(() => {}); }
    }, { highWaterMark: 1 });

    const ascii = String(job.name).replace(/[^\x20-\x7e]|["\\]/g, '_');
    return new Response(body, {
        headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(job.size),
            'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(job.name)}`,
            'Cache-Control': 'no-store',
        }
    });
}
