import { api } from '../api.js';
import { icons } from '../utils/icons.js';
import { mountDecoyPatternPicker } from './decoy.js';

// Setting the same hash fires no hashchange (e.g. logged-out visit to
// #dashboard), which left the user stuck on the login form.
function goToDashboard() {
    if (window.location.hash === '#dashboard') window.dispatchEvent(new HashChangeEvent('hashchange'));
    else window.location.hash = '#dashboard';
}

function renderSetupWizard(appEl, showToast) {
    let step = 1;
    let username = '';
    let password = '';
    let decoySequence = [];

    const render = () => {
        appEl.innerHTML = `
            <div class="auth-viewport">
                <div class="auth-ambient-glow"></div>
                <div class="auth-card ${step === 2 ? 'auth-card-wide' : ''}">
                    <div class="auth-brand-header">
                        <div class="auth-logo-badge">
                            ${icons.vaultLogo}
                        </div>
                        <div class="setup-stepper">
                            <span class="setup-step-dot ${step === 1 ? 'active' : 'done'}">1. Admin Account</span>
                            <span class="setup-step-sep">→</span>
                            <span class="setup-step-dot ${step === 2 ? 'active' : ''}">2. Decoy Pattern</span>
                        </div>
                        <h1 class="auth-title">${step === 1 ? 'Initialize DropVault' : 'Choose Your IIS Decoy Pattern'}</h1>
                        <p class="auth-subtitle">
                            ${step === 1
                                ? 'Create your master administrator account. No decoy page blocks first-run setup.'
                                : 'Visitors on / see a fake IIS Windows Server page. Click any 3 tiles below in order to set your private unlock sequence.'}
                        </p>
                    </div>

                    ${step === 1 ? `
                        <form id="setup-step1-form" class="auth-form-fields">
                            <div class="input-field-group">
                                <label for="username" class="field-label">Admin Username</label>
                                <div class="field-input-wrapper">
                                    <input type="text" id="username" class="form-input" placeholder="e.g. admin" value="${username.replace(/"/g, '&quot;')}" required autocomplete="username" spellcheck="false">
                                </div>
                            </div>

                            <div class="input-field-group">
                                <label for="password" class="field-label">Master Password (min 8 characters)</label>
                                <div class="field-input-wrapper">
                                    <input type="password" id="password" class="form-input" placeholder="••••••••••••" required minlength="8" autocomplete="new-password">
                                </div>
                            </div>

                            <div class="input-field-group">
                                <label for="password-confirm" class="field-label">Confirm Password</label>
                                <div class="field-input-wrapper">
                                    <input type="password" id="password-confirm" class="form-input" placeholder="••••••••••••" required minlength="8" autocomplete="new-password">
                                </div>
                            </div>

                            <button type="submit" class="btn btn-primary auth-submit-btn">
                                <span>Next: Choose Decoy Pattern</span>
                                <span class="btn-arrow">${icons.chevronRight}</span>
                            </button>
                        </form>
                    ` : `
                        <div id="setup-pattern-picker"></div>
                        <p class="decoy-picker-hint">
                            Remember these 3 tiles in exact order — after setup finishes, clicking them on the IIS page is how you reach the login screen. You can change this pattern anytime in Settings.
                        </p>
                        <div class="setup-step2-actions">
                            <button type="button" id="setup-back-btn" class="btn btn-secondary">Back</button>
                            <button type="button" id="setup-finish-btn" class="btn btn-primary auth-submit-btn" disabled>
                                <span>Complete Setup & Enter Vault</span>
                                <span class="btn-arrow">${icons.chevronRight}</span>
                            </button>
                        </div>
                    `}

                    <div class="auth-footer-note">
                        <span class="security-chip">
                            ${icons.shieldCheck}
                            <span>Unique Per-Instance Decoy & Zero-Knowledge Ready</span>
                        </span>
                    </div>
                </div>
            </div>
        `;

        if (step === 1) {
            const form = document.getElementById('setup-step1-form');
            const pwdEl = document.getElementById('password');
            const confirmEl = document.getElementById('password-confirm');
            if (password) {
                pwdEl.value = password;
                confirmEl.value = password;
            }
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                const u = document.getElementById('username').value.trim();
                const p = pwdEl.value;
                const pc = confirmEl.value;

                if (!u) return showToast('Username is required', 'error');
                if (p.length < 8) return showToast('Password must be at least 8 characters', 'error');
                if (p !== pc) return showToast('Passwords do not match', 'error');

                username = u;
                password = p;
                step = 2;
                render();
            });
        } else {
            const finishBtn = document.getElementById('setup-finish-btn');
            const backBtn = document.getElementById('setup-back-btn');
            const pickerHost = document.getElementById('setup-pattern-picker');

            decoySequence = [];
            mountDecoyPatternPicker(pickerHost, {
                onChange: (seq) => {
                    decoySequence = seq;
                    finishBtn.disabled = seq.length !== 3;
                }
            });

            backBtn.addEventListener('click', () => {
                step = 1;
                render();
            });

            finishBtn.addEventListener('click', async () => {
                if (decoySequence.length !== 3) {
                    return showToast('Please click 3 tiles on the IIS image first', 'error');
                }
                finishBtn.disabled = true;
                backBtn.disabled = true;
                finishBtn.classList.add('loading');
                try {
                    await api.setup(username, password, decoySequence);
                    showToast('Vault initialized with your private decoy pattern!');
                    goToDashboard();
                } catch (err) {
                    showToast(err.message || 'Setup failed', 'error');
                    finishBtn.disabled = false;
                    backBtn.disabled = false;
                    finishBtn.classList.remove('loading');
                }
            });
        }
    };

    render();
}

export async function renderLogin(appEl, { showToast }) {
    const { setupRequired } = await api.checkSetup().catch(() => ({ setupRequired: false }));

    if (setupRequired) {
        return renderSetupWizard(appEl, showToast);
    }

    appEl.innerHTML = `
        <div class="auth-viewport">
            <div class="auth-ambient-glow"></div>
            <div class="auth-card">
                <div class="auth-brand-header">
                    <div class="auth-logo-badge">
                        ${icons.vaultLogo}
                    </div>
                    <h1 class="auth-title">Sign in to DropVault</h1>
                    <p class="auth-subtitle">
                        Enter your administrative credentials to continue
                    </p>
                </div>

                <form id="auth-form" class="auth-form-fields">
                    <div class="input-field-group">
                        <label for="username" class="field-label">Username</label>
                        <div class="field-input-wrapper">
                            <input type="text" id="username" class="form-input" placeholder="e.g. admin" required autocomplete="username" spellcheck="false">
                        </div>
                    </div>

                    <div class="input-field-group">
                        <label for="password" class="field-label">Password</label>
                        <div class="field-input-wrapper">
                            <input type="password" id="password" class="form-input" placeholder="••••••••••••" required autocomplete="current-password">
                        </div>
                    </div>

                    <button type="submit" class="btn btn-primary auth-submit-btn" id="auth-submit">
                        <span>Sign In</span>
                        <span class="btn-arrow">${icons.chevronRight}</span>
                    </button>
                </form>

                <div class="auth-footer-note">
                    <span class="security-chip">
                        ${icons.shieldCheck}
                        <span>End-to-End Encryption Capable</span>
                    </span>
                </div>
            </div>
        </div>
    `;

    document.getElementById('auth-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = document.getElementById('auth-submit');
        const u = document.getElementById('username').value.trim();
        const p = document.getElementById('password').value;

        submitBtn.disabled = true;
        submitBtn.classList.add('loading');

        try {
            await api.login(u, p);
            showToast('Authenticated successfully');
            goToDashboard();
        } catch (err) {
            showToast(err.message || 'Authentication failed', 'error');
            submitBtn.disabled = false;
            submitBtn.classList.remove('loading');
        }
    });
}
