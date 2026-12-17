import { api } from '../api.js';
import { uploadQueue } from '../components/uploadQueue.js';
import { uploadFileChunked } from '../utils/fileTransfer.js';
import { askEncryptionPassword } from '../components/encryptPasswordModal.js';
import { icons } from '../utils/icons.js';
import { getFileTypeInfo, formatSize, formatDate, isHtmlFile, isViewableInlineFile } from '../utils/formatters.js';
import { openPdfViewer } from '../utils/pdfViewer.js';
import { openCommentModal } from '../components/commentModal.js';
import { openCliModal } from '../components/cliModal.js';
import { refreshStorageMeter } from '../components/ui.js';

export async function renderTempFiles(appEl, { renderSidebar, bindCommonEvents, showToast, showModal, hideModal }) {
    appEl.innerHTML = `
        <div class="app-layout">
            ${renderSidebar('tempFiles')}
            <main class="main-content">
                <header class="top-nav-bar">
                    <div class="top-nav-left flex items-center gap-3">
                        <div class="view-header-title">
                            <div class="flex items-center gap-2.5">
                                <h1>Temp Files</h1>
                                <span class="badge-counter" id="temp-count-badge">0 active</span>
                            </div>
                            <span class="view-header-subtitle">Auto-expiring & Burn-on-Read secure transfer</span>
                        </div>
                        <div class="search-command-bar" style="margin-left: 1.25rem;">
                            <span class="search-icon">${icons.search}</span>
                            <input type="text" id="temp-search-input" placeholder="Search by name, slug..." autocomplete="off">
                            <button type="button" class="search-shortcut search-clear-btn" id="temp-search-clear" style="display:none;" title="Clear search" aria-label="Clear search">${icons.x}</button>
                        </div>
                    </div>
                    <div class="top-nav-right flex items-center gap-2.5">
                        <div class="segmented-control" id="temp-filter-segments">
                            <button type="button" class="segment-btn active" data-filter="all">All</button>
                            <button type="button" class="segment-btn" data-filter="burn">🔥 Burn on Read</button>
                            <button type="button" class="segment-btn" data-filter="expiring">⏱ Expiring</button>
                        </div>
                        <div class="segmented-control" id="temp-view-segments">
                            <button type="button" class="segment-btn active" data-view="grid" title="Grid View">
                                ${icons.grid} <span>Grid</span>
                            </button>
                            <button type="button" class="segment-btn" data-view="list" title="List View">
                                ${icons.list} <span>List</span>
                            </button>
                        </div>
                        <button id="upload-temp-btn" class="btn btn-primary flex items-center gap-2">
                            ${icons.uploadCloud}
                            <span>Upload Temp File</span>
                        </button>
                    </div>
                </header>

                <div class="content-area" id="temp-drop-target" style="position: relative;">
                    <input type="file" id="temp-file-input" style="display:none;" multiple>
                    <div id="temp-drop-overlay" class="temp-drop-overlay">
                        <div class="temp-drop-overlay-inner">
                            <div class="drop-icon-pulse">${icons.clock}</div>
                            <h2 style="margin: 0.75rem 0 0.25rem 0;">Drop to upload as temp file</h2>
                            <p style="color: var(--text-secondary); margin: 0; font-size: 0.9rem;">You'll choose retention lifetime and encryption next</p>
                        </div>
                    </div>
                    <div class="temp-content-wrapper" id="temp-files-container">
                        <!-- Populated by renderContent() -->
                    </div>
                </div>
            </main>
        </div>
    `;

    bindCommonEvents();

    // ── State ──────────────────────────────────────────────────────────
    let rawFiles = [];
    let currentFilter = 'all';
    let currentView = 'grid';
    let searchQuery = '';

    const dropTarget = document.getElementById('temp-drop-target');
    const dropOverlay = document.getElementById('temp-drop-overlay');
    const fileInput = document.getElementById('temp-file-input');
    const container = document.getElementById('temp-files-container');
    const countBadge = document.getElementById('temp-count-badge');
    const searchInput = document.getElementById('temp-search-input');
    const searchClear = document.getElementById('temp-search-clear');
    const filterSegments = document.getElementById('temp-filter-segments');
    const viewSegments = document.getElementById('temp-view-segments');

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

    function showDeleteModal(file, onConfirm) {
        showModal(`
            <div class="flex-col items-center text-center">
                <div class="paste-delete-modal-icon">
                    ${icons.trash2}
                </div>
                <h3 class="modal-title">Delete Temporary File?</h3>
                <p class="modal-subtitle">
                    This file and its cloud storage object will be permanently purged immediately.
                </p>
                <div class="paste-delete-modal-target">${escapeHTML(file.name)}</div>
                <div class="flex gap-2 justify-end mt-4" style="width: 100%;">
                    <button type="button" class="btn btn-ghost" id="cancel-del-temp-btn">Cancel</button>
                    <button type="button" class="btn btn-danger" id="confirm-del-temp-btn">Delete Permanently</button>
                </div>
            </div>
        `);

        document.getElementById('cancel-del-temp-btn')?.addEventListener('click', hideModal);
        document.getElementById('confirm-del-temp-btn')?.addEventListener('click', () => {
            hideModal();
            onConfirm();
        });
    }

    function getFilteredFiles() {
        return rawFiles.filter(f => {
            // Type filter
            if (currentFilter === 'burn' && !f.is_one_time) return false;
            if (currentFilter === 'expiring' && f.is_one_time) return false;

            // Search filter
            if (searchQuery) {
                const q = searchQuery.toLowerCase();
                const nameMatch = (f.name || '').toLowerCase().includes(q);
                const slugMatch = (f.custom_url_path || '').toLowerCase().includes(q);
                const notesMatch = (f.notes || '').toLowerCase().includes(q);
                return nameMatch || slugMatch || notesMatch;
            }
            return true;
        });
    }

    function renderContent() {
        const files = getFilteredFiles();
        countBadge.textContent = `${rawFiles.length} active`;

        if (rawFiles.length === 0) {
            container.innerHTML = `
                <div class="temp-empty-hero">
                    <div class="temp-empty-pulse-badge">
                        <span class="temp-pulse-ring"></span>
                        ${icons.clock}
                    </div>
                    <h2 class="temp-empty-hero-title">Ephemeral Cloud Vault</h2>
                    <p class="temp-empty-hero-sub">
                        Securely share sensitive files that self-destruct automatically. Files can be configured to burn instantly upon first download, or purge after 1 hour, 24 hours, or 7 days.
                    </p>

                    <div class="temp-drop-zone-card" id="temp-hero-dropzone">
                        <div class="temp-drop-zone-inner">
                            <div class="temp-drop-icon">${icons.uploadCloud}</div>
                            <div class="temp-drop-text">
                                <strong>Drag and drop files here</strong> to set retention policy
                            </div>
                            <span class="temp-drop-hint">Supports single or multi-file uploads with optional client-side AES-GCM encryption</span>
                            <button type="button" class="btn btn-primary btn-sm mt-2" id="hero-select-btn">
                                ${icons.plus} <span>Select Files to Upload</span>
                            </button>
                        </div>
                    </div>

                    <div class="temp-features-grid">
                        <div class="temp-feature-card">
                            <div class="temp-feature-icon burn">${icons.power}</div>
                            <div class="temp-feature-info">
                                <h4>Burn on Read</h4>
                                <p>Single-use download. The file and stored object are permanently deleted the moment the recipient finishes downloading.</p>
                            </div>
                        </div>
                        <div class="temp-feature-card">
                            <div class="temp-feature-icon time">${icons.clock}</div>
                            <div class="temp-feature-info">
                                <h4>Auto-Expiring Lifespan</h4>
                                <p>Set a strict 1-hour, 24-hour, or 7-day retention period. Scheduled cleanup permanently purges expired items.</p>
                            </div>
                        </div>
                        <div class="temp-feature-card">
                            <div class="temp-feature-icon lock">${icons.lock}</div>
                            <div class="temp-feature-info">
                                <h4>Client Encryption</h4>
                                <p>Files can be encrypted client-side in your browser before upload. Zero plaintext is stored in the vault.</p>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            document.getElementById('hero-select-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                showLifetimePicker(null);
            });

            document.getElementById('temp-hero-dropzone')?.addEventListener('click', () => {
                showLifetimePicker(null);
            });
            return;
        }

        if (files.length === 0) {
            container.innerHTML = `
                <div class="empty-state-box" style="padding: 3rem 1rem;">
                    <div class="empty-icon-ring">${icons.search}</div>
                    <h3 class="empty-title">No matching temp files</h3>
                    <p class="empty-sub">No files found matching the current filter and search query.</p>
                </div>
            `;
            return;
        }

        if (currentView === 'list') {
            container.innerHTML = `
                <div class="table-container">
                    <table class="file-table">
                        <thead>
                            <tr>
                                <th class="col-name">File</th>
                                <th>Policy & Expiry</th>
                                <th>Direct Slug</th>
                                <th class="col-size">Size</th>
                                <th class="col-date">Uploaded</th>
                                <th class="col-actions">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${files.map(f => {
                                const typeInfo = getFileTypeInfo(f.name);
                                const isBurn = !!f.is_one_time;
                                const expText = isBurn ? '🔥 Burn on Read' : (f.expires_at ? formatDate(f.expires_at) : 'Active');
                                const slug = f.custom_url_path ? f.custom_url_path.replace(/^\//, '') : '';
                                const hasComment = !!(f.notes && String(f.notes).trim());

                                return `
                                    <tr class="file-row" data-file-id="${f.id}">
                                        <td class="col-name">
                                            <div class="row-name-cell">
                                                <div class="row-icon-pill ${typeInfo.colorClass}">${typeInfo.iconSvg}</div>
                                                <div class="row-name-text-stack">
                                                    <span class="row-item-name" title="${escapeHTML(f.name)}">
                                                        ${f.is_encrypted ? `<span class="lock-indicator-inline mr-1">${icons.lock}</span>` : ''}
                                                        ${escapeHTML(f.name)}
                                                    </span>
                                                    ${hasComment ? `<div class="file-card-comment-line row-comment-line" data-id="${f.id}" title="${escapeHTML(f.notes)}"><span class="comment-icon-inline">${icons.messageSquare}</span><span class="comment-text-inline">${escapeHTML(String(f.notes).split(/\r?\n/).map(l => l.trim()).filter(Boolean).join(' · '))}</span></div>` : ''}
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <span class="temp-policy-badge ${isBurn ? 'burn' : 'expiring'}">
                                                <span class="temp-pulse-dot ${isBurn ? 'red' : 'amber'}"></span>
                                                ${expText}
                                            </span>
                                        </td>
                                        <td>
                                            ${slug ? `
                                                <div class="copy-pill-wrapper">
                                                    <button class="copy-url-pill copy-slug-btn" data-url="${escapeHTML(location.origin + '/' + slug)}" title="Click to copy public link">
                                                        <span>/${escapeHTML(slug)}</span>
                                                        <span class="copy-icon">${icons.copy}</span>
                                                    </button>
                                                </div>
                                            ` : '<span style="color:var(--text-disabled)">—</span>'}
                                        </td>
                                        <td class="col-size">${formatSize(f.size)}</td>
                                        <td class="col-date">${formatDate(f.created_at)}</td>
                                        <td class="col-actions">
                                            <div class="row-hover-actions">
                                                ${isViewableInlineFile(f) ? `<button class="btn-icon view-pdf-btn" data-id="${f.id}" title="View ${isHtmlFile(f) ? 'HTML' : 'PDF'} in browser" aria-label="View ${isHtmlFile(f) ? 'HTML' : 'PDF'}">${icons.eye}</button>` : ''}
                                                <button class="btn-icon temp-cli-btn" data-id="${f.id}" title="CLI Download (curl / iwr)" aria-label="CLI Download">${icons.terminal}</button>
                                                <button class="btn-icon comment-btn ${hasComment ? 'is-active' : ''}" data-id="${f.id}" title="${hasComment ? 'Edit note' : 'Add note'}" aria-label="Note">${icons.messageSquare}</button>
                                                <button class="btn-icon download-btn" data-path="${escapeHTML(f.custom_url_path || '')}" title="Download" aria-label="Download">${icons.download}</button>
                                                <button class="btn-icon del-btn danger" data-id="${f.id}" title="Delete" aria-label="Delete">${icons.trash2}</button>
                                            </div>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            `;
        } else {
            // Grid View
            container.innerHTML = `
                <div class="temp-grid-layout">
                    ${files.map(f => {
                        const typeInfo = getFileTypeInfo(f.name);
                        const isBurn = !!f.is_one_time;
                        const expText = isBurn ? 'Burn on Read' : (f.expires_at ? formatDate(f.expires_at) : 'Active');
                        const slug = f.custom_url_path ? f.custom_url_path.replace(/^\//, '') : '';
                        const hasComment = !!(f.notes && String(f.notes).trim());
                        const commentShort = hasComment ? (f.notes.length > 80 ? f.notes.slice(0, 79) + '…' : f.notes) : '';

                        return `
                            <div class="temp-file-card" data-file-id="${f.id}">
                                <div class="temp-file-card-header">
                                    <span class="temp-policy-badge ${isBurn ? 'burn' : 'expiring'}">
                                        <span class="temp-pulse-dot ${isBurn ? 'red' : 'amber'}"></span>
                                        ${expText}
                                    </span>
                                    <div class="flex items-center gap-1.5">
                                        ${f.is_encrypted ? `<span class="temp-policy-badge encrypted" title="Encrypted">${icons.lock}</span>` : ''}
                                    </div>
                                </div>

                                <div class="temp-file-main-body">
                                    <div class="temp-file-icon-box ${typeInfo.colorClass}">
                                        ${typeInfo.iconSvg}
                                    </div>
                                    <div class="temp-file-details">
                                        <div class="temp-file-title" title="${escapeHTML(f.name)}">
                                            <span>${escapeHTML(f.name)}</span>
                                        </div>
                                        <div class="temp-file-meta-line">
                                            <span>${formatSize(f.size)}</span>
                                            <span>·</span>
                                            <span>${escapeHTML(typeInfo.type)}</span>
                                        </div>
                                        ${hasComment ? `
                                            <div class="file-card-comment-line mt-1.5" data-id="${f.id}" title="${escapeHTML(f.notes)}">
                                                <span class="comment-icon-inline">${icons.messageSquare}</span>
                                                <span class="comment-text-inline">${escapeHTML(commentShort)}</span>
                                            </div>
                                        ` : ''}
                                    </div>
                                </div>

                                ${slug ? `
                                    <div class="temp-url-slug-pill copy-slug-btn" data-url="${escapeHTML(location.origin + '/' + slug)}" title="Click to copy public link">
                                        <span>/${escapeHTML(slug)}</span>
                                        <span>${icons.copy}</span>
                                    </div>
                                ` : ''}

                                <div class="temp-actions-footer mt-3">
                                    ${isViewableInlineFile(f) ? `<button class="btn-icon view-pdf-btn" data-id="${f.id}" title="View ${isHtmlFile(f) ? 'HTML' : 'PDF'} in browser" aria-label="View ${isHtmlFile(f) ? 'HTML' : 'PDF'}">${icons.eye}</button>` : ''}
                                    <button class="btn-icon comment-btn ${hasComment ? 'is-active' : ''}" data-id="${f.id}" title="${hasComment ? 'Edit note' : 'Add note'}" aria-label="Note">
                                        ${icons.messageSquare}
                                    </button>
                                    <button class="btn-icon temp-cli-btn" data-id="${f.id}" title="Copy CLI download (curl / iwr)" aria-label="CLI commands">
                                        ${icons.terminal}
                                    </button>
                                    <button class="btn-icon copy-link-btn" data-path="${escapeHTML(f.custom_url_path || '')}" title="Copy Link" aria-label="Copy link">
                                        ${icons.copy}
                                    </button>
                                    <button class="btn-icon download-btn" data-path="${escapeHTML(f.custom_url_path || '')}" title="Download" aria-label="Download">
                                        ${icons.download}
                                    </button>
                                    <button class="btn-icon del-btn danger" data-id="${f.id}" title="Delete" aria-label="Delete">
                                        ${icons.trash2}
                                    </button>
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            `;
        }

        // Attach Card / Row Event Handlers
        container.querySelectorAll('.view-pdf-btn').forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const f = rawFiles.find(x => x.id === b.dataset.id);
            if (f) openPdfViewer(f, api, showToast);
        }));

        container.querySelectorAll('.comment-btn, .file-card-comment-line').forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const f = rawFiles.find(x => x.id === b.dataset.id);
            if (f) openCommentModal(f, api, refreshList, showToast, hideModal, showModal);
        }));

        container.querySelectorAll('.temp-cli-btn').forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const f = rawFiles.find(x => x.id === b.dataset.id);
            if (f) openCliModal(f, api, showToast, showModal, hideModal);
        }));

        container.querySelectorAll('.copy-slug-btn, .copy-link-btn').forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const url = b.dataset.url || (b.dataset.path ? location.origin + b.dataset.path : '');
            if (!url) { showToast('No custom URL set', 'error'); return; }
            navigator.clipboard.writeText(url);
            showToast('Download link copied to clipboard');
        }));

        container.querySelectorAll('.download-btn').forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const path = b.dataset.path;
            if (!path) { showToast('No download URL available', 'error'); return; }
            window.open(location.origin + path, '_blank');
        }));

        container.querySelectorAll('.del-btn').forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = b.dataset.id;
            const f = rawFiles.find(x => x.id === id);
            if (!f) return;
            showDeleteModal(f, async () => {
                try {
                    await api.deleteFile(id);
                    showToast('Temporary file permanently removed');
                    refreshList();
                } catch {
                    showToast('Failed to delete temporary file', 'error');
                }
            });
        }));
    }

    const refreshList = async () => {
        try {
            const { files } = await api.getFiles(undefined, true);
            rawFiles = files || [];
            refreshStorageMeter();
            renderContent();
        } catch (err) {
            showToast('Failed to load temp files', 'error');
        }
    };

    // ── Lifetime & Policy Picker Modal ─────────────────────────────────
    function showLifetimePicker(preSelectedFiles) {
        const dropped = preSelectedFiles && preSelectedFiles.length > 0;
        const count = dropped ? preSelectedFiles.length : 0;

        showModal(`
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.clock}</div>
                    <div>
                        <h3 class="modal-title">Upload Temporary File${count > 1 ? 's' : ''}</h3>
                        <p class="modal-subtitle">
                            ${dropped
                                ? `Ready to upload <strong>${count} file${count === 1 ? '' : 's'}</strong>${count === 1 ? ` (<code>${escapeHTML(preSelectedFiles[0].name)}</code>)` : ''}`
                                : 'Select retention lifespan and encryption settings'
                            }
                        </p>
                    </div>
                </div>
                <button class="modal-close-trigger" aria-label="Close" id="temp-modal-close-btn">
                    ${icons.x}
                </button>
            </div>

            <div class="modal-body-form">
                <label class="toggle-pill mb-4" style="display:inline-flex;">
                    <input type="checkbox" id="temp-encrypt-toggle">
                    <span class="toggle-track"><span class="toggle-thumb"></span></span>
                    <span class="toggle-label">${icons.lock} <span>Client-Side AES Encryption</span></span>
                </label>

                <div class="temp-options-stack">
                    <button type="button" class="temp-opt-btn" data-opt="one-time">
                        <div class="flex items-center gap-3">
                            <span class="temp-opt-icon-bubble" style="background: rgba(239, 68, 68, 0.14); border-color: rgba(239, 68, 68, 0.28);">🔥</span>
                            <div class="text-left">
                                <div class="temp-opt-title">One-Time (Burn After Reading)</div>
                                <div class="temp-opt-desc">Permanently purges file immediately upon first download completion</div>
                            </div>
                        </div>
                        <span class="temp-opt-chevron">${icons.chevronRight}</span>
                    </button>

                    <button type="button" class="temp-opt-btn" data-opt="1-hour">
                        <div class="flex items-center gap-3">
                            <span class="temp-opt-icon-bubble" style="background: rgba(56, 189, 248, 0.14); border-color: rgba(56, 189, 248, 0.28);">⚡</span>
                            <div class="text-left">
                                <div class="temp-opt-title">1 Hour Rapid Transit</div>
                                <div class="temp-opt-desc">Short-lived staging that auto-destructs after 60 minutes</div>
                            </div>
                        </div>
                        <span class="temp-opt-chevron">${icons.chevronRight}</span>
                    </button>

                    <button type="button" class="temp-opt-btn" data-opt="1-day">
                        <div class="flex items-center gap-3">
                            <span class="temp-opt-icon-bubble" style="background: rgba(245, 158, 11, 0.14); border-color: rgba(245, 158, 11, 0.28);">⏱</span>
                            <div class="text-left">
                                <div class="temp-opt-title">24 Hours Retention</div>
                                <div class="temp-opt-desc">Standard ephemeral lifespan; purges after 1 day</div>
                            </div>
                        </div>
                        <span class="temp-opt-chevron">${icons.chevronRight}</span>
                    </button>

                    <button type="button" class="temp-opt-btn" data-opt="1-week">
                        <div class="flex items-center gap-3">
                            <span class="temp-opt-icon-bubble" style="background: rgba(99, 102, 241, 0.14); border-color: rgba(99, 102, 241, 0.28);">📅</span>
                            <div class="text-left">
                                <div class="temp-opt-title">7 Days Retention</div>
                                <div class="temp-opt-desc">Stays active for up to 1 week before automated scheduled cleanup</div>
                            </div>
                        </div>
                        <span class="temp-opt-chevron">${icons.chevronRight}</span>
                    </button>
                </div>
            </div>
        `);

        document.getElementById('temp-modal-close-btn')?.addEventListener('click', hideModal);

        document.querySelectorAll('.temp-opt-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const opt = btn.dataset.opt;
                const tempOpts = {};
                if (opt === 'one-time') {
                    tempOpts.is_one_time = true;
                } else if (opt === '1-hour') {
                    const d = new Date();
                    d.setHours(d.getHours() + 1);
                    tempOpts.expires_at = d.toISOString();
                } else if (opt === '1-day') {
                    const d = new Date();
                    d.setDate(d.getDate() + 1);
                    tempOpts.expires_at = d.toISOString();
                } else if (opt === '1-week') {
                    const d = new Date();
                    d.setDate(d.getDate() + 7);
                    tempOpts.expires_at = d.toISOString();
                }

                const encryptMode = document.getElementById('temp-encrypt-toggle')?.checked || false;
                let password = null;
                if (encryptMode) {
                    password = await askEncryptionPassword({ showModal, hideModal, showToast }, count || 1);
                    if (!password) {
                        showToast('Upload cancelled: Password required for encryption', 'error');
                        return;
                    }
                } else {
                    hideModal();
                }

                if (dropped) {
                    await uploadTempFiles(preSelectedFiles, tempOpts, encryptMode, password);
                } else {
                    fileInput._pendingOpts = { tempOpts, encryptMode, password };
                    fileInput.click();
                }
            });
        });
    }

    async function uploadTempFiles(files, tempOpts, encryptMode, password) {
        const list = Array.from(files);
        if (list.length === 0) return;
        showToast(`Uploading ${list.length} temp file${list.length === 1 ? '' : 's'}...`, 'info');

        for (const file of list) {
            // Chunked upload (any size), encrypted in the browser if a password is set.
            uploadQueue.addTask(file.name,
                (onProgress) => uploadFileChunked({ file, tempOpts, password: encryptMode ? password : null, onProgress }),
                async (res) => {
                    // Unguessable public path: 12 chars from a CSPRNG (~71 bits).
                    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
                    const rand = crypto.getRandomValues(new Uint8Array(12));
                    const customPath = '/' + Array.from(rand, b => alphabet[b % 36]).join('');
                    try {
                        await api.updateFile(res.id, { custom_url_path: customPath });
                    } catch (_) {}
                    refreshList();
                });
        }
    }

    // ── Global & Filter Listeners ──────────────────────────────────────
    document.getElementById('upload-temp-btn').addEventListener('click', () => {
        showLifetimePicker(null);
    });

    fileInput.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        const opts = fileInput._pendingOpts;
        e.target.value = '';
        fileInput._pendingOpts = null;
        if (!files || files.length === 0 || !opts) return;
        await uploadTempFiles(files, opts.tempOpts, opts.encryptMode, opts.password);
    });

    searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value.trim();
        searchClear.style.display = searchQuery ? 'inline-flex' : 'none';
        renderContent();
    });

    searchClear.addEventListener('click', () => {
        searchInput.value = '';
        searchQuery = '';
        searchClear.style.display = 'none';
        renderContent();
    });

    filterSegments.querySelectorAll('.segment-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            filterSegments.querySelectorAll('.segment-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentFilter = btn.dataset.filter;
            renderContent();
        });
    });

    viewSegments.querySelectorAll('.segment-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            viewSegments.querySelectorAll('.segment-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentView = btn.dataset.view;
            renderContent();
        });
    });

    // Drag and Drop
    let dragDepth = 0;
    const isFileDrag = (e) => {
        const t = e.dataTransfer && e.dataTransfer.types;
        return t && Array.from(t).includes('Files');
    };

    dropTarget.addEventListener('dragenter', (e) => {
        if (!isFileDrag(e)) return;
        dragDepth++;
        dropOverlay.classList.add('active');
    });

    dropTarget.addEventListener('dragover', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    });

    dropTarget.addEventListener('dragleave', (e) => {
        if (!isFileDrag(e)) return;
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) {
            dropOverlay.classList.remove('active');
        }
    });

    dropTarget.addEventListener('drop', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepth = 0;
        dropOverlay.classList.remove('active');
        const files = e.dataTransfer.files;
        if (!files || files.length === 0) return;
        showLifetimePicker(Array.from(files));
    });

    // Initial load
    await refreshList();
}
