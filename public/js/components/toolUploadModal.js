import { icons } from '../utils/icons.js';
import { formatSize } from '../utils/formatters.js';
import { uploadFileChunked } from '../utils/fileTransfer.js';
import { escapeHtml } from '../utils/packagerTemplate.js';

function extractHtmlTitle(html) {
    const m = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (!m) return '';
    return m[1].replace(/\s+/g, ' ').trim().slice(0, 120);
}

function normalizeHtmlFileName(rawName, fallbackTitle) {
    const base = String(rawName || fallbackTitle || 'browser-tool')
        .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_')
        .trim() || 'browser-tool';
    return /\.html?$/i.test(base) ? base : `${base}.html`;
}

export async function openToolUploadModal(
    { api, initialFile = null, editTool = null, onSaved = () => {} },
    { showModal, hideModal, showToast }
) {
    const isEdit = Boolean(editTool);
    let existingMeta = {};
    if (editTool?.pkg_meta) {
        try { existingMeta = JSON.parse(editTool.pkg_meta) || {}; } catch {}
    }

    let mode = 'file';
    let selectedFile = initialFile || null;

    showModal(`
        <div class="html-modal-wide">
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.tool}</div>
                    <div>
                        <h3 class="modal-title">${isEdit ? 'Edit HTML Tool' : 'Upload Browser-Only HTML Tool'}</h3>
                        <p class="modal-subtitle">Runs 100% client-side in your browser with zero server processing</p>
                    </div>
                </div>
                <button type="button" class="modal-close-trigger" id="tool-modal-close" aria-label="Close">${icons.x}</button>
            </div>

            ${!isEdit ? `
                <div class="segmented-control mb-3" id="tool-source-tabs">
                    <button type="button" class="segment-btn active" data-mode="file">${icons.uploadCloud} <span>Upload .html File</span></button>
                    <button type="button" class="segment-btn" data-mode="paste">${icons.fileCode} <span>Paste HTML Code</span></button>
                </div>

                <div id="tool-pane-file" class="mb-3">
                    <div id="tool-drop-zone" class="upload-area" style="padding:1.2rem;text-align:center;cursor:pointer;">
                        <input type="file" id="tool-file-input" accept=".html,.htm,text/html" class="hidden">
                        <div id="tool-file-label" style="font-weight:600;color:var(--text-primary);">
                            ${selectedFile ? escapeHtml(selectedFile.name) : 'Click or drop your .html tool here'}
                        </div>
                        <div class="modal-hint mt-1" id="tool-file-meta">
                            ${selectedFile ? `${formatSize(selectedFile.size)} · Ready to upload` : 'Single-file HTML tools (e.g. NTDS parser, hash tools, log analyzers)'}
                        </div>
                    </div>
                </div>

                <div id="tool-pane-paste" class="hidden mb-3">
                    <div class="input-field-group mb-2">
                        <label class="field-label" for="tool-paste-filename">Filename</label>
                        <input type="text" id="tool-paste-filename" class="form-input form-input-sm" placeholder="ntds-parser.html">
                    </div>
                    <div class="input-field-group">
                        <label class="field-label" for="tool-paste-html">HTML Source</label>
                        <textarea id="tool-paste-html" class="form-input form-input-sm" rows="5" placeholder="<!DOCTYPE html><html>...</html>"></textarea>
                    </div>
                </div>
            ` : ''}

            <div class="pkg-form-grid">
                <div class="input-field-group">
                    <label class="field-label" for="tool-name-input">Tool Name</label>
                    <input type="text" id="tool-name-input" class="form-input form-input-sm" value="${escapeHtml(existingMeta.title || (editTool ? editTool.name.replace(/\.html?$/i, '') : ''))}" placeholder="e.g. NTDS.dit Browser Parser">
                </div>
                <div class="input-field-group">
                    <label class="field-label" for="tool-category-input">Category</label>
                    <input type="text" id="tool-category-input" list="tool-categories-list" class="form-input form-input-sm" value="${escapeHtml(existingMeta.category || 'General')}" placeholder="Active Directory">
                    <datalist id="tool-categories-list">
                        <option value="Active Directory"></option>
                        <option value="Crypto &amp; Hashes"></option>
                        <option value="Forensics"></option>
                        <option value="Network"></option>
                        <option value="General"></option>
                    </datalist>
                </div>
                <div class="input-field-group" style="grid-column:1/-1;">
                    <label class="field-label" for="tool-desc-input">Description</label>
                    <textarea id="tool-desc-input" class="form-input form-input-sm" rows="2" placeholder="What does this browser tool do?">${escapeHtml(existingMeta.description || '')}</textarea>
                </div>
            </div>

            <div class="modal-footer-actions flex items-center justify-end gap-2 mt-4">
                <button type="button" id="tool-modal-cancel" class="btn btn-ghost">Cancel</button>
                <button type="button" id="tool-save-btn" class="btn btn-primary">${icons.check} <span>${isEdit ? 'Save Changes' : 'Upload Tool'}</span></button>
            </div>
        </div>
    `);

    const nameInput = document.getElementById('tool-name-input');
    const applyFileSelection = async (file) => {
        if (!file) return;
        selectedFile = file;
        document.getElementById('tool-file-label').textContent = file.name;
        document.getElementById('tool-file-meta').textContent = `${formatSize(file.size)} · Ready to upload`;
        if (!nameInput.value.trim()) {
            const text = await file.slice(0, 65536).text().catch(() => '');
            nameInput.value = extractHtmlTitle(text) || file.name.replace(/\.html?$/i, '');
        }
    };

    if (initialFile) await applyFileSelection(initialFile);

    document.getElementById('tool-modal-close')?.addEventListener('click', hideModal);
    document.getElementById('tool-modal-cancel')?.addEventListener('click', hideModal);

    document.querySelectorAll('#tool-source-tabs .segment-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            mode = btn.dataset.mode;
            document.querySelectorAll('#tool-source-tabs .segment-btn').forEach(b => b.classList.toggle('active', b === btn));
            document.getElementById('tool-pane-file').classList.toggle('hidden', mode !== 'file');
            document.getElementById('tool-pane-paste').classList.toggle('hidden', mode !== 'paste');
        });
    });

    const dropZone = document.getElementById('tool-drop-zone');
    const fileInput = document.getElementById('tool-file-input');
    dropZone?.addEventListener('click', () => fileInput.click());
    fileInput?.addEventListener('change', (e) => applyFileSelection(e.target.files?.[0]));
    dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone?.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('dragover');
        applyFileSelection(e.dataTransfer.files?.[0]);
    });

    document.getElementById('tool-paste-html')?.addEventListener('input', (e) => {
        if (!nameInput.value.trim()) {
            const detected = extractHtmlTitle(e.target.value);
            if (detected) nameInput.value = detected;
        }
    });

    document.getElementById('tool-save-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const title = nameInput.value.trim();
        const category = (document.getElementById('tool-category-input').value || 'General').trim();
        const description = document.getElementById('tool-desc-input').value.trim();

        const pkgMeta = JSON.stringify({
            ...(isEdit ? existingMeta : {}),
            title: title.slice(0, 200),
            category: category.slice(0, 60),
            description: description.slice(0, 500),
            ...(isEdit && (editTool?.tool_source_id || existingMeta.source_provider) ? { custom_meta: true } : {}),
        });

        btn.disabled = true;
        try {
            if (isEdit) {
                await api.updateFile(editTool.id, { pkg_meta: pkgMeta });
                hideModal();
                showToast('Tool details updated');
                await onSaved();
                return;
            }

            let uploadFile = selectedFile;
            if (mode === 'paste') {
                const rawHtml = document.getElementById('tool-paste-html').value;
                if (!rawHtml.trim()) throw new Error('Paste HTML code first');
                const filename = normalizeHtmlFileName(document.getElementById('tool-paste-filename').value, title);
                uploadFile = new File([rawHtml], filename, { type: 'text/html' });
            } else {
                if (!uploadFile) throw new Error('Select or drop an .html file first');
                const cleanName = normalizeHtmlFileName(uploadFile.name, title);
                if (cleanName !== uploadFile.name || uploadFile.type !== 'text/html') {
                    uploadFile = new File([uploadFile], cleanName, { type: 'text/html' });
                }
            }

            await uploadFileChunked({
                file: uploadFile,
                isTool: true,
                pkgMeta,
                onProgress: (frac) => { btn.querySelector('span').textContent = `Uploading ${Math.round(frac * 100)}%`; },
            });
            hideModal();
            showToast(`Uploaded ${uploadFile.name}`);
            await onSaved();
        } catch (err) {
            btn.disabled = false;
            btn.querySelector('span').textContent = isEdit ? 'Save Changes' : 'Upload Tool';
            showToast(err.message || 'Failed to save tool', 'error');
        }
    });
}
