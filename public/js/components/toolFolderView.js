import { icons } from '../utils/icons.js';
import { formatSize, formatDate } from '../utils/formatters.js';
import { escapeHtml } from '../utils/packagerTemplate.js';
import {
    LOCAL_FOLDER_KEY,
    buildFolderGroups,
    getExplorerLevel,
    getTopLevelFolderPills,
} from '../utils/toolFolders.js';

const RECENT_UPDATE_WINDOW_MS = 30 * 60 * 1000; // 30 minutes

export function parseToolMeta(file) {
    if (!file?.pkg_meta) return {};
    try { return JSON.parse(file.pkg_meta) || {}; } catch { return {}; }
}

export function parseTimestampMs(dateString) {
    if (!dateString) return NaN;
    const str = String(dateString);
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(str)
        ? `${str.replace(' ', 'T')}Z`
        : str;
    return Date.parse(normalized);
}

export function getToolUpdateInfo(tool, meta = parseToolMeta(tool), justUpdatedIds = new Set()) {
    const updatedAt = meta.source_updated_at || meta.source_synced_at || null;
    const effectiveDate = updatedAt || tool.created_at;
    const revision = Number(meta.source_revision || 0);
    const updatedMs = parseTimestampMs(updatedAt);
    const createdMs = parseTimestampMs(tool.created_at);
    const hasBeenPatched = revision > 1
        || justUpdatedIds.has(tool.id)
        || (Number.isFinite(updatedMs) && Number.isFinite(createdMs) && (updatedMs - createdMs) > 5000);
    const isRecent = hasBeenPatched && (
        justUpdatedIds.has(tool.id)
        || (Number.isFinite(updatedMs) && (Date.now() - updatedMs) <= RECENT_UPDATE_WINDOW_MS)
    );
    const exactTitle = Number.isFinite(updatedMs)
        ? `${hasBeenPatched ? 'Updated' : 'Synced'} ${new Date(updatedMs).toLocaleString()}`
        : '';

    return { updatedAt, effectiveDate, revision, hasBeenPatched, isRecent, exactTitle };
}

export function renderToolCard(tool, justUpdatedIds = new Set()) {
    const meta = parseToolMeta(tool);
    const title = meta.title || tool.name.replace(/\.html?$/i, '');
    const category = meta.category || 'General';
    const desc = meta.description || 'Client-side HTML tool executed completely inside your browser.';
    const isGitHub = Boolean(tool.tool_source_id || meta.source_provider === 'github');
    const sourcePath = tool.tool_source_path || meta.source_path || '';
    const shortSha = (tool.tool_source_sha || meta.source_sha || '').slice(0, 7);
    const upd = getToolUpdateInfo(tool, meta, justUpdatedIds);
    const datePrefix = upd.hasBeenPatched ? 'Updated ' : '';

    return `
        <div class="temp-file-card html-tool-card ${upd.isRecent ? 'is-recently-updated' : ''}" data-tool-id="${escapeHtml(tool.id)}" role="button" tabindex="0">
            <div class="temp-file-card-header">
                <div class="flex items-center gap-1.5" style="min-width:0;flex-wrap:wrap;">
                    <span class="temp-policy-badge html-tool-badge">${escapeHtml(category)}</span>
                    ${upd.isRecent ? `
                        <span class="gh-updated-pill" title="${escapeHtml(upd.exactTitle)}">
                            <span class="gh-updated-dot"></span>
                            <span data-live-time="${escapeHtml(upd.effectiveDate)}" data-live-prefix="Updated · ">Updated · ${escapeHtml(formatDate(upd.effectiveDate))}</span>
                        </span>
                    ` : ''}
                </div>
                <span class="html-date-tag" title="${escapeHtml(upd.exactTitle)}">
                    ${formatSize(tool.size)} · <span data-live-time="${escapeHtml(upd.effectiveDate)}" data-live-prefix="${escapeHtml(datePrefix)}">${escapeHtml(datePrefix)}${escapeHtml(formatDate(upd.effectiveDate))}</span>
                </span>
            </div>

            <div class="temp-file-main-body">
                <div class="temp-file-icon-box file-badge-code">${icons.tool}</div>
                <div class="temp-file-details">
                    <div class="temp-file-title" title="${escapeHtml(title)}">${escapeHtml(title)}</div>
                    <div class="temp-file-meta-line" title="${escapeHtml(sourcePath || tool.name)}">${escapeHtml(tool.name)}</div>
                    ${isGitHub ? `
                        <div class="gh-tool-origin" title="${escapeHtml(sourcePath)}${shortSha ? ` (${shortSha})` : ''}${upd.exactTitle ? ` · ${escapeHtml(upd.exactTitle)}` : ''}">
                            ${icons.github}
                            <span class="gh-tool-origin-path">${escapeHtml(sourcePath || 'GitHub')}</span>
                            ${upd.revision > 1 ? `<span class="gh-tool-rev">v${upd.revision}</span>` : ''}
                            ${shortSha ? `<span class="gh-tool-origin-sha">${escapeHtml(shortSha)}</span>` : ''}
                        </div>
                    ` : ''}
                    <p class="html-tool-desc">${escapeHtml(desc)}</p>
                </div>
            </div>

            <div class="html-card-primary-actions mt-2">
                <button type="button" class="btn btn-primary btn-sm open-tool-btn" data-id="${escapeHtml(tool.id)}">${icons.eye} <span>Open Tool</span></button>
                <button type="button" class="btn btn-secondary btn-sm inapp-tool-btn" data-id="${escapeHtml(tool.id)}">${icons.fileCode} <span>In-App</span></button>
            </div>

            <div class="temp-actions-footer mt-2">
                ${isGitHub ? `<button type="button" class="btn-icon sync-tool-btn" data-id="${escapeHtml(tool.id)}" title="Sync latest from GitHub" aria-label="Sync tool from GitHub">${icons.refreshCw}</button>` : ''}
                <button type="button" class="btn-icon edit-tool-btn" data-id="${escapeHtml(tool.id)}" title="Edit details" aria-label="Edit tool">${icons.edit3}</button>
                <button type="button" class="btn-icon download-tool-btn" data-id="${escapeHtml(tool.id)}" title="Download .html" aria-label="Download tool">${icons.download}</button>
                <button type="button" class="btn-icon del-tool-btn danger" data-id="${escapeHtml(tool.id)}" title="Delete" aria-label="Delete tool">${icons.trash2}</button>
            </div>
        </div>
    `;
}

export function renderFolderToolbar({ tools, pathPrefix, viewMode, activeFolderFilter }) {
    const pills = getTopLevelFolderPills(tools, pathPrefix);

    return `
        <div class="tools-folder-toolbar" id="tools-folder-toolbar">
            <div class="tools-folder-pills">
                ${viewMode === 'folders' ? `
                    <button type="button" class="tools-folder-pill ${activeFolderFilter === null ? 'active' : ''}" data-folder-pill="__all__">
                        <span>All</span>
                        <span class="tools-pill-count">${tools.length}</span>
                    </button>
                    ${pills.map((p) => `
                        <button type="button" class="tools-folder-pill ${activeFolderFilter === p.key ? 'active' : ''}" data-folder-pill="${escapeHtml(p.key)}">
                            ${p.isLocal ? icons.uploadCloud : icons.folder}
                            <span>${escapeHtml(p.label)}</span>
                            <span class="tools-pill-count">${p.count}</span>
                        </button>
                    `).join('')}
                ` : `<span class="tools-explorer-hint">${icons.folder} <span>Browsing GitHub repository folders</span></span>`}
            </div>
            <div class="segmented-control" id="tools-view-mode">
                <button type="button" class="segment-btn ${viewMode === 'folders' ? 'active' : ''}" data-mode="folders" title="Grouped by GitHub folder">
                    ${icons.list} <span>Folders</span>
                </button>
                <button type="button" class="segment-btn ${viewMode === 'explorer' ? 'active' : ''}" data-mode="explorer" title="Browse folder tree">
                    ${icons.folder} <span>Explorer</span>
                </button>
            </div>
        </div>
    `;
}

export function renderGroupedFolders({ filteredTools, pathPrefix, collapsedFolders, justUpdatedIds = new Set() }) {
    const groups = buildFolderGroups(filteredTools, pathPrefix);
    return `
        <div class="tools-folder-groups">
            ${groups.map((g) => {
                const isCollapsed = collapsedFolders.has(g.key);
                const pathHtml = g.segments.length
                    ? g.segments.map((seg) => `<span class="tools-folder-seg">${escapeHtml(seg)}</span>`).join(`<span class="tools-folder-sep">/</span>`)
                    : `<span class="tools-folder-seg">${escapeHtml(g.label)}</span>`;

                return `
                    <section class="tools-folder-group ${isCollapsed ? 'collapsed' : ''}" data-folder-key="${escapeHtml(g.key)}">
                        <button type="button" class="tools-folder-header" data-folder-toggle="${escapeHtml(g.key)}" aria-expanded="${!isCollapsed}">
                            <span class="tools-folder-chevron">${isCollapsed ? icons.chevronRight : icons.chevronDown}</span>
                            <span class="tools-folder-icon ${g.isLocal ? 'is-local' : ''}">${g.isLocal ? icons.uploadCloud : icons.folder}</span>
                            <span class="tools-folder-path">${pathHtml}</span>
                            <span class="tools-folder-count">${g.tools.length} tool${g.tools.length === 1 ? '' : 's'}</span>
                        </button>
                        <div class="tools-folder-body">
                            <div class="temp-grid-layout">${g.tools.map((t) => renderToolCard(t, justUpdatedIds)).join('')}</div>
                        </div>
                    </section>
                `;
            }).join('')}
        </div>
    `;
}

export function renderExplorerView({ tools, pathPrefix, explorerPath, repoName, justUpdatedIds = new Set() }) {
    const { subfolders, directTools } = getExplorerLevel(tools, pathPrefix, explorerPath);
    const rootLabel = repoName || 'Repository Root';

    const crumbs = [{ label: rootLabel, path: '' }];
    if (explorerPath === LOCAL_FOLDER_KEY) {
        crumbs.push({ label: 'Uploaded Locally', path: LOCAL_FOLDER_KEY });
    } else if (explorerPath) {
        const parts = explorerPath.split('/').filter(Boolean);
        let acc = '';
        for (const part of parts) {
            acc = acc ? `${acc}/${part}` : part;
            crumbs.push({ label: part, path: acc });
        }
    }

    return `
        <div class="tools-explorer">
            <nav class="tools-explorer-breadcrumbs" id="tools-explorer-breadcrumbs" aria-label="GitHub folder path">
                ${crumbs.map((c, idx) => {
                    const isLast = idx === crumbs.length - 1;
                    return `
                        ${idx > 0 ? `<span class="tools-crumb-sep">${icons.chevronRight}</span>` : ''}
                        <button type="button" class="tools-crumb-btn ${isLast ? 'current' : ''}" data-explorer-path="${escapeHtml(c.path)}" ${isLast ? 'aria-current="page"' : ''}>
                            ${idx === 0 ? icons.home : icons.folder}
                            <span>${escapeHtml(c.label)}</span>
                        </button>
                    `;
                }).join('')}
            </nav>

            ${subfolders.length > 0 ? `
                <div class="tools-folders-grid mb-4">
                    ${subfolders.map((sf) => {
                        const metaParts = [];
                        if (sf.subfolderCount > 0) metaParts.push(`${sf.subfolderCount} folder${sf.subfolderCount === 1 ? '' : 's'}`);
                        metaParts.push(`${sf.toolCount} tool${sf.toolCount === 1 ? '' : 's'}`);
                        return `
                            <button type="button" class="tools-folder-card" data-explorer-path="${escapeHtml(sf.path)}">
                                <div class="tools-folder-card-icon ${sf.isLocal ? 'is-local' : ''}">${sf.isLocal ? icons.uploadCloud : icons.folder}</div>
                                <div class="tools-folder-card-info">
                                    <div class="tools-folder-card-name" title="${escapeHtml(sf.name)}">${escapeHtml(sf.name)}</div>
                                    <div class="tools-folder-card-meta">${escapeHtml(metaParts.join(' · '))}</div>
                                </div>
                                <span class="tools-folder-card-arrow">${icons.chevronRight}</span>
                            </button>
                        `;
                    }).join('')}
                </div>
            ` : ''}

            ${directTools.length > 0 ? `<div class="temp-grid-layout">${directTools.map((t) => renderToolCard(t, justUpdatedIds)).join('')}</div>` : ''}

            ${subfolders.length === 0 && directTools.length === 0 ? `
                <div class="empty-state-box" style="padding:2rem 1rem;">
                    <h3 class="empty-title">Folder is empty</h3>
                    <p class="empty-sub">No tools found in this folder.</p>
                </div>
            ` : ''}
        </div>
    `;
}
