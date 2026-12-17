// GitHub private repository tool source persistence and incremental R2/D1 sync engine.

import { Env } from '../types';
import { ensureFileSchema } from '../db/fileSchema';
import { generateToken } from '../utils/crypto';
import {
  GitHubSyncError,
  GitHubTreeEntry,
  ToolManifestEntry,
  extractHtmlToolMeta,
  fetchBranchCommitSha,
  fetchRepoBlob,
  fetchRepoTree,
  filterHtmlToolEntries,
  normalizeBranch,
  normalizePathPrefix,
  parseGitHubRepoInput,
  parseToolsManifest,
} from './githubApi';

export interface ToolSourceRow {
  id: string;
  provider: string;
  repo: string;
  branch: string;
  path_prefix: string;
  token: string;
  webhook_secret: string;
  auto_sync_cron: number;
  prune_deleted: number;
  last_commit_sha: string | null;
  last_synced_at: string | null;
  last_sync_status: string | null;
  last_sync_summary: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncSummary {
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  total: number;
  commit_sha: string;
  trigger: string;
  skipped?: boolean;
  reason?: string;
  truncated?: boolean;
}

const SYNC_BATCH_SIZE = 4;
const LARGE_BLOB_BYTES = 2 * 1024 * 1024; // Process >= 2 MiB HTML tools sequentially to stay well under Worker RAM limits
const SYNC_LOCK_TTL_SECONDS = 90;

function generateWebhookSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 8) return '••••••••';
  return `${token.slice(0, 4)}••••${token.slice(-4)}`;
}

function parseJsonSafe(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function toPublicToolSource(row: ToolSourceRow | null) {
  if (!row) return null;
  return {
    id: row.id,
    provider: row.provider,
    repo: row.repo,
    branch: row.branch,
    path_prefix: row.path_prefix || '',
    has_token: Boolean(row.token),
    token_hint: maskToken(row.token),
    webhook_path: `/api/webhooks/github-tools/${row.id}`,
    webhook_secret: row.webhook_secret,
    auto_sync_cron: Boolean(row.auto_sync_cron),
    prune_deleted: Boolean(row.prune_deleted),
    last_commit_sha: row.last_commit_sha || null,
    last_synced_at: row.last_synced_at || null,
    last_sync_status: row.last_sync_status || null,
    last_sync_summary: row.last_sync_summary ? parseJsonSafe(row.last_sync_summary) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function getToolSource(env: Env, sourceId?: string): Promise<ToolSourceRow | null> {
  await ensureFileSchema(env);
  if (sourceId) {
    return (await env.DB.prepare('SELECT * FROM tool_sources WHERE id = ?').bind(sourceId).first()) as ToolSourceRow | null;
  }
  return (await env.DB.prepare('SELECT * FROM tool_sources ORDER BY created_at ASC LIMIT 1').first()) as ToolSourceRow | null;
}

export async function saveToolSource(
  env: Env,
  input: {
    repo: string;
    branch?: string;
    path_prefix?: string;
    token?: string;
    clear_token?: boolean;
    auto_sync_cron?: boolean;
    prune_deleted?: boolean;
  }
): Promise<ToolSourceRow> {
  await ensureFileSchema(env);
  const parsedRepo = parseGitHubRepoInput(input.repo);
  const branch = normalizeBranch(input.branch || 'main');
  const pathPrefix = normalizePathPrefix(input.path_prefix || '');
  const autoSyncCron = input.auto_sync_cron === false ? 0 : 1;
  const pruneDeleted = input.prune_deleted === false ? 0 : 1;
  const existing = await getToolSource(env);

  const incomingToken = typeof input.token === 'string' ? input.token.trim() : '';
  const finalToken = input.clear_token ? '' : (incomingToken || existing?.token || '');
  const now = new Date().toISOString();

  if (existing) {
    const repoChanged = existing.repo !== parsedRepo.fullName || existing.branch !== branch || existing.path_prefix !== pathPrefix;
    await env.DB.prepare(
      `UPDATE tool_sources
       SET repo = ?, branch = ?, path_prefix = ?, token = ?, auto_sync_cron = ?, prune_deleted = ?,
           last_commit_sha = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        parsedRepo.fullName,
        branch,
        pathPrefix,
        finalToken,
        autoSyncCron,
        pruneDeleted,
        repoChanged ? null : existing.last_commit_sha,
        now,
        existing.id
      )
      .run();
    return (await getToolSource(env, existing.id))!;
  }

  const id = generateToken();
  const webhookSecret = generateWebhookSecret();
  await env.DB.prepare(
    `INSERT INTO tool_sources (id, provider, repo, branch, path_prefix, token, webhook_secret, auto_sync_cron, prune_deleted, created_at, updated_at)
     VALUES (?, 'github', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, parsedRepo.fullName, branch, pathPrefix, finalToken, webhookSecret, autoSyncCron, pruneDeleted, now, now)
    .run();
  return (await getToolSource(env, id))!;
}

export async function rotateWebhookSecret(env: Env): Promise<ToolSourceRow> {
  const source = await getToolSource(env);
  if (!source) throw new GitHubSyncError(404, 'No GitHub repository connected');
  const nextSecret = generateWebhookSecret();
  await env.DB.prepare('UPDATE tool_sources SET webhook_secret = ?, updated_at = ? WHERE id = ?')
    .bind(nextSecret, new Date().toISOString(), source.id)
    .run();
  return (await getToolSource(env, source.id))!;
}

export async function disconnectToolSource(env: Env, deleteTools: boolean): Promise<{ removedTools: number }> {
  const source = await getToolSource(env);
  if (!source) return { removedTools: 0 };

  let removedTools = 0;
  if (deleteTools) {
    const { results } = await env.DB.prepare(
      'SELECT id, r2_key, facade_r2_key FROM files WHERE tool_source_id = ?'
    ).bind(source.id).all();
    const keys = results.flatMap((r: any) => [r.r2_key, r.facade_r2_key].filter(Boolean)) as string[];
    for (let i = 0; i < keys.length; i += 1000) {
      await env.R2.delete(keys.slice(i, i + 1000));
    }
    await env.DB.prepare('DELETE FROM files WHERE tool_source_id = ?').bind(source.id).run();
    removedTools = results.length;
  } else {
    await env.DB.prepare(
      'UPDATE files SET tool_source_id = NULL, tool_source_path = NULL, tool_source_sha = NULL WHERE tool_source_id = ?'
    ).bind(source.id).run();
  }

  await env.DB.prepare('DELETE FROM tool_sources WHERE id = ?').bind(source.id).run();
  return { removedTools };
}

function buildSyncedPkgMeta(
  existingMeta: Record<string, any>,
  extracted: { title: string; category: string; description: string },
  source: ToolSourceRow,
  repoPath: string,
  blobSha: string,
  syncedAt: string,
  opts: { isUpdate?: boolean; contentChanged?: boolean; commitSha?: string } = {}
): string {
  const keepCustom = Boolean(existingMeta.custom_meta);
  const prevRev = Number(existingMeta.source_revision || 1);
  const contentChanged = opts.contentChanged !== false;
  const nextRev = opts.isUpdate ? (contentChanged ? prevRev + 1 : prevRev) : 1;
  const updatedAt = contentChanged
    ? syncedAt
    : (existingMeta.source_updated_at || existingMeta.source_synced_at || syncedAt);

  return JSON.stringify({
    title: keepCustom && existingMeta.title ? existingMeta.title : extracted.title,
    category: keepCustom && existingMeta.category ? existingMeta.category : extracted.category,
    description: keepCustom && existingMeta.description !== undefined ? existingMeta.description : extracted.description,
    custom_meta: keepCustom || undefined,
    source_provider: 'github',
    source_repo: source.repo,
    source_branch: source.branch,
    source_path: repoPath,
    source_sha: blobSha,
    source_commit_sha: opts.commitSha || existingMeta.source_commit_sha || undefined,
    source_revision: nextRev,
    source_updated_at: updatedAt,
    source_synced_at: syncedAt,
  });
}

async function loadManifest(
  source: ToolSourceRow,
  entries: GitHubTreeEntry[]
): Promise<Map<string, ToolManifestEntry>> {
  const candidates = source.path_prefix
    ? [`${source.path_prefix}/tools.json`, 'tools.json']
    : ['tools.json'];
  const manifestEntry = candidates
    .map((p) => entries.find((e) => e.type === 'blob' && e.path === p))
    .find(Boolean);
  if (!manifestEntry) return new Map();

  try {
    const bytes = await fetchRepoBlob({ repo: source.repo, sha: manifestEntry.sha, token: source.token });
    const text = new TextDecoder().decode(bytes);
    return parseToolsManifest(text, source.path_prefix);
  } catch {
    return new Map();
  }
}

async function recordSyncOutcome(
  env: Env,
  sourceId: string,
  status: 'ok' | 'error',
  summary: Record<string, any>,
  commitSha?: string | null
) {
  const now = new Date().toISOString();
  if (commitSha !== undefined) {
    await env.DB.prepare(
      `UPDATE tool_sources
       SET last_commit_sha = ?, last_synced_at = ?, last_sync_status = ?, last_sync_summary = ?, updated_at = ?
       WHERE id = ?`
    ).bind(commitSha, now, status, JSON.stringify(summary), now, sourceId).run();
  } else {
    await env.DB.prepare(
      `UPDATE tool_sources
       SET last_synced_at = ?, last_sync_status = ?, last_sync_summary = ?, updated_at = ?
       WHERE id = ?`
    ).bind(now, status, JSON.stringify(summary), now, sourceId).run();
  }
}

async function deleteToolRows(env: Env, rows: any[]): Promise<number> {
  if (rows.length === 0) return 0;
  const keys = rows.flatMap((r: any) => [r.r2_key, r.facade_r2_key].filter(Boolean)) as string[];
  for (let i = 0; i < keys.length; i += 1000) {
    await env.R2.delete(keys.slice(i, i + 1000));
  }
  for (const row of rows) {
    await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(row.id).run();
  }
  return rows.length;
}

async function deduplicateSourceTools(env: Env, sourceId: string): Promise<{ existingRows: any[]; duplicatesRemoved: number }> {
  const { results } = await env.DB.prepare(
    'SELECT id, name, r2_key, facade_r2_key, pkg_meta, tool_source_path, tool_source_sha FROM files WHERE COALESCE(is_tool, 0) = 1 AND tool_source_id = ?'
  ).bind(sourceId).all();

  const keptByPath = new Map<string, any>();
  const keptRows: any[] = [];
  const duplicates: any[] = [];

  for (const row of results) {
    const path = row.tool_source_path as string | null;
    if (!path) {
      keptRows.push(row);
      continue;
    }
    if (!keptByPath.has(path)) {
      keptByPath.set(path, row);
      keptRows.push(row);
    } else {
      duplicates.push(row);
    }
  }

  const duplicatesRemoved = await deleteToolRows(env, duplicates);
  return { existingRows: keptRows, duplicatesRemoved };
}

async function acquireSyncLock(env: Env, sourceId: string): Promise<string | null> {
  if (!env.KV || typeof env.KV.put !== 'function') return 'no-kv';
  const key = `github_tools_sync_lock:${sourceId}`;
  const existing = await env.KV.get(key);
  if (existing) return null;
  const token = generateToken();
  await env.KV.put(key, token, { expirationTtl: SYNC_LOCK_TTL_SECONDS });
  return token;
}

async function releaseSyncLock(env: Env, sourceId: string, token: string | null): Promise<void> {
  if (!token || token === 'no-kv' || !env.KV || typeof env.KV.delete !== 'function') return;
  const key = `github_tools_sync_lock:${sourceId}`;
  const current = await env.KV.get(key).catch(() => null);
  if (current === token) {
    await env.KV.delete(key).catch(() => {});
  }
}

export async function syncGitHubTools(
  env: Env,
  opts: { sourceId?: string; force?: boolean; trigger?: string } = {}
): Promise<SyncSummary> {
  const source = await getToolSource(env, opts.sourceId);
  if (!source) throw new GitHubSyncError(404, 'No GitHub repository connected');
  const trigger = opts.trigger || 'manual';

  const lockToken = await acquireSyncLock(env, source.id);
  if (!lockToken) {
    if (trigger === 'manual' || trigger === 'connect') {
      throw new GitHubSyncError(409, 'A GitHub sync is already in progress — wait a few seconds and try again');
    }
    return {
      added: 0,
      updated: 0,
      removed: 0,
      unchanged: 0,
      total: 0,
      commit_sha: source.last_commit_sha || '',
      trigger,
      skipped: true,
      reason: 'sync_in_progress',
    };
  }

  try {
    // Cron shortcut: 1 lightweight API call to check if branch HEAD moved.
    if (trigger === 'cron' && !opts.force && source.last_commit_sha) {
      const headSha = await fetchBranchCommitSha({ repo: source.repo, branch: source.branch, token: source.token });
      if (headSha && headSha === source.last_commit_sha) {
        const countRow = await env.DB.prepare(
          'SELECT COUNT(*) AS cnt FROM files WHERE COALESCE(is_tool, 0) = 1 AND tool_source_id = ?'
        ).bind(source.id).first();
        const total = Number(countRow?.cnt ?? 0);
        const summary: SyncSummary = {
          added: 0, updated: 0, removed: 0, unchanged: total, total,
          commit_sha: headSha, trigger, skipped: true,
        };
        await recordSyncOutcome(env, source.id, 'ok', summary, headSha);
        return summary;
      }
    }

    const tree = await fetchRepoTree({ repo: source.repo, branch: source.branch, token: source.token });
    const htmlEntries = filterHtmlToolEntries(tree.entries, source.path_prefix);
    const manifest = await loadManifest(source, tree.entries);

    // Automatically remove any duplicate rows that share the same tool_source_path.
    const { existingRows, duplicatesRemoved } = await deduplicateSourceTools(env, source.id);

    const existingByPath = new Map<string, any>();
    for (const row of existingRows) {
      if (row.tool_source_path) existingByPath.set(row.tool_source_path as string, row);
    }

    const prefix = source.path_prefix ? `${source.path_prefix}/` : '';
    const seenPaths = new Set<string>();
    const toSync: { entry: GitHubTreeEntry; existing: any | null; relPath: string }[] = [];
    let unchanged = 0;

    for (const entry of htmlEntries) {
      seenPaths.add(entry.path);
      const existing = existingByPath.get(entry.path) || null;
      if (existing && existing.tool_source_sha === entry.sha && !opts.force) {
        unchanged++;
        continue;
      }
      const relPath = prefix && entry.path.startsWith(prefix) ? entry.path.slice(prefix.length) : entry.path;
      toSync.push({ entry, existing, relPath });
    }

    const syncedAt = new Date().toISOString();
    let added = 0;
    let updated = 0;

    const processItem = async ({ entry, existing, relPath }: { entry: GitHubTreeEntry; existing: any | null; relPath: string }) => {
      const bytes = await fetchRepoBlob({ repo: source.repo, sha: entry.sha, token: source.token });
      const headText = new TextDecoder().decode(bytes.subarray(0, 32768));
      const manifestMeta = manifest.get(entry.path) || manifest.get(relPath);
      const extracted = extractHtmlToolMeta(headText, relPath, manifestMeta);
      const fileName = entry.path.split('/').pop() || 'tool.html';

      // Re-check right before inserting in case another overlapping sync already created this path.
      let targetRow = existing;
      if (!targetRow) {
        targetRow = await env.DB.prepare(
          'SELECT id, r2_key, pkg_meta, tool_source_sha FROM files WHERE COALESCE(is_tool, 0) = 1 AND tool_source_id = ? AND tool_source_path = ? LIMIT 1'
        ).bind(source.id, entry.path).first();
      }

      if (targetRow) {
        const contentChanged = targetRow.tool_source_sha !== entry.sha;
        const pkgMeta = buildSyncedPkgMeta(
          parseJsonSafe(targetRow.pkg_meta),
          extracted,
          source,
          entry.path,
          entry.sha,
          syncedAt,
          { isUpdate: true, contentChanged, commitSha: tree.commitSha }
        );
        await env.R2.put(targetRow.r2_key as string, bytes, {
          httpMetadata: { contentType: 'text/html; charset=utf-8' },
        });
        await env.DB.prepare(
          'UPDATE files SET name = ?, size = ?, mime_type = ?, pkg_meta = ?, tool_source_sha = ? WHERE id = ?'
        ).bind(fileName, bytes.byteLength, 'text/html', pkgMeta, entry.sha, targetRow.id).run();
        updated++;
      } else {
        const id = generateToken();
        const r2Key = `file_${id}`;
        const pkgMeta = buildSyncedPkgMeta({}, extracted, source, entry.path, entry.sha, syncedAt, {
          isUpdate: false,
          contentChanged: true,
          commitSha: tree.commitSha,
        });
        await env.R2.put(r2Key, bytes, {
          httpMetadata: { contentType: 'text/html; charset=utf-8' },
        });
        await env.DB.prepare(
          `INSERT INTO files (id, name, folder_id, size, mime_type, r2_key, is_enabled, is_encrypted, is_temp, is_one_time, expires_at, is_html_package, pkg_meta, is_tool, tool_source_id, tool_source_path, tool_source_sha)
           VALUES (?, ?, NULL, ?, 'text/html', ?, 1, 0, 0, 0, NULL, 0, ?, 1, ?, ?, ?)`
        ).bind(id, fileName, bytes.byteLength, r2Key, pkgMeta, source.id, entry.path, entry.sha).run();
        added++;
      }
    };

    // Process small files in small parallel batches and large files (>= 2 MiB) sequentially to keep memory low.
    const smallItems = toSync.filter((item) => (item.entry.size ?? 0) < LARGE_BLOB_BYTES);
    const largeItems = toSync.filter((item) => (item.entry.size ?? 0) >= LARGE_BLOB_BYTES);

    for (let i = 0; i < smallItems.length; i += SYNC_BATCH_SIZE) {
      await Promise.all(smallItems.slice(i, i + SYNC_BATCH_SIZE).map(processItem));
    }
    for (const item of largeItems) {
      await processItem(item);
    }

    let removed = duplicatesRemoved;
    if (source.prune_deleted && !tree.truncated) {
      const stale = existingRows.filter((row: any) => row.tool_source_path && !seenPaths.has(row.tool_source_path));
      removed += await deleteToolRows(env, stale);
    }

    // Final safety pass in case two requests raced before KV lock propagation.
    const postDedup = await deduplicateSourceTools(env, source.id);
    removed += postDedup.duplicatesRemoved;

    const summary: SyncSummary = {
      added,
      updated,
      removed,
      unchanged,
      total: htmlEntries.length,
      commit_sha: tree.commitSha,
      trigger,
      truncated: tree.truncated || undefined,
    };
    await recordSyncOutcome(env, source.id, 'ok', summary, tree.commitSha);
    return summary;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'GitHub sync failed';
    await recordSyncOutcome(env, source.id, 'error', { error: message, trigger }).catch(() => {});
    throw err;
  } finally {
    await releaseSyncLock(env, source.id, lockToken);
  }
}

export async function syncSingleGitHubTool(env: Env, fileId: string) {
  await ensureFileSchema(env);
  const file = await env.DB.prepare(
    'SELECT * FROM files WHERE id = ? AND COALESCE(is_tool, 0) = 1'
  ).bind(fileId).first();
  if (!file || !file.tool_source_id || !file.tool_source_path) {
    throw new GitHubSyncError(404, 'Tool is not linked to a GitHub repository');
  }

  const source = await getToolSource(env, file.tool_source_id as string);
  if (!source) throw new GitHubSyncError(404, 'Connected GitHub repository not found');

  const tree = await fetchRepoTree({ repo: source.repo, branch: source.branch, token: source.token });
  const target = tree.entries.find((e) => e.type === 'blob' && e.path === file.tool_source_path);
  if (!target) {
    throw new GitHubSyncError(404, `File "${file.tool_source_path}" no longer exists on branch "${source.branch}"`);
  }

  const manifest = await loadManifest(source, tree.entries);
  const prefix = source.path_prefix ? `${source.path_prefix}/` : '';
  const relPath = prefix && target.path.startsWith(prefix) ? target.path.slice(prefix.length) : target.path;
  const bytes = await fetchRepoBlob({ repo: source.repo, sha: target.sha, token: source.token });
  const headText = new TextDecoder().decode(bytes.subarray(0, 32768));
  const extracted = extractHtmlToolMeta(headText, relPath, manifest.get(target.path) || manifest.get(relPath));
  const syncedAt = new Date().toISOString();
  const changed = file.tool_source_sha !== target.sha;
  const pkgMeta = buildSyncedPkgMeta(
    parseJsonSafe(file.pkg_meta as string),
    extracted,
    source,
    target.path,
    target.sha,
    syncedAt,
    { isUpdate: true, contentChanged: changed, commitSha: tree.commitSha }
  );

  await env.R2.put(file.r2_key as string, bytes, {
    httpMetadata: { contentType: 'text/html; charset=utf-8' },
  });
  await env.DB.prepare(
    'UPDATE files SET size = ?, mime_type = ?, pkg_meta = ?, tool_source_sha = ? WHERE id = ?'
  ).bind(bytes.byteLength, 'text/html', pkgMeta, target.sha, file.id).run();

  return { updated: changed, sha: target.sha, commit_sha: tree.commitSha };
}

export async function runScheduledGitHubSync(env: Env): Promise<void> {
  const source = await getToolSource(env);
  if (!source || !source.auto_sync_cron) return;
  await syncGitHubTools(env, { sourceId: source.id, trigger: 'cron' });
}
