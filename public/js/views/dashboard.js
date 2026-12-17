import { api } from '../api.js';
import { decryptFile } from '../utils/crypto.js';
import { openEditModal } from '../components/fileModal.js';
import { openCommentModal } from '../components/commentModal.js';
import { openCliModal } from '../components/cliModal.js';
import { renderFileGrid, DND_MIME } from '../components/fileGrid.js';
import { renderFileInspector } from '../components/fileInspector.js';
import { renderSelectionBar } from '../components/selectionBar.js';
import { FileManager } from '../utils/fileManager.js';
import { icons } from '../utils/icons.js';
import { refreshStorageMeter, confirmDialog } from '../components/ui.js';
import { showContextMenu } from '../components/contextMenu.js';
import { isHtmlFile, isViewableInlineFile, formatSize } from '../utils/formatters.js';
import { downloadDecrypted, prepareFileDownloads } from '../utils/fileTransfer.js';
import { openFileEncryption } from '../utils/fileCrypto.js';
import { openUploadModal } from '../components/uploadModal.js';
import { openPdfViewer } from '../utils/pdfViewer.js';
import { openUrlImportModal } from '../components/urlImportModal.js';
import { openCliUploadModal } from '../components/cliUploadModal.js';
import { escapeHtml } from '../utils/packagerTemplate.js';

export async function renderDashboard(appEl, { showToast, showModal, hideModal, renderSidebar, bindCommonEvents }, initialFolderId = null, initialFolderPath = null) {
    const fileManager = new FileManager();
    await fileManager.init();

    if (initialFolderId) {
        fileManager.currentFolderId = initialFolderId;
    } else if (initialFolderPath) {
        fileManager.currentFolderId = fileManager.resolvePathToFolderId(initialFolderPath);
    }

    appEl.innerHTML = `
        <div class="app-layout">
            ${renderSidebar('dashboard')}
            <main class="main-content">
                <header class="top-nav-bar">
                    <div class="top-nav-left flex items-center gap-3">
                        <div class="view-header-title">
                            <h1>Files</h1>
                        </div>
                        <div class="search-command-bar">
                            <span class="search-icon">${icons.search}</span>
                            <input type="text" id="search-input" placeholder="Search files, folders..." autocomplete="off">
                            <span class="search-shortcut" title="Press / to focus">/</span>
                            <div id="search-results" class="search-dropdown hidden"></div>
                        </div>
                    </div>
                    <div class="top-nav-right flex items-center gap-2">
                        <button id="new-folder-btn" class="btn btn-secondary">
                            ${icons.folderPlus}
                            <span>New Folder</span>
                        </button>
                        <button id="import-url-btn" class="btn btn-secondary" title="Import a file directly from a URL">
                            ${icons.cloudDownload}
                            <span>From URL</span>
                        </button>
                        <button id="cli-upload-btn" class="btn btn-secondary" title="Create a live placement and generate CLI upload scripts">
                            ${icons.terminal}
                            <span>CLI Upload</span>
                        </button>
                        <button id="upload-btn" class="btn btn-primary">
                            ${icons.uploadCloud}
                            <span>Upload</span>
                        </button>
                    </div>
                </header>
                <div id="selection-bar-container"></div>
                <div class="content-area" id="drop-target">
                    <div class="dashboard-workspace">
                        <div class="dashboard-main-pane">
                            <div class="dashboard-subbar">
                                <nav id="breadcrumb-bar" class="breadcrumb-trail"></nav>
                                <div class="dashboard-view-controls flex items-center gap-2 flex-wrap">
                                    <div class="select-wrapper">
                                        <select id="sort-by" class="select-pill" aria-label="Sort files">
                                            <option value="name_asc" ${fileManager.sortBy === 'name' && fileManager.sortOrder === 'asc' ? 'selected' : ''}>Name (A–Z)</option>
                                            <option value="name_desc" ${fileManager.sortBy === 'name' && fileManager.sortOrder === 'desc' ? 'selected' : ''}>Name (Z–A)</option>
                                            <option value="size_asc" ${fileManager.sortBy === 'size' && fileManager.sortOrder === 'asc' ? 'selected' : ''}>Size (Smallest)</option>
                                            <option value="size_desc" ${fileManager.sortBy === 'size' && fileManager.sortOrder === 'desc' ? 'selected' : ''}>Size (Largest)</option>
                                            <option value="date_desc" ${fileManager.sortBy === 'date' && fileManager.sortOrder === 'desc' ? 'selected' : ''}>Modified (Newest)</option>
                                            <option value="date_asc" ${fileManager.sortBy === 'date' && fileManager.sortOrder === 'asc' ? 'selected' : ''}>Modified (Oldest)</option>
                                        </select>
                                    </div>
                                    <div class="segmented-control" id="view-mode-segments">
                                        <button type="button" class="segment-btn ${fileManager.viewMode === 'grid' ? 'active' : ''}" data-mode="grid" title="Grid View">
                                            ${icons.grid} <span>Grid</span>
                                        </button>
                                        <button type="button" class="segment-btn ${fileManager.viewMode === 'list' ? 'active' : ''}" data-mode="list" title="List View">
                                            ${icons.list} <span>List</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                            <div id="cli-uploads-container" class="cli-placements-section hidden"></div>
                            <div id="file-grid">
                                <div class="dv-skeleton-grid" aria-busy="true" aria-label="Loading files">
                                    <div class="dv-skeleton-card"></div>
                                    <div class="dv-skeleton-card"></div>
                                    <div class="dv-skeleton-card"></div>
                                    <div class="dv-skeleton-card"></div>
                                </div>
                            </div>
                        </div>
                        <div id="file-inspector-backdrop" class="file-inspector-backdrop"></div>
                        <aside id="file-inspector" class="file-inspector-panel" aria-label="File options" aria-hidden="true"></aside>
                    </div>
                </div>
            </main>
        </div>
    `;
    bindCommonEvents();
    prepareFileDownloads();

    let searchTimeout = null;
    let currentFolders = [];
    let currentFiles = [];
    let activeCliUploads = [];
    const announcedCompletedCliIds = new Set();

    if (window._cliUploadsPollTimer) {
        clearInterval(window._cliUploadsPollTimer);
        window._cliUploadsPollTimer = null;
    }

    function stopCliPoll() {
        if (window._cliUploadsPollTimer) {
            clearInterval(window._cliUploadsPollTimer);
            window._cliUploadsPollTimer = null;
        }
    }

    function cliStatusText(u) {
        if (u.status === 'uploading') return `Uploading · ${u.percent}%`;
        if (u.status === 'failed') return 'Failed';
        if (u.status === 'completed') return 'Completed · 100%';
        return 'Waiting for CLI...';
    }

    function cliBytesText(u) {
        if (u.status === 'failed') return u.error_message || 'Upload failed';
        if (u.total_bytes != null) return `${formatSize(u.bytes_uploaded)} / ${formatSize(u.total_bytes)}`;
        if (u.bytes_uploaded > 0) return `${formatSize(u.bytes_uploaded)} uploaded`;
        return 'Run script on source machine to begin';
    }

    function renderCliPlacements() {
        const box = document.getElementById('cli-uploads-container');
        if (!box) return;

        const visible = activeCliUploads.filter(u => u.status === 'waiting' || u.status === 'uploading' || u.status === 'failed');
        if (visible.length === 0) {
            box.innerHTML = '';
            box.classList.add('hidden');
            return;
        }

        box.classList.remove('hidden');

        // Update cards in-place if the exact same IDs are already rendered (smooth bar transition, zero flicker)
        const existingCards = Array.from(box.querySelectorAll('.cli-placement-card'));
        const existingIds = existingCards.map(el => el.dataset.id).join(',');
        const nextIds = visible.map(u => u.id).join(',');

        if (existingIds === nextIds && existingCards.length === visible.length) {
            for (const u of visible) {
                const card = box.querySelector(`.cli-placement-card[data-id="${CSS.escape(u.id)}"]`);
                if (!card) continue;
                card.className = `cli-placement-card status-${u.status}`;
                const pctEl = card.querySelector('.cli-placement-pct');
                const pillEl = card.querySelector('.cli-placement-status');
                const barEl = card.querySelector('.upload-progress-bar');
                const bytesEl = card.querySelector('.cli-placement-bytes');
                if (pctEl) pctEl.textContent = `${u.percent}%`;
                if (pillEl) pillEl.textContent = cliStatusText(u);
                if (barEl) barEl.style.width = `${u.percent}%`;
                if (bytesEl) bytesEl.textContent = cliBytesText(u);
            }
            return;
        }

        box.innerHTML = `
            <div class="cli-placements-header">
                <span class="cli-placements-title">${icons.terminal} <span>Active CLI Uploads (${visible.length})</span></span>
            </div>
            <div class="cli-placements-grid">
                ${visible.map(u => `
                    <div class="cli-placement-card status-${escapeHtml(u.status)}" data-id="${escapeHtml(u.id)}">
                        <div class="cli-placement-top">
                            <div class="cli-placement-name-wrap">
                                <span class="cli-up-pulse-dot"></span>
                                <span class="cli-placement-name" title="${escapeHtml(u.name)}">${escapeHtml(u.name)}</span>
                            </div>
                            <span class="cli-placement-pct">${u.percent}%</span>
                        </div>
                        <div class="cli-placement-path" title="${escapeHtml(u.local_path)}">${escapeHtml(u.local_path)}</div>
                        <div class="upload-progress-bg cli-placement-bar-wrap">
                            <div class="upload-progress-bar" style="width:${u.percent}%;"></div>
                        </div>
                        <div class="cli-placement-footer">
                            <div class="cli-placement-meta">
                                <span class="cli-placement-status">${escapeHtml(cliStatusText(u))}</span>
                                <span class="cli-placement-bytes">${escapeHtml(cliBytesText(u))}</span>
                            </div>
                            <div class="cli-placement-actions">
                                <button type="button" class="btn btn-secondary btn-sm cli-placement-scripts-btn" data-id="${escapeHtml(u.id)}" title="View CLI upload scripts">
                                    ${icons.terminal} <span>Scripts</span>
                                </button>
                                <button type="button" class="btn-icon cli-placement-cancel-btn danger" data-id="${escapeHtml(u.id)}" title="Cancel placement" aria-label="Cancel placement">
                                    ${icons.x}
                                </button>
                            </div>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;

        box.querySelectorAll('.cli-placement-scripts-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const target = activeCliUploads.find(x => x.id === btn.dataset.id);
                if (!target) return;
                openCliUploadModal({
                    api,
                    allFoldersCache: fileManager.allFoldersCache,
                    currentFolderId: fileManager.currentFolderId,
                    existingPlacement: target,
                    onCompleted: async (completed) => {
                        announcedCompletedCliIds.add(completed.id);
                        fileManager.clearCache();
                        await refresh(true);
                    },
                    onCancelled: async () => {
                        await refreshCliUploads();
                    }
                }, { showModal, hideModal, showToast });
            });
        });

        box.querySelectorAll('.cli-placement-cancel-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const target = activeCliUploads.find(x => x.id === btn.dataset.id);
                if (!target) return;
                const ok = await confirmDialog({
                    title: 'Cancel CLI upload?',
                    message: `Cancel pending upload placement for "${target.name}"?`,
                    confirmLabel: 'Cancel Placement',
                    danger: true,
                });
                if (!ok) return;
                try {
                    await api.deleteCliUpload(target.id);
                    showToast('CLI upload placement cancelled');
                    await refreshCliUploads();
                } catch {
                    showToast('Failed to cancel placement', 'error');
                }
            });
        });
    }

    function syncCliPolling() {
        const hasLive = activeCliUploads.some(u => u.status === 'waiting' || u.status === 'uploading');
        if (!hasLive) {
            stopCliPoll();
            return;
        }
        if (window._cliUploadsPollTimer) return;
        window._cliUploadsPollTimer = setInterval(async () => {
            const box = document.getElementById('cli-uploads-container');
            if (!box || !document.body.contains(box)) {
                stopCliPoll();
                return;
            }
            await refreshCliUploads({ silent: true });
        }, 1000);
    }

    async function refreshCliUploads({ silent = false } = {}) {
        try {
            const folderParam = fileManager.searchQuery ? undefined : (fileManager.currentFolderId || null);
            const res = await api.getCliUploads(folderParam);
            const list = Array.isArray(res?.uploads) ? res.uploads : [];

            const newlyCompleted = list.filter(u => u.status === 'completed' && !announcedCompletedCliIds.has(u.id));
            for (const c of newlyCompleted) {
                announcedCompletedCliIds.add(c.id);
            }

            activeCliUploads = list;
            renderCliPlacements();
            syncCliPolling();

            if (newlyCompleted.length > 0) {
                for (const c of newlyCompleted) {
                    showToast(`CLI upload complete: ${c.name}`);
                }
                fileManager.clearCache();
                await refresh(true, { skipCliUploads: true });
            }
        } catch {
            if (!silent) stopCliPoll();
        }
    }

    // ── UI Handlers ──
    function renderBreadcrumbs() {
        const bar = document.getElementById('breadcrumb-bar');
        if (fileManager.searchQuery) {
            bar.innerHTML = `<span class="breadcrumb-search-info">${icons.search} Search results for: <strong>"${fileManager.searchQuery}"</strong></span>`;
            bar.style.display = 'flex';
            return;
        }

        const breadcrumbs = fileManager.buildBreadcrumbs();
        let upHtml = '';
        if (fileManager.currentFolderId) {
            const parentId = fileManager.getParentFolderId();
            const upHash = parentId ? `#dashboard/folder/${parentId}` : '#dashboard';
            upHtml = `<a href="${upHash}" class="breadcrumb-up-link" title="Go up to parent folder">${icons.arrowUp}</a>`;
        }

        bar.innerHTML = `
            ${upHtml}
            <a href="#dashboard" class="breadcrumb-crumb ${!fileManager.currentFolderId ? 'active' : ''}" data-id="">
                <span class="crumb-icon">${icons.home}</span>
                <span>Root</span>
            </a>
            ${breadcrumbs.map(b => `
                <span class="breadcrumb-chevron">${icons.chevronRight}</span>
                <a href="#dashboard/folder/${b.id}" class="breadcrumb-crumb ${b.id === fileManager.currentFolderId ? 'active' : ''}" data-id="${b.id}">
                    <span class="crumb-icon">${icons.folder}</span>
                    <span>${b.name}</span>
                </a>
            `).join('')}
        `;
        bar.style.display = 'flex';

        // Breadcrumb items act as drop targets to move items back up
        bar.querySelectorAll('.breadcrumb-crumb').forEach(crumb => {
            crumb.addEventListener('dragenter', (e) => {
                if (!e.dataTransfer.types.includes(DND_MIME)) return;
                crumb.classList.add('drop-target-active');
            });
            crumb.addEventListener('dragover', (e) => {
                if (!e.dataTransfer.types.includes(DND_MIME)) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
            });
            crumb.addEventListener('dragleave', () => crumb.classList.remove('drop-target-active'));
            crumb.addEventListener('drop', (e) => {
                if (!e.dataTransfer.types.includes(DND_MIME)) return;
                e.preventDefault();
                e.stopPropagation();
                crumb.classList.remove('drop-target-active');
                let items = [];
                try { items = JSON.parse(e.dataTransfer.getData(DND_MIME)) || []; } catch (_) { return; }
                if (!items.length) return;
                moveItems(items, crumb.dataset.id || null);
            });
        });
    }

    function isDescendantOf(folderId, ancestorId) {
        if (!ancestorId) return false;
        let cur = folderId;
        const seen = new Set();
        while (cur) {
            if (cur === ancestorId) return true;
            if (seen.has(cur)) return false;
            seen.add(cur);
            const f = fileManager.allFoldersCache.find(x => x.id === cur);
            cur = f ? f.parent_id : null;
        }
        return false;
    }

    async function moveItems(items, targetFolderId) {
        const target = targetFolderId || null;
        const jobs = [];
        for (const it of items) {
            if (it.type === 'folder') {
                if (it.id === target) continue;
                const folder = fileManager.allFoldersCache.find(f => f.id === it.id);
                if (folder && (folder.parent_id || null) === target) continue;
                if (target && isDescendantOf(target, it.id)) {
                    showToast(`Cannot move "${folder?.name || 'folder'}" into itself`, 'error');
                    continue;
                }
                jobs.push({ type: 'folder', id: it.id, target });
            } else if (it.type === 'file') {
                const file = currentFiles.find(f => f.id === it.id);
                if (file && (file.folder_id || null) === target) continue;
                jobs.push({ type: 'file', id: it.id, target });
            }
        }

        if (jobs.length === 0) return;

        try {
            await Promise.all(jobs.map(j =>
                j.type === 'folder' ? api.moveFolder(j.id, j.target) : api.moveFile(j.id, j.target)
            ));
            showToast(`Moved ${jobs.length} item${jobs.length === 1 ? '' : 's'}`);
            fileManager.clearSelection();
            fileManager.clearCache();
            await fileManager.init();
            refresh(true);
        } catch (err) {
            showToast('Move failed', 'error');
        }
    }

    async function downloadSelected() {
        const selectedFolders = [];
        const selectedFiles = [];
        for (const item of fileManager.selectedItems) {
            const [type, id] = item.split('_');
            if (type === 'folder') selectedFolders.push(id);
            if (type === 'file') selectedFiles.push(id);
        }

        const encryptedInSelection = currentFiles.some(f => selectedFiles.includes(f.id) && f.is_encrypted);
        if (encryptedInSelection) {
            showToast('Cannot zip already encrypted files. Please deselect them.', 'error');
            return;
        }

        const pwd = prompt('Enter password for the ZIP file (optional):');
        if (pwd === null) return;

        showToast('Generating Multi-item ZIP...');
        try {
            const response = await fetch('/api/files/zip-multiple', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ file_ids: selectedFiles, folder_ids: selectedFolders, password: pwd })
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.error || 'Failed to generate ZIP');
            }

            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `DropVault_Selection_${Date.now()}.zip`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 10000);

            fileManager.clearSelection();
            renderContent();
            showToast('ZIP Downloaded!', 'success');
        } catch(err) {
            showToast(err.message, 'error');
        }
    }

    async function deleteSelected() {
        const count = fileManager.selectedItems.size;
        if (count === 0) return;

        const selectedFolders = [];
        const selectedFiles = [];
        for (const item of fileManager.selectedItems) {
            const [type, id] = item.split('_');
            if (type === 'folder') selectedFolders.push(id);
            if (type === 'file') selectedFiles.push(id);
        }

        const msg = `Are you sure you want to delete ${count} selected item${count > 1 ? 's' : ''}? This cannot be undone.`;
        if (!confirm(msg)) return;

        showToast(`Deleting ${count} item${count > 1 ? 's' : ''}...`, 'info');
        try {
            await api.batchDelete({ file_ids: selectedFiles, folder_ids: selectedFolders });
            fileManager.clearSelection();
            fileManager.clearCache();
            if (selectedFolders.length > 0) {
                await fileManager.init();
                if (fileManager.currentFolderId && selectedFolders.includes(fileManager.currentFolderId)) {
                    window.location.hash = '#dashboard';
                    return;
                }
            }
            showToast(`Deleted ${count} item${count > 1 ? 's' : ''}`, 'success');
            await refresh(true);
        } catch (err) {
            showToast(err.message || 'Failed to delete selected items', 'error');
        }
    }

    function sortLocalData() {
        const sortMultiplier = fileManager.sortOrder === 'asc' ? 1 : -1;
        const sortFn = (a, b) => {
            if (fileManager.sortBy === 'name') {
                return a.name.localeCompare(b.name) * sortMultiplier;
            } else if (fileManager.sortBy === 'size') {
                const sizeA = a.size || 0;
                const sizeB = b.size || 0;
                return (sizeA - sizeB) * sortMultiplier;
            } else if (fileManager.sortBy === 'date') {
                const dateA = new Date(a.created_at || 0).getTime();
                const dateB = new Date(b.created_at || 0).getTime();
                return (dateA - dateB) * sortMultiplier;
            }
            return 0;
        };
        currentFolders.sort(sortFn);
        currentFiles.sort(sortFn);
    }

    function updateSelectionBar() {
        const container = document.getElementById('selection-bar-container');
        renderSelectionBar(container, fileManager, {
            onClearSelection: () => {
                fileManager.clearSelection();
                document.querySelectorAll('#file-grid .folder-card-tile.selected, #file-grid .file-card-stage.selected, #file-grid .file-row.selected').forEach(c => {
                    c.classList.remove('selected');
                    const cb = c.querySelector('.select-checkbox');
                    if (cb) cb.checked = false;
                });
                updateSelectionBar();
            },
            onSelectAll: () => {
                currentFolders.forEach(f => fileManager.selectedItems.add(`folder_${f.id}`));
                currentFiles.forEach(f => fileManager.selectedItems.add(`file_${f.id}`));
                document.querySelectorAll('#file-grid .folder-card-tile, #file-grid .file-card-stage, #file-grid .file-row').forEach(c => {
                    c.classList.add('selected');
                    const cb = c.querySelector('.select-checkbox');
                    if (cb) cb.checked = true;
                });
                updateSelectionBar();
            },
            onDownloadSelected: () => downloadSelected(),
            onDeleteSelected: () => deleteSelected(),
            onCliSelected: () => {
                const singleItem = Array.from(fileManager.selectedItems)[0];
                if (singleItem && singleItem.startsWith('file_')) {
                    const fileId = singleItem.replace('file_', '');
                    const file = currentFiles.find(f => f.id === fileId);
                    if (file) openCliModal(file, api, showToast, showModal, hideModal);
                }
            }
        });
    }

    fileManager.focusedFileId = null;

    const fileActionHandlers = {
        onToggleFileStatus: async (file) => {
            await api.toggleFile(file.id);
            showToast(file.is_enabled ? 'Disabled' : 'Enabled');
            fileManager.clearCache();
            refresh(true);
        },
        onEditFile: (file) => openEditModal(file, fileManager.allFoldersCache, api, () => { fileManager.clearCache(); refresh(true); }, showToast, hideModal, showModal),
        onViewFile: (file) => openPdfViewer(file, api, showToast),
        onCommentFile: (file) => openCommentModal(file, api, () => refresh(true), showToast, hideModal, showModal),
        onCliDownload: (file) => openCliModal(file, api, showToast, showModal, hideModal),
        onShareFile: async (file) => {
            let pwdHash = '';
            if (file.is_encrypted) {
                const pwd = prompt('Enter the encryption password...');
                if (pwd) pwdHash = '#' + encodeURIComponent(pwd);
            }
            const res = await api.createShare(file.id);
            navigator.clipboard.writeText(`${location.origin}/s/${res.token}${pwdHash}`); showToast('Share link copied!');
        },
        onDownloadFile: async (file) => {
            if (file.is_encrypted) {
                const pwd = prompt('Enter password to decrypt:'); if (!pwd) return;
                if (file.enc_format === 'cbc-hmac-v1') {
                    // Chunked format: check the password first, then decrypt while streaming to disk.
                    let keys;
                    try { keys = await openFileEncryption(pwd, file); } catch (_) { showToast('Wrong password', 'error'); return; }
                    try {
                        const res = await api.createShare(file.id);
                        await downloadDecrypted({ keys, name: file.name, size: file.size, chunkSize: file.chunk_size, rawUrl: `/s/${res.token}?raw=1` });
                        showToast(`Downloading ${file.name}`);
                    } catch (err) { showToast(err.message || 'Download failed', 'error'); }
                    return;
                }
                showToast('Decrypting...');
                try {
                    const res = await api.createShare(file.id);
                    const blobRes = await fetch(`/s/${res.token}?raw=1`);
                    if (!blobRes.ok) throw new Error('Download failed');
                    const decrypted = await decryptFile(await blobRes.blob(), pwd);
                    const url = URL.createObjectURL(decrypted);
                    const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
                    setTimeout(() => URL.revokeObjectURL(url), 10000);
                } catch(err) { showToast('Decryption failed. Wrong password?', 'error'); }
            } else if (file.custom_url_path) { window.open(file.custom_url_path, '_blank'); }
            else { api.createShare(file.id).then(r => window.open(`/s/${r.token}`, '_blank')); }
        },
        onDeleteFile: async (file) => {
            if (confirm(`Delete "${file.name}"?`)) {
                await api.deleteFile(file.id);
                showToast('Deleted');
                fileManager.selectedItems.delete(`file_${file.id}`);
                if (fileManager.focusedFileId === file.id) {
                    setFocusedFile(null);
                }
                fileManager.clearCache();
                refresh(true);
            }
        },
        onCopyUrl: () => showToast('Custom URL copied!'),
        onClose: () => setFocusedFile(null),
    };

    function syncInspector() {
        const panelEl = document.getElementById('file-inspector');
        const backdropEl = document.getElementById('file-inspector-backdrop');
        const focusedFile = fileManager.focusedFileId
            ? currentFiles.find(f => f.id === fileManager.focusedFileId) || null
            : null;
        if (!focusedFile) fileManager.focusedFileId = null;

        document.querySelectorAll('#file-grid .file-card-stage.is-focused, #file-grid .file-row.is-focused').forEach(el => {
            if (el.dataset.fileId !== fileManager.focusedFileId) el.classList.remove('is-focused');
        });
        if (focusedFile) {
            document.querySelectorAll(`#file-grid [data-file-id="${CSS.escape(focusedFile.id)}"]`).forEach(el => {
                el.classList.add('is-focused');
            });
        }

        renderFileInspector(panelEl, backdropEl, focusedFile, fileActionHandlers);
    }

    function setFocusedFile(file, { toggle = false } = {}) {
        if (!file) {
            fileManager.focusedFileId = null;
        } else if (toggle && fileManager.focusedFileId === file.id) {
            fileManager.focusedFileId = null;
        } else {
            fileManager.focusedFileId = file.id;
        }
        syncInspector();
    }

    function renderContent() {
        const gridContainer = document.getElementById('file-grid');
        updateSelectionBar();

        renderFileGrid(gridContainer, currentFolders, currentFiles, fileManager, {
            onNavigate: (folderId) => {
                setFocusedFile(null);
                const searchInput = document.getElementById('search-input');
                if (searchInput) searchInput.value = '';
                const targetHash = folderId ? `#dashboard/folder/${folderId}` : '#dashboard';
                if (window.location.hash === targetHash) {
                    fileManager.currentFolderId = folderId;
                    fileManager.clearSelection();
                    fileManager.searchQuery = null;
                    refresh();
                } else {
                    window.location.hash = targetHash;
                }
            },
            onFocusFile: (file) => {
                setFocusedFile(file, { toggle: true });
            },
            onToggleSelection: (type, id, card) => {
                fileManager.toggleSelection(type, id);
                if (card) {
                    const isSelected = fileManager.selectedItems.has(`${type}_${id}`);
                    card.classList.toggle('selected', isSelected);
                    const cb = card.querySelector('.select-checkbox');
                    if (cb) cb.checked = isSelected;
                }
                updateSelectionBar();
            },
            onRenameFolder: async (folder) => {
                const name = prompt('New name:', folder.name);
                if (name && name !== folder.name) {
                    await api.renameFolder(folder.id, name);
                    showToast('Folder renamed');
                    fileManager.clearCache();
                    await fileManager.init();
                    refresh(true);
                }
            },
            onDeleteFolder: async (folder) => {
                if (confirm(`Delete folder "${folder.name}" and all its contents? This cannot be undone.`)) {
                    await api.deleteFolder(folder.id);
                    showToast('Folder deleted');
                    fileManager.selectedItems.delete(`folder_${folder.id}`);
                    fileManager.clearCache();
                    await fileManager.init();
                    if (fileManager.currentFolderId === folder.id) {
                        window.location.hash = folder.parent_id ? `#dashboard/folder/${folder.parent_id}` : '#dashboard';
                    } else {
                        refresh(true);
                    }
                }
            },
            onMoveItems: (items, targetFolderId) => moveItems(items, targetFolderId),
            ...fileActionHandlers
        });

        syncInspector();
    }

    async function refresh(forceRefresh = false, { skipCliUploads = false } = {}) {
        renderBreadcrumbs();
        const gridContainer = document.getElementById('file-grid');

        // Check if content is already cached to avoid layout thrashing
        const cacheKey = fileManager.searchQuery ? null : (fileManager.currentFolderId || '__root__');
        const hasCache = !forceRefresh && cacheKey && fileManager.contentCache.has(cacheKey);

        if (!hasCache && currentFolders.length === 0 && currentFiles.length === 0) {
            gridContainer.innerHTML = '<div style="color:hsl(var(--text-muted)); padding:2.5rem; text-align:center;">Loading files...</div>';
        }

        try {
            const result = await fileManager.fetchCurrentContent(forceRefresh);
            // Every mutation path force-refreshes, so usage stays current.
            if (forceRefresh) refreshStorageMeter();
            currentFolders = result.folders;
            currentFiles = result.files;
            sortLocalData();
            renderContent();
            if (!skipCliUploads) {
                await refreshCliUploads({ silent: true });
            }
        } catch(err) {
            if (err.message !== 'Unauthorized') showToast('Failed to load', 'error');
        }
    }

    // ── Events ──
    document.getElementById('search-input').addEventListener('input', (e) => {
        clearTimeout(searchTimeout); fileManager.searchQuery = e.target.value.trim() || null; searchTimeout = setTimeout(refresh, 300);
    });

    document.getElementById('sort-by').addEventListener('change', (e) => {
        const [by, order] = e.target.value.split('_');
        fileManager.setSort(by, order);
        sortLocalData();
        renderContent();
    });

    // Segmented control for view mode
    document.querySelectorAll('#view-mode-segments .segment-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const mode = btn.dataset.mode;
            document.querySelectorAll('#view-mode-segments .segment-btn').forEach(b => b.classList.toggle('active', b === btn));
            fileManager.setViewMode(mode);
            renderContent();
        });
    });

    // Clicking empty canvas space closes the inspector panel
    document.querySelector('.dashboard-main-pane')?.addEventListener('click', (e) => {
        if (!fileManager.focusedFileId) return;
        if (!e.target.closest('.file-card-stage, .folder-card-tile, .file-row, .dashboard-subbar, .cli-placement-card, button, a, input, select')) {
            setFocusedFile(null);
        }
    });

    // Keyboard shortcuts: / to focus search, Escape to close file inspector
    const onKeydown = (e) => {
        if (!document.getElementById('file-inspector')) {
            window.removeEventListener('keydown', onKeydown);
            return;
        }
        if (e.key === 'Escape' && fileManager.focusedFileId) {
            const modalOpen = !document.getElementById('modal-container')?.classList.contains('hidden');
            const paletteOpen = document.querySelector('.cmd-palette-overlay.is-open');
            if (!modalOpen && !paletteOpen) {
                setFocusedFile(null);
            }
            return;
        }
        if (e.key === '/' && document.activeElement !== document.getElementById('search-input') && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
            e.preventDefault();
            document.getElementById('search-input')?.focus();
        }
    };
    window.addEventListener('keydown', onKeydown);

    document.getElementById('new-folder-btn').addEventListener('click', async () => {
        const name = prompt('Folder name:');
        if (name) {
            await api.createFolder(name, fileManager.currentFolderId);
            showToast('Created');
            fileManager.clearCache();
            await fileManager.init();
            refresh(true);
        }
    });

    let refreshTimeout;
    const debouncedRefresh = () => {
        clearTimeout(refreshTimeout);
        fileManager.clearCache();
        refreshTimeout = setTimeout(() => refresh(true), 500);
    };

    // Unified Upload Modal — lets the user pick destination, retention, encryption, share link, custom URL, and notes.
    const launchUploadModal = (initialFiles = []) => {
        openUploadModal({
            api,
            allFoldersCache: fileManager.allFoldersCache,
            currentFolderId: fileManager.currentFolderId,
            initialFiles,
            onUploaded: ({ destination } = {}) => {
                if (destination === 'temp') {
                    refreshStorageMeter();
                    showToast('Uploaded to Temp Files');
                } else if (destination === 'tool') {
                    refreshStorageMeter();
                    showToast('Uploaded to Tools');
                } else {
                    debouncedRefresh();
                }
            },
        }, { showModal, hideModal, showToast });
    };

    const downloadFileAsZip = async (file) => {
        if (file.is_encrypted) {
            showToast('Cannot zip already encrypted files.', 'error');
            return;
        }
        const pwd = prompt('Enter password for the ZIP file:');
        if (!pwd) return;
        showToast('Generating ZIP...');
        try {
            const res = await fetch(`/api/files/${file.id}/zip`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password: pwd }),
            });
            if (!res.ok) throw new Error('Failed to generate ZIP');
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement('a');
            a.href = url;
            a.download = `${file.name}.zip`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            showToast('ZIP Downloaded!', 'success');
        } catch {
            showToast('Failed to generate ZIP.', 'error');
        }
    };

    document.getElementById('upload-btn').addEventListener('click', () => launchUploadModal());
    document.getElementById('import-url-btn').addEventListener('click', () => {
        openUrlImportModal({
            api,
            allFoldersCache: fileManager.allFoldersCache,
            currentFolderId: fileManager.currentFolderId,
            onImported: async () => {
                fileManager.clearCache();
                await refresh(true);
            }
        }, { showModal, hideModal, showToast });
    });
    document.getElementById('cli-upload-btn').addEventListener('click', () => {
        openCliUploadModal({
            api,
            allFoldersCache: fileManager.allFoldersCache,
            currentFolderId: fileManager.currentFolderId,
            onCreated: async () => {
                await refreshCliUploads();
            },
            onCompleted: async (completed) => {
                announcedCompletedCliIds.add(completed.id);
                fileManager.clearCache();
                await refresh(true);
            },
            onCancelled: async () => {
                await refreshCliUploads();
            }
        }, { showModal, hideModal, showToast });
    });

    if (window._emptyDropClickHandler) {
        document.removeEventListener('click', window._emptyDropClickHandler);
    }
    window._emptyDropClickHandler = (e) => { if (e.target.closest('#empty-drop')) launchUploadModal(); };
    document.addEventListener('click', window._emptyDropClickHandler);

    const dropTarget = document.getElementById('drop-target');
    const isInternalDrag = (e) => e.dataTransfer && e.dataTransfer.types && Array.from(e.dataTransfer.types).includes(DND_MIME);
    dropTarget.addEventListener('dragover', (e) => {
        if (isInternalDrag(e)) return;
        e.preventDefault();
        dropTarget.classList.add('dragover');
    });
    dropTarget.addEventListener('dragleave', () => dropTarget.classList.remove('dragover'));
    dropTarget.addEventListener('drop', (e) => {
        if (isInternalDrag(e)) return;
        e.preventDefault();
        dropTarget.classList.remove('dragover');
        const dropped = Array.from(e.dataTransfer.files || []);
        if (dropped.length) launchUploadModal(dropped);
    });

    // macOS-style right-click context menu on file & folder cards/rows
    document.getElementById('file-grid')?.addEventListener('contextmenu', (e) => {
        const fileEl = e.target.closest('[data-file-id]');
        if (fileEl) {
            const file = currentFiles.find((f) => f.id === fileEl.dataset.fileId);
            if (!file) return;
            e.preventDefault();
            const items = [];
            if (isViewableInlineFile(file)) {
                items.push({
                    label: `View ${isHtmlFile(file) ? 'HTML' : 'PDF'} in Browser`,
                    icon: icons.eye,
                    onSelect: () => fileEl.querySelector('.btn-view-pdf')?.click(),
                });
            }
            items.push(
                { label: 'Download', icon: icons.download, onSelect: () => fileEl.querySelector('.btn-download')?.click() },
                ...(!file.is_encrypted ? [{ label: 'Download as Password ZIP', icon: icons.package, onSelect: () => downloadFileAsZip(file) }] : []),
                { label: 'CLI Download (curl / iwr)', icon: icons.terminal, onSelect: () => fileEl.querySelector('.btn-cli')?.click() },
                { label: 'Copy Share Link', icon: icons.share2, onSelect: () => fileEl.querySelector('.btn-share')?.click() },
                { divider: true },
                { label: file.notes ? 'Edit Comment' : 'Add Comment', icon: icons.clipboard, onSelect: () => fileEl.querySelector('.btn-comment')?.click() },
                { label: 'Edit Details', icon: icons.edit3, onSelect: () => fileEl.querySelector('.btn-edit')?.click() },
                { label: file.is_enabled ? 'Disable File' : 'Enable File', icon: icons.power, onSelect: () => fileEl.querySelector('.btn-toggle')?.click() },
                { divider: true },
                { label: 'Delete File', icon: icons.trash2, danger: true, onSelect: () => fileEl.querySelector('.btn-delete')?.click() },
            );
            showContextMenu({ x: e.clientX, y: e.clientY, title: file.name, items });
            return;
        }

        const folderEl = e.target.closest('[data-folder-id]');
        if (folderEl) {
            const folder = currentFolders.find((f) => f.id === folderEl.dataset.folderId);
            if (!folder) return;
            e.preventDefault();
            showContextMenu({
                x: e.clientX,
                y: e.clientY,
                title: folder.name,
                items: [
                    { label: 'Open Folder', icon: icons.folder, onSelect: () => { window.location.hash = `#dashboard/folder/${encodeURIComponent(folder.id)}`; } },
                    { label: 'Rename Folder', icon: icons.edit3, onSelect: () => folderEl.querySelector('.btn-rename-folder')?.click() },
                    { divider: true },
                    { label: 'Delete Folder', icon: icons.trash2, danger: true, onSelect: () => folderEl.querySelector('.btn-delete-folder')?.click() },
                ],
            });
        }
    });

    await refresh();

    return {
        async navigateToFolder(folderId, folderPath) {
            if (folderId !== undefined && folderId !== null) {
                fileManager.currentFolderId = folderId;
            } else if (folderPath) {
                fileManager.currentFolderId = fileManager.resolvePathToFolderId(folderPath);
            } else {
                fileManager.currentFolderId = null;
            }
            fileManager.clearSelection();
            fileManager.searchQuery = null;
            const searchInput = document.getElementById('search-input');
            if (searchInput) searchInput.value = '';
            await refresh();
        }
    };
}
