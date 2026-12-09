// ============================================================================
// Procesamiento Multimedia en Cliente — PWA Terreno (Sistema CPF)
// Comprime fotos, genera miniaturas/posters y valida tamaño/duración de videos
// ============================================================================

import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09a';

const CFG = CONFIG_PLANTA.terreno || {
  maxAdjuntos: 5,
  maxFotoPx: 1600,
  fotoCalidad: 0.80,
  thumbPx: 320,
  maxVideoMB: 25,
  maxVideoSeg: 45
};

export function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function loadImage(fileOrBlob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(fileOrBlob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error('No se pudo leer la imagen'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('No se pudo comprimir la imagen'));
    }, mimeType, quality);
  });
}

function resizeToCanvas(source, width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvas;
}

export async function processImageFile(file) {
  const img = await loadImage(file);
  const mainCanvas = resizeToCanvas(img, img.naturalWidth, img.naturalHeight, CFG.maxFotoPx || 1600);
  const thumbCanvas = resizeToCanvas(img, img.naturalWidth, img.naturalHeight, CFG.thumbPx || 320);

  const blob = await canvasToBlob(mainCanvas, 'image/jpeg', CFG.fotoCalidad || 0.80);
  const thumbBlob = await canvasToBlob(thumbCanvas, 'image/jpeg', 0.72);
  const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.65);

  const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    tipo: 'image',
    mimeType: 'image/jpeg',
    fileName: `${id}.jpg`,
    sizeBytes: blob.size,
    durationSec: null,
    blob,
    thumbBlob,
    thumbDataUrl
  };
}

function extractVideoMetaAndPoster(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      fn(val);
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const seekTime = duration > 0.4 ? 0.3 : 0;
      try {
        video.currentTime = seekTime;
      } catch (e) {
        finish(resolve, { duration, thumbBlob: null, thumbDataUrl: '' });
      }
    };

    video.onseeked = async () => {
      try {
        const w = video.videoWidth || 320;
        const h = video.videoHeight || 180;
        const canvas = resizeToCanvas(video, w, h, CFG.thumbPx || 320);
        const thumbBlob = await canvasToBlob(canvas, 'image/jpeg', 0.72);
        const thumbDataUrl = canvas.toDataURL('image/jpeg', 0.65);
        finish(resolve, { duration: video.duration || 0, thumbBlob, thumbDataUrl });
      } catch (e) {
        finish(resolve, { duration: video.duration || 0, thumbBlob: null, thumbDataUrl: '' });
      }
    };

    video.onerror = () => finish(reject, new Error('No se pudo leer el archivo de video.'));
    video.src = url;
  });
}

export async function processVideoFile(file) {
  const maxBytes = (CFG.maxVideoMB || 25) * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(`El video pesa ${formatBytes(file.size)} y supera el límite de ${CFG.maxVideoMB || 25} MB. Graba un clip más corto (máx. ${CFG.maxVideoSeg || 45} s).`);
  }

  let meta = { duration: 0, thumbBlob: null, thumbDataUrl: '' };
  try {
    meta = await extractVideoMetaAndPoster(file);
  } catch (err) {
    console.warn('No se pudo extraer poster del video:', err);
  }

  const maxSeg = CFG.maxVideoSeg || 45;
  if (meta.duration && meta.duration > maxSeg + 2) {
    throw new Error(`El video dura ${Math.round(meta.duration)} s y supera el límite de ${maxSeg} s para no saturar la red en planta.`);
  }

  const id = `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ext = (file.type && file.type.includes('webm')) ? 'webm' : 'mp4';
  return {
    id,
    tipo: 'video',
    mimeType: file.type || 'video/mp4',
    fileName: `${id}.${ext}`,
    sizeBytes: file.size,
    durationSec: meta.duration ? Math.round(meta.duration) : null,
    blob: file,
    thumbBlob: meta.thumbBlob,
    thumbDataUrl: meta.thumbDataUrl
  };
}

export async function processSelectedFiles(fileList, currentCount = 0) {
  const maxAdj = CFG.maxAdjuntos || 5;
  const files = Array.from(fileList || []);
  const processed = [];
  const errors = [];

  for (const file of files) {
    if (currentCount + processed.length >= maxAdj) {
      errors.push(`Máximo ${maxAdj} archivos por reporte.`);
      break;
    }
    try {
      if (file.type && file.type.startsWith('image/')) {
        processed.push(await processImageFile(file));
      } else if (file.type && file.type.startsWith('video/')) {
        processed.push(await processVideoFile(file));
      } else {
        errors.push(`Formato no soportado: ${file.name}`);
      }
    } catch (err) {
      errors.push(err.message || `Error procesando ${file.name}`);
    }
  }
  return { processed, errors };
}
