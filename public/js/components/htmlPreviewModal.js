import { icons } from '../utils/icons.js';
import { formatSize } from '../utils/formatters.js';
import { extractManifestFromHtml, verifyAndExtractPackage } from '../utils/packagerCrypto.js';
import { escapeHtml } from '../utils/packagerTemplate.js';

export function triggerLocalHtmlDownload(filename, html) {
    const outName = /\.html?$/i.test(filename) ? filename : `${filename}.html`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function bytesEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

function renderCheckRow(label, ok, detail) {
    const cls = ok === null ? 'pending' : (ok ? 'pass' : 'fail');
    const mark = ok === null ? '•' : (ok ? '✓' : '✕');
    return `
        <div class="pkg-test-row ${cls}">
            <span class="pkg-test-mark">${mark}</span>
            <div class="pkg-test-copy">
                <div class="pkg-test-label">${escapeHtml(label)}</div>
                <div class="pkg-test-detail">${escapeHtml(detail)}</div>
            </div>
        </div>
    `;
}

export function openHtmlPreviewModal(
    { html, filename, sourceBytes = null, defaultPassword = '', onBack = null },
    { showModal, hideModal, showToast }
) {
    let manifest = null;
    let parseError = '';
    try {
        manifest = extractManifestFromHtml(html);
    } catch (err) {
        parseError = err.message || 'Invalid HTML package';
    }

    const isEncrypted = Boolean(manifest?.encrypted);
    const displayName = filename || manifest?.filename || 'package.html';

    showModal(`
        <div class="html-preview-wide">
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.eye}</div>
                    <div>
                        <h3 class="modal-title">Preview &amp; Test Package</h3>
                        <p class="modal-subtitle">${escapeHtml(displayName)} · ${formatSize(new Blob([html]).size)} standalone HTML</p>
                    </div>
                </div>
                <button type="button" class="modal-close-trigger" id="pkg-preview-close" aria-label="Close">${icons.x}</button>
            </div>

            <div class="pkg-preview-grid">
                <div class="pkg-preview-pane">
                    <div class="pkg-pane-label">Sandboxed Live Preview</div>
                    <iframe id="pkg-preview-iframe" class="pkg-preview-iframe" sandbox="allow-scripts allow-downloads" title="HTML Package Preview"></iframe>
                </div>

                <div class="pkg-test-pane">
                    <div class="pkg-pane-label">Offline Extraction &amp; Integrity Self-Test</div>
                    ${isEncrypted ? `
                        <div class="input-field-group mb-3">
                            <label class="field-label" for="pkg-test-password">Package Decryption Password</label>
                            <input type="password" id="pkg-test-password" class="form-input form-input-sm" placeholder="Enter password to test extraction..." value="${escapeHtml(defaultPassword)}">
                        </div>
                    ` : ''}
                    <button type="button" id="run-pkg-test-btn" class="btn btn-primary" style="width:100%; justify-content:center;">
                        ${icons.shieldCheck} <span>Run Package Self-Test</span>
                    </button>
                    <div id="pkg-test-results" class="pkg-test-results mt-3">
                        ${parseError
                            ? renderCheckRow('Manifest Check', false, parseError)
                            : renderCheckRow('Ready to Test', null, 'Click "Run Package Self-Test" to verify decryption, SHA-256, and Blob reconstruction.')}
                    </div>
                </div>
            </div>

            <div class="modal-footer-actions flex items-center justify-between gap-2 mt-4">
                <div>
                    ${onBack ? `<button type="button" id="pkg-preview-back" class="btn btn-ghost">${icons.chevronLeft} <span>Back to Editor</span></button>` : ''}
                </div>
                <div class="flex items-center gap-2">
                    <button type="button" id="pkg-copy-html-btn" class="btn btn-secondary">${icons.copy} <span>Copy Raw HTML</span></button>
                    <button type="button" id="pkg-export-html-btn" class="btn btn-primary">${icons.download} <span>Download .html</span></button>
                </div>
            </div>
        </div>
    `);

    const iframe = document.getElementById('pkg-preview-iframe');
    if (iframe) iframe.srcdoc = html;

    document.getElementById('pkg-preview-close')?.addEventListener('click', hideModal);
    document.getElementById('pkg-preview-back')?.addEventListener('click', () => {
        if (onBack) onBack();
    });

    document.getElementById('pkg-copy-html-btn')?.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(html);
            showToast('Standalone HTML copied to clipboard');
        } catch {
            showToast('Failed to copy HTML', 'error');
        }
    });

    document.getElementById('pkg-export-html-btn')?.addEventListener('click', () => {
        triggerLocalHtmlDownload(displayName, html);
        showToast('Standalone HTML downloaded');
    });

    const runSelfTest = async () => {
        const resultsEl = document.getElementById('pkg-test-results');
        if (!resultsEl || !manifest) return;
        const rows = [];
        const hasSafeMeta = Boolean(manifest.filename && manifest.sha256 && typeof manifest.payloadB64 === 'string');
        rows.push(renderCheckRow(
            'Manifest & Metadata',
            hasSafeMeta,
            `${manifest.filename} (${manifest.mimeType || 'application/octet-stream'}, ${formatSize(manifest.size)})`
        ));

        const pwd = document.getElementById('pkg-test-password')?.value || '';
        try {
            const extracted = await verifyAndExtractPackage(manifest, pwd);
            rows.push(renderCheckRow(
                manifest.encrypted ? 'AES-256-GCM Decryption' : 'Base64 Payload Decode',
                true,
                manifest.encrypted ? 'Decrypted cleanly with PBKDF2 + AES-GCM' : 'Decoded Base64 payload cleanly'
            ));
            rows.push(renderCheckRow(
                'SHA-256 Integrity Check',
                true,
                `Digest matched: ${extracted.sha256.slice(0, 16)}…`
            ));

            const exactMatch = sourceBytes ? bytesEqual(extracted.bytes, sourceBytes) : extracted.bytes.length === Number(manifest.size);
            const blob = new Blob([extracted.bytes], { type: extracted.mimeType });
            const url = URL.createObjectURL(blob);
            URL.revokeObjectURL(url);
            rows.push(renderCheckRow(
                'Binary Fidelity & Blob URL',
                exactMatch,
                sourceBytes
                    ? (exactMatch ? `Byte-for-byte match (${extracted.bytes.length} bytes)` : 'Byte mismatch against source!')
                    : `Reconstructed ${extracted.bytes.length} bytes via Blob + URL.createObjectURL`
            ));
            if (exactMatch) showToast('Package self-test passed');
        } catch (err) {
            rows.push(renderCheckRow('Extraction & Verification', false, err.message || 'Verification failed'));
            showToast(err.message || 'Self-test failed', 'error');
        }
        resultsEl.innerHTML = rows.join('');
    };

    document.getElementById('run-pkg-test-btn')?.addEventListener('click', runSelfTest);
}
