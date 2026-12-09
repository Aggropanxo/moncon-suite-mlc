// ============================================================================
// Controlador Principal — PWA Terreno (Sistema CPF)
// Sin distinción de roles internos: todo usuario autenticado y activo puede
// registrar hallazgos en terreno (offline-first, voz, atajos, tips, multimedia)
// ============================================================================

import { db, ref, get } from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09a';
import {
  saveReportWithMedia,
  listReports,
  deleteReport,
  saveCatalogCache,
  getCatalogCache
} from './terreno-db.js?v=2026-12-09a';
import { processSelectedFiles, formatBytes } from './terreno-media.js?v=2026-12-09a';
import {
  syncPendingQueue,
  syncSingleReport,
  onSyncChange,
  initAutoSync,
  registerBackgroundSync
} from './terreno-sync.js?v=2026-12-09a';

const MH_REGEX = CONFIG_PLANTA.firebase.reglaMh.expresion || /^MH\d{3,6}[A-Z]?$/;
const CFG_TERRENO = CONFIG_PLANTA.terreno || {};

let currentCriticidad = 'ALERTA';
let stagedMedia = [];
let currentGps = null;
let activosMap = {};
let deferredInstallPrompt = null;
let speechRecognition = null;
let isRecordingVoice = false;
let terrenoMap = null;
let leafletLoadingPromise = null;

const $ = (id) => document.getElementById(id);

function notify(msg, type = 'info') {
  if (window.MonconUI && typeof window.MonconUI.toast === 'function') {
    window.MonconUI.toast(msg, type);
  } else {
    console.log(`[${type}] ${msg}`);
  }
}

function formatLocalDateDDMMYY(date = new Date()) {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yy = String(date.getFullYear()).slice(-2);
  return `${dd}-${mm}-${yy}`;
}

function formatLocalTimeHHMM(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('No se pudo registrar sw.js:', err);
    });
  }
}

function setupInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const btn = $('tInstallBtn');
    if (btn) btn.classList.remove('hidden');
  });

  const btn = $('tInstallBtn');
  if (btn) {
    btn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      btn.classList.add('hidden');
    });
  }
}

function updateNetworkBadge() {
  const badge = $('tNetBadge');
  if (!badge) return;
  if (navigator.onLine) {
    badge.className = 'inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
    badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-400"></span><span>En línea</span>';
  } else {
    badge.className = 'inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30';
    badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-400"></span><span>Sin conexión</span>';
  }
}

function populateAreas() {
  const targets = [$('tArea'), $('tRouteArea')].filter(Boolean);
  targets.forEach((sel) => {
    sel.innerHTML = '<option value="">Seleccionar área...</option>';
    (CONFIG_PLANTA.areas || []).forEach((a) => {
      const opt = document.createElement('option');
      opt.value = a.codigo;
      opt.textContent = `${a.etiqueta} — ${a.proceso}`;
      sel.appendChild(opt);
    });
  });
}

async function saveQuickOkInspection(mh, area, tipoEquipo) {
  const now = new Date();
  const authApi = window.MonconAuth || {};
  const user = authApi.user || {};
  const profile = authApi.profile || {};
  const report = {
    id: `TER-${now.getTime()}-${mh}`,
    equipo: mh,
    tipoEquipo: tipoEquipo || '',
    area,
    tecnica: 'Inspección Visual',
    componente: 'Conjunto completo',
    criticidad: 'NORMAL',
    condicion: 'ACTIVO',
    fecha: formatLocalDateDDMMYY(now),
    hora: formatLocalTimeHHMM(now),
    descripcion: 'Inspección de ruta en terreno: equipo operando en condición NORMAL, sin novedad.',
    ubicacion: currentGps,
    autor: profile.nombre || user.displayName || user.email || 'Técnico Terreno',
    autorEmail: user.email || profile.email || '',
    autorUid: user.uid || '',
    mediaCount: 0,
    status: 'offline',
    progress: 0,
    retries: 0,
    lastError: '',
    createdAt: now.getTime()
  };
  await saveReportWithMedia(report, []);
  await renderQueue();
  registerBackgroundSync();
  if (navigator.onLine) {
    syncPendingQueue();
    notify(`Ruta OK registrada para ${mh}. Sincronizando...`, 'success');
  } else {
    notify(`Ruta OK guardada sin conexión para ${mh}.`, 'success');
  }
}

function renderRouteEquipos() {
  const listEl = $('tRouteList');
  const selArea = $('tRouteArea') ? $('tRouteArea').value : '';
  if (!listEl) return;
  if (!selArea) {
    listEl.innerHTML = '<div class="terreno-card rounded-2xl border border-slate-700/70 p-5 text-center text-xs text-slate-400">Elige un área arriba para ver sus equipos MH de ruta.</div>';
    return;
  }

  const mhs = Object.keys(activosMap)
    .filter((mh) => {
      if (!MH_REGEX.test(mh)) return false;
      const act = activosMap[mh] || {};
      const areaNorm = normalizeAreaCode(act.area || act.areaReal || '');
      return areaNorm === selArea;
    })
    .sort();

  if (!mhs.length) {
    listEl.innerHTML = '<div class="terreno-card rounded-2xl border border-slate-700/70 p-5 text-center text-xs text-slate-400">No hay equipos MH registrados en esta área en el catálogo.</div>';
    return;
  }

  listEl.innerHTML = '';
  mhs.forEach((mh) => {
    const act = activosMap[mh] || {};
    const tipo = getEquipoTipo(act);
    const card = document.createElement('div');
    card.className = 'terreno-card rounded-2xl border border-slate-700/70 p-3 flex items-center justify-between gap-2';
    card.innerHTML = `
      <div class="min-w-0">
        <div class="font-bold text-sm text-white">${mh}</div>
        <div class="text-[11px] text-slate-300 truncate">${tipo || 'Equipo MH'}</div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" data-route-ok class="px-2.5 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/40 text-xs font-bold">
          <i class="fa-solid fa-check mr-1"></i>OK
        </button>
        <button type="button" data-route-find class="px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-500/40 text-xs font-bold">
          <i class="fa-solid fa-triangle-exclamation mr-1"></i>Hallazgo
        </button>
      </div>
    `;
    card.querySelector('[data-route-ok]').addEventListener('click', async (ev) => {
      ev.currentTarget.disabled = true;
      ev.currentTarget.innerHTML = '<i class="fa-solid fa-check-double mr-1"></i>Listo';
      await saveQuickOkInspection(mh, selArea, tipo);
    });
    card.querySelector('[data-route-find]').addEventListener('click', () => {
      selectActivo(mh);
      switchTab('new');
      $('tDescripcion').focus();
    });
    listEl.appendChild(card);
  });
}

function renderShortcuts() {
  const box = $('tShortcutsContainer');
  if (!box) return;
  box.innerHTML = '';
  const list = CFG_TERRENO.atajosSintomas || [];
  list.forEach((txt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn text-[11px] px-2.5 py-1.5 rounded-full bg-slate-800 hover:bg-blue-600/30 text-slate-200 border border-slate-700 hover:border-blue-500/50';
    btn.textContent = `+ ${txt}`;
    btn.addEventListener('click', () => {
      const ta = $('tDescripcion');
      const cur = (ta.value || '').trim();
      ta.value = cur ? `${cur}. ${txt}` : txt;
      ta.focus();
    });
    box.appendChild(btn);
  });
}

function updateContextualTip() {
  const tipEl = $('tTipText');
  if (!tipEl) return;
  const tecnica = $('tTecnica') ? $('tTecnica').value : '';
  const critTip = (CFG_TERRENO.tipsCriticidad || {})[currentCriticidad] || '';
  const tecTip = (CFG_TERRENO.tipsTecnica || {})[tecnica] || '';
  const mh = ($('tEquipo').value || '').trim().toUpperCase();
  const activo = activosMap[mh];

  const parts = [];
  if (activo && activo.descripcion) {
    parts.push(`Equipo detectado: ${activo.descripcion}${activo.area ? ` (${activo.area})` : ''}.`);
  }
  if (critTip) parts.push(critTip);
  if (tecTip) parts.push(tecTip);
  tipEl.textContent = parts.join(' ') || 'Completa equipo MH, descripción y agrega foto o video de respaldo.';
}

async function loadActivosCatalog() {
  // 1. Cargar primero desde caché offline (instantáneo)
  const cached = await getCatalogCache('activos_criticos');
  if (cached && typeof cached === 'object') {
    activosMap = cached;
    fillEquiposDatalist();
  }

  // 2. Si hay conexión, refrescar desde Firebase RTDB
  if (navigator.onLine) {
    try {
      const snap = await get(ref(db, CONFIG_PLANTA.firebase.colecciones.activosCriticos || 'activos_criticos'));
      const val = snap.val();
      if (val && typeof val === 'object') {
        activosMap = val;
        await saveCatalogCache('activos_criticos', val);
        fillEquiposDatalist();
      }
    } catch (e) {
      console.warn('Usando catálogo de equipos en caché offline:', e);
    }
  }
}

function normalizeAreaCode(rawArea) {
  if (!rawArea) return '';
  const target = String(rawArea).trim().toUpperCase();
  const areas = CONFIG_PLANTA.areas || [];
  for (const a of areas) {
    if (String(a.codigo).toUpperCase() === target || String(a.etiqueta).toUpperCase() === target) return a.codigo;
    if (Array.isArray(a.alias) && a.alias.some((al) => String(al).trim().toUpperCase() === target)) return a.codigo;
  }
  return '';
}

function getEquipoTipo(act) {
  if (!act || typeof act !== 'object') return '';
  return act.tipo || act.tipoEquipo || act.equipoTipo || act.descripcion || act.nombre || '';
}

function selectActivo(mh) {
  const act = activosMap[mh] || {};
  $('tEquipo').value = mh;
  const tipo = getEquipoTipo(act);
  if ($('tTipoEquipo') && tipo) $('tTipoEquipo').value = tipo;
  const areaNorm = normalizeAreaCode(act.area || act.areaReal || act.ubicacion || '');
  if ($('tArea') && areaNorm) $('tArea').value = areaNorm;

  const hint = $('tEquipoHint');
  if (hint) {
    hint.textContent = tipo ? `✓ ${mh} · ${tipo}${areaNorm ? ` (${areaNorm})` : ''}` : `✓ ${mh} seleccionado`;
    hint.className = 'text-[11px] text-emerald-400 mt-1';
  }
  const resultsEl = $('tEquipoResults');
  if (resultsEl) resultsEl.classList.add('hidden');
  updateContextualTip();
}

function renderEquipoSuggestions(rawQuery) {
  const resultsEl = $('tEquipoResults');
  if (!resultsEl) return;
  const q = String(rawQuery || '').trim().toUpperCase();
  if (q.length < 2) {
    resultsEl.classList.add('hidden');
    return;
  }

  const matches = Object.keys(activosMap)
    .filter((mh) => {
      if (!MH_REGEX.test(mh)) return false;
      const act = activosMap[mh] || {};
      const desc = `${mh} ${getEquipoTipo(act)} ${act.area || ''}`.toUpperCase();
      return desc.includes(q);
    })
    .sort()
    .slice(0, 12);

  if (!matches.length) {
    resultsEl.classList.add('hidden');
    return;
  }

  resultsEl.innerHTML = '';
  matches.forEach((mh) => {
    const act = activosMap[mh] || {};
    const tipo = getEquipoTipo(act);
    const area = normalizeAreaCode(act.area || act.areaReal || '') || act.area || '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'w-full text-left px-3.5 py-2.5 hover:bg-blue-600/25 active:bg-blue-600/40 flex items-center justify-between gap-2';
    btn.innerHTML = `
      <div class="min-w-0">
        <div class="text-sm font-bold text-white">${mh}</div>
        <div class="text-[11px] text-slate-300 truncate">${tipo || 'Sin descripción'}</div>
      </div>
      <span class="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-800 text-blue-300 border border-slate-700">${area || 'Área'}</span>
    `;
    btn.addEventListener('click', () => selectActivo(mh));
    resultsEl.appendChild(btn);
  });
  resultsEl.classList.remove('hidden');
}

function fillEquiposDatalist() {
  // Mantiene el catálogo listo para el buscador inteligente por subcadena
  const cur = $('tEquipo') ? $('tEquipo').value : '';
  if (cur && cur.trim().length >= 2) renderEquipoSuggestions(cur);
}

function setupVoiceDictation() {
  const btn = $('tVoiceBtn');
  const lbl = $('tVoiceLabel');
  if (!btn) return;

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    btn.addEventListener('click', () => {
      notify('Tu navegador no soporta dictado integrado. Usa el micrófono del teclado de tu teléfono.', 'info');
    });
    return;
  }

  speechRecognition = new SR();
  speechRecognition.lang = 'es-CL';
  speechRecognition.continuous = false;
  speechRecognition.interimResults = false;

  speechRecognition.onstart = () => {
    isRecordingVoice = true;
    btn.classList.add('mic-recording');
    if (lbl) lbl.textContent = 'Escuchando...';
  };

  speechRecognition.onend = () => {
    isRecordingVoice = false;
    btn.classList.remove('mic-recording');
    if (lbl) lbl.textContent = 'Dictar por voz';
  };

  speechRecognition.onerror = () => {
    isRecordingVoice = false;
    btn.classList.remove('mic-recording');
    if (lbl) lbl.textContent = 'Dictar por voz';
    notify('No se pudo usar el dictado por voz (puede requerir conexión). Usa el micrófono del teclado o los atajos.', 'warning');
  };

  speechRecognition.onresult = (event) => {
    const transcript = Array.from(event.results || [])
      .map((r) => r[0] && r[0].transcript)
      .filter(Boolean)
      .join(' ')
      .trim();
    if (transcript) {
      const ta = $('tDescripcion');
      const cur = (ta.value || '').trim();
      ta.value = cur ? `${cur} ${transcript}` : transcript;
    }
  };

  btn.addEventListener('click', () => {
    if (isRecordingVoice) {
      try { speechRecognition.stop(); } catch (e) {}
    } else {
      try { speechRecognition.start(); } catch (e) {}
    }
  });
}

function renderMediaPreviews() {
  const container = $('tMediaPreviewList');
  const counter = $('tMediaCount');
  const maxAdj = CFG_TERRENO.maxAdjuntos || 5;
  if (counter) counter.textContent = `${stagedMedia.length} / ${maxAdj} adjuntos`;
  if (!container) return;

  container.innerHTML = '';
  stagedMedia.forEach((m, idx) => {
    const card = document.createElement('div');
    card.className = 'relative rounded-xl overflow-hidden border border-slate-700 bg-slate-950 aspect-square';
    const thumb = m.thumbDataUrl
      ? `<img src="${m.thumbDataUrl}" alt="Adjunto" class="w-full h-full object-cover" />`
      : `<div class="w-full h-full flex items-center justify-center text-slate-400"><i class="fa-solid fa-film text-2xl"></i></div>`;

    const badge = m.tipo === 'video'
      ? `<span class="absolute bottom-1 left-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-black/75 text-purple-300"><i class="fa-solid fa-video mr-1"></i>${m.durationSec ? m.durationSec + 's' : 'Video'}</span>`
      : `<span class="absolute bottom-1 left-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-black/75 ${m.etiqueta ? 'text-amber-300' : 'text-blue-300'}">${m.etiqueta || formatBytes(m.sizeBytes)}</span>`;

    card.innerHTML = `
      ${thumb}
      ${badge}
      <button type="button" data-remove="${idx}" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-rose-600 text-white text-xs flex items-center justify-center shadow">
        <i class="fa-solid fa-xmark"></i>
      </button>
    `;
    card.querySelector('[data-remove]').addEventListener('click', () => {
      stagedMedia.splice(idx, 1);
      renderMediaPreviews();
    });
    container.appendChild(card);
  });
}

async function handleFileInput(e, etiqueta = '') {
  const files = e.target.files;
  if (!files || !files.length) return;
  const { processed, errors } = await processSelectedFiles(files, stagedMedia.length);
  e.target.value = '';
  if (processed.length) {
    if (etiqueta) processed.forEach((p) => { p.etiqueta = etiqueta; });
    stagedMedia = stagedMedia.concat(processed);
    renderMediaPreviews();
  }
  if (errors.length) {
    notify(errors[0], 'warning');
  }
}

function captureGps() {
  const statusEl = $('tGpsStatus');
  if (!('geolocation' in navigator)) {
    notify('Este dispositivo no soporta geolocalización.', 'warning');
    return;
  }
  if (statusEl) statusEl.textContent = 'Obteniendo ubicación GPS...';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      currentGps = {
        lat: Number(pos.coords.latitude.toFixed(6)),
        lng: Number(pos.coords.longitude.toFixed(6)),
        accuracyM: Math.round(pos.coords.accuracy || 0)
      };
      if (statusEl) statusEl.textContent = `${currentGps.lat}, ${currentGps.lng} (±${currentGps.accuracyM} m)`;
      notify('Ubicación GPS capturada.', 'success');
    },
    () => {
      if (statusEl) statusEl.textContent = 'No se pudo obtener GPS (puedes continuar igual)';
      notify('No se pudo obtener GPS. El reporte se guardará sin coordenadas.', 'info');
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
  );
}

function statusBadgeHtml(rep) {
  if (rep.status === 'sent') {
    return '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"><i class="fa-solid fa-check mr-1"></i>Enviado</span>';
  }
  if (rep.status === 'syncing') {
    return `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30"><i class="fa-solid fa-spinner fa-spin mr-1"></i>Sincronizando ${rep.progress || 0}%</span>`;
  }
  if (rep.status === 'error') {
    return '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30"><i class="fa-solid fa-triangle-exclamation mr-1"></i>Error</span>';
  }
  return '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30"><i class="fa-solid fa-wifi mr-1"></i>Guardado sin conexión</span>';
}

async function renderQueue() {
  const reports = await listReports();
  const pendingCount = reports.filter((r) => r.status === 'offline' || r.status === 'error' || r.status === 'syncing').length;

  const badge = $('tPendingCountBadge');
  const banner = $('tQueueBanner');
  const bannerText = $('tQueueBannerText');

  if (badge) {
    badge.textContent = String(pendingCount);
    badge.classList.toggle('hidden', pendingCount === 0);
  }
  if (banner) {
    banner.classList.toggle('hidden', pendingCount === 0);
    if (bannerText) {
      bannerText.textContent = pendingCount === 1
        ? 'Tienes 1 reporte pendiente de sincronizar.'
        : `Tienes ${pendingCount} reportes pendientes de sincronizar.`;
    }
  }

  const listEl = $('tQueueList');
  if (!listEl) return;

  if (!reports.length) {
    listEl.innerHTML = '<div class="rounded-2xl bg-slate-900 border border-slate-800 p-6 text-center text-xs text-slate-400">Aún no hay reportes guardados en este dispositivo.</div>';
    return;
  }

  listEl.innerHTML = '';
  reports.forEach((rep) => {
    const card = document.createElement('div');
    card.className = 'rounded-2xl bg-slate-900 border border-slate-800 p-3.5 space-y-2';
    const progressBar = rep.status === 'syncing'
      ? `<div class="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden"><div class="h-full bg-blue-500 transition-all" style="width:${rep.progress || 10}%"></div></div>`
      : '';
    const errBox = rep.status === 'error' && rep.lastError
      ? `<p class="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-2.5 py-1.5">${rep.lastError}</p>`
      : '';
    const retryBtn = (rep.status === 'error' || rep.status === 'offline')
      ? `<button type="button" data-retry="${rep.id}" class="text-xs font-semibold px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white"><i class="fa-solid fa-rotate mr-1"></i>Reintentar</button>`
      : '';
    const delBtn = rep.status === 'sent'
      ? `<button type="button" data-del="${rep.id}" class="text-xs text-slate-400 hover:text-rose-400 px-2 py-1">Limpiar</button>`
      : '';

    card.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="flex items-center gap-2">
            <span class="font-bold text-sm text-white">${rep.equipo}</span>
            <span class="text-[11px] text-slate-400">${rep.area}</span>
          </div>
          <p class="text-[11px] text-slate-400">${rep.fecha} ${rep.hora || ''} · ${rep.criticidad} · ${rep.mediaCount || 0} adj.</p>
        </div>
        ${statusBadgeHtml(rep)}
      </div>
      <p class="text-xs text-slate-200 line-clamp-2">${rep.descripcion || ''}</p>
      ${progressBar}
      ${errBox}
      <div class="flex items-center justify-end gap-2 pt-1">${retryBtn}${delBtn}</div>
    `;

    const rBtn = card.querySelector('[data-retry]');
    if (rBtn) {
      rBtn.addEventListener('click', async () => {
        if (!navigator.onLine) {
          notify('Sigues sin conexión. Se enviará automáticamente al recuperar señal.', 'info');
          return;
        }
        await syncSingleReport(rep.id);
        renderQueue();
      });
    }
    const dBtn = card.querySelector('[data-del]');
    if (dBtn) {
      dBtn.addEventListener('click', async () => {
        await deleteReport(rep.id);
        renderQueue();
      });
    }

    listEl.appendChild(card);
  });
}

function switchTab(tab) {
  const isNew = tab === 'new';
  const isRoute = tab === 'route';
  const isQueue = tab === 'queue';
  $('viewNewReport').classList.toggle('hidden', !isNew);
  if ($('viewRoute')) $('viewRoute').classList.toggle('hidden', !isRoute);
  $('viewQueue').classList.toggle('hidden', !isQueue);

  const activeCls = 'py-2.5 text-xs sm:text-sm font-semibold rounded-lg bg-blue-600 text-white';
  const idleCls = 'py-2.5 text-xs sm:text-sm font-semibold rounded-lg text-slate-300 hover:bg-slate-800';
  $('tabBtnNew').className = isNew ? activeCls : idleCls;
  if ($('tabBtnRoute')) $('tabBtnRoute').className = isRoute ? activeCls : idleCls;
  $('tabBtnQueue').className = (isQueue ? activeCls : idleCls) + ' relative';

  if (isRoute) renderRouteEquipos();
  if (isQueue) renderQueue();
}

async function handleSubmit(e) {
  e.preventDefault();
  const equipo = ($('tEquipo').value || '').trim().toUpperCase();
  const tipoEquipo = ($('tTipoEquipo') ? $('tTipoEquipo').value : '').trim();
  const area = ($('tArea').value || '').trim();
  const tecnica = ($('tTecnica').value || 'Inspección Visual').trim();
  const componente = ($('tComponente').value || '').trim();
  const descripcion = ($('tDescripcion').value || '').trim();

  if (!MH_REGEX.test(equipo)) {
    notify('Ingresa un código de equipo válido (ej: MH5101).', 'warning');
    $('tEquipo').focus();
    return;
  }
  if (!area) {
    notify('Selecciona el área operativa.', 'warning');
    $('tArea').focus();
    return;
  }
  if (!descripcion) {
    notify('Describe brevemente el hallazgo o usa un atajo/voz.', 'warning');
    $('tDescripcion').focus();
    return;
  }

  const now = new Date();
  const authApi = window.MonconAuth || {};
  const user = authApi.user || {};
  const profile = authApi.profile || {};

  const reportId = `TER-${now.getTime()}-${equipo}`;
  const report = {
    id: reportId,
    equipo,
    tipoEquipo,
    area,
    tecnica,
    componente,
    criticidad: currentCriticidad,
    condicion: 'ACTIVO',
    fecha: formatLocalDateDDMMYY(now),
    hora: formatLocalTimeHHMM(now),
    descripcion,
    ubicacion: currentGps,
    autor: profile.nombre || user.displayName || user.email || 'Técnico Terreno',
    autorEmail: user.email || profile.email || '',
    autorUid: user.uid || '',
    mediaCount: stagedMedia.length,
    status: 'offline',
    progress: 0,
    retries: 0,
    lastError: '',
    createdAt: now.getTime()
  };

  $('tSubmitBtn').disabled = true;
  try {
    await saveReportWithMedia(report, stagedMedia);

    // Reset formulario
    $('terrenoForm').reset();
    stagedMedia = [];
    currentGps = null;
    $('tGpsStatus').textContent = 'Sin coordenadas capturadas';
    renderMediaPreviews();
    updateContextualTip();

    await renderQueue();
    registerBackgroundSync();

    if (navigator.onLine) {
      notify('Reporte guardado. Sincronizando con Sala de Monitoreo...', 'info');
      syncPendingQueue();
    } else {
      notify('Sin conexión: reporte guardado en tu teléfono. Se enviará automáticamente al recuperar señal.', 'success');
    }
    switchTab('queue');
  } catch (err) {
    console.error(err);
    notify('No se pudo guardar el reporte localmente.', 'error');
  } finally {
    $('tSubmitBtn').disabled = false;
  }
}

function loadLeafletOnDemand() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletLoadingPromise) return leafletLoadingPromise;
  leafletLoadingPromise = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(css);

    const js = document.createElement('script');
    js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    js.onload = () => resolve(window.L);
    js.onerror = () => reject(new Error('No se pudo cargar el mapa (requiere conexión).'));
    document.head.appendChild(js);
  });
  return leafletLoadingPromise;
}

async function openEquipoMapModal() {
  const modal = $('tMapModal');
  if (!modal) return;
  const mh = ($('tEquipo').value || '').trim().toUpperCase();
  const act = activosMap[mh] || {};
  const ub = act.ubicacion || {};
  const rawLat = Number(ub.lat ?? act.lat);
  const rawLng = Number(ub.lng ?? ub.lon ?? act.lng ?? act.lon);
  const hasExact = Number.isFinite(rawLat) && Number.isFinite(rawLng) && rawLat !== 0 && rawLng !== 0;

  const defaultCenter = (CONFIG_PLANTA.mapa && Array.isArray(CONFIG_PLANTA.mapa.centro))
    ? CONFIG_PLANTA.mapa.centro
    : [-28.29083, -70.81222];
  const lat = hasExact ? rawLat : Number(defaultCenter[0]);
  const lng = hasExact ? rawLng : Number(defaultCenter[1]);

  $('tMapTitle').textContent = mh ? `${mh} — ${getEquipoTipo(act) || 'Equipo'}` : 'Mapa Mina Los Colorados';
  $('tMapSub').textContent = hasExact
    ? `${act.area || 'Planta'}${ub.nivel != null ? ` · Nivel ${ub.nivel}` : ''} (coordenada exacta)`
    : `${act.area || 'Centro de Planta'} (sin coordenada exacta cargada en catálogo)`;
  $('tMapCoordText').textContent = `Lat ${lat.toFixed(5)} · Lng ${lng.toFixed(5)}`;
  $('tMapGmapsLink').href = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

  modal.classList.remove('hidden');

  if (!navigator.onLine) {
    $('tMapCanvas').innerHTML = '<div class="h-full flex items-center justify-center p-4 text-center text-xs text-slate-400">El mapa satelital requiere conexión a internet. Coordenadas: ' + lat.toFixed(5) + ', ' + lng.toFixed(5) + '</div>';
    return;
  }

  try {
    const L = await loadLeafletOnDemand();
    if (terrenoMap) {
      terrenoMap.remove();
      terrenoMap = null;
    }
    $('tMapCanvas').innerHTML = '';
    terrenoMap = L.map('tMapCanvas').setView([lat, lng], hasExact ? 18 : 16);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      attribution: 'Esri Satellite'
    }).addTo(terrenoMap);

    L.marker([lat, lng]).addTo(terrenoMap)
      .bindPopup(`<strong>${mh || 'Mina Los Colorados'}</strong><br/>${act.area || ''}`)
      .openPopup();

    if (currentGps && currentGps.lat && currentGps.lng) {
      L.circleMarker([currentGps.lat, currentGps.lng], {
        radius: 7,
        color: '#10b981',
        fillColor: '#34d399',
        fillOpacity: 0.9
      }).addTo(terrenoMap).bindPopup('Tu ubicación GPS');
    }

    setTimeout(() => { if (terrenoMap) terrenoMap.invalidateSize(); }, 120);
  } catch (err) {
    notify(err.message || 'No se pudo abrir el mapa.', 'warning');
  }
}

function bindEvents() {
  $('tabBtnNew').addEventListener('click', () => switchTab('new'));
  if ($('tabBtnRoute')) $('tabBtnRoute').addEventListener('click', () => switchTab('route'));
  $('tabBtnQueue').addEventListener('click', () => switchTab('queue'));
  if ($('tRouteArea')) $('tRouteArea').addEventListener('change', renderRouteEquipos);
  $('terrenoForm').addEventListener('submit', handleSubmit);

  $('tInputPhotoCam').addEventListener('change', (e) => handleFileInput(e));
  $('tInputVideoCam').addEventListener('change', (e) => handleFileInput(e));
  $('tInputGallery').addEventListener('change', (e) => handleFileInput(e));
  if ($('tInputPlacaMotor')) $('tInputPlacaMotor').addEventListener('change', (e) => handleFileInput(e, 'Placa Motor'));
  if ($('tInputPlacaReductor')) $('tInputPlacaReductor').addEventListener('change', (e) => handleFileInput(e, 'Placa Reductor'));
  if ($('tInputPlacaRodamiento')) $('tInputPlacaRodamiento').addEventListener('change', (e) => handleFileInput(e, 'Placa Caja Rodam.'));
  if ($('tOpenMapBtn')) $('tOpenMapBtn').addEventListener('click', openEquipoMapModal);
  if ($('tMapCloseBtn')) $('tMapCloseBtn').addEventListener('click', () => $('tMapModal').classList.add('hidden'));
  if ($('tMapModal')) $('tMapModal').addEventListener('click', () => $('tMapModal').classList.add('hidden'));
  $('tGpsBtn').addEventListener('click', captureGps);

  $('tSyncNowBtn').addEventListener('click', () => syncPendingQueue());
  if ($('tLogoutBtn')) {
    $('tLogoutBtn').addEventListener('click', async () => {
      const ok = window.MonconUI && typeof window.MonconUI.confirm === 'function'
        ? await window.MonconUI.confirm('¿Deseas cerrar tu sesión en CPF Terreno?', { title: 'Cerrar sesión', confirmText: 'Cerrar sesión' })
        : true;
      if (ok && window.MonconAuth && typeof window.MonconAuth.logout === 'function') {
        await window.MonconAuth.logout();
      }
    });
  }
  $('tSyncQueueBtn').addEventListener('click', () => {
    if (!navigator.onLine) {
      notify('Sin conexión. Se sincronizará automáticamente al volver la señal.', 'info');
      return;
    }
    syncPendingQueue();
  });

  $('tEquipo').addEventListener('input', () => {
    const val = ($('tEquipo').value || '').trim().toUpperCase();
    renderEquipoSuggestions(val);
    const hint = $('tEquipoHint');
    if (MH_REGEX.test(val)) {
      const act = activosMap[val];
      if (act) {
        const tipo = getEquipoTipo(act);
        if ($('tTipoEquipo') && tipo) $('tTipoEquipo').value = tipo;
        const areaNorm = normalizeAreaCode(act.area || act.areaReal || '');
        if ($('tArea') && areaNorm) $('tArea').value = areaNorm;
      }
      if (hint) {
        hint.textContent = act && getEquipoTipo(act) ? `✓ ${getEquipoTipo(act)}` : '✓ Código MH válido';
        hint.className = 'text-[11px] text-emerald-400 mt-1';
      }
    } else if (hint) {
      hint.textContent = 'Escribe parte del número (ej. 09) para ver coincidencias y cargar tipo y área automáticamente.';
      hint.className = 'text-[11px] text-slate-400 mt-1';
    }
    updateContextualTip();
  });

  document.addEventListener('click', (e) => {
    const res = $('tEquipoResults');
    if (res && !$('tEquipo').contains(e.target) && !res.contains(e.target)) {
      res.classList.add('hidden');
    }
  });

  $('tTecnica').addEventListener('change', updateContextualTip);

  document.querySelectorAll('#tCompChips [data-comp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.comp;
      $('tComponente').value = val;
      document.querySelectorAll('#tCompChips [data-comp]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('bg-blue-600', active);
        b.classList.toggle('border-blue-400', active);
        b.classList.toggle('text-white', active);
        b.classList.toggle('bg-slate-800', !active);
      });
    });
  });

  document.querySelectorAll('#tCritGroup .crit-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentCriticidad = btn.dataset.crit;
      document.querySelectorAll('#tCritGroup .crit-btn').forEach((b) => {
        b.dataset.active = b === btn ? 'true' : 'false';
      });
      updateContextualTip();
    });
  });

  window.addEventListener('online', () => {
    updateNetworkBadge();
    notify('Conexión recuperada. Sincronizando reportes pendientes...', 'info');
  });
  window.addEventListener('offline', () => {
    updateNetworkBadge();
    notify('Modo sin conexión activo. Puedes seguir registrando hallazgos.', 'warning');
  });

  onSyncChange((ev) => {
    renderQueue();
    if (ev.type === 'sent') {
      notify('Reporte enviado a Sala de Monitoreo.', 'success');
    }
  });
}

function startApp(authDetail) {
  const userLabel = $('tUserLabel');
  if (userLabel) {
    const nombre = (authDetail && authDetail.profile && authDetail.profile.nombre) || (authDetail && authDetail.user && authDetail.user.email) || 'Personal de Terreno';
    userLabel.textContent = `${nombre} · ${CONFIG_PLANTA.identidad.planta}`;
  }
  populateAreas();
  renderShortcuts();
  updateContextualTip();
  updateNetworkBadge();
  setupVoiceDictation();
  setupInstallPrompt();
  registerServiceWorker();
  bindEvents();
  initAutoSync();
  loadActivosCatalog();
  renderQueue();
  if (navigator.onLine) {
    syncPendingQueue();
  }
}

let appStarted = false;
function bootApp(detail) {
  if (appStarted) return;
  appStarted = true;
  startApp(detail);
}

if (window.MonconAuth && window.MonconAuth.user) {
  bootApp({
    user: window.MonconAuth.user,
    profile: window.MonconAuth.profile || null
  });
} else {
  document.addEventListener('moncon-auth-ready', (e) => bootApp(e.detail), { once: true });
}
