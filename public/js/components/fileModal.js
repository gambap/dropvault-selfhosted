import { icons } from '../utils/icons.js';

export function openEditModal(file, allFoldersCache, api, refresh, showToast, hideModal, showModal) {
    const mimeTypes = [
        'application/octet-stream', 'application/pdf', 'application/zip',
        'application/x-msdownload', 'application/x-msdos-program',
        'application/x-powershell', 'application/json', 'application/xml',
        'text/plain', 'text/html', 'text/csv', 'text/x-shellscript',
        'image/png', 'image/jpeg', 'image/gif', 'image/svg+xml',
        'audio/mpeg', 'video/mp4'
    ];

    const isCustomMime = file.mime_type && !mimeTypes.includes(file.mime_type);

    showModal(`
        <div class="modal-header-row flex items-center justify-between mb-4">
            <div>
                <h3 class="modal-title">Edit File Details</h3>
                <p class="modal-subtitle">Modify routing, MIME override, or directory location</p>
            </div>
            <button class="modal-close-trigger" aria-label="Close modal" onclick="document.getElementById('modal-container').classList.add('hidden')">
                ${icons.x}
            </button>
        </div>

        <div class="modal-form-body flex-col gap-3">
            <div class="input-field-group">
                <label class="field-label">File Name</label>
                <input type="text" id="e-name" class="form-input" value="${file.name}">
            </div>

            <div class="input-field-group">
                <label class="field-label">Custom Public URL Path</label>
                <input type="text" id="e-url" class="form-input" value="${file.custom_url_path || ''}" placeholder="/payload.exe">
            </div>

            <div class="input-field-group">
                <label class="field-label">MIME Type Override</label>
                <div class="select-wrapper">
                    <select id="e-mime-select" class="select-pill" style="width: 100%;">
                        <option value="">— Auto / Default —</option>
                        ${mimeTypes.map(m => `<option value="${m}" ${(file.mime_type === m) ? 'selected' : ''}>${m}</option>`).join('')}
                        <option value="other" ${isCustomMime ? 'selected' : ''}>Custom MIME...</option>
                    </select>
                </div>
                <input type="text" id="e-mime-custom" class="form-input mt-2" style="display:${isCustomMime ? 'block' : 'none'}" value="${isCustomMime ? file.mime_type : ''}" placeholder="application/octet-stream">
            </div>

            <div class="input-field-group">
                <label class="field-label">Redirect URL</label>
                <input type="text" id="e-redir" class="form-input" value="${file.redirect_url || ''}" placeholder="https://...">
            </div>

            <div class="input-field-group">
                <label class="field-label">Parent Folder</label>
                <div class="select-wrapper">
                    <select id="e-folder" class="select-pill" style="width: 100%;">
                        <option value="" ${!file.folder_id ? 'selected' : ''}>— Root Directory —</option>
                        ${allFoldersCache.map(f => `<option value="${f.id}" ${file.folder_id === f.id ? 'selected' : ''}>${f.name}</option>`).join('')}
                    </select>
                </div>
            </div>

            <div class="input-field-group">
                <label class="field-label">Notes & Metadata</label>
                <textarea id="e-notes" class="form-input" rows="2" placeholder="Optional notes...">${file.notes || ''}</textarea>
            </div>

            <div class="modal-footer-actions flex items-center justify-end gap-2 mt-4">
                <button type="button" class="btn btn-ghost" onclick="document.getElementById('modal-container').classList.add('hidden')">Cancel</button>
                <button id="save-edit" class="btn btn-primary">
                    ${icons.check}
                    <span>Save Changes</span>
                </button>
            </div>
        </div>
    `);

    const select = document.getElementById('e-mime-select');
    const customInput = document.getElementById('e-mime-custom');
    select.addEventListener('change', () => {
        if (select.value === 'other') {
            customInput.style.display = 'block';
            customInput.focus();
        } else {
            customInput.style.display = 'none';
        }
    });

    document.getElementById('save-edit').addEventListener('click', async () => {
        let finalMime = select.value;
        if (finalMime === 'other') finalMime = customInput.value;
        await api.updateFile(file.id, {
            name: document.getElementById('e-name').value,
            custom_url_path: document.getElementById('e-url').value || null,
            mime_type: finalMime || null,
            redirect_url: document.getElementById('e-redir').value || null,
            folder_id: document.getElementById('e-folder').value || null,
            notes: document.getElementById('e-notes').value || null,
        });
        showToast('File details updated');
        hideModal();
        refresh();
    });
}
