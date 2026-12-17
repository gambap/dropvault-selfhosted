/**
 * IIS 10 Windows Server Default Page Handler
 * Collects the hidden click sequence. Validation happens only on the Worker.
 */

const _GRID_MAP = [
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
    for (const [gx, gy, gw, gh, id] of _GRID_MAP) {
        if (x >= gx && x <= gx + gw && y >= gy && y <= gy + gh) {
            return id;
        }
    }
    return null;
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
