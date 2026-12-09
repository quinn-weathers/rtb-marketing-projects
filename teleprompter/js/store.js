// Script storage in this browser (IndexedDB). Nothing leaves the device.
// Each script carries folderId and tags so folders can be added later without a migration.

const DB_NAME = 'rtb-teleprompter';
const DB_VERSION = 1;
let dbp = null;

function db() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('scripts')) {
        const s = d.createObjectStore('scripts', { keyPath: 'id' });
        s.createIndex('lastOpenedAt', 'lastOpenedAt');
        s.createIndex('folderId', 'folderId');
      }
      if (!d.objectStoreNames.contains('folders')) {
        d.createObjectStore('folders', { keyPath: 'id' }); // reserved for a later version
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction('scripts', mode);
    const store = t.objectStore('scripts');
    let result;
    Promise.resolve(fn(store)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function makeScript({ title = 'Untitled script', body = '', source = '' } = {}) {
  const now = Date.now();
  return { id: newId(), title, body, source, folderId: null, tags: [], createdAt: now, updatedAt: now, lastOpenedAt: now, v: 1 };
}

export const list = () => tx('readonly', (s) => reqP(s.getAll()))
  .then((all) => all.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0)));
export const get = (id) => tx('readonly', (s) => reqP(s.get(id)));
export const put = (script) => tx('readwrite', (s) => reqP(s.put(script)));
export const remove = (id) => tx('readwrite', (s) => reqP(s.delete(id)));

// Ask the browser not to clear our data under storage pressure (granted at its discretion).
export async function persist() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* ignore */ }
  return false;
}
