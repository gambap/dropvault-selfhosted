import { loadVaultFileBytes } from './vaultFileLoader.js';
import { isHtmlFile } from './formatters.js';

export async function openPdfViewer(file, api, showToast) {
    if (!file) return;

    if (!file.is_encrypted) {
        window.open(`/api/files/${encodeURIComponent(file.id)}/view`, '_blank');
        return;
    }

    const htmlFile = isHtmlFile(file);
    const kindLabel = htmlFile ? 'HTML' : 'PDF';
    const pwd = prompt(`Enter password to decrypt and view ${kindLabel}:`);
    if (!pwd) return;

    const tab = window.open('', '_blank');
    if (tab && tab.document?.body) {
        tab.document.body.textContent = `Decrypting ${kindLabel}...`;
    }

    try {
        const bytes = await loadVaultFileBytes(api, file, pwd);
        const blob = new Blob([bytes], { type: htmlFile ? 'text/html;charset=utf-8' : 'application/pdf' });
        const url = URL.createObjectURL(blob);
        if (tab) tab.location.replace(url);
        else window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
        if (tab) tab.close();
        showToast(err.message || `Failed to decrypt ${kindLabel}`, 'error');
    }
}
