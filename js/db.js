// IndexedDB wrapper: projects (JSON), media (blobs + meta), settings (key/value).
const NAME = 'acaloop';
let dbp = null;

function open() {
  if (dbp) return dbp;
  const p = new Promise((res, rej) => {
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
    rq.onsuccess = () => {
      const d = rq.result;
      // iOS can drop the connection when the app is suspended; forget it so the next call reopens
      d.onclose = () => { if (dbp === p) dbp = null; };
      d.onversionchange = () => { try { d.close(); } catch { /* ignore */ } if (dbp === p) dbp = null; };
      res(d);
    };
    rq.onerror = () => { if (dbp === p) dbp = null; rej(rq.error); };
    rq.onblocked = () => {};
  });
  dbp = p;
  return p;
}

const connLost = (e) => !!e && (e.name === 'InvalidStateError' || e.name === 'TransactionInactiveError' || /connection.*(lost|closing|closed)|database.*closing/i.test(String(e.message || '')));

/** Run fn(db); if the cached connection turns out to be dead, reopen and retry once. */
async function withDb(fn) {
  try { return await fn(await open()); }
  catch (e) {
    if (!connLost(e)) throw e;
    dbp = null;
    return fn(await open());
  }
}

function tx(store, mode, fn) {
  return withDb((d) => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store), t);
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const read = (store, fn) => withDb((d) => req(fn(d.transaction(store).objectStore(store))));

export const db = {
  async putProject(p) { await tx('projects', 'readwrite', (s) => s.put(p)); },
  getProject(id) { return read('projects', (s) => s.get(id)); },
  async listProjects() {
    const all = await read('projects', (s) => s.getAll());
    return all.map((p) => ({ id: p.id, title: p.title, updated: p.updated || 0, tracks: (p.tracks || []).length }))
      .sort((a, b) => b.updated - a.updated);
  },
  async deleteProject(id) {
    const keys = await read('media', (s) => s.index('project').getAllKeys(id));
    await tx('projects', 'readwrite', (s) => s.delete(id));
    for (const k of keys) await this.deleteMedia(k);
    await this.sweepOrphanCaches();
  },
  async putMedia(rec) { await tx('media', 'readwrite', (s) => s.put(rec)); },
  getMedia(id) { return read('media', (s) => s.get(id)); },
  async deleteMedia(id) {
    await tx('media', 'readwrite', (s) => s.delete(id));
    await this.deleteDenoisedFor(id);
    await this.deleteFramesFor(id);
  },
  async putFramesChunk(rec) { await tx('frames', 'readwrite', (s) => s.put(rec)); },
  getFramesChunk(key) { return read('frames', (s) => s.get(key)); },
  async deleteFramesFor(mediaId) {
    await tx('frames', 'readwrite', (s) => { s.delete(IDBKeyRange.bound(mediaId + '|', mediaId + '|\uffff')); });
  },
  /** Delete frame-cache and denoised records whose media no longer exists (leftovers of deleted projects/takes). */
  async sweepOrphanCaches() {
    const live = new Set(await read('media', (s) => s.getAllKeys()));
    const frameKeys = await read('frames', (s) => s.getAllKeys());
    const deadFrames = [...new Set(frameKeys.map((k) => String(k).split('|')[0]))].filter((m) => !live.has(m));
    for (const m of deadFrames) await this.deleteFramesFor(m);
    const dn = await read('denoised', (s) => s.getAll());
    for (const r of dn) if (!live.has(r.media)) await tx('denoised', 'readwrite', (s) => { s.delete(r.id); });
    return { frames: deadFrames.length, denoised: dn.filter((r) => !live.has(r.media)).length };
  },
  async putDenoised(rec) { await tx('denoised', 'readwrite', (s) => s.put(rec)); },
  getDenoised(id) { return read('denoised', (s) => s.get(id)); },
  async deleteDenoisedFor(mediaId) {
    const keys = await read('denoised', (s) => s.index('media').getAllKeys(mediaId));
    for (const k of keys) await tx('denoised', 'readwrite', (s) => { s.delete(k); });
  },
  mediaIds(projectId) { return read('media', (s) => s.index('project').getAllKeys(projectId)); },
  async getSetting(k, dflt = null) {
    const r = await read('settings', (s) => s.get(k));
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
