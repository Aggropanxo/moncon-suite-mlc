

  // Aviso no bloqueante: el tono se deduce del mensaje (error o éxito).
  function notifyUser(message) {
    const text = String(message == null ? '' : message);
    const type = /error|no se pudo|solo se|debe|ingresa|pega |formato|por favor/i.test(text) ? 'error' : 'success';
    window.MonconUI.toast(text, { type });
  }
import { db, ref, onValue, set, update, get } from './firebase-config.js';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-06n';
import { ensureXLSX, ensureTesseract } from './vendor-loader.js?v=2026-12-10g';

// ============================================================================
// UTILIDADES DE FECHA Y VALIDACIÓN
// ============================================================================
function formatDateLocal(dt) {
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function todayISO() {
  return formatDateLocal(new Date());
}

function addDaysISO(baseStr, days) {
  let base = baseStr ? new Date(baseStr + 'T00:00:00') : new Date();
  if (isNaN(base.getTime())) base = new Date();
  base.setDate(base.getDate() + (Number(days) || 0));
  return formatDateLocal(base);
}

function isValidMhCode(code) {
  return /^MH\d{3,6}[A-Z]?$/.test(String(code || '').trim().toUpperCase());
}

const ORIGEN_LABELS = {
  TERRENO: 'Terreno',
  PLATAFORMA: 'Plataforma análisis',
  SAP: 'Aviso SAP / OM',
  EXTERNO: 'Reporte externo'
};

// Frecuencia sugerida de seguimiento según severidad (editable en pantalla y persistida en el navegador).
const FREQ_STORAGE_KEY = 'moncon_hallazgos_freq_v1';
const FREQ_DEFAULT = { CRITICA: 3, ALTA: 7, MEDIA: 15 };
let FREQ_SUGERIDA = { ...FREQ_DEFAULT };

function loadFreqConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(FREQ_STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      ['CRITICA', 'ALTA', 'MEDIA'].forEach(sev => {
        const val = parseInt(raw[sev], 10);
        if (Number.isFinite(val) && val >= 1 && val <= 365) FREQ_SUGERIDA[sev] = val;
      });
    }
  } catch (err) {
    console.warn('No se pudo leer la configuración de frecuencias:', err);
  }
}

function persistFreqConfig() {
  try {
    localStorage.setItem(FREQ_STORAGE_KEY, JSON.stringify(FREQ_SUGERIDA));
  } catch (err) {
    console.warn('No se pudo guardar la configuración de frecuencias:', err);
  }
}

function freqSugerida(severidad) {
  return FREQ_SUGERIDA[severidad] || FREQ_DEFAULT.ALTA;
}

function refreshFreqHints() {
  const set = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  set('freqHintCritica', FREQ_SUGERIDA.CRITICA);
  set('freqHintAlta', FREQ_SUGERIDA.ALTA);
  set('freqHintMedia', FREQ_SUGERIDA.MEDIA);
}

function openFreqConfigModal() {
  document.getElementById('cfgFreqCritica').value = FREQ_SUGERIDA.CRITICA;
  document.getElementById('cfgFreqAlta').value = FREQ_SUGERIDA.ALTA;
  document.getElementById('cfgFreqMedia').value = FREQ_SUGERIDA.MEDIA;
  document.getElementById('freqConfigModal').classList.remove('hidden');
}

function saveFreqConfigFromModal() {
  const read = (id, fallback) => {
    const val = parseInt(document.getElementById(id).value, 10);
    return Number.isFinite(val) ? Math.max(1, Math.min(365, val)) : fallback;
  };
  FREQ_SUGERIDA = {
    CRITICA: read('cfgFreqCritica', FREQ_DEFAULT.CRITICA),
    ALTA: read('cfgFreqAlta', FREQ_DEFAULT.ALTA),
    MEDIA: read('cfgFreqMedia', FREQ_DEFAULT.MEDIA)
  };
  persistFreqConfig();
  closeModal('freqConfigModal');
  refreshFreqHints();
  showToast(`Frecuencias actualizadas: Crítica ${FREQ_SUGERIDA.CRITICA}D · Alta ${FREQ_SUGERIDA.ALTA}D · Media ${FREQ_SUGERIDA.MEDIA}D.`);
}

function resetFreqConfig(closeAfter = false) {
  FREQ_SUGERIDA = { ...FREQ_DEFAULT };
  persistFreqConfig();
  document.getElementById('cfgFreqCritica').value = FREQ_SUGERIDA.CRITICA;
  document.getElementById('cfgFreqAlta').value = FREQ_SUGERIDA.ALTA;
  document.getElementById('cfgFreqMedia').value = FREQ_SUGERIDA.MEDIA;
  refreshFreqHints();
  if (closeAfter) closeModal('freqConfigModal');
  showToast('Frecuencias restauradas a los valores por defecto.');
}

loadFreqConfig();

function origenLabel(origen) {
  return ORIGEN_LABELS[origen] || ORIGEN_LABELS.TERRENO;
}

const ORIGEN_KEYS = ['TERRENO', 'PLATAFORMA', 'SAP', 'EXTERNO'];

function emptyOrigenCounts() {
  return { TERRENO: 0, PLATAFORMA: 0, SAP: 0, EXTERNO: 0 };
}

function originSummary(counts) {
  return ORIGEN_KEYS
    .filter(k => counts && counts[k])
    .map(k => `${origenLabel(k)} ${counts[k]}`)
    .join(' · ');
}

function getSeguimientos(f) {
  return Array.isArray(f && f.seguimientos) ? f.seguimientos.filter(s => s && s.nota) : [];
}

function lastFollowup(f) {
  const list = getSeguimientos(f);
  if (!list.length) return null;
  return list.slice().sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')))[0];
}

function showToast(message, isError = false) {
  window.MonconUI.toast(message, { type: isError ? 'error' : 'success' });
}

// Diccionario de equipos de Mina Los Colorados para autocompletar Área
const EQ_AREA_MAP = {"MH3121":"AR61","MH3471":"AR82","MH3479":"AR82","MH2716":"AR53","MH2717":"AR53","MH27100A":"AR61","MH27100B":"AR61","MH3410":"AR53","MH3403":"AR53","MH2793":"AR61","MH2709":"AR52","MH3411":"AR53","MH3412":"AR53","MH3421":"AR53","MH3422":"AR53","MH3423":"AR53","MH3020":"AR84","MH3321":"AR82","MH3322":"AR82","MH3323":"AR82","MH3324":"AR82","MH3003":"AR54","MH2713":"AR52","MH2728":"AR54","MH3280":"AR61","MH2726":"AR54","MH2724":"AR54","MH27155":"AR54","MH2421":"AR82","MH27203":"AR82","MH27206":"AR82","MH27207":"AR82","MH27210":"AR82","MH27153":"AR54","MH3443":"AR61","MH3442":"AR61","MH3444":"AR61","MH3445":"AR61","MH3446":"AR61","MH3447":"AR61","MH27306":"AR84","MH3448":"AR61","MH3449":"AR61","MH3450":"AR61","MH3451":"AR61","MH27138":"AR54","MH27136":"AR54","MH27144":"AR54","MH27143":"AR54","MH2702":"AR50","MH3472":"AR82","MH3473":"AR82","MH3474":"AR82","MH3475":"AR82","MH3476":"AR82","MH3477":"AR82","MH3478":"AR82","MH3480":"AR82","MH27100":"AR61","MH27101":"AR61","MH3120":"AR61","MH3481":"AR82","MH3482":"AR82","MH3483":"AR82","MH3484":"AR82","MH3485":"AR82","MH3486":"AR82","MH27501":"AR84","MH27502":"AR84","MH27504":"AR84","MH27505":"AR84","MH3103":"AR52","MH2401":"AR51","MH2701":"AR51","MH2730":"AR54","MH2727":"AR54","MH2501":"AR52","MH2708":"AR52","MH2710":"AR52","MH2712":"AR52","MH2714":"AR52","MH27141":"AR54","MH2729":"AR54","MH2798":"AR61","AR52":"AR52","AR82":"AR82","MH2720":"AR52","MH2721":"AR52","MH27401":"AR55","MH27402":"AR55","MH27403":"AR55","MH27404":"AR55","MH27405":"AR55","MH27406":"AR55","MH27407":"AR55","MH27408":"AR55","MH3141":"AR55","MH3142":"AR55","MH2741":"AR55","MH3401":"AR53","MH3402":"AR53","MH3404":"AR53","MH3405":"AR53","MH3406":"AR53","MH3407":"AR53","MH3408":"AR53","MH3409":"AR53","MH3424":"AR53","MH27133":"AR54","MH27134":"AR54","MH27135":"AR54","MH2718A":"AR49","MH2718":"AR49","MH2718B":"AR49","MH2703":"AR52","MH2704":"AR52","MH2705":"AR52","MH2706":"AR52","MH2711":"AR52","MH27204":"AR52","MH27205":"AR52","MH3102":"AR52","MH27208":"AR82","MH27211":"AR82","MH27213":"AR82","MH27214":"AR82","MH27215":"AR82","MH27216":"AR82","MH27219":"AR82","MH27220":"AR82","MH3105":"AR82","MH27302":"AR84","MH27303":"AR84","MH27304":"AR84","MH27305":"AR84","MH2790":"AR61","MH2791":"AR61","MH27310":"AR84","MH3130":"AR84","MH27150":"AR61","MH27151":"AR61","MH2780":"AR61","MH2781":"AR61","MH2782":"AR61","MH2783":"AR61","MH2785":"AR61","MH2786":"AR61","MH2787":"AR61","MH2788":"AR61","MH2715":"AR52","MH3104":"AR82","MH4044":"AR82","MH4045":"AR82","MH2784":"AR61","MH2792":"AR61","MH2794":"AR61","MH2795":"AR61","MH2796":"AR61","MH2797":"AR61","MH2799":"AR61","MH3101":"AR51","MH3413":"AR53","MH3414":"AR53","MH3415":"AR53","MH3416":"AR53","MH3417":"AR53","MH3418":"AR53","MH3419":"AR53","MH3420":"AR53","MH3002":"AR54","MH27209":"AR82","MH27212":"AR82","MH2402":"AR52","MH2502":"AR82","MH8005C":"SSEE","MH8005D":"SSEE","MH8100":"SSEE","MH27503":"AR54","MH81100":"SSEE","MH8005B":"LINEA ELECTRICA","MH4004":"AR50","MH4043":"AR82","MH8001":"SSEE","MH8004B":"LITR","MH2723":"AR54","MH8005A":"LINEA ELECTRICA","MH4041":"AR82","MH3256":"AR61","MH3257":"AR61","MH3258":"AR61","MH3259":"AR61","MH3260":"AR61","MH3261":"AR61","MH3262":"AR61","MH3263":"AR61","MH3264":"AR61","MH3265":"AR61","MH3266":"AR61","MH3267":"AR61","MH3268":"AR61","MH3269":"AR61","MH3270":"AR61","MH3271":"AR61","MH3001":"AR54","MH27137":"AR54","MH27120":"AR61","MH27148":"AR61","MH27149":"AR61","MH3212":"AR53","MH3213":"AR53","MH3216":"AR53","MH3217":"AR53","MH3218":"AR53","MH3219":"AR53","MH3220":"AR53","MH3221":"AR53","MH3222":"AR53","MH3223":"AR53","MH3252":"AR61","MH3253":"AR61","MH3254":"AR61","MH3255":"AR61","MH4042":"AR82","MH3201":"AR50","MH3202":"AR50","MH3203":"AR50","MH3204":"AR50","MH3205":"AR50","MH4001":"AR51","MH4005":"AR52","MH27142":"AR54","MH4069":"AR49","M22402":"AR52","MH3287":"AR82","MH3288":"AR82","AR55":"AR55","AR84":"AR84","AR49":"AR49","AR53":"AR53","MH3290":"AR82","MH3293":"AR82","MH3294":"AR82","MH3295":"AR82","MH3296":"AR82","MH3297":"AR82","MH3291":"AR82","MH3292":"AR82","MH3207":"AR52","MH3208":"AR52","MH3209":"AR52","MH3210":"AR52","MH3289":"AR82","MH27147":"AR61"};

// Casos reales iniciales de ejemplo basados en tus reportes MONCON
const INITIAL_FINDINGS = [
  {
    id: 'H-1001',
    area: 'AR50',
    equipo: 'MH2702',
    componente: 'Polea Cola / N6',
    tecnica: 'Ultrasonido / END',
    severidad: 'CRITICA',
    aviso: 'A1 15984133',
    fechaDeteccion: '2026-11-27',
    freqDias: 3,
    proximoSeg: '2026-12-03',
    descripcion: 'Movimiento anormal en polea de cola y fisura detectada por tintas penetrantes en zona N6.',
    accion: 'Monitoreo continuo y programación de cambio en próxima parada de planta.',
    foto: '',
    estado: 'ACTIVO',
    fechaResuelto: '',
    notaCierre: ''
  },
  {
    id: 'H-1002',
    area: 'AR82',
    equipo: 'MH3323',
    componente: 'Excitatriz Lado Motriz (LM)',
    tecnica: 'Termografía',
    severidad: 'ALTA',
    aviso: 'A1 15984115',
    fechaDeteccion: '2026-11-28',
    freqDias: 7,
    proximoSeg: '2026-12-05',
    descripcion: 'Alza térmica en excitatriz LM (98.5 °C vs 82.3 °C lado libre) y tendencia al alza en Dynamox.',
    accion: 'Control termográfico semanal y verificación de lubricación.',
    foto: '',
    estado: 'ACTIVO',
    fechaResuelto: '',
    notaCierre: ''
  },
  {
    id: 'H-1003',
    area: 'AR52',
    equipo: 'MH2706',
    componente: 'Reductor Principal',
    tecnica: 'Termografía',
    severidad: 'CRITICA',
    aviso: 'A1 15984142',
    fechaDeteccion: '2026-11-27',
    freqDias: 7,
    proximoSeg: '2026-12-04',
    descripcion: 'Temperatura de carcasa de reductor sobre 100 °C en operación plena.',
    accion: 'Revisar nivel/estado de aceite y enfriamiento.',
    foto: '',
    estado: 'ACTIVO',
    fechaResuelto: '',
    notaCierre: ''
  },
  {
    id: 'H-1004',
    area: 'AR84',
    equipo: 'MH27306',
    componente: 'Estructura / Conjunto Motriz',
    tecnica: 'Vibraciones',
    severidad: 'ALTA',
    aviso: '',
    fechaDeteccion: '2026-11-27',
    freqDias: 7,
    proximoSeg: '2026-12-04',
    descripcion: 'Debilidad estructural en base y vibración global al alza en espectro.',
    accion: 'Inspección de pernos de anclaje y refuerzo estructural.',
    foto: '',
    estado: 'ACTIVO',
    fechaResuelto: '',
    notaCierre: ''
  }
];

const NODE_HALLAZGOS = 'moncon_hallazgos_v4';
const LEGACY_NODE_HALLAZGOS = 'moncon_hallazgos_v3';
const NODE_HALLAZGOS_META = 'moncon_hallazgos_meta_v4';
const NODE_CICLOS_CONFIG = 'moncon_ciclos_config_v3';
let findings = [];
let ciclosConfig = {};
let editingId = null;
let resolvingId = null;
let followupId = null;
let currentPhotoBase64 = '';
let currentTab = 'activos';
let quickFilterMode = 'ALL';

const ANALYSIS_PERIOD_KEY = 'moncon_hallazgos_period_v1';
let analysisPeriod = 'ALL';

function loadAnalysisPeriod() {
  try {
    const raw = localStorage.getItem(ANALYSIS_PERIOD_KEY);
    if (['ALL', '12', '6', '3'].includes(raw)) analysisPeriod = raw;
  } catch (err) {
    console.warn('No se pudo leer el periodo de análisis:', err);
  }
}

function setAnalysisPeriod(value) {
  analysisPeriod = ['ALL', '12', '6', '3'].includes(String(value)) ? String(value) : 'ALL';
  try {
    localStorage.setItem(ANALYSIS_PERIOD_KEY, analysisPeriod);
  } catch (err) {
    console.warn('No se pudo guardar el periodo de análisis:', err);
  }
  const sel = document.getElementById('analysisPeriod');
  if (sel) sel.value = analysisPeriod;
  renderRankingTable();
}

function analysisStartDate() {
  if (analysisPeriod === 'ALL') return '';
  const refStr = (document.getElementById('todayRefInput') || {}).value || todayISO();
  const ref = new Date(refStr + 'T00:00:00');
  const base = isNaN(ref.getTime()) ? new Date() : ref;
  const start = new Date(base.getFullYear(), base.getMonth() - (Number(analysisPeriod) - 1), 1);
  return formatDateLocal(start);
}

function analysisFindings() {
  const start = analysisStartDate();
  if (!start) return findings;
  return findings.filter(f => String(f.fechaDeteccion || '') >= start);
}

function analysisMonthCount() {
  if (analysisPeriod !== 'ALL') return Number(analysisPeriod);
  const dates = findings
    .map(f => String(f.fechaDeteccion || ''))
    .filter(d => /^\d{4}-\d{2}/.test(d))
    .sort();
  if (!dates.length) return 12;

  const first = new Date(dates[0] + 'T00:00:00');
  const refStr = (document.getElementById('todayRefInput') || {}).value || todayISO();
  const ref = new Date(refStr + 'T00:00:00');
  if (isNaN(first.getTime()) || isNaN(ref.getTime())) return 12;

  const diff = (ref.getFullYear() - first.getFullYear()) * 12 + (ref.getMonth() - first.getMonth()) + 1;
  return Math.max(1, Math.min(24, diff));
}

loadAnalysisPeriod();

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('todayRefInput').value = todayISO();
  refreshFreqHints();

  function startFirebaseData() {
    loadFindings();
    loadCiclosConfig();
  }

  if (window.MonconAuth && window.MonconAuth.user) {
    startFirebaseData();
  } else {
    document.addEventListener('moncon-auth-ready', startFirebaseData, { once: true });
  }
  const periodSel = document.getElementById('analysisPeriod');
  if (periodSel) periodSel.value = analysisPeriod;
  populateDatalistAndFilters();
  renderAll();

  document.getElementById('todayRefInput').addEventListener('change', renderAll);
  document.getElementById('searchInput').addEventListener('input', debounce(renderAll, 200));
  document.getElementById('areaFilter').addEventListener('change', renderAll);
  document.getElementById('origenFilter').addEventListener('change', renderAll);
  document.getElementById('sevFilter').addEventListener('change', renderAll);
  document.getElementById('techFilter').addEventListener('change', renderAll);
  document.getElementById('importFileInput').addEventListener('change', handleImportFile);
});

function loadCiclosConfig() {
  onValue(ref(db, NODE_CICLOS_CONFIG), (snapshot) => {
    ciclosConfig = snapshot.val() || {};
  }, (err) => {
    console.error('Error leyendo configuración de ciclos:', err);
  });
}

// Estado último sincronizado por id (solo equipos MH), para escribir solo lo que cambió.
let syncedById = new Map();
let migrationRunning = false;

function loadFindings() {
  onValue(ref(db, NODE_HALLAZGOS), async (snapshot) => {
    const data = snapshot.val();
    if (data) {
      const list = Array.isArray(data) ? data : Object.values(data);
      // Solo se conservan equipos MH; el resto se descarta de la vista.
      findings = list.filter(f => f && isValidMhCode(f.equipo));
      syncedById = new Map(findings.map(f => [f.id, JSON.stringify(f)]));
    } else {
      if (await migrateLegacyFindings()) return;
      // Los datos de ejemplo solo se cargan de forma explícita con ?demo=1.
      const demo = new URLSearchParams(window.location.search).get('demo') === '1';
      findings = demo ? [...INITIAL_FINDINGS] : [];
      syncedById = new Map(findings.map(f => [f.id, JSON.stringify(f)]));
      if (demo) {
        const updates = {};
        INITIAL_FINDINGS.forEach(f => { updates[f.id] = f; });
        update(ref(db, NODE_HALLAZGOS), updates).catch(err => notifyUser('Error al cargar datos de ejemplo: ' + err.message));
      }
    }
    populateDatalistAndFilters();
    renderAll();
  }, (err) => {
    console.error('Error sincronizando hallazgos con Firebase:', err);
  });
}

// Copia única de la bitácora legada (moncon_hallazgos_v3) a registros por id.
async function migrateLegacyFindings() {
  const role = window.MonconAuth && window.MonconAuth.role;
  if (role !== 'administrador' && role !== 'analista') return false;
  if (migrationRunning) return true;
  migrationRunning = true;
  try {
    const metaSnap = await get(ref(db, NODE_HALLAZGOS_META));
    if (metaSnap.val() && metaSnap.val().migrado) return false;

    const legacySnap = await get(ref(db, LEGACY_NODE_HALLAZGOS));
    const legacy = legacySnap.val();
    const list = legacy
      ? (Array.isArray(legacy) ? legacy : Object.values(legacy)).filter(f => f && isValidMhCode(f.equipo))
      : [];

    const updates = {};
    list.forEach((f, i) => {
      const id = f.id || `H-${Date.now()}-${i}`;
      updates[id] = { ...f, id };
    });
    if (Object.keys(updates).length) await update(ref(db, NODE_HALLAZGOS), updates);
    await set(ref(db, NODE_HALLAZGOS_META), { migrado: true, origen: LEGACY_NODE_HALLAZGOS, fecha: Date.now(), registros: list.length });

    if (list.length) window.MonconAudit?.log('hallazgos', 'migracion', LEGACY_NODE_HALLAZGOS, `${list.length} registros copiados a ${NODE_HALLAZGOS}`);
    return list.length > 0;
  } catch (err) {
    console.error('Error migrando hallazgos:', err);
    notifyUser('No se pudo migrar la bitácora: ' + err.message);
    return false;
  } finally {
    migrationRunning = false;
  }
}

function saveFindings() {
  // Refuerzo: nunca guardar registros que no empiecen con MH.
  findings = findings.filter(f => f && isValidMhCode(f.equipo));
  findings.forEach(f => {
    if (!f.id) f.id = 'H-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    // Firebase no admite . # $ [ ] / en las claves.
    f.id = String(f.id).replace(/[.#$\[\]\/]/g, '-');
  });

  const updates = {};
  const events = [];
  const nextIds = new Set();

  findings.forEach(f => {
    nextIds.add(f.id);
    const json = JSON.stringify(f);
    const prev = syncedById.get(f.id);
    if (prev === json) return;
    updates[f.id] = f;
    events.push(prev === undefined
      ? { tipo: 'crear', nuevo: f }
      : { tipo: 'modificar', previo: JSON.parse(prev), nuevo: f });
  });

  syncedById.forEach((prevJson, id) => {
    if (nextIds.has(id)) return;
    updates[id] = null;
    events.push({ tipo: 'eliminar', previo: JSON.parse(prevJson) });
  });

  if (!events.length) return;

  const nextMap = new Map(findings.map(f => [f.id, JSON.stringify(f)]));
  update(ref(db, NODE_HALLAZGOS), updates)
    .then(() => {
      syncedById = nextMap;
      auditFindingEvents(events);
    })
    .catch(err => notifyUser('Error al sincronizar con Firebase: ' + err.message));
}

function auditFindingEvents(events) {
  if (!window.MonconAudit) return;
  if (events.length > 25) {
    window.MonconAudit.log('hallazgos', 'lote', 'bitácora', `${events.length} cambios sincronizados en lote`);
    return;
  }
  events.forEach(ev => {
    const r = ev.nuevo || ev.previo;
    const entidad = `${r.id} · ${r.equipo || ''}`;
    let detalle = String(r.descripcion || '');
    if (ev.tipo === 'modificar' && ev.previo.estado !== ev.nuevo.estado) {
      detalle = `Estado ${ev.previo.estado || '—'} → ${ev.nuevo.estado || '—'}`;
    }
    window.MonconAudit.log('hallazgos', ev.tipo, entidad, detalle);
  });
}

function populateDatalistAndFilters() {
  const eqKeys = Object.keys(EQ_AREA_MAP).filter(k => k.startsWith('MH')).sort();
  document.getElementById('eqList').innerHTML = eqKeys.map(eq => `<option value="${eq}">${EQ_AREA_MAP[eq]}</option>`).join('');

  const areas = Array.from(new Set([
    ...Object.values(EQ_AREA_MAP),
    ...findings.map(f => f.area)
  ].filter(Boolean))).sort();

  const areaSel = document.getElementById('areaFilter');
  const prev = areaSel.value;
  areaSel.innerHTML = '<option value="ALL">Todas las Áreas</option>' + areas.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
  if (areas.includes(prev)) areaSel.value = prev;
}

function autoFillArea(val) {
  const eq = val.trim().toUpperCase();
  if (EQ_AREA_MAP[eq]) {
    document.getElementById('fArea').value = EQ_AREA_MAP[eq];
  }
}

// ============================================================================
// RENDERIZADO PRINCIPAL
// ============================================================================
function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
function renderAll() {
  // Refuerzo final: la vista nunca muestra ni cuenta equipos que no sean MH.
  findings = findings.filter(f => f && isValidMhCode(f.equipo));
  const todayStr = document.getElementById('todayRefInput').value || todayISO();
  const activos = findings.filter(f => f.estado === 'ACTIVO');
  const resueltos = findings.filter(f => f.estado === 'RESUELTO');

  const criticos = activos.filter(f => f.severidad === 'CRITICA').length;
  const segVenc = activos.filter(f => f.proximoSeg && f.proximoSeg <= todayStr).length;
  const uniqueEqs = new Set(findings.map(f => f.equipo)).size;

  document.getElementById('kpiActivos').textContent = activos.length;
  document.getElementById('kpiCriticos').textContent = criticos;
  document.getElementById('kpiSegVencido').textContent = segVenc;
  document.getElementById('kpiResueltos').textContent = resueltos.length;
  document.getElementById('kpiEquiposHist').textContent = uniqueEqs;

  document.getElementById('badgeActivosCount').textContent = activos.length;
  document.getElementById('badgeResueltosCount').textContent = resueltos.length;

  renderActivosCards(activos, todayStr);
  renderHistoricoTable(resueltos);
  renderRankingTable();
}

function applyCommonFilters(list) {
  const q = document.getElementById('searchInput').value.trim().toLowerCase();
  const area = document.getElementById('areaFilter').value;
  const origen = document.getElementById('origenFilter').value;
  const sev = document.getElementById('sevFilter').value;
  const tech = document.getElementById('techFilter').value;
  const todayStr = document.getElementById('todayRefInput').value || todayISO();

  return list.filter(f => {
    if (area !== 'ALL' && f.area !== area) return false;
    if (origen !== 'ALL' && (f.origen || 'TERRENO') !== origen) return false;
    if (sev !== 'ALL' && f.severidad !== sev) return false;
    if (tech !== 'ALL' && f.tecnica !== tech) return false;

    if (quickFilterMode === 'CRITICOS' && f.severidad !== 'CRITICA') return false;
    if (quickFilterMode === 'SEGUIMIENTO_HOY' && !(f.proximoSeg && f.proximoSeg <= todayStr)) return false;

    if (q) {
      const segs = getSeguimientos(f).map(s => s.nota).join(' ');
      const hay = `${f.equipo} ${f.area} ${f.componente} ${f.descripcion} ${f.aviso} ${f.accion} ${f.notaCierre} ${origenLabel(f.origen || 'TERRENO')} ${segs}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderActivosCards(activos, todayStr) {
  const filtered = applyCommonFilters(activos);

  // Ordenar por próximo seguimiento más urgente primero, luego severidad
  filtered.sort((a, b) => (a.proximoSeg || '9999').localeCompare(b.proximoSeg || '9999'));

  const grid = document.getElementById('activosGrid');
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full glass-card rounded-2xl p-10 text-center space-y-2">
        <i class="fa-solid fa-circle-check text-emerald-700 text-3xl"></i>
        <p class="text-sm font-bold text-slate-900">No hay condiciones activas con los filtros seleccionados</p>
        <p class="text-xs text-slate-500">Haz clic en "+ Nuevo Hallazgo" para registrar un dato de terreno o revisa el Histórico de Resueltos.</p>
      </div>`;
    return;
  }

  grid.innerHTML = filtered.map(f => {
    let sevBadge = '';
    let borderClass = 'border-slate-200';
    if (f.severidad === 'CRITICA') {
      sevBadge = '<span class="px-1 py-0 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[9px] font-bold">CRÍTICA</span>';
      borderClass = 'border-rose-200';
    } else if (f.severidad === 'ALTA') {
      sevBadge = '<span class="px-1 py-0 rounded bg-amber-100 text-amber-700 border border-amber-300 text-[9px] font-bold">ALTA</span>';
      borderClass = 'border-amber-200';
    } else {
      sevBadge = '<span class="px-1 py-0 rounded bg-sky-100 text-sky-700 border border-sky-200 text-[9px] font-bold">MEDIA</span>';
    }

    const freq = Math.max(1, Math.min(365, Number(f.freqDias) || 7));
    const isDue = f.proximoSeg && f.proximoSeg <= todayStr;
    const segBadge = isDue
      ? `<span class="text-purple-700 font-bold"><i class="fa-solid fa-bell mr-0.5"></i>${escapeHtml(f.proximoSeg)}</span>`
      : `<span>Próx. ${escapeHtml(f.proximoSeg || '—')}</span>`;

    const thumbHtml = f.foto
      ? `<img src="${escapeHtml(f.foto)}" alt="Evidencia ${escapeHtml(f.equipo)}" class="w-full h-full object-cover" />`
      : `<i class="fa-solid fa-camera text-slate-400"></i>`;

    // Contar cuántas veces ha fallado este equipo en total
    const totalHistEq = findings.filter(x => x.equipo === f.equipo).length;
    const lastSeg = lastFollowup(f);
    const lastSegText = lastSeg && lastSeg.nota.length > 160 ? lastSeg.nota.slice(0, 160) + '…' : (lastSeg ? lastSeg.nota : '');

    return `
      <article onclick="openFindingDetail(${jsArg(f.id)})" class="glass-card rounded-lg px-2.5 py-2 border ${borderClass} flex items-center gap-2 cursor-pointer hover:shadow-md hover:border-sky-300 transition" title="Ver detalle del hallazgo">
        <div class="w-9 h-9 flex-shrink-0 rounded-md overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center">
          ${thumbHtml}
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="px-1 py-0 rounded bg-slate-100 text-slate-500 font-bold text-[9px] mono">${escapeHtml(f.area)}</span>
            <span class="text-xs font-extrabold text-slate-900 mono">${escapeHtml(f.equipo)}</span>
            ${sevBadge}
            <span class="ml-auto inline-flex items-center gap-1 text-[9px] text-slate-400 whitespace-nowrap">
              <i class="fa-solid fa-clock-rotate-left"></i>${totalHistEq}
              <i class="fa-solid fa-chevron-right text-[8px] text-sky-600"></i>
            </span>
          </div>
          <div class="text-[10px] text-amber-700 truncate leading-tight mt-0.5">
            <i class="fa-solid fa-cog mr-0.5 text-[9px]"></i>${escapeHtml(f.componente)}
            <span class="text-slate-400 mx-0.5">·</span><span class="text-slate-500 font-normal">${escapeHtml(f.tecnica)}</span>
          </div>
          <p class="text-[10px] text-slate-600 leading-tight line-clamp-1 mt-0.5">${escapeHtml(f.descripcion)}</p>
          <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0 text-[9px] text-slate-400 leading-tight mt-0.5">
            <span class="mono"><i class="fa-regular fa-calendar mr-0.5"></i>${escapeHtml(f.fechaDeteccion)}</span>
            ${f.aviso ? `<span class="text-blue-600 font-semibold mono">${escapeHtml(f.aviso)}</span>` : ''}
            ${f.syncCiclos !== false ? `<span class="text-purple-600 font-semibold"><i class="fa-solid fa-arrows-rotate mr-0.5"></i>${freq}D</span>` : ''}
            ${segBadge}
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function openFindingDetail(id) {
  const f = findings.find(x => x.id === id);
  if (!f) return;

  const freq = Math.max(1, Math.min(365, Number(f.freqDias) || 7));
  const totalHistEq = findings.filter(x => x.equipo === f.equipo).length;
  const sevBadge = f.severidad === 'CRITICA'
    ? '<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold">🔴 CRÍTICA</span>'
    : (f.severidad === 'ALTA'
      ? '<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-700 border border-amber-300 text-[10px] font-bold">🟠 ALTA</span>'
      : '<span class="px-2 py-0.5 rounded bg-sky-100 text-sky-700 border border-sky-200 text-[10px] font-bold">🟡 MEDIA</span>');
  const estadoBadge = f.estado === 'ACTIVO'
    ? '<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-700 border border-amber-200 text-[10px] font-bold">ACTIVO</span>'
    : '<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold">RESUELTO</span>';

  const seguimientos = getSeguimientos(f).slice().sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  const seguimientosHtml = seguimientos.length
    ? seguimientos.map(s => `
        <div class="border-l-2 border-sky-200 pl-2.5 py-0.5">
          <div class="text-[10px] font-bold text-slate-700 mono">${escapeHtml(s.fecha)}${s.proximo ? ` <span class="font-normal text-slate-400">· próx. ${escapeHtml(s.proximo)}</span>` : ''}</div>
          <div class="text-[11px] text-slate-600">${escapeHtml(s.nota)}</div>
        </div>
      `).join('')
    : '<p class="text-[11px] text-slate-500">Sin seguimientos registrados aún.</p>';

  const photoHtml = f.foto
    ? `<img src="${escapeHtml(f.foto)}" loading="lazy" decoding="async" onclick="openPhotoViewer(${jsArg(f.id)})" class="w-full max-h-64 object-cover rounded-xl border border-slate-200 cursor-pointer hover:opacity-95" alt="Evidencia ${escapeHtml(f.equipo)}" />`
    : `<div class="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500"><i class="fa-solid fa-camera mr-1.5"></i>Sin foto referencial</div>`;

  const actions = f.estado === 'ACTIVO'
    ? `
      <button onclick="postponeFindingFromDetail(${jsArg(f.id)})" class="px-3 py-1.5 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 text-xs font-semibold"><i class="fa-solid fa-forward-step mr-1"></i>+${freq}d</button>
      <button onclick="followupFindingFromDetail(${jsArg(f.id)})" class="px-3 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-xs font-semibold"><i class="fa-solid fa-notes-medical mr-1"></i>Seguimiento</button>
      <button onclick="resolveFindingFromDetail(${jsArg(f.id)})" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"><i class="fa-solid fa-check mr-1"></i>Resolver</button>
    `
    : `
      <button onclick="reopenFindingFromDetail(${jsArg(f.id)})" class="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-xs font-semibold"><i class="fa-solid fa-rotate-left mr-1"></i>Reabrir</button>
    `;

  document.getElementById('findingDetailTitle').textContent = `${f.equipo} · ${f.area}`;
  document.getElementById('findingDetailSub').textContent = `${f.componente} · ${f.tecnica} · ${origenLabel(f.origen || 'TERRENO')} · Detectado ${f.fechaDeteccion}`;

  document.getElementById('findingDetailBody').innerHTML = `
    <div class="flex flex-wrap items-center gap-2">
      ${sevBadge}
      ${estadoBadge}
      ${f.aviso ? `<span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold mono">${escapeHtml(f.aviso)}</span>` : ''}
      ${f.syncCiclos !== false ? `<span class="px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-semibold"><i class="fa-solid fa-arrows-rotate mr-1"></i>Ciclos ${freq}D</span>` : ''}
    </div>

    ${photoHtml}

    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
      <div class="rounded-lg bg-sky-50 border border-sky-200 py-2">
        <div class="text-sm font-extrabold text-sky-700 mono">${escapeHtml(f.fechaDeteccion)}</div>
        <div class="text-[9px] uppercase font-semibold text-sky-700/80">Detección</div>
      </div>
      <div class="rounded-lg bg-purple-50 border border-purple-200 py-2">
        <div class="text-sm font-extrabold text-purple-700 mono">${escapeHtml(f.proximoSeg || '—')}</div>
        <div class="text-[9px] uppercase font-semibold text-purple-700/80">Próximo control</div>
      </div>
      <div class="rounded-lg bg-slate-50 border border-slate-200 py-2">
        <div class="text-sm font-extrabold text-slate-700 mono">${freq} días</div>
        <div class="text-[9px] uppercase font-semibold text-slate-500">Frecuencia</div>
      </div>
      <div class="rounded-lg bg-slate-50 border border-slate-200 py-2">
        <div class="text-sm font-extrabold text-slate-700 mono">${totalHistEq}</div>
        <div class="text-[9px] uppercase font-semibold text-slate-500">Registros equipo</div>
      </div>
    </div>

    <div>
      <h4 class="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-1">Descripción del hallazgo</h4>
      <p class="text-xs text-slate-700 leading-relaxed">${escapeHtml(f.descripcion)}</p>
    </div>

    ${f.accion ? `<div><h4 class="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-1">Plan / Acción recomendada</h4><p class="text-[11px] text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-200 leading-relaxed">${escapeHtml(f.accion)}</p></div>` : ''}

    ${f.estado === 'RESUELTO' && f.notaCierre ? `<div><h4 class="text-[10px] uppercase tracking-wider font-bold text-emerald-700 mb-1">Cierre (${escapeHtml(f.fechaResuelto || '')})</h4><p class="text-[11px] text-emerald-700 bg-emerald-50 p-2.5 rounded-lg border border-emerald-200 leading-relaxed">${escapeHtml(f.notaCierre)}</p></div>` : ''}

    <div>
      <h4 class="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-1.5">Memoria de seguimiento (${seguimientos.length})</h4>
      <div class="space-y-2 max-h-48 overflow-y-auto pr-1">${seguimientosHtml}</div>
    </div>

    <div class="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-200">
      <button onclick="openEquipmentHistory(${jsArg(f.equipo)})" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"><i class="fa-solid fa-clock-rotate-left mr-1"></i>Historial equipo</button>
      <button onclick="editFindingFromDetail(${jsArg(f.id)})" data-roles="administrador,analista" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"><i class="fa-solid fa-pen mr-1"></i>Editar</button>
      <span data-roles="administrador,analista" class="contents">${actions}</span>
      <button onclick="closeModal('findingDetailModal')" class="px-3 py-1.5 rounded-lg text-xs bg-slate-100 text-slate-500">Cerrar</button>
    </div>
  `;

  document.getElementById('findingDetailModal').classList.remove('hidden');
}

function editFindingFromDetail(id) {
  closeModal('findingDetailModal');
  openEditFindingModal(id);
}

function followupFindingFromDetail(id) {
  closeModal('findingDetailModal');
  openFollowupModal(id);
}

function postponeFindingFromDetail(id) {
  closeModal('findingDetailModal');
  postponeFollowup(id);
}

function resolveFindingFromDetail(id) {
  closeModal('findingDetailModal');
  openResolveModal(id);
}

function reopenFindingFromDetail(id) {
  closeModal('findingDetailModal');
  reopenFinding(id);
}

function renderHistoricoTable(resueltos) {
  const filtered = applyCommonFilters(resueltos);
  filtered.sort((a, b) => (b.fechaResuelto || '').localeCompare(a.fechaResuelto || ''));

  const tbody = document.getElementById('historicoTableBody');
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="py-8 text-center text-slate-500">Aún no hay hallazgos marcados como resueltos en esta vista.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(f => `
    <tr class="hover:bg-slate-100 transition">
      <td class="py-2.5 px-3.5">
        ${f.foto
          ? `<img src="${escapeHtml(f.foto)}" loading="lazy" decoding="async" onclick="openPhotoViewer(${jsArg(f.id)})" class="w-12 h-10 object-cover rounded border border-slate-200 cursor-pointer hover:scale-110 transition" />`
          : '<span class="text-slate-500 text-[10px]">Sin foto</span>'}
      </td>
      <td class="py-2.5 px-3 font-semibold text-slate-500 mono">${escapeHtml(f.area)}</td>
      <td class="py-2.5 px-3">
        <button onclick="openEquipmentHistory(${jsArg(f.equipo)})" class="font-bold text-slate-900 hover:text-blue-600 mono underline decoration-slate-300">${escapeHtml(f.equipo)}</button>
      </td>
      <td class="py-2.5 px-3 text-amber-700 font-medium">${escapeHtml(f.componente)}</td>
      <td class="py-2.5 px-3 text-slate-500">${escapeHtml(f.tecnica)}</td>
      <td class="py-2.5 px-3 max-w-[240px] truncate text-slate-500" title="${escapeHtml(f.descripcion)}">${escapeHtml(f.descripcion)}</td>
      <td class="py-2.5 px-3 mono text-slate-500 whitespace-nowrap">${escapeHtml(f.fechaDeteccion)}</td>
      <td class="py-2.5 px-3 mono text-emerald-700 font-bold whitespace-nowrap">${escapeHtml(f.fechaResuelto)}</td>
      <td class="py-2.5 px-3 max-w-[240px] truncate text-emerald-200/90" title="${escapeHtml(f.notaCierre)}">${escapeHtml(f.notaCierre)}</td>
      <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-1" data-roles="administrador,analista">
        <button onclick="reopenFinding(${jsArg(f.id)})" title="Reabrir condición (volver a Activos)" class="px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-[11px]">
          <i class="fa-solid fa-rotate-left"></i>
        </button>
        <button onclick="deleteFinding(${jsArg(f.id)})" title="Eliminar registro" class="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px]">
          <i class="fa-solid fa-trash"></i>
        </button>
      </td>
    </tr>
  `).join('');
}

function buildEquipmentRanking(list = findings) {
  const map = new Map();
  for (const f of list) {
    if (!map.has(f.equipo)) {
      map.set(f.equipo, {
        equipo: f.equipo,
        area: f.area,
        total: 0,
        activos: 0,
        resueltos: 0,
        criticos: 0,
        criticosActivos: 0,
        ultimo: '',
        origenes: emptyOrigenCounts(),
        componentes: {},
        tecnicas: {}
      });
    }
    const item = map.get(f.equipo);
    item.total++;
    if (f.estado === 'ACTIVO') item.activos++;
    else item.resueltos++;
    if (f.severidad === 'CRITICA') {
      item.criticos++;
      if (f.estado === 'ACTIVO') item.criticosActivos++;
    }
    if (String(f.fechaDeteccion || '') > item.ultimo) item.ultimo = f.fechaDeteccion || '';
    item.origenes[f.origen || 'TERRENO']++;

    const comp = f.componente || 'General';
    item.componentes[comp] = (item.componentes[comp] || 0) + 1;
    item.tecnicas[f.tecnica] = (item.tecnicas[f.tecnica] || 0) + 1;
  }

  return Array.from(map.values())
    .map(item => ({
      ...item,
      tasaResolucion: item.total ? Math.round((item.resueltos / item.total) * 100) : 0
    }))
    .sort((a, b) => b.total - a.total || b.activos - a.activos);
}

function buildAreaSummary(list = findings) {
  const map = new Map();
  for (const f of list) {
    const area = f.area || 'SIN ÁREA';
    if (!map.has(area)) {
      map.set(area, {
        area,
        total: 0,
        activos: 0,
        resueltos: 0,
        criticos: 0,
        criticosActivos: 0,
        origenes: emptyOrigenCounts(),
        equipos: new Map(),
        componentes: new Map()
      });
    }
    const item = map.get(area);
    item.total++;
    if (f.estado === 'ACTIVO') item.activos++;
    else item.resueltos++;
    if (f.severidad === 'CRITICA') {
      item.criticos++;
      if (f.estado === 'ACTIVO') item.criticosActivos++;
    }
    item.origenes[f.origen || 'TERRENO']++;
    item.equipos.set(f.equipo, (item.equipos.get(f.equipo) || 0) + 1);
    const comp = f.componente || 'General';
    item.componentes.set(comp, (item.componentes.get(comp) || 0) + 1);
  }

  return Array.from(map.values()).map(item => {
    const topEq = Array.from(item.equipos.entries()).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
    const topComp = Array.from(item.componentes.entries()).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
    return {
      area: item.area,
      total: item.total,
      activos: item.activos,
      resueltos: item.resueltos,
      criticos: item.criticos,
      criticosActivos: item.criticosActivos,
      origenes: item.origenes,
      tasaResolucion: item.total ? Math.round((item.resueltos / item.total) * 100) : 0,
      equiposCount: item.equipos.size,
      topEquipo: topEq[0],
      topEquipoN: topEq[1],
      topComponente: topComp[0],
      topComponenteN: topComp[1]
    };
  }).sort((a, b) => b.total - a.total || b.activos - a.activos);
}

const MONTH_LABELS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function monthKey(dateStr) {
  const s = String(dateStr || '');
  return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : '';
}

function buildMonthlyTrend(months = 6, list = null) {
  const source = Array.isArray(list) ? list : findings;
  const refStr = (document.getElementById('todayRefInput') || {}).value || todayISO();
  const ref = new Date(refStr + 'T00:00:00');
  const base = isNaN(ref.getTime()) ? new Date() : ref;
  const buckets = [];

  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    buckets.push({
      key,
      label: MONTH_LABELS[d.getMonth()],
      year: d.getFullYear(),
      detectados: 0,
      resueltos: 0,
      activos: 0,
      criticos: 0
    });
  }

  const map = new Map(buckets.map(b => [b.key, b]));
  for (const f of source) {
    const detectBucket = map.get(monthKey(f.fechaDeteccion));
    if (detectBucket) {
      detectBucket.detectados++;
      if (f.estado === 'ACTIVO') detectBucket.activos++;
      if (f.severidad === 'CRITICA') detectBucket.criticos++;
    }
    if (f.estado === 'RESUELTO') {
      const resolveBucket = map.get(monthKey(f.fechaResuelto));
      if (resolveBucket) resolveBucket.resueltos++;
    }
  }

  return buckets;
}

function buildTechniqueSummary(list = findings) {
  const map = new Map();
  for (const f of list) {
    const tecnica = f.tecnica || 'Sin técnica';
    if (!map.has(tecnica)) {
      map.set(tecnica, { tecnica, total: 0, activos: 0, resueltos: 0, criticos: 0, equipos: new Set() });
    }
    const item = map.get(tecnica);
    item.total++;
    if (f.estado === 'ACTIVO') item.activos++;
    else item.resueltos++;
    if (f.severidad === 'CRITICA') item.criticos++;
    item.equipos.add(f.equipo);
  }

  return Array.from(map.values())
    .map(item => ({ ...item, equiposCount: item.equipos.size }))
    .sort((a, b) => b.total - a.total || b.activos - a.activos);
}

function trendChartMarkup(trend, barMaxPx = 96) {
  const maxVal = Math.max(1, ...trend.map(m => Math.max(m.detectados, m.resueltos)));
  return `
    <div class="flex items-end justify-between gap-2">
      ${trend.map(m => {
        const hD = Math.round((m.detectados / maxVal) * barMaxPx);
        const hR = Math.round((m.resueltos / maxVal) * barMaxPx);
        return `
          <div class="flex-1 flex flex-col items-center justify-end gap-1">
            <div class="flex items-end justify-center gap-1" style="height:${barMaxPx}px">
              <div class="w-2.5 sm:w-3 bg-sky-500 rounded-t" style="height:${hD}px" title="${m.detectados} detectados"></div>
              <div class="w-2.5 sm:w-3 bg-emerald-500 rounded-t" style="height:${hR}px" title="${m.resueltos} resueltos"></div>
            </div>
            <span class="text-[10px] font-bold text-slate-600 mono">${m.detectados}/${m.resueltos}</span>
            <span class="text-[10px] font-semibold text-slate-500">${escapeHtml(m.label)}</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderTrendAndTechnique() {
  const source = analysisFindings();
  const months = analysisMonthCount();
  const trend = buildMonthlyTrend(months, source);
  const subtitle = document.getElementById('trendSubtitle');
  if (subtitle) {
    subtitle.textContent = analysisPeriod === 'ALL'
      ? `Histórico completo (${months} mes${months === 1 ? '' : 'es'}) — detectados vs. resueltos.`
      : `Hallazgos detectados vs. resueltos en los últimos ${months} meses.`;
  }
  const chartEl = document.getElementById('trendChart');
  const summaryEl = document.getElementById('trendSummary');
  const techEl = document.getElementById('techniqueSummary');
  if (!chartEl || !summaryEl || !techEl) return;

  chartEl.innerHTML = trendChartMarkup(trend);

  const totalD = trend.reduce((acc, m) => acc + m.detectados, 0);
  const totalR = trend.reduce((acc, m) => acc + m.resueltos, 0);
  const balance = totalR - totalD;
  const balanceCls = balance >= 0 ? 'text-emerald-700' : 'text-rose-700';

  summaryEl.innerHTML = `
    <div class="rounded-lg bg-sky-50 border border-sky-200 py-2">
      <div class="text-lg font-extrabold text-sky-700 mono">${totalD}</div>
      <div class="text-[9px] uppercase font-semibold text-sky-700/80">Detectados (${months}M)</div>
    </div>
    <div class="rounded-lg bg-emerald-50 border border-emerald-200 py-2">
      <div class="text-lg font-extrabold text-emerald-700 mono">${totalR}</div>
      <div class="text-[9px] uppercase font-semibold text-emerald-700/80">Resueltos (${months}M)</div>
    </div>
    <div class="rounded-lg bg-slate-50 border border-slate-200 py-2">
      <div class="text-lg font-extrabold ${balanceCls} mono">${balance > 0 ? '+' : ''}${balance}</div>
      <div class="text-[9px] uppercase font-semibold text-slate-500">Balance cierre</div>
    </div>
  `;

  const techniques = buildTechniqueSummary(source);
  if (!techniques.length) {
    techEl.innerHTML = '<p class="text-xs text-slate-500 py-4 text-center">Sin hallazgos para analizar por técnica.</p>';
    return;
  }

  const maxTech = Math.max(1, ...techniques.map(t => t.total));
  techEl.innerHTML = techniques.map(t => `
    <div>
      <div class="flex items-center justify-between gap-2 text-[11px]">
        <span class="font-semibold text-slate-700">${escapeHtml(t.tecnica)}</span>
        <span class="mono text-slate-500">
          ${t.total} total · ${t.activos} activos${t.criticos ? ` · ${t.criticos} crít.` : ''}
        </span>
      </div>
      <div class="h-2 mt-1 rounded-full bg-slate-100 overflow-hidden">
        <div class="h-full rounded-full bg-sky-500" style="width:${Math.round((t.total / maxTech) * 100)}%"></div>
      </div>
    </div>
  `).join('');
}

function renderRankingTable() {
  renderTrendAndTechnique();
  const filtered = analysisFindings();
  const list = buildEquipmentRanking(filtered);

  document.getElementById('rankingTableBody').innerHTML = list.map((item, idx) => {
    const compSummary = Object.entries(item.componentes)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `<span class="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-700 mr-1 mb-1">${escapeHtml(k)} (${v})</span>`)
      .join('');

    const techSummary = Object.entries(item.tecnicas)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${escapeHtml(k)}: ${v}`)
      .join(' · ');

    const originSummaryText = originSummary(item.origenes);

    return `
      <tr class="hover:bg-slate-100">
        <td class="py-3 px-3 font-bold text-slate-500 mono">${idx + 1}</td>
        <td class="py-3 px-3 font-semibold text-slate-500 mono">${escapeHtml(item.area)}</td>
        <td class="py-3 px-3 font-extrabold text-slate-900 mono">${escapeHtml(item.equipo)}</td>
        <td class="py-3 px-3 text-center"><span class="px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-700 font-bold mono">${item.total}</span></td>
        <td class="py-3 px-3 text-center"><span class="px-2 py-0.5 rounded bg-amber-100 text-amber-700 font-bold mono">${item.activos}</span></td>
        <td class="py-3 px-3 text-center"><span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold mono">${item.resueltos}</span></td>
        <td class="py-3 px-3">${compSummary}</td>
        <td class="py-3 px-3 text-slate-500">${techSummary}</td>
        <td class="py-3 px-3 text-slate-500 text-[11px]">${originSummaryText || '—'}</td>
        <td class="py-3 px-3 text-right">
          <button onclick="openEquipmentHistory(${jsArg(item.equipo)})" class="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-blue-700 font-semibold">
            Ver Historial
          </button>
        </td>
      </tr>
    `;
  }).join('');

  const areaGrid = document.getElementById('areaSummaryGrid');
  const areaList = buildAreaSummary(filtered);
  if (!areaList.length) {
    areaGrid.innerHTML = '<p class="col-span-full text-xs text-slate-500 py-4 text-center">Sin hallazgos registrados para el periodo seleccionado.</p>';
    return;
  }

  areaGrid.innerHTML = areaList.map(a => `
    <div onclick="openAreaDetail(${jsArg(a.area)})" class="rounded-xl border border-slate-200 bg-white p-3 space-y-2 cursor-pointer hover:border-sky-400 hover:shadow-md transition">
      <div class="flex items-center justify-between gap-2">
        <span class="text-sm font-extrabold text-slate-900 mono">${escapeHtml(a.area)}</span>
        <span class="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 text-[11px] font-bold mono">${a.total}</span>
      </div>
      <div class="flex items-center gap-2 text-[10px] font-semibold">
        <span class="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">${a.activos} activos</span>
        <span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">${a.resueltos} resueltos</span>
        ${a.criticosActivos ? `<span class="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">${a.criticosActivos} crít.</span>` : ''}
      </div>
      <div class="flex items-center gap-1.5">
        <div class="h-1.5 flex-1 rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full rounded-full bg-emerald-500" style="width:${a.tasaResolucion}%"></div>
        </div>
        <span class="text-[9px] mono text-slate-500">${a.tasaResolucion}%</span>
      </div>
      <div class="flex items-center justify-between text-[10px] text-slate-500">
        <span>${a.equiposCount} equipo(s)</span>
        <span class="text-sky-700 font-semibold">Ver detalle <i class="fa-solid fa-arrow-right text-[9px]"></i></span>
      </div>
    </div>
  `).join('');
}

function openAreaDetail(area) {
  const areaKey = area || 'SIN ÁREA';
  const list = analysisFindings().filter(f => (f.area || 'SIN ÁREA') === areaKey);
  const summary = buildAreaSummary(list)[0];
  if (!summary) return;

  const months = analysisMonthCount();
  const periodLabel = analysisPeriod === 'ALL'
    ? `Histórico (${months} mes${months === 1 ? '' : 'es'})`
    : `Últimos ${months} meses`;
  const trend = buildMonthlyTrend(months, list);
  const equipos = buildEquipmentRanking(list);

  const compMap = new Map();
  list.forEach(f => {
    const key = f.componente || 'General';
    if (!compMap.has(key)) compMap.set(key, { total: 0, activos: 0 });
    const item = compMap.get(key);
    item.total++;
    if (f.estado === 'ACTIVO') item.activos++;
  });
  const componentes = Array.from(compMap.entries())
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 8);

  const originChips = ORIGEN_KEYS
    .filter(k => summary.origenes[k])
    .map(k => `<span class="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-600">${escapeHtml(origenLabel(k))} · ${summary.origenes[k]}</span>`)
    .join('') || '<span class="text-[10px] text-slate-400">Sin datos de origen</span>';

  const componentChips = componentes
    .map(([name, data]) => `<span class="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[10px] font-semibold text-sky-700">${escapeHtml(name)} · ${data.total}${data.activos ? ` (${data.activos} act.)` : ''}</span>`)
    .join('') || '<span class="text-[10px] text-slate-400">Sin componentes</span>';

  const equipmentRows = equipos.map(e => {
    const mainComp = Object.entries(e.componentes).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
    return `
      <tr class="hover:bg-slate-50">
        <td class="py-2 px-2.5">
          <button onclick="openEquipmentHistory(${jsArg(e.equipo)})" class="font-bold text-slate-900 mono hover:text-blue-600">${escapeHtml(e.equipo)}</button>
        </td>
        <td class="py-2 px-2.5 text-center mono font-bold text-slate-700">${e.total}</td>
        <td class="py-2 px-2.5 text-center mono text-amber-700">${e.activos}</td>
        <td class="py-2 px-2.5 text-center mono text-emerald-700">${e.resueltos}</td>
        <td class="py-2 px-2.5 text-center mono text-rose-700">${e.criticosActivos}</td>
        <td class="py-2 px-2.5 text-slate-600">${escapeHtml(mainComp[0])} <span class="text-slate-400">(${mainComp[1]})</span></td>
        <td class="py-2 px-2.5 text-right">
          <button onclick="openEquipmentHistory(${jsArg(e.equipo)})" class="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-blue-700 text-[10px] font-semibold">Historial</button>
        </td>
      </tr>
    `;
  }).join('');

  const findingRows = list
    .slice()
    .sort((a, b) => (b.fechaDeteccion || '').localeCompare(a.fechaDeteccion || ''))
    .map(f => {
      const estadoBadge = f.estado === 'ACTIVO'
        ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[9px] font-bold">ACTIVO</span>'
        : '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[9px] font-bold">RESUELTO</span>';
      const sevIcon = f.severidad === 'CRITICA' ? '🔴' : (f.severidad === 'ALTA' ? '🟠' : '🟡');
      return `
        <div class="border border-slate-200 rounded-lg p-2.5 space-y-1 bg-white">
          <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span class="font-bold text-slate-900 mono">${escapeHtml(f.equipo)}</span>
            <div class="flex items-center gap-1.5">
              <span class="text-slate-500">${sevIcon}</span>
              ${estadoBadge}
              <span class="text-[10px] text-slate-500 mono">${escapeHtml(f.fechaDeteccion)}</span>
            </div>
          </div>
          <div class="text-[11px] text-slate-700"><strong>${escapeHtml(f.componente)}</strong> · ${escapeHtml(f.tecnica)}</div>
          <p class="text-[11px] text-slate-500 leading-relaxed">${escapeHtml(f.descripcion)}</p>
          <div class="text-[10px] text-slate-400">Origen: ${escapeHtml(origenLabel(f.origen || 'TERRENO'))}${f.aviso ? ` · ${escapeHtml(f.aviso)}` : ''}</div>
        </div>
      `;
    }).join('') || '<p class="text-xs text-slate-500 text-center py-3">Sin hallazgos en el periodo.</p>';

  document.getElementById('areaDetailTitle').textContent = `Área ${areaKey}`;
  document.getElementById('areaDetailSub').textContent = `${summary.total} hallazgo(s) · ${summary.activos} activos · ${summary.resueltos} resueltos · ${periodLabel}`;

  document.getElementById('areaDetailBody').innerHTML = `
    <div class="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 text-center">
      <div class="rounded-lg bg-sky-50 border border-sky-200 py-2">
        <div class="text-lg font-extrabold text-sky-700 mono">${summary.total}</div>
        <div class="text-[9px] uppercase font-semibold text-sky-700/80">Total</div>
      </div>
      <div class="rounded-lg bg-amber-50 border border-amber-200 py-2">
        <div class="text-lg font-extrabold text-amber-700 mono">${summary.activos}</div>
        <div class="text-[9px] uppercase font-semibold text-amber-700/80">Activos</div>
      </div>
      <div class="rounded-lg bg-emerald-50 border border-emerald-200 py-2">
        <div class="text-lg font-extrabold text-emerald-700 mono">${summary.resueltos}</div>
        <div class="text-[9px] uppercase font-semibold text-emerald-700/80">Resueltos</div>
      </div>
      <div class="rounded-lg bg-slate-50 border border-slate-200 py-2">
        <div class="text-lg font-extrabold text-slate-700 mono">${summary.tasaResolucion}%</div>
        <div class="text-[9px] uppercase font-semibold text-slate-500">Resolución</div>
      </div>
      <div class="rounded-lg bg-rose-50 border border-rose-200 py-2">
        <div class="text-lg font-extrabold text-rose-700 mono">${summary.criticosActivos}</div>
        <div class="text-[9px] uppercase font-semibold text-rose-700/80">Crít. activos</div>
      </div>
      <div class="rounded-lg bg-slate-50 border border-slate-200 py-2">
        <div class="text-lg font-extrabold text-slate-700 mono">${summary.equiposCount}</div>
        <div class="text-[9px] uppercase font-semibold text-slate-500">Equipos</div>
      </div>
    </div>

    <div>
      <div class="flex items-center justify-between text-[10px] font-semibold text-slate-500 mb-1">
        <span>Resolución del área</span>
        <span class="mono text-slate-700">${summary.tasaResolucion}%</span>
      </div>
      <div class="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
        <div class="h-full rounded-full bg-emerald-500" style="width:${summary.tasaResolucion}%"></div>
      </div>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
      <div class="rounded-xl border border-slate-200 p-3">
        <div class="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-2">Tendencia ${months}M</div>
        ${trendChartMarkup(trend, 90)}
      </div>
      <div class="rounded-xl border border-slate-200 p-3 space-y-3">
        <div>
          <div class="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-1.5">Origen</div>
          <div class="flex flex-wrap gap-1.5">${originChips}</div>
        </div>
        <div>
          <div class="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-1.5">Componentes recurrentes</div>
          <div class="flex flex-wrap gap-1.5">${componentChips}</div>
        </div>
        <div class="text-[11px] text-slate-600 border-t border-slate-200 pt-2 space-y-1">
          <div><strong>Equipo con más fallas:</strong> <span class="mono font-bold text-slate-900">${escapeHtml(summary.topEquipo)}</span> <span class="text-slate-400">(${summary.topEquipoN})</span></div>
          <div><strong>Componente más recurrente:</strong> ${escapeHtml(summary.topComponente)} <span class="text-slate-400">(${summary.topComponenteN})</span></div>
          <div><strong>Críticos históricos:</strong> ${summary.criticos}</div>
        </div>
      </div>
    </div>

    <div>
      <h4 class="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">Equipos del área</h4>
      <div class="overflow-x-auto border border-slate-200 rounded-xl">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
            <tr>
              <th class="py-2 px-2.5">Equipo</th>
              <th class="py-2 px-2.5 text-center">Total</th>
              <th class="py-2 px-2.5 text-center">Activos</th>
              <th class="py-2 px-2.5 text-center">Resueltos</th>
              <th class="py-2 px-2.5 text-center">Crít. act.</th>
              <th class="py-2 px-2.5">Componente principal</th>
              <th class="py-2 px-2.5 text-right">Acción</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">${equipmentRows || '<tr><td colspan="7" class="py-3 text-center text-slate-500">Sin equipos.</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div>
      <h4 class="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2">Hallazgos del área</h4>
      <div class="space-y-1.5 max-h-72 overflow-y-auto pr-1">${findingRows}</div>
    </div>
  `;

  document.getElementById('areaDetailModal').classList.remove('hidden');
}

// ============================================================================
// CREAR, EDITAR Y RESOLVER HALLAZGOS
// ============================================================================
function openNewFindingModal() {
  editingId = null;
  currentPhotoBase64 = '';
  const todayStr = document.getElementById('todayRefInput').value || todayISO();

  document.getElementById('findingModalTitle').innerHTML = '<i class="fa-solid fa-camera text-blue-700"></i><span>Registrar Nuevo Hallazgo</span>';
  document.getElementById('fEquipo').value = '';
  document.getElementById('fArea').value = '';
  document.getElementById('fComponente').value = '';
  document.getElementById('fTecnica').value = 'Vibraciones';
  document.getElementById('fOrigen').value = 'TERRENO';
  document.getElementById('fSyncCiclos').checked = true;
  document.getElementById('fSeveridad').value = 'ALTA';
  document.getElementById('fAviso').value = '';
  document.getElementById('fFechaDeteccion').value = todayStr;
  document.getElementById('fFreqDias').value = freqSugerida('ALTA');
  recalcNextFollowup();
  document.getElementById('fDescripcion').value = '';
  document.getElementById('fAccion').value = '';
  clearCurrentPhoto();

  document.getElementById('findingModal').classList.remove('hidden');
}

function openEditFindingModal(id) {
  const item = findings.find(f => f.id === id);
  if (!item) return;
  if (window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
    window.MonconUI.marcarEdicion(`${item.id} (${item.equipo})`);
  }
  editingId = id;
  currentPhotoBase64 = item.foto || '';

  document.getElementById('findingModalTitle').innerHTML = `<i class="fa-solid fa-pen text-blue-700"></i><span>Editar Hallazgo · ${escapeHtml(item.equipo)}</span>`;
  document.getElementById('fEquipo').value = item.equipo;
  document.getElementById('fArea').value = item.area;
  document.getElementById('fComponente').value = item.componente;
  document.getElementById('fTecnica').value = item.tecnica;
  document.getElementById('fOrigen').value = item.origen || 'TERRENO';
  document.getElementById('fSyncCiclos').checked = item.syncCiclos !== false;
  document.getElementById('fSeveridad').value = item.severidad;
  document.getElementById('fAviso').value = item.aviso || '';
  document.getElementById('fFechaDeteccion').value = item.fechaDeteccion;
  document.getElementById('fFreqDias').value = item.freqDias || 7;
  document.getElementById('fProximoSeg').value = item.proximoSeg || '';
  document.getElementById('fDescripcion').value = item.descripcion;
  document.getElementById('fAccion').value = item.accion || '';

  if (currentPhotoBase64) {
    document.getElementById('fPhotoPreviewImg').src = currentPhotoBase64;
    document.getElementById('fPhotoPreviewBox').classList.remove('hidden');
  } else {
    clearCurrentPhoto();
  }

  document.getElementById('findingModal').classList.remove('hidden');
}

function setFollowFreq(days) {
  document.getElementById('fFreqDias').value = days;
  recalcNextFollowup();
}

function applySeveritySuggestion() {
  const sev = document.getElementById('fSeveridad').value;
  document.getElementById('fFreqDias').value = freqSugerida(sev);
  recalcNextFollowup();
}
function recalcNextFollowup() {
  const baseStr = document.getElementById('fFechaDeteccion').value || todayISO();
  const days = Math.max(1, Math.min(365, parseInt(document.getElementById('fFreqDias').value, 10) || 7));
  document.getElementById('fProximoSeg').value = addDaysISO(baseStr, days);
}

function handlePhotoSelected(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    const img = new Image();
    img.onload = function() {
      // Comprimir imagen a máx 800px y ~150 KB para cuidar el nodo de Firebase.
      const canvas = document.createElement('canvas');
      const maxW = 800;
      const scale = img.width > maxW ? maxW / img.width : 1;
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      let quality = 0.72;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      while (dataUrl.length > 150000 && quality > 0.35) {
        quality -= 0.08;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }

      currentPhotoBase64 = dataUrl;
      document.getElementById('fPhotoPreviewImg').src = currentPhotoBase64;
      document.getElementById('fPhotoPreviewBox').classList.remove('hidden');
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function clearCurrentPhoto() {
  currentPhotoBase64 = '';
  document.getElementById('fPhotoInput').value = '';
  document.getElementById('fPhotoPreviewBox').classList.add('hidden');
}

async function saveFinding() {
  const equipo = document.getElementById('fEquipo').value.trim().toUpperCase();
  const area = document.getElementById('fArea').value.trim().toUpperCase() || 'PLANTA';
  const componente = document.getElementById('fComponente').value.trim() || 'General';
  const tecnica = document.getElementById('fTecnica').value;
  const origen = document.getElementById('fOrigen').value || 'TERRENO';
  const syncCiclos = document.getElementById('fSyncCiclos').checked;
  const severidad = document.getElementById('fSeveridad').value;
  const aviso = document.getElementById('fAviso').value.trim();
  const fechaDeteccion = document.getElementById('fFechaDeteccion').value || todayISO();
  const freqDias = Math.max(1, Math.min(365, parseInt(document.getElementById('fFreqDias').value, 10) || 7));
  const proximoSeg = document.getElementById('fProximoSeg').value || addDaysISO(fechaDeteccion, freqDias);
  const descripcion = document.getElementById('fDescripcion').value.trim();
  const accion = document.getElementById('fAccion').value.trim();

  if (!isValidMhCode(equipo)) {
    notifyUser('El Código de Equipo debe tener el formato MH + números (ej. MH2702, MH27100A).');
    return;
  }
  if (!descripcion) {
    notifyUser('Por favor ingresa la Descripción del Hallazgo.');
    return;
  }

  let equiposAfectados = [equipo];

  if (editingId) {
    const idx = findings.findIndex(f => f.id === editingId);
    if (idx !== -1) {
      const oldEquipo = findings[idx].equipo;
      findings[idx] = {
        ...findings[idx],
        equipo, area, componente, tecnica, origen, syncCiclos, severidad, aviso,
        fechaDeteccion, freqDias, proximoSeg, descripcion, accion,
        foto: currentPhotoBase64
      };
      equiposAfectados = [oldEquipo, equipo];
    }
  } else {
    findings.unshift({
      id: 'H-' + Date.now(),
      equipo, area, componente, tecnica, origen, syncCiclos, severidad, aviso,
      fechaDeteccion, freqDias, proximoSeg, descripcion, accion,
      foto: currentPhotoBase64,
      estado: 'ACTIVO',
      fechaResuelto: '',
      notaCierre: '',
      seguimientos: []
    });
  }

  saveFindings();
  populateDatalistAndFilters();
  closeModal('findingModal');
  renderAll();
  await syncEquiposToCiclos(equiposAfectados);
  showToast(syncCiclos
    ? `Hallazgo guardado. ${equipo} sincronizado con Control de Ciclos cada ${freqDias} días.`
    : 'Hallazgo guardado sin seguimiento automático en Ciclos.');
}

function openFollowupModal(id) {
  const item = findings.find(f => f.id === id);
  if (!item) return;
  followupId = id;
  const todayStr = document.getElementById('todayRefInput').value || todayISO();
  const freq = Math.max(1, Math.min(365, Number(item.freqDias) || 7));
  document.getElementById('followupSubtitle').textContent = `${item.equipo} (${item.area}) · ${item.componente} · frecuencia ${freq}D · ${getSeguimientos(item).length} seguimiento(s) previos`;
  document.getElementById('fuFecha').value = todayStr;
  document.getElementById('fuProxima').value = addDaysISO(todayStr, freq);
  document.getElementById('fuNota').value = '';
  document.getElementById('followupModal').classList.remove('hidden');
}

function recalcFollowupNext() {
  const item = findings.find(f => f.id === followupId);
  const base = document.getElementById('fuFecha').value || todayISO();
  const freq = Math.max(1, Math.min(365, Number(item && item.freqDias) || 7));
  document.getElementById('fuProxima').value = addDaysISO(base, freq);
}

async function saveFollowup() {
  if (!followupId) return;
  const item = findings.find(f => f.id === followupId);
  if (!item) return;
  const fecha = document.getElementById('fuFecha').value || todayISO();
  const nota = document.getElementById('fuNota').value.trim();
  if (!nota) {
    notifyUser('Ingresa la observación del seguimiento para guardarla en la memoria del hallazgo.');
    return;
  }
  const freq = Math.max(1, Math.min(365, Number(item.freqDias) || 7));
  const proximo = document.getElementById('fuProxima').value || addDaysISO(fecha, freq);

  item.seguimientos = [...getSeguimientos(item), { fecha, nota, proximo }];
  item.proximoSeg = proximo;

  saveFindings();
  closeModal('followupModal');
  renderAll();
  await syncEquiposToCiclos([item.equipo]);
  showToast(`Seguimiento guardado para ${item.equipo}. Próximo control: ${proximo}.`);
}

async function postponeFollowup(id) {
  const idx = findings.findIndex(f => f.id === id);
  if (idx === -1) return;
  const item = findings[idx];
  const todayStr = document.getElementById('todayRefInput').value || todayISO();
  const days = Math.max(1, Math.min(365, Number(item.freqDias) || 7));
  const proximo = addDaysISO(todayStr, days);
  item.proximoSeg = proximo;
  item.seguimientos = [...getSeguimientos(item), {
    fecha: todayStr,
    nota: 'Control realizado sin observaciones nuevas; se reprograma el seguimiento.',
    proximo,
    auto: true
  }];
  saveFindings();
  renderAll();
  await syncEquiposToCiclos([item.equipo]);
  showToast(`Seguimiento reprogramado: ${item.equipo} → ${proximo}.`);
}

async function syncEquiposToCiclos(equipos) {
  const unique = [...new Set((equipos || []).filter(Boolean).map(e => String(e).trim().toUpperCase()))];
  for (const eq of unique) {
    if (!isValidMhCode(eq)) continue;
    try {
      await syncEquipoToCiclos(eq);
    } catch (err) {
      console.error('Error sincronizando con Control de Ciclos:', eq, err);
      showToast(`No se pudo sincronizar ${eq} con Control de Ciclos: ${err.message}`, true);
    }
  }
}

async function syncEquipoToCiclos(equipo) {
  const active = findings.filter(f =>
    f.equipo === equipo &&
    f.estado === 'ACTIVO' &&
    f.syncCiclos !== false
  );

  const cfg = ciclosConfig[equipo] || {};

  if (active.length) {
    const sevOrder = { CRITICA: 0, ALTA: 1, MEDIA: 2 };
    const primary = active.slice().sort((a, b) =>
      (sevOrder[a.severidad] ?? 3) - (sevOrder[b.severidad] ?? 3) ||
      (Number(a.freqDias) || 7) - (Number(b.freqDias) || 7) ||
      String(b.fechaDeteccion || '').localeCompare(String(a.fechaDeteccion || ''))
    )[0];

    const freq = Math.min(...active.map(f => Math.max(1, Math.min(365, Number(f.freqDias) || 7))));
    const last = lastFollowup(primary);
    const detail = last ? last.nota : primary.descripcion;
    const prefix = active.length > 1 ? `[${active.length} hallazgos] ` : '';
    const note = `${prefix}${primary.componente}: ${detail || 'Seguimiento de hallazgo'}`.slice(0, 180);

    const payload = {
      cycleDays: freq,
      note,
      findingId: primary.id,
      findingSince: primary.fechaDeteccion || '',
      findingCount: active.length
    };

    await update(ref(db, `${NODE_CICLOS_CONFIG}/${equipo}`), payload);
    ciclosConfig[equipo] = { ...(ciclosConfig[equipo] || {}), ...payload };
    return;
  }

  // Sin hallazgos activos: si el seguimiento fue creado por Hallazgos, vuelve al ciclo estándar.
  if (cfg.findingId) {
    const payload = {
      cycleDays: 30,
      note: '',
      findingId: null,
      findingSince: null,
      findingCount: null
    };
    await update(ref(db, `${NODE_CICLOS_CONFIG}/${equipo}`), payload);
    ciclosConfig[equipo] = { ...(ciclosConfig[equipo] || {}), ...payload };
  }
}

function openResolveModal(id) {
  const item = findings.find(f => f.id === id);
  if (!item) return;
  resolvingId = id;
  document.getElementById('resolveSubtitle').textContent = `Equipo ${item.equipo} (${item.area}) · ${item.componente}: "${item.descripcion}"`;
  document.getElementById('rFechaSolucion').value = document.getElementById('todayRefInput').value || todayISO();
  document.getElementById('rNotaCierre').value = '';
  document.getElementById('resolveModal').classList.remove('hidden');
}

async function confirmResolveFinding() {
  if (!resolvingId) return;
  const fechaSol = document.getElementById('rFechaSolucion').value || todayISO();
  const nota = document.getElementById('rNotaCierre').value.trim() || 'Condición normalizada y verificada en terreno.';

  const idx = findings.findIndex(f => f.id === resolvingId);
  const equipo = idx !== -1 ? findings[idx].equipo : '';
  if (idx !== -1) {
    findings[idx].estado = 'RESUELTO';
    findings[idx].fechaResuelto = fechaSol;
    findings[idx].notaCierre = nota;
  }

  saveFindings();
  closeModal('resolveModal');
  renderAll();
  await syncEquiposToCiclos([equipo]);
  showToast(`${equipo} resuelto y enviado al histórico. Seguimiento de Ciclos actualizado.`);
}

async function reopenFinding(id) {
  const ok = await window.MonconUI.confirm({
    title: 'Reabrir condición',
    message: 'La condición volverá a la lista de Hallazgos Activos y su equipo regresará al seguimiento de Ciclos.',
    confirmText: 'Reabrir',
    icon: 'fa-rotate-left'
  });
  if (!ok) return;
  const idx = findings.findIndex(f => f.id === id);
  const equipo = idx !== -1 ? findings[idx].equipo : '';
  if (idx !== -1) {
    findings[idx].estado = 'ACTIVO';
    findings[idx].fechaResuelto = '';
    findings[idx].notaCierre = '';
  }
  saveFindings();
  renderAll();
  await syncEquiposToCiclos([equipo]);
  showToast(`Hallazgo reabierto. ${equipo} vuelve al seguimiento activo de Ciclos.`);
}

async function deleteFinding(id) {
  const ok = await window.MonconUI.confirm({
    title: 'Eliminar del historial',
    message: 'El registro se eliminará de forma permanente del historial. Esta acción no se puede deshacer.',
    confirmText: 'Eliminar',
    tone: 'danger'
  });
  if (!ok) return;
  const item = findings.find(f => f.id === id);
  const equipo = item ? item.equipo : '';
  findings = findings.filter(f => f.id !== id);
  saveFindings();
  renderAll();
  await syncEquiposToCiclos([equipo]);
}

function openPhotoViewer(id) {
  const item = findings.find(f => f.id === id);
  if (!item || !item.foto) return;
  document.getElementById('pvTitle').textContent = `${item.equipo} (${item.area}) · ${item.componente} · ${item.fechaDeteccion}`;
  document.getElementById('pvImg').src = item.foto;
  document.getElementById('pvDesc').textContent = item.descripcion;
  document.getElementById('photoViewerModal').classList.remove('hidden');
}

function openEquipmentHistory(equipo) {
  const eqItems = findings.filter(f => f.equipo === equipo).sort((a, b) => (b.fechaDeteccion || '').localeCompare(a.fechaDeteccion || ''));
  document.getElementById('eqHistTitle').textContent = `Historial Completo de Hallazgos · ${equipo}`;
  document.getElementById('eqHistSub').textContent = `${eqItems.length} eventos registrados (${eqItems.filter(x => x.estado === 'ACTIVO').length} activos, ${eqItems.filter(x => x.estado === 'RESUELTO').length} resueltos)`;

  document.getElementById('eqHistList').innerHTML = eqItems.map(f => `
    <div class="bg-white/90 border ${f.estado === 'ACTIVO' ? 'border-amber-300' : 'border-emerald-200'} rounded-xl p-3.5 flex gap-3.5 items-start">
      ${f.foto ? `<img src="${escapeHtml(f.foto)}" loading="lazy" decoding="async" onclick="openPhotoViewer(${jsArg(f.id)})" class="w-20 h-20 object-cover rounded-lg border border-slate-200 cursor-pointer flex-shrink-0" />` : ''}
      <div class="flex-1 space-y-1">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-xs text-amber-700">${escapeHtml(f.componente)} · ${escapeHtml(f.tecnica)}</span>
          ${f.estado === 'ACTIVO'
            ? '<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold">ACTIVO</span>'
            : `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">RESUELTO (${escapeHtml(f.fechaResuelto)})</span>`}
        </div>
        <p class="text-xs text-slate-700">${escapeHtml(f.descripcion)}</p>
        ${f.notaCierre ? `<p class="text-[11px] text-emerald-700"><strong>Solución:</strong> ${escapeHtml(f.notaCierre)}</p>` : ''}
        ${getSeguimientos(f).length ? `
          <div class="mt-1 border-l-2 border-sky-200 pl-2.5 space-y-1">
            <div class="text-[10px] uppercase tracking-wider text-sky-700 font-bold">Memoria de seguimiento</div>
            ${getSeguimientos(f).slice().sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || ''))).map(s => `
              <div class="text-[10px] text-slate-600">
                <span class="font-bold text-slate-700 mono">${escapeHtml(s.fecha)}</span>
                <span class="mx-1">·</span>${escapeHtml(s.nota)}
                ${s.proximo ? `<span class="text-slate-400">(próx. ${escapeHtml(s.proximo)})</span>` : ''}
              </div>
            `).join('')}
          </div>
        ` : ''}
        <div class="text-[10px] text-slate-500 mono">Detectado: ${escapeHtml(f.fechaDeteccion)} · Origen: ${escapeHtml(origenLabel(f.origen || 'TERRENO'))} ${f.aviso ? `· ${escapeHtml(f.aviso)}` : ''}</div>
      </div>
    </div>
  `).join('');

  document.getElementById('eqHistModal').classList.remove('hidden');
}

// ============================================================================
// IMPORTACIÓN Y EXPORTACIÓN (EXCEL .XLSX + RESPALDO JSON)
// ============================================================================
async function downloadExcelTemplate() {
  try {
    await ensureXLSX();
  } catch {
    notifyUser('No se pudo cargar la librería Excel. Revisa la conexión a Internet.');
    return;
  }
  const hoy = todayISO();
  const en7 = addDaysISO(hoy, 7);
  const detResuelto = addDaysISO(hoy, -13);
  const proxResuelto = addDaysISO(hoy, -6);
  const fecResuelto = addDaysISO(hoy, -2);
  const wsData = [
    ['Area', 'Equipo', 'Componente', 'Tecnica', 'Origen', 'Severidad', 'Aviso_SAP', 'Fecha_Deteccion', 'Frecuencia_Dias', 'Proximo_Seguimiento', 'Descripcion', 'Accion_Recomendada', 'Estado', 'Fecha_Resuelto', 'Nota_Cierre'],
    ['AR52', 'MH2709', 'Polea Motriz P1', 'Termografía', 'TERRENO', 'ALTA', 'A1 15984200', hoy, 7, en7, 'Temperatura 68 °C en descanso lado libre', 'Verificar lubricación y controlar en 7 días', 'ACTIVO', '', ''],
    ['AR61', 'MH2783', 'Polea Deflectora P4', 'Ultrasonido / END', 'PLATAFORMA', 'CRITICA', 'A1 15984205', detResuelto, 7, proxResuelto, 'Fisura en soldadura de disco', 'Cambio de polea ejecutado en parada', 'RESUELTO', fecResuelto, 'Polea reemplazada, sin indicaciones END']
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, 'Hallazgos_MONCON');
  XLSX.writeFile(wb, 'Formato_Carga_Hallazgos_MONCON.xlsx');
}

function normalizeFinding(raw) {
  const pick = (...keys) => {
    for (const key of keys) {
      if (raw && raw[key] !== undefined && raw[key] !== null && raw[key] !== '') return raw[key];
    }
    return '';
  };

  const equipo = String(pick('equipo', 'Equipo') || '').trim().toUpperCase();
  const sevRaw = String(pick('severidad', 'Severidad') || 'ALTA')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const severidad = ['CRITICA', 'ALTA', 'MEDIA'].includes(sevRaw) ? sevRaw : 'ALTA';

  const fechaDeteccion = fmtDateVal(pick('fechaDeteccion', 'Fecha_Deteccion', 'fecha_deteccion')) || todayISO();
  const freqRaw = parseInt(pick('freqDias', 'Frecuencia_Dias', 'frecuencia_dias'), 10);
  const freqDias = Math.max(1, Math.min(365, freqRaw || freqSugerida(severidad)));
  const proximoSeg = fmtDateVal(pick('proximoSeg', 'Proximo_Seguimiento', 'proximo_seguimiento')) || addDaysISO(fechaDeteccion, freqDias);

  const estadoRaw = String(pick('estado', 'Estado') || 'ACTIVO').trim().toUpperCase();
  const estado = estadoRaw === 'RESUELTO' ? 'RESUELTO' : 'ACTIVO';

  const fotoRaw = String(pick('foto', 'Foto') || '').trim();
  const foto = (/^data:image\/(jpeg|png|webp);base64,/i.test(fotoRaw) || /^https?:\/\//i.test(fotoRaw)) ? fotoRaw : '';

  const origenRaw = String(pick('origen', 'Origen') || 'TERRENO')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  let origen = 'TERRENO';
  if (origenRaw.startsWith('PLATAFORMA') || origenRaw.includes('ANALISIS')) origen = 'PLATAFORMA';
  else if (origenRaw.startsWith('SAP') || origenRaw.includes('AVISO')) origen = 'SAP';
  else if (origenRaw.startsWith('EXTERNO') || origenRaw.includes('REPORTE')) origen = 'EXTERNO';

  const seguimientosRaw = Array.isArray(raw.seguimientos) ? raw.seguimientos : [];
  const seguimientos = seguimientosRaw
    .filter(s => s && typeof s === 'object' && String(s.nota || '').trim())
    .map(s => ({
      fecha: fmtDateVal(s.fecha) || todayISO(),
      nota: String(s.nota || '').trim(),
      proximo: fmtDateVal(s.proximo),
      auto: !!s.auto
    }));

  return {
    id: String(pick('id', 'ID') || '').trim(),
    area: String(pick('area', 'Area') || EQ_AREA_MAP[equipo] || 'PLANTA').trim().toUpperCase(),
    equipo,
    componente: String(pick('componente', 'Componente') || 'General').trim(),
    tecnica: String(pick('tecnica', 'Tecnica', 'Técnica') || 'Inspección Visual / Mecánica').trim(),
    origen,
    syncCiclos: raw.syncCiclos !== false,
    seguimientos,
    severidad,
    aviso: String(pick('aviso', 'Aviso_SAP', 'aviso_sap') || '').trim(),
    fechaDeteccion,
    freqDias,
    proximoSeg,
    descripcion: String(pick('descripcion', 'Descripcion') || '').trim(),
    accion: String(pick('accion', 'Accion_Recomendada', 'accion_recomendada') || '').trim(),
    foto,
    estado,
    fechaResuelto: fmtDateVal(pick('fechaResuelto', 'Fecha_Resuelto', 'fecha_resuelto')),
    notaCierre: String(pick('notaCierre', 'Nota_Cierre', 'nota_cierre') || '').trim()
  };
}

function handleImportFile(event) {
  const file = event.target.files[0];
  if (!file) return;

  if (file.name.endsWith('.json')) {
    const reader = new FileReader();
    reader.onload = async function(e) {
      try {
        const imported = JSON.parse(e.target.result);
        const arr = Array.isArray(imported)
          ? imported
          : (imported && Array.isArray(imported.findings) ? imported.findings : null);

        if (!arr) {
          notifyUser('El JSON debe contener un arreglo de hallazgos (o { "findings": [...] }).');
          return;
        }

        const existingIds = new Set(findings.map(f => f.id));
        const affected = new Set();
        let added = 0;
        let skipped = 0;

        arr.forEach((raw, idx) => {
          if (!raw || typeof raw !== 'object') { skipped++; return; }
          const item = normalizeFinding(raw);
          if (!isValidMhCode(item.equipo) || !item.descripcion) { skipped++; return; }
          if (!item.id) item.id = 'H-IMP-' + Date.now() + '-' + idx;
          if (existingIds.has(item.id)) { skipped++; return; }
          existingIds.add(item.id);
          findings.push(item);
          affected.add(item.equipo);
          added++;
        });

        saveFindings();
        populateDatalistAndFilters();
        renderAll();
        await syncEquiposToCiclos([...affected]);
        notifyUser(`Respaldo JSON importado: ${added} nuevos, ${skipped} omitidos (sin MH, sin descripción o duplicados).`);
      } catch (err) {
        notifyUser('Error al leer JSON: ' + err.message);
      }
    };
    reader.readAsText(file);
  } else {
    const reader = new FileReader();
    reader.onload = async function(e) {
      try {
        const data = new Uint8Array(e.target.result);
        await ensureXLSX();
        const wb = XLSX.read(data, { type: 'array', cellDates: true });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

        const affected = new Set();
        let added = 0;
        let skipped = 0;
        rows.forEach((r, idx) => {
          const eq = String(r.Equipo || r.equipo || '').trim().toUpperCase();
          const desc = String(r.Descripcion || r.descripcion || '').trim();
          if (!isValidMhCode(eq) || !desc) { skipped++; return; }

          const item = normalizeFinding({
            equipo: eq,
            area: r.Area || r.area,
            componente: r.Componente || r.componente,
            tecnica: r.Tecnica || r.tecnica,
            origen: r.Origen || r.origen,
            severidad: r.Severidad || r.severidad,
            aviso: r.Aviso_SAP || r.aviso_sap,
            fechaDeteccion: r.Fecha_Deteccion || r.fecha_deteccion,
            freqDias: r.Frecuencia_Dias || r.frecuencia_dias,
            proximoSeg: r.Proximo_Seguimiento || r.proximo_seguimiento,
            descripcion: desc,
            accion: r.Accion_Recomendada || r.accion_recomendada,
            estado: r.Estado || r.estado,
            fechaResuelto: r.Fecha_Resuelto || r.fecha_resuelto,
            notaCierre: r.Nota_Cierre || r.nota_cierre
          });

          // Evita duplicar si el mismo hallazgo ya existe (equipo + fecha + descripción).
          const key = `${item.equipo}|${item.fechaDeteccion}|${item.descripcion}`;
          const exists = findings.some(f => `${f.equipo}|${f.fechaDeteccion}|${f.descripcion}` === key);
          if (exists) { skipped++; return; }

          item.id = 'H-XLS-' + Date.now() + '-' + idx;
          findings.unshift(item);
          affected.add(item.equipo);
          added++;
        });

        saveFindings();
        populateDatalistAndFilters();
        renderAll();
        await syncEquiposToCiclos([...affected]);
        notifyUser(`Excel importado: ${added} nuevos, ${skipped} omitidos (sin MH, sin descripción o duplicados).`);
      } catch (err) {
        notifyUser('Error al leer Excel: ' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  }
  event.target.value = '';
}

function fmtDateVal(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val)) {
    return formatDateLocal(val);
  }
  if (typeof val === 'number' && isFinite(val)) {
    const dt = new Date(1899, 11, 30);
    dt.setDate(dt.getDate() + Math.floor(val));
    return formatDateLocal(dt);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) {
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    let dd = a;
    let mm = b;
    if (a > 12) { dd = a; mm = b; }
    else if (b > 12) { dd = b; mm = a; }
    const yyyy = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }
  return '';
}

async function exportPdfReport() {
  const body = document.getElementById('historicoTableBody');
  const table = body.closest('table');
  const headers = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.replace(/\s+/g, ' ').trim());
  const keep = headers.map((h, i) => (/acci/i.test(h) ? -1 : i)).filter((i) => i >= 0);
  const rows = Array.from(body.querySelectorAll('tr'))
    .map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.replace(/\s+/g, ' ').trim()))
    .filter((cells) => cells.length === headers.length)
    .map((cells) => keep.map((i) => cells[i] || '—'));

  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const stamp = `${dd}-${mm}-${yy}`;
  const kpi = (id) => (document.getElementById(id) ? document.getElementById(id).textContent.trim() : '—');
  const critical = Number(kpi('kpiCriticos')) || 0;

  await generateCorporatePdf({
    title: 'Registro de Hallazgos',
    subtitle: 'Histórico de condiciones y seguimiento',
    reference: `HAL-${dd}${mm}${yy}`,
    status: { text: critical > 0 ? `${critical} CRÍTICO(S) ACTIVO(S)` : 'SIN CRÍTICOS', tone: critical > 0 ? 'critical' : 'normal' },
    meta: [
      { label: 'Fecha de emisión', value: stamp },
      { label: 'Registros en tabla', value: String(rows.length) }
    ],
    kpis: [
      { label: 'Activos', value: kpi('kpiActivos'), tone: 'navy' },
      { label: 'Críticos', value: kpi('kpiCriticos'), tone: 'critical' },
      { label: 'Seguimiento vencido', value: kpi('kpiSegVencido'), tone: 'warning' },
      { label: 'Resueltos', value: kpi('kpiResueltos'), tone: 'normal' }
    ],
    sections: [
      { heading: 'Histórico de hallazgos', table: { headers: keep.map((i) => headers[i]), rows } }
    ],
    fileName: `Hallazgos_${stamp}.pdf`
  });
}
window.exportPdfReport = exportPdfReport;

async function exportHistoryExcel() {
  try {
    await ensureXLSX();
  } catch {
    notifyUser('No se pudo cargar la librería Excel. Revisa la conexión a Internet.');
    return;
  }
  const filtered = analysisFindings();
  const rows = filtered.map(f => {
    const last = lastFollowup(f);
    return {
      Area: f.area,
      Equipo: f.equipo,
      Componente: f.componente,
      Tecnica: f.tecnica,
      Origen: origenLabel(f.origen || 'TERRENO'),
      Severidad: f.severidad,
      Aviso_SAP: f.aviso,
      Fecha_Deteccion: f.fechaDeteccion,
      Frecuencia_Dias: f.freqDias,
      Proximo_Seguimiento: f.proximoSeg,
      Descripcion: f.descripcion,
      Accion_Recomendada: f.accion,
      Estado: f.estado,
      Fecha_Resuelto: f.fechaResuelto,
      Nota_Cierre: f.notaCierre,
      N_Seguimientos: getSeguimientos(f).length,
      Ultimo_Seguimiento: last ? `${last.fecha}: ${last.nota}` : ''
    };
  });

  const areaRows = buildAreaSummary(filtered).map(a => ({
    Area: a.area,
    Total_Hallazgos: a.total,
    Activos: a.activos,
    Resueltos: a.resueltos,
    Tasa_Resolucion_pct: a.tasaResolucion,
    Criticos_Historicos: a.criticos,
    Criticos_Activos: a.criticosActivos,
    Origen_Terreno: a.origenes.TERRENO,
    Origen_Plataforma: a.origenes.PLATAFORMA,
    Origen_SAP: a.origenes.SAP,
    Origen_Externo: a.origenes.EXTERNO,
    Equipos_Afectados: a.equiposCount,
    Equipo_Mas_Fallas: a.topEquipo,
    Fallas_Equipo: a.topEquipoN,
    Componente_Mas_Recurrente: a.topComponente,
    Fallas_Componente: a.topComponenteN
  }));

  const equipmentRows = buildEquipmentRanking(filtered).map(e => {
    const mainComp = Object.entries(e.componentes).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
    const mainTech = Object.entries(e.tecnicas).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
    return {
      Area: e.area,
      Equipo: e.equipo,
      Total_Hallazgos: e.total,
      Activos: e.activos,
      Resueltos: e.resueltos,
      Tasa_Resolucion_pct: e.tasaResolucion,
      Criticos_Historicos: e.criticos,
      Criticos_Activos: e.criticosActivos,
      Origen_Terreno: e.origenes.TERRENO,
      Origen_Plataforma: e.origenes.PLATAFORMA,
      Origen_SAP: e.origenes.SAP,
      Origen_Externo: e.origenes.EXTERNO,
      Componente_Principal: mainComp[0],
      Fallas_Componente: mainComp[1],
      Tecnica_Principal: mainTech[0],
      Fallas_Tecnica: mainTech[1],
      Ultimo_Hallazgo: e.ultimo
    };
  });

  const trendRows = buildMonthlyTrend(analysisMonthCount(), filtered).map(m => ({
    Mes: m.key,
    Etiqueta: m.label,
    Detectados: m.detectados,
    Resueltos: m.resueltos,
    Activos: m.activos,
    Criticos: m.criticos,
    Balance: m.resueltos - m.detectados
  }));

  const techniqueRows = buildTechniqueSummary(filtered).map(t => ({
    Tecnica: t.tecnica,
    Total_Hallazgos: t.total,
    Activos: t.activos,
    Resueltos: t.resueltos,
    Criticos: t.criticos,
    Equipos_Afectados: t.equiposCount
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Bitacora_Hallazgos');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(areaRows), 'Resumen_Area');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(equipmentRows), 'Resumen_Equipo');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trendRows), 'Tendencia_Mensual');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(techniqueRows), 'Resumen_Tecnica');
  XLSX.writeFile(wb, `Analisis_Hallazgos_MONCON_${document.getElementById('todayRefInput').value}.xlsx`);
}

function exportBackupJSON() {
  const blob = new Blob([JSON.stringify(findings, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Respaldo_Hallazgos_ConFotos_${document.getElementById('todayRefInput').value}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function openWhatsappReport() {
  const todayStr = document.getElementById('todayRefInput').value || todayISO();
  const activos = findings.filter(f => f.estado === 'ACTIVO');

  let msg = `*REPORTE CONDICIONES ACTIVAS MONCON - MINA LOS COLORADOS*\n`;
  msg += `📅 Fecha: ${todayStr} | Total Activos: ${activos.length}\n\n`;

  activos.forEach(f => {
    const icon = f.severidad === 'CRITICA' ? '🔴' : (f.severidad === 'ALTA' ? '🟠' : '🟡');
    msg += `${icon} *${f.equipo}* (${f.area}) - *${f.componente}*\n`;
    msg += `   • Hallazgo: ${f.descripcion}\n`;
    if (f.aviso) msg += `   • Aviso: ${f.aviso}\n`;
    msg += `   • Próx. seguimiento: *${f.proximoSeg}*\n\n`;
  });

  document.getElementById('waModalTitle').textContent = 'Reporte de Hallazgos Activos para WhatsApp';
  document.getElementById('waText').value = msg.trim();
  document.getElementById('waModal').classList.remove('hidden');
}

function openAnalysisWhatsappReport() {
  const todayStr = document.getElementById('todayRefInput').value || todayISO();
  const filtered = analysisFindings();
  const areas = buildAreaSummary(filtered);
  const equipos = buildEquipmentRanking(filtered).slice(0, 10);
  const total = filtered.length;
  const activos = filtered.filter(f => f.estado === 'ACTIVO');
  const resueltos = filtered.filter(f => f.estado === 'RESUELTO');
  const criticosActivos = activos.filter(f => f.severidad === 'CRITICA');
  const tasa = total ? Math.round((resueltos.length / total) * 100) : 0;
  const globalOrigenes = emptyOrigenCounts();
  filtered.forEach(f => { globalOrigenes[f.origen || 'TERRENO']++; });
  const periodLabel = analysisPeriod === 'ALL' ? 'Histórico completo' : `Últimos ${analysisPeriod} meses`;

  let msg = `*ANÁLISIS DE REINCIDENCIA DE FALLAS MONCON - MINA LOS COLORADOS*\n`;
  msg += `📅 Fecha: ${todayStr} | 🗓️ Periodo: ${periodLabel}\n`;
  msg += `📊 Total: ${total} | Activos: ${activos.length} | Resueltos: ${resueltos.length} (${tasa}%)\n`;
  msg += `🔴 Críticos activos: ${criticosActivos.length}\n`;
  msg += `🧭 Origen: ${originSummary(globalOrigenes)}\n\n`;

  msg += `*RESUMEN POR ÁREA* (ordenado por volumen)\n`;
  areas.slice(0, 8).forEach(a => {
    msg += `📍 *${a.area}* — ${a.total} total | ${a.activos} activos | ${a.resueltos} resueltos (${a.tasaResolucion}%)\n`;
    msg += `   • Más fallas: *${a.topEquipo}* (${a.topEquipoN})\n`;
    msg += `   • Componente recurrente: ${a.topComponente} (${a.topComponenteN})\n`;
    if (a.origenes.PLATAFORMA || a.origenes.SAP || a.origenes.EXTERNO) {
      msg += `   • Origen: ${originSummary(a.origenes)}\n`;
    }
    if (a.criticosActivos) msg += `   • ⚠️ ${a.criticosActivos} crítico(s) activo(s) por atender\n`;
  });

  msg += `\n*TOP EQUIPOS CON MÁS HALLAZGOS*\n`;
  equipos.forEach((e, i) => {
    const mainComp = Object.entries(e.componentes).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
    msg += `${i + 1}. *${e.equipo}* (${e.area}) — ${e.total} total | ${e.activos} activos | ${e.criticosActivos} críticos activos | ${e.tasaResolucion}% resuelto\n`;
    msg += `   • Componente principal: ${mainComp[0]} (${mainComp[1]})\n`;
  });

  if (criticosActivos.length) {
    msg += `\n*PRIORIDAD INMEDIATA (CRÍTICOS ACTIVOS)*\n`;
    criticosActivos
      .slice()
      .sort((a, b) => String(a.proximoSeg || '').localeCompare(String(b.proximoSeg || '')))
      .slice(0, 5)
      .forEach(f => {
        msg += `🔴 *${f.equipo}* (${f.area}) · ${f.componente} — próx. control *${f.proximoSeg}*\n`;
      });
  }

  const trend = buildMonthlyTrend(analysisMonthCount(), filtered);
  const techniques = buildTechniqueSummary(filtered);

  msg += `\n*TENDENCIA (ÚLTIMOS 6 MESES)*\n`;
  msg += `Detectados/Resueltos: ${trend.map(m => `${m.label} ${m.detectados}/${m.resueltos}`).join(' · ')}\n`;

  if (techniques.length) {
    msg += `\n*FALLAS POR TÉCNICA*\n`;
    techniques.slice(0, 4).forEach(t => {
      msg += `• ${t.tecnica}: ${t.total} total | ${t.activos} activos${t.criticos ? ` | ${t.criticos} crít.` : ''}\n`;
    });
  }

  msg += `\n_Generado desde la bitácora de Hallazgos MONCON._`;
  document.getElementById('waModalTitle').textContent = 'Informe de Reincidencia para WhatsApp';
  document.getElementById('waText').value = msg.trim();
  document.getElementById('waModal').classList.remove('hidden');
}

function copyWaText() {
  const ta = document.getElementById('waText');
  ta.select();
  document.execCommand('copy');
  notifyUser('Reporte copiado para WhatsApp.');
}

// ============================================================================
// NAVEGACIÓN TABS
// ============================================================================
function switchMainTab(tab) {
  currentTab = tab;
  document.getElementById('viewActivos').classList.toggle('hidden', tab !== 'activos');
  document.getElementById('viewHistorico').classList.toggle('hidden', tab !== 'historico');
  document.getElementById('viewRanking').classList.toggle('hidden', tab !== 'ranking');
  document.getElementById('filtersBar').classList.toggle('hidden', tab === 'ranking');

  const activeCls = 'px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white transition flex items-center gap-2';
  const normalCls = 'px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 text-slate-500 hover:bg-slate-200 transition flex items-center gap-2';

  document.getElementById('tabActivosBtn').className = tab === 'activos' ? activeCls : normalCls;
  document.getElementById('tabHistoricoBtn').className = tab === 'historico' ? activeCls : normalCls;
  document.getElementById('tabRankingBtn').className = tab === 'ranking' ? activeCls : normalCls;
}

function filterByQuick(mode) {
  switchMainTab('activos');
  quickFilterMode = (quickFilterMode === mode) ? 'ALL' : mode;
  renderAll();
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
  if (id === 'findingModal' && window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
    window.MonconUI.marcarEdicion(null);
  }
}


function openGerenciaModal() {
  document.getElementById('ocrTextResult').value = '';
  document.getElementById('gerenciaReportOutput').value = 'Sube un pantallazo o escribe notas para generar la minuta formal...';
  document.getElementById('gerenciaModal').classList.remove('hidden');
}

async function processWhatsappScreenshot(event) {
  const file = event.target.files[0];
  if (!file) return;

  const loading = document.getElementById('ocrLoading');
  loading.classList.remove('hidden');

  try {
    await ensureTesseract();
    const result = await Tesseract.recognize(file, 'spa', {
      logger: m => console.log(m)
    });
    
    loading.classList.add('hidden');
    const text = result.data.text || '';
    document.getElementById('ocrTextResult').value = text;
    generateGerenciaReportFromText();
  } catch (err) {
    loading.classList.add('hidden');
    notifyUser('Error al procesar la imagen con OCR: ' + err.message);
  }
  event.target.value = '';
}

function generateGerenciaReportFromText() {
  const rawText = document.getElementById('ocrTextResult').value.trim();
  const todayStr = document.getElementById('todayRefInput').value || todayISO();

  // Buscar menciones de equipos (MH seguido de dígitos, o AR seguido de números)
  const eqMatches = rawText.match(/MH\d+[A-Z]?|AR\d+/gi) || [];
  const uniqueEqs = Array.from(new Set(eqMatches));

  let report = `📋 *MINUTA EJECUTIVA DE MANTENIMIENTO PREDICTIVO (MONCON)*
`;
  report += `📍 *Instalación:* Mina Los Colorados (CPF Ingeniería / CMP)
`;
  report += `📅 *Fecha:* ${todayStr}
`;
  report += `👤 *Emisor:* Supervisión de Vibraciones y Termografía
`;
  report += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

`;

  report += `📌 *RESUMEN DE REQUERIMIENTOS Y HALLAZGOS EN TERRENO:*
`;
  if (rawText) {
    // Dividir en líneas y armar viñetas limpias
    const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    lines.forEach(l => {
      if (l.length > 3) {
        report += `• ${l}
`;
      }
    });
  } else {
    report += `• Sin observaciones ingresadas.
`;
  }

  if (uniqueEqs.length > 0) {
    report += `
⚙️ *ACTIVOS IDENTIFICADOS EN EL REPORTE:* ${uniqueEqs.join(', ')}
`;
  }

  report += `
🛠️ *ACCIONES Y SOLICITUDES A JEFATURA:*
`;
  report += `1. Coordinación de intervención en próxima ventana operacional.
`;
  report += `2. Seguimiento de parámetros críticos mediante plataforma VibeMetrics Pro.

`;
  report += `_Atentamente,
Equipo Predictivo Planta_`;

  document.getElementById('gerenciaReportOutput').value = report;
}

function copyGerenciaReport() {
  const ta = document.getElementById('gerenciaReportOutput');
  ta.select();
  document.execCommand('copy');
  notifyUser('Minuta gerencial copiada al portapapeles.');
}

function downloadGerenciaTxt() {
  const text = document.getElementById('gerenciaReportOutput').value;
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Minuta_Gerencia_MONCON_${document.getElementById('todayRefInput').value}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}


function parseWhatsappMessage() {
  const text = document.getElementById('waQuickParse').value.trim();
  if (!text) {
    notifyUser('Pega el mensaje de WhatsApp primero.');
    return;
  }

  // 1. Detectar equipo (ej: 27133, 27203, MH27133, etc.)
  const eqMatch = text.match(/(?:MH)?(\d{4,5}[A-Z]?)/i);
  if (eqMatch) {
    let rawNum = eqMatch[1].toUpperCase();
    let fullEq = rawNum.startsWith('MH') ? rawNum : 'MH' + rawNum;
    // Verificar si existe en el mapa o autocompletar
    document.getElementById('fEquipo').value = fullEq;
    autoFillArea(fullEq);
  }

  // 2. Detectar técnica (Termografía, Vibraciones, etc.)
  const lower = text.toLowerCase();
  let tecnica = 'Inspección Visual / Mecánica';
  if (lower.includes('temperatura') || lower.includes('grados') || lower.includes('°c') || lower.includes('termog') || lower.includes('alza térmica')) {
    tecnica = 'Termografía';
  } else if (lower.includes('vibracion') || lower.includes('envolvente') || lower.includes('ge') || lower.includes('espectro') || lower.includes('armonicos') || lower.includes('rms')) {
    tecnica = 'Vibraciones';
  } else if (lower.includes('ultrasond') || lower.includes('tintas') || lower.includes('fisura') || lower.includes('end')) {
    tecnica = 'Ultrasonido / END';
  } else if (lower.includes('fuga') || lower.includes('aceite') || lower.includes('lubric')) {
    tecnica = 'Lubricación / Fugas';
  }
  document.getElementById('fTecnica').value = tecnica;

  // 3. Detectar severidad (Crítica, Alta, Media)
  let severidad = 'ALTA';
  if (lower.includes('inmediata') || lower.includes('urgente') || lower.includes('critica') || lower.includes('sobre 9') || lower.includes('golpe fuerte') || lower.includes('detencion')) {
    severidad = 'CRITICA';
  } else if (lower.includes('alarma') || lower.includes('atencion') || lower.includes('alza')) {
    severidad = 'ALTA';
  } else {
    severidad = 'MEDIA';
  }
  document.getElementById('fSeveridad').value = severidad;

  // 4. Extraer componente (intentar tomar las primeras palabras tras el número de equipo)
  let compText = text.replace(/(?:MH)?\d{4,5}[A-Z]?/i, '').trim();
  // Limpiar palabras de relleno iniciales
  compText = compText.replace(/^(polea|descanso|motor|reductor|jaula|caja|eje)[\s,]+/i, '$1 ');
  const compWords = compText.split(/[,.]/)[0].trim();
  if (compWords) {
    document.getElementById('fComponente').value = compWords.slice(0, 45);
  }

  // 5. Asignar descripción completa
  document.getElementById('fDescripcion').value = text;

  // 6. Asignar acción recomendada si viene en el texto
  if (lower.includes('se recomienda') || lower.includes('cambio de')) {
    const recIndex = text.toLowerCase().indexOf('se recomienda');
    if (recIndex !== -1) {
      document.getElementById('fAccion').value = text.slice(recIndex);
    }
  }

  notifyUser('¡Mensaje de WhatsApp analizado y campos autocompletados con éxito!');
}

function jsArg(value) {
  return escapeHtml(JSON.stringify(String(value == null ? '' : value)));
}
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

Object.assign(window, {
  openNewFindingModal,
  downloadExcelTemplate,
  openGerenciaModal,
  openWhatsappReport,
  openAnalysisWhatsappReport,
  exportBackupJSON,
  filterByQuick,
  switchMainTab,
  exportHistoryExcel,
  closeModal,
  processWhatsappScreenshot,
  generateGerenciaReportFromText,
  copyGerenciaReport,
  downloadGerenciaTxt,
  parseWhatsappMessage,
  autoFillArea,
  setFollowFreq,
  recalcNextFollowup,
  applySeveritySuggestion,
  setAnalysisPeriod,
  openFreqConfigModal,
  saveFreqConfigFromModal,
  resetFreqConfig,
  handlePhotoSelected,
  clearCurrentPhoto,
  saveFinding,
  openEditFindingModal,
  openFollowupModal,
  recalcFollowupNext,
  saveFollowup,
  postponeFollowup,
  openResolveModal,
  confirmResolveFinding,
  reopenFinding,
  deleteFinding,
  openPhotoViewer,
  openEquipmentHistory,
  openAreaDetail,
  openFindingDetail,
  editFindingFromDetail,
  followupFindingFromDetail,
  postponeFindingFromDetail,
  resolveFindingFromDetail,
  reopenFindingFromDetail,
  copyWaText
});
