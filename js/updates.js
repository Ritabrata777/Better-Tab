// "Update available": checks GitHub (Ritabrata777/Better-Tab) for new commits on `main`
// and shows a small notice with one-click "Update now".
// Only talks to api.github.com (public, no sign-in) and sends nothing about you.
import * as store from './store.js';
import { note } from './quiet-errors.js';

export const REPO = 'Ritabrata777/Better-Tab';
const COMMIT_API = REPO ? `https://api.github.com/repos/${REPO}/commits/main` : '';
export const MAIN_ZIP = REPO ? `https://github.com/${REPO}/archive/refs/heads/main.zip` : '';

const KEY = 'upd:last';            // { at, latest }
const DISMISSED = 'upd:dismissed'; // sha/version dismissed by user
export const INSTALLED_SHA = 'upd:sha';
const CHECK_INTERVAL = 15 * 60 * 1000;

/** The installed version, from the manifest. */
export async function currentVersion() {
  try { if (globalThis.chrome?.runtime?.getManifest) return chrome.runtime.getManifest().version; } catch { /* not an extension page */ }
  try { return (await (await fetch('manifest.json', { cache: 'no-store' })).json()).version; } catch { return '0'; }
}

export async function installedSha() {
  return (await store.get(INSTALLED_SHA))[INSTALLED_SHA] || '';
}

const parts = (v) => String(v || '').replace(/^v/i, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
/** > 0 when a is newer than b. "v1" equals "1.0.0". */
export function compareVersions(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length, 3); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

async function latestCommit() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(COMMIT_API, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store', signal: ctrl.signal });
    if (!r.ok) throw new Error('GitHub commits ' + r.status);
    const j = await r.json();
    const sha = String(j.sha || '');
    const short = sha.slice(0, 7);
    const msg = String(j.commit?.message || '').split('\n')[0].trim();
    return {
      sha,
      short,
      version: short,
      title: msg || `Commit ${short}`,
      notes: j.html_url || `https://github.com/${REPO}/commits/main`,
      download: MAIN_ZIP,
      isBranch: true,
      at: Date.now(),
    };
  } finally {
    clearTimeout(t);
  }
}

/** Always fetches the latest `main` commit package for one-click manual updates. */
export async function fetchLatestUpdate() {
  if (!COMMIT_API) throw new Error('No GitHub repository configured.');
  const latest = await latestCommit();
  await store.set({ [KEY]: { at: Date.now(), latest } });
  return latest;
}

/**
 * Checks GitHub `main` for newer changes since the last recorded commit SHA.
 * Sets an initial baseline on first check so fresh installs don't show a false alert.
 */
export async function checkForUpdate({ force = false, ignoreDismissed = false } = {}) {
  if (!COMMIT_API) return null;
  const got = await store.get([KEY, DISMISSED, INSTALLED_SHA]);
  let latest = got[KEY]?.latest || null;
  if (force || !got[KEY] || Date.now() - got[KEY].at > CHECK_INTERVAL) {
    try {
      latest = await latestCommit();
      await store.set({ [KEY]: { at: Date.now(), latest } });
    } catch (e) {
      note('update check failed', e);
      if (force) throw e;
    }
  }
  if (!latest?.sha) return null;
  const mineSha = got[INSTALLED_SHA];
  if (!mineSha) {
    await store.set({ [INSTALLED_SHA]: latest.sha });
    return null;
  }
  if (latest.sha === mineSha) return null;
  if (!ignoreDismissed && got[DISMISSED] === latest.sha) return null;
  return latest;
}

export const dismissUpdate = (id) => store.set({ [DISMISSED]: id });

/** Downloads a zip archive into memory, reporting 0–1 progress when Content-Length is present. */
export async function fetchPackageBytes(url, onProgress) {
  const r = await fetch(url, { credentials: 'omit', cache: 'no-store' });
  if (!r.ok) throw new Error(`Couldn’t download the update (${r.status}).`);
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !total) return r.arrayBuffer();
  const reader = r.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    onProgress?.(Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out.buffer;
}
