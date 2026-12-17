import { createFolderCard, createFileCard, createFolderRow, createFileRow } from './fileCard.js';
import { icons } from '../utils/icons.js';
import { isViewableInlineFile } from '../utils/formatters.js';

export const DND_MIME = 'application/x-dropvault-items';

function buildDragPayload(el, state) {
    const isFolder = el.classList.contains('folder-card-tile') || el.classList.contains('folder-row');
    const type = isFolder ? 'folder' : 'file';
    const id = isFolder ? el.dataset.folderId : el.dataset.fileId;
    const key = `${type}_${id}`;

    if (state && state.selectedItems && state.selectedItems.has(key)) {
        return Array.from(state.selectedItems).map(k => {
            const [t, i] = k.split('_');
            return { type: t, id: i };
        });
    }
    return [{ type, id }];
}

function attachDragSource(el, state) {
    el.addEventListener('dragstart', (e) => {
        if (e.target.closest('.btn-icon, .btn-toggle, .custom-checkbox, .select-checkbox')) {
            e.preventDefault();
            return;
        }
        const payload = buildDragPayload(el, state);
        try {
            e.dataTransfer.setData(DND_MIME, JSON.stringify(payload));
            e.dataTransfer.setData('text/plain', payload.map(p => p.id).join(','));
        } catch (_) {}
        e.dataTransfer.effectAllowed = 'move';
        el.classList.add('dragging');
        document.body.classList.add('dv-dragging');

        if (payload.length > 1) {
            const ghost = document.createElement('div');
            ghost.className = 'dv-drag-ghost';
            ghost.textContent = `${payload.length} items`;
            document.body.appendChild(ghost);
            e.dataTransfer.setDragImage(ghost, 20, 20);
            setTimeout(() => ghost.remove(), 0);
        }
    });

    el.addEventListener('dragend', () => {
        el.classList.remove('dragging');
        document.body.classList.remove('dv-dragging');
        document.querySelectorAll('.drop-target-active').forEach(item => item.classList.remove('drop-target-active'));
    });
}

function attachFolderDropTarget(folderEl, folder, handlers) {
    let depth = 0;

    folderEl.addEventListener('dragenter', (e) => {
        if (!e.dataTransfer.types.includes(DND_MIME)) return;
        depth++;
        folderEl.classList.add('drop-target-active');
    });

    folderEl.addEventListener('dragover', (e) => {
        if (!e.dataTransfer.types.includes(DND_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
    });

    folderEl.addEventListener('dragleave', () => {
        depth = Math.max(0, depth - 1);
        if (depth === 0) folderEl.classList.remove('drop-target-active');
    });

    folderEl.addEventListener('drop', (e) => {
        if (!e.dataTransfer.types.includes(DND_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        depth = 0;
        folderEl.classList.remove('drop-target-active');
        let items = [];
        try {
            items = JSON.parse(e.dataTransfer.getData(DND_MIME)) || [];
        } catch (_) { return; }
        if (!items.length) return;
        handlers.onMoveItems?.(items, folder.id);
    });
}

export function renderFileGrid(container, folders, files, state, handlers) {
    if (folders.length === 0 && files.length === 0) {
        if (state.searchQuery) {
            container.className = 'empty-container';
            container.innerHTML = `
                <div class="empty-state-box">
                    <div class="empty-icon-ring">${icons.search}</div>
                    <h3 class="empty-title">No matching items</h3>
                    <p class="empty-sub">We searched all files and folders for "<strong>${state.searchQuery}</strong>"</p>
                </div>
            `;
        } else {
            container.className = 'empty-container';
            container.innerHTML = `
                <div class="empty-state-box upload-area" id="empty-drop">
                    <div class="empty-icon-ring">${icons.folderPlus}</div>
                    <h3 class="empty-title">This folder is empty</h3>
                    <p class="empty-sub">Drag and drop files here, or click the Upload button to get started</p>
                </div>
            `;
        }
        return;
    }

    if (state.viewMode === 'list') {
        container.className = 'view-stage-list';
        container.innerHTML = `
            <div class="table-container">
                <table class="file-table">
                    <thead>
                        <tr>
                            <th class="col-checkbox"></th>
                            <th class="col-name">Name</th>
                            <th class="col-ext">Type</th>
                            <th class="col-size">Size</th>
                            <th class="col-date">Modified</th>
                            <th class="col-status">Status</th>
                            <th class="col-actions"></th>
                        </tr>
                    </thead>
                    <tbody>
                        ${folders.map(f => createFolderRow(f, state)).join('')}
                        ${files.map(f => createFileRow(f, state)).join('')}
                    </tbody>
                </table>
            </div>
        `;
    } else {
        container.className = 'view-stage-grid';
        let html = '';

        if (folders.length > 0) {
            html += `
                <div class="grid-section">
                    <div class="grid-section-header flex items-center justify-between">
                        <span class="grid-section-title">Folders</span>
                        <span class="grid-section-badge">${folders.length}</span>
                    </div>
                    <div class="folder-tiles-grid">
                        ${folders.map(f => createFolderCard(f, state)).join('')}
                    </div>
                </div>
            `;
        }

        if (files.length > 0) {
            html += `
                <div class="grid-section ${folders.length > 0 ? 'mt-4' : ''}">
                    <div class="grid-section-header flex items-center justify-between">
                        <span class="grid-section-title">Files</span>
                        <span class="grid-section-badge">${files.length}</span>
                    </div>
                    <div class="file-cards-grid">
                        ${files.map(f => createFileCard(f, state)).join('')}
                    </div>
                </div>
            `;
        }

        container.innerHTML = html;
    }

    // Pre-index for O(1) lookups on click
    const folderMap = new Map(folders.map(f => [f.id, f]));
    const fileMap = new Map(files.map(f => [f.id, f]));

    // Attach DnD listeners to elements
    container.querySelectorAll('.folder-card-tile, .folder-row').forEach(el => {
        const folder = folderMap.get(el.dataset.folderId);
        if (!folder) return;
        attachDragSource(el, state);
        attachFolderDropTarget(el, folder, handlers);
    });

    container.querySelectorAll('.file-card-stage, .file-row:not(.folder-row)').forEach(el => {
        attachDragSource(el, state);
    });

    // Clean up previous delegated listener if container was re-used
    if (container._delegatedClickHandler) {
        container.removeEventListener('click', container._delegatedClickHandler);
    }
    if (container._delegatedDblClickHandler) {
        container.removeEventListener('dblclick', container._delegatedDblClickHandler);
    }

    container._delegatedClickHandler = (e) => {
        // 1. Action button click
        const actionBtn = e.target.closest('.btn-icon, .btn-toggle');
        if (actionBtn) {
            e.stopPropagation();
            const folderItem = actionBtn.closest('.folder-card-tile, .folder-row');
            if (folderItem) {
                const folder = folderMap.get(folderItem.dataset.folderId);
                if (!folder) return;
                if (actionBtn.classList.contains('btn-rename-folder')) handlers.onRenameFolder(folder);
                else if (actionBtn.classList.contains('btn-delete-folder')) handlers.onDeleteFolder(folder);
                return;
            }

            const fileItem = actionBtn.closest('[data-file-id]');
            if (fileItem) {
                const file = fileMap.get(fileItem.dataset.fileId);
                if (!file) return;
                if (actionBtn.classList.contains('btn-view-pdf')) handlers.onViewFile?.(file);
                else if (actionBtn.classList.contains('btn-comment')) handlers.onCommentFile?.(file);
                else if (actionBtn.classList.contains('btn-cli')) handlers.onCliDownload?.(file);
                else if (actionBtn.classList.contains('btn-toggle')) handlers.onToggleFileStatus(file);
                else if (actionBtn.classList.contains('btn-edit')) handlers.onEditFile(file);
                else if (actionBtn.classList.contains('btn-share')) handlers.onShareFile(file);
                else if (actionBtn.classList.contains('btn-download')) handlers.onDownloadFile(file);
                else if (actionBtn.classList.contains('btn-delete')) handlers.onDeleteFile(file);
                return;
            }
            return;
        }

        // Inline comment preview opens the comment editor (ctrl/cmd still selects)
        const commentPreview = e.target.closest('.file-card-comment-line');
        if (commentPreview && !(e.ctrlKey || e.metaKey)) {
            const fileItem = commentPreview.closest('[data-file-id]');
            const file = fileItem && fileMap.get(fileItem.dataset.fileId);
            if (file) {
                e.stopPropagation();
                handlers.onCommentFile?.(file);
            }
            return;
        }

        // 2. Card / Row selection, focus, or navigation
        const item = e.target.closest('.folder-card-tile, .file-card-stage, .file-row');
        if (!item) {
            handlers.onFocusFile?.(null);
            return;
        }

        const isCheckbox = e.target.closest('.custom-checkbox') || e.target.closest('.select-checkbox');
        const isFolder = item.classList.contains('folder-card-tile') || item.classList.contains('folder-row');
        const id = isFolder ? item.dataset.folderId : item.dataset.fileId;
        const type = isFolder ? 'folder' : 'file';

        // A click on the checkbox label is re-dispatched by the browser to the
        // input; only handle that second click so selection toggles once.
        if (isCheckbox && !e.target.matches('input.select-checkbox')) return;

        if (e.ctrlKey || e.metaKey || isCheckbox) {
            handlers.onToggleSelection(type, id, item);
        } else if (isFolder) {
            handlers.onNavigate(id);
        } else {
            const file = fileMap.get(id);
            if (file) handlers.onFocusFile?.(file, item);
        }
    };

    container._delegatedDblClickHandler = (e) => {
        if (e.target.closest('.btn-icon') || e.target.closest('.custom-checkbox')) return;
        const folderItem = e.target.closest('.folder-card-tile, .folder-row');
        if (folderItem) {
            handlers.onNavigate(folderItem.dataset.folderId);
            return;
        }
        const fileItem = e.target.closest('[data-file-id]');
        if (fileItem) {
            const file = fileMap.get(fileItem.dataset.fileId);
            if (file && isViewableInlineFile(file)) handlers.onViewFile?.(file);
        }
    };

    container.addEventListener('click', container._delegatedClickHandler);
    container.addEventListener('dblclick', container._delegatedDblClickHandler);
}
