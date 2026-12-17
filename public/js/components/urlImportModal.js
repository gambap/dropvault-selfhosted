import { icons } from '../utils/icons.js';
import { formatSize } from '../utils/formatters.js';
import { escapeHtml } from '../utils/packagerTemplate.js';
import { bindModalBackdropClose } from './ui.js';

function isGitHubReleasePageUrl(raw) {
    try {
        const u = new URL(raw.trim());
        const host = u.hostname.toLowerCase();
        if (host !== 'github.com' && host !== 'www.github.com') return false;
        return /^\/[^/]+\/[^/]+\/releases(?:\/latest|\/tag\/[^/]+)?\/?$/.test(u.pathname);
    } catch {
        return false;
    }
}

function isGitHubBlobUrl(raw) {
    try {
        const u = new URL(raw.trim());
        const host = u.hostname.toLowerCase();
        if (host !== 'github.com' && host !== 'www.github.com') return false;
        return /^\/[^/]+\/[^/]+\/blob\/[^/]+\/.+$/.test(u.pathname);
    } catch {
        return false;
    }
}

function guessFilenameFromUrl(raw) {
    try {
        const u = new URL(raw.trim());
        const parts = u.pathname.split('/').filter(Boolean);
        if (!parts.length) return '';
        return decodeURIComponent(parts[parts.length - 1]).slice(0, 120);
    } catch {
        return '';
    }
}

export function openUrlImportModal(
    { api, allFoldersCache = [], currentFolderId = null, onImported = () => {} },
    { showModal, hideModal, showToast }
) {
    let activeAbort = null;
    let inspectAbort = null;
    let inspectTimer = null;
    let importing = false;

    const folderOptions = (allFoldersCache || [])
        .map(f => `<option value="${escapeHtml(f.id)}" ${currentFolderId === f.id ? 'selected' : ''}>${escapeHtml(f.name)}</option>`)
        .join('');

    showModal(`
        <div class="url-import-modal">
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.cloudDownload}</div>
                    <div>
                        <h3 class="modal-title">Import from URL</h3>
                        <p class="modal-subtitle">Download a file directly into DropVault — no local download needed</p>
                    </div>
                </div>
                <button type="button" class="modal-close-trigger" id="url-import-close" aria-label="Close">
                    ${icons.x}
                </button>
            </div>

            <form id="url-import-form" class="modal-form-body flex-col gap-3" novalidate>
                <div class="input-field-group">
                    <label class="field-label" for="url-import-input">Download Link</label>
                    <input
                        type="url"
                        id="url-import-input"
                        class="form-input"
                        placeholder="https://github.com/owner/repo/releases/download/v1.0/tool.zip"
                        autocomplete="off"
                        spellcheck="false"
                        required
                    >
                    <div class="modal-hint mt-1" id="url-import-hint">
                        Works with direct file links, GitHub release URLs, and GitHub file links.
                    </div>
                </div>

                <div id="url-import-notice" class="url-import-notice hidden"></div>
                <div id="url-import-assets" class="url-import-assets hidden"></div>

                <div class="url-import-row">
                    <div class="input-field-group">
                        <label class="field-label" for="url-import-filename">File Name <span class="field-label-optional">(optional)</span></label>
                        <input
                            type="text"
                            id="url-import-filename"
                            class="form-input"
                            placeholder="Auto-detect from link"
                            autocomplete="off"
                        >
                    </div>

                    <div class="input-field-group">
                        <label class="field-label" for="url-import-folder">Destination Folder</label>
                        <div class="select-wrapper">
                            <select id="url-import-folder" class="select-pill" style="width: 100%;">
                                <option value="" ${!currentFolderId ? 'selected' : ''}>— Root Directory —</option>
                                ${folderOptions}
                            </select>
                        </div>
                    </div>
                </div>

                <div id="url-import-progress-box" class="url-import-progress-box hidden">
                    <div class="flex items-center justify-between gap-2 mb-1">
                        <span id="url-import-stage" class="url-import-stage">Connecting...</span>
                        <span id="url-import-metrics" class="url-import-metrics"></span>
                    </div>
                    <div class="upload-progress-bg">
                        <div id="url-import-progress-bar" class="upload-progress-bar"></div>
                    </div>
                </div>

                <div id="url-import-error" class="url-import-error hidden" role="alert"></div>

                <div class="modal-footer-actions flex items-center justify-end gap-2 mt-2">
                    <button type="button" id="url-import-cancel" class="btn btn-ghost">Cancel</button>
                    <button type="submit" id="url-import-submit" class="btn btn-primary">
                        ${icons.cloudDownload}
                        <span>Import File</span>
                    </button>
                </div>
            </form>
        </div>
    `);

    const modalContainer = document.getElementById('modal-container');
    const form = document.getElementById('url-import-form');
    const urlInput = document.getElementById('url-import-input');
    const filenameInput = document.getElementById('url-import-filename');
    const folderSelect = document.getElementById('url-import-folder');
    const noticeEl = document.getElementById('url-import-notice');
    const assetsEl = document.getElementById('url-import-assets');
    const progressBox = document.getElementById('url-import-progress-box');
    const stageEl = document.getElementById('url-import-stage');
    const metricsEl = document.getElementById('url-import-metrics');
    const progressBar = document.getElementById('url-import-progress-bar');
    const errorEl = document.getElementById('url-import-error');
    const closeBtn = document.getElementById('url-import-close');
    const cancelBtn = document.getElementById('url-import-cancel');
    const submitBtn = document.getElementById('url-import-submit');

    const cleanup = () => {
        clearTimeout(inspectTimer);
        if (inspectAbort) { inspectAbort.abort(); inspectAbort = null; }
        if (activeAbort) { activeAbort.abort(); activeAbort = null; }
    };

    const closeModal = () => {
        cleanup();
        hideModal();
    };

    // Guard accidental backdrop click while an active transfer is running.
    bindModalBackdropClose(modalContainer, () => {
        if (!importing) closeModal();
    });

    closeBtn.addEventListener('click', closeModal);
    cancelBtn.addEventListener('click', () => {
        if (importing && activeAbort) {
            activeAbort.abort();
            return;
        }
        closeModal();
    });

    const showError = (msg) => {
        errorEl.textContent = msg;
        errorEl.classList.remove('hidden');
    };

    const clearError = () => {
        errorEl.textContent = '';
        errorEl.classList.add('hidden');
    };

    const showNotice = (msg) => {
        noticeEl.textContent = msg;
        noticeEl.classList.remove('hidden');
    };

    const clearNotice = () => {
        noticeEl.textContent = '';
        noticeEl.classList.add('hidden');
    };

    const hideAssets = () => {
        assetsEl.innerHTML = '';
        assetsEl.classList.add('hidden');
    };

    const renderReleaseAssets = (release) => {
        if (!release.assets || release.assets.length === 0) {
            assetsEl.innerHTML = `
                <div class="url-import-assets-header">
                    <span>${escapeHtml(release.repo)} · ${escapeHtml(release.tag)}</span>
                </div>
                <div class="url-import-assets-empty">No downloadable assets attached to this release.</div>
            `;
            assetsEl.classList.remove('hidden');
            return;
        }

        assetsEl.innerHTML = `
            <div class="url-import-assets-header">
                <span>${escapeHtml(release.repo)} · ${escapeHtml(release.tag)}</span>
                <span>Select an asset (${release.assets.length})</span>
            </div>
            <div class="url-import-assets-list">
                ${release.assets.map((asset, idx) => `
                    <button type="button" class="url-import-asset-row" data-idx="${idx}">
                        <span class="url-import-asset-name" title="${escapeHtml(asset.name)}">${escapeHtml(asset.name)}</span>
                        <span class="url-import-asset-size">${formatSize(asset.size)}</span>
                    </button>
                `).join('')}
            </div>
        `;
        assetsEl.classList.remove('hidden');

        assetsEl.querySelectorAll('.url-import-asset-row').forEach(btn => {
            btn.addEventListener('click', () => {
                const asset = release.assets[Number(btn.dataset.idx)];
                if (!asset) return;
                urlInput.value = asset.download_url;
                filenameInput.placeholder = asset.name;
                clearError();
                hideAssets();
                showNotice(`Selected release asset: ${asset.name} (${formatSize(asset.size)})`);
                submitBtn.focus();
            });
        });
    };

    const inspectGitHubRelease = async (rawUrl) => {
        if (inspectAbort) inspectAbort.abort();
        inspectAbort = new AbortController();
        const myAbort = inspectAbort;

        assetsEl.innerHTML = `<div class="url-import-assets-loading">Loading GitHub release assets...</div>`;
        assetsEl.classList.remove('hidden');
        clearError();

        try {
            const info = await api.inspectImportUrl(rawUrl, myAbort.signal);
            if (myAbort.signal.aborted) return;
            if (info.kind === 'github_release') {
                renderReleaseAssets(info);
            } else {
                hideAssets();
            }
        } catch (err) {
            if (myAbort.signal.aborted || err.name === 'AbortError') return;
            hideAssets();
            showError(err.message || 'Failed to inspect GitHub release');
        }
    };

    const handleUrlChange = () => {
        clearError();
        clearTimeout(inspectTimer);
        if (inspectAbort) { inspectAbort.abort(); inspectAbort = null; }

        const val = urlInput.value.trim();
        if (!val) {
            clearNotice();
            hideAssets();
            filenameInput.placeholder = 'Auto-detect from link';
            return;
        }

        if (isGitHubReleasePageUrl(val)) {
            clearNotice();
            filenameInput.placeholder = 'Select an asset below';
            inspectTimer = setTimeout(() => inspectGitHubRelease(val), 350);
            return;
        }

        hideAssets();
        const guessed = guessFilenameFromUrl(val);
        filenameInput.placeholder = guessed ? `Auto: ${guessed}` : 'Auto-detect from link';

        if (isGitHubBlobUrl(val)) {
            showNotice('GitHub file link detected — will download the raw file automatically.');
        } else {
            clearNotice();
        }
    };

    urlInput.addEventListener('input', handleUrlChange);

    const setBusy = (busy) => {
        importing = busy;
        urlInput.disabled = busy;
        filenameInput.disabled = busy;
        folderSelect.disabled = busy;
        submitBtn.disabled = busy;
        closeBtn.disabled = busy;
        cancelBtn.textContent = busy ? 'Abort' : 'Cancel';
        submitBtn.querySelector('span').textContent = busy ? 'Importing...' : 'Import File';
    };

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (importing) return;

        const rawUrl = urlInput.value.trim();
        if (!rawUrl) {
            showError('Please enter a download link.');
            urlInput.focus();
            return;
        }

        // If user hit Enter on a GitHub release page, load its assets instead of failing.
        if (isGitHubReleasePageUrl(rawUrl)) {
            clearTimeout(inspectTimer);
            await inspectGitHubRelease(rawUrl);
            showNotice('Pick a release asset above to start downloading.');
            return;
        }

        clearError();
        setBusy(true);
        progressBox.classList.remove('hidden');
        stageEl.textContent = 'Connecting...';
        metricsEl.textContent = '';
        progressBar.classList.add('indeterminate');
        progressBar.style.width = '35%';

        activeAbort = new AbortController();
        let activeName = filenameInput.value.trim() || guessFilenameFromUrl(rawUrl) || 'file';

        try {
            const imported = await api.importFileFromUrl({
                url: rawUrl,
                filename: filenameInput.value.trim(),
                folderId: folderSelect.value || null,
                signal: activeAbort.signal,
                onEvent: (ev) => {
                    if (ev.type === 'status') {
                        if (ev.stage === 'connecting') stageEl.textContent = 'Connecting to remote host...';
                        else if (ev.stage === 'downloading') stageEl.textContent = `Downloading ${activeName}...`;
                        else if (ev.stage === 'saving') {
                            stageEl.textContent = 'Finalizing in vault...';
                            progressBar.classList.remove('indeterminate');
                            progressBar.style.width = '100%';
                        }
                    } else if (ev.type === 'meta') {
                        activeName = ev.filename || activeName;
                        stageEl.textContent = `Downloading ${activeName}...`;
                        if (ev.size != null && ev.size > 0) {
                            progressBar.classList.remove('indeterminate');
                            progressBar.style.width = '0%';
                            metricsEl.textContent = `0 B / ${formatSize(ev.size)}`;
                        }
                    } else if (ev.type === 'progress') {
                        if (ev.total != null && ev.total > 0) {
                            const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
                            progressBar.classList.remove('indeterminate');
                            progressBar.style.width = `${pct}%`;
                            metricsEl.textContent = `${pct}% · ${formatSize(ev.loaded)} / ${formatSize(ev.total)}`;
                        } else {
                            progressBar.classList.add('indeterminate');
                            metricsEl.textContent = `${formatSize(ev.loaded)} downloaded`;
                        }
                    }
                }
            });

            activeAbort = null;
            setBusy(false);
            hideModal();
            showToast(`Imported ${imported.name} (${formatSize(imported.size)})`);
            await onImported(imported);
        } catch (err) {
            const wasAborted = err?.name === 'AbortError' || activeAbort?.signal?.aborted;
            activeAbort = null;
            setBusy(false);
            progressBar.classList.remove('indeterminate');
            progressBox.classList.add('hidden');
            if (wasAborted) {
                showNotice('Import cancelled.');
            } else {
                showError(err?.message || 'Failed to import file from URL');
            }
        }
    });

    setTimeout(() => urlInput?.focus(), 0);
}
