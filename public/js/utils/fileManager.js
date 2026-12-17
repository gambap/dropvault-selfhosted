import { api } from '../api.js';

export class FileManager {
    constructor() {
        this.currentFolderId = null;
        this.allFoldersCache = [];
        this.searchQuery = null;

        this.viewMode = localStorage.getItem('dropvault_view_mode') || 'grid';
        this.sortBy = localStorage.getItem('dropvault_sort_by') || 'name';
        this.sortOrder = localStorage.getItem('dropvault_sort_order') || 'asc';

        this.selectedItems = new Set(); // Stores strings like "file_123" or "folder_456"
        this.contentCache = new Map(); // folderId || '__root__' -> { folders, files, timestamp }
    }

    async init() {
        try {
            const { folders } = await api.getFolders();
            this.allFoldersCache = folders;
        } catch (e) {
            this.allFoldersCache = [];
        }
    }

    clearCache(folderId = null) {
        if (folderId !== null) {
            this.contentCache.delete(folderId || '__root__');
        } else {
            this.contentCache.clear();
        }
    }

    buildBreadcrumbs(targetFolderId = this.currentFolderId) {
        const trail = [];
        let cur = targetFolderId;
        while (cur) {
            const folder = this.allFoldersCache.find(f => f.id === cur);
            if (!folder) break;
            trail.unshift({ id: folder.id, name: folder.name });
            cur = folder.parent_id;
        }
        return trail;
    }

    getParentFolderId(folderId = this.currentFolderId) {
        if (!folderId) return null;
        const folder = this.allFoldersCache.find(f => f.id === folderId);
        return folder ? folder.parent_id : null;
    }

    resolvePathToFolderId(pathStr) {
        if (!pathStr) return null;
        const segments = pathStr.split('/').map(decodeURIComponent).filter(Boolean);
        let parentId = null;
        for (const segment of segments) {
            const folder = this.allFoldersCache.find(f => 
                ((parentId === null && !f.parent_id) || f.parent_id === parentId) &&
                f.name.toLowerCase() === segment.toLowerCase()
            );
            if (!folder) return null;
            parentId = folder.id;
        }
        return parentId;
    }

    async fetchCurrentContent(forceRefresh = false) {
        const cacheKey = this.searchQuery ? null : (this.currentFolderId || '__root__');
        if (!forceRefresh && cacheKey && this.contentCache.has(cacheKey)) {
            const cached = this.contentCache.get(cacheKey);
            // Cache valid for 60 seconds
            if (Date.now() - cached.timestamp < 60000) {
                return {
                    folders: [...cached.folders],
                    files: [...cached.files],
                    fromCache: true
                };
            }
        }

        let folders = [];
        let files = [];

        if (this.searchQuery) {
            const res = await api.searchFiles(this.searchQuery);
            folders = res.folders || [];
            files = res.files || [];
        } else {
            const [folderRes, fileRes] = await Promise.all([
                this.currentFolderId ? api.getFolders(this.currentFolderId) : api.getFolders(null),
                this.currentFolderId ? api.getFiles(this.currentFolderId) : api.getFiles(null),
            ]);
            folders = folderRes.folders || [];
            files = fileRes.files || [];
            if (cacheKey) {
                this.contentCache.set(cacheKey, {
                    folders: [...folders],
                    files: [...files],
                    timestamp: Date.now()
                });
            }
        }

        // Apply sorting
        const sortMultiplier = this.sortOrder === 'asc' ? 1 : -1;

        const sortFn = (a, b) => {
            if (this.sortBy === 'name') {
                return a.name.localeCompare(b.name) * sortMultiplier;
            } else if (this.sortBy === 'size') {
                const sizeA = a.size || 0;
                const sizeB = b.size || 0;
                return (sizeA - sizeB) * sortMultiplier;
            } else if (this.sortBy === 'date') {
                const dateA = new Date(a.created_at || 0).getTime();
                const dateB = new Date(b.created_at || 0).getTime();
                return (dateA - dateB) * sortMultiplier;
            }
            return 0;
        };

        folders.sort(sortFn);
        files.sort(sortFn);

        return { folders, files, fromCache: false };
    }

    toggleSelection(type, id) {
        const key = `${type}_${id}`;
        if (this.selectedItems.has(key)) {
            this.selectedItems.delete(key);
        } else {
            this.selectedItems.add(key);
        }
    }

    clearSelection() {
        this.selectedItems.clear();
    }

    setViewMode(mode) {
        this.viewMode = mode;
        localStorage.setItem('dropvault_view_mode', mode);
    }

    setSort(by, order) {
        this.sortBy = by;
        this.sortOrder = order;
        localStorage.setItem('dropvault_sort_by', by);
        localStorage.setItem('dropvault_sort_order', order);
    }
}
