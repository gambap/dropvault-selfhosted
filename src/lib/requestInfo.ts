import { Context } from 'hono';
import { Env, Variables } from '../types';

type Ctx = Context<{ Bindings: Env; Variables: Variables }, any, any>;

export function getClientIp(c: Ctx): string {
  const trustProxy = c.env.TRUST_PROXY !== false;
  if (trustProxy) {
    const cfIp = c.req.header('cf-connecting-ip');
    if (cfIp) return cfIp.trim().slice(0, 64);

    const xff = c.req.header('x-forwarded-for');
    if (xff) {
      const first = xff.split(',')[0]?.trim();
      if (first) return first.slice(0, 64);
    }

    const xRealIp = c.req.header('x-real-ip');
    if (xRealIp) return xRealIp.trim().slice(0, 64);
  }

  if (c.env.REMOTE_ADDRESS) {
    return c.env.REMOTE_ADDRESS.replace(/^::ffff:/, '').slice(0, 64);
  }

  return 'unknown';
}

export function isSecureRequest(c: Ctx): boolean {
  const trustProxy = c.env.TRUST_PROXY !== false;
  if (trustProxy) {
    const proto = (c.req.header('x-forwarded-proto') || '').split(',')[0]?.trim().toLowerCase();
    if (proto === 'https') return true;
    if (proto === 'http') return false;
  }

  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}
