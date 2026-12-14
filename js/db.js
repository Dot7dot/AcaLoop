// IndexedDB wrapper: projects (JSON), media (blobs + meta), settings (key/value).
const NAME = 'acaloop';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const rq = indexedDB.open(NAME, 3);
    rq.onupgradeneeded = () => {
      const d = rq.result;
      if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('media')) {
        const m = d.createObjectStore('media', { keyPath: 'id' });
        m.createIndex('project', 'project');
      }
      if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'k' });
      // v2: cached denoised audio (Int16 per channel), keyed by media id + strength
      if (!d.objectStoreNames.contains('denoised')) {
        const n = d.createObjectStore('denoised', { keyPath: 'id' });
        n.createIndex('media', 'media');
      }
      // v3: per-take frame cache (JPEG frames in chunks + a meta record); keys are `${mediaId}|...`
      if (!d.objectStoreNames.contains('frames')) d.createObjectStore('frames', { keyPath: 'id' });
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then((d) => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store), t);
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const db = {
  async putProject(p) { await tx('projects', 'readwrite', (s) => s.put(p)); },
  async getProject(id) { const d = await open(); return req(d.transaction('projects').objectStore('projects').get(id)); },
  async listProjects() {
    const d = await open();
    const all = await req(d.transaction('projects').objectStore('projects').getAll());
    return all.map((p) => ({ id: p.id, title: p.title, updated: p.updated || 0, tracks: (p.tracks || []).length }))
      .sort((a, b) => b.updated - a.updated);
  },
  async deleteProject(id) {
    const d = await open();
    const keys = await req(d.transaction('media').objectStore('media').index('project').getAllKeys(id));
    await tx('projects', 'readwrite', (s) => s.delete(id));
    for (const k of keys) await this.deleteMedia(k);
  },
  async putMedia(rec) { await tx('media', 'readwrite', (s) => s.put(rec)); },
  async getMedia(id) { const d = await open(); return req(d.transaction('media').objectStore('media').get(id)); },
  async deleteMedia(id) {
    await tx('media', 'readwrite', (s) => s.delete(id));
    await this.deleteDenoisedFor(id);
    await this.deleteFramesFor(id);
  },
  async putFramesChunk(rec) { await tx('frames', 'readwrite', (s) => s.put(rec)); },
  async getFramesChunk(key) { const d = await open(); return req(d.transaction('frames').objectStore('frames').get(key)); },
  async deleteFramesFor(mediaId) {
    const d = await open();
    await new Promise((res, rej) => {
      const t = d.transaction('frames', 'readwrite');
      t.objectStore('frames').delete(IDBKeyRange.bound(mediaId + '|', mediaId + '|\uffff'));
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  },
  async putDenoised(rec) { await tx('denoised', 'readwrite', (s) => s.put(rec)); },
  async getDenoised(id) { const d = await open(); return req(d.transaction('denoised').objectStore('denoised').get(id)); },
  async deleteDenoisedFor(mediaId) {
    const d = await open();
    const keys = await req(d.transaction('denoised').objectStore('denoised').index('media').getAllKeys(mediaId));
    for (const k of keys) await tx('denoised', 'readwrite', (s) => s.delete(k));
  },
  async mediaIds(projectId) {
    const d = await open();
    return req(d.transaction('media').objectStore('media').index('project').getAllKeys(projectId));
  },
  async getSetting(k, dflt = null) {
    const d = await open();
    const r = await req(d.transaction('settings').objectStore('settings').get(k));
    return r ? r.v : dflt;
  },
  async setSetting(k, v) { await tx('settings', 'readwrite', (s) => s.put({ k, v })); },
  async estimate() {
    try { return await navigator.storage.estimate(); } catch { return null; }
  },
};

export async function requestPersistence() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { /* ignore */ }
  return false;
}
