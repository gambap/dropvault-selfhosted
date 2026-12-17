import { icons } from '../utils/icons.js';
import { formatSize, formatDate } from '../utils/formatters.js';
import { escapeHtml } from '../utils/packagerTemplate.js';

export function parsePkgMeta(file) {
    if (!file || !file.pkg_meta) return {};
    try { return JSON.parse(file.pkg_meta) || {}; } catch { return {}; }
}

export function getPackageUrlPath(file) {
    if (!file || !file.custom_url_path) return '';
    return file.custom_url_path.startsWith('/') ? file.custom_url_path : `/${file.custom_url_path}`;
}

export function createHtmlPackageCard(file) {
    const meta = parsePkgMeta(file);
    const title = meta.title || file.name;
    const origName = meta.originalName || file.name.replace(/\.html?$/i, '');
    const origSize = meta.originalSize != null ? formatSize(meta.originalSize) : '—';
    const htmlSize = formatSize(file.size);
    const shaShort = meta.sha256 ? `${String(meta.sha256).slice(0, 12)}…` : '—';
    const isEncrypted = Boolean(meta.isEncrypted);
    const isSvg = Boolean(meta.useSvgContainer);
    const templateName = meta.templateName ? String(meta.templateName) : '';
    const urlPath = getPackageUrlPath(file);

    return `
        <div class="temp-file-card html-pkg-card" data-file-id="${escapeHtml(file.id)}">
            <div class="temp-file-card-header">
                <span class="temp-policy-badge ${isEncrypted ? 'encrypted' : 'html-std'}">
                    ${isEncrypted ? `${icons.lock} <span>AES-GCM</span>` : `${icons.shieldCheck} <span>Base64</span>`}
                </span>
                <div class="flex items-center gap-1.5">
                    ${templateName ? `<span class="temp-policy-badge html-custom" title="Custom HTML template">${escapeHtml(templateName)}</span>` : ''}
                    ${isSvg ? '<span class="temp-policy-badge html-svg">SVG</span>' : ''}
                    <span class="html-date-tag">${formatDate(file.created_at)}</span>
                </div>
            </div>

            <div class="temp-file-main-body">
                <div class="temp-file-icon-box file-badge-code">${icons.fileCode}</div>
                <div class="temp-file-details">
                    <div class="temp-file-title" title="${escapeHtml(title)}">${escapeHtml(title)}</div>
                    <div class="temp-file-meta-line" title="${escapeHtml(origName)}">
                        <span>${escapeHtml(origName)}</span>
                        <span>·</span>
                        <span>${origSize} → ${htmlSize}</span>
                    </div>
                    <div class="html-sha-line" title="${escapeHtml(meta.sha256 || '')}">SHA-256: ${escapeHtml(shaShort)}</div>
                </div>
            </div>

            ${urlPath ? `
                <div class="temp-url-slug-pill copy-link-btn" data-id="${escapeHtml(file.id)}" title="Click to copy shareable URL">
                    <span>${escapeHtml(urlPath)}</span>
                    <span>${icons.copy}</span>
                </div>
            ` : ''}

            <div class="html-card-primary-actions mt-3">
                <button type="button" class="btn btn-secondary btn-sm copy-link-btn" data-id="${escapeHtml(file.id)}" title="Copy link">
                    ${icons.copy} <span>Copy Link</span>
                </button>
                <button type="button" class="btn btn-primary btn-sm open-html-btn" data-id="${escapeHtml(file.id)}" title="Open packaged HTML">
                    ${icons.eye} <span>Open</span>
                </button>
            </div>

            <div class="temp-actions-footer mt-2">
                <button type="button" class="btn-icon preview-html-btn" data-id="${escapeHtml(file.id)}" title="Preview & Test" aria-label="Preview and test">${icons.shieldCheck}</button>
                <button type="button" class="btn-icon download-html-btn" data-id="${escapeHtml(file.id)}" title="Download .html" aria-label="Download HTML">${icons.download}</button>
                <button type="button" class="btn-icon cli-html-btn" data-id="${escapeHtml(file.id)}" title="CLI download" aria-label="CLI download">${icons.terminal}</button>
                <button type="button" class="btn-icon del-html-btn danger" data-id="${escapeHtml(file.id)}" title="Delete" aria-label="Delete">${icons.trash2}</button>
            </div>
        </div>
    `;
}

export function createHtmlPackageRow(file) {
    const meta = parsePkgMeta(file);
    const title = meta.title || file.name;
    const origName = meta.originalName || file.name.replace(/\.html?$/i, '');
    const isEncrypted = Boolean(meta.isEncrypted);
    const isSvg = Boolean(meta.useSvgContainer);
    const templateName = meta.templateName ? String(meta.templateName) : '';
    const urlPath = getPackageUrlPath(file);

    return `
        <tr class="file-row" data-file-id="${escapeHtml(file.id)}">
            <td class="col-name">
                <div class="row-name-cell">
                    <div class="row-icon-pill file-badge-code">${icons.fileCode}</div>
                    <div class="row-name-text-stack">
                        <span class="row-item-name" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
                        <span class="row-custom-slug">${escapeHtml(origName)}${meta.sha256 ? ` · ${escapeHtml(String(meta.sha256).slice(0, 10))}…` : ''}</span>
                    </div>
                </div>
            </td>
            <td>
                <div class="flex items-center gap-1.5">
                    <span class="temp-policy-badge ${isEncrypted ? 'encrypted' : 'html-std'}">${isEncrypted ? 'AES-GCM' : 'Base64'}</span>
                    ${templateName ? `<span class="temp-policy-badge html-custom">${escapeHtml(templateName)}</span>` : ''}
                    ${isSvg ? '<span class="temp-policy-badge html-svg">SVG</span>' : ''}
                </div>
            </td>
            <td>${urlPath ? `<button type="button" class="copy-url-pill copy-link-btn" data-id="${escapeHtml(file.id)}"><span>${escapeHtml(urlPath)}</span>${icons.copy}</button>` : '—'}</td>
            <td class="col-size">${formatSize(file.size)}</td>
            <td class="col-date">${formatDate(file.created_at)}</td>
            <td class="col-actions">
                <div class="flex items-center justify-end gap-1.5">
                    <button type="button" class="btn btn-secondary btn-sm copy-link-btn" data-id="${escapeHtml(file.id)}">${icons.copy} <span>Copy Link</span></button>
                    <button type="button" class="btn btn-primary btn-sm open-html-btn" data-id="${escapeHtml(file.id)}">${icons.eye} <span>Open</span></button>
                    <button type="button" class="btn-icon preview-html-btn" data-id="${escapeHtml(file.id)}" title="Preview & Test">${icons.shieldCheck}</button>
                    <button type="button" class="btn-icon download-html-btn" data-id="${escapeHtml(file.id)}" title="Download .html">${icons.download}</button>
                    <button type="button" class="btn-icon cli-html-btn" data-id="${escapeHtml(file.id)}" title="CLI download">${icons.terminal}</button>
                    <button type="button" class="btn-icon del-html-btn danger" data-id="${escapeHtml(file.id)}" title="Delete">${icons.trash2}</button>
                </div>
            </td>
        </tr>
    `;
}
