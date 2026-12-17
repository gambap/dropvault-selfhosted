import { api } from '../api.js';
import { icons } from '../utils/icons.js';

// Setting the same hash fires no hashchange (e.g. logged-out visit to
// #dashboard), which left the user stuck on the login form.
function goToDashboard() {
    if (window.location.hash === '#dashboard') window.dispatchEvent(new HashChangeEvent('hashchange'));
    else window.location.hash = '#dashboard';
}

export async function renderLogin(appEl, { showToast }) {
    const { setupRequired } = await api.checkSetup().catch(() => ({ setupRequired: true }));
    
    appEl.innerHTML = `
        <div class="auth-viewport">
            <div class="auth-ambient-glow"></div>
            <div class="auth-card">
                <div class="auth-brand-header">
                    <div class="auth-logo-badge">
                        ${icons.vaultLogo}
                    </div>
                    <h1 class="auth-title">${setupRequired ? 'Set up DropVault' : 'Sign in to DropVault'}</h1>
                    <p class="auth-subtitle">
                        ${setupRequired ? 'Create your master administrator account to secure your vault' : 'Enter your administrative credentials to continue'}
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
                        <span>${setupRequired ? 'Initialize Vault' : 'Sign In'}</span>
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
            if (setupRequired) {
                await api.setup(u, p);
                showToast('Master account created. Signing in...');
                await api.login(u, p);
                goToDashboard();
            } else {
                await api.login(u, p);
                showToast('Authenticated successfully');
                goToDashboard();
            }
        } catch (err) {
            showToast(err.message || 'Authentication failed', 'error');
            submitBtn.disabled = false;
            submitBtn.classList.remove('loading');
        }
    });
}
