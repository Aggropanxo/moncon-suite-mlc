// ============================================================================
// Puente Tiempo Real & Visor Multimedia — Hallazgos Web / Sala TV
// Escucha reportes entrantes desde PWA Terreno, dispara notificaciones en vivo
// y provee galería de fotos + reproductor de video con carga bajo demanda.
// ============================================================================

import {
  db,
  ref,
  onValue,
  update,
  storage,
  storageRef,
  uploadBytesResumable,
  getDownloadURL
} from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';

const NODE_HALLAZGOS = CONFIG_PLANTA.firebase.colecciones.hallazgos || 'moncon_hallazgos_v4';
const STORAGE_ROOT = CONFIG_PLANTA.firebase.colecciones.hallazgosMediaStorage || 'hallazgos_media';
const MUTE_KEY = 'moncon_terreno_notif_mute';

let latestFindingsMap = {};
let knownIds = new Set();
let initialized = false;
let soundMuted = localStorage.getItem(MUTE_KEY) === '1';

function playSoftBeep() {
  if (soundMuted) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch (e) {}
}

function showBrowserNotification(finding) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const mediaCount = Array.isArray(finding.media) ? finding.media.length : (finding.foto ? 1 : 0);
    const body = `${finding.area || ''} · ${finding.criticidad || 'ALERTA'} · ${finding.descripcion || ''}${mediaCount ? ` (${mediaCount} adj.)` : ''}`;
    const n = new Notification(`Nuevo Hallazgo Terreno: ${finding.equipo}`, {
      body: body.slice(0, 180),
      icon: './assets/icons/icon-192.png',
      tag: `hallazgo-${finding.id}`
    });
    n.onclick = () => {
      window.focus();
      openTerrenoMediaModal(finding);
      n.close();
    };
  } catch (e) {}
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function mountUiElements() {
  if (document.getElementById('terrenoMediaModal')) return;

  // Modal visor multimedia (fotos + video streaming preload="metadata")
  const modal = document.createElement('div');
  modal.id = 'terrenoMediaModal';
  modal.className = 'fixed inset-0 z-[70] hidden bg-black/85 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-slate-900 border border-slate-700 text-slate-100 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl" onclick="event.stopPropagation()">
      <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800">
        <div class="min-w-0">
          <h3 id="tmTitle" class="text-base font-bold truncate">Evidencia Multimedia</h3>
          <p id="tmMeta" class="text-xs text-slate-400 truncate"></p>
        </div>
        <button id="tmCloseBtn" type="button" class="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div id="tmBody" class="p-5 overflow-y-auto space-y-4"></div>
    </div>
  `;
  modal.addEventListener('click', () => modal.classList.add('hidden'));
  document.body.appendChild(modal);
  document.getElementById('tmCloseBtn').addEventListener('click', () => modal.classList.add('hidden'));

  // Controles discretos de alertas en tiempo real (esquina inferior derecha)
  const dock = document.createElement('div');
  dock.id = 'terrenoNotifDock';
  dock.className = 'fixed bottom-4 right-4 z-40 flex items-center gap-2';
  dock.innerHTML = `
    <button id="tmMigrateBtn" type="button" class="hidden text-xs font-semibold px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-400/40 shadow-lg" title="Migrar fotos Base64 antiguas a Firebase Storage para acelerar la carga">
      <i class="fa-solid fa-cloud-arrow-up mr-1.5"></i><span id="tmMigrateLabel">Optimizar fotos</span>
    </button>
    <button id="tmSoundBtn" type="button" class="text-xs px-3 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-slate-200 border border-slate-700 shadow-lg" title="Activar/silenciar sonido de alertas de terreno">
      <i class="fa-solid ${soundMuted ? 'fa-volume-xmark text-slate-400' : 'fa-volume-high text-emerald-400'}"></i>
    </button>
    <button id="tmPermBtn" type="button" class="hidden text-xs font-semibold px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white shadow-lg">
      <i class="fa-solid fa-bell mr-1.5"></i>Activar alertas navegador
    </button>
  `;
  document.body.appendChild(dock);

  const soundBtn = document.getElementById('tmSoundBtn');
  soundBtn.addEventListener('click', () => {
    soundMuted = !soundMuted;
    localStorage.setItem(MUTE_KEY, soundMuted ? '1' : '0');
    soundBtn.innerHTML = `<i class="fa-solid ${soundMuted ? 'fa-volume-xmark text-slate-400' : 'fa-volume-high text-emerald-400'}"></i>`;
    if (window.MonconUI && window.MonconUI.toast) {
      window.MonconUI.toast(soundMuted ? 'Sonido de alertas silenciado.' : 'Sonido de alertas activado.', 'info');
    }
  });

  const permBtn = document.getElementById('tmPermBtn');
  if ('Notification' in window && Notification.permission === 'default') {
    permBtn.classList.remove('hidden');
    permBtn.addEventListener('click', async () => {
      const res = await Notification.requestPermission();
      if (res === 'granted') {
        permBtn.classList.add('hidden');
        if (window.MonconUI && window.MonconUI.toast) {
          window.MonconUI.toast('Alertas de navegador activadas para nuevos reportes de terreno.', 'success');
        }
      }
    });
  }

  const migBtn = document.getElementById('tmMigrateBtn');
  if (migBtn) {
    migBtn.addEventListener('click', migrateLegacyBase64Photos);
  }
}

function dataUrlToBlob(dataUrl) {
  const parts = dataUrl.split(',');
  const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
  const bin = atob(parts[1]);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function updateMigrateButtonVisibility() {
  const migBtn = document.getElementById('tmMigrateBtn');
  const migLbl = document.getElementById('tmMigrateLabel');
  if (!migBtn) return;
  const isSparkFree = ((CONFIG_PLANTA.terreno && CONFIG_PLANTA.terreno.modoStorage) || 'spark_free') === 'spark_free';
  const isAdmin = window.MonconAuth && window.MonconAuth.role === 'administrador';
  if (!isAdmin || isSparkFree) {
    migBtn.classList.add('hidden');
    return;
  }
  const legacyIds = Object.keys(latestFindingsMap).filter((id) => {
    const f = latestFindingsMap[id];
    return f && typeof f.foto === 'string' && f.foto.startsWith('data:image/');
  });
  if (legacyIds.length > 0) {
    migBtn.classList.remove('hidden');
    if (migLbl) migLbl.textContent = `Optimizar ${legacyIds.length} foto${legacyIds.length > 1 ? 's' : ''} Base64`;
  } else {
    migBtn.classList.add('hidden');
  }
}

async function migrateLegacyBase64Photos() {
  const legacyIds = Object.keys(latestFindingsMap).filter((id) => {
    const f = latestFindingsMap[id];
    return f && typeof f.foto === 'string' && f.foto.startsWith('data:image/');
  });
  if (!legacyIds.length) return;

  const ok = window.MonconUI && typeof window.MonconUI.confirm === 'function'
    ? await window.MonconUI.confirm(
        `Se migrarán ${legacyIds.length} fotos antiguas en Base64 a Firebase Storage para acelerar la carga de la página. No se perderá ninguna foto.`,
        { title: 'Optimizar fotos históricas', confirmText: 'Migrar ahora' }
      )
    : true;
  if (!ok) return;

  const migBtn = document.getElementById('tmMigrateBtn');
  const migLbl = document.getElementById('tmMigrateLabel');
  if (migBtn) migBtn.disabled = true;

  let done = 0;
  for (let i = 0; i < legacyIds.length; i++) {
    const id = legacyIds[i];
    const f = latestFindingsMap[id];
    if (migLbl) migLbl.textContent = `Migrando ${i + 1}/${legacyIds.length}...`;
    try {
      const blob = dataUrlToBlob(f.foto);
      const sRef = storageRef(storage, `${STORAGE_ROOT}/${id}/legacy.jpg`);
      await new Promise((resolve, reject) => {
        const task = uploadBytesResumable(sRef, blob, { contentType: blob.type || 'image/jpeg', cacheControl: 'public, max-age=31536000' });
        task.on('state_changed', null, reject, resolve);
      });
      const url = await getDownloadURL(sRef);
      await update(ref(db, `${NODE_HALLAZGOS}/${id}`), { foto: url });
      done++;
    } catch (err) {
      console.error('Error migrando foto', id, err);
    }
  }
  if (migBtn) migBtn.disabled = false;
  updateMigrateButtonVisibility();
  if (window.MonconUI && window.MonconUI.toast) {
    window.MonconUI.toast(`Optimización completada: ${done}/${legacyIds.length} fotos movidas a Firebase Storage.`, 'success');
  }
}

export function openTerrenoMediaModal(finding) {
  mountUiElements();
  const modal = document.getElementById('terrenoMediaModal');
  const title = document.getElementById('tmTitle');
  const meta = document.getElementById('tmMeta');
  const body = document.getElementById('tmBody');

  const mediaList = Array.isArray(finding.media) ? finding.media : [];
  const tipoTxt = finding.tipoEquipo ? ` · ${finding.tipoEquipo}` : '';
  title.textContent = `${finding.equipo || 'Hallazgo'}${tipoTxt} — ${finding.area || ''} (${finding.criticidad || ''})`;
  const gpsTxt = finding.ubicacion && finding.ubicacion.lat
    ? ` · GPS: ${finding.ubicacion.lat}, ${finding.ubicacion.lng}`
    : '';
  meta.textContent = `${finding.fecha || ''} ${finding.hora || ''} · ${finding.autor || 'Terreno'}${gpsTxt}`;

  let html = '';
  if (finding.descripcion) {
    html += `<div class="rounded-xl bg-slate-950 border border-slate-800 p-3.5 text-sm text-slate-200">${escapeHtml(finding.descripcion)}</div>`;
  }

  // Control Valor MONCON: Falla Evitada (visible para analistas y administradores)
  const canEditMoncon = window.MonconAuth && (window.MonconAuth.role === 'administrador' || window.MonconAuth.role === 'analista');
  if (canEditMoncon && finding.id) {
    const checked = finding.fallaEvitada === true ? 'checked' : '';
    const hrs = Number(finding.horasEvitadas) || (String(finding.criticidad || '').toUpperCase() === 'CRITICO' ? 8 : 4);
    html += `
      <div class="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <label class="inline-flex items-center gap-2 font-semibold text-emerald-200 cursor-pointer">
          <input id="tmAvoidedCheck" type="checkbox" ${checked} class="rounded border-emerald-400" />
          <span><i class="fa-solid fa-shield-halved mr-1"></i>Marcar como Falla Evitada (Valor MONCON)</span>
        </label>
        <div class="flex items-center gap-2">
          <span class="text-slate-300">Horas prevenidas:</span>
          <input id="tmAvoidedHours" type="number" min="1" max="500" value="${hrs}" class="w-16 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-white text-center" />
          <button id="tmAvoidedSave" type="button" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold">Guardar</button>
        </div>
      </div>
    `;
  }

  if (mediaList.length) {
    const photos = mediaList.filter((m) => m.tipo === 'image');
    const videos = mediaList.filter((m) => m.tipo === 'video');

    if (videos.length) {
      html += `<div class="space-y-3"><h4 class="text-xs font-bold uppercase tracking-wider text-purple-300"><i class="fa-solid fa-video mr-1.5"></i>Videos (${videos.length}) — carga bajo demanda</h4>`;
      videos.forEach((v, i) => {
        const posterAttr = v.thumbUrl ? ` poster="${escapeHtml(v.thumbUrl)}"` : '';
        html += `
          <div class="rounded-xl overflow-hidden bg-black border border-slate-800">
            <video controls preload="metadata" playsinline${posterAttr} class="w-full max-h-[55vh] mx-auto">
              <source src="${escapeHtml(v.url)}" type="${escapeHtml(v.mimeType || 'video/mp4')}" />
              Tu navegador no soporta reproducción de video.
            </video>
            <div class="px-3 py-2 bg-slate-950 text-[11px] text-slate-400 flex items-center justify-between">
              <span>Video ${i + 1}${v.durationSec ? ` · ${v.durationSec} s` : ''}</span>
              <span>${formatBytes(v.sizeBytes)}</span>
            </div>
          </div>
        `;
      });
      html += `</div>`;
    }

    if (photos.length) {
      html += `<div class="space-y-2"><h4 class="text-xs font-bold uppercase tracking-wider text-blue-300"><i class="fa-solid fa-images mr-1.5"></i>Fotos (${photos.length})</h4>`;
      html += `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">`;
      photos.forEach((p, i) => {
        const tag = p.etiqueta
          ? `<div class="px-2.5 py-1 bg-amber-500/15 text-amber-300 text-[11px] font-bold border-b border-slate-800"><i class="fa-solid fa-id-card mr-1"></i>${escapeHtml(p.etiqueta)}</div>`
          : '';
        html += `
          <a href="${escapeHtml(p.url)}" target="_blank" rel="noopener" class="block rounded-xl overflow-hidden border border-slate-800 bg-slate-950 hover:border-blue-500 transition">
            ${tag}
            <img src="${escapeHtml(p.url)}" loading="lazy" alt="${escapeHtml(p.etiqueta || 'Foto ' + (i + 1))}" class="w-full max-h-80 object-contain bg-black" />
          </a>
        `;
      });
      html += `</div></div>`;
    }
  } else if (finding.foto) {
    html += `<img src="${escapeHtml(finding.foto)}" alt="Evidencia" class="max-h-[70vh] mx-auto rounded-xl border border-slate-800" />`;
  } else {
    html += `<p class="text-xs text-slate-400">Este hallazgo no tiene archivos multimedia adjuntos.</p>`;
  }

  body.innerHTML = html;

  const saveAvoidedBtn = document.getElementById('tmAvoidedSave');
  if (saveAvoidedBtn && finding.id) {
    saveAvoidedBtn.addEventListener('click', async () => {
      const isAvoided = Boolean(document.getElementById('tmAvoidedCheck')?.checked);
      const hours = Math.max(0, Number(document.getElementById('tmAvoidedHours')?.value || 0));
      try {
        await update(ref(db, `${NODE_HALLAZGOS}/${finding.id}`), {
          fallaEvitada: isAvoided,
          horasEvitadas: isAvoided ? hours : 0
        });
        if (window.MonconUI && window.MonconUI.toast) {
          window.MonconUI.toast(isAvoided ? `Falla evitada registrada (${hours} h prevenidas).` : 'Marca de falla evitada removida.', 'success');
        }
      } catch (e) {
        if (window.MonconUI && window.MonconUI.toast) {
          window.MonconUI.toast('No se pudo guardar el valor de falla evitada.', 'error');
        }
      }
    });
  }

  modal.classList.remove('hidden');
}

function patchOpenPhotoViewer() {
  const original = window.openPhotoViewer;
  window.openPhotoViewer = function patchedOpenPhotoViewer(id) {
    const f = latestFindingsMap[id];
    if (f && Array.isArray(f.media) && f.media.length > 0) {
      openTerrenoMediaModal(f);
      return;
    }
    if (typeof original === 'function') {
      original(id);
    }
  };
  window.openTerrenoMediaModal = openTerrenoMediaModal;
}

function startRealtimeBridge() {
  mountUiElements();
  patchOpenPhotoViewer();

  onValue(ref(db, NODE_HALLAZGOS), (snap) => {
    const data = snap.val() || {};
    latestFindingsMap = data;
    updateMigrateButtonVisibility();
    const ids = Object.keys(data);

    if (!initialized) {
      ids.forEach((id) => knownIds.add(id));
      initialized = true;
      return;
    }

    const newIds = ids.filter((id) => !knownIds.has(id));
    newIds.forEach((id) => {
      knownIds.add(id);
      const f = data[id];
      if (!f) return;
      if (f.origen === 'pwa_terreno') {
        playSoftBeep();
        if (window.MonconUI && window.MonconUI.toast) {
          window.MonconUI.toast(
            `Nuevo reporte de terreno: ${f.equipo} (${f.area || ''}) — ${f.criticidad || 'ALERTA'}`,
            f.criticidad === 'CRITICO' ? 'error' : 'info'
          );
        }
        showBrowserNotification(f);
      }
    });
  });
}

if (window.MonconAuth && window.MonconAuth.user) {
  startRealtimeBridge();
} else {
  document.addEventListener('moncon-auth-ready', startRealtimeBridge, { once: true });
}
