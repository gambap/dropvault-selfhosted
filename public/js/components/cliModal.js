import { icons } from '../utils/icons.js';
import { formatSize } from '../utils/formatters.js';

function escapeHTML(str) {
    return String(str == null ? '' : str).replace(/[&<>'"]/g,
        tag => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            "'": '&#39;',
            '"': '&quot;'
        }[tag])
    );
}

// Output filename: no path separators (curl -o "../x" would write outside
// the cwd), no control characters, no leading dots.
function sanitizeFilename(name) {
    const clean = String(name || '')
        .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
        .replace(/^\.+/, '')
        .trim();
    return clean || 'file.bin';
}

// Single-quoted literals: nothing inside is expanded by the shell.
function shQuote(s) {
    return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function psQuote(s) {
    // PowerShell also treats curly single quotes as quote characters.
    return "'" + String(s).replace(/['\u2018\u2019\u201A\u201B]/g, q => q + q) + "'";
}

function cmdQuote(s) {
    // cmd.exe has no escape inside quotes; drop the characters it would
    // interpret (" ends the string, % expands variables).
    return `"${String(s).replace(/["%]/g, '_')}"`;
}

/**
 * Opens a modal with ready-to-run curl and PowerShell (iwr) commands
 * to download a specific file via CLI.
 */
export async function openCliModal(file, api, showToast, showModal, hideModal) {
    // Initial loading modal while resolving public download URL
    showModal(`
        <div class="modal-header-row flex items-center justify-between mb-3">
            <div class="flex items-center gap-2.5">
                <div class="cli-modal-icon">${icons.terminal}</div>
                <div>
                    <h3 class="modal-title">CLI Download Commands</h3>
                    <p class="modal-subtitle">Resolving download link for <strong>${escapeHTML(file.name)}</strong>...</p>
                </div>
            </div>
            <button class="modal-close-trigger" aria-label="Close" id="cli-modal-close-init">
                ${icons.x}
            </button>
        </div>
        <div style="padding: 2rem 0; text-align: center; color: var(--text-muted);">
            <div style="display: inline-block; animation: syncPulse 1s infinite alternate;">${icons.refreshCw || icons.power}</div>
            <div style="margin-top: 0.5rem; font-size: 0.85rem;">Generating secure public link...</div>
        </div>
    `);

    document.getElementById('cli-modal-close-init')?.addEventListener('click', hideModal);

    let downloadUrl = '';
    try {
        if (file.custom_url_path) {
            const path = file.custom_url_path.startsWith('/') ? file.custom_url_path : `/${file.custom_url_path}`;
            downloadUrl = `${location.origin}${path}`;
        } else if (file.token) {
            downloadUrl = `${location.origin}/s/${file.token}`;
        } else {
            // Reuse an existing non-expiring link instead of minting a new
            // permanent share every time the dialog is opened.
            let token = null;
            try {
                const { shares } = await api.getShares();
                token = (shares || []).find(s => s.file_id === file.id && !s.expires_at)?.token || null;
            } catch (_) {}
            if (!token) token = (await api.createShare(file.id)).token;
            downloadUrl = `${location.origin}/s/${token}`;
        }
        // Encrypted files serve a decrypt page unless the raw bytes are asked for.
        if (file.is_encrypted) {
            downloadUrl += (downloadUrl.includes('?') ? '&' : '?') + 'raw=1';
        }
    } catch (err) {
        showToast('Failed to generate download link', 'error');
        hideModal();
        return;
    }

    const defaultFilename = sanitizeFilename(file.name);

    function buildCommands(filename, url) {
        return {
            curlStandard: `curl -L -o ${shQuote(filename)} ${shQuote(url)}`,
            curlShorthand: `curl -LO ${shQuote(url)}`,
            curlSilent: `curl -sSL -o ${shQuote(filename)} ${shQuote(url)}`,
            iwrStandard: `iwr -Uri ${psQuote(url)} -OutFile ${psQuote(filename)}`,
            iwrShorthand: `iwr ${psQuote(url)} -OutFile ${psQuote(filename)}`,
            irmStandard: `irm ${psQuote(url)} -OutFile ${psQuote(filename)}`,
            wgetStandard: `wget -O ${shQuote(filename)} ${shQuote(url)}`,
            certutilStandard: `certutil -urlcache -split -f ${cmdQuote(url)} ${cmdQuote(filename)}`
        };
    }

    function renderModalBody(currentFilename) {
        const cmds = buildCommands(currentFilename, downloadUrl);

        return `
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.terminal}</div>
                    <div>
                        <h3 class="modal-title">CLI Download Commands</h3>
                        <p class="modal-subtitle">Download via terminal on Windows, Linux, or macOS</p>
                    </div>
                </div>
                <button class="modal-close-trigger" aria-label="Close" id="cli-modal-close-btn">
                    ${icons.x}
                </button>
            </div>

            <div class="cli-file-info-bar mb-3">
                <div class="flex items-center justify-between">
                    <span class="cli-info-name" title="${escapeHTML(file.name)}">
                        ${file.is_encrypted ? `<span class="lock-indicator-inline mr-1">${icons.lock}</span>` : ''}
                        ${escapeHTML(file.name)}
                    </span>
                    <span class="cli-info-size">${file.size ? formatSize(file.size) : 'File'}</span>
                </div>
                <div class="cli-url-preview mt-1.5 flex items-center justify-between">
                    <span class="cli-url-text" title="${escapeHTML(downloadUrl)}">${escapeHTML(downloadUrl)}</span>
                    <button class="btn btn-ghost btn-sm cli-copy-url-btn" id="cli-copy-url-btn" title="Copy raw URL">
                        ${icons.copy} <span>Copy URL</span>
                    </button>
                </div>
            </div>

            <div class="input-field-group mb-3">
                <label class="field-label" style="font-size: 0.75rem;">Target Filename on Destination</label>
                <input type="text" id="cli-target-filename" class="form-input form-input-sm" value="${escapeHTML(currentFilename)}" placeholder="output_filename">
            </div>

            <!-- Command Tabs -->
            <div class="segmented-control mb-3" id="cli-tabs-control">
                <button type="button" class="segment-btn active" data-tab="curl">
                    <span>cURL</span>
                </button>
                <button type="button" class="segment-btn" data-tab="iwr">
                    <span>PowerShell (iwr)</span>
                </button>
                <button type="button" class="segment-btn" data-tab="other">
                    <span>Wget & Certutil</span>
                </button>
            </div>

            <!-- cURL Tab -->
            <div class="cli-tab-content" id="tab-curl">
                <div class="cli-command-card">
                    <div class="cli-command-header">
                        <span class="cli-command-title">cURL (Follow Redirects + Output File)</span>
                        <span class="cli-command-badge">Linux / macOS / Windows</span>
                    </div>
                    <div class="cli-code-box">
                        <code class="cli-code-text" data-cmd-key="curlStandard">${escapeHTML(cmds.curlStandard)}</code>
                        <button class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-cmd-key="curlStandard" data-cmd="${escapeHTML(cmds.curlStandard)}">
                            ${icons.copy} <span>Copy</span>
                        </button>
                    </div>
                </div>

                <div class="cli-command-card">
                    <div class="cli-command-header">
                        <span class="cli-command-title">cURL (Shorthand - Remote Filename)</span>
                        <span class="cli-command-badge">Quick one-liner</span>
                    </div>
                    <div class="cli-code-box">
                        <code class="cli-code-text" data-cmd-key="curlShorthand">${escapeHTML(cmds.curlShorthand)}</code>
                        <button class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-cmd-key="curlShorthand" data-cmd="${escapeHTML(cmds.curlShorthand)}">
                            ${icons.copy} <span>Copy</span>
                        </button>
                    </div>
                </div>

                <div class="cli-command-card">
                    <div class="cli-command-header">
                        <span class="cli-command-title">cURL (Silent Mode with Errors)</span>
                        <span class="cli-command-badge">Scripts & Automation</span>
                    </div>
                    <div class="cli-code-box">
                        <code class="cli-code-text" data-cmd-key="curlSilent">${escapeHTML(cmds.curlSilent)}</code>
                        <button class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-cmd-key="curlSilent" data-cmd="${escapeHTML(cmds.curlSilent)}">
                            ${icons.copy} <span>Copy</span>
                        </button>
                    </div>
                </div>
            </div>

            <!-- PowerShell Tab -->
            <div class="cli-tab-content hidden" id="tab-iwr">
                <div class="cli-command-card">
                    <div class="cli-command-header">
                        <span class="cli-command-title">PowerShell iwr (Invoke-WebRequest)</span>
                        <span class="cli-command-badge">Windows PS 5.1+ / PS 7+</span>
                    </div>
                    <div class="cli-code-box">
                        <code class="cli-code-text" data-cmd-key="iwrStandard">${escapeHTML(cmds.iwrStandard)}</code>
                        <button class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-cmd-key="iwrStandard" data-cmd="${escapeHTML(cmds.iwrStandard)}">
                            ${icons.copy} <span>Copy</span>
                        </button>
                    </div>
                </div>

                <div class="cli-command-card">
                    <div class="cli-command-header">
                        <span class="cli-command-title">PowerShell iwr (Positional Shorthand)</span>
                        <span class="cli-command-badge">Fast Console</span>
                    </div>
                    <div class="cli-code-box">
                        <code class="cli-code-text" data-cmd-key="iwrShorthand">${escapeHTML(cmds.iwrShorthand)}</code>
                        <button class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-cmd-key="iwrShorthand" data-cmd="${escapeHTML(cmds.iwrShorthand)}">
                            ${icons.copy} <span>Copy</span>
                        </button>
                    </div>
                </div>

                <div class="cli-command-card">
                    <div class="cli-command-header">
                        <span class="cli-command-title">PowerShell irm (Invoke-RestMethod)</span>
                        <span class="cli-command-badge">REST / Modern PS</span>
                    </div>
                    <div class="cli-code-box">
                        <code class="cli-code-text" data-cmd-key="irmStandard">${escapeHTML(cmds.irmStandard)}</code>
                        <button class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-cmd-key="irmStandard" data-cmd="${escapeHTML(cmds.irmStandard)}">
                            ${icons.copy} <span>Copy</span>
                        </button>
                    </div>
                </div>
            </div>

            <!-- Other Tab (Wget / Certutil) -->
            <div class="cli-tab-content hidden" id="tab-other">
                <div class="cli-command-card">
                    <div class="cli-command-header">
                        <span class="cli-command-title">Wget</span>
                        <span class="cli-command-badge">Linux / Unix</span>
                    </div>
                    <div class="cli-code-box">
                        <code class="cli-code-text" data-cmd-key="wgetStandard">${escapeHTML(cmds.wgetStandard)}</code>
                        <button class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-cmd-key="wgetStandard" data-cmd="${escapeHTML(cmds.wgetStandard)}">
                            ${icons.copy} <span>Copy</span>
                        </button>
                    </div>
                </div>

                <div class="cli-command-card">
                    <div class="cli-command-header">
                        <span class="cli-command-title">certutil (Windows Built-in Binary)</span>
                        <span class="cli-command-badge">Legacy Windows CMD</span>
                    </div>
                    <div class="cli-code-box">
                        <code class="cli-code-text" data-cmd-key="certutilStandard">${escapeHTML(cmds.certutilStandard)}</code>
                        <button class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-cmd-key="certutilStandard" data-cmd="${escapeHTML(cmds.certutilStandard)}">
                            ${icons.copy} <span>Copy</span>
                        </button>
                    </div>
                </div>
            </div>

            <div class="flex justify-end mt-4">
                <button type="button" class="btn btn-ghost" id="cli-modal-done-btn">Done</button>
            </div>
        `;
    }

    function attachModalEvents(currentFilename) {
        showModal(renderModalBody(currentFilename));

        document.getElementById('cli-modal-close-btn')?.addEventListener('click', hideModal);
        document.getElementById('cli-modal-done-btn')?.addEventListener('click', hideModal);

        // Copy raw URL
        document.getElementById('cli-copy-url-btn')?.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(downloadUrl);
                showToast('Download URL copied to clipboard');
            } catch {
                showToast('Failed to copy URL', 'error');
            }
        });

        // Tab switching
        const tabsControl = document.getElementById('cli-tabs-control');
        tabsControl?.querySelectorAll('.segment-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                tabsControl.querySelectorAll('.segment-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                const targetTab = btn.dataset.tab;
                document.querySelectorAll('.cli-tab-content').forEach(c => c.classList.add('hidden'));
                document.getElementById(`tab-${targetTab}`)?.classList.remove('hidden');
            });
        });

        // Copy command buttons
        document.querySelectorAll('.cli-copy-cmd-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const cmd = btn.dataset.cmd;
                try {
                    await navigator.clipboard.writeText(cmd);
                    btn.classList.add('btn-success');
                    btn.innerHTML = `${icons.check} <span>Copied!</span>`;
                    showToast('Command copied to clipboard!');
                    setTimeout(() => {
                        btn.classList.remove('btn-success');
                        btn.innerHTML = `${icons.copy} <span>Copy</span>`;
                    }, 1800);
                } catch {
                    showToast('Failed to copy command', 'error');
                }
            });
        });

        // Filename edit reactivity
        const filenameInput = document.getElementById('cli-target-filename');
        if (filenameInput) {
            // Update the commands in place: re-rendering the modal on every
            // keystroke trimmed spaces, reset empty input and moved the cursor.
            filenameInput.addEventListener('input', (e) => {
                const cmds = buildCommands(sanitizeFilename(e.target.value || file.name), downloadUrl);
                document.querySelectorAll('.cli-code-text[data-cmd-key]').forEach(el => {
                    el.textContent = cmds[el.dataset.cmdKey];
                });
                document.querySelectorAll('.cli-copy-cmd-btn[data-cmd-key]').forEach(btn => {
                    btn.dataset.cmd = cmds[btn.dataset.cmdKey];
                });
            });
        }
    }

    attachModalEvents(defaultFilename);
}
