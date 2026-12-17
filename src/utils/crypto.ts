export async function hashPassword(password: string, salt?: Uint8Array): Promise<{ hash: string, salt: string }> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits', 'deriveKey']
  );

  const actualSalt = salt ? new Uint8Array(salt) : crypto.getRandomValues(new Uint8Array(16));
  
  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: actualSalt,
      iterations: 100000,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );

  const exportedKey = await crypto.subtle.exportKey('raw', key);
  const hashBuffer = new Uint8Array(exportedKey as ArrayBuffer);
  
  const hashHex = Array.from(hashBuffer).map(b => b.toString(16).padStart(2, '0')).join('');
  const saltHex = Array.from(actualSalt).map(b => b.toString(16).padStart(2, '0')).join('');
  
  return { hash: hashHex, salt: saltHex };
}

export async function verifyPassword(password: string, storedHash: string, storedSaltHex: string): Promise<boolean> {
  const saltArray = new Uint8Array(storedSaltHex.match(/.{1,2}/g)!.map(byte => parseInt(byte, 16)));
  const { hash } = await hashPassword(password, saltArray);
  return hash === storedHash;
}

export function generateToken(): string {
  return crypto.randomUUID();
}
