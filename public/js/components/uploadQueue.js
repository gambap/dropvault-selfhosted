import { api } from '../api.js';
import { icons } from '../utils/icons.js';
import { formatSize } from '../utils/formatters.js';

class UploadManager {
    constructor() {
        this.uploads = new Map(); // id -> upload data
        this.trayContainer = null;
        this.nextId = 1;
        this.initTray();
    }

    initTray() {
        // Create tray if it doesn't exist
        let tray = document.getElementById('upload-tray');
        if (!tray) {
            tray = document.createElement('div');
            tray.id = 'upload-tray';
            tray.className = 'upload-tray hidden';

            const header = document.createElement('div');
            header.className = 'upload-tray-header flex items-center justify-between';
            header.innerHTML = `
                <span class="upload-tray-title">Active Uploads</span>
                <button id="close-upload-tray" class="btn-icon" aria-label="Close upload tray">${icons.x}</button>
            `;

            this.itemsContainer = document.createElement('div');
            this.itemsContainer.id = 'upload-tray-items';
            this.itemsContainer.style.display = 'flex';
            this.itemsContainer.style.flexDirection = 'column';
            this.itemsContainer.style.gap = '8px';

            tray.appendChild(header);
            tray.appendChild(this.itemsContainer);
            document.body.appendChild(tray);

            document.getElementById('close-upload-tray').addEventListener('click', () => {
                this.hideTray();
            });
        }
        this.trayContainer = tray;
    }

    showTray() {
        if (this.trayContainer) {
            this.trayContainer.classList.remove('hidden');
        }
    }

    hideTray() {
        if (this.trayContainer) {
            this.trayContainer.classList.add('hidden');
        }
    }

    addUpload(file, folderId = null, isEncrypted = false, tempOpts = null, onComplete = () => {}) {
        const id = this.nextId++;
        this.showTray();

        // Create UI element
        const itemEl = document.createElement('div');
        itemEl.className = 'upload-item';
        itemEl.id = `upload-item-${id}`;

        const headerEl = document.createElement('div');
        headerEl.className = 'upload-item-header';

        const nameEl = document.createElement('span');
        nameEl.className = 'upload-item-name';
        nameEl.textContent = file.name;
        nameEl.title = file.name;

        const statusEl = document.createElement('span');
        statusEl.className = 'upload-item-status';
        statusEl.id = `upload-status-${id}`;
        statusEl.textContent = '0%';

        headerEl.appendChild(nameEl);
        headerEl.appendChild(statusEl);

        const progressBgEl = document.createElement('div');
        progressBgEl.className = 'upload-progress-bg';

        const progressBarEl = document.createElement('div');
        progressBarEl.className = 'upload-progress-bar';
        progressBarEl.id = `upload-progress-${id}`;

        progressBgEl.appendChild(progressBarEl);

        itemEl.appendChild(headerEl);
        itemEl.appendChild(progressBgEl);

        this.itemsContainer.appendChild(itemEl);

        const uploadTask = {
            id,
            file,
            status: 'uploading',
            element: itemEl,
            onComplete
        };

        this.uploads.set(id, uploadTask);

        // Start XHR Upload
        api.uploadFileXHR(file, folderId, isEncrypted, tempOpts, (percent, loaded, total) => {
            this.updateProgress(id, percent);
        })
        .then(result => {
            this.handleSuccess(id, result);
        })
        .catch(error => {
            this.handleError(id, error);
        });

        return id;
    }

    // Generic task with the same tray row: runner(onProgress) must return a
    // promise; onProgress(fraction, bytesDone, total). Failed tasks stay in
    // the tray with a Retry button.
    addTask(name, runner, onComplete = () => {}) {
        const id = this.nextId++;
        this.showTray();

        const itemEl = document.createElement('div');
        itemEl.className = 'upload-item';
        itemEl.id = `upload-item-${id}`;
        itemEl.innerHTML = `
            <div class="upload-item-header">
                <span class="upload-item-name"></span>
                <span class="upload-item-status" id="upload-status-${id}">0%</span>
            </div>
            <div class="upload-progress-bg"><div class="upload-progress-bar" id="upload-progress-${id}"></div></div>
        `;
        const nameEl = itemEl.querySelector('.upload-item-name');
        nameEl.textContent = name;
        nameEl.title = name;
        this.itemsContainer.appendChild(itemEl);

        const task = { id, status: 'uploading', element: itemEl, onComplete };
        this.uploads.set(id, task);

        const run = () => {
            task.status = 'uploading';
            itemEl.classList.remove('error');
            itemEl.querySelector('.upload-retry-btn')?.remove();
            const statusEl = document.getElementById(`upload-status-${id}`);
            statusEl.style.color = '';
            runner((fraction, done, total) => {
                const p = Math.round(fraction * 100);
                statusEl.textContent = total ? `${p}% · ${formatSize(done)} / ${formatSize(total)}` : `${p}%`;
                document.getElementById(`upload-progress-${id}`).style.width = `${p}%`;
            })
                .then(result => this.handleSuccess(id, result))
                .catch(error => {
                    task.status = 'error';
                    itemEl.classList.add('error');
                    statusEl.textContent = 'Upload failed';
                    statusEl.style.color = 'hsl(var(--error))';
                    const retry = document.createElement('button');
                    retry.type = 'button';
                    retry.className = 'btn btn-ghost btn-sm upload-retry-btn';
                    retry.textContent = 'Retry';
                    retry.addEventListener('click', run);
                    itemEl.querySelector('.upload-item-header').appendChild(retry);
                    console.error(`Upload ${id} failed:`, error);
                });
        };
        run();
        return id;
    }

    updateProgress(id, percent) {
        const task = this.uploads.get(id);
        if (!task) return;

        const statusEl = document.getElementById(`upload-status-${id}`);
        const progressEl = document.getElementById(`upload-progress-${id}`);

        if (statusEl && progressEl) {
            const p = Math.round(percent);
            statusEl.textContent = `${p}%`;
            progressEl.style.width = `${p}%`;
        }
    }

    handleSuccess(id, result) {
        const task = this.uploads.get(id);
        if (!task) return;

        task.status = 'success';
        const el = document.getElementById(`upload-item-${id}`);
        const statusEl = document.getElementById(`upload-status-${id}`);
        const progressEl = document.getElementById(`upload-progress-${id}`);

        if (el && statusEl && progressEl) {
            el.classList.add('success');
            statusEl.textContent = 'Done ✓';
            progressEl.style.width = '100%';
        }

        if (typeof task.onComplete === 'function') {
            task.onComplete(result);
        }

        this.scheduleCleanup(id);
    }

    handleError(id, error) {
        const task = this.uploads.get(id);
        if (!task) return;

        task.status = 'error';
        const el = document.getElementById(`upload-item-${id}`);
        const statusEl = document.getElementById(`upload-status-${id}`);

        if (el && statusEl) {
            el.classList.add('error');
            statusEl.textContent = 'Failed ✖';
            statusEl.style.color = 'hsl(var(--error))';
        }

        console.error(`Upload ${id} failed:`, error);
        this.scheduleCleanup(id, 5000); // keep error visible longer
    }

    scheduleCleanup(id, delay = 3000) {
        setTimeout(() => {
            const el = document.getElementById(`upload-item-${id}`);
            if (el) {
                el.style.opacity = '0';
                el.style.transition = 'opacity 0.5s';
                setTimeout(() => {
                    el.remove();
                    this.uploads.delete(id);
                    if (this.uploads.size === 0) {
                        this.hideTray();
                    }
                }, 500);
            }
        }, delay);
    }
}

export const uploadQueue = new UploadManager();
