// ============================================================================
// IndexedDB Offline Storage — PWA Terreno (Sistema CPF)
// Almacena cola de reportes, blobs multimedia (fotos/videos) y caché de equipos
// ============================================================================

const DB_NAME = 'moncon_terreno_v1';
const DB_VERSION = 1;

const STORE_QUEUE = 'reportes_cola';
const STORE_MEDIA = 'media_blobs';
const STORE_CACHE = 'catalogo_cache';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const q = db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
        q.createIndex('status', 'status', { unique: false });
        q.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        const m = db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
        m.createIndex('reporteId', 'reporteId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CACHE)) {
        db.createObjectStore(STORE_CACHE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveReportWithMedia(report, mediaItems = []) {
  const db = await openDb();
  const tx = db.transaction([STORE_QUEUE, STORE_MEDIA], 'readwrite');
  const qStore = tx.objectStore(STORE_QUEUE);
  const mStore = tx.objectStore(STORE_MEDIA);

  qStore.put(report);
  for (const item of mediaItems) {
    mStore.put({
      id: item.id,
      reporteId: report.id,
      tipo: item.tipo,
      etiqueta: item.etiqueta || '',
      mimeType: item.mimeType,
      fileName: item.fileName,
      sizeBytes: item.sizeBytes,
      durationSec: item.durationSec || null,
      blob: item.blob,
      thumbBlob: item.thumbBlob || null,
      thumbDataUrl: item.thumbDataUrl || ''
    });
  }
  await txDone(tx);
  return report;
}

export async function updateReport(report) {
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readwrite');
  tx.objectStore(STORE_QUEUE).put(report);
  await txDone(tx);
  return report;
}

export async function getReport(id) {
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readonly');
  return reqPromise(tx.objectStore(STORE_QUEUE).get(id));
}

export async function listReports() {
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readonly');
  const all = await reqPromise(tx.objectStore(STORE_QUEUE).getAll());
  return (all || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function getPendingReports() {
  const all = await listReports();
  return all.filter((r) => r.status === 'offline' || r.status === 'error');
}

export async function recoverStuckSyncingReports() {
  const all = await listReports();
  const stuck = all.filter((r) => r.status === 'syncing');
  for (const rep of stuck) {
    rep.status = 'offline';
    rep.progress = 0;
    await updateReport(rep);
  }
  return stuck.length;
}

export async function getMediaByReport(reporteId) {
  const db = await openDb();
  const tx = db.transaction(STORE_MEDIA, 'readonly');
  const idx = tx.objectStore(STORE_MEDIA).index('reporteId');
  return reqPromise(idx.getAll(reporteId));
}

export async function deleteMediaByReport(reporteId) {
  const items = await getMediaByReport(reporteId);
  if (!items || !items.length) return;
  const db = await openDb();
  const tx = db.transaction(STORE_MEDIA, 'readwrite');
  const store = tx.objectStore(STORE_MEDIA);
  for (const item of items) {
    store.delete(item.id);
  }
  await txDone(tx);
}

export async function deleteReport(reporteId) {
  await deleteMediaByReport(reporteId);
  const db = await openDb();
  const tx = db.transaction(STORE_QUEUE, 'readwrite');
  tx.objectStore(STORE_QUEUE).delete(reporteId);
  await txDone(tx);
}

export async function saveCatalogCache(key, value) {
  const db = await openDb();
  const tx = db.transaction(STORE_CACHE, 'readwrite');
  tx.objectStore(STORE_CACHE).put({ key, value, updatedAt: Date.now() });
  await txDone(tx);
}

export async function getCatalogCache(key) {
  const db = await openDb();
  const tx = db.transaction(STORE_CACHE, 'readonly');
  const rec = await reqPromise(tx.objectStore(STORE_CACHE).get(key));
  return rec ? rec.value : null;
}
