/**
 * Generates an offline, self-contained HTML file package. The package is
 * presented as an internal demo storefront and exposes the attachment only in
 * a clearly labelled download dialog.
 */

import { STANDALONE_RUNTIME_SCRIPT } from './packagerRuntime.js';
import { STOREFRONT_CSS, buildStorefrontBody } from './packagerStorefront.js';
import { buildCustomPackageHtml } from './packagerCustomHtml.js';
import { buildSvgContainer } from './packagerSvg.js';
import {
    escapeHtml, formatByteLabel, getFileExtension,
    safeJsonForScript, sanitizeDownloadName,
} from './packagerText.js';

export { escapeHtml, getFileExtension, sanitizeDownloadName } from './packagerText.js';

export function buildStandalonePackageHtml(options) {
    const safeFilename = sanitizeDownloadName(options.filename);
    const ext = getFileExtension(safeFilename);
    const safeMime = String(options.mimeType || 'application/octet-stream').trim() || 'application/octet-stream';
    const sizeBytes = Number(options.size) || 0;
    const sizeLabel = `${formatByteLabel(sizeBytes)} (${sizeBytes.toLocaleString('en-US')} bytes)`;
    const sha256 = String(options.sha256 || '').toLowerCase();
    const isEncrypted = Boolean(options.encryption);
    const pageTitle = String(options.title || '').trim() || safeFilename;
    const description = String(options.description || '').trim();
    const customHtml = typeof options.customHtml === 'string' ? options.customHtml.trim() : '';
    const buttonText = String(options.buttonText || '').trim()
        || (customHtml
            ? (isEncrypted ? 'Unlock & Download File' : 'Download Attached File')
            : (isEncrypted ? 'פתיחה והורדת הקובץ' : 'הורדת הקובץ המצורף'));

    const manifest = {
        version: 1,
        filename: safeFilename,
        extension: ext,
        mimeType: safeMime,
        size: sizeBytes,
        sha256,
        encrypted: isEncrypted,
        encryption: isEncrypted ? {
            cipher: options.encryption.cipher || 'AES-256-GCM',
            kdf: options.encryption.kdf || 'PBKDF2-SHA256',
            iterations: Number(options.encryption.iterations) || 250000,
            saltB64: options.encryption.saltB64,
            ivB64: options.encryption.ivB64,
        } : null,
        payloadB64: String(options.payloadB64 || ''),
    };

    const svgSection = options.useSvgContainer
        ? buildSvgContainer({
            filename: safeFilename,
            ext,
            mimeType: safeMime,
            sizeLabel: formatByteLabel(sizeBytes),
            isEncrypted,
        })
        : '';

    if (customHtml) {
        return buildCustomPackageHtml({
            customHtml,
            pageTitle,
            description,
            safeFilename,
            safeMime,
            sizeLabel,
            sha256,
            isEncrypted,
            buttonText,
            svgSection,
            manifest,
            runtimeScript: STANDALONE_RUNTIME_SCRIPT,
        });
    }

    const passwordSection = isEncrypted ? `
      <div class="pkg-pwd-box" id="pkg-password-section">
        <label for="pkg-password">סיסמה לפתיחת הקובץ</label>
        <div class="pkg-pwd-row">
          <input type="password" id="pkg-password" placeholder="הקלידו סיסמה..." autocomplete="off">
          <button type="button" class="pkg-toggle-btn" id="pkg-pwd-toggle">הצג</button>
        </div>
      </div>` : '';

    const body = buildStorefrontBody({
        pageTitle,
        description,
        safeFilename,
        safeMime,
        sizeLabel,
        sha256,
        passwordSection,
        buttonText,
        svgSection,
    });

    return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="referrer" content="no-referrer">
  <title>מבצעי השבוע · אושר עד לוד · הדגמה פנימית</title>
  <style>${STOREFRONT_CSS}</style>
</head>
<body>
  ${body}
  <script id="dv-pkg-manifest" type="application/json">${safeJsonForScript(manifest)}</script>
  <script>${STANDALONE_RUNTIME_SCRIPT}</script>
</body>
</html>`;
}
