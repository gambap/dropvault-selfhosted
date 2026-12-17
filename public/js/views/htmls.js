import { api } from '../api.js';
import { icons } from '../utils/icons.js';
import { openCliModal } from '../components/cliModal.js';
import { refreshStorageMeter } from '../components/ui.js';
import { openHtmlCreatorModal } from '../components/htmlCreatorModal.js';
import { openHtmlPreviewModal } from '../components/htmlPreviewModal.js';
import { openHtmlTemplatesModal } from '../components/htmlTemplatesModal.js';
import {
    createHtmlPackageCard, createHtmlPackageRow, getPackageUrlPath, parsePkgMeta,
} from '../components/htmlPackageCard.js';

export async function renderHtmls(appEl, helpers) {
    const { renderSidebar, bindCommonEvents, showToast, showModal, hideModal } = helpers;

    appEl.innerHTML = `
        <div class="app-layout htmls-layout">
            <button type="button" class="htmls-menu-backdrop" id="htmls-menu-backdrop" aria-label="Close navigation"></button>
            ${renderSidebar('htmls')}
            <main class="main-content">
                <header class="top-nav-bar">
                    <button type="button" class="htmls-menu-trigger" id="htmls-menu-trigger" aria-label="Open navigation" aria-expanded="false">${icons.menu || icons.grid}</button>
                    <div class="top-nav-left flex items-center gap-3">
                        <div class="view-header-title">
                            <div class="flex items-center gap-2.5">
                                <h1>Smuggle</h1>
                                <span class="badge-counter" id="htmls-count-badge">0 packages</span>
                            </div>
                            <span class="view-header-subtitle">Self-contained offline HTML packages with SHA-256 &amp; AES-GCM</span>
                        </div>
                        <div class="search-command-bar" style="margin-left: 1rem;">
                            <span class="search-icon">${icons.search}</span>
                            <input type="text" id="htmls-search-input" placeholder="Search packages..." autocomplete="off">
                            <button type="button" class="search-shortcut search-clear-btn" id="htmls-search-clear" style="display:none;" aria-label="Clear search">${icons.x}</button>
                        </div>
                    </div>
                    <div class="top-nav-right flex items-center gap-2.5">
                        <div class="segmented-control" id="htmls-filter-segments">
                            <button type="button" class="segment-btn active" data-filter="all">All</button>
                            <button type="button" class="segment-btn" data-filter="encrypted">🔒 Encrypted</button>
                            <button type="button" class="segment-btn" data-filter="svg">🎨 SVG</button>
                        </div>
                        <div class="segmented-control" id="htmls-view-segments">
                            <button type="button" class="segment-btn active" data-view="grid" title="Grid View">${icons.grid} <span>Grid</span></button>
                            <button type="button" class="segment-btn" data-view="list" title="List View">${icons.list} <span>List</span></button>
                        </div>
                        <button type="button" id="manage-html-templates-btn" class="btn btn-secondary flex items-center gap-2">
                            ${icons.fileCode} <span>HTML Templates</span>
                        </button>
                        <button type="button" id="use-existing-html-btn" class="btn btn-secondary flex items-center gap-2">
                            ${icons.folder} <span>Use Existing File</span>
                        </button>
                        <button type="button" id="create-html-btn" class="btn btn-primary flex items-center gap-2">
                            ${icons.plus} <span>Create Smuggle</span>
                        </button>
                    </div>
                </header>

                <div class="content-area" id="htmls-drop-target" style="position: relative;">
                    <div id="htmls-drop-overlay" class="temp-drop-overlay">
                        <div class="temp-drop-overlay-inner">
                            <div class="drop-icon-pulse">${icons.fileCode}</div>
                            <h2 style="margin: 0.75rem 0 0.25rem 0;">Drop file to package as HTML</h2>
                            <p style="color: var(--text-secondary); margin: 0; font-size: 0.9rem;">Configure title, SVG container, and AES-GCM encryption next</p>
                        </div>
                    </div>
                    <div class="temp-content-wrapper" id="htmls-list-container"></div>
                </div>
            </main>
        </div>
    `;
    bindCommonEvents();
    const layout = appEl.querySelector('.htmls-layout');
    const menuButton = document.getElementById('htmls-menu-trigger');
    const closeMenu = () => {
        layout.classList.remove('menu-open');
        menuButton.setAttribute('aria-expanded', 'false');
    };
    menuButton.addEventListener('click', () => {
        const open = layout.classList.toggle('menu-open');
        menuButton.setAttribute('aria-expanded', String(open));
    });
    document.getElementById('htmls-menu-backdrop').addEventListener('click', closeMenu);
    layout.querySelector('.sidebar-v2').addEventListener('click', e => {
        if (e.target.closest('.nav-link')) closeMenu();
    });

    let packages = [];
    let currentFilter = 'all';
    let currentView = 'grid';
    let searchQuery = '';

    const container = document.getElementById('htmls-list-container');
    const countBadge = document.getElementById('htmls-count-badge');
    const searchInput = document.getElementById('htmls-search-input');
    const searchClear = document.getElementById('htmls-search-clear');

    async function resolvePublicPath(file) {
        let path = getPackageUrlPath(file);
        if (!path) {
            const share = await api.createShare(file.id);
            path = `/s/${share.token}`;
        }
        return path;
    }

    function getFilteredPackages() {
        return packages.filter(f => {
            const meta = parsePkgMeta(f);
            if (currentFilter === 'encrypted' && !meta.isEncrypted) return false;
            if (currentFilter === 'svg' && !meta.useSvgContainer) return false;
            if (searchQuery) {
                const q = searchQuery.toLowerCase();
                return [f.name, f.custom_url_path, meta.originalName, meta.title]
                    .some(v => String(v || '').toLowerCase().includes(q));
            }
            return true;
        });
    }

    function bindCardActions() {
        const findPkg = (id) => packages.find(x => x.id === id);

        container.querySelectorAll('.copy-link-btn').forEach(btn => btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const f = findPkg(btn.dataset.id);
            if (!f) return;
            try {
                const path = await resolvePublicPath(f);
                await navigator.clipboard.writeText(`${location.origin}${path}`);
                showToast('HTML package link copied');
            } catch {
                showToast('Failed to copy link', 'error');
            }
        }));

        container.querySelectorAll('.open-html-btn').forEach(btn => btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const f = findPkg(btn.dataset.id);
            if (!f) return;
            try {
                const path = await resolvePublicPath(f);
                window.open(`${location.origin}${path}`, '_blank');
            } catch {
                showToast('Failed to open package', 'error');
            }
        }));

        container.querySelectorAll('.preview-html-btn').forEach(btn => btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const f = findPkg(btn.dataset.id);
            if (!f) return;
            try {
                const buf = await api.getFileRawContent(f.id);
                const html = new TextDecoder().decode(buf);
                openHtmlPreviewModal({ html, filename: f.name }, helpers);
            } catch (err) {
                showToast(err.message || 'Failed to load package preview', 'error');
            }
        }));

        container.querySelectorAll('.download-html-btn').forEach(btn => btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const f = findPkg(btn.dataset.id);
            if (!f) return;
            try {
                const path = await resolvePublicPath(f);
                const a = document.createElement('a');
                a.href = `${location.origin}${path}?download=1`;
                a.download = f.name;
                document.body.appendChild(a);
                a.click();
                a.remove();
            } catch {
                showToast('Failed to download package', 'error');
            }
        }));

        container.querySelectorAll('.cli-html-btn').forEach(btn => btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const f = findPkg(btn.dataset.id);
            if (f) openCliModal(f, api, showToast, showModal, hideModal);
        }));

        container.querySelectorAll('.del-html-btn').forEach(btn => btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const f = findPkg(btn.dataset.id);
            if (!f || !confirm(`Delete "${f.name}"?`)) return;
            try {
                await api.deleteFile(f.id);
                showToast('HTML package deleted');
                await refreshList();
            } catch {
                showToast('Failed to delete package', 'error');
            }
        }));
    }

    function renderContent() {
        const items = getFilteredPackages();
        countBadge.textContent = `${packages.length} package${packages.length === 1 ? '' : 's'}`;

        if (packages.length === 0) {
            container.innerHTML = `
                <div class="temp-empty-hero">
                    <div class="temp-empty-pulse-badge"><span class="temp-pulse-ring"></span>${icons.fileCode}</div>
                    <h2 class="temp-empty-hero-title">Self-Contained HTML Packages</h2>
                    <p class="temp-empty-hero-sub">
                        Bundle any file into an offline HTML document with Base64 encoding, optional SVG visual container, AES-GCM password protection, and SHA-256 verification.
                    </p>
                    <div class="flex items-center justify-center gap-3 mt-4">
                        <button type="button" class="btn btn-secondary" id="html-empty-existing">${icons.folder} <span>Package Existing File</span></button>
                        <button type="button" class="btn btn-primary" id="html-empty-create">${icons.uploadCloud} <span>Upload &amp; Package File</span></button>
                    </div>
                </div>
            `;
            document.getElementById('html-empty-create')?.addEventListener('click', () => launchCreator('upload'));
            document.getElementById('html-empty-existing')?.addEventListener('click', () => launchCreator('existing'));
            return;
        }

        if (items.length === 0) {
            container.innerHTML = `<div class="empty-state-box" style="padding:3rem 1rem;"><div class="empty-icon-ring">${icons.search}</div><h3 class="empty-title">No matching HTML packages</h3><p class="empty-sub">Adjust your search or filter to view packages.</p></div>`;
            return;
        }

        if (currentView === 'list') {
            container.innerHTML = `
                <div class="table-container">
                    <table class="file-table">
                        <thead><tr><th class="col-name">Package</th><th>Mode</th><th>Link</th><th class="col-size">Size</th><th class="col-date">Created</th><th class="col-actions">Actions</th></tr></thead>
                        <tbody>${items.map(createHtmlPackageRow).join('')}</tbody>
                    </table>
                </div>`;
        } else {
            container.innerHTML = `<div class="temp-grid-layout">${items.map(createHtmlPackageCard).join('')}</div>`;
        }
        bindCardActions();
    }

    async function refreshList() {
        try {
            const res = await api.getHtmlPackages();
            packages = res.files || [];
            refreshStorageMeter();
            renderContent();
        } catch {
            showToast('Failed to load HTML packages', 'error');
        }
    }

    function launchCreator(initialTab = 'upload', initialFile = null, initialTemplateId = null) {
        openHtmlCreatorModal({ api, initialTab, initialFile, initialTemplateId, onCreated: refreshList }, helpers);
    }

    document.getElementById('manage-html-templates-btn').addEventListener('click', () => {
        openHtmlTemplatesModal({
            api,
            onSelectTemplate: (tpl) => launchCreator('upload', null, tpl.id),
        }, helpers);
    });
    document.getElementById('create-html-btn').addEventListener('click', () => launchCreator('upload'));
    document.getElementById('use-existing-html-btn').addEventListener('click', () => launchCreator('existing'));

    searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value.trim();
        searchClear.style.display = searchQuery ? 'inline-flex' : 'none';
        renderContent();
    });
    searchClear.addEventListener('click', () => {
        searchInput.value = '';
        searchQuery = '';
        searchClear.style.display = 'none';
        renderContent();
    });

    document.querySelectorAll('#htmls-filter-segments .segment-btn').forEach(btn => btn.addEventListener('click', () => {
        document.querySelectorAll('#htmls-filter-segments .segment-btn').forEach(b => b.classList.toggle('active', b === btn));
        currentFilter = btn.dataset.filter;
        renderContent();
    }));

    document.querySelectorAll('#htmls-view-segments .segment-btn').forEach(btn => btn.addEventListener('click', () => {
        document.querySelectorAll('#htmls-view-segments .segment-btn').forEach(b => b.classList.toggle('active', b === btn));
        currentView = btn.dataset.view;
        renderContent();
    }));

    const dropTarget = document.getElementById('htmls-drop-target');
    const dropOverlay = document.getElementById('htmls-drop-overlay');
    let dragDepth = 0;
    const isFileDrag = (e) => e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files');
    dropTarget.addEventListener('dragenter', (e) => { if (isFileDrag(e)) { dragDepth++; dropOverlay.classList.add('active'); } });
    dropTarget.addEventListener('dragover', (e) => { if (isFileDrag(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    dropTarget.addEventListener('dragleave', (e) => { if (isFileDrag(e) && --dragDepth <= 0) { dragDepth = 0; dropOverlay.classList.remove('active'); } });
    dropTarget.addEventListener('drop', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        dragDepth = 0;
        dropOverlay.classList.remove('active');
        const file = e.dataTransfer.files?.[0];
        if (file) launchCreator('upload', file);
    });

    await refreshList();
}
