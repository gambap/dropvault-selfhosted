import { icons } from '../utils/icons.js';
import { api } from '../api.js';
import { formatSize } from '../utils/formatters.js';
import { getTheme, setTheme, toggleTheme } from '../utils/theme.js';

export function showToast(msg, type = 'success') {
    const c = document.getElementById('toast-container');
    if (!c) return;
    const t = document.createElement('div');
    const icon = type === 'error' ? icons.x : icons.check;
    t.className = `toast-pill ${type}`;
    t.innerHTML = `
        <span class="toast-icon">${icon}</span>
        <span class="toast-message"></span>
    `;
    t.querySelector('.toast-message').textContent = msg;
    c.appendChild(t);
    setTimeout(() => {
        t.classList.add('fade-out');
        setTimeout(() => t.remove(), 250);
    }, 3200);
}

function isModalBackdrop(m, target) {
    return target === m || (target instanceof Element && target.classList.contains('modal-dialog-wrapper'));
}

let activeModalEscapeHandler = null;

export function bindModalBackdropClose(m, onClose) {
    if (!m) return;
    activeModalEscapeHandler = onClose;
    let pointerDownOnBackdrop = false;
    m.onpointerdown = (e) => {
        pointerDownOnBackdrop = e.button === 0 && isModalBackdrop(m, e.target);
    };
    m.onclick = (e) => {
        const startedOnBackdrop = pointerDownOnBackdrop;
        pointerDownOnBackdrop = false;
        if (startedOnBackdrop && isModalBackdrop(m, e.target)) {
            onClose(e);
        }
    };
}

export function showModal(html) {
    const m = document.getElementById('modal-container');
    if (!m) return;
    m.innerHTML = `<div class="modal-dialog-wrapper"><div class="modal-card">${html}</div></div>`;
    m.classList.remove('hidden');
    bindModalBackdropClose(m, () => hideModal());
}

export function hideModal() {
    const m = document.getElementById('modal-container');
    if (m) m.classList.add('hidden');
    activeModalEscapeHandler = null;
}

function escapeDialogText(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function confirmDialog({
    title = 'Are you sure?',
    message = '',
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    danger = false,
} = {}) {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (val) => {
            if (settled) return;
            settled = true;
            hideModal();
            resolve(val);
        };

        showModal(`
            <div class="confirm-sheet">
                <div class="flex items-center gap-3 mb-3">
                    <div class="confirm-sheet-icon ${danger ? 'danger' : ''}">${danger ? icons.alertTriangle : icons.shieldCheck}</div>
                    <div>
                        <h3 class="modal-title">${escapeDialogText(title)}</h3>
                        ${message ? `<p class="modal-subtitle">${escapeDialogText(message)}</p>` : ''}
                    </div>
                </div>
                <div class="modal-footer-actions flex items-center justify-end gap-2 mt-4">
                    <button type="button" id="dv-confirm-cancel" class="btn btn-ghost">${escapeDialogText(cancelLabel)}</button>
                    <button type="button" id="dv-confirm-ok" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${escapeDialogText(confirmLabel)}</button>
                </div>
            </div>
        `);

        const m = document.getElementById('modal-container');
        bindModalBackdropClose(m, () => finish(false));
        document.getElementById('dv-confirm-cancel')?.addEventListener('click', () => finish(false));
        document.getElementById('dv-confirm-ok')?.addEventListener('click', () => finish(true));
        document.getElementById('dv-confirm-ok')?.focus();
    });
}

// Default fallback capacity if server does not report disk/configured quota.
const DEFAULT_STORAGE_QUOTA_BYTES = 10 * 1024 ** 3;
const STORAGE_CACHE_KEY = 'dv-storage-stats';

function storageMeterState(stats) {
    if (!stats) return { label: '…', width: 0, level: '', title: 'Loading storage usage…' };
    const quota = Number(stats.quotaBytes) > 0 ? Number(stats.quotaBytes) : DEFAULT_STORAGE_QUOTA_BYTES;
    const pct = (stats.totalBytes / quota) * 100;
    const freeNote = Number.isFinite(stats.diskFreeBytes) && stats.diskFreeBytes >= 0
        ? ` · ${formatSize(stats.diskFreeBytes)} free on disk`
        : '';
    return {
        label: `${formatSize(stats.totalBytes)} of ${formatSize(quota)}`,
        // Keep a sliver visible once anything is stored.
        width: stats.totalBytes > 0 ? Math.min(100, Math.max(pct, 2)) : 0,
        level: pct >= 95 ? 'critical' : pct >= 80 ? 'warning' : '',
        title: `${stats.fileCount} file${stats.fileCount === 1 ? '' : 's'} · ${pct.toFixed(pct < 1 ? 2 : 1)}% of ${formatSize(quota)}${freeNote}`
    };
}

function cachedStorageStats() {
    try { return JSON.parse(sessionStorage.getItem(STORAGE_CACHE_KEY)); } catch { return null; }
}

function applyStorageStats(stats) {
    const card = document.querySelector('.sidebar-storage-card');
    if (!card) return;
    const st = storageMeterState(stats);
    card.title = st.title;
    card.querySelector('.storage-val').textContent = st.label;
    const bar = card.querySelector('.storage-progress-bar');
    bar.style.width = `${st.width}%`;
    bar.classList.toggle('warning', st.level === 'warning');
    bar.classList.toggle('critical', st.level === 'critical');
}

export async function refreshStorageMeter() {
    try {
        const stats = await api.getStorageStats();
        sessionStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(stats));
        applyStorageStats(stats);
    } catch { /* keep last known value */ }
}

export function renderSidebar(active) {
    const isCollapsed = localStorage.getItem('sidebar-collapsed') === 'true';
    const storage = storageMeterState(cachedStorageStats());

    const navSections = [
        {
            title: 'EXPLORE',
            items: [
                { id: 'dashboard', icon: icons.folder, label: 'All Files' },
                { id: 'tempFiles', icon: icons.clock, label: 'Temp Files' },
                { id: 'htmls', icon: icons.fileCode, label: 'Smuggle' }
            ]
        },
        {
            title: 'WORKSPACE',
            items: [
                { id: 'paste', icon: icons.clipboard, label: 'Pastebin' }
            ]
        },
        {
            title: 'SYSTEM',
            items: [
                { id: 'tools', icon: icons.tool, label: 'Tools' },
                { id: 'settings', icon: icons.settings, label: 'Settings' }
            ]
        }
    ];

    return `
        <aside class="sidebar-v2 ${isCollapsed ? 'collapsed' : ''}">
            <div class="sidebar-brand-row flex items-center justify-between">
                <a href="#dashboard" class="sidebar-brand flex items-center gap-3">
                    <div class="brand-emblem">${icons.vaultLogo}</div>
                    <div class="brand-text-block">
                        <span class="brand-title">DropVault</span>
                        <span class="brand-edition">SECURE CLOUD</span>
                    </div>
                </a>
                <button class="sidebar-collapse-trigger" id="sidebar-toggle" title="Toggle Sidebar">
                    ${isCollapsed ? icons.chevronRight : icons.chevronLeft}
                </button>
            </div>

            <div class="sidebar-cmd-wrap">
                <button type="button" id="sidebar-cmd-trigger" class="sidebar-cmd-btn" title="Quick search & commands (Ctrl+K)">
                    <span class="sidebar-cmd-left">
                        ${icons.search}
                        <span class="sidebar-cmd-label">Quick Search...</span>
                    </span>
                    <kbd class="sidebar-cmd-kbd">⌘K</kbd>
                </button>
            </div>

            <div class="sidebar-scrollable">
                <nav class="sidebar-nav">
                    ${navSections.map(section => `
                        <div class="nav-group">
                            <span class="nav-group-title">${section.title}</span>
                            <div class="nav-group-items">
                                ${section.items.map(item => `
                                    <a href="#${item.id}" class="nav-link ${active === item.id ? 'active' : ''}">
                                        <span class="nav-link-icon">${item.icon}</span>
                                        <span class="nav-link-label">${item.label}</span>
                                        ${active === item.id ? '<span class="active-indicator"></span>' : ''}
                                    </a>
                                `).join('')}
                            </div>
                        </div>
                    `).join('')}
                </nav>
            </div>

            <div class="sidebar-footer">
                <div class="theme-switcher" role="group" aria-label="Appearance theme">
                    <button type="button" class="theme-switch-btn ${getTheme() === 'light' ? 'active' : ''}" data-theme-choice="light" title="Light Liquid Glass" aria-pressed="${getTheme() === 'light'}">
                        ${icons.sun} <span>Light</span>
                    </button>
                    <button type="button" class="theme-switch-btn ${getTheme() === 'dark' ? 'active' : ''}" data-theme-choice="dark" title="Dark Liquid Glass" aria-pressed="${getTheme() === 'dark'}">
                        ${icons.moon} <span>Dark</span>
                    </button>
                </div>

                <div class="sidebar-storage-card" title="${storage.title}">
                    <div class="storage-info flex items-center justify-between">
                        <span class="storage-label">Vault Storage</span>
                        <span class="storage-val">${storage.label}</span>
                    </div>
                    <div class="storage-meter">
                        <div class="storage-progress-bar ${storage.level}" style="width: ${storage.width}%;"></div>
                    </div>
                </div>

                <button id="logout-btn" class="nav-link logout-link mt-2" title="Sign out of DropVault">
                    <span class="nav-link-icon">${icons.logOut}</span>
                    <span class="nav-link-label">Sign out</span>
                </button>
            </div>
        </aside>
    `;
}

if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
        const themeBtn = e.target.closest('[data-theme-choice]');
        if (themeBtn) {
            const sidebar = themeBtn.closest('.sidebar-v2');
            if (sidebar?.classList.contains('collapsed')) {
                toggleTheme();
            } else {
                setTheme(themeBtn.dataset.themeChoice, { flash: true });
            }
            return;
        }
        const toggleBtn = e.target.closest('#sidebar-toggle');
        if (toggleBtn) {
            const sidebar = document.querySelector('.sidebar-v2');
            if (sidebar) {
                sidebar.classList.toggle('collapsed');
                const isCollapsed = sidebar.classList.contains('collapsed');
                localStorage.setItem('sidebar-collapsed', isCollapsed);
                toggleBtn.innerHTML = isCollapsed ? icons.chevronRight : icons.chevronLeft;
            }
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (document.getElementById('dv-cmd-palette')) return;
        const m = document.getElementById('modal-container');
        if (!m || m.classList.contains('hidden')) return;
        e.preventDefault();
        if (typeof activeModalEscapeHandler === 'function') {
            activeModalEscapeHandler(e);
        } else {
            hideModal();
        }
    });
}

export function bindLogout() {
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            sessionStorage.removeItem('__ms_iis_auth');
            try { await api.logout(); } catch {}
            window.location.hash = '';
            window.location.reload();
        });
    }
}

export function bindCommonEvents() {
    const layout = document.querySelector('.app-layout:not(.htmls-layout)');
    const sidebar = layout?.querySelector('.sidebar-v2');
    if (layout && sidebar) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mobile-nav-trigger';
        button.setAttribute('aria-label', 'Open navigation');
        button.setAttribute('aria-expanded', 'false');
        button.innerHTML = icons.menu || icons.grid;
        const backdrop = document.createElement('button');
        backdrop.type = 'button';
        backdrop.className = 'mobile-nav-backdrop';
        backdrop.setAttribute('aria-label', 'Close navigation');
        layout.append(backdrop);
        const header = layout.querySelector('.top-nav-bar');
        if (header) header.prepend(button);
        else layout.append(button);
        const close = () => {
            layout.classList.remove('mobile-nav-open');
            button.setAttribute('aria-expanded', 'false');
        };
        button.addEventListener('click', () => {
            const open = layout.classList.toggle('mobile-nav-open');
            button.setAttribute('aria-expanded', String(open));
        });
        backdrop.addEventListener('click', close);
        sidebar.addEventListener('click', event => {
            if (event.target.closest('.nav-link')) close();
        });
    }
    bindLogout();
    refreshStorageMeter();
}
