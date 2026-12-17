// Helpers for organizing DropVault HTML tools according to their GitHub repository folder tree.

export const LOCAL_FOLDER_KEY = '__local__';

function parseMeta(tool) {
    if (!tool?.pkg_meta) return {};
    try { return JSON.parse(tool.pkg_meta) || {}; } catch { return {}; }
}

/**
 * Returns the relative GitHub folder path for a tool:
 * - "active-directory" or "forensics/windows" for tools inside GitHub subfolders
 * - "" for GitHub tools at the repo/prefix root
 * - LOCAL_FOLDER_KEY ("__local__") for manually uploaded (non-GitHub) tools
 */
export function getToolFolderPath(tool, pathPrefix = '') {
    const meta = parseMeta(tool);
    const isGitHub = Boolean(tool?.tool_source_id || meta.source_provider === 'github' || tool?.tool_source_path || meta.source_path);
    if (!isGitHub) return LOCAL_FOLDER_KEY;

    let fullPath = String(tool?.tool_source_path || meta.source_path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const cleanPrefix = String(pathPrefix || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (cleanPrefix && fullPath.startsWith(`${cleanPrefix}/`)) {
        fullPath = fullPath.slice(cleanPrefix.length + 1);
    }

    const lastSlash = fullPath.lastIndexOf('/');
    return lastSlash === -1 ? '' : fullPath.slice(0, lastSlash);
}

export function hasAnySubfolders(tools, pathPrefix = '') {
    return tools.some((t) => {
        const fp = getToolFolderPath(t, pathPrefix);
        return fp !== '' && fp !== LOCAL_FOLDER_KEY;
    });
}

function compareFolderKeys(a, b) {
    if (a === b) return 0;
    if (a === LOCAL_FOLDER_KEY) return 1;
    if (b === LOCAL_FOLDER_KEY) return -1;
    if (a === '') return 1;
    if (b === '') return -1;
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Groups tools by exact relative GitHub folder path.
 */
export function buildFolderGroups(tools, pathPrefix = '') {
    const map = new Map();
    for (const tool of tools) {
        const key = getToolFolderPath(tool, pathPrefix);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(tool);
    }

    return Array.from(map.entries())
        .sort(([a], [b]) => compareFolderKeys(a, b))
        .map(([key, items]) => {
            const isLocal = key === LOCAL_FOLDER_KEY;
            const isRoot = key === '';
            const segments = isLocal || isRoot ? [] : key.split('/').filter(Boolean);
            const label = isLocal ? 'Uploaded Locally' : isRoot ? 'Root' : segments.join(' / ');
            return { key, label, segments, isLocal, isRoot, tools: items };
        });
}

/**
 * Returns top-level folder filter pills (e.g. "active-directory", "forensics", "Root", "Uploaded").
 */
export function getTopLevelFolderPills(tools, pathPrefix = '') {
    const counts = new Map();
    for (const tool of tools) {
        const fp = getToolFolderPath(tool, pathPrefix);
        const topKey = fp === LOCAL_FOLDER_KEY || fp === '' ? fp : fp.split('/')[0];
        counts.set(topKey, (counts.get(topKey) || 0) + 1);
    }

    return Array.from(counts.entries())
        .sort(([a], [b]) => compareFolderKeys(a, b))
        .map(([key, count]) => ({
            key,
            label: key === LOCAL_FOLDER_KEY ? 'Uploaded Locally' : key === '' ? 'Root' : key,
            isLocal: key === LOCAL_FOLDER_KEY,
            isRoot: key === '',
            count,
        }));
}

/**
 * Filters tools belonging to a selected top-level folder pill (including nested subfolders).
 */
export function matchesFolderPill(tool, pillKey, pathPrefix = '') {
    if (pillKey === null || pillKey === undefined) return true;
    const fp = getToolFolderPath(tool, pathPrefix);
    if (pillKey === LOCAL_FOLDER_KEY || pillKey === '') return fp === pillKey;
    return fp === pillKey || fp.startsWith(`${pillKey}/`);
}

/**
 * Computes direct child folders and direct tools at a given folder path for Explorer mode.
 */
export function getExplorerLevel(tools, pathPrefix = '', currentPath = '') {
    const subfolderMap = new Map();
    const directTools = [];

    for (const tool of tools) {
        const fp = getToolFolderPath(tool, pathPrefix);

        if (currentPath === LOCAL_FOLDER_KEY) {
            if (fp === LOCAL_FOLDER_KEY) directTools.push(tool);
            continue;
        }

        if (fp === LOCAL_FOLDER_KEY) {
            if (currentPath === '') {
                if (!subfolderMap.has(LOCAL_FOLDER_KEY)) {
                    subfolderMap.set(LOCAL_FOLDER_KEY, {
                        name: 'Uploaded Locally',
                        path: LOCAL_FOLDER_KEY,
                        isLocal: true,
                        toolCount: 0,
                        childFolders: new Set(),
                    });
                }
                subfolderMap.get(LOCAL_FOLDER_KEY).toolCount++;
            }
            continue;
        }

        if (fp === currentPath) {
            directTools.push(tool);
            continue;
        }

        const prefix = currentPath ? `${currentPath}/` : '';
        if (!fp.startsWith(prefix)) continue;

        const rest = fp.slice(prefix.length);
        const parts = rest.split('/').filter(Boolean);
        if (parts.length === 0) continue;

        const childName = parts[0];
        const childPath = prefix + childName;
        if (!subfolderMap.has(childPath)) {
            subfolderMap.set(childPath, {
                name: childName,
                path: childPath,
                isLocal: false,
                toolCount: 0,
                childFolders: new Set(),
            });
        }
        const entry = subfolderMap.get(childPath);
        entry.toolCount++;
        if (parts.length > 1) entry.childFolders.add(parts[1]);
    }

    const subfolders = Array.from(subfolderMap.values())
        .sort((a, b) => compareFolderKeys(a.path, b.path))
        .map(({ childFolders, ...rest }) => ({ ...rest, subfolderCount: childFolders.size }));

    return { subfolders, directTools };
}
