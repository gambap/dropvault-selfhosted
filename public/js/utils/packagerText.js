export function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[ch]));
}

export function sanitizeDownloadName(name) {
    const clean = String(name || '')
        .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
        .replace(/^\.+/, '')
        .trim();
    return clean || 'package.bin';
}

export function getFileExtension(name) {
    const base = String(name || '').trim();
    const dot = base.lastIndexOf('.');
    if (dot <= 0 || dot === base.length - 1) return 'BIN';
    return base.slice(dot + 1).toUpperCase().slice(0, 12);
}

export function formatByteLabel(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1073741824) return `${(n / 1048576).toFixed(2)} MB`;
    return `${(n / 1073741824).toFixed(2)} GB`;
}

export function safeJsonForScript(obj) {
    return JSON.stringify(obj)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}
