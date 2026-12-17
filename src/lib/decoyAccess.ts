import { Context, Next } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { Env, Variables } from '../types';
import { getClientIp, isSecureRequest } from './requestInfo';

type Ctx = Context<{ Bindings: Env; Variables: Variables }, any, any>;

const SECURE_COOKIE = '__Host-dv_decoy';
const PLAIN_COOKIE = 'dv_decoy';
const TOKEN_PREFIX = 'decoy-access:';
const RATE_PREFIX = 'decoy-rate:';
const ACCESS_TTL = 60 * 60;
const RATE_TTL = 15 * 60;
const MAX_FAILURES = 5;
// Legacy fallback only for already-initialized instances that upgraded before
// per-instance decoy patterns existed. Fresh installs always require choosing
// a unique 3-tile pattern during first-run setup.
const LEGACY_DEFAULT_DIGEST = '542015f4eabe25384092e9558be6a06f3841ce918c30661c7d85cb12f8af8955';
const SALT = new TextEncoder().encode('iis-10.0.14393-telemetry');

function clientIp(c: Ctx): string {
  return getClientIp(c);
}

function readDecoyCookie(c: Ctx): string | undefined {
  return getCookie(c, SECURE_COOKIE) || getCookie(c, PLAIN_COOKIE);
}

async function rateKey(c: Ctx): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clientIp(c)));
  const hex = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  return RATE_PREFIX + hex;
}

async function currentFailures(c: Ctx): Promise<number> {
  return Number(await c.env.KV.get(await rateKey(c))) || 0;
}

async function recordFailure(c: Ctx): Promise<number> {
  const key = await rateKey(c);
  const failures = (Number(await c.env.KV.get(key)) || 0) + 1;
  await c.env.KV.put(key, String(failures), { expirationTtl: RATE_TTL });
  return failures;
}

export function isValidDecoySequence(sequence: unknown): sequence is string[] {
  return Array.isArray(sequence)
    && sequence.length === 3
    && sequence.every(v => typeof v === 'string' && /^[A-Z0-9_]{4,12}$/.test(v));
}

export async function computeDecoyDigest(sequence: string[]): Promise<string> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(sequence.join(':')),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: SALT, iterations: 100000, hash: 'SHA-256' },
    material,
    256
  );
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function equalDigest(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function isSetupComplete(env: Env): Promise<boolean> {
  const isSetup = await env.DB.prepare("SELECT value FROM config WHERE key = 'is_setup'").first<string>('value');
  return isSetup === '1';
}

export async function getExpectedDecoyDigest(env: Env): Promise<string> {
  const stored = await env.DB.prepare("SELECT value FROM config WHERE key = 'decoy_unlock_digest'").first<string>('value');
  if (typeof stored === 'string' && /^[0-9a-f]{64}$/i.test(stored.trim())) {
    return stored.trim().toLowerCase();
  }
  if (typeof env.DECOY_UNLOCK_DIGEST === 'string' && /^[0-9a-f]{64}$/i.test(env.DECOY_UNLOCK_DIGEST.trim())) {
    return env.DECOY_UNLOCK_DIGEST.trim().toLowerCase();
  }
  return LEGACY_DEFAULT_DIGEST;
}

export async function grantDecoyAccess(c: Ctx): Promise<void> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const secure = isSecureRequest(c);
  const cookieName = secure ? SECURE_COOKIE : PLAIN_COOKIE;

  await c.env.KV.put(TOKEN_PREFIX + token, '1', { expirationTtl: ACCESS_TTL });
  await c.env.KV.delete(await rateKey(c));
  setCookie(c, cookieName, token, {
    path: '/',
    secure,
    httpOnly: true,
    sameSite: 'Strict',
    maxAge: ACCESS_TTL,
  });
}

export async function hasDecoyAccess(c: Ctx): Promise<boolean> {
  // Fresh uninitialized instance: bypass the decoy so the owner can run first-run setup
  // and choose their own unique decoy click pattern.
  if (!(await isSetupComplete(c.env))) return true;
  const token = readDecoyCookie(c);
  return Boolean(token && await c.env.KV.get(TOKEN_PREFIX + token));
}

export async function unlockDecoy(c: Ctx, sequence: unknown): Promise<'ok' | 'invalid' | 'limited'> {
  if (await hasDecoyAccess(c)) return 'ok';
  if (await currentFailures(c) >= MAX_FAILURES) return 'limited';

  const expected = await getExpectedDecoyDigest(c.env);
  const valid = isValidDecoySequence(sequence)
    && equalDigest(await computeDecoyDigest(sequence), expected);

  if (!valid) {
    await recordFailure(c);
    return 'invalid';
  }

  await grantDecoyAccess(c);
  return 'ok';
}

export async function revokeDecoyAccess(c: Ctx) {
  const token = readDecoyCookie(c);
  if (token) await c.env.KV.delete(TOKEN_PREFIX + token);
  deleteCookie(c, SECURE_COOKIE, { path: '/', secure: true });
  deleteCookie(c, PLAIN_COOKIE, { path: '/' });
}

export async function decoyAccessMiddleware(c: Ctx, next: Next) {
  if (!await hasDecoyAccess(c)) {
    return c.json({ error: 'Not Found' }, 404);
  }
  await next();
}
