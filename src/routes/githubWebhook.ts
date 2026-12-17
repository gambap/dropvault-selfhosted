import { Hono } from 'hono';
import { Env, Variables } from '../types';
import { GitHubSyncError, verifyGitHubWebhookSignature } from '../lib/githubApi';
import { getToolSource, syncGitHubTools } from '../lib/githubToolSync';

const githubWebhookRoutes = new Hono<{ Bindings: Env, Variables: Variables }>();

githubWebhookRoutes.onError((err, c) => {
  if (err instanceof GitHubSyncError) {
    return c.json({ error: err.message }, err.status as any);
  }
  throw err;
});

githubWebhookRoutes.post('/:sourceId', async (c) => {
  const sourceId = c.req.param('sourceId');
  const source = await getToolSource(c.env, sourceId);
  if (!source) {
    return c.json({ error: 'Tool source not found' }, 404);
  }

  const rawBody = await c.req.arrayBuffer();
  const signature = c.req.header('X-Hub-Signature-256');
  const valid = await verifyGitHubWebhookSignature(rawBody, signature, source.webhook_secret);
  if (!valid) {
    return c.json({ error: 'Invalid webhook signature' }, 401);
  }

  const event = (c.req.header('X-GitHub-Event') || '').toLowerCase();
  if (event === 'ping') {
    return c.json({ ok: true, event: 'ping', repo: source.repo, branch: source.branch });
  }

  if (event !== 'push') {
    return c.json({ ok: true, ignored: true, event });
  }

  let payload: any = {};
  try {
    payload = JSON.parse(new TextDecoder().decode(rawBody));
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const expectedRef = `refs/heads/${source.branch}`;
  if (payload?.ref && payload.ref !== expectedRef) {
    return c.json({ ok: true, ignored: true, reason: 'different_branch', ref: payload.ref });
  }

  const sync = await syncGitHubTools(c.env, { sourceId: source.id, trigger: 'webhook' });
  return c.json({ ok: true, event: 'push', sync });
});

export default githubWebhookRoutes;
