import { icons } from '../utils/icons.js';
import { formatSize, formatDate, getFileTypeInfo } from '../utils/formatters.js';
import { escapeHtml } from '../utils/packagerTemplate.js';

function getBreadcrumbs(folders, currentFolderId) {
    const byId = new Map(folders.map(f => [f.id, f]));
    const trail = [];
    let cur = currentFolderId;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
        seen.add(cur);
        const folder = byId.get(cur);
        if (!folder) break;
        trail.unshift(folder);
        cur = folder.parent_id;
    }
    return trail;
}

function sortItems(items, sortMode) {
    const list = [...items];
    const [by, order] = sortMode.split('_');
    const dir = order === 'asc' ? 1 : -1;
    list.sort((a, b) => {
        if (by === 'name') return String(a.name || '').localeCompare(String(b.name || '')) * dir;
        if (by === 'size') return ((a.size || 0) - (b.size || 0)) * dir;
        return (new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime()) * dir;
    });
    return list;
}

export function mountVaultFilePicker(hostEl, { dataPromise, initialSelectedId = '', onSelectFile }) {
    if (!hostEl) return;

    const state = {
        loading: true,
        files: [],
        folders: [],
        currentFolderId: null,
        search: '',
        sourceFilter: 'all',
        sortMode: 'date_desc',
        viewMode: localStorage.getItem('dropvault_view_mode') || 'grid',
        selectedId: initialSelectedId,
    };

    hostEl.innerHTML = `
        <div class="vfp-explorer-box">
            <div class="vfp-toolbar">
                <div class="vfp-search-wrap">
                    <span class="vfp-search-icon">${icons.search}</span>
                    <input type="text" id="pkg-vault-search" class="vfp-search-input" placeholder="Search 100+ files across all folders..." autocomplete="off">
                    <button type="button" id="pkg-vault-search-clear" class="vfp-search-clear hidden" aria-label="Clear search">${icons.x}</button>
                </div>
                <div class="segmented-control vfp-filter-seg" id="pkg-vault-filter">
                    <button type="button" class="segment-btn active" data-filter="all">All</button>
                    <button type="button" class="segment-btn" data-filter="files">Files</button>
                    <button type="button" class="segment-btn" data-filter="temp">Temp</button>
                </div>
                <select id="pkg-vault-sort" class="select-pill vfp-sort-select" aria-label="Sort vault files">
                    <option value="date_desc">Newest</option>
                    <option value="name_asc">Name (A–Z)</option>
                    <option value="size_desc">Largest</option>
                    <option value="size_asc">Smallest</option>
                </select>
                <div class="segmented-control" id="pkg-vault-view-seg">
                    <button type="button" class="segment-btn ${state.viewMode === 'grid' ? 'active' : ''}" data-view="grid" title="Grid View">${icons.grid}</button>
                    <button type="button" class="segment-btn ${state.viewMode === 'list' ? 'active' : ''}" data-view="list" title="List View">${icons.list}</button>
                </div>
            </div>
            <div id="pkg-vault-breadcrumbs" class="vfp-breadcrumbs"></div>
            <div id="pkg-vault-browser-grid" class="vfp-stage"></div>
        </div>
    `;

    const breadcrumbsEl = document.getElementById('pkg-vault-breadcrumbs');
    const gridEl = document.getElementById('pkg-vault-browser-grid');
    const searchInput = document.getElementById('pkg-vault-search');
    const searchClear = document.getElementById('pkg-vault-search-clear');

    const getVisibleItems = () => {
        const q = state.search.trim().toLowerCase();
        const filterPool = state.files.filter(f => {
            if (state.sourceFilter === 'files' && f._sourceGroup !== 'All Files') return false;
            if (state.sourceFilter === 'temp' && f._sourceGroup !== 'Temp Files') return false;
            return true;
        });

        if (q) {
            const matchedFolders = state.sourceFilter === 'temp'
                ? []
                : state.folders.filter(d => String(d.name || '').toLowerCase().includes(q));
            const matchedFiles = filterPool.filter(f => (
                [f.name, f._folderPath, f.mime_type, f.notes].some(v => String(v || '').toLowerCase().includes(q))
            ));
            return { folders: sortItems(matchedFolders, 'name_asc'), files: sortItems(matchedFiles, state.sortMode), isSearch: true };
        }

        if (state.sourceFilter === 'temp') {
            return { folders: [], files: sortItems(filterPool, state.sortMode), isSearch: false };
        }

        const visibleFolders = state.folders.filter(d => (d.parent_id || null) === (state.currentFolderId || null));
        const visibleFiles = filterPool.filter(f => {
            if (f._sourceGroup === 'Temp Files') return !state.currentFolderId && state.sourceFilter === 'all';
            return (f.folder_id || null) === (state.currentFolderId || null);
        });
        return { folders: sortItems(visibleFolders, 'name_asc'), files: sortItems(visibleFiles, state.sortMode), isSearch: false };
    };

    const render = () => {
        if (state.loading) {
            breadcrumbsEl.innerHTML = '';
            gridEl.innerHTML = `<div class="vfp-empty">Loading vault files...</div>`;
            return;
        }

        const { folders, files, isSearch } = getVisibleItems();
        if (isSearch) {
            breadcrumbsEl.innerHTML = `<span>${icons.search} <strong>${files.length}</strong> file${files.length === 1 ? '' : 's'} matching "<strong>${escapeHtml(state.search)}</strong>" across all folders</span>`;
        } else if (state.sourceFilter === 'temp') {
            breadcrumbsEl.innerHTML = `<span>${icons.clock} <strong>Temp Files</strong> (${files.length})</span>`;
        } else {
            const trail = getBreadcrumbs(state.folders, state.currentFolderId);
            const parentId = trail.length > 1 ? trail[trail.length - 2].id : null;
            breadcrumbsEl.innerHTML = `
                ${state.currentFolderId ? `<button type="button" class="vfp-crumb-btn" data-folder-nav="${escapeHtml(parentId || '')}" title="Up one folder">${icons.arrowUp}</button>` : ''}
                <button type="button" class="vfp-crumb-btn ${!state.currentFolderId ? 'active' : ''}" data-folder-nav="">${icons.home} <span>Root</span></button>
                ${trail.map(b => `
                    <span class="vfp-crumb-sep">${icons.chevronRight}</span>
                    <button type="button" class="vfp-crumb-btn ${b.id === state.currentFolderId ? 'active' : ''}" data-folder-nav="${escapeHtml(b.id)}">${icons.folder} <span>${escapeHtml(b.name)}</span></button>
                `).join('')}
            `;
        }

        if (folders.length === 0 && files.length === 0) {
            gridEl.innerHTML = `<div class="vfp-empty">${isSearch ? 'No files match your search.' : 'No files in this folder.'}</div>`;
            return;
        }

        if (state.viewMode === 'list') {
            gridEl.innerHTML = `
                <table class="vfp-table">
                    <tbody>
                        ${folders.map(d => `
                            <tr class="vfp-row vfp-folder-row" data-vault-folder-id="${escapeHtml(d.id)}">
                                <td class="vfp-row-icon">${icons.folder}</td>
                                <td class="vfp-row-name">${escapeHtml(d.name)}</td>
                                <td class="vfp-row-meta">Folder</td>
                                <td class="vfp-row-size">—</td>
                            </tr>
                        `).join('')}
                        ${files.map(f => {
                            const info = getFileTypeInfo(f.name);
                            const sel = f.id === state.selectedId ? 'selected' : '';
                            return `
                                <tr class="vfp-row vfp-file-row ${sel}" data-vault-file-id="${escapeHtml(f.id)}">
                                    <td class="vfp-row-icon ${info.colorClass}">${info.iconSvg}</td>
                                    <td class="vfp-row-name" title="${escapeHtml(f.name)}">${f.is_encrypted ? `${icons.lock} ` : ''}${escapeHtml(f.name)}</td>
                                    <td class="vfp-row-meta">${escapeHtml(isSearch || f._sourceGroup === 'Temp Files' ? f._folderPath : info.type)}</td>
                                    <td class="vfp-row-size">${formatSize(f.size)}</td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            `;
        } else {
            gridEl.innerHTML = `
                <div class="vfp-grid">
                    ${folders.map(d => `
                        <button type="button" class="vfp-folder-tile" data-vault-folder-id="${escapeHtml(d.id)}" title="${escapeHtml(d.name)}">
                            <span class="vfp-folder-icon">${icons.folder}</span>
                            <span class="vfp-folder-name">${escapeHtml(d.name)}</span>
                        </button>
                    `).join('')}
                    ${files.map(f => {
                        const info = getFileTypeInfo(f.name);
                        const ext = (f.name || '').split('.').pop().toUpperCase().slice(0, 6) || 'FILE';
                        const sel = f.id === state.selectedId ? 'selected' : '';
                        const sub = isSearch || f._sourceGroup === 'Temp Files' ? `${f._folderPath} · ${formatSize(f.size)}` : `${formatSize(f.size)} · ${formatDate(f.created_at)}`;
                        return `
                            <button type="button" class="vfp-file-card ${sel}" data-vault-file-id="${escapeHtml(f.id)}" title="${escapeHtml(f.name)}">
                                <div class="vfp-card-top">
                                    <span class="vfp-card-icon ${info.colorClass}">${info.iconSvg}</span>
                                    <span class="vfp-card-badges">
                                        ${f.is_encrypted ? `<span class="vfp-lock-pill" title="Encrypted">${icons.lock}</span>` : ''}
                                        <span class="file-ext-chip">${escapeHtml(ext)}</span>
                                    </span>
                                </div>
                                <div class="vfp-card-name">${escapeHtml(f.name)}</div>
                                <div class="vfp-card-meta">${escapeHtml(sub)}</div>
                            </button>
                        `;
                    }).join('')}
                </div>
            `;
        }
    };

    breadcrumbsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-folder-nav]');
        if (!btn) return;
        state.currentFolderId = btn.dataset.folderNav || null;
        render();
    });

    gridEl.addEventListener('click', (e) => {
        const folderEl = e.target.closest('[data-vault-folder-id]');
        if (folderEl) {
            state.currentFolderId = folderEl.dataset.vaultFolderId;
            state.search = '';
            searchInput.value = '';
            searchClear.classList.add('hidden');
            render();
            return;
        }
        const fileEl = e.target.closest('[data-vault-file-id]');
        if (fileEl) {
            const file = state.files.find(x => x.id === fileEl.dataset.vaultFileId);
            if (!file) return;
            state.selectedId = file.id;
            render();
            onSelectFile?.(file);
        }
    });

    searchInput.addEventListener('input', (e) => {
        state.search = e.target.value;
        searchClear.classList.toggle('hidden', !state.search.trim());
        render();
    });
    searchClear.addEventListener('click', () => {
        state.search = '';
        searchInput.value = '';
        searchClear.classList.add('hidden');
        searchInput.focus();
        render();
    });

    document.getElementById('pkg-vault-filter')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.segment-btn');
        if (!btn) return;
        state.sourceFilter = btn.dataset.filter;
        document.querySelectorAll('#pkg-vault-filter .segment-btn').forEach(b => b.classList.toggle('active', b === btn));
        render();
    });

    document.getElementById('pkg-vault-sort')?.addEventListener('change', (e) => {
        state.sortMode = e.target.value;
        render();
    });

    document.getElementById('pkg-vault-view-seg')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.segment-btn');
        if (!btn) return;
        state.viewMode = btn.dataset.view;
        document.querySelectorAll('#pkg-vault-view-seg .segment-btn').forEach(b => b.classList.toggle('active', b === btn));
        render();
    });

    render();
    dataPromise.then(({ files, folders }) => {
        state.loading = false;
        state.files = files || [];
        state.folders = folders || [];
        render();
    });
}
