import { formatSize, formatDate, getFileTypeInfo, isHtmlFile, isViewableInlineFile } from '../utils/formatters.js';
import { icons } from '../utils/icons.js';

function esc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function renderFileInspector(panelEl, backdropEl, file, handlers) {
    if (!panelEl) return;

    if (!file) {
        panelEl.classList.remove('is-open');
        panelEl.setAttribute('aria-hidden', 'true');
        panelEl.dataset.fileId = '';
        if (backdropEl) backdropEl.classList.remove('is-open');
        return;
    }

    const typeInfo = getFileTypeInfo(file.name);
    const ext = (file.name || '').split('.').pop().toUpperCase() || 'FILE';
    const dateFormatted = formatDate(file.created_at || file.updated_at);
    const hasComment = !!(file.notes && String(file.notes).trim());
    const canViewInline = isViewableInlineFile(file);
    const isHtml = isHtmlFile(file);
    const customPath = file.custom_url_path
        ? (String(file.custom_url_path).startsWith('/') ? file.custom_url_path : `/${file.custom_url_path}`)
        : '';

    const wasSameFile = panelEl.dataset.fileId === file.id && panelEl.classList.contains('is-open');
    panelEl.dataset.fileId = file.id;

    panelEl.innerHTML = `
        <div class="file-inspector-inner ${wasSameFile ? '' : 'inspector-animate-in'}">
            <div class="inspector-topbar">
                <span class="inspector-kicker">File Options</span>
                <button type="button" class="btn-icon inspector-close-btn" title="Close panel (Esc)" aria-label="Close file options">
                    ${icons.x}
                </button>
            </div>

            <div class="inspector-scroll">
                <div class="inspector-hero">
                    <div class="inspector-hero-icon ${typeInfo.colorClass}">
                        ${typeInfo.iconSvg}
                    </div>
                    <div class="inspector-hero-info">
                        <h3 class="inspector-filename" title="${esc(file.name)}">${esc(file.name)}</h3>
                        <div class="inspector-badges">
                            <span class="file-ext-chip">${esc(ext)}</span>
                            <span class="inspector-status-pill ${file.is_enabled ? 'is-live' : 'is-disabled'}">
                                <span class="status-indicator ${file.is_enabled ? 'active' : 'inactive'}"></span>
                                ${file.is_enabled ? 'Live' : 'Disabled'}
                            </span>
                            ${file.is_encrypted ? `<span class="inspector-enc-pill">${icons.lock} Encrypted</span>` : ''}
                        </div>
                    </div>
                </div>

                <div class="inspector-primary-actions">
                    <button type="button" class="btn btn-primary inspector-cta-btn btn-download">
                        ${icons.download}
                        <span>Download</span>
                    </button>
                    ${canViewInline ? `
                        <button type="button" class="btn btn-secondary inspector-cta-btn btn-view-pdf">
                            ${icons.eye}
                            <span>View ${isHtml ? 'HTML' : 'PDF'} in Browser</span>
                        </button>
                    ` : ''}
                </div>

                <div class="inspector-action-grid">
                    <button type="button" class="inspector-action-tile btn-share">
                        <span class="inspector-action-icon">${icons.share2}</span>
                        <span>Share Link</span>
                    </button>
                    <button type="button" class="inspector-action-tile btn-cli">
                        <span class="inspector-action-icon">${icons.terminal}</span>
                        <span>CLI Download</span>
                    </button>
                    <button type="button" class="inspector-action-tile btn-edit">
                        <span class="inspector-action-icon">${icons.edit3}</span>
                        <span>Edit Details</span>
                    </button>
                    <button type="button" class="inspector-action-tile btn-comment ${hasComment ? 'is-active' : ''}">
                        <span class="inspector-action-icon">${icons.clipboard}</span>
                        <span>${hasComment ? 'Edit Note' : 'Add Note'}</span>
                    </button>
                    <button type="button" class="inspector-action-tile btn-toggle ${file.is_enabled ? 'is-active' : ''}">
                        <span class="inspector-action-icon">${icons.power}</span>
                        <span>${file.is_enabled ? 'Disable' : 'Enable'}</span>
                    </button>
                    <button type="button" class="inspector-action-tile danger btn-delete">
                        <span class="inspector-action-icon">${icons.trash2}</span>
                        <span>Delete</span>
                    </button>
                </div>

                <div class="inspector-details-card">
                    <div class="inspector-section-label">Details</div>
                    <div class="inspector-detail-row">
                        <span class="inspector-detail-key">Size</span>
                        <span class="inspector-detail-val">${formatSize(file.size)}</span>
                    </div>
                    <div class="inspector-detail-row">
                        <span class="inspector-detail-key">Type</span>
                        <span class="inspector-detail-val">${esc(typeInfo.type)}</span>
                    </div>
                    <div class="inspector-detail-row">
                        <span class="inspector-detail-key">Modified</span>
                        <span class="inspector-detail-val">${esc(dateFormatted)}</span>
                    </div>
                    <div class="inspector-detail-row">
                        <span class="inspector-detail-key">Security</span>
                        <span class="inspector-detail-val">${file.is_encrypted ? 'End-to-End Encrypted' : 'Standard'}</span>
                    </div>
                    ${customPath ? `
                        <div class="inspector-detail-row inspector-detail-url-row">
                            <span class="inspector-detail-key">Custom URL</span>
                            <button type="button" class="inspector-copy-url-btn" data-url-path="${esc(customPath)}" title="Copy full URL">
                                <span>${esc(customPath)}</span>
                                ${icons.copy}
                            </button>
                        </div>
                    ` : ''}
                </div>

                ${hasComment ? `
                    <div class="inspector-note-card">
                        <div class="inspector-note-header">
                            <span class="inspector-section-label">Note</span>
                            <button type="button" class="inspector-note-edit-btn btn-comment">Edit</button>
                        </div>
                        <p class="inspector-note-body">${esc(file.notes)}</p>
                    </div>
                ` : ''}
            </div>
        </div>
    `;

    panelEl._inspectorHandlers = handlers;
    panelEl._inspectorFile = file;

    if (!panelEl._inspectorClickBound) {
        panelEl._inspectorClickBound = true;
        panelEl.addEventListener('click', (e) => {
            const h = panelEl._inspectorHandlers;
            const current = panelEl._inspectorFile;
            if (!h || !current) return;

            if (e.target.closest('.inspector-close-btn')) {
                h.onClose?.();
                return;
            }

            const copyUrlBtn = e.target.closest('.inspector-copy-url-btn');
            if (copyUrlBtn) {
                const path = copyUrlBtn.dataset.urlPath || '';
                if (path) {
                    navigator.clipboard?.writeText(`${location.origin}${path}`);
                    h.onCopyUrl?.(path);
                }
                return;
            }

            const btn = e.target.closest('button');
            if (!btn) return;
            if (btn.classList.contains('btn-view-pdf')) h.onViewFile?.(current);
            else if (btn.classList.contains('btn-download')) h.onDownloadFile?.(current);
            else if (btn.classList.contains('btn-share')) h.onShareFile?.(current);
            else if (btn.classList.contains('btn-cli')) h.onCliDownload?.(current);
            else if (btn.classList.contains('btn-edit')) h.onEditFile?.(current);
            else if (btn.classList.contains('btn-comment')) h.onCommentFile?.(current);
            else if (btn.classList.contains('btn-toggle')) h.onToggleFileStatus?.(current);
            else if (btn.classList.contains('btn-delete')) h.onDeleteFile?.(current);
        });
    }

    if (backdropEl && !backdropEl._inspectorBound) {
        backdropEl._inspectorBound = true;
        backdropEl.addEventListener('click', () => {
            panelEl._inspectorHandlers?.onClose?.();
        });
    }

    requestAnimationFrame(() => {
        panelEl.classList.add('is-open');
        panelEl.setAttribute('aria-hidden', 'false');
        if (backdropEl) backdropEl.classList.add('is-open');
    });
}
