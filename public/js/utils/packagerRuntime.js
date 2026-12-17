export const STANDALONE_RUNTIME_SCRIPT = `
(() => {
  const manifestEl = document.getElementById('dv-pkg-manifest');
  const statusEl = document.getElementById('pkg-status');
  const dlBtn = document.getElementById('pkg-download-btn');
  const pwdInput = document.getElementById('pkg-password');
  const pwdToggle = document.getElementById('pkg-pwd-toggle');
  const modal = document.getElementById('pkg-modal');
  const modalCard = document.getElementById('pkg-modal-card');
  const closeBtn = document.getElementById('pkg-modal-close');
  let manifest = null;
  try { manifest = JSON.parse(manifestEl.textContent); } catch (_) {}

  const setStatus = (msg, kind = '') => {
    statusEl.textContent = msg;
    statusEl.dataset.kind = kind;
  };

  const openModal = () => {
    if (!modal) return;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => (pwdInput || dlBtn)?.focus());
  };

  const closeModal = () => {
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    const offerBtn = document.getElementById('materna-offer');
    if (offerBtn) offerBtn.focus();
  };

  if (modal && modalCard && closeBtn) {
    document.querySelectorAll('[data-open-package]').forEach((button) => {
      button.addEventListener('click', openModal);
    });
    closeBtn.addEventListener('click', closeModal);
    modal.addEventListener('click', (event) => {
      if (!modalCard.contains(event.target)) closeModal();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !modal.hidden) closeModal();
    });
  }

  if (pwdToggle && pwdInput) {
    const showLabel = pwdToggle.getAttribute('data-show-label') || pwdToggle.textContent || 'Show';
    const hideLabel = pwdToggle.getAttribute('data-hide-label') || (showLabel === 'הצג' ? 'הסתר' : 'Hide');
    pwdToggle.addEventListener('click', () => {
      const show = pwdInput.type === 'password';
      pwdInput.type = show ? 'text' : 'password';
      pwdToggle.textContent = show ? hideLabel : showLabel;
    });
  }

  const b64ToBytes = (b64) => {
    const bin = atob(String(b64 || '').replace(/\\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  const sha256Hex = async (bytes) => {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  };

  const extractAndDownload = async (event) => {
    if (!event || !event.isTrusted) return;
    if (!manifest) return setStatus('Package manifest is missing or invalid.', 'error');
    if (!window.crypto || !window.crypto.subtle) {
      return setStatus('Web Crypto API requires HTTPS, localhost, or a local file:// context.', 'error');
    }

    dlBtn.disabled = true;
    try {
      let bytes = b64ToBytes(manifest.payloadB64);
      if (manifest.encrypted) {
        const pwd = pwdInput ? pwdInput.value : '';
        if (!pwd) {
          setStatus('Please enter the decryption password.', 'error');
          if (pwdInput) pwdInput.focus();
          dlBtn.disabled = false;
          return;
        }
        setStatus('Deriving key and decrypting (AES-256-GCM)...');
        const enc = manifest.encryption || {};
        const keyMat = await crypto.subtle.importKey('raw', new TextEncoder().encode(pwd), 'PBKDF2', false, ['deriveKey']);
        const key = await crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt: b64ToBytes(enc.saltB64), iterations: Number(enc.iterations) || 250000, hash: 'SHA-256' },
          keyMat, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
        );
        try {
          const dec = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(enc.ivB64), tagLength: 128 }, key, bytes);
          bytes = new Uint8Array(dec);
        } catch (_) {
          throw new Error('Decryption failed. Incorrect password or tampered data.');
        }
      }

      setStatus('Verifying SHA-256 integrity...');
      const actualHex = await sha256Hex(bytes);
      if (actualHex !== String(manifest.sha256 || '').toLowerCase()) {
        throw new Error('SHA-256 integrity verification failed. Download aborted.');
      }

      const blob = new Blob([bytes], { type: manifest.mimeType || 'application/octet-stream' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = manifest.filename || 'file.bin';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      setStatus('SHA-256 verified ✓ — Download started for ' + manifest.filename, 'ok');
    } catch (err) {
      setStatus(err && err.message ? err.message : 'Extraction failed.', 'error');
    }
    dlBtn.disabled = false;
  };

  dlBtn.addEventListener('click', extractAndDownload);
  if (pwdInput) {
    pwdInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.isTrusted) {
        event.preventDefault();
        extractAndDownload(event);
      }
    });
  }
})();`;
