import { api } from '../api.js';
import { icons } from '../utils/icons.js';
import { formatDate, formatSize } from '../utils/formatters.js';

// Sync & debounce timing
const POLL_MS = 6000;
const SAVE_DEBOUNCE_MS = 800;

export async function renderPaste(appEl, { renderSidebar, bindCommonEvents, showToast, showModal, hideModal }, initialPasteId = null) {
    // ── Primary Component Markup ──────────────────────────────────────
    appEl.innerHTML = `
    <div class="app-layout">
        ${renderSidebar('paste')}
        <main class="main-content paste-main-layout" >
            <!-- Sidebar Explorer -->
            <aside class="paste-sidebar" id="paste-sidebar-panel" style="width: 320px; flex-shrink: 0; height: 100vh; display: flex; flex-direction: column;">
                <div class="paste-sidebar-header">
                    <div class="paste-header-top">
                        <div class="paste-heading-group">
                            <h2 class="paste-sidebar-title">Pastes</h2>
                            <span class="paste-count-pill" id="paste-total-pill">0</span>
                        </div>
                        <div class="paste-header-actions">
                            <button id="toggle-select-mode-btn" class="btn btn-secondary btn-sm" title="Toggle selection mode" aria-label="Toggle batch selection">
                                <span>Select</span>
                            </button>
                            <button id="new-paste-btn" class="btn btn-primary btn-sm flex items-center gap-1.5" title="Create new paste (Ctrl+N)">
                                ${icons.plus} <span>New</span>
                            </button>
                        </div>
                    </div>

                    <!-- Search Input -->
                    <div class="paste-search-wrapper">
                        <span class="paste-search-icon">${icons.search}</span>
                        <input type="text" id="paste-search-input" class="paste-search-input" placeholder="Search pastes..." autocomplete="off">
                        <button id="paste-search-clear" class="paste-search-clear hidden" title="Clear search" aria-label="Clear search">
                            ${icons.x}
                        </button>
                    </div>

                    <!-- Batch Actions Bar (Shown when select mode is active) -->
                    <div id="paste-batch-bar" class="paste-batch-bar hidden">
                        <label class="paste-batch-select-all">
                            <input type="checkbox" id="batch-select-all-checkbox">
                            <span>Select all</span>
                        </label>
                        <div class="flex items-center gap-2">
                            <span id="batch-count-text" style="font-size: 0.75rem; color: var(--text-muted);">0 selected</span>
                            <button id="batch-delete-btn" class="btn btn-icon danger btn-sm" title="Delete selected" disabled>
                                ${icons.trash2}
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Pastes List -->
                <div class="paste-list-container" id="paste-list">
                    <!-- Populated via renderPasteList() -->
                </div>
            </aside>

            <!-- Editor / Workspace Area -->
            <div class="paste-workspace" id="paste-workspace" style="flex: 1; display: flex; flex-direction: column; height: 100vh; overflow: hidden; min-width: 0;">
                <!-- Top Toolbar -->
                <header class="paste-workspace-header" id="paste-workspace-header">
                    <div class="paste-title-wrapper">
                        <input type="text" id="paste-name" class="paste-title-input" placeholder="Untitled Paste" spellcheck="false" disabled>
                        <span id="paste-sync-badge" class="paste-sync-badge hidden">
                            <span class="paste-sync-dot"></span>
                            <span id="paste-sync-text">Saved</span>
                        </span>
                    </div>

                    <div class="paste-actions-toolbar" id="paste-actions-toolbar">
                        <button id="save-paste-btn" class="btn btn-secondary btn-sm flex items-center gap-1.5" title="Save changes (Ctrl+S)" disabled>
                            ${icons.save} <span>Save</span>
                        </button>
                        <button id="copy-content-btn" class="btn btn-secondary btn-sm flex items-center gap-1.5" title="Copy raw paste content" disabled>
                            ${icons.clipboard} <span>Copy</span>
                        </button>
                        <button id="download-paste-btn" class="btn btn-secondary btn-sm flex items-center gap-1.5" title="Download paste as file" disabled>
                            ${icons.download} <span>Download</span>
                        </button>
                        <button id="duplicate-paste-btn" class="btn btn-secondary btn-sm flex items-center gap-1.5" title="Duplicate paste" disabled>
                            ${icons.duplicate} <span>Duplicate</span>
                        </button>
                        <button id="copy-link-btn" class="btn btn-secondary btn-sm flex items-center gap-1.5" title="Copy paste link" disabled>
                            ${icons.link} <span>Link</span>
                        </button>
                        <button id="delete-paste-btn" class="btn btn-icon danger" title="Delete paste" disabled>
                            ${icons.trash2}
                        </button>
                    </div>
                </header>

                <!-- Code Editor Area with Line Numbers -->
                <div class="paste-editor-wrapper" id="paste-editor-wrapper">
                    <div class="paste-gutter" id="paste-gutter" aria-hidden="true">
                        <span class="paste-gutter-number">1</span>
                    </div>
                    <textarea id="paste-content" class="paste-textarea" placeholder="Start typing, paste code, logs, or notes..." spellcheck="false" disabled></textarea>
                </div>

                <!-- Statusbar -->
                <footer class="paste-statusbar" id="paste-statusbar">
                    <div class="paste-status-stats">
                        <span class="paste-status-stat-item" id="stat-lines">0 lines</span>
                        <span>·</span>
                        <span class="paste-status-stat-item" id="stat-words">0 words</span>
                        <span>·</span>
                        <span class="paste-status-stat-item" id="stat-chars">0 characters</span>
                        <span>·</span>
                        <span class="paste-status-stat-item" id="stat-size">0 B</span>
                        <span>·</span>
                        <span class="paste-status-stat-item" id="stat-cursor">Ln 1, Col 1</span>
                    </div>
                    <div class="paste-status-shortcuts">
                        <span>Ctrl+S to save · Tab to indent</span>
                    </div>
                </footer>

                <!-- Empty Workspace Placeholder (Hidden when active paste exists) -->
                <div class="paste-empty-workspace hidden" id="paste-empty-workspace">
                    <div class="paste-empty-card">
                        <div class="paste-empty-icon-ring">${icons.clipboard}</div>
                        <h3 class="paste-empty-title">No Paste Selected</h3>
                        <p class="paste-empty-sub">Choose a snippet from the sidebar or create a new paste to get started.</p>
                        <button id="empty-create-btn" class="btn btn-primary flex items-center gap-2 mt-2">
                            ${icons.plus} <span>Create New Paste</span>
                        </button>
                    </div>
                </div>
            </div>
        </main>
    </div>
    `;

    bindCommonEvents();

    // ── Component State ───────────────────────────────────────────────
    let pastes = [];
    let activePasteId = null;
    let isSelectMode = false;
    let selectedPasteIds = new Set();
    let searchQuery = '';
    let isSaving = false;
    let syncTimer = null;
    let pollTimer = null;

    // Snapshot references to prevent race conditions during polling/debouncing
    let lastSyncedName = '';
    let lastSyncedContent = '';
    let lastSyncedUpdatedAt = null;

    // DOM Elements
    const listEl = document.getElementById('paste-list');
    const totalPill = document.getElementById('paste-total-pill');
    const searchInput = document.getElementById('paste-search-input');
    const searchClearBtn = document.getElementById('paste-search-clear');
    const selectModeBtn = document.getElementById('toggle-select-mode-btn');
    const batchBar = document.getElementById('paste-batch-bar');
    const batchSelectAllCb = document.getElementById('batch-select-all-checkbox');
    const batchCountText = document.getElementById('batch-count-text');
    const batchDeleteBtn = document.getElementById('batch-delete-btn');

    const nameEl = document.getElementById('paste-name');
    const contentEl = document.getElementById('paste-content');
    const gutterEl = document.getElementById('paste-gutter');
    const syncBadge = document.getElementById('paste-sync-badge');
    const syncText = document.getElementById('paste-sync-text');

    const saveBtn = document.getElementById('save-paste-btn');
    const copyContentBtn = document.getElementById('copy-content-btn');
    const downloadBtn = document.getElementById('download-paste-btn');
    const duplicateBtn = document.getElementById('duplicate-paste-btn');
    const copyLinkBtn = document.getElementById('copy-link-btn');
    const deleteBtn = document.getElementById('delete-paste-btn');

    const statLines = document.getElementById('stat-lines');
    const statWords = document.getElementById('stat-words');
    const statChars = document.getElementById('stat-chars');
    const statSize = document.getElementById('stat-size');
    const statCursor = document.getElementById('stat-cursor');

    const editorWrapper = document.getElementById('paste-editor-wrapper');
    const emptyWorkspace = document.getElementById('paste-empty-workspace');
    const emptyCreateBtn = document.getElementById('empty-create-btn');

    // ── Helper Utilities ──────────────────────────────────────────────
    function escapeHTML(str) {
        return String(str == null ? '' : str).replace(/[&<>'"]/g,
            tag => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                "'": '&#39;',
                '"': '&quot;'
            }[tag])
        );
    }

    function setSyncState(state, text = '') {
        syncBadge.className = `paste-sync-badge ${state}`;
        syncBadge.classList.remove('hidden');
        if (text) {
            syncText.textContent = text;
        } else if (state === 'saved') {
            syncText.textContent = 'Saved';
        } else if (state === 'saving') {
            syncText.textContent = 'Saving...';
        } else if (state === 'unsaved') {
            syncText.textContent = 'Unsaved changes';
        } else if (state === 'error') {
            syncText.textContent = 'Save failed';
        }
    }

    function updateLineNumbers() {
        const lines = (contentEl.value || '').split('\n').length;
        let html = '';
        for (let i = 1; i <= lines; i++) {
            html += `<span class="paste-gutter-number">${i}</span>`;
        }
        gutterEl.innerHTML = html;
        gutterEl.scrollTop = contentEl.scrollTop;
    }

    function updateStatusStats() {
        const val = contentEl.value || '';
        const lines = val ? val.split('\n').length : 0;
        const words = val.trim() ? val.trim().split(/\s+/).length : 0;
        const chars = val.length;
        const bytes = new Blob([val]).size;

        statLines.textContent = `${lines} line${lines === 1 ? '' : 's'}`;
        statWords.textContent = `${words} word${words === 1 ? '' : 's'}`;
        statChars.textContent = `${chars} character${chars === 1 ? '' : 's'}`;
        statSize.textContent = formatSize(bytes);

        // Cursor position
        const selStart = contentEl.selectionStart || 0;
        const textBeforeCursor = val.slice(0, selStart);
        const curLine = textBeforeCursor.split('\n').length;
        const lastNewLine = textBeforeCursor.lastIndexOf('\n');
        const curCol = lastNewLine === -1 ? selStart + 1 : selStart - lastNewLine;
        statCursor.textContent = `Ln ${curLine}, Col ${curCol}`;
    }

    function setEditorEnabled(enabled) {
        nameEl.disabled = !enabled;
        contentEl.disabled = !enabled;
        saveBtn.disabled = !enabled;
        copyContentBtn.disabled = !enabled;
        downloadBtn.disabled = !enabled;
        duplicateBtn.disabled = !enabled;
        copyLinkBtn.disabled = !enabled;
        deleteBtn.disabled = !enabled;

        if (enabled) {
            editorWrapper.classList.remove('hidden');
            emptyWorkspace.classList.add('hidden');
        } else {
            editorWrapper.classList.add('hidden');
            emptyWorkspace.classList.remove('hidden');
            syncBadge.classList.add('hidden');
            nameEl.value = '';
            contentEl.value = '';
            statLines.textContent = '0 lines';
            statWords.textContent = '0 words';
            statChars.textContent = '0 characters';
            statSize.textContent = '0 B';
            statCursor.textContent = 'Ln 1, Col 1';
        }
    }

    // ── Delete Confirmation Modal ─────────────────────────────────────
    function showDeleteModal({ title, count = 1, onConfirm }) {
        showModal(`
            <div class="flex-col items-center text-center">
                <div class="paste-delete-modal-icon">
                    ${icons.trash2}
                </div>
                <h3 class="modal-title">${count > 1 ? `Delete ${count} Pastes?` : 'Delete Paste?'}</h3>
                <p class="modal-subtitle">
                    ${count > 1 
                        ? `Are you sure you want to delete these ${count} selected pastes? This action cannot be undone.` 
                        : 'Are you sure you want to permanently delete this paste? This action cannot be undone.'}
                </p>
                ${count === 1 ? `<div class="paste-delete-modal-target">${escapeHTML(title || 'Untitled Paste')}</div>` : ''}
                <div class="flex gap-2 justify-end mt-4" style="width: 100%;">
                    <button type="button" class="btn btn-ghost" id="cancel-delete-modal-btn">Cancel</button>
                    <button type="button" class="btn btn-danger" id="confirm-delete-modal-btn">Delete Permanently</button>
                </div>
            </div>
        `);

        const cancelBtn = document.getElementById('cancel-delete-modal-btn');
        const confirmBtn = document.getElementById('confirm-delete-modal-btn');

        cancelBtn.addEventListener('click', () => {
            window.removeEventListener('keydown', onKeyDown);
            hideModal();
        });

        const onKeyDown = (e) => {
            // The dialog can also close via Cancel or an overlay click; drop
            // the listener then so a later Enter can't delete a paste.
            const modal = document.getElementById('modal-container');
            if (!confirmBtn.isConnected || !modal || modal.classList.contains('hidden')) {
                window.removeEventListener('keydown', onKeyDown);
                return;
            }
            if (e.key === 'Escape') {
                hideModal();
                window.removeEventListener('keydown', onKeyDown);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                window.removeEventListener('keydown', onKeyDown);
                hideModal();
                onConfirm();
            }
        };
        window.addEventListener('keydown', onKeyDown);

        confirmBtn.addEventListener('click', () => {
            window.removeEventListener('keydown', onKeyDown);
            hideModal();
            onConfirm();
        });
    }

    // ── Core Operations ───────────────────────────────────────────────
    async function loadPastes() {
        try {
            const data = await api.getPastes();
            pastes = data.pastes || [];
            totalPill.textContent = pastes.length;
            renderPasteList();
        } catch (e) {
            showToast('Failed to load pastes', 'error');
        }
    }

    function renderPasteList() {
        const query = searchQuery.trim().toLowerCase();
        const filtered = pastes.filter(p => {
            if (!query) return true;
            const nameMatch = (p.name || '').toLowerCase().includes(query);
            const previewMatch = (p.preview || '').toLowerCase().includes(query);
            return nameMatch || previewMatch;
        });

        if (pastes.length === 0) {
            listEl.innerHTML = `
                <div style="padding: 2.5rem 1rem; text-align: center; color: var(--text-muted);">
                    <div style="font-size: 0.88rem; font-weight: 500; margin-bottom: 0.35rem; color: var(--text-secondary);">No pastes yet</div>
                    <div style="font-size: 0.78rem;">Click "+ New" above to write your first paste</div>
                </div>
            `;
            return;
        }

        if (filtered.length === 0) {
            listEl.innerHTML = `
                <div style="padding: 2rem 1rem; text-align: center; color: var(--text-muted); font-size: 0.82rem;">
                    No pastes match "${escapeHTML(searchQuery)}"
                </div>
            `;
            return;
        }

        listEl.innerHTML = filtered.map(p => {
            const isActive = p.id === activePasteId;
            const isChecked = selectedPasteIds.has(p.id);
            const displayName = p.name ? escapeHTML(p.name) : '<em>Untitled Paste</em>';
            const preview = p.preview ? escapeHTML(p.preview) : '<span style="font-style: italic; opacity: 0.6;">(Empty content)</span>';
            const timeStr = formatDate(p.updated_at);
            const bytesStr = formatSize(p.content_length || 0);

            return `
            <div class="paste-card ${isActive ? 'active' : ''}" data-id="${p.id}">
                <div class="paste-card-header">
                    <div class="paste-card-title-group">
                        ${isSelectMode ? `
                            <input type="checkbox" class="paste-card-checkbox" data-id="${p.id}" ${isChecked ? 'checked' : ''}>
                        ` : ''}
                        <span class="paste-card-title" title="${escapeHTML(p.name || 'Untitled Paste')}">${displayName}</span>
                    </div>
                    <div class="paste-card-actions">
                        <button class="paste-card-action-btn copy-card-btn" data-id="${p.id}" title="Copy content" aria-label="Copy paste content">
                            ${icons.clipboard}
                        </button>
                        <button class="paste-card-action-btn danger delete-card-btn" data-id="${p.id}" title="Delete paste" aria-label="Delete paste">
                            ${icons.trash2}
                        </button>
                    </div>
                </div>
                <div class="paste-card-preview">${preview}</div>
                <div class="paste-card-footer">
                    <span class="paste-card-time">${timeStr}</span>
                    <span class="paste-card-badge">${bytesStr}</span>
                </div>
            </div>
            `;
        }).join('');

        // Card Click Handler
        listEl.querySelectorAll('.paste-card').forEach(card => {
            card.addEventListener('click', (e) => {
                // If clicked on an action button or checkbox, do not select card
                if (e.target.closest('.paste-card-actions') || e.target.closest('.paste-card-checkbox')) return;
                const id = card.dataset.id;
                if (id !== activePasteId) {
                    loadPaste(id);
                }
            });
        });

        // Quick Copy Button on list card
        listEl.querySelectorAll('.copy-card-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const id = btn.dataset.id;
                try {
                    let text = '';
                    if (id === activePasteId) {
                        text = contentEl.value;
                    } else {
                        const data = await api.getPaste(id);
                        text = data.paste?.content || '';
                    }
                    await navigator.clipboard.writeText(text);
                    btn.innerHTML = icons.check;
                    btn.style.color = 'var(--success)';
                    showToast('Paste content copied to clipboard');
                    setTimeout(() => {
                        btn.innerHTML = icons.clipboard;
                        btn.style.color = '';
                    }, 1500);
                } catch {
                    showToast('Failed to copy to clipboard', 'error');
                }
            });
        });

        // Quick Delete Button on list card
        listEl.querySelectorAll('.delete-card-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = btn.dataset.id;
                const target = pastes.find(x => x.id === id);
                showDeleteModal({
                    title: target?.name || 'Untitled Paste',
                    onConfirm: () => deletePasteById(id)
                });
            });
        });

        // Checkbox toggle
        if (isSelectMode) {
            listEl.querySelectorAll('.paste-card-checkbox').forEach(cb => {
                cb.addEventListener('change', (e) => {
                    const id = e.target.dataset.id;
                    if (e.target.checked) {
                        selectedPasteIds.add(id);
                    } else {
                        selectedPasteIds.delete(id);
                    }
                    updateBatchBar();
                });
            });
        }
    }

    async function loadPaste(id, background = false) {
        if (!id) {
            activePasteId = null;
            setEditorEnabled(false);
            renderPasteList();
            return;
        }

        // Flush any pending save on current paste before loading next
        if (!background && syncTimer) {
            clearTimeout(syncTimer);
            syncTimer = null;
            await saveCurrentPaste();
        }

        let data;
        try {
            data = await api.getPaste(id);
        } catch (e) {
            if (background) {
                if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
                return;
            }
            showToast('Failed to load paste', 'error');
            // If the requested paste is missing, try fallback to first paste
            if (pastes.length > 0 && pastes[0].id !== id) {
                loadPaste(pastes[0].id);
            } else {
                setEditorEnabled(false);
            }
            return;
        }

        const p = data.paste;
        if (!p) {
            setEditorEnabled(false);
            return;
        }

        // If background polling from another tab
        if (background) {
            // A slow poll for a paste we've since switched away from must not
            // write into the newly opened one.
            if (id !== activePasteId) return;
            if (p.updated_at === lastSyncedUpdatedAt) return;
            const nameUnsaved = nameEl.value !== lastSyncedName;
            const contentUnsaved = contentEl.value !== lastSyncedContent;

            if (!nameUnsaved && nameEl.value !== p.name) {
                nameEl.value = p.name;
            }
            if (!contentUnsaved && contentEl.value !== p.content) {
                const scroll = contentEl.scrollTop;
                contentEl.value = p.content;
                contentEl.scrollTop = scroll;
                updateLineNumbers();
                updateStatusStats();
            }

            lastSyncedName = p.name;
            lastSyncedContent = p.content;
            lastSyncedUpdatedAt = p.updated_at;

            const item = pastes.find(x => x.id === id);
            if (item) {
                item.name = p.name;
                item.preview = (p.content || '').slice(0, 140);
                item.content_length = (p.content || '').length;
                item.updated_at = p.updated_at;
                renderPasteList();
            }
            return;
        }

        // Full active paste selection
        activePasteId = id;
        setEditorEnabled(true);

        nameEl.value = p.name || '';
        contentEl.value = p.content || '';
        contentEl.scrollTop = 0;

        lastSyncedName = p.name || '';
        lastSyncedContent = p.content || '';
        lastSyncedUpdatedAt = p.updated_at;

        setSyncState('saved');
        updateLineNumbers();
        updateStatusStats();
        renderPasteList();

        try {
            history.replaceState(null, '', `#paste/${id}`);
        } catch (_) {}

        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(() => {
            if (activePasteId === id && !isSaving && !syncTimer) {
                loadPaste(id, true);
            }
        }, POLL_MS);
    }

    async function saveCurrentPaste() {
        if (!activePasteId || isSaving) return;

        isSaving = true;
        setSyncState('saving');

        const snapshotName = nameEl.value;
        const snapshotContent = contentEl.value;

        try {
            await api.updatePaste(activePasteId, {
                name: snapshotName,
                content: snapshotContent,
            });

            lastSyncedName = snapshotName;
            lastSyncedContent = snapshotContent;
            lastSyncedUpdatedAt = new Date().toISOString();

            if (nameEl.value === snapshotName && contentEl.value === snapshotContent) {
                setSyncState('saved');
            } else {
                setSyncState('unsaved');
            }

            const p = pastes.find(x => x.id === activePasteId);
            if (p) {
                p.name = snapshotName;
                p.preview = snapshotContent.slice(0, 140);
                p.content_length = snapshotContent.length;
                p.updated_at = lastSyncedUpdatedAt;
                renderPasteList();
            }
        } catch (e) {
            setSyncState('error');
            showToast('Failed to save paste changes', 'error');
        } finally {
            isSaving = false;
        }
    }

    function triggerSync() {
        if (!activePasteId) return;
        setSyncState('unsaved');
        if (syncTimer) clearTimeout(syncTimer);
        syncTimer = setTimeout(async () => {
            syncTimer = null;
            await saveCurrentPaste();
        }, SAVE_DEBOUNCE_MS);
    }

    async function createNewPaste() {
        if (syncTimer) {
            clearTimeout(syncTimer);
            syncTimer = null;
            await saveCurrentPaste();
        }
        try {
            const data = await api.createPaste('Untitled Paste', '');
            await loadPastes();
            await loadPaste(data.id);
            nameEl.focus();
            nameEl.select();
            showToast('New paste created');
        } catch (e) {
            showToast('Failed to create paste', 'error');
        }
    }

    async function duplicatePaste() {
        if (!activePasteId) return;
        const currName = nameEl.value.trim() || 'Untitled Paste';
        const currContent = contentEl.value;
        try {
            const newName = `${currName} (Copy)`;
            const data = await api.createPaste(newName, currContent);
            await loadPastes();
            await loadPaste(data.id);
            showToast('Paste duplicated');
        } catch {
            showToast('Failed to duplicate paste', 'error');
        }
    }

    async function deletePasteById(id) {
        if (!id) return;

        // Only disarm sync/poll when the open paste is the one being deleted;
        // otherwise the open paste would silently stop syncing.
        const wasActive = activePasteId === id;
        if (wasActive) {
            if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
        }

        try {
            await api.deletePaste(id);
            showToast('Paste deleted');

            // Find next paste to focus if active one was deleted
            const delIndex = pastes.findIndex(p => p.id === id);
            pastes = pastes.filter(p => p.id !== id);
            selectedPasteIds.delete(id);
            totalPill.textContent = pastes.length;

            if (wasActive) {
                activePasteId = null;
                if (pastes.length > 0) {
                    const nextIndex = Math.min(delIndex, pastes.length - 1);
                    const nextId = pastes[nextIndex].id;
                    await loadPaste(nextId);
                } else {
                    setEditorEnabled(false);
                    try { history.replaceState(null, '', '#paste'); } catch (_) {}
                    renderPasteList();
                }
            } else {
                renderPasteList();
            }
            updateBatchBar();
        } catch (e) {
            showToast('Failed to delete paste', 'error');
        }
    }

    async function deleteBatchPastes() {
        const ids = Array.from(selectedPasteIds);
        if (ids.length === 0) return;

        showDeleteModal({
            title: `${ids.length} Pastes`,
            count: ids.length,
            onConfirm: async () => {
                if (selectedPasteIds.has(activePasteId)) {
                    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
                    if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
                }

                try {
                    if (api.batchDeletePastes) {
                        await api.batchDeletePastes(ids);
                    } else {
                        for (const id of ids) {
                            await api.deletePaste(id);
                        }
                    }

                    showToast(`${ids.length} paste${ids.length === 1 ? '' : 's'} deleted`);

                    const wasActiveDeleted = selectedPasteIds.has(activePasteId);
                    pastes = pastes.filter(p => !selectedPasteIds.has(p.id));
                    selectedPasteIds.clear();
                    totalPill.textContent = pastes.length;

                    if (wasActiveDeleted) {
                        activePasteId = null;
                        if (pastes.length > 0) {
                            await loadPaste(pastes[0].id);
                        } else {
                            setEditorEnabled(false);
                            try { history.replaceState(null, '', '#paste'); } catch (_) {}
                            renderPasteList();
                        }
                    } else {
                        renderPasteList();
                    }
                    toggleSelectMode(false);
                } catch {
                    showToast('Failed to delete selected pastes', 'error');
                }
            }
        });
    }

    function toggleSelectMode(force) {
        isSelectMode = typeof force === 'boolean' ? force : !isSelectMode;
        selectModeBtn.classList.toggle('active', isSelectMode);
        selectModeBtn.querySelector('span').textContent = isSelectMode ? 'Cancel' : 'Select';
        batchBar.classList.toggle('hidden', !isSelectMode);
        if (!isSelectMode) {
            selectedPasteIds.clear();
        }
        updateBatchBar();
        renderPasteList();
    }

    function updateBatchBar() {
        const count = selectedPasteIds.size;
        batchCountText.textContent = `${count} selected`;
        batchDeleteBtn.disabled = count === 0;
        batchSelectAllCb.checked = pastes.length > 0 && count === pastes.length;
    }

    // ── Event Bindings ────────────────────────────────────────────────
    // New paste buttons
    document.getElementById('new-paste-btn').addEventListener('click', createNewPaste);
    emptyCreateBtn.addEventListener('click', createNewPaste);

    // Save button
    saveBtn.addEventListener('click', async () => {
        if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
        await saveCurrentPaste();
        showToast('Changes saved');
    });

    // Copy Content button
    copyContentBtn.addEventListener('click', async () => {
        const text = contentEl.value;
        try {
            await navigator.clipboard.writeText(text);
            copyContentBtn.querySelector('span').textContent = 'Copied!';
            showToast('Paste content copied to clipboard');
            setTimeout(() => {
                copyContentBtn.querySelector('span').textContent = 'Copy';
            }, 1800);
        } catch {
            showToast('Failed to copy to clipboard', 'error');
        }
    });

    // Download button
    downloadBtn.addEventListener('click', () => {
        const rawName = (nameEl.value.trim() || 'untitled-paste').replace(/[\\/:*?"<>|]/g, '-');
        const filename = rawName.includes('.') ? rawName : `${rawName}.txt`;
        const blob = new Blob([contentEl.value], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`Downloaded as ${filename}`);
    });

    // Duplicate button
    duplicateBtn.addEventListener('click', duplicatePaste);

    // Copy link button
    copyLinkBtn.addEventListener('click', async () => {
        if (!activePasteId) return;
        const link = `${window.location.origin}/#paste/${activePasteId}`;
        try {
            await navigator.clipboard.writeText(link);
            copyLinkBtn.querySelector('span').textContent = 'Copied!';
            showToast('Paste link copied to clipboard');
            setTimeout(() => {
                copyLinkBtn.querySelector('span').textContent = 'Link';
            }, 1800);
        } catch {
            showToast('Failed to copy link', 'error');
        }
    });

    // Delete active paste button
    deleteBtn.addEventListener('click', () => {
        if (!activePasteId) return;
        const p = pastes.find(x => x.id === activePasteId);
        showDeleteModal({
            title: p?.name || nameEl.value || 'Untitled Paste',
            onConfirm: () => deletePasteById(activePasteId)
        });
    });

    // Selection mode toggle
    selectModeBtn.addEventListener('click', () => toggleSelectMode());

    // Batch select all
    batchSelectAllCb.addEventListener('change', (e) => {
        if (e.target.checked) {
            pastes.forEach(p => selectedPasteIds.add(p.id));
        } else {
            selectedPasteIds.clear();
        }
        updateBatchBar();
        renderPasteList();
    });

    // Batch delete
    batchDeleteBtn.addEventListener('click', deleteBatchPastes);

    // Search input
    searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        searchClearBtn.classList.toggle('hidden', !searchQuery);
        renderPasteList();
    });

    searchClearBtn.addEventListener('click', () => {
        searchInput.value = '';
        searchQuery = '';
        searchClearBtn.classList.add('hidden');
        searchInput.focus();
        renderPasteList();
    });

    // Editor inputs & auto-sync
    nameEl.addEventListener('input', triggerSync);

    contentEl.addEventListener('input', () => {
        updateLineNumbers();
        updateStatusStats();
        triggerSync();
    });

    contentEl.addEventListener('scroll', () => {
        gutterEl.scrollTop = contentEl.scrollTop;
    });

    contentEl.addEventListener('click', updateStatusStats);
    contentEl.addEventListener('keyup', updateStatusStats);

    // Tab key handling for code indentation in textarea
    contentEl.addEventListener('keydown', (e) => {
        // Ctrl+S / Cmd+S save shortcut
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
            saveCurrentPaste();
            return;
        }

        // Tab indentation
        if (e.key === 'Tab') {
            e.preventDefault();
            const start = contentEl.selectionStart;
            const end = contentEl.selectionEnd;
            const val = contentEl.value;

            if (e.shiftKey) {
                // Dedent 2 spaces if possible
                const lineStart = val.lastIndexOf('\n', start - 1) + 1;
                if (val.slice(lineStart, lineStart + 2) === '  ') {
                    contentEl.value = val.slice(0, lineStart) + val.slice(lineStart + 2);
                    contentEl.selectionStart = Math.max(lineStart, start - 2);
                    contentEl.selectionEnd = Math.max(lineStart, end - 2);
                }
            } else {
                // Indent with 2 spaces
                contentEl.value = val.substring(0, start) + '  ' + val.substring(end);
                contentEl.selectionStart = contentEl.selectionEnd = start + 2;
            }

            updateLineNumbers();
            updateStatusStats();
            triggerSync();
        }
    });

    // ── Global Keyboard Shortcuts (Ctrl+N for new paste) ─────────────
    const onGlobalKeyDown = (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && !e.shiftKey) {
            // Check if not focused in regular text input
            if (document.activeElement?.tagName !== 'INPUT' || document.activeElement === searchInput) {
                e.preventDefault();
                createNewPaste();
            }
        }
    };
    window.addEventListener('keydown', onGlobalKeyDown);

    // ── Cleanup on hash change / unmount ──────────────────────────────
    const onLeaveHashChange = async () => {
        const hash = window.location.hash.slice(1).split('/')[0] || '';
        if (hash === 'paste') return;
        window.removeEventListener('hashchange', onLeaveHashChange);
        window.removeEventListener('keydown', onGlobalKeyDown);
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
        if (syncTimer) {
            clearTimeout(syncTimer);
            syncTimer = null;
            try { await saveCurrentPaste(); } catch (_) {}
        }
    };
    window.addEventListener('hashchange', onLeaveHashChange);

    // ── Initial Data Load ─────────────────────────────────────────────
    await loadPastes();

    const targetId = initialPasteId || window.location.hash.slice(1).split('/')[1] || null;
    if (targetId && pastes.some(p => p.id === targetId)) {
        await loadPaste(targetId);
    } else if (pastes.length > 0) {
        await loadPaste(pastes[0].id);
    } else {
        setEditorEnabled(false);
    }

    // ── Return View Controller for Router ─────────────────────────────
    return {
        selectPaste: async (id) => {
            if (id && id !== activePasteId) {
                await loadPaste(id);
            }
        }
    };
}
