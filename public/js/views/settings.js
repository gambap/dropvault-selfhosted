import { api } from '../api.js';
import { icons } from '../utils/icons.js';
import { getTheme } from '../utils/theme.js';
import { mountDecoyPatternPicker } from './decoy.js';

export async function renderSettings(appEl, { renderSidebar, bindCommonEvents, showToast }) {
    let cfg = {};
    try { cfg = await api.getConfig(); } catch {}
    const isDevMode = cfg.dev_mode === '1';

    appEl.innerHTML = `
        <div class="app-layout">
            ${renderSidebar('settings')}
            <main class="main-content">
                <header class="top-nav-bar">
                    <div class="view-header-title">
                        <h1>Settings</h1>
                    </div>
                </header>
                <div class="content-area">
                    <div class="settings-grid" style="max-width: 680px; display: flex; flex-direction: column; gap: 1.5rem;">
                        <!-- Appearance -->
                        <div class="glass-card pro-card" style="padding: 1.75rem;">
                            <div class="flex items-center justify-between gap-3 flex-wrap">
                                <div class="card-header-block">
                                    <h3 class="card-title">Appearance</h3>
                                    <p class="card-subtitle">Switch between Light and Dark Liquid Glass themes (IIS decoy page stays unchanged).</p>
                                </div>
                                <div class="theme-switcher" style="min-width: 176px;" role="group" aria-label="Appearance theme">
                                    <button type="button" class="theme-switch-btn ${getTheme() === 'light' ? 'active' : ''}" data-theme-choice="light" aria-pressed="${getTheme() === 'light'}">
                                        ${icons.sun} <span>Light</span>
                                    </button>
                                    <button type="button" class="theme-switch-btn ${getTheme() === 'dark' ? 'active' : ''}" data-theme-choice="dark" aria-pressed="${getTheme() === 'dark'}">
                                        ${icons.moon} <span>Dark</span>
                                    </button>
                                </div>
                            </div>
                        </div>

                        <!-- One-Time Access -->
                        <div class="glass-card pro-card" style="padding: 1.75rem;">
                            <div class="card-header-block mb-3">
                                <h3 class="card-title">One-Time Administrator Link</h3>
                                <p class="card-subtitle">Generate a temporary, single-use URL for immediate emergency access.</p>
                            </div>
                            <button id="otl-btn" class="btn btn-secondary">
                                ${icons.link}
                                <span>Generate Emergency Link</span>
                            </button>
                            <input type="text" id="otl-out" readonly class="form-input mt-3" style="display:none; font-family: monospace;" onclick="this.select()">
                        </div>

                        <!-- Password Change -->
                        <div class="glass-card pro-card" style="padding: 1.75rem;">
                            <div class="card-header-block mb-4">
                                <h3 class="card-title">Security & Credentials</h3>
                                <p class="card-subtitle">Update your master administrator password</p>
                            </div>
                            <div class="flex-col gap-3">
                                <div class="input-field-group">
                                    <label class="field-label">Current Password</label>
                                    <input type="password" id="cp-current" class="form-input" required>
                                </div>
                                <div class="input-field-group">
                                    <label class="field-label">New Password</label>
                                    <input type="password" id="cp-new" class="form-input" required placeholder="Minimum 8 characters">
                                </div>
                                <div class="input-field-group">
                                    <label class="field-label">Confirm New Password</label>
                                    <input type="password" id="cp-confirm" class="form-input" required>
                                </div>
                                <label class="toggle-pill" style="display:inline-flex; align-self: flex-start;">
                                    <input type="checkbox" id="cp-signout" checked>
                                    <span class="toggle-track"><span class="toggle-thumb"></span></span>
                                    <span class="toggle-label">${icons.logOut} <span>Also sign out all other sessions</span></span>
                                </label>
                                <button id="change-pwd-btn" class="btn btn-primary self-start mt-2">
                                    ${icons.lock}
                                    <span>Update Password</span>
                                </button>
                            </div>
                        </div>

                        <!-- IIS Decoy Unlock Pattern -->
                        <div class="glass-card pro-card" style="padding: 1.75rem;">
                            <div class="card-header-block mb-3">
                                <h3 class="card-title">IIS Decoy Unlock Pattern</h3>
                                <p class="card-subtitle">Your private 3-tile click sequence on the IIS Windows Server decoy page. Only a PBKDF2-SHA256 digest is stored on the server.</p>
                            </div>
                            ${!cfg.has_custom_decoy_pattern ? `
                                <p id="decoy-legacy-notice" style="margin: 0 0 0.85rem; padding: 0.6rem 0.85rem; border-radius: 10px; background: var(--warning-bg); border: 1px solid var(--warning-border); color: var(--warning-text); font-size: 0.82rem;">
                                    This instance is still using the legacy default pattern. Click below to set your own unique 3-tile pattern.
                                </p>
                            ` : ''}
                            <button type="button" id="decoy-toggle-btn" class="btn btn-secondary">
                                ${icons.shieldCheck}
                                <span>Change Decoy Pattern</span>
                            </button>
                            <div id="decoy-editor" style="display:none; margin-top: 1.25rem;">
                                <div id="settings-decoy-picker"></div>
                                <div class="input-field-group mt-3">
                                    <label class="field-label">Confirm Current Password</label>
                                    <input type="password" id="decoy-current-pwd" class="form-input" placeholder="Enter current password to save new pattern">
                                </div>
                                <div class="flex gap-2 mt-3">
                                    <button type="button" id="decoy-save-btn" class="btn btn-primary" disabled>
                                        ${icons.check}
                                        <span>Save New Pattern</span>
                                    </button>
                                    <button type="button" id="decoy-cancel-btn" class="btn btn-secondary">Cancel</button>
                                </div>
                            </div>
                        </div>

                        <!-- Active Sessions -->
                        <div class="glass-card pro-card" style="padding: 1.75rem;">
                            <div class="card-header-block mb-3">
                                <h3 class="card-title">Active Sessions</h3>
                                <p class="card-subtitle">Devices currently signed in to this admin panel. Sign out any you don't recognise.</p>
                            </div>
                            <div id="sessions-list" class="sessions-list"><div class="sessions-empty">Loading…</div></div>
                            <div class="flex gap-2 mt-3">
                                <button id="sessions-revoke-others" class="btn btn-danger">
                                    ${icons.logOut}
                                    <span>Sign out all other sessions</span>
                                </button>
                                <button id="sessions-refresh" class="btn btn-secondary">
                                    ${icons.refreshCw}
                                    <span>Refresh</span>
                                </button>
                            </div>
                        </div>

                        <!-- Database Schema Health & Repair -->
                        <div class="glass-card pro-card" style="padding: 1.75rem;">
                            <div class="card-header-block mb-3">
                                <h3 class="card-title">Database Schema</h3>
                                <p class="card-subtitle">Verify that all required SQLite database tables exist. Safe and idempotent to run anytime without data loss.</p>
                            </div>
                            <div id="schema-status" style="margin-bottom: 1.25rem; font-size: 0.9rem; color: var(--text-muted); line-height: 1.5;">Checking…</div>
                            <div class="flex gap-2">
                                <button id="schema-apply-btn" class="btn btn-primary">
                                    ${icons.database}
                                    <span>Apply / Repair Schema</span>
                                </button>
                                <button id="schema-refresh-btn" class="btn btn-secondary">
                                    ${icons.refreshCw}
                                    <span>Re-check</span>
                                </button>
                            </div>
                        </div>

                        <!-- System Config -->
                        <div class="glass-card pro-card" style="padding: 1.75rem;">
                            <div class="card-header-block mb-4">
                                <h3 class="card-title">System Configuration</h3>
                                <p class="card-subtitle">Routing rules and developer preferences</p>
                            </div>
                            <div class="flex-col gap-3">
                                <div class="input-field-group">
                                    <label class="field-label">Secret Admin Path</label>
                                    <input type="text" id="cfg-sp" class="form-input" value="${cfg.secret_path || '/dropvault-admin'}" placeholder="/secret">
                                </div>
                                <div class="input-field-group">
                                    <label class="field-label">Fallback Redirect URL</label>
                                    <input type="text" id="cfg-ru" class="form-input" value="${cfg.redirect_url || ''}" placeholder="https://example.com">
                                </div>
                                <label class="toggle-pill" style="display:inline-flex; align-self: flex-start; margin-top: 0.5rem; margin-bottom: 0.5rem;">
                                    <input type="checkbox" id="cfg-dev" ${isDevMode ? 'checked' : ''}>
                                    <span class="toggle-track"><span class="toggle-thumb"></span></span>
                                    <span class="toggle-label">${icons.tool} <span>Developer Mode</span></span>
                                </label>
                                <button id="save-cfg" class="btn btn-secondary self-start">
                                    ${icons.check}
                                    <span>Save Configuration</span>
                                </button>
                            </div>
                        </div>

                        <!-- Danger Zone -->
                        ${isDevMode ? `
                        <div class="glass-card danger-zone-card" style="padding: 1.75rem;">
                            <div class="card-header-block mb-4">
                                <h3 class="card-title" style="color: hsl(var(--error));">Danger Zone (Developer Mode)</h3>
                                <p class="card-subtitle">Irreversible administrative actions for database and storage testing</p>
                            </div>
                            <div class="flex-col gap-3">
                                <div class="danger-action-row flex items-center justify-between">
                                    <div>
                                        <div class="action-name">Reset SQLite Database</div>
                                        <div class="action-desc">Purge all files, folders, shares, and administrator users.</div>
                                    </div>
                                    <button id="dev-reset-db" class="btn btn-danger btn-sm">Reset Database</button>
                                </div>
                                <div class="danger-action-row flex items-center justify-between">
                                    <div>
                                        <div class="action-name">Purge Object Storage</div>
                                        <div class="action-desc">Delete all raw binary objects from local file storage.</div>
                                    </div>
                                    <button id="dev-clear-r2" class="btn btn-danger btn-sm">Clear File Storage</button>
                                </div>
                            </div>
                        </div>
                        ` : ''}
                    </div>
                </div>
            </main>
        </div>
    `;
    bindCommonEvents();

    document.getElementById('change-pwd-btn').addEventListener('click', async () => {
        const current = document.getElementById('cp-current').value;
        const newPwd = document.getElementById('cp-new').value;
        const confirm = document.getElementById('cp-confirm').value;

        if (!current || !newPwd || !confirm) { return showToast('Please fill all fields', 'error'); }
        if (newPwd !== confirm) { return showToast('New passwords do not match', 'error'); }
        if (newPwd.length < 8) { return showToast('Password must be at least 8 characters', 'error'); }

        try {
            const r = await api.changePassword(current, newPwd, document.getElementById('cp-signout').checked);
            showToast(r.signed_out ? `Password updated — signed out ${r.signed_out} other session${r.signed_out === 1 ? '' : 's'}` : 'Password updated successfully');
            loadSessions();
            document.getElementById('cp-current').value = '';
            document.getElementById('cp-new').value = '';
            document.getElementById('cp-confirm').value = '';
        } catch(e) {
            showToast(e.message, 'error');
        }
    });

    // IIS Decoy Pattern Rotation
    {
        const toggleBtn = document.getElementById('decoy-toggle-btn');
        const editor = document.getElementById('decoy-editor');
        const pickerHost = document.getElementById('settings-decoy-picker');
        const saveBtn = document.getElementById('decoy-save-btn');
        const cancelBtn = document.getElementById('decoy-cancel-btn');
        const pwdInput = document.getElementById('decoy-current-pwd');
        let selectedSeq = [];
        let pickerCtrl = null;

        toggleBtn.addEventListener('click', () => {
            editor.style.display = 'block';
            toggleBtn.style.display = 'none';
            if (!pickerCtrl) {
                pickerCtrl = mountDecoyPatternPicker(pickerHost, {
                    onChange: (seq) => {
                        selectedSeq = seq;
                        saveBtn.disabled = seq.length !== 3;
                    }
                });
            } else {
                pickerCtrl.reset();
            }
        });

        cancelBtn.addEventListener('click', () => {
            editor.style.display = 'none';
            toggleBtn.style.display = 'inline-flex';
            pwdInput.value = '';
            pickerCtrl?.reset();
        });

        saveBtn.addEventListener('click', async () => {
            const pwd = pwdInput.value;
            if (!pwd) return showToast('Enter your current password', 'error');
            if (selectedSeq.length !== 3) return showToast('Click 3 tiles on the IIS image first', 'error');

            saveBtn.disabled = true;
            try {
                await api.updateDecoyPattern(pwd, selectedSeq);
                showToast('IIS decoy unlock pattern updated!');
                document.getElementById('decoy-legacy-notice')?.remove();
                editor.style.display = 'none';
                toggleBtn.style.display = 'inline-flex';
                pwdInput.value = '';
                pickerCtrl?.reset();
            } catch (e) {
                showToast(e.message || 'Failed to update decoy pattern', 'error');
                saveBtn.disabled = selectedSeq.length !== 3;
            }
        });
    }

    // ── Active Sessions ─────────────────────────────────────────────
    const sessionsEl = document.getElementById('sessions-list');
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const describeAgent = (ua) => {
        if (!ua) return 'Unknown device';
        if (/curl|wget|python|powershell|httpie|go-http|node/i.test(ua)) return ua.split(/[\s/]/)[0] + ' (script)';
        const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
            : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
        const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS'
            : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
        return os ? `${browser} on ${os}` : browser;
    };
    const fmtTime = (ms) => ms ? new Date(ms).toLocaleString() : 'unknown';

    async function loadSessions() {
        try {
            const { sessions } = await api.listSessions();
            const others = sessions.filter(x => !x.current).length;
            document.getElementById('sessions-revoke-others').disabled = others === 0;
            sessionsEl.innerHTML = sessions.map(x => `
                <div class="session-row${x.current ? ' is-current' : ''}">
                    <div class="session-info">
                        <div class="session-device">${esc(describeAgent(x.user_agent))}${x.current ? ' <span class="session-badge">This device</span>' : ''}</div>
                        <div class="session-meta">${esc([x.location, x.ip].filter(Boolean).join(' · ') || 'Location unknown')}</div>
                        <div class="session-meta">Signed in ${esc(fmtTime(x.created))}${x.via === 'link' ? ' via one-time link' : ''}${x.expires ? ` · expires ${esc(fmtTime(x.expires))}` : ''}</div>
                    </div>
                    ${x.current ? '' : `<button class="btn btn-secondary btn-sm session-revoke" data-ref="${esc(x.ref)}" title="${esc(x.user_agent || '')}">Sign out</button>`}
                </div>`).join('') || '<div class="sessions-empty">No active sessions.</div>';
            sessionsEl.querySelectorAll('.session-revoke').forEach(btn => btn.addEventListener('click', async () => {
                btn.disabled = true;
                try {
                    await api.revokeSession(btn.dataset.ref);
                    showToast('Session signed out');
                } catch (e) { showToast(e.message, 'error'); }
                loadSessions();
            }));
        } catch (e) {
            sessionsEl.innerHTML = `<div class="sessions-empty">Failed to load sessions: ${esc(e.message)}</div>`;
        }
    }

    document.getElementById('sessions-refresh').addEventListener('click', loadSessions);
    document.getElementById('sessions-revoke-others').addEventListener('click', async () => {
        if (!confirm('Sign out every other device? You will stay signed in here.')) return;
        try {
            const r = await api.revokeOtherSessions();
            showToast(r.signed_out ? `Signed out ${r.signed_out} other session${r.signed_out === 1 ? '' : 's'}` : 'No other sessions to sign out');
        } catch (e) { showToast(e.message, 'error'); }
        loadSessions();
    });
    loadSessions();

    document.getElementById('otl-btn').addEventListener('click', async () => {
        try {
            const r = await api.generateOneTimeLink(1);
            const o = document.getElementById('otl-out');
            o.value = location.origin + r.url;
            o.style.display = 'block';
            navigator.clipboard.writeText(o.value);
            showToast('Emergency link generated and copied');
        } catch {
            showToast('Failed to generate link', 'error');
        }
    });

    document.getElementById('save-cfg').addEventListener('click', async () => {
        try {
            await api.updateConfig({
                secret_path: document.getElementById('cfg-sp').value,
                redirect_url: document.getElementById('cfg-ru').value,
                dev_mode: document.getElementById('cfg-dev').checked ? '1' : '0'
            });
            showToast('Settings saved');
            renderSettings(appEl, { renderSidebar, bindCommonEvents, showToast });
        } catch(e) {
            showToast(e.message, 'error');
        }
    });

    // ── Schema Health Panel ─────────────────────────────────────────
    const schemaStatusEl = document.getElementById('schema-status');
    const schemaApplyBtn = document.getElementById('schema-apply-btn');
    const schemaRefreshBtn = document.getElementById('schema-refresh-btn');

    async function renderSchemaStatus() {
        schemaStatusEl.textContent = 'Checking…';
        schemaStatusEl.style.color = 'var(--text-muted)';
        try {
            const s = await api.getSchemaStatus();
            if (s.ok) {
                schemaStatusEl.innerHTML = `
                    <div style="display: flex; align-items: center; gap: 0.5rem; color: hsl(var(--success));">
                        <span>${icons.check}</span>
                        <span>All ${s.expected.length} tables present</span>
                    </div>
                    <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.35rem;">
                        ${s.present.join(', ')}
                    </div>
                `;
            } else {
                schemaStatusEl.innerHTML = `
                    <div style="display: flex; align-items: center; gap: 0.5rem; color: hsl(var(--error));">
                        <span>${icons.alertTriangle}</span>
                        <span>Missing ${s.missing.length} table(s): <code>${s.missing.join(', ')}</code></span>
                    </div>
                `;
            }
        } catch (e) {
            schemaStatusEl.innerHTML = `<span style="color: hsl(var(--error));">Could not check schema: ${e.message}</span>`;
        }
    }

    schemaApplyBtn.addEventListener('click', async () => {
        schemaApplyBtn.disabled = true;
        const origHTML = schemaApplyBtn.innerHTML;
        schemaApplyBtn.innerHTML = `<span>Applying…</span>`;
        try {
            const res = await api.applySchema();
            if (res.success) {
                if (res.created.length > 0) {
                    showToast(`Created ${res.created.length} table(s): ${res.created.join(', ')}`, 'success');
                } else {
                    showToast('Schema is already up to date', 'success');
                }
            } else {
                const msg = res.stillMissing.length
                    ? `Still missing: ${res.stillMissing.join(', ')}`
                    : (res.errors[0]?.error || 'Unknown error');
                showToast(`Schema repair incomplete — ${msg}`, 'error');
            }
            await renderSchemaStatus();
        } catch (e) {
            showToast(`Failed to apply schema: ${e.message}`, 'error');
        } finally {
            schemaApplyBtn.disabled = false;
            schemaApplyBtn.innerHTML = origHTML;
        }
    });

    schemaRefreshBtn.addEventListener('click', renderSchemaStatus);
    renderSchemaStatus();

    if (isDevMode) {
        document.getElementById('dev-reset-db').addEventListener('click', async () => {
            if (confirm('CRITICAL: This will wipe the ENTIRE database. You will be logged out. Continue?')) {
                try {
                    await api.resetDb();
                    showToast('Database reset successful');
                    setTimeout(() => window.location.reload(), 2000);
                } catch(e) { showToast(e.message, 'error'); }
            }
        });
        document.getElementById('dev-clear-r2').addEventListener('click', async () => {
            if (confirm('CRITICAL: This will delete ALL stored file objects from disk. Continue?')) {
                try {
                    showToast('Clearing storage...');
                    await api.clearR2();
                    showToast('Storage cleared successfully');
                } catch(e) { showToast(e.message, 'error'); }
            }
        });
    }
}
