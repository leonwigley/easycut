// Everything is stored in this browser (IndexedDB). Nothing is uploaded anywhere.
//   projects: { id, name, data, createdAt, updatedAt, hasPreview, output: { bytes, at } | null }
//   files:    Blobs keyed `${id}:source`, `${id}:preview`, `${id}:output`
import { defaultData, defaultStyle, defaultPauses } from './defaults.js';

const DB_NAME = 'easycut';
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

/** Ask the browser not to clear our storage when space runs low. */
export async function requestPersistence() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}

export async function listProjects() {
  const all = await tx('projects', 'readonly', (t) => req(t.objectStore('projects').getAll()));
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createProject(name, file, data = {}) {
  const now = Date.now();
  const project = {
    id: crypto.randomUUID().replaceAll('-', ''),
    name: String(name || 'Untitled').slice(0, 200),
    data: { ...defaultData(), ...data },
    sourceType: file.type || 'video/mp4',
    sourceName: file.name || 'video.mp4',
    createdAt: now,
    updatedAt: now,
    hasPreview: false,
    output: null,
  };
  // Store a plain Blob copy so the project doesn't depend on the original file handle.
  const blob = new Blob([await file.arrayBuffer()], { type: project.sourceType });
  await tx(['projects', 'files'], 'readwrite', (t) => {
    t.objectStore('projects').put(project);
    t.objectStore('files').put(blob, `${project.id}:source`);
  });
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

export async function getFile(id, kind) {
  return tx('files', 'readonly', (t) => req(t.objectStore('files').get(`${id}:${kind}`)));
}

export async function putFile(id, kind, blob) {
  return tx('files', 'readwrite', (t) => { t.objectStore('files').put(blob, `${id}:${kind}`); });
}

export async function deleteProject(id) {
  return tx(['projects', 'files'], 'readwrite', (t) => {
    t.objectStore('projects').delete(id);
    for (const kind of ['source', 'preview', 'output']) t.objectStore('files').delete(`${id}:${kind}`);
  });
}

/** { usage, quota } in bytes, if the browser reports it. */
export async function storageEstimate() {
  try { return await navigator.storage?.estimate?.(); } catch { return null; }
}
