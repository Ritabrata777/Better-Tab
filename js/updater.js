// Folder handle storage and file-writing helpers for unpacked extension updates.
export const JUST_UPDATED = 'upd:just';

const DB = 'bettertab-updater';
const STORE = 'handles';
const KEY = 'folder';

/** True where in-place folder updates are supported by the browser. */
export const canUpdateInPlace = () => typeof window.showDirectoryPicker === 'function' && !!globalThis.chrome?.runtime?.reload;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function runIdb(mode, fn) {
  const d = await openDb();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => { d.close(); resolve(req?.result); };
    tx.onerror = () => { d.close(); reject(tx.error); };
  });
}

const savedFolder = () => runIdb('readonly', (s) => s.get(KEY)).catch(() => null);
const saveFolder = (h) => runIdb('readwrite', (s) => s.put(h, KEY));
export const forgetFolder = () => runIdb('readwrite', (s) => s.delete(KEY));
export async function folderName() { return (await savedFolder())?.name || ''; }

async function readManifest(dir) {
  try {
    const fh = await dir.getFileHandle('manifest.json');
    return JSON.parse(await (await fh.getFile()).text());
  } catch {
    return null;
  }
}

async function verifyFolder(dir, checkManifest) {
  const m = await readManifest(dir);
  await checkManifest(m);
}

/** Returns the remembered BetterTab directory handle, or asks the user to choose it. */
export async function pickUpdateFolder(beforePick, checkManifest) {
  let dir = await savedFolder();
  if (dir) {
    const perm = await dir.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted' && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') dir = null;
    if (dir) {
      try { await verifyFolder(dir, checkManifest); return dir; } catch { dir = null; }
    }
  }
  if (beforePick && !(await beforePick())) throw new DOMException('Cancelled', 'AbortError');
  dir = await window.showDirectoryPicker({ id: 'bettertab', mode: 'readwrite' });
  await verifyFolder(dir, checkManifest);
  await saveFolder(dir);
  return dir;
}

/** Writes extracted extension files into `dir`, writing `manifest.json` last. */
export async function applyExtractedFiles(dir, files, onProgress) {
  const order = [...files.keys()].filter((n) => n !== 'manifest.json');
  if (files.has('manifest.json')) order.push('manifest.json');
  let done = 0;
  for (const path of order) {
    const parts = path.split('/').filter(Boolean);
    if (parts.some((p) => p === '..' || p === '.')) continue;
    let target = dir;
    for (const seg of parts.slice(0, -1)) target = await target.getDirectoryHandle(seg, { create: true });
    const fh = await target.getFileHandle(parts.at(-1), { create: true });
    const stream = await fh.createWritable();
    await stream.write(files.get(path));
    await stream.close();
    onProgress?.(++done / order.length);
  }
}
