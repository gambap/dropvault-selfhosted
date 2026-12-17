/**
 * IIS 10 Windows Server Default Page Handler + Interactive Decoy Pattern Picker
 * Collects the hidden 3-tile click sequence. Validation happens only on the server.
 */

export const DECOY_GRID_MAP = [
    [16, 162, 105, 105, 'R0C0'],
    [226, 162, 105, 105, 'R0C2'],
    [331, 162, 105, 105, 'R0C3'],
    [69, 267, 53, 53, 'R1C0_5'],
    [122, 215, 104, 105, 'R1C1'],
    [226, 267, 54, 53, 'R1C2'],
    [69, 320, 105, 105, 'R2C0_5'],
    [280, 267, 106, 105, 'R1C2_5'],
    [386, 267, 105, 105, 'R1C3_5'],
    [491, 267, 105, 105, 'R1C4_5'],
    [811, 320, 53, 53, 'R2C7_5'],
    [226, 425, 54, 53, 'R2C2'],
    [280, 372, 106, 105, 'R2C2_5'],
    [386, 372, 105, 105, 'R2C3_5'],
    [491, 372, 105, 105, 'R2C4_5'],
    [596, 372, 105, 105, 'R2C5_5'],
    [701, 372, 105, 105, 'R2C6_5'],
    [280, 477, 106, 105, 'R3C2'],
    [386, 477, 105, 105, 'R3C3'],
    [596, 477, 53, 53, 'R3C5_5'],
    [649, 477, 52, 53, 'R3C6'],
    [596, 530, 53, 52, 'R3C5_5B']
];

function _resolveGrid(x, y) {
    for (const [gx, gy, gw, gh, id] of DECOY_GRID_MAP) {
        if (x >= gx && x <= gx + gw && y >= gy && y <= gy + gh) {
            return id;
        }
    }
    return null;
}

/**
 * Mounts an interactive IIS mosaic pattern picker inside `containerEl`.
 * Lets the admin click any 3 valid tiles in order to choose their unique unlock sequence.
 */
export function mountDecoyPatternPicker(containerEl, { onChange } = {}) {
    let sequence = [];

    containerEl.innerHTML = `
        <div class="decoy-picker-root">
            <div class="decoy-picker-stage" id="dv-decoy-stage">
                <img src="/iisstart.png" alt="IIS Windows Server Decoy" class="decoy-picker-img" draggable="false">
                <div class="decoy-picker-overlay">
                    ${DECOY_GRID_MAP.map(([gx, gy, gw, gh, id]) => `
                        <button
                            type="button"
                            class="decoy-tile"
                            data-tile-id="${id}"
                            title="Tile ${id}"
                            style="left:${(gx / 960 * 100).toFixed(4)}%;top:${(gy / 600 * 100).toFixed(4)}%;width:${(gw / 960 * 100).toFixed(4)}%;height:${(gh / 600 * 100).toFixed(4)}%;"
                        ></button>
                    `).join('')}
                </div>
            </div>
            <div class="decoy-picker-bar">
                <div class="decoy-picker-steps" id="dv-decoy-steps">
                    <span class="decoy-step-pill" data-step="0">1. Click a tile</span>
                    <span class="decoy-step-pill" data-step="1">2. Click a tile</span>
                    <span class="decoy-step-pill" data-step="2">3. Click a tile</span>
                </div>
                <div class="decoy-picker-actions">
                    <button type="button" class="btn btn-secondary btn-sm" id="dv-decoy-undo" disabled>Undo</button>
                    <button type="button" class="btn btn-secondary btn-sm" id="dv-decoy-reset" disabled>Reset</button>
                </div>
            </div>
        </div>
    `;

    const tileButtons = Array.from(containerEl.querySelectorAll('.decoy-tile'));
    const stepPills = Array.from(containerEl.querySelectorAll('.decoy-step-pill'));
    const undoBtn = containerEl.querySelector('#dv-decoy-undo');
    const resetBtn = containerEl.querySelector('#dv-decoy-reset');

    const syncUI = () => {
        // Group step numbers per tile (supports clicking the same tile multiple times)
        const stepsByTile = new Map();
        sequence.forEach((tileId, idx) => {
            if (!stepsByTile.has(tileId)) stepsByTile.set(tileId, []);
            stepsByTile.get(tileId).push(idx + 1);
        });

        for (const btn of tileButtons) {
            const id = btn.dataset.tileId;
            const picks = stepsByTile.get(id);
            if (picks && picks.length > 0) {
                btn.classList.add('is-selected');
                btn.innerHTML = `<span class="decoy-tile-badge">${picks.join(' · ')}</span>`;
            } else {
                btn.classList.remove('is-selected');
                btn.innerHTML = '';
            }
            btn.classList.toggle('is-locked', sequence.length >= 3 && !picks);
        }

        stepPills.forEach((pill, i) => {
            const tile = sequence[i];
            if (tile) {
                pill.classList.add('is-filled');
                pill.textContent = `${i + 1}. ${tile}`;
            } else {
                pill.classList.remove('is-filled');
                pill.textContent = i === sequence.length ? `${i + 1}. Click a tile` : `${i + 1}. —`;
            }
        });

        undoBtn.disabled = sequence.length === 0;
        resetBtn.disabled = sequence.length === 0;
        if (typeof onChange === 'function') {
            onChange([...sequence]);
        }
    };

    for (const btn of tileButtons) {
        btn.addEventListener('click', () => {
            if (sequence.length >= 3) return;
            sequence.push(btn.dataset.tileId);
            syncUI();
        });
    }

    undoBtn.addEventListener('click', () => {
        if (sequence.length === 0) return;
        sequence.pop();
        syncUI();
    });

    resetBtn.addEventListener('click', () => {
        sequence = [];
        syncUI();
    });

    syncUI();

    return {
        getSequence: () => [...sequence],
        reset: () => {
            sequence = [];
            syncUI();
        }
    };
}

export function renderDecoy(appEl, onUnlock) {
    document.title = 'IIS Windows Server';
    document.body.classList.add('iis-decoy-mode');

    let clickBuffer = [];
    let resetTimer = null;

    const clearBuffer = () => {
        clickBuffer = [];
        if (resetTimer) clearTimeout(resetTimer);
    };

    appEl.innerHTML = `
        <div id="container">
            <a href="http://go.microsoft.com/fwlink/?linkid=66138&amp;clcid=0x409" id="iis-link">
                <img src="./IIS Windows Server_files/iisstart.png" onerror="if (this.src.indexOf('iisstart.png') === -1 || this.src.indexOf('IIS') !== -1) this.src='/iisstart.png';" alt="IIS" width="960" height="600" id="iis-img">
            </a>
        </div>
    `;

    const img = document.getElementById('iis-img');
    const link = document.getElementById('iis-link');

    if (link) {
        link.addEventListener('click', (e) => {
            e.preventDefault();
        });
    }

    if (img) {
        img.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (resetTimer) clearTimeout(resetTimer);
            resetTimer = setTimeout(clearBuffer, 15000);

            const rect = img.getBoundingClientRect();
            if (!rect.width || !rect.height) return;

            const scaleX = 960 / rect.width;
            const scaleY = 600 / rect.height;
            const clickX = (e.clientX - rect.left) * scaleX;
            const clickY = (e.clientY - rect.top) * scaleY;

            const cellId = _resolveGrid(clickX, clickY);
            if (!cellId) {
                clearBuffer();
                return;
            }

            clickBuffer.push(cellId);
            if (clickBuffer.length > 3) {
                clickBuffer.shift();
            }

            if (clickBuffer.length === 3) {
                const sequence = [...clickBuffer];
                clearBuffer();
                try {
                    await onUnlock(sequence);
                } catch {
                    // Deliberately stay indistinguishable from the real IIS page.
                }
            }
        });
    }

    const container = document.getElementById('container');
    if (container) {
        container.addEventListener('click', (e) => {
            if (e.target === container) {
                clearBuffer();
            }
        });
    }
}
