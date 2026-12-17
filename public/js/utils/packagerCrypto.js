/**
 * Browser Web Crypto, Base64, and SHA-256 utilities for Self-Contained File Packages.
 */

const subtle = crypto.subtle;
const te = new TextEncoder();

export const DEFAULT_KDF_ITERATIONS = 250000;

export function bytesToBase64(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 0x8000) {
        chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
    }
    return btoa(chunks.join(''));
}

export function base64ToBytes(b64) {
    const bin = atob(String(b64 || '').replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
    }
    return out;
}

export async function computeSha256Hex(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const digest = await subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function deriveAesGcmKey(password, salt, iterations, usages) {
    const material = await subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        usages
    );
}

export async function encryptPackageBytes(plainBytes, password, iterations = DEFAULT_KDF_ITERATIONS) {
    const input = plainBytes instanceof Uint8Array ? plainBytes : new Uint8Array(plainBytes);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesGcmKey(password, salt, iterations, ['encrypt']);
    const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, input);
    return {
        ciphertextBytes: new Uint8Array(encrypted),
        saltB64: bytesToBase64(salt),
        ivB64: bytesToBase64(iv),
        iterations,
        cipher: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA256',
    };
}

export async function decryptPackageBytes(ciphertextBytes, password, { saltB64, ivB64, iterations }) {
    const input = ciphertextBytes instanceof Uint8Array ? ciphertextBytes : new Uint8Array(ciphertextBytes);
    const salt = base64ToBytes(saltB64);
    const iv = base64ToBytes(ivB64);
    const key = await deriveAesGcmKey(password, salt, Number(iterations) || DEFAULT_KDF_ITERATIONS, ['decrypt']);
    try {
        const decrypted = await subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, input);
        return new Uint8Array(decrypted);
    } catch {
        throw new Error('Incorrect password or corrupted encrypted payload');
    }
}

export async function verifyAndExtractPackage(manifest, password = '') {
    if (!manifest || typeof manifest.payloadB64 !== 'string' || typeof manifest.sha256 !== 'string') {
        throw new Error('Invalid package manifest');
    }

    const rawBytes = base64ToBytes(manifest.payloadB64);
    let plainBytes = rawBytes;

    if (manifest.encrypted) {
        if (!password) {
            throw new Error('Password required to decrypt this package');
        }
        plainBytes = await decryptPackageBytes(rawBytes, password, manifest.encryption || manifest);
    }

    const actualHash = await computeSha256Hex(plainBytes);
    if (actualHash.toLowerCase() !== String(manifest.sha256).toLowerCase()) {
        throw new Error('SHA-256 integrity check failed');
    }

    return {
        bytes: plainBytes,
        filename: manifest.filename,
        mimeType: manifest.mimeType || 'application/octet-stream',
        sha256: actualHash,
    };
}

export function extractManifestFromHtml(htmlString) {
    const str = String(htmlString || '');
    if (typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(str, 'text/html');
        const el = doc.getElementById('dv-pkg-manifest');
        if (el && el.textContent) {
            return JSON.parse(el.textContent);
        }
    }
    const match = str.match(/<script\b[^>]*id=["']dv-pkg-manifest["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!match) {
        throw new Error('Package manifest not found in HTML document');
    }
    return JSON.parse(match[1]);
}
