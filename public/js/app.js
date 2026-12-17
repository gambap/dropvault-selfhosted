import { api } from './api.js';
import { showToast, showModal, hideModal, renderSidebar, bindCommonEvents } from './components/ui.js';
import { initCommandPalette } from './components/commandPalette.js';
import { initTheme } from './utils/theme.js';
import { renderDashboard } from './views/dashboard.js';
import { renderLogin } from './views/login.js';
import { renderShares } from './views/shares.js';
import { renderTools } from './views/tools.js';
import { renderTempFiles } from './views/tempFiles.js';
import { renderSettings } from './views/settings.js';
import { renderPaste } from './views/paste.js';
import { renderHtmls } from './views/htmls.js';
import { renderDecoy } from './views/decoy.js';

const appEl = document.getElementById('app');
const helpers = { showToast, showModal, hideModal, renderSidebar, bindCommonEvents };

const DROPVAULT_FAVICON_URL = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
    + '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0%" stop-color="#38bdf8"/><stop offset="55%" stop-color="#007aff"/><stop offset="100%" stop-color="#2563eb"/>'
    + '</linearGradient></defs>'
    + '<rect width="64" height="64" rx="18" fill="url(#g)"/>'
    + '<rect x="1.5" y="1.5" width="61" height="61" rx="16.5" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>'
    + '<g transform="translate(14 14) scale(1.5)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M12 2.5L2.75 7.25 12 12l9.25-4.75L12 2.5z" fill="rgba(255,255,255,0.28)"/><path d="M2.75 16.75L12 21.5l9.25-4.75"/><path d="M2.75 12L12 16.75 21.25 12"/>'
    + '</g></svg>'
);

function setAppFavicon(enabled) {
    let link = document.getElementById('dv-favicon');
    if (!enabled) {
        if (link) link.remove();
        return;
    }
    if (!link) {
        link = document.createElement('link');
        link.id = 'dv-favicon';
        link.rel = 'icon';
        link.type = 'image/svg+xml';
        document.head.appendChild(link);
    }
    if (link.href !== DROPVAULT_FAVICON_URL) {
        link.href = DROPVAULT_FAVICON_URL;
    }
}

// ── Views ────────────────────────────────────────────────
const views = {
    decoy: (onUnlock) => renderDecoy(appEl, onUnlock),
    login: () => renderLogin(appEl, helpers),
    dashboard: (folderId, folderPath) => renderDashboard(appEl, helpers, folderId, folderPath),
    shares: () => renderShares(appEl, helpers),
    paste: (pasteId) => renderPaste(appEl, helpers, pasteId),
    htmls: () => renderHtmls(appEl, helpers),
    tools: () => renderTools(appEl, helpers),
    tempFiles: () => renderTempFiles(appEl, helpers),
    settings: () => renderSettings(appEl, helpers)
};

// ── Router ───────────────────────────────────────────────
const protectedViews = ['dashboard', 'tools', 'settings', 'tempFiles', 'paste', 'htmls'];

function parseRoute(hashStr) {
    const raw = (hashStr || window.location.hash || '').replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean);
    const first = parts[0] || '';

    if (first === 'shares') {
        return { view: 'dashboard' };
    }
    if (first === 'login') {
        return { view: 'login' };
    }
    if (first === 'folder') {
        return { view: 'dashboard', folderId: parts[1] || null };
    }
    if (first === 'files' || first === 'dashboard' || first === '') {
        if (parts[1] === 'folder') {
            return { view: 'dashboard', folderId: parts[2] || null };
        }
        if (parts[1] === 'path') {
            return { view: 'dashboard', folderPath: parts.slice(2).join('/') };
        }
        if (parts[1]) {
            return { view: 'dashboard', folderId: parts[1] };
        }
        return { view: 'dashboard', folderId: null };
    }
    if (first === 'smuggle') {
        return { view: 'htmls' };
    }
    if (first === 'paste') {
        return { view: 'paste', id: parts[1] || null };
    }
    if (protectedViews.includes(first)) {
        return { view: first };
    }
    return { view: 'login' };
}

let activeView = null;
let dashboardInstance = null;
let pasteInstance = null;

const router = async () => {
    const route = parseRoute(window.location.hash);
    const { authenticated } = await api.checkSession();

    if (!authenticated) {
        const { unlocked, setupRequired } = await api.checkDecoyAccess();
        if (!unlocked) {
            activeView = 'decoy';
            dashboardInstance = null;
            pasteInstance = null;
            setAppFavicon(false);
            return views.decoy(async (sequence) => {
                await api.unlockDecoy(sequence);
                await router();
            });
        }

        activeView = 'login';
        dashboardInstance = null;
        pasteInstance = null;
        document.body.classList.remove('iis-decoy-mode');
        document.title = setupRequired ? 'DropVault - First-Run Setup' : 'DropVault - Sign In';
        setAppFavicon(true);
        return views.login();
    }

    // Authenticated
    document.body.classList.remove('iis-decoy-mode');
    document.title = 'DropVault';
    setAppFavicon(true);

    if (route.view === 'login') {
        window.location.hash = '#dashboard';
        return;
    }

    if (protectedViews.includes(route.view)) {
        // If currently on dashboard and transitioning between folders:
        if (route.view === 'dashboard' && activeView === 'dashboard' && dashboardInstance) {
            await dashboardInstance.navigateToFolder(route.folderId, route.folderPath);
            return;
        }

        // If currently on paste view and transitioning between pastes:
        if (route.view === 'paste' && activeView === 'paste' && pasteInstance) {
            await pasteInstance.selectPaste(route.id);
            return;
        }

        activeView = route.view;
        dashboardInstance = null;
        pasteInstance = null;

        if (route.view === 'dashboard') {
            dashboardInstance = await views.dashboard(route.folderId, route.folderPath);
        } else if (route.view === 'paste') {
            pasteInstance = await views.paste(route.id);
        } else {
            await views[route.view]();
        }
        return;
    }

    activeView = 'dashboard';
    dashboardInstance = null;
    pasteInstance = null;
    dashboardInstance = await views.dashboard(null, null);
};

initTheme();
initCommandPalette({ showToast });
window.addEventListener('hashchange', router);
router();

