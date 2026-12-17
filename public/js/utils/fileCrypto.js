// Chunked file encryption for All Files / Temp Files (format "cbc-hmac-v1").
//
// - Keys: PBKDF2-SHA256 (600k iterations, random 16-byte salt per file)
//   derives 512 bits from the password: 256-bit AES key + 256-bit HMAC key.
// - Each 8 MiB chunk is stored as IV(16) || AES-256-CBC(PKCS7) || HMAC(32),
//   with a random IV per chunk. The HMAC (encrypt-then-MAC) covers the chunk
//   index, a final-chunk flag, the IV and the ciphertext, so tampering,
//   reordering and truncation are all detected before anything is decrypted.
// - enc_check = HMAC(macKey, "dropvault-file-check-v1") lets the browser
//   reject a wrong password before downloading the whole file.
//
// AES-CBC + HMAC (rather than GCM) keeps the Offline Kit decryptable with
// Windows PowerShell 5.1, whose .NET Framework has no AES-GCM.

export const FORMAT = 'cbc-hmac-v1';
export const CHUNK_SIZE = 8 * 1024 * 1024;
export const KDF_ITERATIONS = 600000;

const subtle = crypto.subtle;
const te = new TextEncoder();
const CHECK_TEXT = 'dropvault-file-check-v1';

export function b64encode(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
}

export function b64decode(str) {
    const s = atob(str);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
}

export function partCount(size) {
    return Math.max(1, Math.ceil(size / CHUNK_SIZE));
}

// Stored bytes for a chunk holding `len` plaintext bytes.
export function storedChunkSize(len) {
    return 16 + (Math.floor(len / 16) + 1) * 16 + 32;
}

export async function deriveFileKeys(password, salt, iterations) {
    const material = await subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, 512));
    const [encKey, macKey] = await Promise.all([
        subtle.importKey('raw', bits.slice(0, 32), { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']),
        subtle.importKey('raw', bits.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']),
    ]);
    bits.fill(0);
    return { encKey, macKey };
}

async function checkValue(macKey) {
    return b64encode(await subtle.sign('HMAC', macKey, te.encode(CHECK_TEXT)));
}

// New upload: fresh salt; returns keys plus the fields the server stores.
export async function newFileEncryption(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const keys = await deriveFileKeys(password, salt, KDF_ITERATIONS);
    return {
        keys,
        fields: { enc_salt: b64encode(salt), enc_iterations: KDF_ITERATIONS, enc_check: await checkValue(keys.macKey) },
    };
}

// Throws Error('wrong_password') if the password doesn't match the file.
export async function openFileEncryption(password, file) {
    const keys = await deriveFileKeys(password, b64decode(file.enc_salt), file.enc_iterations);
    const ok = await subtle.verify('HMAC', keys.macKey, b64decode(file.enc_check), te.encode(CHECK_TEXT));
    if (!ok) throw new Error('wrong_password');
    return keys;
}

function macInput(index, isLast, iv, ct) {
    const out = new Uint8Array(5 + iv.length + ct.length);
    new DataView(out.buffer).setUint32(0, index);
    out[4] = isLast ? 1 : 0;
    out.set(iv, 5);
    out.set(ct, 5 + iv.length);
    return out;
}

export async function encryptChunk(keys, index, isLast, plain) {
    const iv = crypto.getRandomValues(new Uint8Array(16));
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, keys.encKey, plain));
    const mac = new Uint8Array(await subtle.sign('HMAC', keys.macKey, macInput(index, isLast, iv, ct)));
    const out = new Uint8Array(16 + ct.length + 32);
    out.set(iv); out.set(ct, 16); out.set(mac, 16 + ct.length);
    return out;
}

export async function decryptChunk(keys, index, isLast, part) {
    const iv = part.subarray(0, 16);
    const ct = part.subarray(16, part.length - 32);
    const mac = part.subarray(part.length - 32);
    const ok = await subtle.verify('HMAC', keys.macKey, mac, macInput(index, isLast, iv, ct));
    if (!ok) throw new Error('integrity_check_failed');
    return subtle.decrypt({ name: 'AES-CBC', iv }, keys.encKey, ct);
}
