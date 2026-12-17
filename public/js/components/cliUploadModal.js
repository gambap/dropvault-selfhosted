import { icons } from '../utils/icons.js';
import { formatSize } from '../utils/formatters.js';
import { escapeHtml } from '../utils/packagerTemplate.js';
import { bindModalBackdropClose } from './ui.js';

function shQuote(s) {
    return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function psQuote(s) {
    return "'" + String(s).replace(/['\u2018\u2019\u201A\u201B]/g, q => q + q) + "'";
}

function cmdQuote(s) {
    return `"${String(s).replace(/["%]/g, '_')}"`;
}

function normalizeLocalPath(localPath) {
    return String(localPath || '')
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim();
}

function extractBasename(localPath) {
    const cleaned = normalizeLocalPath(localPath).replace(/[\\/]+$/, '');
    const parts = cleaned.split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
}

function detectInitialTab(localPath) {
    const p = normalizeLocalPath(localPath);
    if (p.startsWith('/') || p.startsWith('~/')) return 'linux';
    return 'powershell';
}

export function buildCliUploadScripts(localPath, uploadUrl) {
    const p = normalizeLocalPath(localPath) || '/path/to/file';
    const u = String(uploadUrl || '').trim();

    // PowerShell: chunked streaming (any size, PS 5.1+ & PS 7+, TLS 1.2 safe, stops on any error, live progress)
    // NOTE: Assign $chunk inside an if/else statement (never `$chunk = if (...)`), because capturing a byte[]
    // from a pipeline expression unrolls it into Object[], causing Invoke-RestMethod to stringify every byte as text.
    const psChunked =
        `& { $ErrorActionPreference = 'Stop'; ` +
        `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; ` +
        `$p = ${psQuote(p)}; $u = ${psQuote(u)}; $cs = 8388608; ` +
        `$fi = Get-Item -LiteralPath $p; $sz = $fi.Length; ` +
        `irm -Method Post "$u/init" -Headers @{'X-File-Size'=$sz} -Body '' | Out-Null; ` +
        `$fs = [IO.File]::OpenRead($fi.FullName); ` +
        `try { $buf = New-Object byte[] $cs; $n = 1; [long]$sent = 0; ` +
        `while ($true) { ` +
        `$got = 0; while ($got -lt $cs -and ($r = $fs.Read($buf, $got, $cs - $got)) -gt 0) { $got += $r }; ` +
        `if ($got -eq 0) { break }; ` +
        `if ($got -eq $cs) { $chunk = $buf } else { $chunk = New-Object byte[] $got; [Array]::Copy($buf, $chunk, $got) }; ` +
        `irm -Method Put "$u/part/$n" -Body $chunk -ContentType 'application/octet-stream' | Out-Null; ` +
        `$sent += $got; $pct = if ($sz -gt 0) { [int](([double]$sent * 100) / $sz) } else { 100 }; ` +
        `Write-Progress -Activity "Uploading $($fi.Name)" -Status "$pct pct" -PercentComplete $pct; $n++ } ` +
        `} finally { if ($fs) { $fs.Close() } }; irm -Method Post "$u/complete" -Body '' }`;

    // PowerShell quick one-liner (<= 100 MB)
    const psSimple =
        `& { $ErrorActionPreference = 'Stop'; ` +
        `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; ` +
        `irm -Method Put -InFile ${psQuote(p)} -Uri ${psQuote(u)} -ContentType 'application/octet-stream' }`;

    // CMD: built-in curl.exe on Win10/11 (<= 100 MB, streams from disk with live progress)
    const cmdCurl = `curl.exe -# -T ${cmdQuote(p)} ${cmdQuote(u)}`;

    // CMD: large file (> 100 MB) chunked upload via PowerShell invoked from cmd.exe (no % signs to avoid cmd expansion)
    const psForCmd = psChunked.replace(/"/g, '\\"');
    const cmdChunked = `powershell -NoProfile -ExecutionPolicy Bypass -Command "${psForCmd}"`;

    // Linux / macOS: simple curl -T one-liner (<= 100 MB, streams from disk)
    const linuxCurl = `curl -# -T ${shQuote(p)} ${shQuote(u)}`;

    // Linux / macOS: portable POSIX chunked script in subshell with set -e (any size, zero jq)
    const linuxChunked =
        `( set -e; f=${shQuote(p)}; u=${shQuote(u)}; ` +
        `sz=$(wc -c < "$f" | tr -d '[:space:]'); ` +
        `curl -fsS -X POST -H "X-File-Size: $sz" -H 'Content-Length: 0' "$u/init" >/dev/null; ` +
        `n=1; off=0; while [ "$off" -lt "$sz" ]; do ` +
        `dd if="$f" bs=65536 skip=$(((n-1)*128)) count=128 2>/dev/null | ` +
        `curl -fsS -X PUT --data-binary @- -H 'Content-Type: application/octet-stream' "$u/part/$n" >/dev/null; ` +
        `off=$((off+8388608)); [ "$off" -gt "$sz" ] && off=$sz; ` +
        `printf '\\rUploading: %d%% (%d/%d bytes)' $((off*100/sz)) "$off" "$sz"; n=$((n+1)); done; ` +
        `echo; curl -fsS -X POST -H 'Content-Length: 0' "$u/complete" )`;

    return {
        psChunked,
        psSimple,
        cmdCurl,
        cmdChunked,
        linuxCurl,
        linuxChunked,
    };
}

function statusBadgeLabel(placement) {
    if (placement.status === 'completed') return 'Completed · 100%';
    if (placement.status === 'uploading') return `Uploading · ${placement.percent}%`;
    if (placement.status === 'failed') return 'Failed';
    if (placement.status === 'expired') return 'Expired';
    return 'Waiting for CLI...';
}

function formatExpiryShort(iso) {
    const ms = Date.parse(iso) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) return 'Expired';
    const mins = Math.round(ms / 60000);
    if (mins < 60) return `Expires in ${mins}m`;
    const hrs = Math.round(mins / 60);
    return `Expires in ${hrs}h`;
}

export function openCliUploadModal(
    {
        api,
        allFoldersCache = [],
        currentFolderId = null,
        existingPlacement = null,
        onCreated = () => {},
        onCompleted = () => {},
        onCancelled = () => {},
    },
    { showModal, hideModal, showToast }
) {
    let pollTimer = null;
    const stopModalPoll = () => {
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
    };

    const closeAll = () => {
        stopModalPoll();
        hideModal();
    };

    const renderScriptsStep = (placement) => {
        stopModalPoll();
        const uploadUrl = `${location.origin}/u/${placement.token}`;
        let currentLocalPath = placement.local_path || '';
        const initialTab = detectInitialTab(currentLocalPath);
        const scripts = buildCliUploadScripts(currentLocalPath, uploadUrl);

        showModal(`
            <div class="cli-upload-modal">
                <div class="modal-header-row flex items-center justify-between mb-3">
                    <div class="flex items-center gap-2.5">
                        <div class="cli-modal-icon">${icons.terminal}</div>
                        <div>
                            <h3 class="modal-title">CLI Upload Scripts</h3>
                            <p class="modal-subtitle">Run on the source machine to upload directly into DropVault</p>
                        </div>
                    </div>
                    <button type="button" class="modal-close-trigger" id="cli-up-close" aria-label="Close">
                        ${icons.x}
                    </button>
                </div>

                <!-- Live Placement Status Card inside Modal -->
                <div class="cli-up-live-card status-${escapeHtml(placement.status)}" id="cli-up-live-card">
                    <div class="flex items-center justify-between gap-2 mb-1.5">
                        <div class="flex items-center gap-2" style="min-width:0;">
                            <span class="cli-up-pulse-dot" id="cli-up-pulse-dot"></span>
                            <strong class="cli-up-live-name" title="${escapeHtml(placement.name)}">${escapeHtml(placement.name)}</strong>
                        </div>
                        <span class="cli-up-status-pill" id="cli-up-status-pill">${escapeHtml(statusBadgeLabel(placement))}</span>
                    </div>
                    <div class="upload-progress-bg mb-1.5">
                        <div class="upload-progress-bar" id="cli-up-progress-bar" style="width:${placement.percent}%;"></div>
                    </div>
                    <div class="flex items-center justify-between gap-2 cli-up-live-meta">
                        <span id="cli-up-bytes-text">${
                            placement.total_bytes != null
                                ? `${formatSize(placement.bytes_uploaded)} / ${formatSize(placement.total_bytes)}`
                                : placement.bytes_uploaded > 0
                                    ? `${formatSize(placement.bytes_uploaded)} uploaded`
                                    : 'Listening for incoming transfer...'
                        }</span>
                        <span>${escapeHtml(formatExpiryShort(placement.expires_at))}</span>
                    </div>
                </div>

                <!-- Editable Local Path + Raw Upload URL -->
                <div class="input-field-group mt-3 mb-2">
                    <label class="field-label" for="cli-up-edit-path" style="font-size: 0.75rem;">Local File Path on Source Machine</label>
                    <input type="text" id="cli-up-edit-path" class="form-input form-input-sm" value="${escapeHtml(currentLocalPath)}" spellcheck="false">
                </div>

                <div class="cli-url-preview mb-3 flex items-center justify-between">
                    <span class="cli-url-text" title="${escapeHtml(uploadUrl)}">${escapeHtml(uploadUrl)}</span>
                    <button type="button" class="btn btn-ghost btn-sm cli-copy-url-btn" id="cli-up-copy-url" title="Copy upload URL">
                        ${icons.copy} <span>Copy URL</span>
                    </button>
                </div>

                <!-- Shell Tabs -->
                <div class="segmented-control mb-3" id="cli-up-tabs">
                    <button type="button" class="segment-btn ${initialTab === 'powershell' ? 'active' : ''}" data-tab="powershell">
                        <span>PowerShell</span>
                    </button>
                    <button type="button" class="segment-btn ${initialTab === 'cmd' ? 'active' : ''}" data-tab="cmd">
                        <span>CMD</span>
                    </button>
                    <button type="button" class="segment-btn ${initialTab === 'linux' ? 'active' : ''}" data-tab="linux">
                        <span>Linux / macOS</span>
                    </button>
                </div>

                <!-- PowerShell Tab -->
                <div class="cli-tab-content ${initialTab === 'powershell' ? '' : 'hidden'}" id="cli-up-tab-powershell">
                    <div class="cli-command-card">
                        <div class="cli-command-header">
                            <span class="cli-command-title">PowerShell Chunked (Any Size · Live % Progress)</span>
                            <span class="cli-command-badge">Recommended · PS 5.1+ / 7+</span>
                        </div>
                        <div class="cli-code-box">
                            <code class="cli-code-text" data-script-key="psChunked">${escapeHtml(scripts.psChunked)}</code>
                            <button type="button" class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-script-key="psChunked">
                                ${icons.copy} <span>Copy</span>
                            </button>
                        </div>
                    </div>
                    <div class="cli-command-card">
                        <div class="cli-command-header">
                            <span class="cli-command-title">PowerShell Quick One-Liner</span>
                            <span class="cli-command-badge">Files ≤ 100 MB</span>
                        </div>
                        <div class="cli-code-box">
                            <code class="cli-code-text" data-script-key="psSimple">${escapeHtml(scripts.psSimple)}</code>
                            <button type="button" class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-script-key="psSimple">
                                ${icons.copy} <span>Copy</span>
                            </button>
                        </div>
                    </div>
                </div>

                <!-- CMD Tab -->
                <div class="cli-tab-content ${initialTab === 'cmd' ? '' : 'hidden'}" id="cli-up-tab-cmd">
                    <div class="cli-command-card">
                        <div class="cli-command-header">
                            <span class="cli-command-title">CMD (Built-in curl.exe · Live % Progress)</span>
                            <span class="cli-command-badge">Windows 10/11 · ≤ 100 MB</span>
                        </div>
                        <div class="cli-code-box">
                            <code class="cli-code-text" data-script-key="cmdCurl">${escapeHtml(scripts.cmdCurl)}</code>
                            <button type="button" class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-script-key="cmdCurl">
                                ${icons.copy} <span>Copy</span>
                            </button>
                        </div>
                    </div>
                    <div class="cli-command-card">
                        <div class="cli-command-header">
                            <span class="cli-command-title">CMD Large File Chunked (Any Size)</span>
                            <span class="cli-command-badge">Via PowerShell from CMD</span>
                        </div>
                        <div class="cli-code-box">
                            <code class="cli-code-text" data-script-key="cmdChunked">${escapeHtml(scripts.cmdChunked)}</code>
                            <button type="button" class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-script-key="cmdChunked">
                                ${icons.copy} <span>Copy</span>
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Linux / macOS Tab -->
                <div class="cli-tab-content ${initialTab === 'linux' ? '' : 'hidden'}" id="cli-up-tab-linux">
                    <div class="cli-command-card">
                        <div class="cli-command-header">
                            <span class="cli-command-title">cURL Streaming One-Liner</span>
                            <span class="cli-command-badge">Linux / macOS · ≤ 100 MB</span>
                        </div>
                        <div class="cli-code-box">
                            <code class="cli-code-text" data-script-key="linuxCurl">${escapeHtml(scripts.linuxCurl)}</code>
                            <button type="button" class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-script-key="linuxCurl">
                                ${icons.copy} <span>Copy</span>
                            </button>
                        </div>
                    </div>
                    <div class="cli-command-card">
                        <div class="cli-command-header">
                            <span class="cli-command-title">Bash Chunked Script (Any Size · Live % Progress)</span>
                            <span class="cli-command-badge">No jq · GNU / BusyBox / macOS</span>
                        </div>
                        <div class="cli-code-box">
                            <code class="cli-code-text" data-script-key="linuxChunked">${escapeHtml(scripts.linuxChunked)}</code>
                            <button type="button" class="btn btn-secondary btn-sm cli-copy-cmd-btn" data-script-key="linuxChunked">
                                ${icons.copy} <span>Copy</span>
                            </button>
                        </div>
                    </div>
                </div>

                <div class="modal-footer-actions flex items-center justify-between gap-2 mt-4">
                    <button type="button" id="cli-up-cancel-slot" class="btn btn-ghost danger-text">
                        ${icons.trash2} <span>Cancel Placement</span>
                    </button>
                    <button type="button" id="cli-up-done" class="btn btn-primary">
                        <span>Keep Running in Background</span>
                    </button>
                </div>
            </div>
        `);

        const modalContainer = document.getElementById('modal-container');
        bindModalBackdropClose(modalContainer, closeAll);

        document.getElementById('cli-up-close')?.addEventListener('click', closeAll);
        document.getElementById('cli-up-done')?.addEventListener('click', closeAll);

        document.getElementById('cli-up-copy-url')?.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(uploadUrl);
                showToast('Upload URL copied');
            } catch {
                showToast('Failed to copy URL', 'error');
            }
        });

        let latestScripts = scripts;
        const bindCopyButtons = () => {
            document.querySelectorAll('.cli-upload-modal .cli-copy-cmd-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const key = btn.dataset.scriptKey;
                    const text = latestScripts[key] || '';
                    try {
                        await navigator.clipboard.writeText(text);
                        btn.classList.add('btn-success');
                        btn.innerHTML = `${icons.check} <span>Copied!</span>`;
                        showToast('Script copied to clipboard!');
                        setTimeout(() => {
                            btn.classList.remove('btn-success');
                            btn.innerHTML = `${icons.copy} <span>Copy</span>`;
                        }, 1800);
                    } catch {
                        showToast('Failed to copy script', 'error');
                    }
                });
            });
        };
        bindCopyButtons();

        document.querySelectorAll('#cli-up-tabs .segment-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#cli-up-tabs .segment-btn').forEach(b => b.classList.toggle('active', b === btn));
                const tab = btn.dataset.tab;
                document.querySelectorAll('.cli-upload-modal .cli-tab-content').forEach(el => el.classList.add('hidden'));
                document.getElementById(`cli-up-tab-${tab}`)?.classList.remove('hidden');
            });
        });

        document.getElementById('cli-up-edit-path')?.addEventListener('input', (e) => {
            currentLocalPath = e.target.value;
            latestScripts = buildCliUploadScripts(currentLocalPath, uploadUrl);
            document.querySelectorAll('.cli-upload-modal .cli-code-text[data-script-key]').forEach(el => {
                el.textContent = latestScripts[el.dataset.scriptKey] || '';
            });
        });

        document.getElementById('cli-up-cancel-slot')?.addEventListener('click', async () => {
            if (!confirm(`Cancel CLI upload placement for "${placement.name}"?`)) return;
            try {
                await api.deleteCliUpload(placement.id);
                showToast('CLI upload placement cancelled');
                closeAll();
                await onCancelled(placement.id);
            } catch (err) {
                showToast(err.message || 'Failed to cancel placement', 'error');
            }
        });

        // Live status polling while the scripts modal is open
        if (placement.status === 'waiting' || placement.status === 'uploading') {
            pollTimer = setInterval(async () => {
                const card = document.getElementById('cli-up-live-card');
                if (!card || !document.body.contains(card)) {
                    stopModalPoll();
                    return;
                }
                try {
                    const res = await api.getCliUpload(placement.id);
                    const up = res?.upload;
                    if (!up) return;

                    card.className = `cli-up-live-card status-${up.status}`;
                    const pill = document.getElementById('cli-up-status-pill');
                    const bar = document.getElementById('cli-up-progress-bar');
                    const bytesEl = document.getElementById('cli-up-bytes-text');
                    const doneBtn = document.getElementById('cli-up-done');
                    const cancelSlotBtn = document.getElementById('cli-up-cancel-slot');

                    if (pill) pill.textContent = statusBadgeLabel(up);
                    if (bar) bar.style.width = `${up.percent}%`;
                    if (bytesEl) {
                        if (up.status === 'completed') {
                            bytesEl.textContent = `Uploaded ${formatSize(up.bytes_uploaded)} · File is now in your vault`;
                        } else if (up.status === 'failed') {
                            bytesEl.textContent = up.error_message || 'Upload failed';
                        } else if (up.total_bytes != null) {
                            bytesEl.textContent = `${formatSize(up.bytes_uploaded)} / ${formatSize(up.total_bytes)}`;
                        } else if (up.bytes_uploaded > 0) {
                            bytesEl.textContent = `${formatSize(up.bytes_uploaded)} uploaded`;
                        }
                    }

                    if (up.status === 'completed') {
                        stopModalPoll();
                        if (doneBtn) doneBtn.querySelector('span').textContent = 'Done';
                        if (cancelSlotBtn) cancelSlotBtn.classList.add('hidden');
                        showToast(`CLI upload complete: ${up.name}`);
                        await onCompleted(up);
                    } else if (up.status === 'failed' || up.status === 'expired') {
                        stopModalPoll();
                    }
                } catch {
                    stopModalPoll();
                }
            }, 1000);
        }
    };

    if (existingPlacement) {
        renderScriptsStep(existingPlacement);
        return;
    }

    // Step 1: Placement Reservation Form
    const folderOptions = (allFoldersCache || [])
        .map(f => `<option value="${escapeHtml(f.id)}" ${currentFolderId === f.id ? 'selected' : ''}>${escapeHtml(f.name)}</option>`)
        .join('');

    showModal(`
        <div class="cli-upload-modal">
            <div class="modal-header-row flex items-center justify-between mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="cli-modal-icon">${icons.terminal}</div>
                    <div>
                        <h3 class="modal-title">CLI Upload</h3>
                        <p class="modal-subtitle">Reserve a live file placement and generate PowerShell, CMD &amp; Linux upload scripts</p>
                    </div>
                </div>
                <button type="button" class="modal-close-trigger" id="cli-up-form-close" aria-label="Close">
                    ${icons.x}
                </button>
            </div>

            <form id="cli-up-create-form" class="modal-form-body flex-col gap-3" novalidate>
                <div class="input-field-group">
                    <label class="field-label" for="cli-up-local-path">Full Local File Path (on source machine)</label>
                    <input
                        type="text"
                        id="cli-up-local-path"
                        class="form-input"
                        placeholder="C:\\Windows\\Temp\\ntds.dit  or  /tmp/loot.tar.gz"
                        autocomplete="off"
                        spellcheck="false"
                        required
                    >
                    <div class="modal-hint mt-1">
                        Exact path of the file on the Windows/Linux machine you'll run the upload script from.
                    </div>
                </div>

                <div class="url-import-row">
                    <div class="input-field-group">
                        <label class="field-label" for="cli-up-name">Vault File Name</label>
                        <input
                            type="text"
                            id="cli-up-name"
                            class="form-input"
                            placeholder="Auto-filled from path"
                            autocomplete="off"
                        >
                    </div>

                    <div class="input-field-group">
                        <label class="field-label" for="cli-up-folder">Destination Folder</label>
                        <div class="select-wrapper">
                            <select id="cli-up-folder" class="select-pill" style="width: 100%;">
                                <option value="" ${!currentFolderId ? 'selected' : ''}>— Root Directory —</option>
                                ${folderOptions}
                            </select>
                        </div>
                    </div>
                </div>

                <div class="url-import-row">
                    <div class="input-field-group">
                        <label class="field-label" for="cli-up-expiry">Upload Token Expiry</label>
                        <div class="select-wrapper">
                            <select id="cli-up-expiry" class="select-pill" style="width: 100%;">
                                <option value="1">1 Hour</option>
                                <option value="2" selected>2 Hours</option>
                                <option value="6">6 Hours</option>
                                <option value="24">24 Hours</option>
                            </select>
                        </div>
                    </div>

                    <div class="input-field-group">
                        <label class="field-label" for="cli-up-notes">Notes <span class="field-label-optional">(optional)</span></label>
                        <input type="text" id="cli-up-notes" class="form-input" placeholder="Host / engagement note...">
                    </div>
                </div>

                <div id="cli-up-error" class="url-import-error hidden" role="alert"></div>

                <div class="modal-footer-actions flex items-center justify-end gap-2 mt-2">
                    <button type="button" id="cli-up-form-cancel" class="btn btn-ghost">Cancel</button>
                    <button type="submit" id="cli-up-create-submit" class="btn btn-primary">
                        ${icons.terminal}
                        <span>Create Placement &amp; Scripts</span>
                    </button>
                </div>
            </form>
        </div>
    `);

    const pathInput = document.getElementById('cli-up-local-path');
    const nameInput = document.getElementById('cli-up-name');
    const folderSelect = document.getElementById('cli-up-folder');
    const expirySelect = document.getElementById('cli-up-expiry');
    const notesInput = document.getElementById('cli-up-notes');
    const errorEl = document.getElementById('cli-up-error');
    const submitBtn = document.getElementById('cli-up-create-submit');

    let nameManuallyEdited = false;
    nameInput.addEventListener('input', () => {
        nameManuallyEdited = nameInput.value.trim().length > 0;
    });

    pathInput.addEventListener('input', () => {
        errorEl.classList.add('hidden');
        if (!nameManuallyEdited) {
            const base = extractBasename(pathInput.value);
            nameInput.value = base;
        }
    });

    document.getElementById('cli-up-form-close')?.addEventListener('click', closeAll);
    document.getElementById('cli-up-form-cancel')?.addEventListener('click', closeAll);

    document.getElementById('cli-up-create-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const local_path = normalizeLocalPath(pathInput.value);
        const name = nameInput.value.trim().replace(/^["']+|["']+$/g, '').trim() || extractBasename(local_path);
        if (!local_path) {
            errorEl.textContent = 'Please enter the full local path of the file to upload.';
            errorEl.classList.remove('hidden');
            pathInput.focus();
            return;
        }
        if (!name) {
            errorEl.textContent = 'Please enter a valid file name.';
            errorEl.classList.remove('hidden');
            nameInput.focus();
            return;
        }

        errorEl.classList.add('hidden');
        submitBtn.disabled = true;
        submitBtn.querySelector('span').textContent = 'Creating...';

        try {
            const res = await api.createCliUpload({
                local_path,
                name,
                folder_id: folderSelect.value || null,
                expires_hours: Number(expirySelect.value) || 2,
                notes: notesInput.value.trim(),
            });
            const placement = res.upload;
            await onCreated(placement);
            renderScriptsStep(placement);
        } catch (err) {
            submitBtn.disabled = false;
            submitBtn.querySelector('span').textContent = 'Create Placement & Scripts';
            errorEl.textContent = err.message || 'Failed to create CLI upload placement';
            errorEl.classList.remove('hidden');
        }
    });

    setTimeout(() => pathInput?.focus(), 0);
}
