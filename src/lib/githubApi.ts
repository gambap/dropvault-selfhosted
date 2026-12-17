// Pure GitHub REST API client, HTML tool metadata extraction, and webhook signature verification.

export class GitHubSyncError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GitHubSyncError';
    this.status = status;
  }
}

export interface RepoRef {
  owner: string;
  repo: string;
  fullName: string;
}

export interface GitHubTreeEntry {
  path: string;
  type: string;
  sha: string;
  size?: number;
}

export interface ToolManifestEntry {
  title?: string;
  category?: string;
  description?: string;
}

const MAX_TOOL_BYTES = 25 * 1024 * 1024; // 25 MiB cap per HTML tool
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

export function parseGitHubRepoInput(raw: string): RepoRef {
  const input = String(raw || '').trim();
  if (!input) throw new GitHubSyncError(400, 'Repository is required (e.g. owner/repo)');

  let pathPart = input;
  const sshMatch = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(input);
  if (sshMatch) {
    pathPart = `${sshMatch[1]}/${sshMatch[2]}`;
  } else if (/^https?:\/\//i.test(input)) {
    let parsed: URL;
    try {
      parsed = new URL(input);
    } catch {
      throw new GitHubSyncError(400, 'Invalid GitHub repository URL');
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      throw new GitHubSyncError(400, 'Only github.com repositories are supported');
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) throw new GitHubSyncError(400, 'Expected https://github.com/owner/repo');
    pathPart = `${parts[0]}/${parts[1]}`;
  }

  pathPart = pathPart.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  const segs = pathPart.split('/').filter(Boolean);
  if (segs.length !== 2 || !SEGMENT_RE.test(segs[0]) || !SEGMENT_RE.test(segs[1])) {
    throw new GitHubSyncError(400, 'Repository must be in "owner/repo" format');
  }
  return { owner: segs[0], repo: segs[1], fullName: `${segs[0]}/${segs[1]}` };
}

export function normalizePathPrefix(raw: string | undefined | null): string {
  const cleaned = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned) return '';
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..')) {
    throw new GitHubSyncError(400, 'Path prefix cannot contain "." or ".."');
  }
  return parts.join('/');
}

export function normalizeBranch(raw: string | undefined | null): string {
  const branch = String(raw || 'main').trim();
  if (!branch || branch.length > 200 || /[\s~^:?*\[\\]/.test(branch) || branch.includes('..')) {
    throw new GitHubSyncError(400, 'Invalid git branch name');
  }
  return branch;
}

function encodeBranchPath(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

async function githubFetch(url: string, token: string, accept = 'application/vnd.github+json'): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': 'DropVault-Tools-Sync/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(url, { headers });
  } catch {
    throw new GitHubSyncError(502, 'Could not reach GitHub API');
  }

  if (res.status === 401) {
    throw new GitHubSyncError(401, 'GitHub authentication failed — check your Personal Access Token');
  }
  if (res.status === 403) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    if (remaining === '0') {
      throw new GitHubSyncError(429, 'GitHub API rate limit exceeded — try again shortly');
    }
    throw new GitHubSyncError(403, 'GitHub access denied — ensure your PAT has "Contents: Read-only" on this repo');
  }
  if (res.status === 404) {
    throw new GitHubSyncError(404, 'GitHub repository or branch not found (for private repos, attach a PAT with Contents: Read access)');
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new GitHubSyncError(502, `GitHub API error (${res.status})${detail ? `: ${detail.slice(0, 140)}` : ''}`);
  }
  return res;
}

export async function testGitHubRepoAccess(opts: { repo: string; branch?: string; token: string }) {
  const ref = parseGitHubRepoInput(opts.repo);
  const repoRes = await githubFetch(`https://api.github.com/repos/${ref.owner}/${ref.repo}`, opts.token);
  const repoJson = await repoRes.json() as any;
  const branch = normalizeBranch(opts.branch || repoJson.default_branch || 'main');

  const branchRes = await githubFetch(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/branches/${encodeBranchPath(branch)}`,
    opts.token
  );
  const branchJson = await branchRes.json() as any;

  return {
    repo: repoJson.full_name || ref.fullName,
    branch,
    defaultBranch: repoJson.default_branch || 'main',
    isPrivate: Boolean(repoJson.private),
    commitSha: String(branchJson?.commit?.sha || ''),
    treeSha: String(branchJson?.commit?.commit?.tree?.sha || ''),
  };
}

export async function fetchRepoTree(opts: { repo: string; branch: string; token: string }) {
  const ref = parseGitHubRepoInput(opts.repo);
  const branch = normalizeBranch(opts.branch);

  const branchRes = await githubFetch(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/branches/${encodeBranchPath(branch)}`,
    opts.token
  );
  const branchJson = await branchRes.json() as any;
  const commitSha = String(branchJson?.commit?.sha || '');
  const treeSha = String(branchJson?.commit?.commit?.tree?.sha || commitSha);
  if (!treeSha) throw new GitHubSyncError(502, 'GitHub branch response missing tree SHA');

  const treeRes = await githubFetch(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
    opts.token
  );
  const treeJson = await treeRes.json() as any;
  const entries: GitHubTreeEntry[] = Array.isArray(treeJson?.tree) ? treeJson.tree : [];

  return { commitSha, treeSha, truncated: Boolean(treeJson?.truncated), entries };
}

export async function fetchBranchCommitSha(opts: { repo: string; branch: string; token: string }): Promise<string> {
  const ref = parseGitHubRepoInput(opts.repo);
  const branch = normalizeBranch(opts.branch);
  const res = await githubFetch(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/branches/${encodeBranchPath(branch)}`,
    opts.token
  );
  const data = await res.json() as any;
  return String(data?.commit?.sha || '');
}

export async function fetchRepoBlob(opts: { repo: string; sha: string; token: string }): Promise<Uint8Array> {
  const ref = parseGitHubRepoInput(opts.repo);
  const res = await githubFetch(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/git/blobs/${encodeURIComponent(opts.sha)}`,
    opts.token,
    'application/vnd.github.raw+json'
  );
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > MAX_TOOL_BYTES) {
    throw new GitHubSyncError(413, `HTML tool exceeds ${Math.round(MAX_TOOL_BYTES / (1024 * 1024))} MB limit`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_TOOL_BYTES) {
    throw new GitHubSyncError(413, `HTML tool exceeds ${Math.round(MAX_TOOL_BYTES / (1024 * 1024))} MB limit`);
  }
  return bytes;
}

export function filterHtmlToolEntries(entries: GitHubTreeEntry[], pathPrefix: string): GitHubTreeEntry[] {
  const prefix = pathPrefix ? `${pathPrefix}/` : '';
  return entries.filter((entry) => {
    if (entry.type !== 'blob' || !entry.path || !entry.sha) return false;
    if (prefix && !entry.path.startsWith(prefix)) return false;
    const rel = prefix ? entry.path.slice(prefix.length) : entry.path;
    const segs = rel.split('/');
    if (segs.some((s) => !s || s.startsWith('.') || s === 'node_modules')) return false;
    return /\.html?$/i.test(segs[segs.length - 1]);
  });
}

export function inferCategoryFromPath(relPath: string): string {
  const segs = relPath.split('/').filter(Boolean);
  if (segs.length <= 1) return 'General';
  return segs[0]
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .slice(0, 60) || 'General';
}

function readHtmlMetaTag(head: string, names: string[]): string {
  const metaRe = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(head))) {
    const tag = m[0];
    const nameMatch = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const nameVal = (nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? '').trim().toLowerCase();
    if (!names.includes(nameVal)) continue;
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const val = (contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '').trim();
    if (val) return val;
  }
  return '';
}

export function extractHtmlToolMeta(
  htmlText: string,
  relPath: string,
  manifestEntry?: ToolManifestEntry
): { title: string; category: string; description: string } {
  const head = htmlText.slice(0, 32768);
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head);
  const htmlTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
  const metaTitle = readHtmlMetaTag(head, ['tool-title']);
  const metaCategory = readHtmlMetaTag(head, ['tool-category', 'category']);
  const metaDesc = readHtmlMetaTag(head, ['tool-description', 'description']);
  const fileBase = (relPath.split('/').pop() || relPath).replace(/\.html?$/i, '');

  return {
    title: (manifestEntry?.title || metaTitle || htmlTitle || fileBase).trim().slice(0, 200),
    category: (manifestEntry?.category || metaCategory || inferCategoryFromPath(relPath)).trim().slice(0, 60),
    description: (manifestEntry?.description || metaDesc || '').trim().slice(0, 500),
  };
}

export function parseToolsManifest(rawText: string, pathPrefix: string): Map<string, ToolManifestEntry> {
  const map = new Map<string, ToolManifestEntry>();
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return map;
  }

  const addEntry = (rawPath: string, item: any) => {
    if (!rawPath || !item || typeof item !== 'object') return;
    const clean = String(rawPath).replace(/\\/g, '/').replace(/^\/+/, '');
    const entry: ToolManifestEntry = {
      title: typeof item.title === 'string' ? item.title : undefined,
      category: typeof item.category === 'string' ? item.category : undefined,
      description: typeof item.description === 'string' ? item.description : undefined,
    };
    map.set(clean, entry);
    if (pathPrefix && !clean.startsWith(`${pathPrefix}/`)) {
      map.set(`${pathPrefix}/${clean}`, entry);
    }
  };

  if (Array.isArray(parsed?.tools)) {
    for (const item of parsed.tools) addEntry(item?.path || item?.file, item);
  } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [key, val] of Object.entries(parsed)) addEntry(key, val);
  }
  return map;
}

export async function verifyGitHubWebhookSignature(
  rawBody: ArrayBuffer,
  signatureHeader: string | undefined,
  secret: string
): Promise<boolean> {
  if (!secret || !signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const hex = signatureHeader.slice(7).trim();
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return false;

  const sigBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    sigBytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify('HMAC', key, sigBytes, rawBody);
}
