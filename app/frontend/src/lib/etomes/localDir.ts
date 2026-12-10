import type { ProjectFile } from './types';

/**
 * Local-mode bridge: keeps the user-picked directory handle per app (IndexedDB),
 * reads the real project files from disk and writes AI changes back to it.
 */

const DB_NAME = 'etomes-local';
const STORE = 'handles';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', '.vite', '.next', 'coverage']);
const TEXT_EXT = /\.(tsx?|jsx?|css|json|html|md)$/i;
const MAX_FILES = 80;
const MAX_BYTES = 200 * 1024;

type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>;
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
};

interface WritableHandle {
  createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function saveDirHandle(appId: number, handle: FileSystemDirectoryHandle): Promise<unknown> {
  return tx('readwrite', (s) => s.put(handle, appId));
}

export async function loadDirHandle(appId: number): Promise<FileSystemDirectoryHandle | null> {
  try {
    return ((await tx('readonly', (s) => s.get(appId))) as FileSystemDirectoryHandle | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Ensure read/write access; must be triggered from a user gesture if the browser asks again. */
export async function ensureAccess(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const h = handle as PermissionHandle;
  if (!h.queryPermission) return true;
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  return (await h.requestPermission?.({ mode: 'readwrite' })) === 'granted';
}

/** Read the project's text source files from disk (skips dependencies and build output). */
export async function readDirectory(root: FileSystemDirectoryHandle): Promise<ProjectFile[]> {
  const files: ProjectFile[] = [];
  const walk = async (dir: PermissionHandle, prefix: string) => {
    if (!dir.entries) return;
    for await (const [name, entry] of dir.entries()) {
      if (files.length >= MAX_FILES) return;
      if (entry.kind === 'directory') {
        if (!SKIP_DIRS.has(name) && !name.startsWith('.')) await walk(entry as PermissionHandle, `${prefix}${name}/`);
      } else if (TEXT_EXT.test(name) && name !== 'package-lock.json' && name !== 'pnpm-lock.yaml') {
        const file = await (entry as FileSystemFileHandle).getFile();
        if (file.size <= MAX_BYTES) files.push({ path: `${prefix}${name}`, content: await file.text() });
      }
    }
  };
  await walk(root as PermissionHandle, '');
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** Write changed files and remove files the new version dropped. Returns counts. */
export async function syncDirectory(
  root: FileSystemDirectoryHandle,
  files: ProjectFile[],
  removed: string[] = []
): Promise<{ written: number; removed: number }> {
  let written = 0;
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    const name = parts.pop();
    if (!name) continue;
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
    const handle = (await dir.getFileHandle(name, { create: true })) as unknown as WritableHandle;
    const writable = await handle.createWritable();
    await writable.write(file.content);
    await writable.close();
    written++;
  }
  let count = 0;
  for (const path of removed) {
    const parts = path.split('/').filter(Boolean);
    const name = parts.pop();
    if (!name) continue;
    try {
      let dir = root;
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      await dir.removeEntry(name);
      count++;
    } catch {
      /* already gone */
    }
  }
  return { written, removed: count };
}
