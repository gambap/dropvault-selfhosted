import { Context, Next } from 'hono';
import { getCookie } from 'hono/cookie';
import { Env, Variables } from '../types';

export async function getAuthenticatedUserId(c: Context<{ Bindings: Env, Variables: Variables }>): Promise<string | null> {
  const sessionId = getCookie(c, 'dropvault_session');
  if (!sessionId) return null;
  return (await c.env.KV.get(`session:${sessionId}`)) || null;
}

export async function authMiddleware(c: Context<{ Bindings: Env, Variables: Variables }>, next: Next) {
  // Check session cookie
  const sessionId = getCookie(c, 'dropvault_session');
  
  if (!sessionId) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  // Validate session in KV
  const userId = await c.env.KV.get(`session:${sessionId}`);
  if (!userId) {
    return c.json({ error: 'Session expired or invalid' }, 401);
  }

  // Session is valid
  c.set('userId', userId);
  await next();
}
