import { api } from '../api.js';
import { icons } from '../utils/icons.js';
import { escapeHtml } from '../utils/packagerTemplate.js';
import { formatSize } from '../utils/formatters.js';
import { getTheme, toggleTheme } from '../utils/theme.js';

let paletteOpen = false;
let initialized = false;

function parseMeta(tool) {
    if (!tool?.pkg_meta) return {};
    try { return JSON.parse(tool.pkg_meta) || {}; } catch { return {}; }
}

function buildToolViewUrl(tool) {
    const meta = parseMeta(tool);
    const ver = tool.tool_source_sha || meta.source_sha || meta.source_updated_at || '';
    const base = `/api/files/${encodeURIComponent(tool.id)}/view`;
    return ver ? `${base}?v=${encodeURIComponent(String(ver).slice(0, 12))}` : base;
}

function isAuthenticatedUiVisible() {
    if (document.body.classList.contains('iis-decoy-mode')) return false;
    return Boolean(document.querySelector('.sidebar-v2'));
}

export function closeCommandPalette() {
    const el = document.getElementById('dv-cmd-palette');
    if (el) el.remove();
    paletteOpen = false;
}

export function openCommandPalette({ showToast } = {}) {
    if (!isAuthenticatedUiVisible()) return;
    if (paletteOpen) {
        closeCommandPalette();
        return;
    }
    paletteOpen = true;

    const navItems = [
        { id: 'nav-dashboard', group: 'Navigate', label: 'All Files', hint: 'Files & folders', icon: icons.folder, run: () => { window.location.hash = '#dashboard'; } },
        { id: 'nav-temp', group: 'Navigate', label: 'Temp Files', hint: 'Expiring & burn-after-reading', icon: icons.clock, run: () => { window.location.hash = '#tempFiles'; } },
        { id: 'nav-htmls', group: 'Navigate', label: 'Smuggle', hint: 'Encrypted HTML drop packages', icon: icons.fileCode, run: () => { window.location.hash = '#htmls'; } },
        { id: 'nav-paste', group: 'Navigate', label: 'Pastebin', hint: 'Encrypted text snippets', icon: icons.clipboard, run: () => { window.location.hash = '#paste'; } },
        { id: 'nav-tools', group: 'Navigate', label: 'Tools', hint: 'Browser-only HTML tools', icon: icons.tool, run: () => { window.location.hash = '#tools'; } },
        { id: 'nav-settings', group: 'Navigate', label: 'Settings', hint: 'Security, sessions & schema', icon: icons.settings, run: () => { window.location.hash = '#settings'; } },
    ];

    const actionItems = [
        {
            id: 'act-sync-gh',
            group: 'Quick Actions',
            label: 'Sync GitHub HTML Tools',
            hint: 'Pull latest patched tools from GitHub',
            icon: icons.refreshCw,
            run: async () => {
                try {
                    const res = await api.syncGitHubTools(false);
                    const s = res.sync || {};
                    const changes = [
                        s.added ? `${s.added} added` : '',
                        s.updated ? `${s.updated} updated` : '',
                        s.removed ? `${s.removed} removed` : '',
                    ].filter(Boolean);
                    showToast?.(changes.length ? `GitHub synced: ${changes.join(', ')}` : `GitHub tools up to date (${s.total ?? 0})`);
                    if (window.location.hash.startsWith('#tools')) {
                        window.dispatchEvent(new HashChangeEvent('hashchange'));
                    }
                } catch (err) {
                    showToast?.(err?.message || 'GitHub sync failed', 'error');
                }
            },
        },
        {
            id: 'act-upload',
            group: 'Quick Actions',
            label: 'Upload File to Vault',
            hint: 'Open file picker in All Files',
            icon: icons.uploadCloud,
            run: () => {
                const btn = document.getElementById('upload-btn');
                if (btn) btn.click();
                else {
                    window.location.hash = '#dashboard';
                    setTimeout(() => document.getElementById('upload-btn')?.click(), 220);
                }
            },
        },
        {
            id: 'act-url-import',
            group: 'Quick Actions',
            label: 'Import File from URL',
            hint: 'Stream remote URL or GitHub release directly into storage',
            icon: icons.cloudDownload,
            run: () => {
                const btn = document.getElementById('import-url-btn');
                if (btn) btn.click();
                else {
                    window.location.hash = '#dashboard';
                    setTimeout(() => document.getElementById('import-url-btn')?.click(), 220);
                }
            },
        },
        {
            id: 'act-cli-upload',
            group: 'Quick Actions',
            label: 'New CLI Upload Placement',
            hint: 'Generate PowerShell / CMD / curl upload script',
            icon: icons.terminal,
            run: () => {
                const btn = document.getElementById('cli-upload-btn');
                if (btn) btn.click();
                else {
                    window.location.hash = '#dashboard';
                    setTimeout(() => document.getElementById('cli-upload-btn')?.click(), 220);
                }
            },
        },
        {
            id: 'act-theme',
            group: 'Quick Actions',
            label: getTheme() === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode',
            hint: 'Toggle Liquid Glass Light / Dark appearance',
            icon: getTheme() === 'dark' ? icons.sun : icons.moon,
            run: () => {
                const next = toggleTheme();
                showToast?.(`Switched to ${next === 'light' ? 'Light' : 'Dark'} Liquid Glass`);
            },
        },
        {
            id: 'act-sidebar',
            group: 'Quick Actions',
            label: 'Toggle Sidebar',
            hint: 'Expand or collapse navigation rail',
            icon: icons.list,
            run: () => document.getElementById('sidebar-toggle')?.click(),
        },
    ];

    const overlay = document.createElement('div');
    overlay.id = 'dv-cmd-palette';
    overlay.className = 'cmd-palette-backdrop';
    overlay.innerHTML = `
        <div class="cmd-palette-sheet" role="dialog" aria-modal="true" aria-label="Command Palette">
            <div class="cmd-palette-input-row">
                <span class="cmd-palette-search-icon">${icons.search}</span>
                <input type="text" id="cmd-palette-input" class="cmd-palette-input" placeholder="Search tools, files, views, or actions..." autocomplete="off" spellcheck="false">
                <kbd class="cmd-kbd">Esc</kbd>
            </div>
            <div class="cmd-palette-results" id="cmd-palette-results"></div>
            <div class="cmd-palette-footer">
                <span><kbd class="cmd-kbd">↑</kbd><kbd class="cmd-kbd">↓</kbd> Navigate</span>
                <span><kbd class="cmd-kbd">↵</kbd> Open</span>
                <span><kbd class="cmd-kbd">Esc</kbd> Close</span>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);

    const input = document.getElementById('cmd-palette-input');
    const resultsEl = document.getElementById('cmd-palette-results');
    let toolItems = [];
    let fileResults = [];
    let activeIdx = 0;
    let visibleItems = [];
    let searchTimer = null;

    let downOnBackdrop = false;
    overlay.addEventListener('pointerdown', (e) => {
        downOnBackdrop = e.button === 0 && e.target === overlay;
    });
    overlay.addEventListener('click', (e) => {
        if (downOnBackdrop && e.target === overlay) closeCommandPalette();
        downOnBackdrop = false;
    });

    const executeItem = (item) => {
        if (!item) return;
        closeCommandPalette();
        item.run();
    };

    const renderList = () => {
        const q = input.value.trim().toLowerCase();
        const match = (item) => !q || `${item.label} ${item.hint || ''} ${item.group}`.toLowerCase().includes(q);

        const combined = [
            ...toolItems.filter(match),
            ...fileResults,
            ...navItems.filter(match),
            ...actionItems.filter(match),
        ];

        visibleItems = combined.slice(0, 24);
        if (activeIdx >= visibleItems.length) activeIdx = Math.max(0, visibleItems.length - 1);

        if (visibleItems.length === 0) {
            resultsEl.innerHTML = `<div class="cmd-palette-empty">No matches for "${escapeHtml(input.value.trim())}"</div>`;
            return;
        }

        const groups = new Map();
        visibleItems.forEach((item, idx) => {
            if (!groups.has(item.group)) groups.set(item.group, []);
            groups.get(item.group).push({ item, idx });
        });

        let html = '';
        for (const [groupName, rows] of groups.entries()) {
            html += `<div class="cmd-palette-group-label">${escapeHtml(groupName)}</div>`;
            for (const { item, idx } of rows) {
                html += `
                    <button type="button" class="cmd-palette-item ${idx === activeIdx ? 'active' : ''}" data-cmd-idx="${idx}">
                        <span class="cmd-item-icon">${item.icon}</span>
                        <span class="cmd-item-main">
                            <span class="cmd-item-label">${escapeHtml(item.label)}</span>
                            ${item.hint ? `<span class="cmd-item-hint">${escapeHtml(item.hint)}</span>` : ''}
                        </span>
                        ${item.badge ? `<span class="cmd-item-badge">${escapeHtml(item.badge)}</span>` : ''}
                    </button>
                `;
            }
        }
        resultsEl.innerHTML = html;

        resultsEl.querySelectorAll('.cmd-palette-item').forEach((btn) => {
            btn.addEventListener('mouseenter', () => {
                activeIdx = Number(btn.dataset.cmdIdx);
                resultsEl.querySelectorAll('.cmd-palette-item').forEach((b) =>
                    b.classList.toggle('active', Number(b.dataset.cmdIdx) === activeIdx)
                );
            });
            btn.addEventListener('click', () => executeItem(visibleItems[Number(btn.dataset.cmdIdx)]));
        });
    };

    input.addEventListener('input', () => {
        activeIdx = 0;
        const q = input.value.trim();
        renderList();
        clearTimeout(searchTimer);
        if (q.length < 2) {
            fileResults = [];
            return;
        }
        searchTimer = setTimeout(async () => {
            try {
                const res = await api.searchFiles(q);
                const folders = (res.folders || []).slice(0, 4).map((f) => ({
                    id: `folder-${f.id}`,
                    group: 'Vault Folders',
                    label: f.name,
                    hint: 'Open folder',
                    icon: icons.folder,
                    run: () => { window.location.hash = `#dashboard/folder/${encodeURIComponent(f.id)}`; },
                }));
                const files = (res.files || [])
                    .filter((f) => !f.is_tool)
                    .slice(0, 6)
                    .map((f) => ({
                        id: `file-${f.id}`,
                        group: 'Vault Files',
                        label: f.name,
                        hint: formatSize(f.size),
                        badge: f.is_temp ? 'Temp' : 'File',
                        icon: icons.fileDefault,
                        run: () => {
                            window.location.hash = f.is_temp
                                ? '#tempFiles'
                                : f.folder_id ? `#dashboard/folder/${encodeURIComponent(f.folder_id)}` : '#dashboard';
                        },
                    }));
                if (paletteOpen && input.value.trim() === q) {
                    fileResults = [...folders, ...files];
                    renderList();
                }
            } catch { /* ignore live search error */ }
        }, 180);
    });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeCommandPalette();
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (visibleItems.length > 0) {
                activeIdx = (activeIdx + 1) % visibleItems.length;
                renderList();
                resultsEl.querySelector('.cmd-palette-item.active')?.scrollIntoView({ block: 'nearest' });
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (visibleItems.length > 0) {
                activeIdx = (activeIdx - 1 + visibleItems.length) % visibleItems.length;
                renderList();
                resultsEl.querySelector('.cmd-palette-item.active')?.scrollIntoView({ block: 'nearest' });
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            executeItem(visibleItems[activeIdx]);
        }
    });

    renderList();
    input.focus();

    // Load browser HTML tools asynchronously so any tool can be launched in 2 keystrokes.
    api.getBrowserTools()
        .then((res) => {
            if (!paletteOpen) return;
            toolItems = (res.files || []).map((t) => {
                const meta = parseMeta(t);
                return {
                    id: `tool-${t.id}`,
                    group: 'HTML Tools',
                    label: meta.title || t.name,
                    hint: t.tool_source_path || t.name,
                    badge: meta.category || 'Tool',
                    icon: icons.tool,
                    run: () => window.open(buildToolViewUrl(t), '_blank'),
                };
            });
            renderList();
        })
        .catch(() => {});
}

export function initCommandPalette({ showToast } = {}) {
    if (initialized || typeof document === 'undefined') return;
    initialized = true;

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            if (!isAuthenticatedUiVisible()) return;
            e.preventDefault();
            openCommandPalette({ showToast });
        }
    });

    document.addEventListener('click', (e) => {
        if (e.target.closest('#sidebar-cmd-trigger')) {
            openCommandPalette({ showToast });
        }
    });
}
