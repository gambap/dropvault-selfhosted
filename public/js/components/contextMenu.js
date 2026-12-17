import { escapeHtml } from '../utils/packagerTemplate.js';

let activeCleanup = null;

export function closeContextMenu() {
    document.getElementById('dv-context-menu')?.remove();
    if (activeCleanup) {
        activeCleanup();
        activeCleanup = null;
    }
}

/**
 * Displays a macOS-style floating context menu clamped inside the viewport.
 * Items: { label, icon?, danger?, divider?, onSelect }
 */
export function showContextMenu({ x, y, title = '', items = [] }) {
    closeContextMenu();
    if (!items.length) return;

    const menu = document.createElement('div');
    menu.id = 'dv-context-menu';
    menu.className = 'dv-context-menu';
    menu.setAttribute('role', 'menu');

    const rowsHtml = items.map((item, idx) => {
        if (item.divider) return '<div class="dv-ctx-divider" role="separator"></div>';
        return `
            <button type="button" class="dv-ctx-item ${item.danger ? 'danger' : ''}" data-ctx-idx="${idx}" role="menuitem">
                ${item.icon ? `<span class="dv-ctx-icon">${item.icon}</span>` : ''}
                <span class="dv-ctx-label">${escapeHtml(item.label)}</span>
            </button>
        `;
    }).join('');

    menu.innerHTML = `
        ${title ? `<div class="dv-ctx-header" title="${escapeHtml(title)}">${escapeHtml(title)}</div>` : ''}
        ${rowsHtml}
    `;

    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    document.body.appendChild(menu);

    // Clamp cleanly within viewport bounds
    const rect = menu.getBoundingClientRect();
    const pad = 10;
    const clampedX = Math.min(Math.max(pad, x), Math.max(pad, window.innerWidth - rect.width - pad));
    const clampedY = Math.min(Math.max(pad, y), Math.max(pad, window.innerHeight - rect.height - pad));
    menu.style.left = `${clampedX}px`;
    menu.style.top = `${clampedY}px`;

    menu.querySelectorAll('.dv-ctx-item').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const item = items[Number(btn.dataset.ctxIdx)];
            closeContextMenu();
            item?.onSelect?.();
        });
    });

    const onDown = (e) => { if (!menu.contains(e.target)) closeContextMenu(); };
    const onKey = (e) => { if (e.key === 'Escape') closeContextMenu(); };
    const onScroll = () => closeContextMenu();

    setTimeout(() => {
        document.addEventListener('pointerdown', onDown);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', onScroll);
        window.addEventListener('scroll', onScroll, true);
    }, 0);

    activeCleanup = () => {
        document.removeEventListener('pointerdown', onDown);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('resize', onScroll);
        window.removeEventListener('scroll', onScroll, true);
    };
}
