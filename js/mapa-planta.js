// ============================================================================
// MAPA INTERACTIVO MULTI-NIVEL Y ESTADÍSTICAS DE CRITICIDAD (MONCON Suite)
// ----------------------------------------------------------------------------
// Motor híbrido Leaflet.js:
//   - Nivel 0 (Suelo / Exterior): Satélite Esri World Imagery centrado en
//     [-28.29083, -70.81222] (zoom 17).
//   - Niveles interiores / subterráneos (-2, -1, +1, +2, +3): L.CRS.Simple con
//     grilla esquemática técnica o imagen de plano cargable por piso.
// Conectado en tiempo real a Firebase RTDB:
//   - activos_criticos/{MH}  (lectura completa; escritura no destructiva en
//     activos_criticos/{MH}/ubicacion y criticidad opcional)
//   - historial_informes     (solo lectura, respaldo de criticidad y expediente)
//   - moncon_hallazgos_v4    (solo lectura, respaldo de criticidad y expediente)
// ============================================================================

import { db, ref, onValue, update } from './firebase-config.js';
import { CONFIG_PLANTA, resolverAreaRealEquipo } from './config-planta.js?v=2026-12-06h';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-06n';

const PATH_ACTIVOS = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.activosCriticos) || 'activos_criticos';
const PATH_HISTORIAL = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.historialInformes) || 'historial_informes';
const PATH_HALLAZGOS = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.hallazgos) || 'moncon_hallazgos_v4';
const PATH_DYNAMOX = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.sensoresDynamox) || 'moncon_sensores_dynamox_v1';

const MH_REGEX = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.reglaMh && CONFIG_PLANTA.firebase.reglaMh.expresion) || /^MH\d{3,6}[A-Z]?$/;
const AREA_BY_EQUIPMENT = CONFIG_PLANTA.areaPorEquipo || {};
const ALIAS_CRIT = CONFIG_PLANTA.aliasCriticidad || {};

const MAP_CFG = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.mapaPlanta) || {};
const DEFAULT_PLANT_CENTER = [-28.29083, -70.81222];
const PLANT_CENTER = (
  Array.isArray(MAP_CFG.centro) &&
  MAP_CFG.centro.length === 2 &&
  Number.isFinite(Number(MAP_CFG.centro[0])) &&
  Number.isFinite(Number(MAP_CFG.centro[1]))
) ? [Number(MAP_CFG.centro[0]), Number(MAP_CFG.centro[1])] : DEFAULT_PLANT_CENTER;
const INITIAL_ZOOM = Number(MAP_CFG.zoomInicial) || 17;
const MAX_ZOOM = Number(MAP_CFG.zoomMax) || 20;
const SCHEMATIC_BOUNDS = Array.isArray(MAP_CFG.esquematicoBounds) ? MAP_CFG.esquematicoBounds : [[0, 0], [1000, 1400]];

const ESRI_SATELLITE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_ATTRIBUTION = 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics';
const OSM_FALLBACK_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ESRI_TIMEOUT_MS = 6500;
const ESRI_ERROR_THRESHOLD = 4;

const LEVELS = Array.isArray(MAP_CFG.niveles) && MAP_CFG.niveles.length
  ? MAP_CFG.niveles
  : [
      { id: 3, codigo: '+3', etiqueta: 'Nivel +3', descripcion: 'Altura superior / Torres', tipo: 'esquematico', grupo: 'altura' },
      { id: 2, codigo: '+2', etiqueta: 'Nivel +2', descripcion: 'Plataformas superiores', tipo: 'esquematico', grupo: 'altura' },
      { id: 1, codigo: '+1', etiqueta: 'Nivel +1', descripcion: 'Primer nivel elevado', tipo: 'esquematico', grupo: 'altura' },
      { id: 0, codigo: '0', etiqueta: '0 Suelo', descripcion: 'Nivel Suelo / Exterior (Satélite)', tipo: 'satelital', grupo: 'suelo' },
      { id: -1, codigo: '-1', etiqueta: 'Nivel -1', descripcion: 'Subterráneo / Túneles N1', tipo: 'esquematico', grupo: 'subterraneo' },
      { id: -2, codigo: '-2', etiqueta: 'Nivel -2', descripcion: 'Subterráneo profundo / Fosos', tipo: 'esquematico', grupo: 'subterraneo' }
    ];

const FLOORPLAN_STORAGE_PREFIX = 'moncon_floorplan_v1_';

const CRIT_META = {
  CRITICO: {
    key: 'CRITICO',
    label: 'CRÍTICO',
    pinClass: 'mh-pin--critico',
    chipClass: 'mp-chip--crit',
    order: 0,
    color: '#DC2626',
    colorDark: '#EF4444'
  },
  ALERTA: {
    key: 'ALERTA',
    label: 'ALERTA',
    pinClass: 'mh-pin--alerta',
    chipClass: 'mp-chip--warn',
    order: 1,
    color: '#D97706',
    colorDark: '#F59E0B'
  },
  NORMAL: {
    key: 'NORMAL',
    label: 'NORMAL',
    pinClass: 'mh-pin--normal',
    chipClass: 'mp-chip--ok',
    order: 2,
    color: '#059669',
    colorDark: '#10B981'
  },
  DETENIDO: {
    key: 'DETENIDO',
    label: 'DETENIDO / SIN DATOS',
    pinClass: 'mh-pin--detenido',
    chipClass: 'mp-chip--neutral',
    order: 3,
    color: '#64748B',
    colorDark: '#94A3B8'
  }
};

// Estado global del módulo
let rawActivos = {};
let rawHistorial = {};
let rawHallazgos = {};
let dynamoxByMh = {};
let assetsList = [];
let assetsByMh = {};

let activeLevel = 0;
let selectedMh = '';
let placeMode = false;
let filterArea = 'ALL';
let filterCrit = 'ALL';
let filterDynamox = 'ALL';

let mapInstance = null;
let currentMapMode = null; // 'satelital' | 'esquematico'
let activeBaseProvider = 'esri'; // 'esri' | 'osm'
let baseTileLayer = null;
let osmFallbackLayer = null;
let tileFallbackTimer = null;
let markersLayer = null;
let schematicOverlay = null;
let markersByMh = new Map();
let mapResizeObserver = null;

let chartAreaRanking = null;
let chartVerticalLevels = null;
let firebaseStarted = false;
let moduleInitialized = false;

// ============================================================================
// UTILIDADES
// ============================================================================

function uiScale() {
  return document.documentElement.classList.contains('tv-mode') ? 1.6 : 1;
}

function isDarkTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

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
      window.MonconAudit.log('mapa-planta', accion, entidad, detalle);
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

function formatDateBusiness(raw) {
  if (!raw) return '—';
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-');
    return `${d}-${m}-${y.slice(-2)}`;
  }
  const num = Number(raw);
  if (Number.isFinite(num) && num > 1000000000) {
    const dt = new Date(num);
    if (!Number.isNaN(dt.getTime())) {
      const dd = String(dt.getDate()).padStart(2, '0');
      const mm = String(dt.getMonth() + 1).padStart(2, '0');
      const yy = String(dt.getFullYear()).slice(-2);
      return `${dd}-${mm}-${yy}`;
    }
  }
  return s;
}

function getLevelInfo(levelId) {
  const num = Number(levelId);
  return LEVELS.find((l) => l.id === num) || LEVELS.find((l) => l.id === 0);
}

function normalizeLevel(rawLevel) {
  const n = Number(rawLevel);
  if (Number.isInteger(n) && LEVELS.some((l) => l.id === n)) return n;
  return 0;
}

function normalizeCriticidadToken(raw) {
  if (raw === null || raw === undefined) return null;
  const clean = String(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');

  if (!clean) return null;
  if (clean === 'CRITICO' || clean === 'CRITICA' || clean === 'ROJO' || clean === 'ALARMA' || clean === 'EMERGENCIA' || clean === 'D' || clean === 'ZONA_D') return 'CRITICO';
  if (clean === 'ALERTA' || clean === 'AMBAR' || clean === 'AMARILLO' || clean === 'ADVERTENCIA' || clean === 'ALTA' || clean === 'MEDIA' || clean === 'C' || clean === 'ZONA_C') return 'ALERTA';
  if (clean === 'NORMAL' || clean === 'VERDE' || clean === 'OK' || clean === 'BUENO' || clean === 'OPTIMO' || clean === 'A' || clean === 'B') return 'NORMAL';
  if (clean === 'DETENIDO' || clean === 'SIN_DATOS' || clean === 'SIN_DATO' || clean === 'NO_MEDIDO' || clean === 'FUERA_DE_SERVICIO' || clean === 'FUERA_DE_LINEA' || clean === 'STAND_BY' || clean === 'GRIS') return 'DETENIDO';

  const alias = ALIAS_CRIT[clean];
  if (alias && CRIT_META[alias]) return alias;
  return null;
}

function normalizeBitacora(rawBitacora) {
  if (!rawBitacora || typeof rawBitacora !== 'object') return [];
  const list = Array.isArray(rawBitacora)
    ? rawBitacora.filter((item) => item && typeof item === 'object')
    : Object.entries(rawBitacora)
        .filter(([, v]) => v && typeof v === 'object')
        .map(([k, v]) => ({ _key: k, ...v }));
  return list.sort((a, b) => {
    const fa = String((a && a.fecha) || '');
    const fb = String((b && b.fecha) || '');
    if (fa !== fb) return fb.localeCompare(fa);
    return Number((b && b.timestamp) || 0) - Number((a && a.timestamp) || 0);
  });
}

function normalizeComponents(rawComps) {
  if (!rawComps || typeof rawComps !== 'object') return [];
  const list = Array.isArray(rawComps) ? rawComps : Object.values(rawComps);
  return list
    .filter((c) => c && typeof c === 'object')
    .map((c, idx) => ({
      id: String(c.id || `comp_${idx + 1}`),
      nombre: String(c.nombre || `Componente ${idx + 1}`).trim(),
      tipo: String(c.tipo || 'vibracion').trim(),
      unidad: String(c.unidad || '').trim(),
      umbralAlerta: c.umbralAlerta,
      umbralCritico: c.umbralCritico,
      criticidad: normalizeCriticidadToken(c.criticidad || c.estado),
      ultimoCambio: c.ultimoCambio && typeof c.ultimoCambio === 'object' ? c.ultimoCambio : null
    }));
}

function resolveAssetCriticality(mh, raw, componentes) {
  // 1. Campo directo asignado en activos_criticos/{MH}
  const directCandidates = [
    raw && raw.criticidad,
    raw && raw.criticidadActual,
    raw && raw.criticidadGlobal,
    raw && raw.estado,
    raw && raw.status,
    raw && raw.nivelCriticidad
  ];
  for (const cand of directCandidates) {
    const norm = normalizeCriticidadToken(cand);
    if (norm) return { criticidad: norm, fuente: 'activos_criticos' };
  }

  // 2. Peor criticidad declarada en componentes
  let worstComp = null;
  componentes.forEach((c) => {
    if (!c.criticidad) return;
    if (!worstComp || CRIT_META[c.criticidad].order < CRIT_META[worstComp].order) {
      worstComp = c.criticidad;
    }
  });
  if (worstComp) return { criticidad: worstComp, fuente: 'componentes' };

  // 3. Último informe en historial_informes
  const reports = Object.values(rawHistorial || {})
    .filter((r) => r && String(r.mh || '').trim().toUpperCase() === mh)
    .sort((a, b) => {
      const fa = String(a.fechaInspeccion || '');
      const fb = String(b.fechaInspeccion || '');
      if (fa !== fb) return fb.localeCompare(fa);
      return Number(b.timestamp || 0) - Number(a.timestamp || 0);
    });
  if (reports.length) {
    const fromHist = normalizeCriticidadToken(reports[0].criticidadGlobal);
    if (fromHist) return { criticidad: fromHist, fuente: 'historial_informes' };
  }

  // 4. Hallazgos activos en moncon_hallazgos_v4
  const activeFindings = Object.values(rawHallazgos || {}).filter((h) => {
    if (!h) return false;
    const eq = String(h.equipo || '').trim().toUpperCase();
    if (eq !== mh) return false;
    const st = String(h.estado || '').trim().toUpperCase();
    return st !== 'RESUELTO' && st !== 'CERRADO';
  });
  if (activeFindings.length) {
    let worstFinding = null;
    activeFindings.forEach((f) => {
      const norm = normalizeCriticidadToken(f.severidad || f.criticidad);
      if (norm && (!worstFinding || CRIT_META[norm].order < CRIT_META[worstFinding].order)) {
        worstFinding = norm;
      }
    });
    if (worstFinding) return { criticidad: worstFinding, fuente: 'hallazgos' };
  }

  // 5. Fallback sin datos / detenido
  return { criticidad: 'DETENIDO', fuente: 'sin_datos' };
}

function parseCoordNumber(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return null;
  const str = String(val).trim().replace(',', '.');
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function isValidGeoLatLng(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

function hasValidCoords(ubicacion) {
  if (!ubicacion || typeof ubicacion !== 'object') return false;
  const lvl = normalizeLevel(ubicacion.nivel);
  if (lvl === 0) {
    return isValidGeoLatLng(ubicacion.lat, ubicacion.lng);
  }
  return Number.isFinite(ubicacion.x) && Number.isFinite(ubicacion.y);
}

function rebuildAssetsModel() {
  const nextList = [];
  const nextMap = {};
  const sourceObj = (rawActivos && typeof rawActivos === 'object') ? rawActivos : {};

  Object.entries(sourceObj).forEach(([rawKey, rawVal]) => {
    try {
      if (!rawVal || typeof rawVal !== 'object') return;
      const mh = String(rawKey || rawVal.mh || '').trim().toUpperCase();
      if (!MH_REGEX.test(mh)) return;

      const componentes = normalizeComponents(rawVal.componentes);
      const bitacora = normalizeBitacora(rawVal.bitacora);
      const area = typeof resolverAreaRealEquipo === 'function'
        ? resolverAreaRealEquipo(mh, rawVal.area, sourceObj)
        : String(rawVal.area || AREA_BY_EQUIPMENT[mh] || CONFIG_PLANTA.areaPorDefecto || 'PLANTA').trim();
      const descripcion = String(rawVal.descripcion || rawVal.nombre || '').trim();

      const rawUb = (rawVal.ubicacion && typeof rawVal.ubicacion === 'object') ? rawVal.ubicacion : null;
      const nivel = normalizeLevel(rawUb ? rawUb.nivel : (rawVal.nivel ?? 0));
      const lat = parseCoordNumber(rawUb ? rawUb.lat : rawVal.lat);
      const lng = parseCoordNumber(rawUb ? (rawUb.lng ?? rawUb.lon) : (rawVal.lng ?? rawVal.lon));
      const x = parseCoordNumber(rawUb ? rawUb.x : rawVal.x);
      const y = parseCoordNumber(rawUb ? rawUb.y : rawVal.y);
      const ubicacion = { nivel, lat, lng, x, y };

      const critInfo = resolveAssetCriticality(mh, rawVal, componentes);
      const safeCrit = (critInfo && CRIT_META[critInfo.criticidad]) ? critInfo.criticidad : 'DETENIDO';

      const asset = {
        mh,
        area,
        descripcion,
        componentes,
        bitacora,
        ubicacion,
        geolocalizado: hasValidCoords(ubicacion),
        criticidad: safeCrit,
        criticidadFuente: (critInfo && critInfo.fuente) || 'sin_datos',
        updatedAt: Number(rawVal.updatedAt || 0)
      };

      nextList.push(asset);
      nextMap[mh] = asset;
    } catch (assetErr) {
      console.warn(`Activo omitido por estructura incompleta (${rawKey}):`, assetErr);
    }
  });

  nextList.sort((a, b) => {
    const oa = (CRIT_META[a.criticidad] || CRIT_META.DETENIDO).order;
    const ob = (CRIT_META[b.criticidad] || CRIT_META.DETENIDO).order;
    if (oa !== ob) return oa - ob;
    return a.mh.localeCompare(b.mh);
  });

  assetsList = nextList;
  assetsByMh = nextMap;
}

// ============================================================================
// MOTOR HÍBRIDO LEAFLET (NIVEL 0 SATELITAL / NIVELES != 0 CRS.SIMPLE)
// ============================================================================

function buildSchematicSvgDataUrl(levelInfo) {
  const [minPt, maxPt] = SCHEMATIC_BOUNDS;
  const H = maxPt[0] - minPt[0];
  const W = maxPt[1] - minPt[1];
  const dark = isDarkTheme();
  const bg = dark ? '#0B1220' : '#0F172A';
  const gridMajor = 'rgba(56, 189, 248, 0.22)';
  const gridMinor = 'rgba(148, 163, 184, 0.10)';
  const textCol = '#94A3B8';

  let lines = '';
  for (let x = 0; x <= W; x += 100) {
    const major = x % 200 === 0;
    lines += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${major ? gridMajor : gridMinor}" stroke-width="${major ? 1.5 : 1}"/>`;
    if (major && x > 0 && x < W) {
      lines += `<text x="${x + 6}" y="${H - 12}" fill="${textCol}" font-family="monospace" font-size="14">X=${x}</text>`;
    }
  }
  for (let y = 0; y <= H; y += 100) {
    const major = y % 200 === 0;
    const svgY = H - y;
    lines += `<line x1="0" y1="${svgY}" x2="${W}" y2="${svgY}" stroke="${major ? gridMajor : gridMinor}" stroke-width="${major ? 1.5 : 1}"/>`;
    if (major && y > 0 && y < H) {
      lines += `<text x="12" y="${svgY - 6}" fill="${textCol}" font-family="monospace" font-size="14">Y=${y}</text>`;
    }
  }

  const label = `${levelInfo.etiqueta.toUpperCase()} — ${levelInfo.descripcion.toUpperCase()}`;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
      <rect width="${W}" height="${H}" fill="${bg}"/>
      ${lines}
      <rect x="24" y="24" width="${W - 48}" height="${H - 48}" fill="none" stroke="rgba(56,189,248,0.45)" stroke-width="2" stroke-dasharray="10 8"/>
      <text x="${W / 2}" y="68" text-anchor="middle" fill="#38BDF8" font-family="sans-serif" font-weight="800" font-size="24" letter-spacing="2">${escapeHtml(label)}</text>
      <text x="${W / 2}" y="96" text-anchor="middle" fill="#94A3B8" font-family="sans-serif" font-size="15">PLANO ESQUEMÁTICO CRS.SIMPLE (0–${W} × 0–${H}) · CARGA UNA IMAGEN DE PLANO SI DESEAS SUPERPONER LAYOUT</text>
    </svg>
  `.trim();

  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function getSavedFloorPlan(levelId) {
  try {
    return localStorage.getItem(`${FLOORPLAN_STORAGE_PREFIX}${levelId}`) || null;
  } catch (e) {
    return null;
  }
}

function saveFloorPlan(levelId, dataUrl) {
  try {
    if (!dataUrl) localStorage.removeItem(`${FLOORPLAN_STORAGE_PREFIX}${levelId}`);
    else localStorage.setItem(`${FLOORPLAN_STORAGE_PREFIX}${levelId}`, dataUrl);
    return true;
  } catch (e) {
    notify('La imagen del plano es demasiado grande para guardarse localmente. Usa una imagen más liviana (< 2 MB).', 'warning');
    return false;
  }
}

function clearTileFallbackTimer() {
  if (tileFallbackTimer) {
    clearTimeout(tileFallbackTimer);
    tileFallbackTimer = null;
  }
}

function ensureMapContainerDimensions(mapEl) {
  if (!mapEl) return;
  if (!mapEl.style.minHeight) mapEl.style.minHeight = '560px';
  if (!mapEl.style.width) mapEl.style.width = '100%';
}

function scheduleMapInvalidate({ recenterSchematic = false } = {}) {
  if (!mapInstance) return;
  const runInvalidate = () => {
    if (!mapInstance || !mapInstance._container) return;
    try {
      mapInstance.invalidateSize({ pan: false, debounceMoveend: true });
      if (recenterSchematic && currentMapMode === 'esquematico') {
        mapInstance.fitBounds(SCHEMATIC_BOUNDS, { animate: false });
      }
    } catch (e) {
      console.warn('No se pudo recalcular tamaño de Leaflet:', e);
    }
  };

  requestAnimationFrame(() => {
    runInvalidate();
    setTimeout(runInvalidate, 140);
    setTimeout(runInvalidate, 420);
  });
}

function destroyMapInstanceSafely() {
  clearTileFallbackTimer();
  if (mapInstance) {
    try {
      mapInstance.off();
      mapInstance.stop();
      mapInstance.remove();
    } catch (e) {
      console.warn('Limpieza preventiva de instancia Leaflet:', e);
    }
  }
  const mapEl = document.getElementById('plantMap');
  if (mapEl) {
    // Asegura que no queden nodos residuales ni _leaflet_id huérfano antes de re-instanciar
    if (mapEl._leaflet_id) {
      try { delete mapEl._leaflet_id; } catch (e) { mapEl._leaflet_id = null; }
    }
    mapEl.innerHTML = '';
    mapEl.classList.remove('leaflet-container', 'leaflet-touch', 'leaflet-fade-anim', 'leaflet-grab', 'leaflet-touch-drag', 'leaflet-touch-zoom');
  }
  mapInstance = null;
  currentMapMode = null;
  baseTileLayer = null;
  osmFallbackLayer = null;
  markersLayer = null;
  schematicOverlay = null;
  markersByMh.clear();
}

function activateOsmFallback(reason = '') {
  if (!mapInstance || currentMapMode !== 'satelital' || activeBaseProvider === 'osm') return;
  clearTileFallbackTimer();
  activeBaseProvider = 'osm';

  try {
    if (baseTileLayer && mapInstance.hasLayer(baseTileLayer)) {
      mapInstance.removeLayer(baseTileLayer);
    }
  } catch (e) {}

  osmFallbackLayer = L.tileLayer(OSM_FALLBACK_URL, {
    attribution: OSM_ATTRIBUTION,
    maxZoom: MAX_ZOOM,
    maxNativeZoom: 19,
    crossOrigin: true
  }).addTo(mapInstance);
  osmFallbackLayer.bringToBack();

  updateMapHeaderControls(getLevelInfo(activeLevel));
  scheduleMapInvalidate();

  if (reason) {
    console.warn(`Fallback a OpenStreetMap activado (${reason}).`);
    notify('Vista satelital Esri no disponible o lenta; se activó mapa base OpenStreetMap automáticamente.', 'info', 'Mapa Base');
  }
}

function attachSatelliteLayersWithFallback(targetMap) {
  clearTileFallbackTimer();
  activeBaseProvider = 'esri';
  let loadedTiles = 0;
  let tileErrors = 0;

  baseTileLayer = L.tileLayer(ESRI_SATELLITE_URL, {
    attribution: ESRI_ATTRIBUTION,
    maxZoom: MAX_ZOOM,
    maxNativeZoom: 19,
    crossOrigin: true
  });

  baseTileLayer.on('tileload', () => {
    loadedTiles += 1;
    if (loadedTiles >= 1) {
      clearTileFallbackTimer();
    }
  });

  baseTileLayer.on('tileerror', () => {
    tileErrors += 1;
    if (loadedTiles === 0 && tileErrors >= ESRI_ERROR_THRESHOLD) {
      activateOsmFallback('error de carga en teselas Esri');
    }
  });

  baseTileLayer.addTo(targetMap);

  tileFallbackTimer = setTimeout(() => {
    if (loadedTiles === 0 && mapInstance === targetMap && currentMapMode === 'satelital') {
      activateOsmFallback('tiempo de espera agotado en Esri World Imagery');
    }
  }, ESRI_TIMEOUT_MS);
}

function setupMapResizeObserver() {
  if (mapResizeObserver || typeof ResizeObserver === 'undefined') return;
  const mapEl = document.getElementById('plantMap');
  if (!mapEl) return;

  mapResizeObserver = new ResizeObserver((entries) => {
    if (!mapInstance) return;
    for (const entry of entries) {
      const { width, height } = entry.contentRect || {};
      if (width > 0 && height > 0) {
        try {
          mapInstance.invalidateSize({ pan: false, debounceMoveend: true });
        } catch (e) {}
      }
    }
  });
  mapResizeObserver.observe(mapEl);
}

function initOrSwitchMap(levelId) {
  const levelInfo = getLevelInfo(levelId);
  const desiredMode = levelInfo.tipo === 'satelital' ? 'satelital' : 'esquematico';
  const mapEl = document.getElementById('plantMap');
  if (!mapEl || typeof L === 'undefined') return;

  ensureMapContainerDimensions(mapEl);

  if (mapInstance && currentMapMode !== desiredMode) {
    destroyMapInstanceSafely();
  }

  if (!mapInstance) {
    // Limpieza defensiva si existiera un _leaflet_id previo en el contenedor
    if (mapEl._leaflet_id) {
      destroyMapInstanceSafely();
    }

    if (desiredMode === 'satelital') {
      mapEl.classList.remove('is-schematic');
      mapInstance = L.map(mapEl, {
        center: PLANT_CENTER,
        zoom: INITIAL_ZOOM,
        maxZoom: MAX_ZOOM,
        zoomControl: true,
        preferCanvas: false
      });

      mapInstance.setView(PLANT_CENTER, INITIAL_ZOOM, { animate: false });
      attachSatelliteLayersWithFallback(mapInstance);
    } else {
      mapEl.classList.add('is-schematic');
      mapInstance = L.map(mapEl, {
        crs: L.CRS.Simple,
        minZoom: -2,
        maxZoom: 3,
        zoomSnap: 0.25,
        zoomControl: true
      });
      mapInstance.fitBounds(SCHEMATIC_BOUNDS, { animate: false });
    }

    currentMapMode = desiredMode;
    markersLayer = L.layerGroup().addTo(mapInstance);

    mapInstance.on('mousemove', (ev) => {
      const coordsEl = document.getElementById('mapCursorCoords');
      if (!coordsEl || !ev || !ev.latlng) return;
      if (currentMapMode === 'satelital') {
        coordsEl.textContent = `Lat ${ev.latlng.lat.toFixed(5)} · Lng ${ev.latlng.lng.toFixed(5)}`;
      } else {
        const activeInfo = getLevelInfo(activeLevel);
        coordsEl.textContent = `Nivel ${activeInfo.codigo} · X ${Math.round(ev.latlng.lng)} · Y ${Math.round(ev.latlng.lat)}`;
      }
    });

    mapInstance.on('click', handleMapClick);
    setupMapResizeObserver();
  }

  // Actualizar plano de fondo para niveles esquemáticos
  if (desiredMode === 'esquematico') {
    if (schematicOverlay) {
      try { mapInstance.removeLayer(schematicOverlay); } catch (e) {}
      schematicOverlay = null;
    }
    const savedImg = getSavedFloorPlan(levelInfo.id);
    const imgSrc = savedImg || buildSchematicSvgDataUrl(levelInfo);
    schematicOverlay = L.imageOverlay(imgSrc, SCHEMATIC_BOUNDS).addTo(mapInstance);
    schematicOverlay.bringToBack();
    mapInstance.fitBounds(SCHEMATIC_BOUNDS, { animate: false });

    const btnClear = document.getElementById('btnClearFloorPlan');
    if (btnClear) btnClear.classList.toggle('hidden', !savedImg);
  }

  updateMapHeaderControls(levelInfo);
  scheduleMapInvalidate({ recenterSchematic: desiredMode === 'esquematico' });
}

function updateMapHeaderControls(levelInfo) {
  const modeBadge = document.getElementById('mapModeBadge');
  const activeTag = document.getElementById('activeLevelTag');
  const schematicCtrls = document.getElementById('schematicControls');
  const coordsEl = document.getElementById('mapCursorCoords');

  if (activeTag) activeTag.textContent = `N${levelInfo.codigo}`;
  if (modeBadge) {
    if (levelInfo.tipo === 'satelital') {
      const providerLabel = activeBaseProvider === 'osm'
        ? 'OpenStreetMap (Fallback activo)'
        : 'Satelital Esri World Imagery';
      const providerIcon = activeBaseProvider === 'osm' ? 'fa-map' : 'fa-satellite';
      modeBadge.innerHTML = `<i class="fa-solid ${providerIcon} mr-1"></i>${escapeHtml(levelInfo.etiqueta)} · ${providerLabel}`;
    } else {
      modeBadge.innerHTML = `<i class="fa-solid fa-drafting-compass mr-1"></i>${escapeHtml(levelInfo.etiqueta)} · Plano Esquemático (${escapeHtml(levelInfo.descripcion)})`;
    }
  }
  if (schematicCtrls) {
    schematicCtrls.classList.toggle('hidden', levelInfo.tipo === 'satelital');
  }
  if (coordsEl && levelInfo.tipo === 'satelital') {
    coordsEl.textContent = `Lat ${PLANT_CENTER[0].toFixed(5)} · Lng ${PLANT_CENTER[1].toFixed(5)}`;
  }
}

function centerMapView() {
  if (!mapInstance) return;
  try { mapInstance.invalidateSize({ pan: false }); } catch (e) {}
  if (currentMapMode === 'satelital') {
    mapInstance.setView(PLANT_CENTER, INITIAL_ZOOM, { animate: true });
  } else {
    mapInstance.fitBounds(SCHEMATIC_BOUNDS, { animate: true });
  }
}

function setActiveLevel(levelId, { syncPlaceSelect = true } = {}) {
  activeLevel = normalizeLevel(levelId);
  initOrSwitchMap(activeLevel);

  if (syncPlaceSelect) {
    const placeLvl = document.getElementById('placeLevelSelect');
    if (placeLvl) placeLvl.value = String(activeLevel);
  }

  renderVerticalLevelRail();
  renderMarkers();
  scheduleMapInvalidate({ recenterSchematic: activeLevel !== 0 });
}

// ============================================================================
// RENDERIZADO DE MARCADORES DINÁMICOS (L.divIcon)
// ============================================================================

function buildDynamoxIndex(raw) {
  const index = {};
  const today = new Date();
  const todayMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

  Object.entries(raw || {}).forEach(([key, val]) => {
    if (key.startsWith('_') || !val || typeof val !== 'object') return;
    const mh = String(val.tagEquipo || '').trim().toUpperCase();
    if (!MH_REGEX.test(mh)) return;
    if (!index[mh]) {
      index[mh] = { total: 0, online: 0, manual: 0, lowBat: 0, stale: 0, minBat: null, gateways: new Set() };
    }
    const entry = index[mh];
    entry.total += 1;
    if (val.estadoConexion === 'EN_LINEA') entry.online += 1;
    else entry.manual += 1;

    const bat = val.nivelBateria != null && Number.isFinite(Number(val.nivelBateria)) ? Number(val.nivelBateria) : null;
    if (bat === null || bat <= 50) entry.lowBat += 1;
    if (bat !== null && (entry.minBat === null || bat < entry.minBat)) entry.minBat = bat;

    const f = String(val.fechaUltimaDescarga || '').trim();
    let isStale = true;
    if (/^\d{4}-\d{2}-\d{2}$/.test(f)) {
      const [y, m, d] = f.split('-').map(Number);
      const diff = Math.round((todayMs - new Date(y, m - 1, d).getTime()) / 86400000);
      isStale = diff > 15;
    }
    if (isStale) entry.stale += 1;

    const gw = String(val.gatewayAsociado || '').trim();
    if (gw && gw !== 'N/A') entry.gateways.add(gw);
  });

  Object.values(index).forEach((entry) => {
    entry.gateways = Array.from(entry.gateways);
  });
  return index;
}

function getFilteredAssets() {
  return assetsList.filter((a) => {
    if (filterArea !== 'ALL' && a.area !== filterArea) return false;
    if (filterCrit !== 'ALL' && a.criticidad !== filterCrit) return false;
    if (filterDynamox !== 'ALL') {
      const dx = dynamoxByMh[a.mh];
      if (!dx || !dx.total) return false;
      if (filterDynamox === 'ONLINE' && dx.online < dx.total) return false;
      if (filterDynamox === 'MANUAL' && dx.manual === 0) return false;
      if (filterDynamox === 'ALERT' && dx.lowBat === 0 && dx.stale === 0) return false;
    }
    return true;
  });
}

function createPinIcon(asset, isSelected) {
  const meta = CRIT_META[asset.criticidad] || CRIT_META.DETENIDO;
  const dx = dynamoxByMh[asset.mh];
  const dxBadge = dx && dx.total
    ? `<span style="margin-left:3px;font-size:9px;opacity:.9" title="Sensores Dynamox: ${dx.total} (${dx.online} En Línea · ${dx.manual} Manual)">📡${dx.total}</span>`
    : '';
  const dxTitle = dx && dx.total ? ` · Dynamox: ${dx.total} (${dx.online} GW / ${dx.manual} Manual)` : '';
  const html = `
    <div class="mh-pin ${meta.pinClass} ${isSelected ? 'is-selected' : ''}" title="${escapeHtml(asset.mh)} · ${escapeHtml(asset.area)} · ${escapeHtml(meta.label)}${escapeHtml(dxTitle)}">
      <span class="mh-pin__dot"></span>
      <span>${escapeHtml(asset.mh)}</span>${dxBadge}
    </div>
  `;
  return L.divIcon({
    className: 'mh-marker-wrap',
    html,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
}

function renderMarkers() {
  if (!mapInstance || !markersLayer) return;
  markersLayer.clearLayers();
  markersByMh.clear();

  const filtered = getFilteredAssets();
  const onThisLevel = filtered.filter((a) => a.geolocalizado && a.ubicacion.nivel === activeLevel);

  onThisLevel.forEach((asset) => {
    if (!asset || !asset.ubicacion) return;
    const coords = activeLevel === 0
      ? [asset.ubicacion.lat, asset.ubicacion.lng]
      : [asset.ubicacion.y, asset.ubicacion.x];

    if (!Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) return;

    const isSelected = asset.mh === selectedMh;
    const zOffset = asset.criticidad === 'CRITICO' ? 500 : asset.criticidad === 'ALERTA' ? 300 : 100;

    const marker = L.marker(coords, {
      icon: createPinIcon(asset, isSelected),
      zIndexOffset: isSelected ? 1000 : zOffset
    });

    marker.on('click', (ev) => {
      if (placeMode) return;
      L.DomEvent.stopPropagation(ev);
      selectMh(asset.mh, { panToPin: false });
    });

    marker.addTo(markersLayer);
    markersByMh.set(asset.mh, marker);
  });

  const levelCountEl = document.getElementById('mapLevelCountBadge');
  if (levelCountEl) {
    levelCountEl.textContent = `${onThisLevel.length} pin${onThisLevel.length === 1 ? '' : 'es'} en este nivel`;
  }

  const filterBadge = document.getElementById('filterSummaryBadge');
  if (filterBadge) {
    const geolocVisible = filtered.filter((a) => a.geolocalizado).length;
    filterBadge.textContent = `${filtered.length} activos (${geolocVisible} en mapa)`;
  }
}

// ============================================================================
// MODO UBICAR / EDITAR COORDENADAS EN 1 CLIC (NO DESTRUCTIVO)
// ============================================================================

function togglePlaceMode(forceState) {
  if (!canWrite()) {
    notify('Tu rol es de solo lectura. Solo administradores o analistas pueden editar ubicaciones.', 'warning');
    return;
  }
  placeMode = typeof forceState === 'boolean' ? forceState : !placeMode;

  const bar = document.getElementById('placeModeBar');
  const mapEl = document.getElementById('plantMap');
  const btnLabel = document.getElementById('btnTogglePlaceLabel');

  if (bar) bar.classList.toggle('hidden', !placeMode);
  if (mapEl) mapEl.classList.toggle('is-placing', placeMode);
  if (btnLabel) btnLabel.textContent = placeMode ? 'Salir Modo Ubicar' : 'Ubicar / Editar Coordenadas';

  if (placeMode) {
    populatePlaceMhSelect();
    if (selectedMh) {
      const sel = document.getElementById('placeMhSelect');
      if (sel && Array.from(sel.options).some((o) => o.value === selectedMh)) {
        sel.value = selectedMh;
      }
    }
    const lvlSel = document.getElementById('placeLevelSelect');
    if (lvlSel) lvlSel.value = String(activeLevel);
  }
  scheduleMapInvalidate();
}

function populatePlaceMhSelect() {
  const sel = document.getElementById('placeMhSelect');
  const onlyUnlocated = Boolean(document.getElementById('placeOnlyUnlocatedChk')?.checked);
  if (!sel) return;

  const currentVal = sel.value;
  const candidates = assetsList
    .filter((a) => !onlyUnlocated || !a.geolocalizado)
    .sort((a, b) => a.mh.localeCompare(b.mh));

  const options = ['<option value="">Seleccionar equipo MH…</option>'];
  candidates.forEach((a) => {
    const statusTag = a.geolocalizado ? `N${getLevelInfo(a.ubicacion.nivel).codigo}` : 'Sin ubicar';
    options.push(`<option value="${escapeHtml(a.mh)}">${escapeHtml(a.mh)} · ${escapeHtml(a.area)} (${statusTag})</option>`);
  });
  sel.innerHTML = options.join('');

  if (currentVal && candidates.some((a) => a.mh === currentVal)) {
    sel.value = currentVal;
  }
}

async function handleMapClick(ev) {
  if (!placeMode) return;
  if (!canWrite()) {
    notify('No tienes permisos de escritura para guardar coordenadas.', 'error');
    return;
  }

  const sel = document.getElementById('placeMhSelect');
  const mh = sel ? String(sel.value || '').trim().toUpperCase() : '';
  if (!mh || !assetsByMh[mh]) {
    notify('Primero selecciona un equipo MH en la barra de edición.', 'warning');
    return;
  }

  const targetLevel = normalizeLevel(document.getElementById('placeLevelSelect')?.value ?? activeLevel);
  if (targetLevel !== activeLevel) {
    setActiveLevel(targetLevel, { syncPlaceSelect: false });
    notify(`Mapa cambiado a ${getLevelInfo(targetLevel).etiqueta}. Haz clic nuevamente para fijar ${mh}.`, 'info');
    return;
  }

  const payload = {
    nivel: targetLevel,
    updatedAt: Date.now(),
    updatedBy: currentUserName()
  };

  if (targetLevel === 0) {
    payload.lat = Number(ev.latlng.lat.toFixed(6));
    payload.lng = Number(ev.latlng.lng.toFixed(6));
  } else {
    payload.x = Math.round(ev.latlng.lng);
    payload.y = Math.round(ev.latlng.lat);
  }

  try {
    // Escritura estrictamente no destructiva sobre activos_criticos/{MH}/ubicacion
    await update(ref(db, `${PATH_ACTIVOS}/${mh}/ubicacion`), payload);
    const coordTxt = targetLevel === 0
      ? `Lat ${payload.lat}, Lng ${payload.lng}`
      : `X ${payload.x}, Y ${payload.y}`;
    logAudit('ubicar_activo', mh, `Nivel ${getLevelInfo(targetLevel).codigo} (${coordTxt})`);
    notify(`Ubicación de ${mh} guardada en ${getLevelInfo(targetLevel).etiqueta} (${coordTxt}).`, 'success');
    selectedMh = mh;
  } catch (err) {
    notify(`Error al guardar ubicación de ${mh}: ${err.message}`, 'error');
  }
}

// ============================================================================
// SELECTOR VERTICAL DE NIVELES (+3 a -2)
// ============================================================================

function renderVerticalLevelRail() {
  const rail = document.getElementById('verticalLevelRail');
  if (!rail) return;

  const filtered = getFilteredAssets();

  rail.innerHTML = LEVELS.map((lvl) => {
    const inLevel = filtered.filter((a) => a.geolocalizado && a.ubicacion.nivel === lvl.id);
    const critCount = inLevel.filter((a) => a.criticidad === 'CRITICO').length;
    const alertCount = inLevel.filter((a) => a.criticidad === 'ALERTA').length;
    const isActive = lvl.id === activeLevel;
    const icon = lvl.tipo === 'satelital' ? 'fa-satellite' : lvl.id < 0 ? 'fa-arrow-down-short-wide' : 'fa-building';

    return `
      <button type="button" data-level-id="${lvl.id}" class="level-btn ${isActive ? 'is-active' : ''}">
        <div class="flex items-center justify-between gap-1.5">
          <span class="text-xs font-extrabold flex items-center gap-1.5">
            <i class="fa-solid ${icon} text-[11px] opacity-80"></i>
            <span>${escapeHtml(lvl.etiqueta)}</span>
          </span>
          <span class="text-[10px] font-bold mono opacity-75">${inLevel.length}</span>
        </div>
        <div class="flex items-center justify-between gap-1">
          <span class="level-sub text-[10px] text-slate-500 truncate">${escapeHtml(lvl.descripcion)}</span>
          <div class="flex items-center gap-1 shrink-0">
            ${critCount > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold mono bg-rose-600 text-white" title="${critCount} crítico(s)">${critCount}</span>` : ''}
            ${alertCount > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold mono bg-amber-500 text-slate-950" title="${alertCount} en alerta">${alertCount}</span>` : ''}
          </div>
        </div>
      </button>
    `;
  }).join('');
}

// ============================================================================
// PANEL LATERAL DE DETALLE DEL MH Y EXPEDIENTE
// ============================================================================

function selectMh(mhCode, { panToPin = true } = {}) {
  const mh = String(mhCode || '').trim().toUpperCase();
  const asset = assetsByMh[mh];
  if (!asset) {
    notify(`No se encontró el equipo ${mh} en activos_criticos.`, 'warning');
    return;
  }

  selectedMh = mh;

  if (asset.geolocalizado && asset.ubicacion.nivel !== activeLevel) {
    setActiveLevel(asset.ubicacion.nivel);
  } else {
    renderMarkers();
  }

  if (panToPin && asset.geolocalizado && asset.ubicacion && mapInstance) {
    try {
      if (asset.ubicacion.nivel === 0 && Number.isFinite(asset.ubicacion.lat) && Number.isFinite(asset.ubicacion.lng)) {
        mapInstance.setView([asset.ubicacion.lat, asset.ubicacion.lng], Math.max(mapInstance.getZoom(), 18), { animate: true });
      } else if (Number.isFinite(asset.ubicacion.y) && Number.isFinite(asset.ubicacion.x)) {
        mapInstance.setView([asset.ubicacion.y, asset.ubicacion.x], Math.max(mapInstance.getZoom(), 0.5), { animate: true });
      }
    } catch (e) {
      console.warn('Error al centrar pin en selectMh:', e);
    }
  } else if (panToPin && !asset.geolocalizado) {
    notify(`${mh} aún no tiene coordenadas en el mapa. Usa "Ubicar / Editar Coordenadas" para posicionarlo.`, 'info');
  }

  renderDetailPanel();
}

function clearSelection() {
  selectedMh = '';
  renderMarkers();
  renderDetailPanel();
}

function renderDetailPanel() {
  const emptyBox = document.getElementById('mhDetailEmpty');
  const cardBox = document.getElementById('mhDetailCard');
  const clearBtn = document.getElementById('btnClearSelection');

  renderQuickSideLists();

  if (!selectedMh || !assetsByMh[selectedMh]) {
    if (emptyBox) emptyBox.classList.remove('hidden');
    if (cardBox) cardBox.classList.add('hidden');
    if (clearBtn) clearBtn.classList.add('hidden');
    return;
  }

  const asset = assetsByMh[selectedMh];
  const meta = CRIT_META[asset.criticidad] || CRIT_META.DETENIDO;
  const lvlInfo = getLevelInfo(asset.ubicacion.nivel);

  if (emptyBox) emptyBox.classList.add('hidden');
  if (cardBox) cardBox.classList.remove('hidden');
  if (clearBtn) clearBtn.classList.remove('hidden');

  document.getElementById('detailMhCode').textContent = asset.mh;
  document.getElementById('detailMhDesc').textContent = asset.descripcion || 'Sin descripción operacional registrada';

  const badge = document.getElementById('detailCritBadge');
  badge.className = `mp-chip ${meta.chipClass} shrink-0`;
  badge.textContent = meta.label;

  document.getElementById('detailArea').textContent = asset.area;
  document.getElementById('detailLevel').textContent = `${lvlInfo.etiqueta} (${lvlInfo.tipo === 'satelital' ? 'Satélite' : 'Esquemático'})`;

  const coordsEl = document.getElementById('detailCoords');
  if (coordsEl) {
    if (asset.geolocalizado && asset.ubicacion) {
      coordsEl.textContent = (asset.ubicacion.nivel === 0 && Number.isFinite(asset.ubicacion.lat) && Number.isFinite(asset.ubicacion.lng))
        ? `Lat ${asset.ubicacion.lat.toFixed(5)} · Lng ${asset.ubicacion.lng.toFixed(5)}`
        : `X ${asset.ubicacion.x ?? '—'} · Y ${asset.ubicacion.y ?? '—'} (Plano ${lvlInfo.codigo})`;
    } else {
      coordsEl.textContent = 'Sin coordenadas asignadas aún';
    }
  }

  const omLink = document.getElementById('btnOpenInformeOm');
  if (omLink) omLink.href = `./informes-om.html?mh=${encodeURIComponent(asset.mh)}`;

  const critSelect = document.getElementById('detailCritQuickSelect');
  if (critSelect) critSelect.value = asset.criticidad;

  // Componentes
  const compCount = document.getElementById('detailCompCount');
  const compList = document.getElementById('detailCompList');
  if (compCount) compCount.textContent = String(asset.componentes.length);
  if (compList) {
    if (!asset.componentes.length) {
      compList.innerHTML = '<p class="text-[11px] text-slate-400">Sin componentes configurados en activos_criticos.</p>';
    } else {
      compList.innerHTML = asset.componentes.map((c) => {
        const umb = (c.umbralAlerta !== undefined && c.umbralCritico !== undefined)
          ? `A:${c.umbralAlerta} / C:${c.umbralCritico} ${escapeHtml(c.unidad)}`
          : escapeHtml(c.tipo);
        const cambio = c.ultimoCambio && c.ultimoCambio.fecha
          ? `<span class="text-[10px] text-sky-600 block">Cambio: ${escapeHtml(formatDateBusiness(c.ultimoCambio.fecha))}</span>`
          : '';
        return `
          <div class="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-xs font-bold text-slate-800 truncate">${escapeHtml(c.nombre)}</p>
              ${cambio}
            </div>
            <span class="text-[10px] font-mono text-slate-500 shrink-0">${umb}</span>
          </div>
        `;
      }).join('');
    }
  }

  // Último registro de bitácora
  const bitBox = document.getElementById('detailLastBitacora');
  if (bitBox) {
    if (!asset.bitacora.length) {
      bitBox.innerHTML = '<span class="text-slate-400">Sin registros en bitácora para este equipo.</span>';
    } else {
      const last = asset.bitacora[0];
      const fecha = formatDateBusiness(last.fecha || last.timestamp);
      const compTxt = last.componente || last.tipo || 'Evento técnico';
      const detailTxt = last.motivo || last.descripcion || last.texto || last.observacion || 'Registro de intervención';
      const omTxt = last.om ? ` · OM ${escapeHtml(last.om)}` : '';
      bitBox.innerHTML = `
        <div class="flex items-center justify-between gap-2 mb-1">
          <span class="font-bold text-slate-800 truncate">${escapeHtml(compTxt)}</span>
          <span class="text-[10px] font-mono text-slate-500 shrink-0">${escapeHtml(fecha)}${omTxt}</span>
        </div>
        <p class="text-[11px] text-slate-600 leading-relaxed">${escapeHtml(detailTxt)}</p>
      `;
    }
  }

  // Telemetría Dynamox
  const dxBox = document.getElementById('detailDynamoxBox');
  if (dxBox) {
    const dx = dynamoxByMh[asset.mh];
    if (!dx || !dx.total) {
      dxBox.innerHTML = '<span class="text-slate-400">Sin sensores Dynamox registrados en este equipo.</span>';
    } else {
      const batTxt = dx.minBat !== null ? `${dx.minBat}%` : 'Sin estado';
      const gwTxt = dx.gateways.length ? dx.gateways.join(' · ') : 'Sin Gateway (Manual)';
      dxBox.innerHTML = `
        <div class="flex flex-wrap items-center gap-1.5 mb-1.5">
          <span class="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-bold text-[10px]">${dx.total} sensores</span>
          <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">${dx.online} En Línea</span>
          ${dx.manual ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">${dx.manual} Manual</span>` : ''}
          ${dx.stale ? `<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[10px]">${dx.stale} > 15d</span>` : ''}
        </div>
        <div class="text-[11px] text-slate-600 space-y-0.5">
          <div><strong>Batería mín.:</strong> <span class="font-mono">${escapeHtml(batTxt)}</span>${dx.lowBat ? ` <span class="text-rose-600 font-semibold">(${dx.lowBat} ≤ 50% / sin estado)</span>` : ''}</div>
          <div class="truncate" title="${escapeHtml(gwTxt)}"><strong>Gateway:</strong> ${escapeHtml(gwTxt)}</div>
        </div>
      `;
    }
  }
}

function renderQuickSideLists() {
  const prioEl = document.getElementById('quickPriorityList');
  const unlocEl = document.getElementById('quickUnlocatedList');

  if (prioEl) {
    const prio = assetsList.filter((a) => a.criticidad === 'CRITICO' || a.criticidad === 'ALERTA').slice(0, 12);
    if (!prio.length) {
      prioEl.innerHTML = '<p class="text-[11px] text-emerald-600 font-semibold">Sin equipos críticos ni en alerta.</p>';
    } else {
      prioEl.innerHTML = prio.map((a) => {
        const meta = CRIT_META[a.criticidad];
        const lvl = a.geolocalizado ? `N${getLevelInfo(a.ubicacion.nivel).codigo}` : 'S/U';
        return `
          <button type="button" data-quick-mh="${escapeHtml(a.mh)}" class="w-full text-left rounded-lg border border-slate-200 hover:border-sky-400 bg-slate-50 px-2.5 py-1.5 flex items-center justify-between gap-2 transition">
            <div class="min-w-0">
              <span class="text-xs font-extrabold mono text-slate-900">${escapeHtml(a.mh)}</span>
              <span class="text-[10px] text-slate-500 ml-1.5">${escapeHtml(a.area)} · ${lvl}</span>
            </div>
            <span class="mp-chip ${meta.chipClass} text-[10px]">${meta.key === 'CRITICO' ? 'CRÍT' : 'ALERTA'}</span>
          </button>
        `;
      }).join('');
    }
  }

  if (unlocEl) {
    const unloc = assetsList.filter((a) => !a.geolocalizado).slice(0, 12);
    if (!unloc.length) {
      unlocEl.innerHTML = '<p class="text-[11px] text-emerald-600 font-semibold">Todos los activos están geolocalizados.</p>';
    } else {
      unlocEl.innerHTML = unloc.map((a) => `
        <button type="button" data-locate-mh="${escapeHtml(a.mh)}" class="w-full text-left rounded-lg border border-slate-200 hover:border-amber-400 bg-slate-50 px-2.5 py-1.5 flex items-center justify-between gap-2 transition">
          <div class="min-w-0">
            <span class="text-xs font-bold mono text-slate-800">${escapeHtml(a.mh)}</span>
            <span class="text-[10px] text-slate-500 ml-1.5">${escapeHtml(a.area)}</span>
          </div>
          <span class="text-[10px] font-bold text-amber-700"><i class="fa-solid fa-location-dot mr-1"></i>Ubicar</span>
        </button>
      `).join('');
    }
  }
}

function openExpedienteModal() {
  if (!selectedMh || !assetsByMh[selectedMh]) return;
  const asset = assetsByMh[selectedMh];
  const modal = document.getElementById('expedienteModal');
  const title = document.getElementById('expModalTitle');
  const body = document.getElementById('expModalBody');
  const linkOm = document.getElementById('expLinkInformeOm');
  const linkHall = document.getElementById('expLinkHallazgos');

  if (!modal || !body) return;
  if (title) title.textContent = `${asset.mh} — ${asset.area}`;
  if (linkOm) linkOm.href = `./informes-om.html?mh=${encodeURIComponent(asset.mh)}`;
  if (linkHall) linkHall.href = `./hallazgos.html`;

  const reports = Object.values(rawHistorial || {})
    .filter((r) => r && String(r.mh || '').trim().toUpperCase() === asset.mh)
    .sort((a, b) => String(b.fechaInspeccion || '').localeCompare(String(a.fechaInspeccion || '')))
    .slice(0, 5);

  const findings = Object.values(rawHallazgos || {})
    .filter((h) => h && String(h.equipo || '').trim().toUpperCase() === asset.mh)
    .slice(0, 5);

  const bitHtml = asset.bitacora.length
    ? asset.bitacora.slice(0, 8).map((b) => `
        <li class="border-l-2 border-sky-500 pl-2.5 py-1">
          <div class="flex items-center justify-between gap-2">
            <strong class="text-slate-800">${escapeHtml(b.componente || b.tipo || 'Intervención')}</strong>
            <span class="font-mono text-[10px] text-slate-500">${escapeHtml(formatDateBusiness(b.fecha || b.timestamp))}${b.om ? ` · OM ${escapeHtml(b.om)}` : ''}</span>
          </div>
          <p class="text-slate-600 mt-0.5">${escapeHtml(b.motivo || b.descripcion || b.texto || '—')}</p>
        </li>
      `).join('')
    : '<li class="text-slate-400">Sin registros en bitácora.</li>';

  const repHtml = reports.length
    ? reports.map((r) => `
        <div class="flex items-center justify-between border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50">
          <span class="font-mono font-bold text-slate-800">OM ${escapeHtml(r.numeroOm || '—')} · ${escapeHtml(formatDateBusiness(r.fechaInspeccion))}</span>
          <span class="font-bold text-[11px]">${escapeHtml(r.criticidadGlobal || 'NORMAL')}</span>
        </div>
      `).join('')
    : '<p class="text-slate-400">Sin informes OM emitidos en historial_informes.</p>';

  const findHtml = findings.length
    ? findings.map((f) => `
        <div class="flex items-center justify-between border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50 gap-2">
          <span class="truncate text-slate-800">${escapeHtml(f.descripcion || f.modoFalla || f.id || 'Hallazgo')}</span>
          <span class="font-bold text-[10px] uppercase shrink-0">${escapeHtml(f.severidad || '')} · ${escapeHtml(f.estado || '')}</span>
        </div>
      `).join('')
    : '<p class="text-slate-400">Sin hallazgos asociados en moncon_hallazgos_v4.</p>';

  body.innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
      <div class="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
        <span class="text-[10px] uppercase font-bold text-slate-400 block">Criticidad</span>
        <strong class="text-sm text-slate-900">${escapeHtml(CRIT_META[asset.criticidad].label)}</strong>
        <span class="text-[10px] text-slate-500 block">Fuente: ${escapeHtml(asset.criticidadFuente)}</span>
      </div>
      <div class="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
        <span class="text-[10px] uppercase font-bold text-slate-400 block">Nivel / Ubicación</span>
        <strong class="text-sm text-slate-900">${escapeHtml(getLevelInfo(asset.ubicacion.nivel).etiqueta)}</strong>
        <span class="text-[10px] text-slate-500 block font-mono">${asset.geolocalizado ? 'Geolocalizado' : 'Pendiente'}</span>
      </div>
      <div class="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
        <span class="text-[10px] uppercase font-bold text-slate-400 block">Componentes</span>
        <strong class="text-sm text-slate-900">${asset.componentes.length}</strong>
        <span class="text-[10px] text-slate-500 block">${asset.bitacora.length} eventos en bitácora</span>
      </div>
    </div>

    <div class="space-y-1.5">
      <h3 class="text-[11px] font-extrabold uppercase tracking-wider text-slate-700">Últimos Informes OM</h3>
      <div class="space-y-1.5">${repHtml}</div>
    </div>

    <div class="space-y-1.5">
      <h3 class="text-[11px] font-extrabold uppercase tracking-wider text-slate-700">Hallazgos Registrados</h3>
      <div class="space-y-1.5">${findHtml}</div>
    </div>

    <div class="space-y-1.5">
      <h3 class="text-[11px] font-extrabold uppercase tracking-wider text-slate-700">Historial de Bitácora</h3>
      <ul class="space-y-2">${bitHtml}</ul>
    </div>
  `;

  modal.classList.remove('hidden');
}

function closeExpedienteModal() {
  const modal = document.getElementById('expedienteModal');
  if (modal) modal.classList.add('hidden');
}

async function saveQuickCriticality() {
  if (!canWrite()) {
    notify('Tu rol es de solo lectura.', 'warning');
    return;
  }
  if (!selectedMh || !assetsByMh[selectedMh]) return;
  const val = document.getElementById('detailCritQuickSelect')?.value;
  if (!val || !CRIT_META[val]) return;

  try {
    await update(ref(db, `${PATH_ACTIVOS}/${selectedMh}`), {
      criticidad: val,
      updatedAt: Date.now()
    });
    logAudit('actualizar_criticidad', selectedMh, `Criticidad asignada: ${val}`);
    notify(`Criticidad de ${selectedMh} actualizada a ${CRIT_META[val].label}.`, 'success');
  } catch (err) {
    notify(`Error al actualizar criticidad: ${err.message}`, 'error');
  }
}

// ============================================================================
// ESTADÍSTICAS DE CONCENTRACIÓN CRÍTICA (KPIs, RANKING ÁREAS, NIVELES, CHART.JS)
// ============================================================================

function computeAreaStats() {
  const byArea = new Map();

  assetsList.forEach((a) => {
    const key = a.area || 'PLANTA';
    if (!byArea.has(key)) {
      byArea.set(key, {
        area: key,
        total: 0,
        geolocalizados: 0,
        critico: 0,
        alerta: 0,
        normal: 0,
        detenido: 0
      });
    }
    const row = byArea.get(key);
    row.total += 1;
    if (a.geolocalizado) row.geolocalizados += 1;
    if (a.criticidad === 'CRITICO') row.critico += 1;
    else if (a.criticidad === 'ALERTA') row.alerta += 1;
    else if (a.criticidad === 'NORMAL') row.normal += 1;
    else row.detenido += 1;
  });

  const rows = Array.from(byArea.values()).map((r) => {
    const riesgo = r.critico + r.alerta;
    const pctRiesgo = r.total > 0 ? Math.round((riesgo / r.total) * 100) : 0;
    const pctCrit = r.total > 0 ? Math.round((r.critico / r.total) * 100) : 0;
    return { ...r, riesgo, pctRiesgo, pctCrit };
  });

  // Ordenar de mayor a menor por Críticos, luego Alerta, luego % Riesgo, luego Total
  rows.sort((a, b) => {
    if (b.critico !== a.critico) return b.critico - a.critico;
    if (b.alerta !== a.alerta) return b.alerta - a.alerta;
    if (b.pctRiesgo !== a.pctRiesgo) return b.pctRiesgo - a.pctRiesgo;
    return b.total - a.total;
  });

  return rows;
}

function computeVerticalStats() {
  const perLevel = LEVELS.map((lvl) => {
    const list = assetsList.filter((a) => a.ubicacion.nivel === lvl.id);
    return {
      ...lvl,
      total: list.length,
      geolocalizados: list.filter((a) => a.geolocalizado).length,
      critico: list.filter((a) => a.criticidad === 'CRITICO').length,
      alerta: list.filter((a) => a.criticidad === 'ALERTA').length,
      normal: list.filter((a) => a.criticidad === 'NORMAL').length,
      detenido: list.filter((a) => a.criticidad === 'DETENIDO').length
    };
  });

  const sumGroup = (groupName) => perLevel
    .filter((l) => l.grupo === groupName)
    .reduce((acc, l) => {
      acc.total += l.total;
      acc.critico += l.critico;
      acc.alerta += l.alerta;
      acc.normal += l.normal;
      acc.detenido += l.detenido;
      return acc;
    }, { total: 0, critico: 0, alerta: 0, normal: 0, detenido: 0 });

  return {
    perLevel,
    groups: {
      altura: sumGroup('altura'),
      suelo: sumGroup('suelo'),
      subterraneo: sumGroup('subterraneo')
    }
  };
}

function renderKpisAndStats() {
  const total = assetsList.length;
  const geoloc = assetsList.filter((a) => a.geolocalizado).length;
  const crit = assetsList.filter((a) => a.criticidad === 'CRITICO').length;
  const alert = assetsList.filter((a) => a.criticidad === 'ALERTA').length;
  const normal = assetsList.filter((a) => a.criticidad === 'NORMAL').length;
  const evaluables = total - assetsList.filter((a) => a.criticidad === 'DETENIDO').length;
  const healthPct = evaluables > 0 ? Math.round((normal / evaluables) * 100) : (total > 0 ? 0 : 100);
  const covPct = total > 0 ? Math.round((geoloc / total) * 100) : 0;

  document.getElementById('kpiGeolocated').textContent = `${geoloc} / ${total}`;
  document.getElementById('kpiGeolocatedSub').textContent = `${covPct}% con coordenadas asignadas en RTDB`;
  document.getElementById('kpiCritical').textContent = String(crit);
  document.getElementById('kpiCriticalSub').textContent = total > 0 ? `${Math.round((crit / total) * 100)}% del parque monitoreado` : 'Sin activos cargados';
  document.getElementById('kpiAlert').textContent = String(alert);
  document.getElementById('kpiAlertSub').textContent = total > 0 ? `${Math.round((alert / total) * 100)}% requiere seguimiento preventivo` : 'Sin activos cargados';

  const healthEl = document.getElementById('kpiHealthPct');
  const healthCard = document.getElementById('kpiHealthCard');
  const healthChip = document.getElementById('kpiHealthChip');
  const healthSub = document.getElementById('kpiHealthSub');

  healthEl.textContent = `${healthPct}%`;
  healthSub.textContent = `${normal} de ${evaluables} activos evaluados en estado normal`;

  if (crit > 0 || healthPct < 60) {
    healthCard.className = 'mp-card mp-card--crit';
    healthEl.className = 'mp-metric mp-metric--crit';
    healthChip.className = 'mp-chip mp-chip--crit';
    healthChip.innerHTML = '<i class="fa-solid fa-heart-crack"></i> Crítica';
  } else if (alert > 0 || healthPct < 85) {
    healthCard.className = 'mp-card mp-card--warn';
    healthEl.className = 'mp-metric mp-metric--warn';
    healthChip.className = 'mp-chip mp-chip--warn';
    healthChip.innerHTML = '<i class="fa-solid fa-heart-pulse"></i> Atención';
  } else {
    healthCard.className = 'mp-card mp-card--ok';
    healthEl.className = 'mp-metric mp-metric--ok';
    healthChip.className = 'mp-chip mp-chip--ok';
    healthChip.innerHTML = '<i class="fa-solid fa-heart-pulse"></i> Óptima';
  }

  const areaRows = computeAreaStats();
  const vertStats = computeVerticalStats();

  // Destacar Área Más Crítica
  const mostCritEl = document.getElementById('mostCriticalAreaValue');
  const topArea = areaRows[0];
  if (mostCritEl) {
    if (topArea && topArea.riesgo > 0) {
      mostCritEl.textContent = `${topArea.area} · ${topArea.critico} Crít / ${topArea.alerta} Alerta (${topArea.pctRiesgo}%)`;
    } else if (topArea) {
      mostCritEl.textContent = `${topArea.area} · Sin críticos ni alertas`;
    } else {
      mostCritEl.textContent = 'Sin datos de áreas';
    }
  }

  // Resumen vertical
  document.getElementById('vertAlturaCrit').textContent = String(vertStats.groups.altura.critico);
  document.getElementById('vertAlturaAlert').textContent = String(vertStats.groups.altura.alerta);
  document.getElementById('vertSueloCrit').textContent = String(vertStats.groups.suelo.critico);
  document.getElementById('vertSueloAlert').textContent = String(vertStats.groups.suelo.alerta);
  document.getElementById('vertSubtCrit').textContent = String(vertStats.groups.subterraneo.critico);
  document.getElementById('vertSubtAlert').textContent = String(vertStats.groups.subterraneo.alerta);

  renderAreaRankingTable(areaRows);
  renderCharts(areaRows, vertStats);
}

function renderAreaRankingTable(areaRows) {
  const tbody = document.getElementById('areaRankingTableBody');
  const badge = document.getElementById('chartAreasCountBadge');
  if (badge) badge.textContent = `${areaRows.length} área${areaRows.length === 1 ? '' : 's'}`;
  if (!tbody) return;

  if (!areaRows.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="text-center py-6 text-slate-400">No hay activos registrados en activos_criticos.</td></tr>';
    return;
  }

  tbody.innerHTML = areaRows.map((r, idx) => {
    const sev = r.critico > 0 ? 'crit' : r.alerta > 0 ? 'warn' : 'ok';
    const crown = idx === 0 && r.riesgo > 0 ? ' <span class="ml-1 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-extrabold uppercase">Más crítica</span>' : '';
    return `
      <tr data-severity="${sev}" data-filter-area="${escapeHtml(r.area)}" class="cursor-pointer" title="Clic para filtrar el mapa por ${escapeHtml(r.area)}">
        <td class="num font-bold">${idx + 1}</td>
        <td class="font-bold">${escapeHtml(r.area)}${crown}</td>
        <td class="num text-center font-bold">${r.total}</td>
        <td class="num text-center">${r.geolocalizados}</td>
        <td class="num text-center font-extrabold ${r.critico > 0 ? 'text-rose-600' : 'text-slate-400'}">${r.critico}</td>
        <td class="num text-center font-extrabold ${r.alerta > 0 ? 'text-amber-600' : 'text-slate-400'}">${r.alerta}</td>
        <td class="num text-center font-semibold text-emerald-600">${r.normal}</td>
        <td class="num text-center text-slate-500">${r.detenido}</td>
        <td class="num text-center font-extrabold">${r.pctRiesgo}%</td>
      </tr>
    `;
  }).join('');
}

function renderCharts(areaRows, vertStats) {
  if (typeof Chart === 'undefined') return;

  const dark = isDarkTheme();
  const scale = uiScale();
  const dpr = Math.max(2, window.devicePixelRatio || 1);
  const textCol = dark ? '#E5E7EB' : '#334155';
  const gridCol = dark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';

  const cCrit = dark ? CRIT_META.CRITICO.colorDark : CRIT_META.CRITICO.color;
  const cAlert = dark ? CRIT_META.ALERTA.colorDark : CRIT_META.ALERTA.color;
  const cNorm = dark ? CRIT_META.NORMAL.colorDark : CRIT_META.NORMAL.color;
  const cDet = dark ? CRIT_META.DETENIDO.colorDark : CRIT_META.DETENIDO.color;

  // 1. Gráfico de Barras Apiladas: Ranking de Áreas
  const ctxArea = document.getElementById('chartAreaRanking');
  if (ctxArea) {
    if (chartAreaRanking) chartAreaRanking.destroy();
    const topAreas = areaRows.slice(0, 14);
    chartAreaRanking = new Chart(ctxArea, {
      type: 'bar',
      data: {
        labels: topAreas.map((r) => r.area),
        datasets: [
          { label: 'Crítico', data: topAreas.map((r) => r.critico), backgroundColor: cCrit, borderRadius: 3 },
          { label: 'Alerta', data: topAreas.map((r) => r.alerta), backgroundColor: cAlert, borderRadius: 3 },
          { label: 'Normal', data: topAreas.map((r) => r.normal), backgroundColor: cNorm, borderRadius: 3 },
          { label: 'Detenido / S.D.', data: topAreas.map((r) => r.detenido), backgroundColor: cDet, borderRadius: 3 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        devicePixelRatio: dpr,
        plugins: {
          legend: {
            position: 'top',
            labels: { color: textCol, font: { size: Math.round(11 * scale), weight: 'bold' }, boxWidth: 12 }
          },
          tooltip: {
            mode: 'index',
            intersect: false
          }
        },
        scales: {
          x: {
            stacked: true,
            ticks: { color: textCol, font: { size: Math.round(10 * scale), weight: '600' } },
            grid: { display: false }
          },
          y: {
            stacked: true,
            beginAtZero: true,
            ticks: { precision: 0, color: textCol, font: { size: Math.round(10 * scale) } },
            grid: { color: gridCol }
          }
        }
      }
    });
  }

  // 2. Gráfico por Nivel Vertical
  const ctxVert = document.getElementById('chartVerticalLevels');
  if (ctxVert) {
    if (chartVerticalLevels) chartVerticalLevels.destroy();
    const lvls = vertStats.perLevel;
    chartVerticalLevels = new Chart(ctxVert, {
      type: 'bar',
      data: {
        labels: lvls.map((l) => l.etiqueta),
        datasets: [
          { label: 'Crítico', data: lvls.map((l) => l.critico), backgroundColor: cCrit, borderRadius: 3 },
          { label: 'Alerta', data: lvls.map((l) => l.alerta), backgroundColor: cAlert, borderRadius: 3 },
          { label: 'Normal', data: lvls.map((l) => l.normal), backgroundColor: cNorm, borderRadius: 3 }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        devicePixelRatio: dpr,
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: textCol, font: { size: Math.round(10 * scale), weight: 'bold' }, boxWidth: 10 }
          }
        },
        scales: {
          x: {
            stacked: true,
            beginAtZero: true,
            ticks: { precision: 0, color: textCol, font: { size: Math.round(10 * scale) } },
            grid: { color: gridCol }
          },
          y: {
            stacked: true,
            ticks: { color: textCol, font: { size: Math.round(10 * scale), weight: 'bold' } },
            grid: { display: false }
          }
        }
      }
    });
  }
}

// ============================================================================
// FILTROS Y DATALIST
// ============================================================================

function populateFiltersAndDatalist() {
  const areaSel = document.getElementById('filterAreaSelect');
  const dl = document.getElementById('mapMhDatalist');

  if (areaSel) {
    const prev = areaSel.value || 'ALL';
    const areaSet = new Set();
    assetsList.forEach((a) => { if (a.area) areaSet.add(a.area); });
    const sortedAreas = Array.from(areaSet).sort((a, b) => a.localeCompare(b));
    areaSel.innerHTML = ['<option value="ALL">Todas las áreas</option>']
      .concat(sortedAreas.map((ar) => `<option value="${escapeHtml(ar)}">${escapeHtml(ar)}</option>`))
      .join('');
    if (prev !== 'ALL' && areaSet.has(prev)) areaSel.value = prev;
    else { areaSel.value = 'ALL'; filterArea = 'ALL'; }
  }

  if (dl) {
    dl.innerHTML = assetsList
      .map((a) => `<option value="${escapeHtml(a.mh)}">${escapeHtml(a.area)} · ${escapeHtml(CRIT_META[a.criticidad].label)}</option>`)
      .join('');
  }

  if (placeMode) populatePlaceMhSelect();
}

// ============================================================================
// EXPORTACIÓN PDF CORPORATIVO (js/pdf-report.js)
// ============================================================================

async function exportCriticidadPdf() {
  if (!assetsList.length) {
    notify('No hay activos cargados para exportar.', 'warning');
    return;
  }

  const areaRows = computeAreaStats();
  const vertStats = computeVerticalStats();
  const total = assetsList.length;
  const geoloc = assetsList.filter((a) => a.geolocalizado).length;
  const crit = assetsList.filter((a) => a.criticidad === 'CRITICO').length;
  const alert = assetsList.filter((a) => a.criticidad === 'ALERTA').length;
  const normal = assetsList.filter((a) => a.criticidad === 'NORMAL').length;
  const evaluables = total - assetsList.filter((a) => a.criticidad === 'DETENIDO').length;
  const healthPct = evaluables > 0 ? Math.round((normal / evaluables) * 100) : 0;
  const topArea = areaRows[0];

  const today = new Date();
  const dd = String(today.getDate()).padStart(2, '0');
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const yy = String(today.getFullYear()).slice(-2);
  const prefijo = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.mapaPlanta) || 'MAPA-';

  const areaHighlight = {};
  areaRows.forEach((r, idx) => {
    if (r.critico > 0) areaHighlight[idx] = 'critical';
    else if (r.alerta > 0) areaHighlight[idx] = 'warning';
    else areaHighlight[idx] = 'normal';
  });

  const sections = [];

  // Resumen ejecutivo del área más crítica
  sections.push({
    heading: 'Diagnóstico de Concentración Crítica',
    tone: crit > 0 ? 'critical' : alert > 0 ? 'warning' : 'normal',
    paragraphs: [
      {
        text: topArea && topArea.riesgo > 0
          ? `Área con mayor concentración crítica: ${topArea.area} (${topArea.critico} críticos, ${topArea.alerta} en alerta, ${topArea.pctRiesgo}% de concentración sobre ${topArea.total} activos).`
          : 'No se registran áreas con activos críticos o en alerta al momento de emitir este reporte.',
        bold: true
      },
      `Cobertura de geolocalización en mapa multi-nivel: ${geoloc} de ${total} activos (${total > 0 ? Math.round((geoloc / total) * 100) : 0}%) posicionados entre Nivel -2 y Nivel +3 (referencia satelital ${PLANT_CENTER[0]}, ${PLANT_CENTER[1]}).`
    ]
  });

  // Imagen del gráfico de barras apiladas (con fondo blanco para el PDF)
  const chartCanvas = document.getElementById('chartAreaRanking');
  if (chartCanvas && chartAreaRanking) {
    try {
      const tmp = document.createElement('canvas');
      tmp.width = chartCanvas.width;
      tmp.height = chartCanvas.height;
      const tctx = tmp.getContext('2d');
      tctx.fillStyle = '#FFFFFF';
      tctx.fillRect(0, 0, tmp.width, tmp.height);
      tctx.drawImage(chartCanvas, 0, 0);
      sections.push({
        heading: 'Gráfico de Concentración Crítica por Área',
        image: {
          dataUrl: tmp.toDataURL('image/png'),
          width: tmp.width,
          height: tmp.height,
          caption: 'Distribución apilada de activos Críticos, en Alerta, Normales y Detenidos / Sin Datos por área.'
        }
      });
    } catch (e) {
      console.warn('No se pudo adjuntar gráfico al PDF:', e);
    }
  }

  // Tabla Ranking de Áreas
  sections.push({
    heading: 'Ranking de Áreas por Criticidad',
    note: 'Ordenado de mayor a menor según cantidad de equipos Críticos (Rojo), Alerta (Ámbar) y porcentaje de concentración.',
    table: {
      headers: ['Área', 'Total MH', 'Geoloc.', 'Críticos', 'Alerta', 'Normal', 'Det./S.D.', '% Crít+Al'],
      widths: [2.2, 1, 1, 1, 1, 1, 1.1, 1.2],
      rows: areaRows.map((r) => [
        r.area,
        String(r.total),
        String(r.geolocalizados),
        String(r.critico),
        String(r.alerta),
        String(r.normal),
        String(r.detenido),
        `${r.pctRiesgo}%`
      ]),
      highlight: areaHighlight
    }
  });

  // Tabla Distribución por Nivel Vertical
  const vertHighlight = {};
  vertStats.perLevel.forEach((l, idx) => {
    if (l.critico > 0) vertHighlight[idx] = 'critical';
    else if (l.alerta > 0) vertHighlight[idx] = 'warning';
  });

  sections.push({
    heading: 'Distribución por Nivel Vertical (-2 a +3)',
    note: `Subterráneo (-2/-1): ${vertStats.groups.subterraneo.critico} Crít / ${vertStats.groups.subterraneo.alerta} Alerta | Suelo (0): ${vertStats.groups.suelo.critico} Crít / ${vertStats.groups.suelo.alerta} Alerta | Altura (+1 a +3): ${vertStats.groups.altura.critico} Crít / ${vertStats.groups.altura.alerta} Alerta.`,
    table: {
      headers: ['Nivel', 'Sector', 'Total MH', 'Geoloc.', 'Críticos', 'Alerta', 'Normal'],
      widths: [1.3, 2.3, 1, 1, 1, 1, 1],
      rows: vertStats.perLevel.map((l) => [
        l.etiqueta,
        l.descripcion,
        String(l.total),
        String(l.geolocalizados),
        String(l.critico),
        String(l.alerta),
        String(l.normal)
      ]),
      highlight: vertHighlight
    }
  });

  try {
    await generateCorporatePdf({
      title: 'Resumen de Criticidad por Área y Nivel',
      subtitle: `${CONFIG_PLANTA.identidad.organizacion} · ${CONFIG_PLANTA.identidad.planta} · Mapa Interactivo Multi-Nivel`,
      fileName: `MONCON_Criticidad_Areas_${dd}-${mm}-${yy}.pdf`,
      reference: `${prefijo}${dd}${mm}${yy}`,
      status: {
        text: crit > 0 ? `ALERTA CRITICA (${crit})` : alert > 0 ? `EN SEGUIMIENTO (${alert})` : 'PLANTA NORMAL',
        tone: crit > 0 ? 'critical' : alert > 0 ? 'warning' : 'normal'
      },
      meta: [
        { label: 'Faena / Planta', value: CONFIG_PLANTA.identidad.planta },
        { label: 'Coordenadas Ref.', value: `${PLANT_CENTER[0]}, ${PLANT_CENTER[1]}` },
        { label: 'Emitido por', value: currentUserName() }
      ],
      kpis: [
        { label: 'Geolocalizados', value: `${geoloc} / ${total}`, sub: `${total > 0 ? Math.round((geoloc / total) * 100) : 0}% cobertura`, tone: 'info' },
        { label: 'Críticos Activos', value: String(crit), sub: 'Prioridad inmediata', tone: crit > 0 ? 'critical' : 'normal' },
        { label: 'En Alerta', value: String(alert), sub: 'Seguimiento preventivo', tone: alert > 0 ? 'warning' : 'normal' },
        { label: 'Salud de Planta', value: `${healthPct}%`, sub: `${normal}/${evaluables} normales`, tone: healthPct >= 85 ? 'normal' : healthPct >= 60 ? 'warning' : 'critical' }
      ],
      sections
    });
    logAudit('exportar_pdf', 'mapa-planta', `Resumen criticidad por área (${areaRows.length} áreas, ${total} MH)`);
  } catch (err) {
    notify(`No se pudo generar el PDF: ${err.message}`, 'error');
  }
}

// ============================================================================
// SUSCRIPCIÓN TIEMPO REAL A FIREBASE RTDB
// ============================================================================

function refreshAllViews() {
  try {
    rebuildAssetsModel();
    populateFiltersAndDatalist();
    renderVerticalLevelRail();
    renderMarkers();
    renderDetailPanel();
    renderKpisAndStats();
    scheduleMapInvalidate();
  } catch (err) {
    console.error('Error actualizando vistas de mapa-planta:', err);
  }
}

function startFirebaseSubscriptions() {
  if (firebaseStarted) return;
  firebaseStarted = true;

  const badge = document.getElementById('syncStatusBadge');

  onValue(ref(db, PATH_ACTIVOS), (snap) => {
    rawActivos = snap.val() || {};
    refreshAllViews();

    if (badge) {
      badge.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-500"></i><span>Sincronizado · ${assetsList.length} activos_criticos</span>`;
    }

    // Si viene ?mh= en la URL, enfocar automáticamente la primera vez
    const paramMh = new URLSearchParams(location.search).get('mh');
    if (paramMh && !selectedMh) {
      const clean = paramMh.trim().toUpperCase();
      if (assetsByMh[clean]) selectMh(clean, { panToPin: true });
    }
  }, (err) => {
    if (badge) {
      badge.innerHTML = '<i class="fa-solid fa-circle-exclamation text-rose-600"></i><span>Error leyendo activos_criticos</span>';
    }
    notify(`Error al conectar con activos_criticos: ${err.message}`, 'error');
  });

  // Lectura complementaria (no destructiva) para respaldo de criticidad y expediente
  onValue(ref(db, PATH_HISTORIAL), (snap) => {
    rawHistorial = snap.val() || {};
    if (Object.keys(rawActivos).length) refreshAllViews();
  }, () => {});

  onValue(ref(db, PATH_HALLAZGOS), (snap) => {
    rawHallazgos = snap.val() || {};
    if (Object.keys(rawActivos).length) refreshAllViews();
  }, () => {});

  onValue(ref(db, PATH_DYNAMOX), (snap) => {
    dynamoxByMh = buildDynamoxIndex(snap.val() || {});
    if (Object.keys(rawActivos).length) {
      renderVerticalLevelRail();
      renderMarkers();
      if (selectedMh) renderDetailPanel();
    }
  }, () => {});
}

// ============================================================================
// EVENTOS DE INTERFAZ
// ============================================================================

function bindUiEvents() {
  document.getElementById('btnCenterPlant')?.addEventListener('click', centerMapView);
  document.getElementById('btnTogglePlaceMode')?.addEventListener('click', () => togglePlaceMode());
  document.getElementById('btnCancelPlaceMode')?.addEventListener('click', () => togglePlaceMode(false));

  document.getElementById('btnExportPdfTop')?.addEventListener('click', exportCriticidadPdf);
  document.getElementById('btnExportPdfSection')?.addEventListener('click', exportCriticidadPdf);

  // Selector vertical de niveles
  document.getElementById('verticalLevelRail')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-level-id]');
    if (!btn) return;
    setActiveLevel(Number(btn.getAttribute('data-level-id')));
  });

  // Nivel destino en modo edición cambia el mapa al piso seleccionado
  document.getElementById('placeLevelSelect')?.addEventListener('change', (ev) => {
    setActiveLevel(Number(ev.target.value), { syncPlaceSelect: false });
  });

  document.getElementById('placeOnlyUnlocatedChk')?.addEventListener('change', populatePlaceMhSelect);

  // Buscador de MH
  const searchInput = document.getElementById('searchMhInput');
  const triggerSearch = () => {
    if (!searchInput) return;
    const val = String(searchInput.value || '').trim().toUpperCase();
    if (!val) return;
    selectMh(val, { panToPin: true });
  };
  document.getElementById('btnGoToMh')?.addEventListener('click', triggerSearch);
  searchInput?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      triggerSearch();
    }
  });
  searchInput?.addEventListener('change', () => {
    const val = String(searchInput.value || '').trim().toUpperCase();
    if (assetsByMh[val]) selectMh(val, { panToPin: true });
  });

  // Filtros
  document.getElementById('filterAreaSelect')?.addEventListener('change', (ev) => {
    filterArea = ev.target.value || 'ALL';
    renderVerticalLevelRail();
    renderMarkers();
  });

  document.getElementById('filterCritSelect')?.addEventListener('change', (ev) => {
    filterCrit = ev.target.value || 'ALL';
    renderVerticalLevelRail();
    renderMarkers();
  });

  document.getElementById('filterDynamoxSelect')?.addEventListener('change', (ev) => {
    filterDynamox = ev.target.value || 'ALL';
    renderVerticalLevelRail();
    renderMarkers();
  });

  document.getElementById('btnResetFilters')?.addEventListener('click', () => {
    filterArea = 'ALL';
    filterCrit = 'ALL';
    filterDynamox = 'ALL';
    const aSel = document.getElementById('filterAreaSelect');
    const cSel = document.getElementById('filterCritSelect');
    const dSel = document.getElementById('filterDynamoxSelect');
    if (aSel) aSel.value = 'ALL';
    if (cSel) cSel.value = 'ALL';
    if (dSel) dSel.value = 'ALL';
    if (searchInput) searchInput.value = '';
    renderVerticalLevelRail();
    renderMarkers();
  });

  // Panel lateral
  document.getElementById('btnClearSelection')?.addEventListener('click', clearSelection);
  document.getElementById('btnOpenExpediente')?.addEventListener('click', openExpedienteModal);
  document.getElementById('btnSaveQuickCrit')?.addEventListener('click', saveQuickCriticality);

  document.getElementById('btnRepositionSelected')?.addEventListener('click', () => {
    if (!selectedMh) return;
    togglePlaceMode(true);
    const sel = document.getElementById('placeMhSelect');
    if (sel) sel.value = selectedMh;
  });

  document.getElementById('quickPriorityList')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-quick-mh]');
    if (btn) selectMh(btn.getAttribute('data-quick-mh'), { panToPin: true });
  });

  document.getElementById('quickUnlocatedList')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-locate-mh]');
    if (!btn) return;
    const mh = btn.getAttribute('data-locate-mh');
    selectMh(mh, { panToPin: false });
    if (canWrite()) {
      togglePlaceMode(true);
      const sel = document.getElementById('placeMhSelect');
      if (sel) sel.value = mh;
    }
  });

  // Clic en tabla de ranking filtra el mapa por esa área
  document.getElementById('areaRankingTableBody')?.addEventListener('click', (ev) => {
    const row = ev.target.closest('tr[data-filter-area]');
    if (!row) return;
    const ar = row.getAttribute('data-filter-area');
    filterArea = ar;
    const aSel = document.getElementById('filterAreaSelect');
    if (aSel) aSel.value = ar;
    renderVerticalLevelRail();
    renderMarkers();
    notify(`Mapa filtrado por área: ${ar}`, 'info');
    document.getElementById('plantMap')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // Carga de imagen de plano para niveles interiores/subterráneos
  document.getElementById('floorPlanFileInput')?.addEventListener('change', (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    if (activeLevel === 0) {
      notify('El Nivel 0 usa imagen satelital Esri. Cambia a un nivel interior/subterráneo para cargar un plano.', 'info');
      ev.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (saveFloorPlan(activeLevel, dataUrl)) {
        initOrSwitchMap(activeLevel);
        renderMarkers();
        notify(`Plano cargado para ${getLevelInfo(activeLevel).etiqueta}.`, 'success');
      }
      ev.target.value = '';
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('btnClearFloorPlan')?.addEventListener('click', () => {
    saveFloorPlan(activeLevel, null);
    initOrSwitchMap(activeLevel);
    renderMarkers();
    notify(`Plano personalizado eliminado para ${getLevelInfo(activeLevel).etiqueta}.`, 'info');
  });

  // Modal expediente
  document.getElementById('btnCloseExpModal')?.addEventListener('click', closeExpedienteModal);
  document.getElementById('btnCloseExpModalFoot')?.addEventListener('click', closeExpedienteModal);
  document.getElementById('expedienteModal')?.addEventListener('click', (ev) => {
    if (ev.target && ev.target.id === 'expedienteModal') closeExpedienteModal();
  });

  // Re-renderizar gráficos, recalcular tamaño Leaflet y plano esquemático al cambiar tema dual o Modo TV
  document.addEventListener('moncon-theme-change', () => {
    if (currentMapMode === 'esquematico' && !getSavedFloorPlan(activeLevel)) {
      initOrSwitchMap(activeLevel);
      renderMarkers();
    } else {
      scheduleMapInvalidate();
    }
    renderKpisAndStats();
  });

  document.addEventListener('moncon-tv-change', () => {
    scheduleMapInvalidate({ recenterSchematic: currentMapMode === 'esquematico' });
    renderKpisAndStats();
  });

  window.addEventListener('resize', () => {
    scheduleMapInvalidate();
  });
}

// ============================================================================
// ARRANQUE SEGURO (ESPERANDO moncon-auth-ready)
// ============================================================================

function initModule() {
  if (moduleInitialized) {
    scheduleMapInvalidate();
    return;
  }
  moduleInitialized = true;

  const plantaBadge = document.getElementById('plantaBadge');
  if (plantaBadge && CONFIG_PLANTA.identidad && CONFIG_PLANTA.identidad.planta) {
    plantaBadge.textContent = CONFIG_PLANTA.identidad.planta;
  }

  bindUiEvents();
  renderVerticalLevelRail();

  // Diferir un frame tras quitar html.auth-pending para que #plantMap tenga layout definitivo antes de L.map()
  requestAnimationFrame(() => {
    initOrSwitchMap(0);
    renderMarkers();
    scheduleMapInvalidate();
  });

  startFirebaseSubscriptions();
}

document.addEventListener('moncon-auth-ready', () => {
  initModule();
});

if (window.MonconAuth && window.MonconAuth.user) {
  initModule();
}
