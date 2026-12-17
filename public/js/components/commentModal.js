import { icons } from '../utils/icons.js';

const MAX_LEN = 500;

// Extension → suggestion chip labels
const EXTENSION_SUGGESTIONS = {
    ps1:   ['PowerShell payload', 'Post-exploit script', 'Credential harvester'],
    psm1:  ['PowerShell module', 'Reusable PS helpers'],
    exe:   ['Windows dropper', 'Reverse shell', 'Initial access binary'],
    msi:   ['Installer payload', 'Persistence installer'],
    bat:   ['Batch script', 'Persistence via cmd'],
    cmd:   ['Batch script', 'Persistence via cmd'],
    dll:   ['Sideload DLL', 'DLL hijack payload'],
    sh:    ['Bash post-exploit', 'Linux enumeration'],
    py:    ['Python helper', 'PoC script'],
    js:    ['Web payload', 'XSS PoC'],
    ts:    ['Web payload', 'PoC snippet'],
    html:  ['Phishing landing page', 'Evilginx template'],
    zip:   ['Archive — password in Notion', 'Delivery bundle'],
    rar:   ['Archive — password in Notion', 'Delivery bundle'],
    '7z':  ['Archive — password in Notion'],
    pdf:   ['Client report', 'Reference doc'],
    doc:   ['Report draft', 'Client deliverable'],
    docx:  ['Report draft', 'Client deliverable'],
    xls:   ['Findings tracker', 'Data export'],
    xlsx:  ['Findings tracker', 'Data export'],
    csv:   ['Data dump', 'Enumeration output'],
    json:  ['Config data', 'API dump'],
    xml:   ['Config data'],
    png:   ['Screenshot — evidence', 'Report figure'],
    jpg:   ['Screenshot — evidence'],
    jpeg:  ['Screenshot — evidence'],
    gif:   ['Demo recording'],
    svg:   ['Diagram'],
    mp4:   ['Demo recording', 'POC video'],
    mp3:   ['Audio recording'],
    txt:   ['Notes', 'Enum output'],
    md:    ['Notes', 'Runbook'],
    log:   ['Log output'],
    bin:   ['Encrypted blob — decrypt with kit'],
};

// Contextual chips shown for every file
const UNIVERSAL_SUGGESTIONS = [
    'Engagement: ',
    'Target: ',
    'Delivered: ',
    'Sensitive — do not share',
    'Superseded — safe to delete',
];

function extOf(name) {
    const parts = (name || '').split('.');
    return parts.length > 1 ? parts.pop().toLowerCase() : '';
}

function suggestionsFor(file) {
    const ext = extOf(file.name);
    const perExt = EXTENSION_SUGGESTIONS[ext] || [];
    const encHint = file.is_encrypted ? ['Encrypted — password shared out-of-band'] : [];
    return [...perExt, ...encHint, ...UNIVERSAL_SUGGESTIONS].slice(0, 10);
}

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function openCommentModal(file, api, refresh, showToast, hideModal, showModal) {
    const existing = file.notes || '';
    const chips = suggestionsFor(file);

    showModal(`
        <div class="modal-header-row flex items-center justify-between mb-3">
            <div class="flex items-center gap-2.5">
                <div class="brand-emblem" style="width: 32px; height: 32px;">
                    ${icons.clipboard}
                </div>
                <div>
                    <h3 class="modal-title">File Comment</h3>
                    <p class="modal-subtitle" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</p>
                </div>
            </div>
            <button class="modal-close-trigger" aria-label="Close" onclick="document.getElementById('modal-container').classList.add('hidden')">
                ${icons.x}
            </button>
        </div>

        <div class="comment-modal-body flex-col gap-3">
            <div class="input-field-group">
                <div class="flex items-center justify-between mb-1">
                    <label class="field-label">Purpose & Context</label>
                    <span class="text-xs text-muted" id="c-count" style="font-size: 0.72rem; color: var(--text-muted);">${existing.length} / ${MAX_LEN}</span>
                </div>
                <textarea id="c-notes" rows="4" maxlength="${MAX_LEN}" class="form-input"
                    placeholder="e.g. Initial payload for testing — password stored in team vault."
                    style="line-height: 1.5; resize: vertical;"
                >${escapeHtml(existing)}</textarea>
            </div>

            <div class="comment-suggestions-box">
                <div class="comment-chips-header" style="font-size: 0.72rem; font-weight: 600; color: var(--text-muted); margin-bottom: 0.4rem;">
                    Quick suggestions:
                </div>
                <div class="comment-chips-grid flex flex-wrap gap-1.5">
                    ${chips.map((s, i) => `
                        <button type="button" class="btn btn-ghost btn-sm comment-chip-btn" data-idx="${i}" style="background: rgba(255,255,255,0.04); border: 1px solid var(--border-subtle); padding: 2px 8px; font-size: 0.74rem;">
                            ${escapeHtml(s)}
                        </button>
                    `).join('')}
                </div>
            </div>

            <div class="modal-footer-actions flex items-center justify-between mt-3">
                <button id="c-clear" class="btn btn-danger btn-sm" ${existing ? '' : 'disabled'}>
                    ${icons.trash2}
                    <span>Clear</span>
                </button>
                <div class="flex items-center gap-2">
                    <button id="c-cancel" class="btn btn-ghost btn-sm">Cancel</button>
                    <button id="c-save" class="btn btn-primary btn-sm">
                        ${icons.check}
                        <span>Save (Ctrl+Enter)</span>
                    </button>
                </div>
            </div>
        </div>
    `);

    const ta = document.getElementById('c-notes');
    const counter = document.getElementById('c-count');
    const clearBtn = document.getElementById('c-clear');
    const saveBtn = document.getElementById('c-save');
    const cancelBtn = document.getElementById('c-cancel');

    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);

    const updateCount = () => {
        const n = ta.value.length;
        counter.textContent = `${n} / ${MAX_LEN}`;
        clearBtn.disabled = n === 0;
    };
    ta.addEventListener('input', updateCount);

    document.querySelectorAll('.comment-chip-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.idx, 10);
            const text = chips[idx];
            if (!text) return;
            const current = ta.value.trimEnd();
            const insert = current ? `${current}\n${text}` : text;
            ta.value = insert.slice(0, MAX_LEN);
            updateCount();
            ta.focus();
            ta.setSelectionRange(ta.value.length, ta.value.length);
        });
    });

    const save = async () => {
        const value = ta.value.trim();
        try {
            await api.updateFile(file.id, { notes: value || null });
            showToast(value ? 'Comment saved' : 'Comment cleared');
            hideModal();
            refresh();
        } catch (err) {
            showToast('Failed to save comment', 'error');
        }
    };

    saveBtn.addEventListener('click', save);
    cancelBtn.addEventListener('click', hideModal);
    clearBtn.addEventListener('click', () => {
        ta.value = '';
        updateCount();
        ta.focus();
    });

    ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            save();
        }
    });
}
