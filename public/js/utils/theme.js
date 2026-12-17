// DropVault Liquid Glass Light / Dark theme controller.

const THEME_STORAGE_KEY = 'dv-theme';

export function getTheme() {
    if (typeof document !== 'undefined' && (document.documentElement.dataset.theme === 'light' || document.documentElement.dataset.theme === 'dark')) {
        return document.documentElement.dataset.theme;
    }
    try {
        const saved = localStorage.getItem(THEME_STORAGE_KEY);
        if (saved === 'light' || saved === 'dark') return saved;
    } catch { /* ignore */ }
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
        return 'light';
    }
    return 'dark';
}

export function syncThemeControls(theme) {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
        const isActive = btn.dataset.themeChoice === theme;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
    });
}

let flashRafId = null;

function flashLightModeBanner() {
    if (typeof document === 'undefined' || !document.body) return;
    if (flashRafId) {
        cancelAnimationFrame(flashRafId);
        flashRafId = null;
    }
    document.querySelector('.dv-light-mode-flash')?.remove();

    const overlay = document.createElement('div');
    overlay.className = 'dv-light-mode-flash';
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.style.cssText = [
        'position:fixed',
        'inset:0',
        'z-index:2147483647',
        'pointer-events:none',
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'padding:1.5rem',
        'background:linear-gradient(135deg,rgba(255,59,48,0.92) 0%,rgba(255,149,0,0.92) 20%,rgba(255,204,0,0.92) 40%,rgba(52,199,89,0.92) 60%,rgba(0,122,255,0.92) 80%,rgba(175,82,222,0.92) 100%)',
        'backdrop-filter:blur(10px)',
        '-webkit-backdrop-filter:blur(10px)',
        'opacity:0',
        'will-change:opacity',
    ].join(';');

    const text = document.createElement('div');
    text.className = 'dv-light-mode-flash-text';
    text.textContent = 'GAY MODE ACTIVATED 🏳️‍🌈 🌈';
    text.style.cssText = [
        'font-size:clamp(2.25rem,7vw,5.25rem)',
        'font-weight:800',
        'letter-spacing:0.06em',
        'word-spacing:0.35em',
        'line-height:1.25',
        'color:#ffffff',
        'text-align:center',
        'text-shadow:0 6px 28px rgba(0,0,0,0.45)',
        'will-change:transform,opacity',
    ].join(';');
    overlay.appendChild(text);

    document.body.appendChild(overlay);

    // JS-driven timeline so fade-in and fade-out stay smooth even if CSS transitions are overridden
    const FADE_IN_MS = 180;
    const HOLD_MS = 820;
    const FADE_OUT_MS = 900;
    const start = performance.now();

    const step = (now) => {
        const elapsed = now - start;
        if (elapsed < FADE_IN_MS) {
            const t = elapsed / FADE_IN_MS;
            const eased = 1 - Math.pow(1 - t, 3);
            overlay.style.opacity = String(eased);
            text.style.transform = `scale(${0.86 + 0.14 * eased})`;
            flashRafId = requestAnimationFrame(step);
        } else if (elapsed < FADE_IN_MS + HOLD_MS) {
            overlay.style.opacity = '1';
            text.style.transform = 'scale(1)';
            flashRafId = requestAnimationFrame(step);
        } else if (elapsed < FADE_IN_MS + HOLD_MS + FADE_OUT_MS) {
            const t = (elapsed - FADE_IN_MS - HOLD_MS) / FADE_OUT_MS;
            const eased = 1 - Math.pow(t, 2);
            overlay.style.opacity = String(Math.max(0, eased));
            text.style.transform = `scale(${1 + 0.04 * t})`;
            flashRafId = requestAnimationFrame(step);
        } else {
            overlay.remove();
            flashRafId = null;
        }
    };

    flashRafId = requestAnimationFrame(step);
}

export function setTheme(nextTheme, { flash = true } = {}) {
    const theme = nextTheme === 'light' ? 'light' : 'dark';
    if (typeof document !== 'undefined') {
        document.documentElement.dataset.theme = theme;
    }
    try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch { /* ignore */ }
    syncThemeControls(theme);
    if (flash && theme === 'light') {
        flashLightModeBanner();
    }
    return theme;
}

export function toggleTheme() {
    return setTheme(getTheme() === 'dark' ? 'light' : 'dark', { flash: true });
}

export function initTheme() {
    return setTheme(getTheme(), { flash: false });
}
