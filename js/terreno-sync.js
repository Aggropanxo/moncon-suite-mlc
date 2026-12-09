// ============================================================================
// Motor de Sincronización Offline -> Firebase — PWA Terreno (Sistema CPF)
// Sube multimedia con progreso resumible, escribe en moncon_hallazgos_v4 y
// maneja reintentos automáticos al recuperar conexión.
// ============================================================================

import {
  db,
  ref,
  set,
  storage,
  storageRef,
  uploadBytesResumable,
  getDownloadURL
} from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09a';
import {
  getPendingReports,
  recoverStuckSyncingReports,
  getReport,
  updateReport,
  getMediaByReport,
  deleteMediaByReport
} from './terreno-db.js?v=2026-12-09a';

const NODE_HALLAZGOS = CONFIG_PLANTA.firebase.colecciones.hallazgos || 'moncon_hallazgos_v4';
const STORAGE_ROOT = CONFIG_PLANTA.firebase.colecciones.hallazgosMediaStorage || 'hallazgos_media';
const SANITIZE_RE = CONFIG_PLANTA.firebase.saneamientoId || /[.#$\[\]\/]/g;
const TERRENO_CFG = CONFIG_PLANTA.terreno || {};

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
    reader.readAsDataURL(blob);
  });
}

function uploadToCloudinary(blob, fileName, resourceType, onProgress) {
  const cld = TERRENO_CFG.cloudinary || {};
  if (!cld.cloudName || !cld.uploadPreset) {
    return Promise.reject(new Error('CLOUDINARY_NOT_CONFIGURED'));
  }
  return new Promise((resolve, reject) => {
    const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cld.cloudName)}/${resourceType}/upload`;
    const form = new FormData();
    form.append('file', blob, fileName);
    form.append('upload_preset', cld.uploadPreset);
    form.append('folder', 'cpf_terreno_hallazgos');

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const json = JSON.parse(xhr.responseText);
          resolve(json.secure_url || json.url);
        } catch (e) {
          reject(new Error('Respuesta inválida de Cloudinary'));
        }
      } else {
        reject(new Error(`Error Cloudinary (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('Error de red al subir a Cloudinary'));
    xhr.send(form);
  });
}

let isSyncing = false;
const listeners = new Set();

export function onSyncChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emitChange(detail = {}) {
  listeners.forEach((cb) => {
    try { cb(detail); } catch (e) {}
  });
}

function sanitizeId(id) {
  return String(id || '').replace(SANITIZE_RE, '-');
}

function uploadBlobWithProgress(path, blob, mimeType, onProgress) {
  return new Promise((resolve, reject) => {
    const sRef = storageRef(storage, path);
    const task = uploadBytesResumable(sRef, blob, {
      contentType: mimeType || 'application/octet-stream',
      cacheControl: 'public, max-age=31536000'
    });
    task.on(
      'state_changed',
      (snap) => {
        const pct = snap.totalBytes > 0 ? Math.round((snap.bytesTransferred / snap.totalBytes) * 100) : 0;
        if (onProgress) onProgress(pct);
      },
      (err) => reject(err),
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve(url);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

export async function syncSingleReport(reportId) {
  const report = await getReport(reportId);
  if (!report || report.status === 'sent') return false;
  if (!navigator.onLine) return false;

  const cleanId = sanitizeId(report.id);
  report.status = 'syncing';
  report.progress = 5;
  report.lastError = '';
  await updateReport(report);
  emitChange({ type: 'progress', reportId: report.id, status: 'syncing', progress: 5 });

  try {
    const mediaRecords = await getMediaByReport(report.id);
    const uploadedMedia = [];
    const totalFiles = mediaRecords.length;

    const useSparkFree = (TERRENO_CFG.modoStorage || 'spark_free') === 'spark_free';
    const hasCloudinary = Boolean(TERRENO_CFG.cloudinary && TERRENO_CFG.cloudinary.cloudName && TERRENO_CFG.cloudinary.uploadPreset);

    for (let i = 0; i < totalFiles; i++) {
      const m = mediaRecords[i];
      const basePct = 10 + Math.round((i / Math.max(1, totalFiles)) * 75);
      const slicePct = Math.round(75 / Math.max(1, totalFiles));
      const reportProgress = (filePct) => {
        const totalPct = Math.min(88, basePct + Math.round((filePct / 100) * slicePct));
        report.progress = totalPct;
        emitChange({ type: 'progress', reportId: report.id, status: 'syncing', progress: totalPct });
      };

      let url = '';
      let thumbUrl = m.thumbDataUrl || '';

      if (useSparkFree) {
        if (hasCloudinary) {
          const resType = m.tipo === 'video' ? 'video' : 'image';
          url = await uploadToCloudinary(m.blob, m.fileName, resType, reportProgress);
          if (!thumbUrl && m.tipo === 'image') thumbUrl = url;
        } else if (m.tipo === 'image') {
          // Plan Spark gratis sin servicios externos: foto comprimida directo en RTDB
          url = await blobToDataUrl(m.blob);
          thumbUrl = m.thumbDataUrl || url;
          reportProgress(100);
        } else {
          // Plan Spark gratis sin servicios externos: video corto comprimido directo en RTDB
          url = await blobToDataUrl(m.blob);
          thumbUrl = m.thumbDataUrl || '';
          reportProgress(100);
        }
      } else {
        const mainPath = `${STORAGE_ROOT}/${cleanId}/${m.fileName}`;
        url = await uploadBlobWithProgress(mainPath, m.blob, m.mimeType, reportProgress);
        if (m.thumbBlob) {
          const thumbPath = `${STORAGE_ROOT}/${cleanId}/thumb-${m.id}.jpg`;
          try {
            thumbUrl = await uploadBlobWithProgress(thumbPath, m.thumbBlob, 'image/jpeg');
          } catch (e) {
            thumbUrl = m.tipo === 'image' ? url : '';
          }
        } else if (m.tipo === 'image') {
          thumbUrl = url;
        }
      }

      uploadedMedia.push({
        id: m.id,
        tipo: m.tipo,
        etiqueta: m.etiqueta || '',
        url,
        thumbUrl,
        sizeBytes: m.sizeBytes || 0,
        durationSec: m.durationSec || null,
        mimeType: m.mimeType || ''
      });
    }

    report.progress = 92;
    emitChange({ type: 'progress', reportId: report.id, status: 'syncing', progress: 92 });

    // Payload 100% compatible con hallazgos.html (moncon_hallazgos_v4)
    // Si solo hay video, usa su poster/miniatura como portada clickeable en hallazgos.html
    const firstPhoto = uploadedMedia.find((x) => x.tipo === 'image');
    const firstThumb = uploadedMedia.find((x) => x.thumbUrl);
    const coverPhoto = firstPhoto
      ? (firstPhoto.thumbUrl || firstPhoto.url)
      : (firstThumb ? firstThumb.thumbUrl : '');
    const findingPayload = {
      id: cleanId,
      equipo: report.equipo,
      tipoEquipo: report.tipoEquipo || '',
      area: report.area,
      componente: report.componente || '',
      tecnica: report.tecnica || 'Inspección Visual',
      criticidad: report.criticidad || 'ALERTA',
      condicion: report.condicion || 'ACTIVO',
      estado: 'ACTIVO',
      fecha: report.fecha,
      hora: report.hora || '',
      descripcion: report.descripcion || '',
      sintoma: report.descripcion || '',
      recomendacion: report.recomendacion || '',
      autor: report.autor || '',
      autorEmail: report.autorEmail || '',
      autorUid: report.autorUid || '',
      ubicacion: report.ubicacion || null,
      foto: coverPhoto,
      media: uploadedMedia,
      origen: 'pwa_terreno',
      creadoEn: report.createdAt || Date.now(),
      sincronizadoEn: Date.now()
    };

    await set(ref(db, `${NODE_HALLAZGOS}/${cleanId}`), findingPayload);

    // Auditoría (permitida para todo usuario activo en firebase-rules.json)
    if (window.MonconAudit && typeof window.MonconAudit.log === 'function') {
      try {
        window.MonconAudit.log(
          'terreno_pwa',
          'crear_hallazgo',
          report.equipo,
          `Hallazgo ${report.criticidad} en ${report.area} (${uploadedMedia.length} adjuntos)`
        );
      } catch (e) {}
    }

    // Liberar blobs pesados de IndexedDB una vez confirmado en Firebase
    await deleteMediaByReport(report.id);

    report.status = 'sent';
    report.progress = 100;
    report.syncedAt = Date.now();
    report.lastError = '';
    report.mediaCount = uploadedMedia.length;
    await updateReport(report);
    emitChange({ type: 'sent', reportId: report.id, status: 'sent', progress: 100 });
    return true;
  } catch (err) {
    console.error('Error sincronizando reporte:', err);
    report.status = 'error';
    report.retries = (report.retries || 0) + 1;
    report.lastError = err && err.message ? err.message : 'Error de red al sincronizar';
    await updateReport(report);
    emitChange({ type: 'error', reportId: report.id, status: 'error', error: report.lastError });
    return false;
  }
}

export async function syncPendingQueue() {
  if (isSyncing || !navigator.onLine) return { synced: 0, failed: 0 };
  isSyncing = true;
  emitChange({ type: 'sync-start' });

  let synced = 0;
  let failed = 0;
  try {
    const pending = await getPendingReports();
    for (const rep of pending) {
      if (!navigator.onLine) break;
      const ok = await syncSingleReport(rep.id);
      if (ok) synced++;
      else failed++;
    }
  } finally {
    isSyncing = false;
    emitChange({ type: 'sync-end', synced, failed });
  }
  return { synced, failed };
}

export function registerBackgroundSync() {
  if ('serviceWorker' in navigator && 'SyncManager' in window) {
    navigator.serviceWorker.ready
      .then((reg) => reg.sync.register('cpf-terreno-sync'))
      .catch(() => {});
  }
}

export function initAutoSync() {
  // Recupera cualquier reporte interrumpido a mitad de subida tras cierre/recarga brusca
  recoverStuckSyncingReports().then((recovered) => {
    if (recovered > 0) emitChange({ type: 'recovered', count: recovered });
    if (navigator.onLine) syncPendingQueue();
  }).catch(() => {});

  window.addEventListener('online', () => {
    syncPendingQueue();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      syncPendingQueue();
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'TRIGGER_TERRENO_SYNC') {
        syncPendingQueue();
      }
    });
  }
}
