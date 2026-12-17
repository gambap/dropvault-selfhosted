import { icons } from '../utils/icons.js';
import { escapeHtml } from '../utils/packagerTemplate.js';

function formatSyncToast(sync) {
    if (!sync) return 'GitHub repository saved';
    if (sync.skipped) return 'Tools are already up to date';
    const parts = [];
    if (sync.added) parts.push(`${sync.added} added`);
    if (sync.updated) parts.push(`${sync.updated} updated`);
    if (sync.removed) parts.push(`${sync.removed} removed`);
    if (parts.length === 0) return `Synced (${sync.total} tool${sync.total === 1 ? '' : 's'} up to date)`;
    return `Synced: ${parts.join(', ')}`;
}

async function copyText(text, label, showToast) {
    try {
        await navigator.clipboard.writeText(text);
        showToast(`${label} copied`);
    } catch {
        showToast(`Failed to copy ${label.toLowerCase()}`, 'error');
    }
}

export function openGitHubToolsModal(
    { api, source = null, onChanged = () => {} },
    { showModal, hideModal, showToast }
) {
    let current = source;
    let secretRevealed = false;
    let disconnectMode = false;

    const render = (bannerMsg = '') => {
        const isConnected = Boolean(current);
        const webhookUrl = current ? `${window.location.origin}${current.webhook_path}` : '';
        const tokenPlaceholder = current?.has_token
            ? `Saved PAT (${current.token_hint}) — leave blank to keep`
            : 'github_pat_... (Contents: Read-only)';

        showModal(`
            <div class="html-modal-wide gh-tools-modal">
                <div class="modal-header-row flex items-center justify-between mb-3">
                    <div class="flex items-center gap-2.5">
                        <div class="cli-modal-icon">${icons.github}</div>
                        <div>
                            <h3 class="modal-title">${isConnected ? 'GitHub Tools Repository' : 'Connect GitHub Repository'}</h3>
                            <p class="modal-subtitle">Sync standalone .html tools directly from a private or public GitHub repo</p>
                        </div>
                    </div>
                    <button type="button" class="modal-close-trigger" id="gh-modal-close" aria-label="Close">${icons.x}</button>
                </div>

                ${bannerMsg ? `<div class="gh-test-result success mb-3">${icons.check} <span>${escapeHtml(bannerMsg)}</span></div>` : ''}

                <div class="pkg-form-grid">
                    <div class="input-field-group" style="grid-column: 1 / -1;">
                        <label class="field-label" for="gh-repo-input">Repository</label>
                        <input type="text" id="gh-repo-input" class="form-input form-input-sm" value="${escapeHtml(current?.repo || '')}" placeholder="owner/my-private-tools or https://github.com/owner/repo" autocomplete="off">
                    </div>

                    <div class="input-field-group">
                        <label class="field-label" for="gh-branch-input">Branch</label>
                        <input type="text" id="gh-branch-input" class="form-input form-input-sm" value="${escapeHtml(current?.branch || 'main')}" placeholder="main" autocomplete="off">
                    </div>

                    <div class="input-field-group">
                        <label class="field-label" for="gh-path-input">Folder Path <span style="color:var(--text-muted);font-weight:400;">(optional)</span></label>
                        <input type="text" id="gh-path-input" class="form-input form-input-sm" value="${escapeHtml(current?.path_prefix || '')}" placeholder="Leave blank for entire repo, or e.g. tools" autocomplete="off">
                    </div>

                    <div class="input-field-group" style="grid-column: 1 / -1;">
                        <label class="field-label" for="gh-token-input">GitHub Personal Access Token (PAT)</label>
                        <input type="password" id="gh-token-input" class="form-input form-input-sm" value="" placeholder="${escapeHtml(tokenPlaceholder)}" autocomplete="new-password">
                        <div class="modal-hint mt-1">
                            Fine-grained PAT with <strong>Contents: Read-only</strong> on this repo. Stored write-only on the server and never sent back to the browser.
                        </div>
                    </div>
                </div>

                <div class="gh-options-row mt-3">
                    <label class="toggle-pill">
                        <input type="checkbox" id="gh-cron-toggle" ${current ? (current.auto_sync_cron ? 'checked' : '') : 'checked'}>
                        <span class="toggle-track"><span class="toggle-thumb"></span></span>
                        <span class="toggle-label"><span>Hourly cron sync</span></span>
                    </label>
                    <label class="toggle-pill">
                        <input type="checkbox" id="gh-prune-toggle" ${current ? (current.prune_deleted ? 'checked' : '') : 'checked'}>
                        <span class="toggle-track"><span class="toggle-thumb"></span></span>
                        <span class="toggle-label"><span>Remove deleted tools on sync</span></span>
                    </label>
                </div>

                <div class="flex items-center gap-2 mt-3">
                    <button type="button" id="gh-test-btn" class="btn btn-secondary btn-sm">${icons.shieldCheck} <span>Test Connection</span></button>
                    <span class="modal-hint" style="margin:0;">Subfolders become categories (e.g. <code>forensics/parser.html</code>). Optional <code>tools.json</code> supported.</span>
                </div>
                <div id="gh-test-status" class="mt-2"></div>

                ${isConnected ? `
                    <div class="gh-webhook-box mt-4">
                        <div class="flex items-center justify-between mb-2">
                            <strong style="font-size:0.84rem;color:var(--text-primary);">Auto-Update Webhook (Instant Sync on Push)</strong>
                            <button type="button" id="gh-rotate-secret-btn" class="btn btn-ghost btn-sm">${icons.refreshCw} <span>Rotate Secret</span></button>
                        </div>
                        <p class="modal-hint mb-2" style="margin-top:0;">
                            In GitHub: <strong>Settings → Webhooks → Add webhook</strong> · Content type: <code>application/json</code> · Events: <strong>Just the push event</strong>.
                        </p>
                        <div class="gh-copy-row mb-2">
                            <span class="gh-copy-label">Payload URL</span>
                            <input type="text" id="gh-webhook-url" class="form-input form-input-sm mono" value="${escapeHtml(webhookUrl)}" readonly>
                            <button type="button" id="gh-copy-url-btn" class="btn btn-secondary btn-sm">${icons.copy} <span>Copy</span></button>
                        </div>
                        <div class="gh-copy-row">
                            <span class="gh-copy-label">Secret</span>
                            <input type="${secretRevealed ? 'text' : 'password'}" id="gh-webhook-secret" class="form-input form-input-sm mono" value="${escapeHtml(current.webhook_secret || '')}" readonly>
                            <button type="button" id="gh-toggle-secret-btn" class="btn btn-ghost btn-sm" title="Show/Hide secret">${icons.eye}</button>
                            <button type="button" id="gh-copy-secret-btn" class="btn btn-secondary btn-sm">${icons.copy} <span>Copy</span></button>
                        </div>
                    </div>
                ` : ''}

                ${isConnected && disconnectMode ? `
                    <div class="gh-disconnect-confirm mt-3">
                        <div style="font-size:0.84rem;color:var(--text-primary);margin-bottom:0.5rem;">
                            Disconnect <strong>${escapeHtml(current.repo)}</strong>? Choose what to do with synced tools:
                        </div>
                        <div class="flex items-center gap-2 flex-wrap">
                            <button type="button" id="gh-disconnect-keep" class="btn btn-secondary btn-sm">Keep Tools Locally</button>
                            <button type="button" id="gh-disconnect-purge" class="btn btn-danger btn-sm">Disconnect &amp; Delete Synced Tools</button>
                            <button type="button" id="gh-disconnect-cancel" class="btn btn-ghost btn-sm">Cancel</button>
                        </div>
                    </div>
                ` : ''}

                <div class="modal-footer-actions flex items-center justify-between gap-2 mt-4">
                    <div>
                        ${isConnected && !disconnectMode ? `<button type="button" id="gh-disconnect-btn" class="btn btn-ghost btn-sm" style="color:var(--danger-color,#f87171);">${icons.trash2} <span>Disconnect</span></button>` : ''}
                    </div>
                    <div class="flex items-center gap-2">
                        <button type="button" id="gh-modal-cancel" class="btn btn-ghost">${bannerMsg ? 'Done' : 'Cancel'}</button>
                        <button type="button" id="gh-save-btn" class="btn btn-primary">${icons.check} <span>${isConnected ? 'Save & Sync' : 'Connect & Sync'}</span></button>
                    </div>
                </div>
            </div>
        `);

        const readForm = () => ({
            repo: document.getElementById('gh-repo-input').value.trim(),
            branch: document.getElementById('gh-branch-input').value.trim() || 'main',
            path_prefix: document.getElementById('gh-path-input').value.trim(),
            token: document.getElementById('gh-token-input').value.trim(),
            auto_sync_cron: document.getElementById('gh-cron-toggle').checked,
            prune_deleted: document.getElementById('gh-prune-toggle').checked,
        });

        document.getElementById('gh-modal-close')?.addEventListener('click', hideModal);
        document.getElementById('gh-modal-cancel')?.addEventListener('click', hideModal);

        document.getElementById('gh-test-btn')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            const statusEl = document.getElementById('gh-test-status');
            const payload = readForm();
            if (!payload.repo) {
                statusEl.innerHTML = `<div class="gh-test-result error">${icons.alertTriangle} <span>Enter a repository first (e.g. owner/repo)</span></div>`;
                return;
            }
            btn.disabled = true;
            btn.querySelector('span').textContent = 'Testing...';
            statusEl.innerHTML = '';
            try {
                const res = await api.testGitHubToolsSource({ ...payload, use_saved_token: true });
                const vis = res.is_private ? 'Private' : 'Public';
                const samples = res.sample_files?.length ? ` (${res.sample_files.slice(0, 3).join(', ')}${res.html_count > 3 ? ', ...' : ''})` : '';
                statusEl.innerHTML = `<div class="gh-test-result success">${icons.check} <span>${escapeHtml(vis)} repo verified · <strong>${escapeHtml(res.repo)}</strong>@${escapeHtml(res.branch)} · ${res.html_count} HTML tool${res.html_count === 1 ? '' : 's'} found${escapeHtml(samples)}</span></div>`;
            } catch (err) {
                statusEl.innerHTML = `<div class="gh-test-result error">${icons.alertTriangle} <span>${escapeHtml(err.message || 'Connection failed')}</span></div>`;
            } finally {
                btn.disabled = false;
                btn.querySelector('span').textContent = 'Test Connection';
            }
        });

        document.getElementById('gh-save-btn')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            const statusEl = document.getElementById('gh-test-status');
            const payload = readForm();
            if (!payload.repo) {
                statusEl.innerHTML = `<div class="gh-test-result error">${icons.alertTriangle} <span>Repository is required</span></div>`;
                return;
            }
            const wasConnected = Boolean(current);
            btn.disabled = true;
            btn.querySelector('span').textContent = 'Syncing...';
            statusEl.innerHTML = '';
            try {
                const res = await api.saveGitHubToolsSource({ ...payload, sync_now: true });
                current = res.source;
                const msg = formatSyncToast(res.sync);
                showToast(msg);
                await onChanged();
                if (!wasConnected) {
                    // Keep modal open after initial connect so user can copy the new webhook URL & secret.
                    render(`Connected & ${msg.toLowerCase()}. Copy the webhook below for instant auto-updates on push.`);
                } else {
                    hideModal();
                }
            } catch (err) {
                btn.disabled = false;
                btn.querySelector('span').textContent = wasConnected ? 'Save & Sync' : 'Connect & Sync';
                statusEl.innerHTML = `<div class="gh-test-result error">${icons.alertTriangle} <span>${escapeHtml(err.message || 'Failed to save GitHub repo')}</span></div>`;
            }
        });

        document.getElementById('gh-copy-url-btn')?.addEventListener('click', () => copyText(webhookUrl, 'Webhook URL', showToast));
        document.getElementById('gh-copy-secret-btn')?.addEventListener('click', () => copyText(current?.webhook_secret || '', 'Webhook Secret', showToast));
        document.getElementById('gh-toggle-secret-btn')?.addEventListener('click', () => {
            secretRevealed = !secretRevealed;
            const input = document.getElementById('gh-webhook-secret');
            if (input) input.type = secretRevealed ? 'text' : 'password';
        });
        document.getElementById('gh-rotate-secret-btn')?.addEventListener('click', async (e) => {
            if (!confirm('Rotate webhook secret? You will need to update the secret in GitHub Webhooks settings.')) return;
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
                const res = await api.rotateGitHubWebhookSecret();
                current = res.source;
                secretRevealed = true;
                showToast('Webhook secret rotated');
                await onChanged();
                render('Webhook secret rotated — update your GitHub Webhook settings with the new secret.');
            } catch (err) {
                btn.disabled = false;
                showToast(err.message || 'Failed to rotate secret', 'error');
            }
        });

        document.getElementById('gh-disconnect-btn')?.addEventListener('click', () => {
            disconnectMode = true;
            render();
        });
        document.getElementById('gh-disconnect-cancel')?.addEventListener('click', () => {
            disconnectMode = false;
            render();
        });
        const doDisconnect = async (deleteTools) => {
            try {
                await api.disconnectGitHubToolsSource(deleteTools);
                showToast(deleteTools ? 'Disconnected repo and removed synced tools' : 'Disconnected repo (tools kept locally)');
                hideModal();
                await onChanged();
            } catch (err) {
                showToast(err.message || 'Failed to disconnect', 'error');
            }
        };
        document.getElementById('gh-disconnect-keep')?.addEventListener('click', () => doDisconnect(false));
        document.getElementById('gh-disconnect-purge')?.addEventListener('click', () => doDisconnect(true));
    };

    render();
}
