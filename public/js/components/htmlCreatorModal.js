import { icons } from '../utils/icons.js';
import { formatSize } from '../utils/formatters.js';
import { uploadFileChunked } from '../utils/fileTransfer.js';
import {
    bytesToBase64, computeSha256Hex, encryptPackageBytes,
    extractManifestFromHtml, verifyAndExtractPackage,
} from '../utils/packagerCrypto.js';
import { buildStandalonePackageHtml, escapeHtml, sanitizeDownloadName } from '../utils/packagerTemplate.js';
import { loadVaultExplorerData, loadVaultFileBytes } from '../utils/vaultFileLoader.js';
import { mountVaultFilePicker } from './vaultFilePicker.js';
import { openHtmlPreviewModal, triggerLocalHtmlDownload } from './htmlPreviewModal.js';
import { openHtmlTemplatesModal } from './htmlTemplatesModal.js';

function randomSlug() {
    const alpha = 'abcdefghijklmnopqrstuvwxyz0123456789';
    return '/h-' + Array.from(crypto.getRandomValues(new Uint8Array(10)), b => alpha[b % 36]).join('');
}

function buildCreatorMarkup(state) {
    const src = state.source;
    const estHtmlBytes = src ? Math.ceil(src.bytes.length * 4 / 3) + 5200 : 0;
    return `
        <div class="html-modal-wide">
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.fileCode}</div>
                    <div>
                        <h3 class="modal-title">Create Smuggle Package</h3>
                        <p class="modal-subtitle">Embed any file as offline Base64 with SHA-256 verification &amp; optional AES-GCM</p>
                    </div>
                </div>
                <button type="button" class="modal-close-trigger" id="pkg-close-btn" aria-label="Close">${icons.x}</button>
            </div>
            <div class="segmented-control mb-3" id="pkg-source-tabs">
                <button type="button" class="segment-btn ${state.tab === 'upload' ? 'active' : ''}" data-tab="upload">${icons.uploadCloud} <span>Upload File</span></button>
                <button type="button" class="segment-btn ${state.tab === 'existing' ? 'active' : ''}" data-tab="existing">${icons.folder} <span>Use Existing File</span></button>
            </div>
            <div id="pkg-pane-upload" class="${state.tab === 'upload' ? '' : 'hidden'} mb-3">
                <div id="pkg-drop-zone" class="upload-area" style="padding:1.25rem;text-align:center;cursor:pointer;">
                    <input type="file" id="pkg-file-input" class="hidden">
                    <div style="font-weight:600;color:var(--text-primary);">${src && state.tab === 'upload' ? escapeHtml(src.name) : 'Click or drop any file here'}</div>
                    <div class="modal-hint mt-1">Any file type · Binary contents, extension &amp; MIME preserved</div>
                </div>
            </div>
            <div id="pkg-pane-existing" class="${state.tab === 'existing' ? '' : 'hidden'} mb-3">
                <div id="pkg-vault-picker-host"></div>
                <div id="pkg-vault-pwd-row" class="password-input-row hidden mt-2">
                    <input type="password" id="pkg-vault-pwd" class="form-input form-input-sm" placeholder="Enter vault password to decrypt...">
                    <button type="button" id="pkg-vault-load-btn" class="btn btn-secondary btn-sm">Decrypt &amp; Load</button>
                </div>
            </div>
            <div id="pkg-source-info" class="cli-file-info-bar mb-3 ${src ? '' : 'hidden'}">
                <div class="flex items-center justify-between">
                    <strong id="pkg-src-name">${src ? escapeHtml(src.name) : ''}</strong>
                    <span class="cli-info-size" id="pkg-src-sizes">${src ? `${formatSize(src.bytes.length)} → ~${formatSize(estHtmlBytes)} HTML` : ''}</span>
                </div>
                <div class="cli-url-preview mt-1"><span class="cli-url-text" id="pkg-src-sha">${src ? `SHA-256: ${src.sha256}` : ''}</span></div>
            </div>
            <div class="pkg-form-grid">
                <div class="input-field-group">
                    <label class="field-label" for="pkg-title-input">Page Title</label>
                    <input type="text" id="pkg-title-input" class="form-input form-input-sm" value="${escapeHtml(state.title)}" placeholder="Defaults to filename">
                </div>
                <div class="input-field-group">
                    <label class="field-label" for="pkg-mime-input">MIME Type</label>
                    <input type="text" id="pkg-mime-input" class="form-input form-input-sm" value="${escapeHtml(state.mimeType)}" placeholder="application/octet-stream">
                </div>
                <div class="input-field-group" style="grid-column:1/-1;">
                    <label class="field-label" for="pkg-desc-input">Description</label>
                    <textarea id="pkg-desc-input" class="form-input form-input-sm" rows="2" placeholder="Optional message displayed on the download page...">${escapeHtml(state.description)}</textarea>
                </div>
                <div class="input-field-group" style="grid-column:1/-1;">
                    <label class="field-label" for="pkg-template-select">HTML Page Template</label>
                    <div class="pkg-template-row">
                        <select id="pkg-template-select" class="form-input form-input-sm">
                            <option value="builtin" ${state.templateMode === 'builtin' ? 'selected' : ''}>Built-in Storefront (Default)</option>
                            <option value="inline" ${state.templateMode === 'inline' ? 'selected' : ''}>Upload / Paste Custom HTML...</option>
                            ${state.templates.map(t => `<option value="tpl:${escapeHtml(t.id)}" ${state.templateMode === `tpl:${t.id}` ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
                        </select>
                        <button type="button" id="pkg-manage-templates-btn" class="btn btn-secondary btn-sm">Manage HTMLs</button>
                    </div>
                </div>
                <div id="pkg-custom-html-box" class="pkg-custom-html-box ${state.templateMode === 'inline' ? '' : 'hidden'}" style="grid-column:1/-1;">
                    <div class="flex items-center justify-between gap-2 mb-2">
                        <span class="field-label" style="margin:0;">Custom HTML Source</span>
                        <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                            ${icons.uploadCloud} <span>Upload .html</span>
                            <input type="file" id="pkg-custom-html-file" class="hidden" accept=".html,.htm,text/html">
                        </label>
                    </div>
                    <textarea id="pkg-custom-html-text" class="form-input form-input-sm" rows="4" placeholder="Paste or upload an .html page. A visible download panel &amp; button will be embedded automatically (or placed at <!-- DV_DOWNLOAD_WIDGET -->)." style="font-family:monospace;font-size:0.8rem;">${escapeHtml(state.customHtml)}</textarea>
                    <div class="flex flex-wrap items-center gap-2 mt-2">
                        <label class="toggle-pill"><input type="checkbox" id="pkg-save-tpl-toggle" ${state.saveAsTemplate ? 'checked' : ''}><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-label">Save as reusable template</span></label>
                        <input type="text" id="pkg-save-tpl-name" class="form-input form-input-sm ${state.saveAsTemplate ? '' : 'hidden'}" style="flex:1;min-width:160px;" value="${escapeHtml(state.customTemplateName)}" placeholder="Template name">
                    </div>
                </div>
                <div class="input-field-group" style="grid-column:1/-1;">
                    <label class="field-label" for="pkg-btn-input">Download Button Label</label>
                    <input type="text" id="pkg-btn-input" class="form-input form-input-sm" value="${escapeHtml(state.buttonText)}" placeholder="Verify & Download File">
                </div>
            </div>
            <div class="flex flex-wrap items-center gap-3 mt-3">
                <label class="toggle-pill"><input type="checkbox" id="pkg-svg-toggle" ${state.useSvg ? 'checked' : ''}><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-label">SVG Visual Container</span></label>
                <label class="toggle-pill"><input type="checkbox" id="pkg-enc-toggle" ${state.encrypt ? 'checked' : ''}><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-label">${icons.lock} <span>AES-GCM Password</span></span></label>
            </div>
            <div id="pkg-enc-fields" class="${state.encrypt ? '' : 'hidden'} mt-3 flex-col gap-2">
                <div class="password-input-row">
                    <input type="password" id="pkg-enc-pass" class="form-input form-input-sm" value="${escapeHtml(state.password)}" placeholder="Package password" autocomplete="new-password">
                    <button type="button" id="pkg-enc-show" class="btn-icon" title="Show password">${icons.eye}</button>
                </div>
                <input type="password" id="pkg-enc-pass2" class="form-input form-input-sm" value="${escapeHtml(state.password2)}" placeholder="Confirm password" autocomplete="new-password">
            </div>
            <div class="modal-footer-actions flex items-center justify-between gap-2 mt-4">
                <button type="button" id="pkg-preview-btn" class="btn btn-secondary">${icons.eye} <span>Preview &amp; Test</span></button>
                <div class="flex items-center gap-2">
                    <button type="button" id="pkg-export-local-btn" class="btn btn-ghost">${icons.download} <span>Download .html</span></button>
                    <button type="button" id="pkg-save-vault-btn" class="btn btn-primary">${icons.plus} <span>Create &amp; Save to Smuggle</span></button>
                </div>
            </div>
        </div>
    `;
}

export async function openHtmlCreatorModal(
    { api, initialTab = 'upload', initialFile = null, initialTemplateId = null, onCreated = () => {} },
    uiHelpers
) {
    const { showModal, hideModal, showToast } = uiHelpers;
    const state = {
        tab: initialTab,
        vaultFileId: '',
        source: null,
        title: '',
        description: '',
        buttonText: '',
        mimeType: '',
        useSvg: false,
        encrypt: false,
        password: '',
        password2: '',
        templateMode: initialTemplateId ? `tpl:${initialTemplateId}` : 'builtin',
        templates: [],
        customHtml: '',
        customTemplateName: '',
        saveAsTemplate: false,
    };

    const vaultDataPromise = loadVaultExplorerData(api);
    const templateContentCache = new Map();
    let selectedVaultFile = null;

    const refreshTemplateSelect = () => {
        const sel = document.getElementById('pkg-template-select');
        if (!sel) return;
        const current = state.templateMode;
        sel.innerHTML = `
            <option value="builtin">Built-in Storefront (Default)</option>
            <option value="inline">Upload / Paste Custom HTML...</option>
            ${state.templates.map(t => `<option value="tpl:${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('')}
        `;
        sel.value = Array.from(sel.options).some(o => o.value === current) ? current : 'builtin';
        state.templateMode = sel.value;
        document.getElementById('pkg-custom-html-box')?.classList.toggle('hidden', state.templateMode !== 'inline');
    };

    const loadTemplatesList = async () => {
        try {
            const res = await api.getHtmlTemplates();
            state.templates = res.templates || [];
            refreshTemplateSelect();
        } catch {
            // Templates endpoint may not be available in minimal mocks; keep built-in + inline working.
        }
    };

    const syncFormToState = () => {
        state.title = document.getElementById('pkg-title-input')?.value ?? state.title;
        state.description = document.getElementById('pkg-desc-input')?.value ?? state.description;
        state.buttonText = document.getElementById('pkg-btn-input')?.value ?? state.buttonText;
        state.mimeType = document.getElementById('pkg-mime-input')?.value ?? state.mimeType;
        state.useSvg = Boolean(document.getElementById('pkg-svg-toggle')?.checked);
        state.encrypt = Boolean(document.getElementById('pkg-enc-toggle')?.checked);
        state.password = document.getElementById('pkg-enc-pass')?.value ?? state.password;
        state.password2 = document.getElementById('pkg-enc-pass2')?.value ?? state.password2;
        state.templateMode = document.getElementById('pkg-template-select')?.value ?? state.templateMode;
        state.customHtml = document.getElementById('pkg-custom-html-text')?.value ?? state.customHtml;
        state.saveAsTemplate = Boolean(document.getElementById('pkg-save-tpl-toggle')?.checked);
        state.customTemplateName = document.getElementById('pkg-save-tpl-name')?.value ?? state.customTemplateName;
    };

    const setSource = async (name, mimeType, rawBytes) => {
        const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
        const sha256 = await computeSha256Hex(bytes);
        const cleanMime = mimeType || 'application/octet-stream';
        state.source = { name, mimeType: cleanMime, bytes, sha256 };
        if (!state.title) state.title = name;
        state.mimeType = cleanMime;
        const info = document.getElementById('pkg-source-info');
        if (info) {
            info.classList.remove('hidden');
            document.getElementById('pkg-src-name').textContent = name;
            document.getElementById('pkg-src-sizes').textContent = `${formatSize(bytes.length)} → ~${formatSize(Math.ceil(bytes.length * 4 / 3) + 5200)} HTML`;
            document.getElementById('pkg-src-sha').textContent = `SHA-256: ${sha256}`;
        }
        const titleEl = document.getElementById('pkg-title-input');
        const mimeEl = document.getElementById('pkg-mime-input');
        if (titleEl && !titleEl.value.trim()) titleEl.value = name;
        if (mimeEl) mimeEl.value = cleanMime;
    };

    const resolveCustomTemplate = async () => {
        if (state.templateMode === 'builtin') return { customHtml: '', templateName: '' };
        if (state.templateMode === 'inline') {
            if (!state.customHtml.trim()) throw new Error('Upload or paste custom HTML content first');
            return {
                customHtml: state.customHtml,
                templateName: state.customTemplateName.trim() || 'Custom HTML',
            };
        }
        if (state.templateMode.startsWith('tpl:')) {
            const id = state.templateMode.slice(4);
            let tpl = templateContentCache.get(id);
            if (!tpl) {
                const res = await api.getHtmlTemplate(id);
                tpl = res.template;
                if (tpl) templateContentCache.set(id, tpl);
            }
            if (!tpl || !tpl.content) throw new Error('Selected HTML template could not be loaded');
            return { customHtml: tpl.content, templateName: tpl.name };
        }
        return { customHtml: '', templateName: '' };
    };

    const buildPackage = async () => {
        syncFormToState();
        if (!state.source) throw new Error('Select or upload a file first');
        if (state.encrypt) {
            if (!state.password) throw new Error('Enter an encryption password');
            if (state.password !== state.password2) throw new Error('Passwords do not match');
        }
        const { customHtml, templateName } = await resolveCustomTemplate();
        let encryption = null;
        let payloadBytes = state.source.bytes;
        if (state.encrypt) {
            const enc = await encryptPackageBytes(state.source.bytes, state.password);
            payloadBytes = enc.ciphertextBytes;
            encryption = enc;
        }
        const html = buildStandalonePackageHtml({
            filename: state.source.name,
            mimeType: state.mimeType.trim() || state.source.mimeType,
            size: state.source.bytes.length,
            sha256: state.source.sha256,
            payloadB64: bytesToBase64(payloadBytes),
            encryption,
            title: state.title,
            description: state.description,
            buttonText: state.buttonText,
            useSvgContainer: state.useSvg,
            customHtml,
        });
        const outName = `${sanitizeDownloadName(state.source.name)}.html`;
        return { html, outName, templateName };
    };

    const render = () => {
        showModal(buildCreatorMarkup(state));
        document.getElementById('pkg-close-btn')?.addEventListener('click', hideModal);

        document.querySelectorAll('#pkg-source-tabs .segment-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                syncFormToState();
                state.tab = btn.dataset.tab;
                document.querySelectorAll('#pkg-source-tabs .segment-btn').forEach(b => b.classList.toggle('active', b === btn));
                document.getElementById('pkg-pane-upload').classList.toggle('hidden', state.tab !== 'upload');
                document.getElementById('pkg-pane-existing').classList.toggle('hidden', state.tab !== 'existing');
            });
        });

        const fileInput = document.getElementById('pkg-file-input');
        const dropZone = document.getElementById('pkg-drop-zone');
        const handleLocalFile = async (f) => {
            if (!f) return;
            await setSource(f.name, f.type, await f.arrayBuffer());
            dropZone.querySelector('div').textContent = f.name;
        };
        dropZone?.addEventListener('click', () => fileInput.click());
        fileInput?.addEventListener('change', (e) => handleLocalFile(e.target.files?.[0]));
        dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
        dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
        dropZone?.addEventListener('drop', (e) => { e.preventDefault(); dropZone.classList.remove('dragover'); handleLocalFile(e.dataTransfer.files?.[0]); });

        const vaultPwdRow = document.getElementById('pkg-vault-pwd-row');
        const decryptAndLoadVaultFile = async () => {
            if (!selectedVaultFile) return showToast('Select a vault file first', 'error');
            const pwd = document.getElementById('pkg-vault-pwd')?.value || '';
            if (selectedVaultFile.is_encrypted && !pwd) return showToast('Enter vault password and click Decrypt & Load', 'error');
            try {
                const bytes = await loadVaultFileBytes(api, selectedVaultFile, pwd);
                await setSource(selectedVaultFile.name, selectedVaultFile.mime_type, bytes);
                showToast(`Loaded ${selectedVaultFile.name}`);
            } catch (err) {
                showToast(err.message || 'Failed to load vault file', 'error');
            }
        };
        mountVaultFilePicker(document.getElementById('pkg-vault-picker-host'), {
            dataPromise: vaultDataPromise,
            initialSelectedId: state.vaultFileId,
            onSelectFile: async (file) => {
                selectedVaultFile = file;
                state.vaultFileId = file.id;
                vaultPwdRow.classList.toggle('hidden', !file.is_encrypted);
                if (file.is_encrypted) {
                    document.getElementById('pkg-vault-pwd')?.focus();
                    showToast(`Enter password to decrypt ${file.name}`);
                    return;
                }
                await decryptAndLoadVaultFile();
            },
        });
        document.getElementById('pkg-vault-load-btn')?.addEventListener('click', decryptAndLoadVaultFile);
        document.getElementById('pkg-vault-pwd')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                decryptAndLoadVaultFile();
            }
        });

        document.getElementById('pkg-enc-toggle')?.addEventListener('change', (e) => {
            document.getElementById('pkg-enc-fields').classList.toggle('hidden', !e.target.checked);
        });
        document.getElementById('pkg-template-select')?.addEventListener('change', (e) => {
            state.templateMode = e.target.value;
            document.getElementById('pkg-custom-html-box')?.classList.toggle('hidden', state.templateMode !== 'inline');
        });
        document.getElementById('pkg-custom-html-file')?.addEventListener('change', async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const text = await f.text();
            state.customHtml = text;
            const ta = document.getElementById('pkg-custom-html-text');
            if (ta) ta.value = text;
            const nameInput = document.getElementById('pkg-save-tpl-name');
            if (nameInput && !nameInput.value.trim()) {
                nameInput.value = f.name.replace(/\.html?$/i, '');
                state.customTemplateName = nameInput.value;
            }
            showToast(`Loaded HTML template "${f.name}"`);
        });
        document.getElementById('pkg-save-tpl-toggle')?.addEventListener('change', (e) => {
            state.saveAsTemplate = e.target.checked;
            document.getElementById('pkg-save-tpl-name')?.classList.toggle('hidden', !e.target.checked);
        });
        document.getElementById('pkg-manage-templates-btn')?.addEventListener('click', () => {
            syncFormToState();
            openHtmlTemplatesModal({
                api,
                onChanged: (list) => { state.templates = list; },
                onSelectTemplate: (tpl) => {
                    state.templateMode = `tpl:${tpl.id}`;
                    render();
                },
                onBack: () => {
                    render();
                    loadTemplatesList();
                },
            }, uiHelpers);
        });
        document.getElementById('pkg-enc-show')?.addEventListener('click', () => {
            const p1 = document.getElementById('pkg-enc-pass');
            const p2 = document.getElementById('pkg-enc-pass2');
            const next = p1.type === 'password' ? 'text' : 'password';
            p1.type = next;
            p2.type = next;
        });

        document.getElementById('pkg-preview-btn')?.addEventListener('click', async () => {
            try {
                const { html, outName } = await buildPackage();
                openHtmlPreviewModal({
                    html,
                    filename: outName,
                    sourceBytes: state.source.bytes,
                    defaultPassword: state.encrypt ? state.password : '',
                    onBack: render,
                }, uiHelpers);
            } catch (err) {
                showToast(err.message, 'error');
            }
        });

        document.getElementById('pkg-export-local-btn')?.addEventListener('click', async () => {
            try {
                const { html, outName } = await buildPackage();
                triggerLocalHtmlDownload(outName, html);
                showToast(`Downloaded ${outName}`);
            } catch (err) {
                showToast(err.message, 'error');
            }
        });

        document.getElementById('pkg-save-vault-btn')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
                const { html, outName, templateName } = await buildPackage();
                await verifyAndExtractPackage(extractManifestFromHtml(html), state.encrypt ? state.password : '');
                if (state.templateMode === 'inline' && state.saveAsTemplate && state.customHtml.trim()) {
                    const tplName = state.customTemplateName.trim() || `Template ${new Date().toLocaleDateString()}`;
                    await api.createHtmlTemplate({ name: tplName, content: state.customHtml }).catch(() => {});
                }
                const htmlFile = new File([html], outName, { type: 'text/html' });
                const pkgMeta = JSON.stringify({
                    originalName: state.source.name,
                    originalSize: state.source.bytes.length,
                    originalMime: state.mimeType.trim() || state.source.mimeType,
                    sha256: state.source.sha256,
                    isEncrypted: state.encrypt,
                    useSvgContainer: state.useSvg,
                    templateName: templateName || undefined,
                    title: state.title.slice(0, 200),
                    description: state.description.slice(0, 500),
                });
                const res = await uploadFileChunked({
                    file: htmlFile,
                    isHtmlPackage: true,
                    pkgMeta,
                    onProgress: (frac) => { btn.querySelector('span').textContent = `Saving ${Math.round(frac * 100)}%`; },
                });
                await api.updateFile(res.id, { custom_url_path: randomSlug() }).catch(() => {});
                hideModal();
                showToast(`Created ${outName}`);
                await onCreated(res);
            } catch (err) {
                btn.disabled = false;
                btn.querySelector('span').textContent = 'Create & Save to Smuggle';
                showToast(err.message || 'Failed to save HTML package', 'error');
            }
        });
    };

    render();
    loadTemplatesList();
    if (initialFile) {
        await setSource(initialFile.name, initialFile.type, await initialFile.arrayBuffer());
        const dropText = document.querySelector('#pkg-drop-zone div');
        if (dropText) dropText.textContent = initialFile.name;
    }
}
