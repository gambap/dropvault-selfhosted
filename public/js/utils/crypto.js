// Legacy client-side AES-CBC decryption using Web Crypto API
// Kept for backwards compatibility with pre-chunked encrypted files.

const SALT = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

async function deriveKey(passphrase) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        enc.encode(passphrase),
        { name: 'PBKDF2' },
        false,
        ['deriveKey']
    );

    return await crypto.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: SALT,
            iterations: 100000,
            hash: 'SHA-256'
        },
        keyMaterial,
        { name: 'AES-CBC', length: 256 },
        true,
        ['decrypt']
    );
}

export async function decryptFile(blob, passphrase) {
    const key = await deriveKey(passphrase);
    const buffer = await blob.arrayBuffer();
    
    const iv = new Uint8Array(buffer.slice(0, 16));
    const ciphertext = buffer.slice(16);

    const decrypted = await crypto.subtle.decrypt(
        { name: 'AES-CBC', iv: iv },
        key,
        ciphertext
    );

    return new Blob([decrypted]);
}
