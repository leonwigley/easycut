// Everything is stored in this browser (IndexedDB). Nothing is uploaded anywhere.
//   projects: { id, name, data, createdAt, updatedAt, output: { bytes, at } | null, thumb }
//   files:    Blobs keyed `${projectId}:m:${mediaId}` (original), `${projectId}:p:${mediaId}`
//             (preview copy, if the browser can't play the original) and `${projectId}:output`.
import { defaultData, defaultStyle, defaultPauses } from './defaults.js';
import { normalizeClips } from './timeline.js';

const DB_NAME = 'easycut-v2';
let dbPromise;

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('projects', { keyPath: 'id' });
      d.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(stores, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode);
    let result;
    Promise.resolve(fn(t)).then((r) => (result = r), reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage transaction aborted'));
  });
}

const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const fileKey = (projectId, kind, mediaId) => (mediaId ? `${projectId}:${kind}:${mediaId}` : `${projectId}:${kind}`);
const projectRange = (projectId) => IDBKeyRange.bound(`${projectId}:`, `${projectId}:￿`);

/** Ask the browser not to clear our storage when space runs low. */
export async function requestPersistence() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}

export async function storageEstimate() {
  try { return await navigator.storage?.estimate?.(); } catch { return null; }
}

export async function listProjects() {
  const all = await tx('projects', 'readonly', (t) => req(t.objectStore('projects').getAll()));
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createProject(name, data = {}) {
  const now = Date.now();
  const project = {
    id: crypto.randomUUID().replaceAll('-', ''),
    name: String(name || 'Untitled').slice(0, 200),
    data: { ...defaultData(), ...data },
    createdAt: now,
    updatedAt: now,
    output: null,
    thumb: null,
  };
  await tx('projects', 'readwrite', (t) => { t.objectStore('projects').put(project); });
  return project;
}

/** Project with any settings added since it was saved filled in. */
export async function getProject(id) {
  const p = await tx('projects', 'readonly', (t) => req(t.objectStore('projects').get(id)));
  if (!p) return null;
  const saved = p.data || {};
  const base = defaultData();
  const style = defaultStyle();
  p.data = {
    ...base,
    ...saved,
    hook: { ...base.hook, ...saved.hook },
    pauses: { ...defaultPauses(), ...saved.pauses },
    audio: { ...base.audio, ...saved.audio },
    style: { caption: { ...style.caption, ...saved.style?.caption }, hook: { ...style.hook, ...saved.style?.hook } },
  };
  p.data.clips = normalizeClips(p.data.clips);
  return p;
}

export async function updateProject(id, changes) {
  return tx('projects', 'readwrite', async (t) => {
    const s = t.objectStore('projects');
    const p = await req(s.get(id));
    if (!p) throw new Error('Project not found');
    s.put({ ...p, ...changes, updatedAt: Date.now() });
  });
}

/** kind: 'm' (original media), 'p' (preview copy) or 'output'. */
export async function getFile(projectId, kind, mediaId) {
  return tx('files', 'readonly', (t) => req(t.objectStore('files').get(fileKey(projectId, kind, mediaId))));
}

export async function putFile(projectId, kind, mediaId, blob) {
  return tx('files', 'readwrite', (t) => { t.objectStore('files').put(blob, fileKey(projectId, kind, mediaId)); });
}

/** Deletes stored media no longer listed in the project. */
export async function removeUnusedFiles(projectId, mediaIds) {
  const keep = new Set(mediaIds);
  return tx('files', 'readwrite', async (t) => {
    const s = t.objectStore('files');
    const keys = await req(s.getAllKeys(projectRange(projectId)));
    for (const k of keys) {
      const [, kind, mediaId] = String(k).split(':');
      if ((kind === 'm' || kind === 'p') && !keep.has(mediaId)) s.delete(k);
    }
  });
}

export async function deleteProject(id) {
  return tx(['projects', 'files'], 'readwrite', (t) => {
    t.objectStore('projects').delete(id);
    t.objectStore('files').delete(projectRange(id));
  });
}
