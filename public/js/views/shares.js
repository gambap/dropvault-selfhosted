import { api } from '../api.js';
import { icons } from '../utils/icons.js';
import { openCliModal } from '../components/cliModal.js';

export async function renderShares(appEl, { renderSidebar, bindCommonEvents, showToast, showModal, hideModal }) {
    appEl.innerHTML = `
        <div class="app-layout">
            ${renderSidebar('shares')}
            <main class="main-content">
                <header class="top-nav-bar">
                    <div class="view-header-title">
                        <h1>Shares</h1>
                    </div>
                </header>
                <div class="content-area">
                    <div id="shares-list"></div>
                </div>
            </main>
        </div>
    `;
    bindCommonEvents();

    try {
        const { shares } = await api.getShares();
        const list = document.getElementById('shares-list');
        if (!shares.length) {
            list.innerHTML = `
                <div class="empty-state-box">
                    <div class="empty-icon-ring">${icons.share2}</div>
                    <h3 class="empty-title">No active shares</h3>
                    <p class="empty-sub">Files you share with public links will appear here</p>
                </div>
            `;
            return;
        }

        list.innerHTML = `
            <div class="table-container">
                <table class="file-table">
                    <thead>
                        <tr>
                            <th class="col-name">File</th>
                            <th>Share Link</th>
                            <th>Expires</th>
                            <th class="col-actions">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${shares.map(s => `
                            <tr class="file-row">
                                <td class="col-name">
                                    <div class="row-name-cell">
                                        <span class="row-icon-badge file-badge-default">${icons.fileDoc}</span>
                                        <span class="row-item-name">${s.file_name || '(deleted)'}</span>
                                    </div>
                                </td>
                                <td>
                                    <div class="copy-pill-wrapper">
                                        <button class="copy-url-pill" data-url="${location.origin}/s/${s.token}">
                                            <span>/s/${s.token}</span>
                                            <span class="copy-icon">${icons.copy}</span>
                                        </button>
                                    </div>
                                </td>
                                <td class="col-date">${s.expires_at ? new Date(s.expires_at).toLocaleString() : 'Never'}</td>
                                <td class="col-actions">
                                    <div class="row-actions">
                                        <button class="btn-icon share-cli-btn" data-id="${s.file_id}" data-name="${s.file_name || 'shared_file'}" data-token="${s.token}" title="Copy CLI download (curl / iwr)" aria-label="CLI download commands">
                                            ${icons.terminal}
                                        </button>
                                        <button class="btn-icon revoke-btn danger" data-id="${s.id}" title="Revoke link" aria-label="Revoke share link">
                                            ${icons.trash2}
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;

        list.querySelectorAll('.copy-url-pill').forEach(btn => {
            btn.addEventListener('click', async () => {
                const url = btn.dataset.url;
                await navigator.clipboard.writeText(url);
                showToast('Share link copied to clipboard');
            });
        });

        list.querySelectorAll('.share-cli-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const f = {
                    id: btn.dataset.id,
                    name: btn.dataset.name,
                    token: btn.dataset.token
                };
                openCliModal(f, api, showToast, showModal, hideModal);
            });
        });

        list.querySelectorAll('.revoke-btn').forEach(b => b.addEventListener('click', async () => {
            await api.deleteShare(b.dataset.id);
            showToast('Share link revoked');
            renderShares(appEl, { renderSidebar, bindCommonEvents, showToast, showModal, hideModal });
        }));
    } catch(err) {
        if (err.message !== 'Unauthorized') showToast('Failed to load shares', 'error');
    }
}
