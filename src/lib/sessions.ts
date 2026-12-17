// Admin sessions live in KV as `session:<id>` -> userId (24h TTL). Each key
// carries metadata (sign-in time, IP, location, browser) so Settings can list
// the active sessions and sign out the others.
//
// The session id is the bearer credential, so it never leaves the server:
// sessions are identified to the browser by SHA-256(id) only.

import { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { Env, Variables } from '../types';
import { getClientIp, isSecureRequest } from './requestInfo';

type Ctx = Context<{ Bindings: Env; Variables: Variables }, any, any>;

export const SESSION_COOKIE = 'dropvault_session';
export const SESSION_TTL = 86400;
const PREFIX = 'session:';

export interface SessionMeta {
  created: number;   // epoch ms
  ip?: string;
  loc?: string;      // "City, CC"
  ua?: string;
  via?: 'password' | 'link';
}

async function sessionRef(sessionId: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionId));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function createSession(c: Ctx, userId: string, via: SessionMeta['via']) {
  const cf: any = (c.req.raw as any).cf || {};
  const loc = [cf.city, cf.country].filter(Boolean).join(', ');
  const ip = getClientIp(c);
  const meta: SessionMeta = {
    created: Date.now(),
    ip: ip && ip !== 'unknown' ? ip : undefined,
    loc: loc ? loc.slice(0, 80) : undefined,
    ua: (c.req.header('user-agent') || '').slice(0, 300) || undefined,
    via,
  };
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const sessionId = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const secure = isSecureRequest(c);
  await c.env.KV.put(PREFIX + sessionId, userId, { expirationTtl: SESSION_TTL, metadata: meta });
  setCookie(c, SESSION_COOKIE, sessionId, { path: '/', secure, httpOnly: true, sameSite: 'Lax', maxAge: SESSION_TTL });
}

async function allSessions(env: Env) {
  const keys: { name: string; expiration?: number; metadata?: unknown }[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.KV.list({ prefix: PREFIX, cursor });
    keys.push(...page.keys);
    cursor = page.list_complete ? undefined : (page as any).cursor;
  } while (cursor);
  return keys;
}

export interface SessionInfo {
  ref: string; current: boolean; created: number | null; expires: number | null;
  ip: string | null; location: string | null; user_agent: string | null; via: string | null;
}

export async function listSessions(c: Ctx): Promise<SessionInfo[]> {
  const current = getCookie(c, SESSION_COOKIE) || '';
  const out: SessionInfo[] = await Promise.all((await allSessions(c.env)).map(async (k): Promise<SessionInfo> => {
    const id = k.name.slice(PREFIX.length);
    const m = (k.metadata || {}) as SessionMeta;
    return {
      ref: await sessionRef(id),
      current: id === current,
      created: m.created ?? null,
      expires: k.expiration ? k.expiration * 1000 : null,
      ip: m.ip ?? null,
      location: m.loc ?? null,
      user_agent: m.ua ?? null,
      via: m.via ?? null,
    };
  }));
  // The current session is always listed, even if KV's list is still catching up.
  if (current && !out.some(s => s.current)) {
    out.push({ ref: await sessionRef(current), current: true, created: null, expires: null, ip: null, location: null, user_agent: null, via: null });
  }
  return out.sort((a, b) => Number(b.current) - Number(a.current) || (b.created ?? 0) - (a.created ?? 0));
}

// Revokes every session except the caller's (or only `ref`, if given).
// Returns the number of sessions removed.
export async function revokeSessions(c: Ctx, ref?: string) {
  const current = getCookie(c, SESSION_COOKIE) || '';
  let removed = 0;
  for (const k of await allSessions(c.env)) {
    const id = k.name.slice(PREFIX.length);
    if (id === current) continue;
    if (ref && (await sessionRef(id)) !== ref) continue;
    await c.env.KV.delete(k.name);
    removed++;
  }
  return removed;
}
