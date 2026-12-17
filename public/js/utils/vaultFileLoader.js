import { decryptFile } from './crypto.js';
import { CHUNK_SIZE, partCount, storedChunkSize, openFileEncryption, decryptChunk } from './fileCrypto.js';

function buildFolderPathMap(folders) {
    const byId = new Map((folders || []).map(f => [f.id, f]));
    const cache = new Map();
    const resolvePath = (id) => {
        if (!id) return '/';
        if (cache.has(id)) return cache.get(id);
        const parts = [];
        let cur = id;
        const seen = new Set();
        while (cur && !seen.has(cur)) {
            seen.add(cur);
            const f = byId.get(cur);
            if (!f) break;
            parts.unshift(f.name);
            cur = f.parent_id;
        }
        const full = '/' + parts.join('/');
        cache.set(id, full);
        return full;
    };
    return resolvePath;
}

export async function loadVaultExplorerData(api) {
    const [regularRes, tempRes, folderRes] = await Promise.all([
        api.getFiles(undefined, false).catch(() => ({ files: [] })),
        api.getFiles(undefined, true).catch(() => ({ files: [] })),
        api.getFolders().catch(() => ({ folders: [] })),
    ]);
    const folders = folderRes.folders || [];
    const resolvePath = buildFolderPathMap(folders);
    const regular = (regularRes.files || []).map(f => ({
        ...f,
        _sourceGroup: 'All Files',
        _folderPath: resolvePath(f.folder_id),
    }));
    const temp = (tempRes.files || []).map(f => ({
        ...f,
        _sourceGroup: 'Temp Files',
        _folderPath: 'Temp Files',
    }));
    return { files: [...regular, ...temp], folders };
}

export async function loadVaultFileBytes(api, file, password = '') {
    if (!file) throw new Error('No vault file selected');

    if (file.is_encrypted) {
        if (!password) throw new Error('Password is required to decrypt this vault file');
        if (file.enc_format === 'cbc-hmac-v1') {
            let keys;
            try {
                keys = await openFileEncryption(password, file);
            } catch {
                throw new Error('Wrong password for encrypted vault file');
            }
            const raw = new Uint8Array(await api.getFileRawContent(file.id));
            const size = Number(file.size) || 0;
            const chunkSize = Number(file.chunk_size) || CHUNK_SIZE;
            const n = partCount(size);
            const parts = [];
            let totalLen = 0;
            for (let i = 0, off = 0; i < n; i++) {
                const plainLen = i === n - 1 ? size - (n - 1) * chunkSize : chunkSize;
                const partLen = storedChunkSize(plainLen);
                const plain = new Uint8Array(await decryptChunk(keys, i, i === n - 1, raw.subarray(off, off + partLen)));
                parts.push(plain);
                totalLen += plain.length;
                off += partLen;
            }
            const merged = new Uint8Array(totalLen);
            let cursor = 0;
            for (const p of parts) {
                merged.set(p, cursor);
                cursor += p.length;
            }
            return merged;
        }

        const raw = await api.getFileRawContent(file.id);
        const decryptedBlob = await decryptFile(new Blob([raw]), password);
        return new Uint8Array(await decryptedBlob.arrayBuffer());
    }

    const raw = await api.getFileRawContent(file.id);
    return new Uint8Array(raw);
}
