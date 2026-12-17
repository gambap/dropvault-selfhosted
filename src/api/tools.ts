import { Hono } from 'hono';
import { Env, Variables } from '../types';
import { authMiddleware } from '../middleware/auth';
import {
  GitHubSyncError,
  fetchRepoTree,
  filterHtmlToolEntries,
  normalizePathPrefix,
  testGitHubRepoAccess,
} from '../lib/githubApi';
import {
  disconnectToolSource,
  getToolSource,
  rotateWebhookSecret,
  saveToolSource,
  syncGitHubTools,
  syncSingleGitHubTool,
  toPublicToolSource,
} from '../lib/githubToolSync';

const toolsApi = new Hono<{ Bindings: Env, Variables: Variables }>();

toolsApi.use('/*', authMiddleware);

toolsApi.onError((err, c) => {
  if (err instanceof GitHubSyncError) {
    return c.json({ error: err.message }, err.status as any);
  }
  throw err;
});

// Get currently connected GitHub tools repository (never returns raw PAT).
toolsApi.get('/github', async (c) => {
  const source = await getToolSource(c.env);
  return c.json({ source: toPublicToolSource(source) });
});

// Test GitHub repo access + count discovered .html tools before saving.
toolsApi.post('/github/test', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const existing = await getToolSource(c.env);
  const incomingToken = typeof body.token === 'string' ? body.token.trim() : '';
  const token = body.clear_token ? '' : (incomingToken || (body.use_saved_token !== false ? existing?.token || '' : ''));
  const pathPrefix = normalizePathPrefix(body.path_prefix || '');

  const info = await testGitHubRepoAccess({
    repo: body.repo,
    branch: body.branch,
    token,
  });
  const tree = await fetchRepoTree({ repo: info.repo, branch: info.branch, token });
  const htmlEntries = filterHtmlToolEntries(tree.entries, pathPrefix);

  return c.json({
    ok: true,
    repo: info.repo,
    branch: info.branch,
    default_branch: info.defaultBranch,
    is_private: info.isPrivate,
    commit_sha: info.commitSha,
    html_count: htmlEntries.length,
    sample_files: htmlEntries.slice(0, 6).map((e) => e.path),
  });
});

// Save or update connected GitHub repo configuration and optionally sync immediately.
toolsApi.put('/github', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const existing = await getToolSource(c.env);
  const incomingToken = typeof body.token === 'string' ? body.token.trim() : '';
  const effectiveToken = body.clear_token ? '' : (incomingToken || existing?.token || '');

  // Verify repo + branch + token are valid before saving.
  const verified = await testGitHubRepoAccess({
    repo: body.repo,
    branch: body.branch,
    token: effectiveToken,
  });

  const saved = await saveToolSource(c.env, {
    repo: verified.repo,
    branch: verified.branch,
    path_prefix: body.path_prefix,
    token: incomingToken,
    clear_token: Boolean(body.clear_token),
    auto_sync_cron: body.auto_sync_cron,
    prune_deleted: body.prune_deleted,
  });

  let sync = null;
  if (body.sync_now !== false) {
    sync = await syncGitHubTools(c.env, { sourceId: saved.id, trigger: 'connect' });
  }
  const refreshed = await getToolSource(c.env, saved.id);
  return c.json({ source: toPublicToolSource(refreshed), sync });
});

// Trigger full incremental sync from the connected GitHub repo.
toolsApi.post('/github/sync', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const sync = await syncGitHubTools(c.env, {
    force: Boolean(body?.force),
    trigger: 'manual',
  });
  const source = await getToolSource(c.env);
  return c.json({ source: toPublicToolSource(source), sync });
});

// Re-sync a single GitHub-backed tool by file ID.
toolsApi.post('/github/sync/:fileId', async (c) => {
  const result = await syncSingleGitHubTool(c.env, c.req.param('fileId'));
  return c.json(result);
});

// Rotate the webhook HMAC secret.
toolsApi.post('/github/webhook-secret', async (c) => {
  const updated = await rotateWebhookSecret(c.env);
  return c.json({ source: toPublicToolSource(updated) });
});

// Disconnect the GitHub repo (optionally deleting synced tools or keeping them as local tools).
toolsApi.delete('/github', async (c) => {
  const deleteTools = c.req.query('delete_tools') === '1';
  const result = await disconnectToolSource(c.env, deleteTools);
  return c.json({ success: true, removed_tools: result.removedTools });
});

export default toolsApi;
