import { api } from '../api.js';
import { icons } from '../utils/icons.js';
import { formatDate } from '../utils/formatters.js';
import { escapeHtml } from '../utils/packagerTemplate.js';
import { openToolUploadModal } from '../components/toolUploadModal.js';
import { openGitHubToolsModal } from '../components/githubToolsModal.js';
import { refreshStorageMeter, confirmDialog } from '../components/ui.js';
import { hasAnySubfolders, matchesFolderPill } from '../utils/toolFolders.js';
import {
    getToolUpdateInfo,
    parseToolMeta,
    renderExplorerView,
    renderFolderToolbar,
    renderGroupedFolders,
    renderToolCard,
} from '../components/toolFolderView.js';

function buildToolViewUrl(tool) {
    const meta = parseToolMeta(tool);
    const ver = tool.tool_source_sha || meta.source_sha || meta.source_updated_at || '';
    const base = `/api/files/${encodeURIComponent(tool.id)}/view`;
    return ver ? `${base}?v=${encodeURIComponent(String(ver).slice(0, 12))}` : base;
}

function renderSyncSummaryHtml(source) {
    const sum = source?.last_sync_summary;
    if (!source?.last_synced_at) return 'Not synced yet';
    if (source.last_sync_status === 'error') {
        return escapeHtml(`Sync error: ${sum?.error || 'Check repository settings'}`);
    }
    const shaSuffix = source.last_commit_sha ? ` · ${source.last_commit_sha.slice(0, 7)}` : '';
    const when = formatDate(source.last_synced_at);
    return `<span data-live-time="${escapeHtml(source.last_synced_at)}" data-live-prefix="Synced " data-live-suffix="${escapeHtml(shaSuffix)}">Synced ${escapeHtml(when)}${escapeHtml(shaSuffix)}</span>`;
}

function openInAppToolRunner(tool, { showModal, hideModal }) {
    const meta = parseToolMeta(tool);
    const title = meta.title || tool.name;
    const viewUrl = buildToolViewUrl(tool);
    const shortSha = (tool.tool_source_sha || meta.source_sha || '').slice(0, 7);
    const upd = getToolUpdateInfo(tool, meta);
    const versionBits = [tool.name];
    if (upd.revision > 1) versionBits.push(`v${upd.revision}`);
    if (shortSha) versionBits.push(shortSha);
    if (upd.hasBeenPatched && upd.effectiveDate) versionBits.push(`Updated ${formatDate(upd.effectiveDate)}`);
    else versionBits.push('Client-side in-browser execution');

    showModal(`
        <div class="tool-runner-wide">
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.tool}</div>
                    <div>
                        <h3 class="modal-title">${escapeHtml(title)}</h3>
                        <p class="modal-subtitle">${escapeHtml(versionBits.join(' · '))}</p>
                    </div>
                </div>
                <div class="flex items-center gap-2">
                    <a href="${escapeHtml(viewUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">${icons.eye} <span>Open Tab</span></a>
                    <button type="button" class="modal-close-trigger" id="tool-runner-close" aria-label="Close">${icons.x}</button>
                </div>
            </div>
            <iframe src="${escapeHtml(viewUrl)}" class="tool-runner-iframe" title="${escapeHtml(title)}"></iframe>
        </div>
    `);
    document.getElementById('tool-runner-close')?.addEventListener('click', hideModal);
}

function renderGitHubBanner(source, isSyncing) {
    if (!source) return '';
    const isErr = source.last_sync_status === 'error';
    const pathLabel = source.path_prefix ? `/${source.path_prefix}` : '';
    const statusHtml = renderSyncSummaryHtml(source);

    return `
        <div class="gh-sync-banner ${isErr ? 'has-error' : ''}" id="gh-sync-banner">
            <div class="gh-sync-banner-info">
                <div class="gh-sync-icon">${icons.github}</div>
                <div class="gh-sync-details">
                    <div class="gh-sync-title-row">
                        <span class="gh-sync-repo">${escapeHtml(source.repo)}${escapeHtml(pathLabel)}</span>
                        <span class="gh-branch-pill">${icons.gitBranch} <span>${escapeHtml(source.branch)}</span></span>
                        ${source.auto_sync_cron ? `<span class="gh-cron-pill">Auto-sync</span>` : ''}
                    </div>
                    <div class="gh-sync-meta ${isErr ? 'error' : ''}">${statusHtml}</div>
                </div>
            </div>
            <div class="gh-sync-banner-actions">
                <button type="button" id="gh-sync-now-btn" class="btn btn-secondary btn-sm" ${isSyncing ? 'disabled' : ''}>
                    <span class="${isSyncing ? 'gh-spin' : ''}">${icons.refreshCw}</span>
                    <span>${isSyncing ? 'Syncing...' : 'Sync Now'}</span>
                </button>
                <button type="button" id="gh-config-btn" class="btn btn-ghost btn-sm">
                    ${icons.settings} <span>Repo &amp; Webhook</span>
                </button>
            </div>
        </div>
    `;
}

export async function renderTools(appEl, helpers) {
    const { renderSidebar, bindCommonEvents, showToast } = helpers;

    appEl.innerHTML = `
        <div class="app-layout">
            ${renderSidebar('tools')}
            <main class="main-content">
                <header class="top-nav-bar">
                    <div class="top-nav-left flex items-center gap-3">
                        <div class="view-header-title">
                            <div class="flex items-center gap-2.5">
                                <h1>Tools</h1>
                                <span class="badge-counter" id="tools-count-badge">0 tools</span>
                            </div>
                            <span class="view-header-subtitle">Browser-only HTML tools — runs 100% locally in your browser</span>
                        </div>
                        <div class="search-command-bar" style="margin-left: 1rem;">
                            <span class="search-icon">${icons.search}</span>
                            <input type="text" id="tools-search-input" placeholder="Search HTML tools..." autocomplete="off">
                            <button type="button" class="search-shortcut search-clear-btn" id="tools-search-clear" style="display:none;" aria-label="Clear search">${icons.x}</button>
                        </div>
                    </div>
                    <div class="top-nav-right flex items-center gap-2.5">
                        <button type="button" id="connect-github-btn" class="btn btn-secondary flex items-center gap-2">
                            ${icons.github} <span>Connect GitHub</span>
                        </button>
                        <button type="button" id="upload-tool-btn" class="btn btn-primary flex items-center gap-2">
                            ${icons.uploadCloud} <span>Upload HTML Tool</span>
                        </button>
                    </div>
                </header>

                <div class="content-area" id="tools-drop-target" style="position: relative;">
                    <div id="tools-drop-overlay" class="temp-drop-overlay">
                        <div class="temp-drop-overlay-inner">
                            <div class="drop-icon-pulse">${icons.tool}</div>
                            <h2 style="margin: 0.75rem 0 0.25rem 0;">Drop HTML tool to upload</h2>
                            <p style="color: var(--text-secondary); margin: 0; font-size: 0.9rem;">Runs 100% inside your browser when clicked</p>
                        </div>
                    </div>

                    <div id="tools-github-banner"></div>
                    <div id="tools-grid-container" class="mb-4">
                        <div class="dv-skeleton-grid" aria-busy="true" aria-label="Loading tools">
                            <div class="dv-skeleton-card"></div>
                            <div class="dv-skeleton-card"></div>
                            <div class="dv-skeleton-card"></div>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    `;
    bindCommonEvents();

    window._toolsViewCleanup?.();
    let tools = [];
    let githubSource = null;
    let isSyncing = false;
    let searchQuery = '';
    let viewMode = localStorage.getItem('dv_tools_view') === 'explorer' ? 'explorer' : 'folders';
    let activeFolderFilter = null;
    let explorerPath = '';
    let lastRefreshAt = 0;
    const collapsedFolders = new Set();
    const seenToolShas = new Map();
    const justUpdatedIds = new Set();

    const bannerEl = document.getElementById('tools-github-banner');
    const container = document.getElementById('tools-grid-container');
    const countBadge = document.getElementById('tools-count-badge');
    const searchInput = document.getElementById('tools-search-input');
    const searchClear = document.getElementById('tools-search-clear');
    const connectGithubBtn = document.getElementById('connect-github-btn');

    const openToolTab = (tool) => {
        window.open(buildToolViewUrl(tool), '_blank');
    };

    const launchGitHubModal = () => {
        openGitHubToolsModal({ api, source: githubSource, onChanged: refreshTools }, helpers);
    };

    const triggerGitHubSync = async () => {
        if (isSyncing || !githubSource) return;
        isSyncing = true;
        renderBanner();
        try {
            const res = await api.syncGitHubTools(false);
            githubSource = res.source;
            const s = res.sync || {};
            const changes = [
                s.added ? `${s.added} added` : '',
                s.updated ? `${s.updated} updated` : '',
                s.removed ? `${s.removed} removed` : '',
            ].filter(Boolean);
            showToast(changes.length ? `GitHub synced: ${changes.join(', ')}` : `GitHub synced — all ${s.total ?? tools.length} tools up to date`);
            await refreshTools();
        } catch (err) {
            showToast(err.message || 'GitHub sync failed', 'error');
            await refreshTools();
        } finally {
            isSyncing = false;
            renderBanner();
        }
    };

    const renderBanner = () => {
        connectGithubBtn.querySelector('span').textContent = githubSource ? 'GitHub Repo' : 'Connect GitHub';
        bannerEl.innerHTML = renderGitHubBanner(githubSource, isSyncing);
        document.getElementById('gh-sync-now-btn')?.addEventListener('click', triggerGitHubSync);
        document.getElementById('gh-config-btn')?.addEventListener('click', launchGitHubModal);
    };

    const bindToolCardEvents = () => {
        const findTool = (id) => tools.find((x) => x.id === id);

        container.querySelectorAll('.html-tool-card').forEach((card) => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('button')) return;
                const tool = findTool(card.dataset.toolId);
                if (tool) openToolTab(tool);
            });
            card.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && e.target === card) {
                    const tool = findTool(card.dataset.toolId);
                    if (tool) openToolTab(tool);
                }
            });
        });

        container.querySelectorAll('.open-tool-btn').forEach((b) => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const tool = findTool(b.dataset.id);
            if (tool) openToolTab(tool);
        }));

        container.querySelectorAll('.inapp-tool-btn').forEach((b) => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const tool = findTool(b.dataset.id);
            if (tool) openInAppToolRunner(tool, helpers);
        }));

        container.querySelectorAll('.sync-tool-btn').forEach((b) => b.addEventListener('click', async (e) => {
            e.stopPropagation();
            const tool = findTool(b.dataset.id);
            if (!tool) return;
            b.disabled = true;
            b.classList.add('gh-spin');
            try {
                const res = await api.syncSingleGitHubTool(tool.id);
                showToast(res.updated ? `Updated "${tool.name}" from GitHub` : `"${tool.name}" is already up to date`);
                await refreshTools();
            } catch (err) {
                showToast(err.message || 'Failed to sync tool', 'error');
                b.disabled = false;
                b.classList.remove('gh-spin');
            }
        }));

        container.querySelectorAll('.edit-tool-btn').forEach((b) => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const tool = findTool(b.dataset.id);
            if (tool) openToolUploadModal({ api, editTool: tool, onSaved: refreshTools }, helpers);
        }));

        container.querySelectorAll('.download-tool-btn').forEach((b) => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const tool = findTool(b.dataset.id);
            if (!tool) return;
            const a = document.createElement('a');
            a.href = `/api/files/${encodeURIComponent(tool.id)}/content`;
            a.download = tool.name;
            document.body.appendChild(a);
            a.click();
            a.remove();
        }));

        container.querySelectorAll('.del-tool-btn').forEach((b) => b.addEventListener('click', async (e) => {
            e.stopPropagation();
            const tool = findTool(b.dataset.id);
            if (!tool) return;
            const ok = await confirmDialog({
                title: 'Delete HTML tool?',
                message: `Permanently remove "${tool.name}" from DropVault?`,
                confirmLabel: 'Delete Tool',
                danger: true,
            });
            if (!ok) return;
            try {
                await api.deleteFile(tool.id);
                showToast('HTML tool deleted');
                await refreshTools();
            } catch {
                showToast('Failed to delete tool', 'error');
            }
        }));
    };

    const renderGrid = () => {
        const pathPrefix = githubSource?.path_prefix || '';
        const q = searchQuery.toLowerCase();
        const searchMatched = tools.filter((t) => {
            if (!q) return true;
            const meta = parseToolMeta(t);
            return [t.name, t.tool_source_path, meta.title, meta.category, meta.description]
                .some((v) => String(v || '').toLowerCase().includes(q));
        });

        countBadge.textContent = `${tools.length} tool${tools.length === 1 ? '' : 's'}`;

        if (tools.length === 0) {
            container.innerHTML = `
                <div class="temp-empty-hero" style="margin: 1rem auto 2rem;">
                    <div class="temp-empty-pulse-badge"><span class="temp-pulse-ring"></span>${icons.tool}</div>
                    <h2 class="temp-empty-hero-title">Browser-Only HTML Tools</h2>
                    <p class="temp-empty-hero-sub">
                        Connect a private GitHub repo to keep all your standalone HTML tools synced automatically whenever you patch them, or upload individual files directly.
                    </p>
                    <div class="flex items-center justify-center gap-2.5 mt-3 flex-wrap">
                        <button type="button" class="btn btn-primary" id="tools-empty-github">${icons.github} <span>Connect GitHub Repo</span></button>
                        <button type="button" class="btn btn-secondary" id="tools-empty-upload">${icons.uploadCloud} <span>Upload HTML Tool</span></button>
                    </div>
                </div>
            `;
            document.getElementById('tools-empty-github')?.addEventListener('click', launchGitHubModal);
            document.getElementById('tools-empty-upload')?.addEventListener('click', () => launchUpload());
            return;
        }

        const useFolderLayout = hasAnySubfolders(tools, pathPrefix);
        if (!useFolderLayout) {
            if (searchMatched.length === 0) {
                container.innerHTML = `<div class="empty-state-box" style="padding:2rem 1rem;"><h3 class="empty-title">No matching tools</h3><p class="empty-sub">Adjust your search filter.</p></div>`;
                return;
            }
            container.innerHTML = `<div class="temp-grid-layout">${searchMatched.map((t) => renderToolCard(t, justUpdatedIds)).join('')}</div>`;
            bindToolCardEvents();
            return;
        }

        const toolbarHtml = renderFolderToolbar({ tools, pathPrefix, viewMode, activeFolderFilter });
        let bodyHtml = '';

        if (q) {
            bodyHtml = searchMatched.length === 0
                ? `<div class="empty-state-box" style="padding:2rem 1rem;"><h3 class="empty-title">No matching tools</h3><p class="empty-sub">Adjust your search filter.</p></div>`
                : renderGroupedFolders({ filteredTools: searchMatched, pathPrefix, collapsedFolders: new Set(), justUpdatedIds });
        } else if (viewMode === 'explorer') {
            bodyHtml = renderExplorerView({
                tools,
                pathPrefix,
                explorerPath,
                repoName: githubSource?.repo || '',
                justUpdatedIds,
            });
        } else {
            const folderFiltered = activeFolderFilter === null
                ? searchMatched
                : searchMatched.filter((t) => matchesFolderPill(t, activeFolderFilter, pathPrefix));
            bodyHtml = folderFiltered.length === 0
                ? `<div class="empty-state-box" style="padding:2rem 1rem;"><h3 class="empty-title">No tools in this folder</h3><p class="empty-sub">Select another folder or clear the filter.</p></div>`
                : renderGroupedFolders({ filteredTools: folderFiltered, pathPrefix, collapsedFolders, justUpdatedIds });
        }

        container.innerHTML = `${toolbarHtml}${bodyHtml}`;

        // Bind folder toolbar & explorer controls
        container.querySelectorAll('#tools-view-mode .segment-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                viewMode = btn.dataset.mode === 'explorer' ? 'explorer' : 'folders';
                localStorage.setItem('dv_tools_view', viewMode);
                renderGrid();
            });
        });

        container.querySelectorAll('.tools-folder-pill').forEach((pill) => {
            pill.addEventListener('click', () => {
                const key = pill.dataset.folderPill;
                activeFolderFilter = key === '__all__' ? null : key;
                renderGrid();
            });
        });

        container.querySelectorAll('[data-folder-toggle]').forEach((hdr) => {
            hdr.addEventListener('click', () => {
                const key = hdr.dataset.folderToggle;
                if (collapsedFolders.has(key)) collapsedFolders.delete(key);
                else collapsedFolders.add(key);
                renderGrid();
            });
        });

        container.querySelectorAll('[data-explorer-path]').forEach((el) => {
            el.addEventListener('click', () => {
                explorerPath = el.dataset.explorerPath || '';
                renderGrid();
            });
        });

        bindToolCardEvents();
    };

    const refreshLiveTimes = () => {
        if (!document.body.contains(container)) {
            window._toolsViewCleanup?.();
            return;
        }
        document.querySelectorAll('#tools-drop-target [data-live-time]').forEach((el) => {
            const raw = el.dataset.liveTime;
            if (!raw) return;
            const prefix = el.dataset.livePrefix || '';
            const suffix = el.dataset.liveSuffix || '';
            el.textContent = `${prefix}${formatDate(raw)}${suffix}`;
        });
    };

    const refreshTools = async ({ silent = false } = {}) => {
        try {
            const [toolsRes, ghRes] = await Promise.all([
                api.getBrowserTools(),
                api.getGitHubToolsSource().catch(() => ({ source: null })),
            ]);
            const nextTools = toolsRes.files || [];
            if (seenToolShas.size > 0) {
                for (const t of nextTools) {
                    const prevSha = seenToolShas.get(t.id);
                    if (prevSha && t.tool_source_sha && prevSha !== t.tool_source_sha) {
                        justUpdatedIds.add(t.id);
                    }
                }
            }
            seenToolShas.clear();
            for (const t of nextTools) {
                if (t.tool_source_sha) seenToolShas.set(t.id, t.tool_source_sha);
            }
            tools = nextTools;
            githubSource = ghRes?.source || null;
            lastRefreshAt = Date.now();
            refreshStorageMeter();
            renderBanner();
            renderGrid();
        } catch {
            if (!silent) showToast('Failed to load HTML tools', 'error');
        }
    };

    const liveTimer = setInterval(refreshLiveTimes, 30000);
    const onVisibilityChange = () => {
        if (document.visibilityState !== 'visible') return;
        if (!document.body.contains(container)) {
            window._toolsViewCleanup?.();
            return;
        }
        refreshLiveTimes();
        if (Date.now() - lastRefreshAt > 10000) {
            refreshTools({ silent: true });
        }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window._toolsViewCleanup = () => {
        clearInterval(liveTimer);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window._toolsViewCleanup = null;
    };

    const launchUpload = (initialFile = null) => {
        openToolUploadModal({ api, initialFile, onSaved: refreshTools }, helpers);
    };

    connectGithubBtn.addEventListener('click', launchGitHubModal);
    document.getElementById('upload-tool-btn').addEventListener('click', () => launchUpload());
    searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value.trim();
        searchClear.style.display = searchQuery ? 'inline-flex' : 'none';
        renderGrid();
    });
    searchClear.addEventListener('click', () => {
        searchInput.value = '';
        searchQuery = '';
        searchClear.style.display = 'none';
        renderGrid();
    });

    const dropTarget = document.getElementById('tools-drop-target');
    const dropOverlay = document.getElementById('tools-drop-overlay');
    let dragDepth = 0;
    const isFileDrag = (e) => e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files');
    dropTarget.addEventListener('dragenter', (e) => { if (isFileDrag(e)) { dragDepth++; dropOverlay.classList.add('active'); } });
    dropTarget.addEventListener('dragover', (e) => { if (isFileDrag(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    dropTarget.addEventListener('dragleave', (e) => { if (isFileDrag(e) && --dragDepth <= 0) { dragDepth = 0; dropOverlay.classList.remove('active'); } });
    dropTarget.addEventListener('drop', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepth = 0;
        dropOverlay.classList.remove('active');
        const file = e.dataTransfer.files?.[0];
        if (file) launchUpload(file);
    });

    await refreshTools();
}
