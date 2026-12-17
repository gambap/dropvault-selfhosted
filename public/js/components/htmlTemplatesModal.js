import { icons } from '../utils/icons.js';
import { formatSize, formatDate } from '../utils/formatters.js';
import { escapeHtml } from '../utils/packagerTemplate.js';

function renderTemplateList(templates, hasSelectHandler) {
    if (!templates.length) {
        return `<div class="tpl-empty">No custom HTML templates yet. Upload an <code>.html</code> file or paste HTML below.</div>`;
    }
    return templates.map(t => `
        <div class="tpl-item" data-tpl-id="${escapeHtml(t.id)}">
            <div class="tpl-item-info">
                <div class="tpl-item-name">${escapeHtml(t.name)}</div>
                <div class="tpl-item-meta">
                    ${t.description ? `<span>${escapeHtml(t.description)}</span><span>·</span>` : ''}
                    <span>${formatSize(Number(t.content_length) || 0)}</span>
                    ${t.updated_at ? `<span>·</span><span>${formatDate(t.updated_at)}</span>` : ''}
                </div>
            </div>
            <div class="tpl-item-actions">
                ${hasSelectHandler ? `<button type="button" class="btn btn-secondary btn-sm tpl-use-btn" data-id="${escapeHtml(t.id)}">Use</button>` : ''}
                <button type="button" class="btn-icon danger tpl-del-btn" data-id="${escapeHtml(t.id)}" title="Delete template" aria-label="Delete template">${icons.trash2}</button>
            </div>
        </div>
    `).join('');
}

export async function openHtmlTemplatesModal(
    { api, onSelectTemplate = null, onChanged = () => {}, onBack = null },
    { showModal, hideModal, showToast }
) {
    let templates = [];

    const loadTemplates = async () => {
        try {
            const res = await api.getHtmlTemplates();
            templates = res.templates || [];
        } catch (err) {
            showToast(err.message || 'Failed to load HTML templates', 'error');
            templates = [];
        }
    };

    const renderList = () => {
        const listEl = document.getElementById('tpl-saved-list');
        if (!listEl) return;
        listEl.innerHTML = renderTemplateList(templates, Boolean(onSelectTemplate));

        listEl.querySelectorAll('.tpl-use-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const tpl = templates.find(t => t.id === btn.dataset.id);
                if (tpl && onSelectTemplate) onSelectTemplate(tpl);
            });
        });

        listEl.querySelectorAll('.tpl-del-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const tpl = templates.find(t => t.id === btn.dataset.id);
                if (!tpl || !confirm(`Delete template "${tpl.name}"?`)) return;
                try {
                    await api.deleteHtmlTemplate(tpl.id);
                    templates = templates.filter(t => t.id !== tpl.id);
                    renderList();
                    onChanged(templates);
                    showToast(`Deleted template "${tpl.name}"`);
                } catch (err) {
                    showToast(err.message || 'Failed to delete template', 'error');
                }
            });
        });
    };

    showModal(`
        <div class="html-modal-wide">
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.fileCode}</div>
                    <div>
                        <h3 class="modal-title">Custom HTML Templates</h3>
                        <p class="modal-subtitle">Upload or paste HTML pages. The system embeds the file and adds a visible download button.</p>
                    </div>
                </div>
                <button type="button" class="modal-close-trigger" id="tpl-close-btn" aria-label="Close">${icons.x}</button>
            </div>

            <div class="tpl-section-label">Saved Templates</div>
            <div id="tpl-saved-list" class="tpl-list mb-3">
                <div class="tpl-empty">Loading templates...</div>
            </div>

            <div class="tpl-section-label">Add / Upload HTML Template</div>
            <div id="tpl-drop-zone" class="upload-area mb-3" style="padding:0.9rem;text-align:center;cursor:pointer;">
                <input type="file" id="tpl-file-input" class="hidden" accept=".html,.htm,text/html">
                <div id="tpl-drop-label" style="font-weight:600;color:var(--text-primary);">Click or drop an .html file here</div>
                <div class="modal-hint mt-1">Or paste HTML markup directly below</div>
            </div>

            <div class="pkg-form-grid">
                <div class="input-field-group">
                    <label class="field-label" for="tpl-name-input">Template Name</label>
                    <input type="text" id="tpl-name-input" class="form-input form-input-sm" placeholder="e.g. Company Portal Page">
                </div>
                <div class="input-field-group">
                    <label class="field-label" for="tpl-desc-input">Description (optional)</label>
                    <input type="text" id="tpl-desc-input" class="form-input form-input-sm" placeholder="Short note about this layout">
                </div>
                <div class="input-field-group" style="grid-column:1/-1;">
                    <label class="field-label" for="tpl-content-input">HTML Content</label>
                    <textarea id="tpl-content-input" class="form-input form-input-sm" rows="6" placeholder="<!DOCTYPE html><html><body>...<!-- DV_DOWNLOAD_WIDGET --></body></html>" style="font-family:monospace;font-size:0.82rem;"></textarea>
                    <div class="modal-hint mt-1">Optional: place <code>&lt;!-- DV_DOWNLOAD_WIDGET --&gt;</code> where the visible download panel should appear. If omitted, it is appended visibly at the bottom of the page.</div>
                </div>
            </div>

            <div class="modal-footer-actions flex items-center justify-between gap-2 mt-4">
                <div>
                    ${onBack ? `<button type="button" id="tpl-back-btn" class="btn btn-ghost">${icons.chevronLeft} <span>Back</span></button>` : ''}
                </div>
                <button type="button" id="tpl-save-btn" class="btn btn-primary">${icons.plus} <span>Save HTML Template</span></button>
            </div>
        </div>
    `);

    document.getElementById('tpl-close-btn')?.addEventListener('click', hideModal);
    document.getElementById('tpl-back-btn')?.addEventListener('click', () => {
        if (onBack) onBack();
    });

    const fileInput = document.getElementById('tpl-file-input');
    const dropZone = document.getElementById('tpl-drop-zone');
    const nameInput = document.getElementById('tpl-name-input');
    const descInput = document.getElementById('tpl-desc-input');
    const contentInput = document.getElementById('tpl-content-input');
    const dropLabel = document.getElementById('tpl-drop-label');

    const loadHtmlFile = async (file) => {
        if (!file) return;
        const text = await file.text();
        contentInput.value = text;
        if (!nameInput.value.trim()) {
            nameInput.value = file.name.replace(/\.html?$/i, '');
        }
        dropLabel.textContent = `Loaded ${file.name} (${formatSize(file.size)})`;
    };

    dropZone?.addEventListener('click', () => fileInput.click());
    fileInput?.addEventListener('change', (e) => loadHtmlFile(e.target.files?.[0]));
    dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone?.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('dragover');
        loadHtmlFile(e.dataTransfer.files?.[0]);
    });

    document.getElementById('tpl-save-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const name = nameInput.value.trim();
        const description = descInput.value.trim();
        const content = contentInput.value;
        if (!name) return showToast('Enter a template name', 'error');
        if (!content.trim()) return showToast('Upload or paste HTML content first', 'error');

        btn.disabled = true;
        try {
            const res = await api.createHtmlTemplate({ name, description, content });
            if (res.template) templates.unshift(res.template);
            else await loadTemplates();
            nameInput.value = '';
            descInput.value = '';
            contentInput.value = '';
            dropLabel.textContent = 'Click or drop an .html file here';
            renderList();
            onChanged(templates);
            showToast(`Saved template "${name}"`);
        } catch (err) {
            showToast(err.message || 'Failed to save template', 'error');
        }
        btn.disabled = false;
    });

    await loadTemplates();
    renderList();
}
