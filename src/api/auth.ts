import { Hono } from 'hono';
import { Env, Variables } from '../types';
import { deleteCookie, getCookie } from 'hono/cookie';
import { authMiddleware } from '../middleware/auth';

import { hashPassword, verifyPassword } from '../utils/crypto';
import { createSession, listSessions, revokeSessions } from '../lib/sessions';
import {
  computeDecoyDigest,
  decoyAccessMiddleware,
  grantDecoyAccess,
  hasDecoyAccess,
  isSetupComplete,
  isValidDecoySequence,
  revokeDecoyAccess,
  unlockDecoy,
} from '../lib/decoyAccess';

const authApi = new Hono<{ Bindings: Env, Variables: Variables }>();

// The camouflage gate is validated by the server. Before initial setup completes,
// the gate is bypassed so the owner lands directly on first-run setup and chooses
// their own unique 3-tile decoy unlock pattern.
authApi.get('/decoy', async (c) => {
  const setupDone = await isSetupComplete(c.env);
  if (!setupDone) {
    return c.json({ unlocked: true, setupRequired: true });
  }
  return c.json({ unlocked: await hasDecoyAccess(c) });
});

authApi.post('/decoy', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const result = await unlockDecoy(c, body.sequence);
  if (result === 'limited') {
    return c.json({ error: 'Not Found', retryAfter: 900 }, 429);
  }
  if (result !== 'ok') return c.json({ error: 'Not Found' }, 404);
  return c.json({ success: true });
});

// Check if current session is valid (used by SPA router)
authApi.get('/me', async (c) => {
  const sessionId = getCookie(c, 'dropvault_session');
  if (!sessionId) return c.json({ authenticated: false }, 401);
  
  const userId = await c.env.KV.get(`session:${sessionId}`);
  if (!userId) return c.json({ authenticated: false }, 401);
  
  return c.json({ authenticated: true, userId });
});

// Check if setup is needed
authApi.get('/status', decoyAccessMiddleware, async (c) => {
  const isSetup = await c.env.DB.prepare("SELECT value FROM config WHERE key = 'is_setup'").first('value');
  return c.json({ setupRequired: isSetup === '0' });
});

// Setup admin account + unique per-instance IIS decoy unlock pattern
authApi.post('/setup', decoyAccessMiddleware, async (c) => {
  const isSetup = await c.env.DB.prepare("SELECT value FROM config WHERE key = 'is_setup'").first('value');
  if (isSetup === '1') {
    return c.json({ error: 'Already setup' }, 400);
  }

  const { username, password, decoySequence } = await c.req.json();
  if (!username || !password || password.length < 8) {
    return c.json({ error: 'Invalid username or password (min 8 chars)' }, 400);
  }
  if (!isValidDecoySequence(decoySequence)) {
    return c.json({ error: 'Please select a 3-tile unlock pattern on the IIS decoy page' }, 400);
  }

  const { hash, salt } = await hashPassword(password);
  const decoyDigest = await computeDecoyDigest(decoySequence);
  const userId = crypto.randomUUID();
  const passwordHashStr = `${salt}:${hash}`;

  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)").bind(userId, username, passwordHashStr),
    c.env.DB.prepare("INSERT OR REPLACE INTO config (key, value) VALUES ('decoy_unlock_digest', ?)").bind(decoyDigest),
    c.env.DB.prepare("UPDATE config SET value = '1' WHERE key = 'is_setup'")
  ]);

  await grantDecoyAccess(c);
  await createSession(c, userId, 'password');

  return c.json({ success: true });
});

// Login
authApi.post('/login', decoyAccessMiddleware, async (c) => {
  const { username, password } = await c.req.json();
  
  const user = await c.env.DB.prepare("SELECT id, password_hash FROM users WHERE username = ?").bind(username).first();
  
  if (!user) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  const [salt, hash] = (user.password_hash as string).split(':');
  const isValid = await verifyPassword(password, hash, salt);

  if (!isValid) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  await createSession(c, user.id as string, 'password');

  return c.json({ success: true });
});

// Logout
authApi.post('/logout', async (c) => {
  const sessionId = getCookie(c, 'dropvault_session');
  if (sessionId) {
    await c.env.KV.delete(`session:${sessionId}`);
  }
  deleteCookie(c, 'dropvault_session');
  await revokeDecoyAccess(c);
  return c.json({ success: true });
});


// Change Password
authApi.put('/password', authMiddleware, async (c) => {
  const userId = c.get('userId');
  const { currentPassword, newPassword, signOutOthers } = await c.req.json();

  if (!currentPassword || !newPassword || newPassword.length < 8) {
    return c.json({ error: 'Invalid password (min 8 chars)' }, 400);
  }

  const user = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(userId).first();
  if (!user) {
    return c.json({ error: 'User not found' }, 404);
  }

  const [salt, hash] = (user.password_hash as string).split(':');
  const isValid = await verifyPassword(currentPassword, hash, salt);

  if (!isValid) {
    return c.json({ error: 'Incorrect current password' }, 400);
  }

  const { hash: newHash, salt: newSalt } = await hashPassword(newPassword);
  const passwordHashStr = `${newSalt}:${newHash}`;

  await c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(passwordHashStr, userId).run();
  const signedOut = signOutOthers ? await revokeSessions(c) : 0;

  return c.json({ success: true, signed_out: signedOut });
});

// Update IIS decoy unlock pattern
authApi.put('/decoy-pattern', authMiddleware, async (c) => {
  const userId = c.get('userId');
  const { currentPassword, decoySequence } = await c.req.json().catch(() => ({}));

  if (!currentPassword) {
    return c.json({ error: 'Current password is required' }, 400);
  }
  if (!isValidDecoySequence(decoySequence)) {
    return c.json({ error: 'Please select a 3-tile unlock pattern on the IIS decoy page' }, 400);
  }

  const user = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(userId).first();
  if (!user) {
    return c.json({ error: 'User not found' }, 404);
  }

  const [salt, hash] = (user.password_hash as string).split(':');
  const isValid = await verifyPassword(currentPassword, hash, salt);
  if (!isValid) {
    return c.json({ error: 'Incorrect current password' }, 400);
  }

  const digest = await computeDecoyDigest(decoySequence);
  await c.env.DB.prepare("INSERT OR REPLACE INTO config (key, value) VALUES ('decoy_unlock_digest', ?)").bind(digest).run();

  return c.json({ success: true });
});

// Active sessions (devices signed in to the admin UI)
authApi.get('/sessions', authMiddleware, async (c) => {
  return c.json({ sessions: await listSessions(c) });
});

// Sign out every session except this one
authApi.post('/sessions/revoke-others', authMiddleware, async (c) => {
  return c.json({ success: true, signed_out: await revokeSessions(c) });
});

// Sign out one other session, identified by its reference (SHA-256 of its id)
authApi.delete('/sessions/:ref', authMiddleware, async (c) => {
  const ref = c.req.param('ref') || '';
  if (!/^[0-9a-f]{64}$/.test(ref)) return c.json({ error: 'Invalid session' }, 400);
  const n = await revokeSessions(c, ref);
  if (!n) return c.json({ error: 'Session not found (or it is your current session)' }, 404);
  return c.json({ success: true });
});

export default authApi;
