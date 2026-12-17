import { icons } from '../utils/icons.js';
import { formatSize } from '../utils/formatters.js';
import { escapeHtml } from '../utils/packagerTemplate.js';
import { uploadFileChunked } from '../utils/fileTransfer.js';
import { ENCRYPT_PASSWORD_MIN } from './encryptPasswordModal.js';
import { openHtmlCreatorModal } from './htmlCreatorModal.js';
import { uploadQueue } from './uploadQueue.js';

function buildFolderOptions(allFoldersCache, selectedId) {
    const byId = new Map((allFoldersCache || []).map((f) => [f.id, f]));
    const fullPath = (f) => {
        const parts = [f.name];
        let cur = f;
        let guard = 0;
        while (cur.parent_id && byId.has(cur.parent_id) && guard++ < 20) {
            cur = byId.get(cur.parent_id);
            parts.unshift(cur.name);
        }
        return parts.join(' / ');
    };
    const sorted = [...(allFoldersCache || [])]
        .map((f) => ({ id: f.id, label: fullPath(f) }))
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));

    return [
        `<option value="" ${!selectedId ? 'selected' : ''}>Vault Root (/)</option>`,
        ...sorted.map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === selectedId ? 'selected' : ''}>${escapeHtml(f.label)}</option>`),
    ].join('');
}

function generateStrongPassword(len = 20) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*_-';
    const bytes = crypto.getRandomValues(new Uint8Array(len));
    return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

function computeTempOpts(policy) {
    if (policy === 'one-time') return { is_one_time: true };
    const d = new Date();
    if (policy === '1-hour') d.setHours(d.getHours() + 1);
    else if (policy === '1-day') d.setDate(d.getDate() + 1);
    else if (policy === '1-week') d.setDate(d.getDate() + 7);
    return { expires_at: d.toISOString() };
}

export function openUploadModal(
    {
        api,
        allFoldersCache = [],
        currentFolderId = null,
        initialFiles = [],
        onUploaded = () => {},
    },
    helpers
) {
    const { showModal, hideModal, showToast } = helpers;

    let files = Array.from(initialFiles || []);
    let destination = 'vault'; // 'vault' | 'temp' | 'smuggle' | 'tool'
    let folderId = currentFolderId || '';
    let tempPolicy = '1-day';
    let encryptEnabled = false;
    let password = '';
    let passwordConfirm = '';
    let showPassword = false;
    let autoShare = false;
    let shareIncludePwd = true;
    let customUrlPath = '';
    let notes = '';

    const isHtmlCandidate = () => files.length === 1 && /\.html?$/i.test(files[0].name || '');

    const totalSize = () => files.reduce((sum, f) => sum + (f.size || 0), 0);

    const submitButtonLabel = () => {
        if (destination === 'smuggle') return 'Continue to HTML Smuggle';
        const n = files.length;
        const unit = n === 1 ? 'File' : `${n} Files`;
        if (destination === 'tool') return n ? `Upload HTML Tool` : 'Upload HTML Tool';
        if (destination === 'temp') {
            if (encryptEnabled) return n ? `Encrypt & Upload Temp (${n})` : 'Encrypt & Upload Temp';
            return tempPolicy === 'one-time'
                ? (n ? `Upload Burn-on-Read (${n})` : 'Upload Burn-on-Read')
                : (n ? `Upload Temp ${unit}` : 'Upload Temp File');
        }
        if (encryptEnabled) return n ? `Encrypt & Upload ${unit}` : 'Encrypt & Upload';
        return n ? `Upload ${unit}` : 'Upload to Vault';
    };

    const render = () => {
        if (destination === 'tool' && files.length > 0 && !isHtmlCandidate()) {
            destination = 'vault';
        }
        const singleFile = files.length === 1;
        const showStandardOptions = destination === 'vault' || destination === 'temp';

        showModal(`
            <div class="html-modal-wide dv-upload-modal">
                <div class="modal-header-row flex items-center justify-between mb-3">
                    <div class="flex items-center gap-2.5">
                        <div class="cli-modal-icon">${icons.uploadCloud}</div>
                        <div>
                            <h3 class="modal-title">Upload to DropVault</h3>
                            <p class="modal-subtitle">Choose files, destination, encryption, retention, and delivery options</p>
                        </div>
                    </div>
                    <button type="button" class="modal-close-trigger" id="up-modal-close" aria-label="Close">${icons.x}</button>
                </div>

                <input type="file" id="up-file-input" class="hidden" multiple>

                <div id="up-drop-zone" class="up-drop-zone ${files.length ? 'has-files' : ''}" role="button" tabindex="0">
                    ${files.length === 0 ? `
                        <div class="up-drop-empty">
                            <div class="up-drop-icon">${icons.uploadCloud}</div>
                            <div class="up-drop-title">Click to choose files or drag &amp; drop here</div>
                            <div class="up-drop-sub">Any file size · Chunked streaming upload</div>
                        </div>
                    ` : `
                        <div class="up-files-header">
                            <span class="up-files-summary">
                                <strong>${files.length} file${files.length === 1 ? '' : 's'}</strong> · ${formatSize(totalSize())}
                            </span>
                            <button type="button" id="up-add-more-btn" class="btn btn-secondary btn-sm">${icons.plus} <span>Add More</span></button>
                        </div>
                        <div class="up-files-list">
                            ${files.map((f, idx) => `
                                <div class="up-file-chip">
                                    <span class="up-file-chip-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
                                    <span class="up-file-chip-size">${formatSize(f.size)}</span>
                                    <button type="button" class="btn-icon up-file-remove" data-remove-idx="${idx}" aria-label="Remove ${escapeHtml(f.name)}">${icons.x}</button>
                                </div>
                            `).join('')}
                        </div>
                    `}
                </div>

                <div class="up-section mt-3">
                    <div class="field-label mb-2">Destination</div>
                    <div class="segmented-control up-dest-tabs" id="up-dest-tabs">
                        <button type="button" class="segment-btn ${destination === 'vault' ? 'active' : ''}" data-dest="vault">
                            ${icons.folder} <span>Vault</span>
                        </button>
                        <button type="button" class="segment-btn ${destination === 'temp' ? 'active' : ''}" data-dest="temp">
                            ${icons.clock} <span>Temp / Burn</span>
                        </button>
                        <button type="button" class="segment-btn ${destination === 'smuggle' ? 'active' : ''}" data-dest="smuggle">
                            ${icons.package} <span>HTML Smuggle</span>
                        </button>
                        ${isHtmlCandidate() || destination === 'tool' ? `
                            <button type="button" class="segment-btn ${destination === 'tool' ? 'active' : ''}" data-dest="tool">
                                ${icons.tool} <span>HTML Tool</span>
                            </button>
                        ` : ''}
                    </div>
                </div>

                ${destination === 'vault' ? `
                    <div class="up-section mt-3">
                        <label class="field-label" for="up-folder-select">Target Folder</label>
                        <select id="up-folder-select" class="form-input mt-1">
                            ${buildFolderOptions(allFoldersCache, folderId)}
                        </select>
                    </div>
                ` : ''}

                ${destination === 'temp' ? `
                    <div class="up-section mt-3">
                        <div class="field-label mb-2">Retention Policy</div>
                        <div class="up-policy-grid" id="up-policy-grid">
                            <button type="button" class="up-policy-chip ${tempPolicy === 'one-time' ? 'active' : ''}" data-policy="one-time">
                                <span class="up-policy-title">Burn on Read</span>
                                <span class="up-policy-sub">Deletes after 1st download</span>
                            </button>
                            <button type="button" class="up-policy-chip ${tempPolicy === '1-hour' ? 'active' : ''}" data-policy="1-hour">
                                <span class="up-policy-title">1 Hour</span>
                                <span class="up-policy-sub">Auto-expires in 60m</span>
                            </button>
                            <button type="button" class="up-policy-chip ${tempPolicy === '1-day' ? 'active' : ''}" data-policy="1-day">
                                <span class="up-policy-title">24 Hours</span>
                                <span class="up-policy-sub">Auto-expires in 1 day</span>
                            </button>
                            <button type="button" class="up-policy-chip ${tempPolicy === '1-week' ? 'active' : ''}" data-policy="1-week">
                                <span class="up-policy-title">7 Days</span>
                                <span class="up-policy-sub">Auto-expires in 1 week</span>
                            </button>
                        </div>
                    </div>
                ` : ''}

                ${destination === 'smuggle' ? `
                    <div class="up-callout mt-3">
                        ${icons.package}
                        <span>Packages your file into a self-contained encrypted HTML drop page with custom storefront &amp; SHA-256 verification.</span>
                    </div>
                ` : ''}

                ${destination === 'tool' ? `
                    <div class="up-callout mt-3">
                        ${icons.tool}
                        <span>Saves this standalone <code>.html</code> file into the <strong>Tools</strong> hub for one-click client-side execution in your browser.</span>
                    </div>
                ` : ''}

                ${showStandardOptions ? `
                    <div class="up-options-panel mt-3">
                        <div class="up-option-row">
                            <div class="up-option-info">
                                <div class="up-option-title">${icons.lock} <span>Client-Side Encryption (Zero-Knowledge)</span></div>
                                <div class="up-option-sub">Encrypts in your browser before upload. Password is never stored on the server.</div>
                            </div>
                            <label class="toggle-pill up-compact-toggle">
                                <input type="checkbox" id="up-encrypt-toggle" ${encryptEnabled ? 'checked' : ''}>
                                <span class="toggle-track"><span class="toggle-thumb"></span></span>
                            </label>
                        </div>

                        ${encryptEnabled ? `
                            <div class="up-encrypt-fields">
                                <div class="up-pwd-row">
                                    <input type="${showPassword ? 'text' : 'password'}" id="up-pwd-input" class="form-input" value="${escapeHtml(password)}" placeholder="Password (min ${ENCRYPT_PASSWORD_MIN} chars)" autocomplete="new-password">
                                    <button type="button" id="up-pwd-toggle" class="btn-icon" title="Show/Hide password" aria-label="Show password">${icons.eye}</button>
                                    <button type="button" id="up-pwd-gen" class="btn btn-secondary btn-sm" title="Generate strong random password">Generate</button>
                                </div>
                                <input type="${showPassword ? 'text' : 'password'}" id="up-pwd-confirm" class="form-input mt-2" value="${escapeHtml(passwordConfirm)}" placeholder="Confirm password" autocomplete="new-password">
                            </div>
                        ` : ''}

                        <div class="up-option-row">
                            <div class="up-option-info">
                                <div class="up-option-title">${icons.share2} <span>Auto-Copy Share Link</span></div>
                                <div class="up-option-sub">Creates a <code>/s/…</code> share link and copies it to clipboard once uploaded.</div>
                            </div>
                            <label class="toggle-pill up-compact-toggle">
                                <input type="checkbox" id="up-share-toggle" ${autoShare ? 'checked' : ''}>
                                <span class="toggle-track"><span class="toggle-thumb"></span></span>
                            </label>
                        </div>

                        ${autoShare && encryptEnabled ? `
                            <label class="up-subcheck">
                                <input type="checkbox" id="up-share-pwd-hash" ${shareIncludePwd ? 'checked' : ''}>
                                <span>Include decryption password in URL fragment (<code>#password</code>)</span>
                            </label>
                        ` : ''}

                        <div class="pkg-form-grid mt-2">
                            ${destination === 'vault' && singleFile ? `
                                <div class="input-field-group">
                                    <label class="field-label" for="up-custom-url">Custom URL Path <span style="color:var(--text-muted);font-weight:400;">(optional)</span></label>
                                    <input type="text" id="up-custom-url" class="form-input" value="${escapeHtml(customUrlPath)}" placeholder="/payload.bin" autocomplete="off">
                                </div>
                            ` : ''}
                            <div class="input-field-group" style="${destination === 'vault' && singleFile ? '' : 'grid-column: 1 / -1;'}">
                                <label class="field-label" for="up-notes-input">Note / Comment <span style="color:var(--text-muted);font-weight:400;">(optional)</span></label>
                                <input type="text" id="up-notes-input" class="form-input" value="${escapeHtml(notes)}" placeholder="e.g. Engagement staging payload" autocomplete="off">
                            </div>
                        </div>
                    </div>
                ` : ''}

                <div class="modal-footer-actions flex items-center justify-end gap-2 mt-4">
                    <button type="button" id="up-modal-cancel" class="btn btn-ghost">Cancel</button>
                    <button type="button" id="up-submit-btn" class="btn btn-primary" ${files.length === 0 && destination !== 'smuggle' ? 'disabled' : ''}>
                        ${icons.uploadCloud} <span>${escapeHtml(submitButtonLabel())}</span>
                    </button>
                </div>
            </div>
        `);

        const fileInput = document.getElementById('up-file-input');
        const dropZone = document.getElementById('up-drop-zone');

        const addFiles = (incoming) => {
            const list = Array.from(incoming || []);
            if (!list.length) return;
            files = [...files, ...list];
            render();
        };

        document.getElementById('up-modal-close')?.addEventListener('click', hideModal);
        document.getElementById('up-modal-cancel')?.addEventListener('click', hideModal);

        fileInput?.addEventListener('change', (e) => {
            addFiles(e.target.files);
            e.target.value = '';
        });

        document.getElementById('up-add-more-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            fileInput.click();
        });

        dropZone?.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            if (files.length === 0) fileInput.click();
        });
        dropZone?.addEventListener('keydown', (e) => {
            if ((e.key === 'Enter' || e.key === ' ') && files.length === 0) {
                e.preventDefault();
                fileInput.click();
            }
        });
        dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
        dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
        dropZone?.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.classList.remove('dragover');
            addFiles(e.dataTransfer?.files);
        });

        document.querySelectorAll('.up-file-remove').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                files.splice(Number(btn.dataset.removeIdx), 1);
                render();
            });
        });

        document.querySelectorAll('#up-dest-tabs .segment-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                destination = btn.dataset.dest;
                render();
            });
        });

        document.getElementById('up-folder-select')?.addEventListener('change', (e) => {
            folderId = e.target.value;
        });

        document.querySelectorAll('#up-policy-grid .up-policy-chip').forEach((btn) => {
            btn.addEventListener('click', () => {
                tempPolicy = btn.dataset.policy;
                render();
            });
        });

        document.getElementById('up-encrypt-toggle')?.addEventListener('change', (e) => {
            encryptEnabled = e.target.checked;
            render();
            if (encryptEnabled) document.getElementById('up-pwd-input')?.focus();
        });

        document.getElementById('up-pwd-input')?.addEventListener('input', (e) => { password = e.target.value; });
        document.getElementById('up-pwd-confirm')?.addEventListener('input', (e) => { passwordConfirm = e.target.value; });
        document.getElementById('up-pwd-toggle')?.addEventListener('click', () => {
            showPassword = !showPassword;
            render();
        });
        document.getElementById('up-pwd-gen')?.addEventListener('click', async () => {
            const gen = generateStrongPassword(20);
            password = gen;
            passwordConfirm = gen;
            showPassword = true;
            try { await navigator.clipboard.writeText(gen); showToast('Strong password generated & copied'); } catch {}
            render();
        });

        document.getElementById('up-share-toggle')?.addEventListener('change', (e) => {
            autoShare = e.target.checked;
            render();
        });
        document.getElementById('up-share-pwd-hash')?.addEventListener('change', (e) => {
            shareIncludePwd = e.target.checked;
        });
        document.getElementById('up-custom-url')?.addEventListener('input', (e) => { customUrlPath = e.target.value; });
        document.getElementById('up-notes-input')?.addEventListener('input', (e) => { notes = e.target.value; });

        document.getElementById('up-submit-btn')?.addEventListener('click', async () => {
            if (destination === 'smuggle') {
                hideModal();
                openHtmlCreatorModal(
                    { api, initialFile: files[0] || null, onCreated: () => onUploaded({ destination: 'smuggle' }) },
                    helpers
                );
                return;
            }

            if (files.length === 0) {
                showToast('Select at least one file first', 'error');
                return;
            }

            if (showStandardOptions && encryptEnabled) {
                if (password.length < ENCRYPT_PASSWORD_MIN) {
                    showToast(`Password must be at least ${ENCRYPT_PASSWORD_MIN} characters`, 'error');
                    return;
                }
                if (password !== passwordConfirm) {
                    showToast('Passwords do not match', 'error');
                    return;
                }
            }

            const chosenFiles = [...files];
            const chosenDest = destination;
            const chosenFolder = chosenDest === 'vault' ? (folderId || null) : null;
            const chosenTempOpts = chosenDest === 'temp' ? computeTempOpts(tempPolicy) : null;
            const chosenPassword = showStandardOptions && encryptEnabled ? password : null;
            const chosenNotes = notes.trim();
            const rawCustomUrl = chosenDest === 'vault' && chosenFiles.length === 1 ? customUrlPath.trim() : '';
            const normalizedCustomUrl = rawCustomUrl ? (rawCustomUrl.startsWith('/') ? rawCustomUrl : `/${rawCustomUrl}`) : '';
            const shouldShare = showStandardOptions && autoShare;
            const includeHash = shareIncludePwd;

            hideModal();

            const createdShareLinks = [];
            for (const f of chosenFiles) {
                const isTool = chosenDest === 'tool';
                uploadQueue.addTask(
                    f.name,
                    async (onProgress) => {
                        const result = await uploadFileChunked({
                            file: f,
                            folderId: chosenFolder,
                            tempOpts: chosenTempOpts,
                            password: chosenPassword,
                            isTool,
                            onProgress,
                        });
                        const fileId = result?.id;
                        if (fileId) {
                            const updates = {};
                            if (chosenNotes) updates.notes = chosenNotes;
                            if (normalizedCustomUrl) updates.custom_url_path = normalizedCustomUrl;
                            if (Object.keys(updates).length > 0) {
                                await api.updateFile(fileId, updates).catch(() => {});
                            }
                            if (shouldShare) {
                                try {
                                    const share = await api.createShare(fileId);
                                    const hash = chosenPassword && includeHash ? `#${encodeURIComponent(chosenPassword)}` : '';
                                    createdShareLinks.push(`${window.location.origin}/s/${share.token}${hash}`);
                                } catch { /* ignore share failure */ }
                            }
                        }
                        return result;
                    },
                    async () => {
                        if (shouldShare && createdShareLinks.length === chosenFiles.length) {
                            try {
                                await navigator.clipboard.writeText(createdShareLinks.join('\n'));
                                showToast(createdShareLinks.length > 1 ? 'All share links copied!' : 'Uploaded & share link copied!');
                            } catch { /* clipboard unavailable */ }
                        }
                        onUploaded({ destination: chosenDest });
                    }
                );
            }
        });
    };

    render();
}
