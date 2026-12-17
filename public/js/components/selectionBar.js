import { icons } from '../utils/icons.js';

export function renderSelectionBar(container, state, handlers) {
    const count = state.selectedItems.size;
    if (count === 0) {
        container.style.display = 'none';
        return;
    }

    const isSingleFile = count === 1 && Array.from(state.selectedItems)[0].startsWith('file_');

    container.style.display = 'flex';
    container.innerHTML = `
        <div class="selection-floating-dock flex items-center justify-between">
            <div class="flex items-center gap-3">
                <span class="selection-badge">
                    <span class="selection-pulse"></span>
                    <strong>${count}</strong> item${count > 1 ? 's' : ''} selected
                </span>
                <div class="selection-divider"></div>
                <button class="btn btn-ghost btn-sm" id="btn-select-all" title="Select all items in folder">
                    <span>${icons.check}</span>
                    <span>Select All</span>
                </button>
                <button class="btn btn-ghost btn-sm" id="btn-clear-selection" title="Clear selection">
                    <span>${icons.x}</span>
                    <span>Deselect</span>
                </button>
            </div>
            <div class="flex items-center gap-2">
                ${isSingleFile ? `
                    <button id="btn-cli-selected" class="btn btn-secondary btn-sm" title="Copy CLI download (curl / iwr)">
                        <span>${icons.terminal}</span>
                        <span>CLI Commands</span>
                    </button>
                ` : ''}
                <button id="btn-download-selected" class="btn btn-secondary btn-sm">
                    <span>${icons.package}</span>
                    <span>Download ZIP</span>
                </button>
                <button id="btn-delete-selected" class="btn btn-danger btn-sm" title="Delete selected items">
                    <span>${icons.trash2}</span>
                    <span>Delete</span>
                </button>
            </div>
        </div>
    `;

    container.querySelector('#btn-clear-selection').addEventListener('click', handlers.onClearSelection);
    container.querySelector('#btn-select-all').addEventListener('click', handlers.onSelectAll);
    container.querySelector('#btn-download-selected').addEventListener('click', handlers.onDownloadSelected);
    if (isSingleFile && handlers.onCliSelected) {
        container.querySelector('#btn-cli-selected')?.addEventListener('click', handlers.onCliSelected);
    }
    if (handlers.onDeleteSelected) {
        container.querySelector('#btn-delete-selected').addEventListener('click', handlers.onDeleteSelected);
    }
}
