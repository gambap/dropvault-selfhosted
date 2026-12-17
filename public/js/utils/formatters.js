import { icons } from './icons.js';

export function formatSize(bytes) {
    if (bytes === undefined || bytes === null || isNaN(bytes)) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
    return (bytes / 1073741824).toFixed(2) + ' GB';
}

export function formatDate(dateString) {
    if (!dateString) return '—';
    try {
        // SQLite CURRENT_TIMESTAMP is UTC but has no zone marker
        // ("YYYY-MM-DD HH:MM:SS"); without this it'd be parsed as local time.
        const str = String(dateString);
        const d = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(str) ? str.replace(' ', 'T') + 'Z' : str);
        if (isNaN(d.getTime())) return dateString;
        
        const now = new Date();
        const diffMs = now - d;
        if (diffMs < -60000) {
            // Future timestamp (e.g. temp file expiry)
            const aheadMin = Math.round(-diffMs / 60000);
            if (aheadMin < 60) return `in ${aheadMin}m`;
            const aheadHour = Math.round(aheadMin / 60);
            if (aheadHour < 24) return `in ${aheadHour}h`;
            const aheadDay = Math.round(aheadHour / 24);
            if (aheadDay < 7) return `in ${aheadDay}d`;
            return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
        }
        const diffSec = Math.floor(diffMs / 1000);
        const diffMin = Math.floor(diffSec / 60);
        const diffHour = Math.floor(diffMin / 60);
        const diffDay = Math.floor(diffHour / 24);

        if (diffDay === 0) {
            if (diffMin < 1) return 'Just now';
            if (diffMin < 60) return `${diffMin}m ago`;
            return `${diffHour}h ago`;
        }
        if (diffDay === 1) return 'Yesterday';
        if (diffDay < 7) return `${diffDay}d ago`;

        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
    } catch {
        return dateString;
    }
}

export function getFileTypeInfo(name) {
    const ext = (name || '').split('.').pop().toLowerCase();
    const map = {
        // PDF
        pdf:  { iconSvg: icons.filePdf, type: 'PDF Document', colorClass: 'file-badge-pdf' },
        // Documents
        doc:  { iconSvg: icons.fileDoc, type: 'Word Document', colorClass: 'file-badge-doc' },
        docx: { iconSvg: icons.fileDoc, type: 'Word Document', colorClass: 'file-badge-doc' },
        txt:  { iconSvg: icons.fileDoc, type: 'Plain Text', colorClass: 'file-badge-doc' },
        md:   { iconSvg: icons.fileDoc, type: 'Markdown Note', colorClass: 'file-badge-doc' },
        log:  { iconSvg: icons.fileDoc, type: 'Log File', colorClass: 'file-badge-doc' },
        // Spreadsheets
        xls:  { iconSvg: icons.fileSheet, type: 'Excel Sheet', colorClass: 'file-badge-sheet' },
        xlsx: { iconSvg: icons.fileSheet, type: 'Excel Sheet', colorClass: 'file-badge-sheet' },
        csv:  { iconSvg: icons.fileSheet, type: 'CSV Data', colorClass: 'file-badge-sheet' },
        // Archives
        zip:  { iconSvg: icons.fileArchive, type: 'ZIP Archive', colorClass: 'file-badge-archive' },
        rar:  { iconSvg: icons.fileArchive, type: 'RAR Archive', colorClass: 'file-badge-archive' },
        '7z': { iconSvg: icons.fileArchive, type: '7Z Archive', colorClass: 'file-badge-archive' },
        tar:  { iconSvg: icons.fileArchive, type: 'TAR Archive', colorClass: 'file-badge-archive' },
        gz:   { iconSvg: icons.fileArchive, type: 'GZ Archive', colorClass: 'file-badge-archive' },
        // Images
        png:  { iconSvg: icons.fileImage, type: 'PNG Image', colorClass: 'file-badge-image' },
        jpg:  { iconSvg: icons.fileImage, type: 'JPEG Image', colorClass: 'file-badge-image' },
        jpeg: { iconSvg: icons.fileImage, type: 'JPEG Image', colorClass: 'file-badge-image' },
        gif:  { iconSvg: icons.fileImage, type: 'GIF Animation', colorClass: 'file-badge-image' },
        svg:  { iconSvg: icons.fileImage, type: 'Vector Graphic', colorClass: 'file-badge-image' },
        webp: { iconSvg: icons.fileImage, type: 'WebP Image', colorClass: 'file-badge-image' },
        // Media
        mp4:  { iconSvg: icons.fileVideo, type: 'MP4 Video', colorClass: 'file-badge-video' },
        mkv:  { iconSvg: icons.fileVideo, type: 'MKV Video', colorClass: 'file-badge-video' },
        mov:  { iconSvg: icons.fileVideo, type: 'QuickTime Movie', colorClass: 'file-badge-video' },
        mp3:  { iconSvg: icons.fileAudio, type: 'Audio Track', colorClass: 'file-badge-audio' },
        wav:  { iconSvg: icons.fileAudio, type: 'WAV Audio', colorClass: 'file-badge-audio' },
        // Code
        js:   { iconSvg: icons.fileCode, type: 'JavaScript', colorClass: 'file-badge-code' },
        ts:   { iconSvg: icons.fileCode, type: 'TypeScript', colorClass: 'file-badge-code' },
        json: { iconSvg: icons.fileCode, type: 'JSON Config', colorClass: 'file-badge-code' },
        html: { iconSvg: icons.fileCode, type: 'HTML Page', colorClass: 'file-badge-code' },
        css:  { iconSvg: icons.fileCode, type: 'CSS Stylesheet', colorClass: 'file-badge-code' },
        py:   { iconSvg: icons.fileCode, type: 'Python Script', colorClass: 'file-badge-code' },
        sh:   { iconSvg: icons.fileCode, type: 'Shell Script', colorClass: 'file-badge-code' },
        ps1:  { iconSvg: icons.fileCode, type: 'PowerShell Script', colorClass: 'file-badge-code' },
        exe:  { iconSvg: icons.fileDefault, type: 'Executable', colorClass: 'file-badge-exec' },
        msi:  { iconSvg: icons.fileDefault, type: 'Installer Package', colorClass: 'file-badge-exec' }
    };
    return map[ext] || { 
        iconSvg: icons.fileDefault, 
        type: (ext ? ext.toUpperCase() + ' File' : 'Document'), 
        colorClass: 'file-badge-default' 
    };
}

export function isPdfFile(file) {
    if (!file) return false;
    const mime = String(file.mime_type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    return mime === 'application/pdf' || name.endsWith('.pdf');
}

export function isHtmlFile(file) {
    if (!file) return false;
    const mime = String(file.mime_type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    return mime === 'text/html' || name.endsWith('.html') || name.endsWith('.htm');
}

export function isViewableInlineFile(file) {
    return isPdfFile(file) || isHtmlFile(file);
}
