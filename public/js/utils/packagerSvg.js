import { escapeHtml } from './packagerText.js';

export function buildSvgContainer({ filename, ext, mimeType, sizeLabel, isEncrypted }) {
    const badge = isEncrypted ? 'נעול' : 'קובץ';
    return `<div class="pkg-svg-wrap" aria-hidden="true">
<svg class="pkg-svg-container" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="קובץ מצורף">
  <title>${escapeHtml(filename)}</title>
  <desc>${escapeHtml(mimeType)} · ${escapeHtml(sizeLabel)}</desc>
  <rect width="64" height="64" rx="16" fill="#e9f3eb"/>
  <path d="M21 13h16l10 10v27a3 3 0 0 1-3 3H21a3 3 0 0 1-3-3V16a3 3 0 0 1 3-3Z" fill="#fff" stroke="#176b3a" stroke-width="2"/>
  <path d="M37 13v10h10" fill="none" stroke="#176b3a" stroke-width="2"/>
  <path d="M25 35h14M25 41h11" stroke="#176b3a" stroke-linecap="round" stroke-width="2"/>
</svg>
<span class="pkg-svg-label">${badge} · ${escapeHtml(ext.toUpperCase())}</span>
</div>`;
}
