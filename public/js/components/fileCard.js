import { formatSize, formatDate, getFileTypeInfo, isHtmlFile, isViewableInlineFile } from '../utils/formatters.js';
import { icons } from '../utils/icons.js';

function esc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Whole comment flattened to one string (lines joined with " · ");
// CSS clamps it to two lines, the full text stays in the tooltip.
function commentPreview(text, limit = 280) {
    const flat = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean).join(' · ');
    return flat.length > limit ? flat.slice(0, limit - 1) + '…' : flat;
}

function commentLine(file, extraClass = '') {
    return `<div class="file-card-comment-line ${extraClass}" title="${esc(file.notes)}">
                <span class="comment-icon-inline">${icons.clipboard}</span>
                <span class="comment-text-inline">${esc(commentPreview(file.notes))}</span>
            </div>`;
}

export function createFolderCard(folder, state) {
    const isSelected = state && state.selectedItems.has(`folder_${folder.id}`);
    const selectedClass = isSelected ? 'selected' : '';
    const dateFormatted = folder.created_at ? formatDate(folder.created_at) : '';

    return `
        <div class="glass-card folder-card-tile compact-item-card ${selectedClass}" data-folder-id="${folder.id}" draggable="true">
            <div class="compact-card-row">
                <div class="compact-card-icon file-badge-folder">
                    ${icons.folder}
                </div>
                <div class="compact-card-body">
                    <div class="compact-card-title-row">
                        <span class="file-card-name" title="${esc(folder.name)}">${esc(folder.name)}</span>
                        <span class="file-ext-chip folder-dir-chip">DIR</span>
                    </div>
                    <div class="compact-card-meta-row">
                        <span class="meta-size-date">${dateFormatted ? `Directory · ${dateFormatted}` : 'Directory'}</span>
                    </div>
                </div>
                <div class="folder-hover-actions">
                    <button class="btn-icon btn-rename-folder" title="Rename folder" aria-label="Rename folder">${icons.edit3}</button>
                    <button class="btn-icon btn-delete-folder danger" title="Delete folder" aria-label="Delete folder">${icons.trash2}</button>
                </div>
                <label class="custom-checkbox compact-card-check">
                    <input type="checkbox" class="select-checkbox" ${isSelected ? 'checked' : ''} aria-label="Select folder" />
                    <span class="checkbox-visual">${icons.check}</span>
                </label>
            </div>
            <div class="folder-drop-overlay">
                <span class="folder-drop-badge">Move into ${esc(folder.name)}</span>
            </div>
        </div>
    `;
}

export function createFileCard(file, state) {
    const isSelected = state && state.selectedItems.has(`file_${file.id}`);
    const isFocused = state && state.focusedFileId === file.id;
    const selectedClass = isSelected ? 'selected' : '';
    const focusedClass = isFocused ? 'is-focused' : '';
    const typeInfo = getFileTypeInfo(file.name);
    const dateFormatted = formatDate(file.created_at || file.updated_at);
    const ext = (file.name || '').split('.').pop().toUpperCase() || 'FILE';
    const hasComment = !!(file.notes && String(file.notes).trim());

    return `
        <div class="glass-card file-card-stage compact-item-card ${selectedClass} ${focusedClass} ${hasComment ? 'has-comment' : ''}" data-file-id="${file.id}" draggable="true" tabindex="0">
            <div class="compact-card-row">
                <div class="compact-card-icon ${typeInfo.colorClass}">
                    ${typeInfo.iconSvg}
                </div>
                <div class="compact-card-body">
                    <div class="compact-card-title-row">
                        ${file.is_encrypted ? `<span class="lock-indicator-inline" title="End-to-End Encrypted">${icons.lock}</span>` : ''}
                        <span class="file-card-name" title="${esc(file.name)}">${esc(file.name)}</span>
                        <span class="file-ext-chip">${esc(ext)}</span>
                    </div>
                    <div class="compact-card-meta-row">
                        <span class="status-indicator ${file.is_enabled ? 'active' : 'inactive'}" title="${file.is_enabled ? 'Live' : 'Disabled'}"></span>
                        <span class="meta-size-date">${formatSize(file.size)} · ${dateFormatted}</span>
                    </div>
                </div>
                <label class="custom-checkbox compact-card-check">
                    <input type="checkbox" class="select-checkbox" ${isSelected ? 'checked' : ''} aria-label="Select file" />
                    <span class="checkbox-visual">${icons.check}</span>
                </label>
            </div>
            ${(hasComment || file.custom_url_path) ? `
                <div class="compact-card-extras">
                    ${hasComment ? commentLine(file) : ''}
                    ${file.custom_url_path ? `<div class="file-card-url-badge" title="${esc(file.custom_url_path)}">/${esc(file.custom_url_path)}</div>` : ''}
                </div>
            ` : ''}
        </div>
    `;
}

export function createFolderRow(folder, state) {
    const isSelected = state && state.selectedItems.has(`folder_${folder.id}`);
    const selectedClass = isSelected ? 'selected' : '';

    return `
        <tr class="file-row folder-row ${selectedClass}" data-folder-id="${folder.id}" draggable="true">
            <td class="col-checkbox">
                <label class="custom-checkbox">
                    <input type="checkbox" class="select-checkbox" ${isSelected ? 'checked' : ''} aria-label="Select folder" />
                    <span class="checkbox-visual">${icons.check}</span>
                </label>
            </td>
            <td class="col-name">
                <div class="row-name-cell">
                    <div class="row-icon-pill folder-pill">${icons.folder}</div>
                    <span class="row-item-name" title="${esc(folder.name)}">${esc(folder.name)}</span>
                </div>
            </td>
            <td class="col-ext"><span class="type-chip-folder">DIR</span></td>
            <td class="col-size">—</td>
            <td class="col-date">—</td>
            <td class="col-status"><span class="status-indicator active" title="Active"></span></td>
            <td class="col-actions">
                <div class="row-hover-actions">
                    <button class="btn-icon btn-rename-folder" title="Rename folder" aria-label="Rename folder">${icons.edit3}</button>
                    <button class="btn-icon btn-delete-folder danger" title="Delete folder" aria-label="Delete folder">${icons.trash2}</button>
                </div>
            </td>
        </tr>
    `;
}

export function createFileRow(file, state) {
    const isSelected = state && state.selectedItems.has(`file_${file.id}`);
    const isFocused = state && state.focusedFileId === file.id;
    const selectedClass = isSelected ? 'selected' : '';
    const focusedClass = isFocused ? 'is-focused' : '';
    const typeInfo = getFileTypeInfo(file.name);
    const dateFormatted = formatDate(file.created_at || file.updated_at);
    const ext = (file.name || '').split('.').pop().toUpperCase() || 'FILE';
    const hasComment = !!(file.notes && String(file.notes).trim());

    return `
        <tr class="file-row ${selectedClass} ${focusedClass} ${hasComment ? 'has-comment' : ''}" data-file-id="${file.id}" draggable="true">
            <td class="col-checkbox">
                <label class="custom-checkbox">
                    <input type="checkbox" class="select-checkbox" ${isSelected ? 'checked' : ''} aria-label="Select file" />
                    <span class="checkbox-visual">${icons.check}</span>
                </label>
            </td>
            <td class="col-name">
                <div class="row-name-cell">
                    <div class="row-icon-pill ${typeInfo.colorClass}">${typeInfo.iconSvg}</div>
                    <div class="row-name-text-stack">
                        <span class="row-item-name" title="${esc(file.name)}">
                            ${file.is_encrypted ? `<span class="lock-indicator-inline" title="Encrypted">${icons.lock}</span>` : ''}
                            ${esc(file.name)}
                        </span>
                        ${file.custom_url_path ? `<span class="row-custom-slug">/${esc(file.custom_url_path)}</span>` : ''}
                        ${hasComment ? commentLine(file, 'row-comment-line') : ''}
                    </div>
                </div>
            </td>
            <td class="col-ext"><span class="type-chip">${esc(ext)}</span></td>
            <td class="col-size">${formatSize(file.size)}</td>
            <td class="col-date">${dateFormatted}</td>
            <td class="col-status">
                <button class="status-toggle-dot btn-toggle ${file.is_enabled ? 'is-active' : ''}" title="${file.is_enabled ? 'Active (Click to disable)' : 'Disabled (Click to enable)'}" aria-label="Toggle active status">
                    <span class="status-indicator ${file.is_enabled ? 'active' : 'inactive'}"></span>
                </button>
            </td>
            <td class="col-actions">
                <div class="row-hover-actions">
                    ${isViewableInlineFile(file) ? `<button class="btn-icon btn-view-pdf" title="View ${isHtmlFile(file) ? 'HTML' : 'PDF'} in browser" aria-label="View ${isHtmlFile(file) ? 'HTML' : 'PDF'}">${icons.eye}</button>` : ''}
                    <button class="btn-icon btn-comment ${hasComment ? 'is-active' : ''}" title="${hasComment ? 'Edit comment' : 'Add comment'}" aria-label="Add or edit comment">${icons.clipboard}</button>
                    <button class="btn-icon btn-cli" title="CLI download (curl / iwr)" aria-label="CLI download commands">${icons.terminal}</button>
                    <button class="btn-icon btn-edit" title="Edit" aria-label="Edit file details">${icons.edit3}</button>
                    <button class="btn-icon btn-share" title="Share" aria-label="Share file">${icons.share2}</button>
                    <button class="btn-icon btn-download" title="Download" aria-label="Download file">${icons.download}</button>
                    <button class="btn-icon btn-delete danger" title="Delete" aria-label="Delete file">${icons.trash2}</button>
                </div>
            </td>
        </tr>
    `;
}
