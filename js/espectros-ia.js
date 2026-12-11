// ============================================================================
// DIAGNÓSTICO ESPECTRAL IA — FFT & VIBRACIONES (MONCON Suite)
// ----------------------------------------------------------------------------
// Conectado a:
//   - Firebase RTDB: configuracion_ia/gemini_api_key (respaldo localStorage)
//   - Firebase RTDB: activos_criticos/{MH} (lectura, bitácora y criticidad)
//   - Gemini Vision API: gemini-2.5-flash:generateContent
//   - Exportación PDF corporativa: js/pdf-report.js
//   - Transferencia a Informes OM: informes-om.html
// ============================================================================

import { db, auth, ref, onValue, set, update, get } from './firebase-config.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-11a';

const PATH_ACTIVOS = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.activosCriticos) || 'activos_criticos';
const PATH_GEMINI_KEY = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.rutasDerivadas && CONFIG_PLANTA.firebase.rutasDerivadas.geminiApiKey) || 'configuracion_ia/gemini_api_key';
const MH_REGEX = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.reglaMh && CONFIG_PLANTA.firebase.reglaMh.expresion) || /^MH\d{3,6}[A-Z]?$/;

const GEMINI_ENDPOINT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const LOCAL_API_KEY_STORAGE = 'moncon_gemini_api_key';
const LOCAL_API_KEY_STORAGE_ALT = 'gemini_api_key'; // clave genérica (compatibilidad)
const FIREBASE_TIMEOUT_MS = 8000;
const TRANSFER_OM_STORAGE_KEY = 'moncon_espectro_ia_transfer_v1';

// Estado en memoria
let activosMap = {};
let currentApiKey = '';
let apiKeySource = 'none'; // 'firebase' | 'local' | 'none'
let currentImage = null;   // { dataUrl, base64, mimeType, width, height, sizeBytes, name }
let currentAnalysis = null;
let isAnalyzing = false;
let firebaseStarted = false;

// ============================================================================
// UTILIDADES
// ============================================================================

function canWrite() {
  const role = String((window.MonconAuth && window.MonconAuth.role) || '').toLowerCase();
  return role === 'administrador' || role === 'analista';
}

function currentUserName() {
  const session = window.MonconAuth;
  if (!session) return 'Analista';
  const profile = session.profile || {};
  const email = (session.user && session.user.email) || '';
  return String(profile.nombre || (session.user && session.user.displayName) || email.split('@')[0] || 'Analista').trim();
}

function notify(msg, type = 'info', title) {
  if (window.MonconUI && typeof window.MonconUI.toast === 'function') {
    window.MonconUI.toast(msg, { type, title });
  } else {
    console.log(`[${type}] ${msg}`);
  }
}

function logAudit(accion, entidad, detalle) {
  if (window.MonconAudit && typeof window.MonconAudit.log === 'function') {
    try {
      window.MonconAudit.log('espectros-ia', accion, entidad, detalle);
    } catch (e) {
      console.warn('Error auditoría:', e);
    }
  }
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayLocalISO() {
  const dt = new Date();
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatDateBusiness(isoStr) {
  if (!isoStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(isoStr))) {
    const dt = new Date();
    const dd = String(dt.getDate()).padStart(2, '0');
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const yy = String(dt.getFullYear()).slice(-2);
    return `${dd}-${mm}-${yy}`;
  }
  const [y, m, d] = String(isoStr).split('-');
  return `${d}-${m}-${y.slice(-2)}`;
}

function nowTimeLocal() {
  const dt = new Date();
  return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
}

function normalizeSeverity(raw) {
  const s = String(raw || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (s.includes('CRIT')) return 'CRITICO';
  if (s.includes('ALER') || s.includes('ALT') || s.includes('WARN') || s.includes('MED')) return 'ALERTA';
  return 'NORMAL';
}

function severityMeta(sev) {
  const key = normalizeSeverity(sev);
  if (key === 'CRITICO') {
    return { key: 'CRITICO', label: 'CRÍTICO', chip: 'mp-chip mp-chip--crit', border: 'border-l-rose-600', pdfTone: 'critical' };
  }
  if (key === 'ALERTA') {
    return { key: 'ALERTA', label: 'ALERTA', chip: 'mp-chip mp-chip--warn', border: 'border-l-amber-500', pdfTone: 'warning' };
  }
  return { key: 'NORMAL', label: 'NORMAL', chip: 'mp-chip mp-chip--ok', border: 'border-l-emerald-500', pdfTone: 'normal' };
}

function isValidApiKeyFormat(key) {
  const trimmed = String(key || '').trim();
  // Claves de Google AI Studio: "AQ.…" (nuevo formato) o "AIza…" (clásico).
  return trimmed.length >= 20 && trimmed.length <= 200 && !/\s/.test(trimmed) && /^(AQ\.|AIza)/.test(trimmed);
}

function readLocalApiKey() {
  try {
    const primary = String(localStorage.getItem(LOCAL_API_KEY_STORAGE) || '').trim();
    if (primary) return primary;
    return String(localStorage.getItem(LOCAL_API_KEY_STORAGE_ALT) || '').trim();
  } catch (e) {
    return '';
  }
}

function writeLocalApiKey(key) {
  try {
    if (key) {
      localStorage.setItem(LOCAL_API_KEY_STORAGE, key);
      localStorage.setItem(LOCAL_API_KEY_STORAGE_ALT, key);
    } else {
      localStorage.removeItem(LOCAL_API_KEY_STORAGE);
      localStorage.removeItem(LOCAL_API_KEY_STORAGE_ALT);
    }
  } catch (e) {}
}

// Evita que una lectura/escritura RTDB colgada (sin red, reglas, nodo inexistente) trabe la UI.
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Tiempo de espera agotado (${label})`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function extractKeyValue(val) {
  if (typeof val === 'string') return val.trim();
  if (val && typeof val === 'object' && typeof val.key === 'string') return val.key.trim();
  return '';
}

function setSyncBadge(state, text) {
  const badge = document.getElementById('syncStatusBadge');
  if (!badge) return;
  const icons = {
    loading: '<i class="fa-solid fa-circle-notch fa-spin text-sky-600"></i>',
    ok: '<i class="fa-solid fa-circle-check text-emerald-600"></i>',
    error: '<i class="fa-solid fa-circle-exclamation text-rose-600"></i>'
  };
  badge.innerHTML = `${icons[state] || icons.loading}<span>${escapeHtml(text)}</span>`;
}

function updateApiKeyBadge() {
  const badge = document.getElementById('apiKeyStatusBadge');
  if (!badge) return;
  if (currentApiKey) {
    const src = apiKeySource === 'firebase' ? 'Firebase RTDB' : 'Respaldo local';
    const prefix = currentApiKey.slice(0, 6);
    badge.innerHTML = `<i class="fa-solid fa-key text-emerald-600"></i><span class="text-emerald-700">Gemini API Key activa (${escapeHtml(src)} · <span class="mono">${escapeHtml(prefix)}…</span>)</span>`;
  } else {
    badge.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-amber-500"></i><span class="text-amber-700">API Key pendiente de configurar</span>';
  }
}

function updateRpmFrequencyDisplay() {
  const rpmEl = document.getElementById('rpmInput');
  const badge = document.getElementById('freq1xBadge');
  if (!rpmEl || !badge) return;
  const rpm = Number(rpmEl.value);
  if (Number.isFinite(rpm) && rpm > 0) {
    const hz = (rpm / 60).toFixed(2);
    badge.textContent = `1X = ${hz} Hz (${rpm} CPM)`;
  } else {
    badge.textContent = '1X = — Hz';
  }
}

// ============================================================================
// GESTIÓN DE API KEY GEMINI (FIREBASE + LOCALSTORAGE + TEST EN VIVO)
// ============================================================================

// Carga inmediata desde localStorage (no depende de Firebase).
function loadLocalApiKeyNow() {
  if (currentApiKey) return;
  const localKey = readLocalApiKey();
  if (isValidApiKeyFormat(localKey)) {
    currentApiKey = localKey;
    apiKeySource = 'local';
  }
  updateApiKeyBadge();
}

async function loadGeminiApiKey() {
  // 1) Nodo compartido configuracion_ia/gemini_api_key. 2) Respaldo usuarios/{uid}/gemini_api_key.
  const uid = auth.currentUser && auth.currentUser.uid;
  const candidates = [PATH_GEMINI_KEY];
  if (uid) candidates.push(`usuarios/${uid}/gemini_api_key`);

  for (const path of candidates) {
    try {
      const snap = await withTimeout(get(ref(db, path)), FIREBASE_TIMEOUT_MS, path);
      const remoteKey = extractKeyValue(snap.val());
      if (isValidApiKeyFormat(remoteKey)) {
        currentApiKey = remoteKey;
        apiKeySource = 'firebase';
        writeLocalApiKey(remoteKey);
        updateApiKeyBadge();
        return;
      }
    } catch (err) {
      console.warn(`No se pudo leer ${path} desde Firebase:`, err && err.message ? err.message : err);
    }
  }

  // Respaldo en localStorage (se mantiene si el usuario ya la guardó en esta sesión)
  if (currentApiKey && apiKeySource !== 'none') {
    updateApiKeyBadge();
    return;
  }
  const localKey = readLocalApiKey();
  if (isValidApiKeyFormat(localKey)) {
    currentApiKey = localKey;
    apiKeySource = 'local';
  } else {
    currentApiKey = '';
    apiKeySource = 'none';
  }
  updateApiKeyBadge();
}

async function testGeminiConnection(apiKey) {
  const cleanKey = String(apiKey || '').trim();
  if (!isValidApiKeyFormat(cleanKey)) {
    return { ok: false, message: 'Formato de API Key inválido. Verifica que no tenga espacios y esté completa.' };
  }

  const url = `${GEMINI_ENDPOINT_BASE}?key=${encodeURIComponent(cleanKey)}`;
  const t0 = performance.now();
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Responde únicamente con la palabra OK.' }] }],
        generationConfig: { maxOutputTokens: 16, temperature: 0 }
      })
    });
    const elapsed = Math.round(performance.now() - t0);
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const apiMsg = (data && data.error && data.error.message) ? data.error.message : `HTTP ${response.status}`;
      // 400/401/403 = Google rechazó la clave; 429/5xx = clave probablemente válida pero servicio saturado.
      const rejected = response.status === 400 || response.status === 401 || response.status === 403;
      return { ok: false, rejected, message: `Error de conexión (${response.status}): ${apiMsg}` };
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'OK';
    return { ok: true, message: `Conexión exitosa con gemini-2.5-flash (${elapsed} ms). Respuesta: "${reply.trim()}"` };
  } catch (err) {
    return { ok: false, rejected: false, message: `Error de red al conectar con Google AI Studio: ${err.message}` };
  }
}

// Guarda siempre en localStorage; luego intenta Firebase (raíz compartida → usuarios/{uid}).
async function saveGeminiApiKey(apiKey, { pushToFirebase = true } = {}) {
  const cleanKey = String(apiKey || '').trim();
  if (!isValidApiKeyFormat(cleanKey)) {
    notify('Ingresa una API Key válida de Google AI Studio (debe comenzar con AQ. o AIza).', 'warning');
    return false;
  }

  writeLocalApiKey(cleanKey);
  currentApiKey = cleanKey;
  apiKeySource = 'local';
  updateApiKeyBadge();

  const user = auth.currentUser;
  if (!pushToFirebase || !user) {
    notify(user
      ? 'API Key guardada solo en este navegador (no se publicó en Firebase porque Google la rechazó).'
      : 'API Key guardada en este navegador. Firebase aún no confirma la sesión; se usará el respaldo local.', 'info');
    return true;
  }

  const errors = [];
  if (canWrite()) {
    try {
      await withTimeout(set(ref(db, PATH_GEMINI_KEY), cleanKey), FIREBASE_TIMEOUT_MS, PATH_GEMINI_KEY);
      apiKeySource = 'firebase';
      updateApiKeyBadge();
      logAudit('configurar_api_key_gemini', PATH_GEMINI_KEY, 'API Key Gemini actualizada en Firebase RTDB');
      notify(`API Key guardada en Firebase RTDB (${PATH_GEMINI_KEY}) y respaldo local.`, 'success');
      return true;
    } catch (err) {
      errors.push(`${PATH_GEMINI_KEY}: ${err.message}`);
    }
  }

  const userPath = `usuarios/${user.uid}/gemini_api_key`;
  try {
    await withTimeout(set(ref(db, userPath), cleanKey), FIREBASE_TIMEOUT_MS, userPath);
    apiKeySource = 'firebase';
    updateApiKeyBadge();
    logAudit('configurar_api_key_gemini', userPath, 'API Key Gemini guardada en perfil de usuario');
    notify(`API Key guardada en tu perfil (${userPath}) y respaldo local.`, 'success');
    return true;
  } catch (err) {
    errors.push(`${userPath}: ${err.message}`);
  }

  console.warn('No se pudo guardar la API Key en Firebase:', errors);
  notify('API Key guardada en este navegador (localStorage). Las reglas de Firebase no permitieron publicarla para el equipo.', 'warning');
  return true;
}

// ============================================================================
// CARGA DE IMAGEN (CTRL+V / DRAG & DROP / ARCHIVO / CÁMARA)
// ============================================================================

function loadImageFile(file, sourceLabel = 'archivo') {
  if (!file || !file.type || !file.type.startsWith('image/')) {
    notify('El archivo seleccionado no es una imagen válida.', 'warning');
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = String(reader.result || '');
    const img = new Image();
    img.onload = () => {
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      currentImage = {
        dataUrl,
        base64,
        mimeType: file.type || 'image/png',
        width: img.naturalWidth,
        height: img.naturalHeight,
        sizeBytes: file.size || 0,
        name: file.name || `espectro-${todayLocalISO()}.png`
      };
      renderImagePreview();
      notify(`Pantallazo cargado (${img.naturalWidth}×${img.naturalHeight} px) desde ${sourceLabel}.`, 'success');
    };
    img.onerror = () => notify('No se pudo decodificar la imagen.', 'error');
    img.src = dataUrl;
  };
  reader.onerror = () => notify('Error al leer el archivo de imagen.', 'error');
  reader.readAsDataURL(file);
}

function renderImagePreview() {
  const placeholder = document.getElementById('dropPlaceholder');
  const previewContainer = document.getElementById('previewContainer');
  const previewImg = document.getElementById('spectrumPreviewImg');
  const metaInfo = document.getElementById('imageMetaInfo');
  const clearBtn = document.getElementById('btnClearImage');

  if (!currentImage) {
    if (placeholder) placeholder.classList.remove('hidden');
    if (previewContainer) previewContainer.classList.add('hidden');
    if (clearBtn) clearBtn.classList.add('hidden');
    if (previewImg) previewImg.src = '';
    return;
  }

  if (placeholder) placeholder.classList.add('hidden');
  if (previewContainer) previewContainer.classList.remove('hidden');
  if (clearBtn) clearBtn.classList.remove('hidden');
  if (previewImg) previewImg.src = currentImage.dataUrl;
  if (metaInfo) {
    const kb = Math.max(1, Math.round(currentImage.sizeBytes / 1024));
    metaInfo.textContent = `${currentImage.name} · ${currentImage.width}×${currentImage.height} px · ${kb} KB`;
  }
}

// ============================================================================
// ACTIVOS CRÍTICOS Y BITÁCORA
// ============================================================================

function populateMhDatalist() {
  const dl = document.getElementById('mhDatalist');
  const badge = document.getElementById('assetsCountBadge');
  const keys = Object.keys(activosMap).sort();
  if (badge) badge.textContent = `${keys.length} MH`;
  if (!dl) return;
  dl.innerHTML = keys.map((mh) => {
    const a = activosMap[mh] || {};
    const label = [a.area, a.descripcion].filter(Boolean).join(' · ');
    return `<option value="${escapeHtml(mh)}">${escapeHtml(label)}</option>`;
  }).join('');
}

function onMhChanged() {
  const input = document.getElementById('mhInput');
  const mh = String((input && input.value) || '').trim().toUpperCase();
  const infoBox = document.getElementById('assetInfoBox');
  const areaTag = document.getElementById('assetAreaTag');
  const descTag = document.getElementById('assetDescTag');
  const critTag = document.getElementById('assetCritTag');
  const compDl = document.getElementById('componentesDatalist');

  const asset = activosMap[mh];
  if (asset) {
    if (infoBox) infoBox.classList.remove('hidden');
    if (areaTag) areaTag.textContent = asset.area || (CONFIG_PLANTA.areaPorEquipo && CONFIG_PLANTA.areaPorEquipo[mh]) || 'PLANTA';
    if (descTag) descTag.textContent = asset.descripcion || 'Activo crítico registrado';
    const meta = severityMeta(asset.criticidad || 'NORMAL');
    if (critTag) {
      critTag.className = `${meta.chip} text-[10px]`;
      critTag.textContent = meta.label;
    }

    // Poblar componentes propios del activo en el datalist
    if (compDl && Array.isArray(asset.componentes) && asset.componentes.length) {
      const own = asset.componentes.map((c) => c && c.nombre).filter(Boolean);
      const defaults = ['Motor Principal Lado Acople', 'Motor Principal Lado Libre', 'Reductor Eje Entrada', 'Reductor Eje Salida', 'Polea Motriz', 'Polea de Cola', 'Descanso / Rodamiento'];
      const merged = Array.from(new Set([...own, ...defaults]));
      compDl.innerHTML = merged.map((name) => `<option value="${escapeHtml(name)}"></option>`).join('');
    }
  } else {
    if (infoBox) infoBox.classList.add('hidden');
  }

  renderBitacoraIa(mh);
}

function renderBitacoraIa(mh) {
  const label = document.getElementById('bitacoraMhLabel');
  const countBadge = document.getElementById('bitacoraIaCount');
  const listEl = document.getElementById('bitacoraIaList');
  if (!listEl) return;

  if (!mh || !MH_REGEX.test(mh)) {
    if (label) label.textContent = 'Sin seleccionar';
    if (countBadge) countBadge.textContent = '0';
    listEl.innerHTML = '<p class="text-slate-400 text-center py-6">Selecciona un código <code class="mono">MH</code> para consultar sus diagnósticos espectrales registrados.</p>';
    return;
  }

  if (label) label.textContent = mh;
  const asset = activosMap[mh];
  const rawBitacora = asset && asset.bitacora
    ? (Array.isArray(asset.bitacora) ? asset.bitacora : Object.values(asset.bitacora))
    : [];

  const iaEntries = rawBitacora
    .filter((entry) => entry && (entry.tipo === 'diagnostico_espectral_ia' || entry.origen === 'espectros-ia'))
    .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));

  if (countBadge) countBadge.textContent = String(iaEntries.length);

  if (!iaEntries.length) {
    listEl.innerHTML = `<p class="text-slate-400 text-center py-6">Sin diagnósticos espectrales IA registrados aún para <strong class="mono">${escapeHtml(mh)}</strong>.</p>`;
    return;
  }

  listEl.innerHTML = iaEntries.map((item) => {
    const meta = severityMeta(item.severidad || 'NORMAL');
    return `
      <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="${meta.chip} text-[10px]">${escapeHtml(meta.label)}</span>
            <span class="font-extrabold text-slate-900">${escapeHtml(item.fallaDetectada || 'Diagnóstico Espectral')}</span>
          </div>
          <span class="text-[10px] font-bold text-slate-500 mono">${escapeHtml(item.fechaNegocio || formatDateBusiness(item.fecha))} · ${escapeHtml(item.analista || 'Analista')}</span>
        </div>
        <div class="text-[11px] text-slate-600">
          <strong>Componente:</strong> ${escapeHtml(item.componente || '—')} ·
          <strong>Dirección:</strong> ${escapeHtml(item.direccion || '—')} ·
          <strong>RPM:</strong> <span class="mono">${escapeHtml(item.rpm || '—')}</span>
        </div>
        <p class="text-[11px] text-slate-700 leading-relaxed">${escapeHtml(item.recomendacionSap || item.motivo || '—')}</p>
      </div>
    `;
  }).join('');
}

// ============================================================================
// MOTOR DE ANÁLISIS TÉCNICO CON GEMINI 2.5 FLASH VISION
// ============================================================================

function buildVibrationExpertPrompt(ctx) {
  const freq1x = ctx.rpm > 0 ? (ctx.rpm / 60).toFixed(2) : 'N/A';
  return `Eres un Ingeniero Especialista en Análisis de Vibraciones Mecánicas (ISO 18436-2 Categoría III / IV) trabajando en minería pesada (Mina Los Colorados, CMP, Chile).

Analiza el pantallazo adjunto de espectro FFT y/o forma de onda con el siguiente contexto del activo:
- Equipo (MH): ${ctx.mh || 'No especificado'}
- Área / Descripción: ${ctx.area || 'Planta'} — ${ctx.descripcion || 'Equipo rotativo industrial'}
- Componente evaluado: ${ctx.componente || 'No especificado'}
- Dirección de medición: ${ctx.direccion || 'Horizontal'}
- Velocidad nominal: ${ctx.rpm || 'No especificada'} RPM (Frecuencia fundamental 1X = ${freq1x} Hz)
- Colector / Plataforma: ${ctx.colector || 'Dynamox / SKF / Fluke'}
- Observaciones de terreno: ${ctx.notas || 'Ninguna'}

Evalúa rigurosamente bajo norma ISO 20816-3:
1. Armónicos sincrónicos (1X, 2X, 3X, múltiples armónicos) para desbalanceo, desalineamiento angular/paralelo, eje doblado o soltura mecánica (estructural / rotativa, subarmónicos 0.5X).
2. Frecuencias no sincrónicas de rodamientos (BPFO, BPFI, BSF, FTF), bandas laterales o energía en alta frecuencia / envolvente (gE).
3. Frecuencias de engrane (GMF) y sus bandas laterales si aplica a reductor/caja de engranajes.
4. Fallas eléctricas (2FL = 100 Hz en red 50 Hz Chile, bandas laterales de frecuencia de paso de polos Fp, frecuencia de paso de barras RBPF).
5. Ruido de piso, impactos en forma de onda, cavitación o roce.

Responde EXCLUSIVAMENTE en formato JSON válido en español (Chile), sin texto adicional fuera del JSON, con esta estructura exacta:
{
  "fallaDetectada": "Nombre técnico conciso de la falla o patrón dominante (ej. Desalineamiento angular severo / Desgaste incipiente pista externa rodamiento / Condición Normal)",
  "severidad": "NORMAL | ALERTA | CRITICO",
  "confianza": "Ej. Alta (85%)",
  "resumenEjecutivo": "Síntesis clara en 2 a 3 líneas de lo observado en el espectro y su impacto en la confiabilidad del equipo.",
  "picosObservados": [
    {
      "frecuencia": "Ej. 24.7 Hz (1X)",
      "amplitudEstimada": "Ej. 6.2 mm/s RMS",
      "interpretacion": "Explicación breve del origen de este pico"
    }
  ],
  "interpretacionTecnica": "Explicación técnica detallada de los picos, relaciones armónicas, bandas laterales y evaluación según ISO 20816-3.",
  "recomendacionSap": "Recomendación operativa concreta y accionable para generar aviso/OM en SAP (acción, prioridad y ventana sugerida).",
  "verificacionesTerreno": [
    "Verificación complementaria 1",
    "Verificación complementaria 2"
  ]
}`;
}

function parseGeminiJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('La respuesta de Gemini no pudo interpretarse como JSON estructurado.');
  }
}

async function runSpectralAnalysis() {
  if (isAnalyzing) return;

  if (!currentApiKey) {
    notify('Primero configura tu API Key de Google AI Studio.', 'warning', 'API Key requerida');
    openModal('apiKeyModal');
    return;
  }

  if (!currentImage || !currentImage.base64) {
    notify('Pega (Ctrl + V) o sube un pantallazo del espectro antes de analizar.', 'warning');
    return;
  }

  const mh = String(document.getElementById('mhInput')?.value || '').trim().toUpperCase();
  const componente = String(document.getElementById('componenteInput')?.value || '').trim();
  const direccion = String(document.getElementById('direccionSelect')?.value || 'Horizontal').trim();
  const rpm = Number(document.getElementById('rpmInput')?.value || 0);
  const colector = String(document.getElementById('colectorSelect')?.value || 'Dynamox').trim();
  const notas = String(document.getElementById('notasAnalistaInput')?.value || '').trim();

  if (mh && !MH_REGEX.test(mh)) {
    notify('El código MH no cumple la regla (MH + 3 a 6 dígitos + letra opcional).', 'warning');
    return;
  }
  if (!componente) {
    notify('Indica el componente evaluado (ej. Motor, Reductor, Polea).', 'warning');
    return;
  }
  if (!Number.isFinite(rpm) || rpm <= 0) {
    notify('Ingresa las RPM nominales del equipo para calcular los armónicos.', 'warning');
    return;
  }

  const asset = activosMap[mh] || {};
  const ctx = {
    mh: mh || 'SIN-MH',
    area: asset.area || (CONFIG_PLANTA.areaPorEquipo && CONFIG_PLANTA.areaPorEquipo[mh]) || 'PLANTA',
    descripcion: asset.descripcion || '',
    componente,
    direccion,
    rpm,
    colector,
    notas
  };

  isAnalyzing = true;
  const btn = document.getElementById('btnAnalyzeSpectrum');
  const btnLabel = document.getElementById('btnAnalyzeLabel');
  if (btn) btn.disabled = true;
  if (btnLabel) btnLabel.textContent = 'Analizando espectro con Gemini 2.5 Flash…';

  try {
    const url = `${GEMINI_ENDPOINT_BASE}?key=${encodeURIComponent(currentApiKey)}`;
    const body = {
      contents: [{
        parts: [
          { text: buildVibrationExpertPrompt(ctx) },
          {
            inline_data: {
              mime_type: currentImage.mimeType,
              data: currentImage.base64
            }
          }
        ]
      }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json'
      }
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const apiErr = data?.error?.message || `Error HTTP ${response.status}`;
      throw new Error(apiErr);
    }

    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Gemini no devolvió contenido en la respuesta.');

    const parsed = parseGeminiJsonResponse(text);
    currentAnalysis = {
      ...ctx,
      fallaDetectada: String(parsed.fallaDetectada || 'Patrón espectral analizado').trim(),
      severidad: normalizeSeverity(parsed.severidad),
      confianza: String(parsed.confianza || 'Media').trim(),
      resumenEjecutivo: String(parsed.resumenEjecutivo || '').trim(),
      picosObservados: Array.isArray(parsed.picosObservados) ? parsed.picosObservados : [],
      interpretacionTecnica: String(parsed.interpretacionTecnica || '').trim(),
      recomendacionSap: String(parsed.recomendacionSap || '').trim(),
      verificacionesTerreno: Array.isArray(parsed.verificacionesTerreno) ? parsed.verificacionesTerreno : [],
      fechaISO: todayLocalISO(),
      fechaNegocio: formatDateBusiness(todayLocalISO()),
      hora: nowTimeLocal(),
      analista: currentUserName(),
      timestamp: Date.now()
    };

    renderAnalysisResult(currentAnalysis);
    notify('Diagnóstico espectral completado por Gemini IA.', 'success');
    logAudit('analizar_espectro_ia', currentAnalysis.mh, `${currentAnalysis.componente} · ${currentAnalysis.severidad} · ${currentAnalysis.fallaDetectada}`);
  } catch (err) {
    console.error('Error en análisis Gemini:', err);
    notify(`Error al analizar el espectro: ${err.message}`, 'error', 'Gemini Vision API');
  } finally {
    isAnalyzing = false;
    if (btn) btn.disabled = false;
    if (btnLabel) btnLabel.textContent = 'Analizar Espectro con Gemini IA';
  }
}

function renderAnalysisResult(res) {
  const section = document.getElementById('resultSection');
  const headerCard = document.getElementById('resultHeaderCard');
  const sevBadge = document.getElementById('resultSeverityBadge');
  const confBadge = document.getElementById('resultConfidenceBadge');
  const fallaEl = document.getElementById('resultFallaTitle');
  const resumenEl = document.getElementById('resultResumenText');
  const ctxMetaEl = document.getElementById('resultContextMeta');
  const tsEl = document.getElementById('resultTimestamp');
  const peaksBody = document.getElementById('resultPeaksBody');
  const interpEl = document.getElementById('resultInterpretacionText');
  const sapEl = document.getElementById('resultRecomendacionSap');
  const verifList = document.getElementById('resultVerificacionesList');
  const pdfTopBtn = document.getElementById('btnExportPdfTop');

  const meta = severityMeta(res.severidad);

  if (section) section.classList.remove('hidden');
  if (headerCard) {
    headerCard.classList.remove('border-l-blue-600', 'border-l-emerald-500', 'border-l-amber-500', 'border-l-rose-600');
    headerCard.classList.add(meta.border);
  }
  if (sevBadge) {
    sevBadge.className = meta.chip;
    sevBadge.textContent = meta.label;
  }
  if (confBadge) confBadge.textContent = `Confianza: ${res.confianza}`;
  if (fallaEl) fallaEl.textContent = res.fallaDetectada;
  if (resumenEl) resumenEl.textContent = res.resumenEjecutivo || '—';
  if (ctxMetaEl) ctxMetaEl.textContent = `${res.mh} · ${res.componente} · ${res.direccion} · ${res.rpm} RPM`;
  if (tsEl) tsEl.textContent = `${res.fechaNegocio} · ${res.hora} · ${res.analista}`;
  if (interpEl) interpEl.textContent = res.interpretacionTecnica || '—';
  if (sapEl) sapEl.textContent = res.recomendacionSap || '—';
  if (pdfTopBtn) pdfTopBtn.disabled = false;

  if (peaksBody) {
    if (!res.picosObservados.length) {
      peaksBody.innerHTML = '<tr><td colspan="3" class="py-4 px-3 text-center text-slate-400">No se detallaron picos discretos adicionales.</td></tr>';
    } else {
      peaksBody.innerHTML = res.picosObservados.map((p) => `
        <tr>
          <td class="py-2 px-3 font-bold text-slate-900 mono">${escapeHtml(p.frecuencia || '—')}</td>
          <td class="py-2 px-3 font-semibold text-sky-700 mono">${escapeHtml(p.amplitudEstimada || '—')}</td>
          <td class="py-2 px-3 text-slate-700">${escapeHtml(p.interpretacion || '—')}</td>
        </tr>
      `).join('');
    }
  }

  if (verifList) {
    const items = res.verificacionesTerreno.length
      ? res.verificacionesTerreno
      : ['Confirmar tendencia en próxima ruta de monitoreo predictivo.'];
    verifList.innerHTML = items.map((v) => `<li>${escapeHtml(v)}</li>`).join('');
  }

  if (section) {
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

// ============================================================================
// INTEGRACIÓN: BITÁCORA ACTIVOS_CRITICOS, INFORMES OM Y PDF CORPORATIVO
// ============================================================================

async function saveToAssetBitacora() {
  if (!currentAnalysis) {
    notify('Primero ejecuta un análisis espectral.', 'warning');
    return;
  }
  if (!canWrite()) {
    notify('Tu rol es de solo lectura y no puede escribir en activos_criticos.', 'warning');
    return;
  }

  const mh = String(currentAnalysis.mh || '').trim().toUpperCase();
  if (!MH_REGEX.test(mh)) {
    notify('Debes vincular un código MH válido (ej. MH2401) para guardar en activos_criticos.', 'warning');
    return;
  }

  const updateCrit = Boolean(document.getElementById('updateAssetCritCheck')?.checked);
  const existing = activosMap[mh] || {};
  const currentBitacora = Array.isArray(existing.bitacora)
    ? [...existing.bitacora]
    : (existing.bitacora && typeof existing.bitacora === 'object' ? Object.values(existing.bitacora) : []);

  const entry = {
    id: `esp_ia_${Date.now()}`,
    tipo: 'diagnostico_espectral_ia',
    origen: 'espectros-ia',
    fecha: currentAnalysis.fechaISO,
    fechaNegocio: currentAnalysis.fechaNegocio,
    hora: currentAnalysis.hora,
    componente: currentAnalysis.componente,
    direccion: currentAnalysis.direccion,
    rpm: currentAnalysis.rpm,
    colector: currentAnalysis.colector,
    fallaDetectada: currentAnalysis.fallaDetectada,
    severidad: currentAnalysis.severidad,
    confianza: currentAnalysis.confianza,
    interpretacionTecnica: currentAnalysis.interpretacionTecnica,
    recomendacionSap: currentAnalysis.recomendacionSap,
    motivo: `[IA Espectral · ${currentAnalysis.severidad}] ${currentAnalysis.fallaDetectada}: ${currentAnalysis.recomendacionSap}`,
    analista: currentAnalysis.analista,
    timestamp: Date.now()
  };

  currentBitacora.push(entry);

  const updates = {
    bitacora: currentBitacora,
    ultimoDiagnosticoIa: {
      fecha: currentAnalysis.fechaISO,
      fallaDetectada: currentAnalysis.fallaDetectada,
      severidad: currentAnalysis.severidad,
      componente: currentAnalysis.componente,
      analista: currentAnalysis.analista
    }
  };

  if (!existing.area) {
    updates.area = currentAnalysis.area || (CONFIG_PLANTA.areaPorEquipo && CONFIG_PLANTA.areaPorEquipo[mh]) || 'PLANTA';
  }
  if (updateCrit) {
    updates.criticidad = currentAnalysis.severidad;
  }

  try {
    await update(ref(db, `${PATH_ACTIVOS}/${mh}`), updates);
    logAudit('guardar_bitacora_espectral_ia', mh, `${currentAnalysis.componente} · ${currentAnalysis.severidad} · ${currentAnalysis.fallaDetectada}`);
    notify(`Diagnóstico guardado en activos_criticos/${mh}/bitacora${updateCrit ? ` (criticidad actualizada a ${currentAnalysis.severidad})` : ''}.`, 'success');
  } catch (err) {
    notify(`Error al guardar en Firebase: ${err.message}`, 'error');
  }
}

function transferToInformeOm() {
  if (!currentAnalysis) {
    notify('Primero ejecuta un análisis espectral para transferirlo.', 'warning');
    return;
  }

  const freq1x = currentAnalysis.rpm > 0 ? (currentAnalysis.rpm / 60).toFixed(2) : '—';
  const resumenCompleto = [
    `[DIAGNÓSTICO ESPECTRAL IA · ${currentAnalysis.severidad}] ${currentAnalysis.fallaDetectada}`,
    `Equipo: ${currentAnalysis.mh} | Componente: ${currentAnalysis.componente} (${currentAnalysis.direccion}, ${currentAnalysis.rpm} RPM / 1X=${freq1x} Hz).`,
    `Interpretación técnica: ${currentAnalysis.interpretacionTecnica}`,
    `Recomendación operativa SAP: ${currentAnalysis.recomendacionSap}`
  ].join('\n');

  const payload = {
    mh: MH_REGEX.test(currentAnalysis.mh) ? currentAnalysis.mh : '',
    componente: currentAnalysis.componente,
    severidad: currentAnalysis.severidad,
    fallaDetectada: currentAnalysis.fallaDetectada,
    interpretacionTecnica: currentAnalysis.interpretacionTecnica,
    recomendacionSap: currentAnalysis.recomendacionSap,
    resumenCompleto,
    fechaISO: currentAnalysis.fechaISO,
    timestamp: Date.now()
  };

  try {
    localStorage.setItem(TRANSFER_OM_STORAGE_KEY, JSON.stringify(payload));
  } catch (e) {}

  const qs = payload.mh ? `?mh=${encodeURIComponent(payload.mh)}&from=espectros-ia` : '?from=espectros-ia';
  window.location.href = `./informes-om.html${qs}`;
}

async function exportSpectralPdf() {
  if (!currentAnalysis) {
    notify('Ejecuta un análisis antes de exportar la ficha PDF.', 'warning');
    return;
  }

  const meta = severityMeta(currentAnalysis.severidad);
  const freq1x = currentAnalysis.rpm > 0 ? `${(currentAnalysis.rpm / 60).toFixed(2)} Hz` : '—';
  const prefijo = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.espectroIa) || 'ESP-IA-';
  const refCode = `${prefijo}${currentAnalysis.mh}-${currentAnalysis.fechaNegocio.replace(/-/g, '')}`;

  const sections = [];

  if (currentImage && currentImage.dataUrl) {
    sections.push({
      heading: 'Espectro FFT / Forma de Onda Analizado',
      image: {
        dataUrl: currentImage.dataUrl,
        width: currentImage.width || 1200,
        height: currentImage.height || 650,
        caption: `${currentAnalysis.mh} · ${currentAnalysis.componente} · Dirección ${currentAnalysis.direccion} · ${currentAnalysis.rpm} RPM (1X = ${freq1x}) · Colector: ${currentAnalysis.colector}`
      }
    });
  }

  if (currentAnalysis.picosObservados && currentAnalysis.picosObservados.length) {
    sections.push({
      heading: 'Lectura de Picos Espectrales',
      note: 'Frecuencias e indicadores identificados en el pantallazo bajo criterio ISO 20816-3.',
      table: {
        headers: ['Frecuencia / Orden', 'Amplitud Estimada', 'Interpretación Técnica'],
        widths: [1.2, 1, 2.8],
        rows: currentAnalysis.picosObservados.map((p) => [
          p.frecuencia || '—',
          p.amplitudEstimada || '—',
          p.interpretacion || '—'
        ])
      }
    });
  }

  sections.push({
    heading: 'Interpretación Técnica y Diagnóstico',
    tone: meta.pdfTone,
    paragraphs: [
      { text: `Falla / Patrón Detectado: ${currentAnalysis.fallaDetectada} (${meta.label} · Confianza: ${currentAnalysis.confianza})`, bold: true },
      currentAnalysis.resumenEjecutivo || '',
      currentAnalysis.interpretacionTecnica || ''
    ].filter(Boolean)
  });

  const recParagraphs = [
    { text: 'Acción recomendada para planificación / ejecución en SAP:', bold: true },
    currentAnalysis.recomendacionSap || '—'
  ];
  if (currentAnalysis.verificacionesTerreno && currentAnalysis.verificacionesTerreno.length) {
    recParagraphs.push({ text: 'Verificaciones complementarias en terreno:', bold: true });
    currentAnalysis.verificacionesTerreno.forEach((v, i) => {
      recParagraphs.push(`${i + 1}. ${v}`);
    });
  }

  sections.push({
    heading: 'Recomendación Operativa para SAP',
    tone: 'info',
    paragraphs: recParagraphs
  });

  try {
    await generateCorporatePdf({
      title: `Ficha de Diagnóstico Espectral IA — ${currentAnalysis.mh}`,
      subtitle: `${CONFIG_PLANTA.identidad.organizacion} · ${CONFIG_PLANTA.identidad.planta} · Análisis Asistido Gemini Vision`,
      fileName: `Ficha-Espectral-IA-${currentAnalysis.mh}-${currentAnalysis.fechaNegocio}.pdf`,
      reference: refCode,
      status: { text: `SEVERIDAD ${meta.label}`, tone: meta.pdfTone },
      meta: [
        { label: 'Equipo (MH)', value: currentAnalysis.mh },
        { label: 'Área Planta', value: currentAnalysis.area || 'PLANTA' },
        { label: 'Fecha / Analista', value: `${currentAnalysis.fechaNegocio} · ${currentAnalysis.analista}` },
        { label: 'Componente', value: currentAnalysis.componente },
        { label: 'Dirección / Colector', value: `${currentAnalysis.direccion} · ${currentAnalysis.colector}` },
        { label: 'Velocidad / 1X', value: `${currentAnalysis.rpm} RPM (${freq1x})` }
      ],
      kpis: [
        { label: 'Severidad Sugerida', value: meta.label, sub: 'Criterio ISO 20816-3', tone: meta.pdfTone },
        { label: 'Confianza IA', value: currentAnalysis.confianza, sub: 'Gemini 2.5 Flash Vision', tone: 'info' },
        { label: 'Frecuencia 1X', value: freq1x, sub: `${currentAnalysis.rpm} RPM nominales`, tone: 'neutral' }
      ],
      sections,
      preview: true
    });
    logAudit('exportar_pdf_espectral_ia', currentAnalysis.mh, `Ficha PDF ${refCode}`);
  } catch (err) {
    notify(`No se pudo generar el PDF: ${err.message}`, 'error');
  }
}

// ============================================================================
// MODALES Y EVENTOS
// ============================================================================

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden');
  if (id === 'apiKeyModal') {
    const input = document.getElementById('geminiApiKeyInput');
    const testBox = document.getElementById('apiKeyTestResult');
    if (input) input.value = currentApiKey || '';
    if (testBox) testBox.classList.add('hidden');
  }
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

function bindEvents() {
  // Cerrar modales
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal('apiKeyModal');
      closeModal('imageZoomModal');
    }
  });

  // Modal API Key
  document.getElementById('btnOpenApiKeyModal')?.addEventListener('click', () => openModal('apiKeyModal'));

  document.getElementById('btnToggleApiKeyVis')?.addEventListener('click', () => {
    const input = document.getElementById('geminiApiKeyInput');
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
  });

  document.getElementById('btnTestApiKey')?.addEventListener('click', async () => {
    const input = document.getElementById('geminiApiKeyInput');
    const resultBox = document.getElementById('apiKeyTestResult');
    const btn = document.getElementById('btnTestApiKey');
    if (!input || !resultBox) return;

    const key = input.value.trim();
    resultBox.className = 'rounded-lg p-3 text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200';
    resultBox.textContent = 'Probando conexión en vivo con gemini-2.5-flash…';
    if (btn) btn.disabled = true;

    const res = await testGeminiConnection(key);
    if (btn) btn.disabled = false;

    resultBox.className = res.ok
      ? 'rounded-lg p-3 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200'
      : 'rounded-lg p-3 text-xs font-semibold bg-rose-50 text-rose-800 border border-rose-200';
    resultBox.textContent = res.message;
  });

  document.getElementById('apiKeyForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('geminiApiKeyInput');
    const resultBox = document.getElementById('apiKeyTestResult');
    const saveBtn = document.getElementById('btnSaveApiKey');
    if (!input) return;
    const key = input.value.trim();

    if (!isValidApiKeyFormat(key)) {
      if (resultBox) {
        resultBox.className = 'rounded-lg p-3 text-xs font-semibold bg-rose-50 text-rose-800 border border-rose-200';
        resultBox.textContent = 'Formato inválido: la clave debe comenzar con AQ. o AIza, sin espacios.';
      }
      return;
    }

    if (saveBtn) saveBtn.disabled = true;
    if (resultBox) {
      resultBox.className = 'rounded-lg p-3 text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200';
      resultBox.textContent = 'Validando clave contra gemini-2.5-flash…';
    }

    const res = await testGeminiConnection(key);
    if (resultBox) {
      resultBox.className = res.ok
        ? 'rounded-lg p-3 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200'
        : 'rounded-lg p-3 text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200';
      resultBox.textContent = res.ok ? res.message : `${res.message} — Se guardará igualmente en este navegador.`;
    }

    // localStorage siempre; Firebase solo si Google no rechazó explícitamente la clave.
    const ok = await saveGeminiApiKey(key, { pushToFirebase: !res.rejected });
    if (saveBtn) saveBtn.disabled = false;
    if (ok && res.ok) closeModal('apiKeyModal');
  });

  // Carga de archivos / cámara
  document.getElementById('spectrumFileInput')?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) loadImageFile(file, 'archivo');
    e.target.value = '';
  });

  document.getElementById('spectrumCameraInput')?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) loadImageFile(file, 'cámara');
    e.target.value = '';
  });

  document.getElementById('btnClearImage')?.addEventListener('click', () => {
    currentImage = null;
    renderImagePreview();
  });

  document.getElementById('btnZoomImage')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!currentImage) return;
    const zoomImg = document.getElementById('zoomedSpectrumImg');
    if (zoomImg) zoomImg.src = currentImage.dataUrl;
    openModal('imageZoomModal');
  });

  // Drag & Drop en zona
  const dropZone = document.getElementById('dropZone');
  if (dropZone) {
    dropZone.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (!currentImage) document.getElementById('spectrumFileInput')?.click();
    });
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('is-dragover');
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('is-dragover');
    });
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('is-dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) loadImageFile(file, 'arrastrar y soltar');
    });
  }

  // Pegado rápido global con Ctrl + V
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          loadImageFile(file, 'portapapeles (Ctrl + V)');
          break;
        }
      }
    }
  });

  // Contexto MH y RPM
  const mhInput = document.getElementById('mhInput');
  if (mhInput) {
    mhInput.addEventListener('input', onMhChanged);
    mhInput.addEventListener('change', onMhChanged);
  }

  document.getElementById('rpmInput')?.addEventListener('input', updateRpmFrequencyDisplay);
  document.querySelectorAll('[data-rpm-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rpmEl = document.getElementById('rpmInput');
      if (rpmEl) {
        rpmEl.value = btn.getAttribute('data-rpm-preset');
        updateRpmFrequencyDisplay();
      }
    });
  });

  // Botones de análisis e integración
  document.getElementById('btnAnalyzeSpectrum')?.addEventListener('click', runSpectralAnalysis);
  document.getElementById('btnSaveBitacora')?.addEventListener('click', saveToAssetBitacora);
  document.getElementById('btnTransferInformeOm')?.addEventListener('click', transferToInformeOm);
  document.getElementById('btnExportPdfTop')?.addEventListener('click', exportSpectralPdf);
  document.getElementById('btnExportPdfBottom')?.addEventListener('click', exportSpectralPdf);
}

// ============================================================================
// SINCRONIZACIÓN FIREBASE Y ARRANQUE
// ============================================================================

// Espera a que Firebase Auth restaure el token real (auth.js puede emitir
// moncon-auth-ready desde la caché de sesión antes de que exista auth.currentUser,
// y una lectura sin token termina en permission_denied y cancela el listener).
function waitForFirebaseUser(timeoutMs = 15000) {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  return new Promise((resolve) => {
    let done = false;
    const finish = (user) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { unsub(); } catch (e) {}
      resolve(user || null);
    };
    const timer = setTimeout(() => finish(auth.currentUser), timeoutMs);
    const unsub = onAuthStateChanged(auth, (user) => { if (user) finish(user); });
  });
}

async function startFirebaseSync() {
  if (firebaseStarted) return;
  firebaseStarted = true;

  setSyncBadge('loading', 'Conectando con Firebase…');
  const user = await waitForFirebaseUser();
  if (!user) {
    firebaseStarted = false; // permite reintentar en el próximo moncon-auth-ready
    setSyncBadge('error', 'Sesión Firebase no confirmada');
    loadLocalApiKeyNow();
    return;
  }

  // La API Key se carga en paralelo y nunca bloquea la carga de activos.
  loadGeminiApiKey().catch((err) => {
    console.warn('Fallo cargando API Key Gemini:', err);
    loadLocalApiKeyNow();
  });

  onValue(ref(db, PATH_ACTIVOS), (snap) => {
    const raw = snap.val() || {};
    const next = {};
    Object.entries(raw).forEach(([mhKey, val]) => {
      const mh = String(mhKey || '').trim().toUpperCase();
      if (!MH_REGEX.test(mh)) return;
      next[mh] = val || {};
    });
    activosMap = next;
    populateMhDatalist();
    onMhChanged();

    setSyncBadge('ok', `Firebase Conectado · ${Object.keys(next).length} MH`);
  }, (err) => {
    firebaseStarted = false;
    setSyncBadge('error', `Error leyendo ${PATH_ACTIVOS}`);
    notify(`Error al leer ${PATH_ACTIVOS}: ${err.message}`, 'error');
  });
}

function initModule() {
  const plantaBadge = document.getElementById('plantaBadge');
  if (plantaBadge && CONFIG_PLANTA.identidad && CONFIG_PLANTA.identidad.planta) {
    plantaBadge.textContent = CONFIG_PLANTA.identidad.planta;
  }

  // Preseleccionar MH si vino por ?mh=MH2401
  const paramMh = new URLSearchParams(location.search).get('mh');
  if (paramMh && MH_REGEX.test(paramMh.trim().toUpperCase())) {
    const mhInput = document.getElementById('mhInput');
    if (mhInput) mhInput.value = paramMh.trim().toUpperCase();
  }

  updateRpmFrequencyDisplay();
}

// UI y modal operativos de inmediato (sin esperar a Firebase ni a auth.js).
let uiBooted = false;
function bootUi() {
  if (uiBooted) return;
  uiBooted = true;
  initModule();
  bindEvents();
  loadLocalApiKeyNow();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootUi, { once: true });
} else {
  bootUi();
}

// auth.js suele emitir moncon-auth-ready (desde la caché de sesión) ANTES de que este
// módulo termine de cargar sus imports; por eso el evento se perdía y la página quedaba
// en "Conectando con Firebase…". Si la sesión ya está activa, arrancamos ahora mismo.
document.addEventListener('moncon-auth-ready', () => {
  bootUi();
  startFirebaseSync();
});
if (window.MonconAuth && window.MonconAuth.user) {
  startFirebaseSync();
}
