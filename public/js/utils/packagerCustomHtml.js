/**
 * Embeds a self-contained file package into a user-supplied HTML document
 * with a clearly visible, non-hidden attachment panel and download button.
 */

import { escapeHtml, safeJsonForScript } from './packagerText.js';

const PLACEHOLDER_RE = /<!--\s*DV_DOWNLOAD_WIDGET\s*-->|\{\{\s*DV_DOWNLOAD\s*\}\}/i;

const CUSTOM_WIDGET_CSS = `
#dv-pkg-widget{all:initial;box-sizing:border-box;display:block;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#111827;margin:28px auto;padding:0 16px;max-width:680px;width:100%;position:relative;z-index:2147483000}
#dv-pkg-widget *,#dv-pkg-widget *::before,#dv-pkg-widget *::after{box-sizing:border-box}
#dv-pkg-widget .dv-pkg-card{background:#ffffff;border:1px solid #d1d5db;border-radius:14px;box-shadow:0 12px 30px rgba(15,23,42,.12);padding:20px 22px;display:flex;flex-direction:column;gap:14px}
#dv-pkg-widget .dv-pkg-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
#dv-pkg-widget .dv-pkg-badge{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:#1d4ed8;background:#eff6ff;border:1px solid #bfdbfe;border-radius:999px;padding:4px 10px}
#dv-pkg-widget .dv-pkg-title{margin:6px 0 0;font-size:18px;font-weight:700;line-height:1.3;color:#0f172a;word-break:break-word}
#dv-pkg-widget .dv-pkg-desc{margin:0;font-size:14px;line-height:1.5;color:#475569;white-space:pre-wrap;word-break:break-word}
#dv-pkg-widget .dv-pkg-svg{display:flex;align-items:center;justify-content:center;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px}
#dv-pkg-widget .dv-pkg-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;font-size:13px}
#dv-pkg-widget .dv-pkg-meta-item{min-width:0}
#dv-pkg-widget .dv-pkg-meta-label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#64748b;margin-bottom:2px}
#dv-pkg-widget .dv-pkg-meta-val{display:block;color:#0f172a;font-weight:600;word-break:break-all}
#dv-pkg-widget .dv-pkg-meta-sha{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;font-weight:500}
#dv-pkg-widget .dv-pkg-pwd-box{display:flex;flex-direction:column;gap:6px}
#dv-pkg-widget .dv-pkg-pwd-box label{font-size:13px;font-weight:600;color:#1e293b}
#dv-pkg-widget .dv-pkg-pwd-row{display:flex;gap:8px;align-items:stretch}
#dv-pkg-widget #pkg-password{flex:1;min-width:0;font:inherit;font-size:16px;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;background:#ffffff;color:#0f172a}
#dv-pkg-widget #pkg-password:focus{outline:2px solid #2563eb;outline-offset:1px;border-color:#2563eb}
#dv-pkg-widget .dv-pkg-toggle-btn{font:inherit;font-size:13px;font-weight:600;padding:0 14px;border:1px solid #cbd5e1;border-radius:10px;background:#f1f5f9;color:#1e293b;cursor:pointer;min-height:44px}
#dv-pkg-widget .dv-pkg-toggle-btn:hover{background:#e2e8f0}
#dv-pkg-widget #pkg-download-btn{font:inherit;font-size:15px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:46px;padding:11px 18px;border:none;border-radius:10px;background:#2563eb;color:#ffffff;cursor:pointer;transition:background .15s ease}
#dv-pkg-widget #pkg-download-btn:hover{background:#1d4ed8}
#dv-pkg-widget #pkg-download-btn:disabled{opacity:.6;cursor:wait}
#dv-pkg-widget #pkg-status{min-height:18px;font-size:13px;font-weight:500;color:#475569;word-break:break-word}
#dv-pkg-widget #pkg-status[data-kind="ok"]{color:#15803d}
#dv-pkg-widget #pkg-status[data-kind="error"]{color:#b91c1c}
`;

function buildVisibleWidgetMarkup({
    pageTitle,
    description,
    safeFilename,
    safeMime,
    sizeLabel,
    sha256,
    isEncrypted,
    buttonText,
    svgSection,
}) {
    const descHtml = description ? `<p class="dv-pkg-desc">${escapeHtml(description)}</p>` : '';
    const svgHtml = svgSection ? `<div class="dv-pkg-svg">${svgSection}</div>` : '';
    const pwdHtml = isEncrypted ? `
      <div class="dv-pkg-pwd-box" id="pkg-password-section">
        <label for="pkg-password">Decryption Password</label>
        <div class="dv-pkg-pwd-row">
          <input type="password" id="pkg-password" placeholder="Enter password to unlock file..." autocomplete="off">
          <button type="button" class="dv-pkg-toggle-btn" id="pkg-pwd-toggle" data-show-label="Show" data-hide-label="Hide">Show</button>
        </div>
      </div>` : '';

    return `
<section id="dv-pkg-widget" aria-label="Attached File Download">
  <div class="dv-pkg-card">
    <div class="dv-pkg-head">
      <div>
        <span class="dv-pkg-badge">${isEncrypted ? 'Encrypted Attachment · AES-256-GCM' : 'Attached File · SHA-256 Verified'}</span>
        <h2 class="dv-pkg-title" id="pkg-title">${escapeHtml(pageTitle)}</h2>
      </div>
    </div>
    ${descHtml}
    ${svgHtml}
    <div class="dv-pkg-meta">
      <div class="dv-pkg-meta-item">
        <span class="dv-pkg-meta-label">File Name</span>
        <span class="dv-pkg-meta-val" id="pkg-meta-name">${escapeHtml(safeFilename)}</span>
      </div>
      <div class="dv-pkg-meta-item">
        <span class="dv-pkg-meta-label">File Size</span>
        <span class="dv-pkg-meta-val">${escapeHtml(sizeLabel)}</span>
      </div>
      <div class="dv-pkg-meta-item">
        <span class="dv-pkg-meta-label">MIME Type</span>
        <span class="dv-pkg-meta-val" id="pkg-meta-mime">${escapeHtml(safeMime)}</span>
      </div>
      <div class="dv-pkg-meta-item" style="grid-column:1/-1;">
        <span class="dv-pkg-meta-label">SHA-256</span>
        <span class="dv-pkg-meta-val dv-pkg-meta-sha">${escapeHtml(sha256)}</span>
      </div>
    </div>
    ${pwdHtml}
    <button type="button" id="pkg-download-btn">${escapeHtml(buttonText)}</button>
    <div id="pkg-status" role="status" aria-live="polite"></div>
  </div>
</section>`;
}

export function buildCustomPackageHtml({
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
    runtimeScript,
}) {
    const widgetMarkup = buildVisibleWidgetMarkup({
        pageTitle,
        description,
        safeFilename,
        safeMime,
        sizeLabel,
        sha256,
        isEncrypted,
        buttonText,
        svgSection,
    });
    const styleTag = `<style id="dv-pkg-widget-style">${CUSTOM_WIDGET_CSS}</style>`;
    const scriptsMarkup = `\n<script id="dv-pkg-manifest" type="application/json">${safeJsonForScript(manifest)}</script>\n<script>${runtimeScript}</script>\n`;

    let doc = String(customHtml || '').trim();
    const hasHtmlTag = /<html[\s>]/i.test(doc);
    const hasBodyTag = /<body[\s>]/i.test(doc);

    // Wrap bare HTML fragments into a complete standalone HTML document.
    if (!hasHtmlTag && !hasBodyTag) {
        const bodyContent = PLACEHOLDER_RE.test(doc)
            ? doc.replace(PLACEHOLDER_RE, () => widgetMarkup)
            : `${doc}\n${widgetMarkup}`;
        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="referrer" content="no-referrer">
  <title>${escapeHtml(pageTitle)}</title>
  ${styleTag}
</head>
<body>
${bodyContent}
${scriptsMarkup}
</body>
</html>`;
    }

    // Inject widget CSS into <head> if present, else before </body|html> or at start.
    if (/<\/head>/i.test(doc)) {
        doc = doc.replace(/<\/head>/i, () => `${styleTag}\n</head>`);
    } else if (/<body[^>]*>/i.test(doc)) {
        doc = doc.replace(/<body[^>]*>/i, (match) => `${match}\n${styleTag}`);
    } else {
        doc = `${styleTag}\n${doc}`;
    }

    // Inject visible download widget at placeholder or before </body>.
    if (PLACEHOLDER_RE.test(doc)) {
        doc = doc.replace(PLACEHOLDER_RE, () => widgetMarkup);
    } else if (/<\/body>/i.test(doc)) {
        doc = doc.replace(/<\/body>/i, () => `${widgetMarkup}\n</body>`);
    } else if (/<\/html>/i.test(doc)) {
        doc = doc.replace(/<\/html>/i, () => `${widgetMarkup}\n</html>`);
    } else {
        doc = `${doc}\n${widgetMarkup}`;
    }

    // Inject manifest + runtime scripts before </body> (or </html> / end).
    if (/<\/body>/i.test(doc)) {
        doc = doc.replace(/<\/body>/i, () => `${scriptsMarkup}</body>`);
    } else if (/<\/html>/i.test(doc)) {
        doc = doc.replace(/<\/html>/i, () => `${scriptsMarkup}</html>`);
    } else {
        doc = `${doc}${scriptsMarkup}`;
    }

    return doc;
}
