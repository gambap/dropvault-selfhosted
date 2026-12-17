export const api = {
    async request(endpoint, options = {}) {
        const response = await fetch(`/api${endpoint}`, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...options.headers
            }
        });
        
        if (response.status === 401) {
            window.location.hash = '';
            window.location.reload();
            throw new Error('Unauthorized');
        }
        
        const data = await response.json().catch(() => null);
        if (!response.ok) {
            const err = new Error(data?.error || response.statusText);
            if (data?.hint) err.hint = data.hint;
            if (data?.fix) err.fix = data.fix;
            if (data?.missing) err.missing = data.missing;
            err.status = response.status;
            throw err;
        }
        
        return data;
    },

    // Auth
    async checkDecoyAccess() {
        try {
            const res = await fetch('/api/auth/decoy', { cache: 'no-store' });
            if (!res.ok) return { unlocked: false };
            return await res.json();
        } catch {
            return { unlocked: false };
        }
    },
    async unlockDecoy(sequence) {
        const res = await fetch('/api/auth/decoy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sequence })
        });
        if (!res.ok) {
            const data = await res.json().catch(() => null);
            const err = new Error('Unlock failed');
            err.status = res.status;
            err.retryAfter = data?.retryAfter;
            throw err;
        }
        return res.json();
    },
    async checkSetup() { return this.request('/auth/status'); },
    async checkSession() {
        try {
            const res = await fetch('/api/auth/me', { cache: 'no-store' });
            if (res.ok) return { authenticated: true };
            return { authenticated: false };
        } catch { return { authenticated: false }; }
    },
    async setup(username, password, decoySequence) { return this.request('/auth/setup', { method: 'POST', body: JSON.stringify({ username, password, decoySequence }) }); },
    async login(username, password) { return this.request('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }); },
    async logout() { return this.request('/auth/logout', { method: 'POST' }); },
    async changePassword(currentPassword, newPassword, signOutOthers = false) { return this.request('/auth/password', { method: 'PUT', body: JSON.stringify({ currentPassword, newPassword, signOutOthers }) }); },
    async updateDecoyPattern(currentPassword, decoySequence) { return this.request('/auth/decoy-pattern', { method: 'PUT', body: JSON.stringify({ currentPassword, decoySequence }) }); },
    async listSessions() { return this.request('/auth/sessions'); },
    async revokeOtherSessions() { return this.request('/auth/sessions/revoke-others', { method: 'POST' }); },
    async revokeSession(ref) { return this.request(`/auth/sessions/${encodeURIComponent(ref)}`, { method: 'DELETE' }); },


    // Files
    async getFiles(folderId = undefined, isTemp = false) {
        let qs = `is_temp=${isTemp ? '1' : '0'}`;
        if (folderId === null) {
            return this.request(`/files?folder_id=&${qs}`);
        } else if (folderId) {
            return this.request(`/files?folder_id=${folderId}&${qs}`);
        }
        return this.request(`/files?${qs}`);
    },
    async getHtmlPackages() { return this.request('/files?is_html_package=1'); },
    async getBrowserTools() { return this.request('/files?is_tool=1'); },
    async getFileRawContent(id) {
        const res = await fetch(`/api/files/${encodeURIComponent(id)}/content`, { cache: 'no-store' });
        if (res.status === 401) {
            window.location.hash = '';
            window.location.reload();
            throw new Error('Unauthorized');
        }
        if (!res.ok) {
            const err = await res.json().catch(() => null);
            throw new Error(err?.error || `Failed to load file (${res.status})`);
        }
        return res.arrayBuffer();
    },
    async getStorageStats() { return this.request('/files/stats'); },
    async searchFiles(query) { return this.request(`/files/search/${encodeURIComponent(query)}`); },
    async uploadFile(file, folderId = null, isEncrypted = false, tempOpts = null) {
        return this.uploadFileXHR(file, folderId, isEncrypted, tempOpts, () => {});
    },
    uploadFileXHR(file, folderId = null, isEncrypted = false, tempOpts = null, onProgress = () => {}) {
        return new Promise((resolve, reject) => {
            const formData = new FormData();
            formData.append('file', file);
            if (folderId) formData.append('folder_id', folderId);
            if (isEncrypted) formData.append('is_encrypted', 'true');
            if (tempOpts) {
                formData.append('is_temp', 'true');
                if (tempOpts.is_one_time) formData.append('is_one_time', 'true');
                if (tempOpts.expires_at) formData.append('expires_at', tempOpts.expires_at);
            }

            const xhr = new XMLHttpRequest();
            xhr.open('POST', '/api/files', true);

            xhr.upload.onprogress = (event) => {
                if (event.lengthComputable) {
                    const percentComplete = (event.loaded / event.total) * 100;
                    onProgress(percentComplete, event.loaded, event.total);
                }
            };

            xhr.onload = () => {
                if (xhr.status === 401) {
                    window.location.hash = '#login';
                    reject(new Error('Unauthorized'));
                    return;
                }
                try {
                    const data = JSON.parse(xhr.responseText);
                    if (xhr.status >= 200 && xhr.status < 300) {
                        resolve(data);
                    } else {
                        reject(new Error(data.error || 'Upload failed'));
                    }
                } catch (e) {
                    reject(new Error('Invalid response from server'));
                }
            };

            xhr.onerror = () => reject(new Error('Network error during upload'));
            xhr.send(formData);
        });
    },
    async updateFile(id, updates) { return this.request(`/files/${id}`, { method: 'PUT', body: JSON.stringify(updates) }); },
    async moveFile(id, folder_id) { return this.request(`/files/${id}`, { method: 'PUT', body: JSON.stringify({ folder_id: folder_id || null }) }); },
    async toggleFile(id) { return this.request(`/files/${id}/toggle`, { method: 'POST' }); },
    async deleteFile(id) { return this.request(`/files/${id}`, { method: 'DELETE' }); },
    async batchDelete({ file_ids = [], folder_ids = [] }) {
        return this.request('/files/batch-delete', {
            method: 'POST',
            body: JSON.stringify({ file_ids, folder_ids })
        });
    },
    async inspectImportUrl(url, signal) {
        return this.request('/files/import-url/inspect', {
            method: 'POST',
            body: JSON.stringify({ url }),
            signal
        });
    },
    async getCliUploads(folderId = undefined) {
        if (folderId === null) return this.request('/files/cli-uploads?folder_id=');
        if (folderId) return this.request(`/files/cli-uploads?folder_id=${encodeURIComponent(folderId)}`);
        return this.request('/files/cli-uploads');
    },
    async createCliUpload({ name, local_path, folder_id = null, expires_hours = 2, notes = '' }) {
        return this.request('/files/cli-uploads', {
            method: 'POST',
            body: JSON.stringify({ name, local_path, folder_id, expires_hours, notes })
        });
    },
    async getCliUpload(id) {
        return this.request(`/files/cli-uploads/${encodeURIComponent(id)}`);
    },
    async deleteCliUpload(id) {
        return this.request(`/files/cli-uploads/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    async importFileFromUrl({ url, filename = '', folderId = null, onEvent = () => {}, signal } = {}) {
        const res = await fetch('/api/files/import-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                url,
                filename: filename || undefined,
                folder_id: folderId || null
            }),
            signal
        });

        if (res.status === 401) {
            window.location.hash = '';
            window.location.reload();
            throw new Error('Unauthorized');
        }

        if (!res.ok) {
            const data = await res.json().catch(() => null);
            throw new Error(data?.error || `Import failed (${res.status})`);
        }

        if (!res.body) {
            throw new Error('Streaming response not supported by browser');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let completedFile = null;

        const processChunk = (block) => {
            const lines = block.split(/\r?\n/);
            for (const line of lines) {
                if (!line.startsWith('data:')) continue;
                const payload = line.slice(5).trim();
                if (!payload) continue;
                let event;
                try { event = JSON.parse(payload); } catch { continue; }
                onEvent(event);
                if (event.type === 'error') {
                    throw new Error(event.error || 'Import failed');
                }
                if (event.type === 'done') {
                    completedFile = event.file;
                }
            }
        };

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const parts = buffer.split(/\r?\n\r?\n/);
                buffer = parts.pop() || '';
                for (const part of parts) {
                    if (part.trim()) processChunk(part);
                }
            }
            buffer += decoder.decode();
            if (buffer.trim()) processChunk(buffer);
        } finally {
            reader.releaseLock();
        }

        if (!completedFile) {
            throw new Error('Import ended unexpectedly before completing');
        }
        return completedFile;
    },

    // Folders
    async getFolders(parentId = undefined) {
        if (parentId === null) return this.request('/folders?parent_id=');
        if (parentId) return this.request(`/folders?parent_id=${parentId}`);
        return this.request('/folders');
    },
    async createFolder(name, parent_id = null) { return this.request('/folders', { method: 'POST', body: JSON.stringify({ name, parent_id }) }); },
    async renameFolder(id, name) { return this.request(`/folders/${id}`, { method: 'PUT', body: JSON.stringify({ name }) }); },
    async moveFolder(id, parent_id) { return this.request(`/folders/${id}`, { method: 'PUT', body: JSON.stringify({ parent_id: parent_id || null }) }); },
    async deleteFolder(id) { return this.request(`/folders/${id}`, { method: 'DELETE' }); },

    // Shares
    async getShares() { return this.request('/shares'); },
    async createShare(file_id, expires_at = null) { return this.request('/shares', { method: 'POST', body: JSON.stringify({ file_id, expires_at }) }); },
    async deleteShare(id) { return this.request(`/shares/${id}`, { method: 'DELETE' }); },

    // Config
    async getConfig() { return this.request('/config'); },
    async updateConfig(updates) { return this.request('/config', { method: 'PUT', body: JSON.stringify(updates) }); },
    async generateOneTimeLink(ttlHours = 1) { return this.request('/config/one-time-link', { method: 'POST', body: JSON.stringify({ ttlHours }) }); },
    async getSchemaStatus() { return this.request('/config/schema-status'); },
    async applySchema() { return this.request('/config/apply-schema', { method: 'POST' }); },
    async resetDb() { return this.request('/config/dev/reset-db', { method: 'POST' }); },
    async clearR2() { return this.request('/config/dev/clear-r2', { method: 'POST' }); },

    // Tools
    async getGitHubToolsSource() { return this.request('/tools/github'); },
    async testGitHubToolsSource(payload) { return this.request('/tools/github/test', { method: 'POST', body: JSON.stringify(payload) }); },
    async saveGitHubToolsSource(payload) { return this.request('/tools/github', { method: 'PUT', body: JSON.stringify(payload) }); },
    async syncGitHubTools(force = false) { return this.request('/tools/github/sync', { method: 'POST', body: JSON.stringify({ force }) }); },
    async syncSingleGitHubTool(fileId) { return this.request(`/tools/github/sync/${encodeURIComponent(fileId)}`, { method: 'POST' }); },
    async rotateGitHubWebhookSecret() { return this.request('/tools/github/webhook-secret', { method: 'POST' }); },
    async disconnectGitHubToolsSource(deleteTools = false) { return this.request(`/tools/github?delete_tools=${deleteTools ? '1' : '0'}`, { method: 'DELETE' }); },

    // Pastes
    async getPastes() { return this.request('/pastes'); },
    async getPaste(id) { return this.request(`/pastes/${id}`); },
    async createPaste(name, content) { return this.request('/pastes', { method: 'POST', body: JSON.stringify({ name, content }) }); },
    async updatePaste(id, updates) { return this.request(`/pastes/${id}`, { method: 'PUT', body: JSON.stringify(updates) }); },
    async deletePaste(id) { return this.request(`/pastes/${id}`, { method: 'DELETE' }); },
    async batchDeletePastes(ids) { return this.request('/pastes/batch-delete', { method: 'POST', body: JSON.stringify({ ids }) }); },

    // HTML Package Templates
    async getHtmlTemplates() { return this.request('/html-templates'); },
    async getHtmlTemplate(id) { return this.request(`/html-templates/${encodeURIComponent(id)}`); },
    async createHtmlTemplate(payload) { return this.request('/html-templates', { method: 'POST', body: JSON.stringify(payload) }); },
    async updateHtmlTemplate(id, updates) { return this.request(`/html-templates/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(updates) }); },
    async deleteHtmlTemplate(id) { return this.request(`/html-templates/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
};
