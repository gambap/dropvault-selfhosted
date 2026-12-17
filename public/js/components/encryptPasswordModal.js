// Password dialog for encrypting uploads. A typo here makes the file
// unrecoverable, so the password must be entered twice; minimum 12 chars.

import { icons } from '../utils/icons.js';

export const ENCRYPT_PASSWORD_MIN = 12;

// Resolves the password, or null if cancelled.
export function askEncryptionPassword({ showModal, hideModal, showToast }, count = 1) {
    return new Promise((resolve) => {
        showModal(`
            <div class="modal-header-row flex items-center justify-between mb-3">
                <h3 class="modal-title">${icons.lock} Encrypt ${count > 1 ? `${count} files` : 'file'}</h3>
                <button class="modal-close-trigger" id="ep-close" aria-label="Close">${icons.x}</button>
            </div>
            <form class="modal-body-form flex-col gap-3" id="ep-form">
                <p class="modal-hint">Encrypted in this browser before upload. The password is never sent or stored —
                    <strong>without it the file can't be opened</strong>.</p>
                <div class="password-input-row">
                    <input type="password" id="ep-pass" class="form-input" placeholder="Password (at least ${ENCRYPT_PASSWORD_MIN} characters)" autocomplete="new-password">
                    <button type="button" class="btn-icon" id="ep-show" title="Show password" aria-label="Show password">${icons.eye}</button>
                </div>
                <input type="password" id="ep-pass2" class="form-input" placeholder="Confirm password" autocomplete="new-password">
                <div class="flex gap-2 justify-end mt-2">
                    <button type="button" class="btn btn-ghost" id="ep-cancel">Cancel</button>
                    <button type="submit" class="btn btn-primary" id="ep-ok">Encrypt & Upload</button>
                </div>
            </form>
        `);
        const $ = id => document.getElementById(id);
        const cancel = () => { hideModal(); resolve(null); };
        $('ep-close').addEventListener('click', cancel);
        $('ep-cancel').addEventListener('click', cancel);
        $('ep-show').addEventListener('click', () => {
            const t = $('ep-pass').type === 'password' ? 'text' : 'password';
            $('ep-pass').type = t; $('ep-pass2').type = t;
        });
        $('ep-pass').focus();
        $('ep-form').addEventListener('submit', (e) => {
            e.preventDefault();
            const pw = $('ep-pass').value;
            if (pw.length < ENCRYPT_PASSWORD_MIN) return showToast(`Password must be at least ${ENCRYPT_PASSWORD_MIN} characters`, 'error');
            if (pw !== $('ep-pass2').value) return showToast('Passwords do not match', 'error');
            hideModal();
            resolve(pw);
        });
    });
}
