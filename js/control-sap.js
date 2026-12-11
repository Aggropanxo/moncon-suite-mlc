// ============================================================================
// CONTROL GESTIÓN SAP (PMS & KPI) — MONCON Suite
// ----------------------------------------------------------------------------
// Carga directa de reportes SAP (IW38/IW39 .xlsx/.csv) con SheetJS y mapeo
// guardado en localStorage, Upsert inteligente por numeroOrden preservando
// adjuntos/motivos/reprogramaciones, dashboard semanal de KPIs con Chart.js
// (Modo Sala/Terreno + Modo TV) y exportación de Informe Semanal SAP (PDF).
// ============================================================================

import { db, ref, onValue, update, remove } from './firebase-config.js';
import { CONFIG_PLANTA, normalizarAreaPlanta } from './config-planta.js?v=2026-12-09l';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-11a';
import { ensureXLSX } from './vendor-loader.js?v=2026-12-10g';

const COLLECTION_PATH = CONFIG_PLANTA.firebase.colecciones.controlSap;
const CICLOS_RECORDS_PATH = (CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.ciclosRecords) || 'moncon_ciclos_records_v3';
const AREA_BY_EQUIPMENT = CONFIG_PLANTA.areaPorEquipo || {};
const PLANT_AREAS = Array.isArray(CONFIG_PLANTA.areas) ? CONFIG_PLANTA.areas : [];
const KEY_SANITIZE_RE = CONFIG_PLANTA.firebase.saneamientoId || /[.#$\[\]\/]/g;
const MAPPING_STORAGE_KEY = 'moncon_sap_excel_map_v2';
const META_KPI_STORAGE_KEY = 'moncon_sap_meta_kpi_v1';
const RULES_STORAGE_KEY = 'moncon_sap_classification_rules_v1';

const DEFAULT_CLASSIFICATION_RULES = {
  pmsClasses: ['PM01', 'PM02', 'MP01', 'MP02'],
  emergClasses: ['PM03', 'ZEM', 'EMG'],
  emergPriorities: ['1', 'EMERGENCIA', 'URGENTE'],
  emergKeywords: ['EMG', 'EMERG', 'URGENTE', 'FALLA', 'DETENCION'],
  sameWeekBreak: true
};

const MONTH_NAMES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const DEVIATION_REASONS = [
  'Sin ventana operativa',
  'Falta repuesto',
  'Atención emergencia',
  'Falta personal',
  'Equipo detenido / F/S',
  'Bloqueo / Acceso restringido',
  'Condición climática / Seguridad',
  'Otro'
];

const TIPO_META = {
  PMS_PROGRAMADO: {
    label: 'PMS Programado',
    short: 'PMS',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200'
  },
  EMERGENTE: {
    label: 'Emergente',
    short: 'EMERG',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200'
  },
  CORRECTIVO: {
    label: 'Correctivo',
    short: 'CORR',
    badgeClass: 'bg-purple-50 text-purple-700 border-purple-200'
  }
};

const ESTADO_META = {
  PENDIENTE: {
    label: 'PENDIENTE',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    severity: 'crit'
  },
  NOTI: {
    label: 'NOTI',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    severity: 'warn'
  },
  CTEC: {
    label: 'CTEC',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    severity: 'ok'
  }
};

// Campos mapeables desde Excel SAP (IW38/IW39 o planilla interna)
const MAPPING_FIELDS = [
  {
    key: 'numeroOrden',
    label: 'N° Orden SAP *',
    required: true,
    aliases: ['orden', 'order', 'numeroorden', 'norden', 'nroorden', 'om', 'workorder', 'aufnr', 'ordensap', 'idorden']
  },
  {
    key: 'numeroAviso',
    label: 'N° Aviso SAP',
    required: false,
    aliases: ['aviso', 'notification', 'numeroaviso', 'naviso', 'nroaviso', 'avisosap', 'qmnum']
  },
  {
    key: 'tagEquipo',
    label: 'TAG / Equipo *',
    required: true,
    aliases: ['equipo', 'tagequipo', 'tag', 'ubicaciontecnica', 'ubicacion', 'equipment', 'asset', 'equnr', 'tplnr', 'activo', 'mh']
  },
  {
    key: 'descripcionTrabajo',
    label: 'Texto Breve / Descripción',
    required: false,
    aliases: ['textobreve', 'descripcion', 'descripciontrabajo', 'shorttext', 'actividad', 'trabajo', 'operacion', 'ktext', 'description', 'denominaciondeobjetotecnico', 'denominaciondelaubicaciontecnica', 'textodemensaje']
  },
  {
    key: 'area',
    label: 'Área Planta / Grupo Planif.',
    required: false,
    aliases: ['area', 'areaplanta', 'ubicaciontecnica', 'grupoplanif', 'grupoplanificador', 'puestotrabajo', 'sector', 'workcenter', 'ingrp']
  },
  {
    key: 'semanaPlanificada',
    label: 'Semana PMS (opcional)',
    required: false,
    aliases: ['semana', 'semanaplanificada', 'pms', 'semanapms']
  },
  {
    key: 'fechaProgramada',
    label: 'Fecha Programada / Ejecución',
    required: false,
    aliases: ['fechadeinicioextrema', 'fechainicextr', 'fechainicio', 'fechafinextrema', 'fechaprogramada', 'fechaejecucion', 'fechafinreal', 'basicstartdate', 'startdate', 'fecha', 'gstrp']
  },
  {
    key: 'fechaCreacion',
    label: 'Fecha Creación / Entrada SAP',
    required: false,
    aliases: ['fechacreacion', 'fechaentrada', 'creadoel', 'erdat', 'createdon', 'entrydate', 'fecharegistro']
  },
  {
    key: 'planMantenimiento',
    label: 'Plan Mant. / Hoja de Ruta',
    required: false,
    aliases: ['planmantenimiento', 'planmantprev', 'planmant', 'maintenanceplan', 'warpl', 'hojaderuta', 'hojaruta', 'plnnr', 'tasklist']
  },
  {
    key: 'tipoOrden',
    label: 'Clase / Tipo de Orden',
    required: false,
    aliases: ['clasedeorden', 'claseorden', 'ordertype', 'tipoorden', 'tipo', 'auart', 'programada']
  },
  {
    key: 'prioridad',
    label: 'Prioridad SAP',
    required: false,
    aliases: ['prioridad', 'priority', 'priok', 'urgencia']
  },
  {
    key: 'estadoSAP',
    label: 'Status Sistema / Estado SAP',
    required: false,
    aliases: ['estadodesistema', 'statussistema', 'systemstatus', 'estadosap', 'estado', 'status', 'statususuario', 'userstatus', 'sttxt']
  },
  {
    key: 'tieneAdjunto',
    label: 'Adjunto Técnico (opcional)',
    required: false,
    aliases: ['cantadj', 'cantidadadj', 'tieneadjunto', 'adjunto', 'informe', 'evidencia', 'attachment', 'respaldo']
  },
  {
    key: 'motivoDesviacion',
    label: 'Motivo Desviación (opcional)',
    required: false,
    aliases: ['motivodesviacion', 'motivo', 'causa', 'desviacion', 'observaciones', 'comentario', 'razon']
  },
  {
    key: 'reprogramado',
    label: 'Reprogramado (opcional)',
    required: false,
    aliases: ['reprogramado', 'reprog', 'reprogramar']
  }
];

// Estado en memoria
let ordersMap = {};
let ordersList = [];
let ciclosByOm = new Set();
let ciclosByWeekMh = new Set();
let ciclosLoaded = false;
let activeQuickPill = null; // 'REPROG' | 'SIN_ADJUNTO' | 'FALTA_CTEC' | 'EMERGENTE' | 'CICLO_PEND_SAP' | null
let activePeriodMode = 'week'; // 'week' | 'month' | 'range'
let metaKpi = loadSavedMetaKpi();
let classificationRules = loadClassificationRules();
let firebaseSubscribed = false;
let initialWeekApplied = false;
let pendingUploadedWeek = '';
let initialMonthApplied = false;
let activeExcelImport = null;
let adherenceChartInstance = null;
let deviationsChartInstance = null;

// ============================================================================
// UTILIDADES DE SEMANA PMS, FECHAS, NORMALIZACIÓN Y PERMISOS
// ============================================================================

function pmsWeekInfo(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const year = d.getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const week = Math.ceil((((d.getTime() - yearStart) / 86400000) + 1) / 7);
  return { week: String(week).padStart(2, '0'), year };
}

function currentPmsCode(date = new Date()) {
  const info = pmsWeekInfo(date);
  return `PMS${info.week}-${info.year}`;
}

function formatDateLocal(dt) {
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatDateCL(raw) {
  if (!raw) return '—';
  const dt = raw instanceof Date ? raw : parseFlexibleDate(raw);
  if (!dt) return String(raw);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function pmsWeekStartDate(pmsCode) {
  const m = String(pmsCode || '').match(/PMS(\d{2})-(\d{4})/);
  if (!m) return null;
  const week = Number(m[1]);
  const year = Number(m[2]);
  if (week < 1 || week > 53) return null;
  const dt = new Date(year, 0, 1 + (week - 1) * 7);
  if (dt.getFullYear() > year) return new Date(year, 11, 31);
  return dt;
}

function getOrderDateYMD(order) {
  if (order.fechaProgramada && /^\d{4}-\d{2}-\d{2}$/.test(order.fechaProgramada)) {
    return order.fechaProgramada;
  }
  const dt = pmsWeekStartDate(order.semanaPlanificada);
  return dt ? formatDateLocal(dt) : '';
}

function getOrderMonthKey(order) {
  const ymd = getOrderDateYMD(order);
  return ymd ? ymd.slice(0, 7) : '';
}

function formatMonthLabelES(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym || 'Todos los Meses';
  const idx = Number(m[2]) - 1;
  return `${MONTH_NAMES_ES[idx] || m[2]} ${m[1]}`;
}

function isValidCalendarDate(y, m, d) {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function parseFlexibleDate(raw) {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date && !isNaN(raw.getTime())) return raw;

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 30000 && raw < 70000) {
    const epoch = new Date(1899, 11, 30);
    epoch.setDate(epoch.getDate() + Math.floor(raw));
    return epoch;
  }

  const s = String(raw).trim();
  if (!s) return null;

  if (/^\d{5}([.,]\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s.replace(',', '.')));
    if (serial > 30000 && serial < 70000) {
      const epoch = new Date(1899, 11, 30);
      epoch.setDate(epoch.getDate() + serial);
      return epoch;
    }
  }

  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (isValidCalendarDate(y, mo, d)) return new Date(y, mo - 1, d);
  }

  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    let first = Number(m[1]), second = Number(m[2]), y = Number(m[3]);
    if (y < 100) y += 2000;
    let d = first, mo = second;
    if (second > 12 && first <= 12) { mo = first; d = second; }
    if (isValidCalendarDate(y, mo, d)) return new Date(y, mo - 1, d);
  }

  return null;
}

function normalizeWeekCode(raw) {
  const s = String(raw == null ? '' : raw).trim().toUpperCase();
  if (!s) return currentPmsCode();

  // PMS49-2026 o PMS49/2026
  let m = s.match(/PMS\s*(\d{1,2})\s*[-/]\s*(\d{4})/);
  if (m) return `PMS${String(Number(m[1])).padStart(2, '0')}-${m[2]}`;

  // 2026-S49 o 2026-W49
  m = s.match(/^(\d{4})\s*[-/]?\s*[SW](\d{1,2})$/);
  if (m) return `PMS${String(Number(m[2])).padStart(2, '0')}-${m[1]}`;

  // PMS49, SEM 49, S49, W49, o número puro 1..53
  m = s.match(/^(?:PMS|SEM(?:ANA)?|S|W)?\s*(\d{1,2})$/);
  if (m) {
    const num = Number(m[1]);
    if (num >= 1 && num <= 53) {
      return `PMS${String(num).padStart(2, '0')}-${new Date().getFullYear()}`;
    }
  }

  // Fecha o serial Excel -> convertir a semana calendario PMSss-aaaa
  const dt = parseFlexibleDate(raw);
  if (dt) return currentPmsCode(dt);

  return s;
}

function weekSortValue(pmsCode) {
  const m = String(pmsCode || '').match(/PMS(\d{2})-(\d{4})/);
  if (!m) return 0;
  return Number(m[2]) * 100 + Number(m[1]);
}

function normalizeTipoOrden(raw) {
  const s = String(raw == null ? '' : raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (!s) return 'PMS_PROGRAMADO';
  if (s === 'EMERGENTE' || /EMERG|URG|PM03|ZEM|IMPREV|NO\s*PROG/.test(s)) return 'EMERGENTE';
  if (s === 'CORRECTIVO' || /CORR|PM04|ZCO|FALLA/.test(s)) return 'CORRECTIVO';
  return 'PMS_PROGRAMADO';
}

function normalizeEstadoSAP(raw) {
  const s = String(raw == null ? '' : raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (!s) return 'PENDIENTE';
  // En SAP IW38 "Status sistema" suele venir como "LIB  NOTI CTEC NLIQ" -> prioridad CTEC > NOTI > PENDIENTE
  if (/\bCTEC\b|\bTECO\b|\bCLSD\b|CERR/.test(s)) return 'CTEC';
  if (/\bNOTI\b|\bCNF\b|\bPCNF\b|NOTIF|EJEC|REALIZ/.test(s)) return 'NOTI';
  return 'PENDIENTE';
}

function parseYesNo(raw) {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw > 0;
  const s = String(raw == null ? '' : raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (/^\d+$/.test(s)) return Number(s) > 0;
  return s === 'SI' || s === 'YES' || s === 'TRUE' || s === 'OK' || s === 'X';
}

function extractTag(raw) {
  const s = String(raw == null ? '' : raw).trim().toUpperCase();
  const mh = s.match(/\b(MH\d{3,6}[A-Z]?)\b/);
  return mh ? mh[1] : s;
}

function extractArea(rawArea, tagEquipo) {
  const s = String(rawArea == null ? '' : rawArea).trim().toUpperCase();
  // Extraer ARxx desde Ubicación técnica SAP (ej. MH01-PLTA-PRODU-AR54-MH2726)
  const arMatch = s.match(/(?:^|[-_\s])(AR\d{2})(?:$|[-_\s])/);
  const candidate = arMatch ? arMatch[1] : s;
  return normalizarAreaPlanta(candidate, tagEquipo) || CONFIG_PLANTA.areaPorDefecto || 'PLANTA';
}

function sanitizeKey(orderNum) {
  return String(orderNum || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(KEY_SANITIZE_RE, '-');
}

function normalizeToken(text) {
  return String(text == null ? '' : text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function canEdit() {
  const role = window.MonconAuth && window.MonconAuth.role;
  return role === 'administrador' || role === 'analista';
}

function toast(message, type = 'info') {
  if (window.MonconUI && typeof window.MonconUI.toast === 'function') {
    window.MonconUI.toast(message, { type });
  } else {
    console.log(`[${type}] ${message}`);
  }
}

async function confirmAction(options) {
  if (window.MonconUI && typeof window.MonconUI.confirm === 'function') {
    return window.MonconUI.confirm(options);
  }
  return window.confirm(options.message || options.title || '¿Confirmar?');
}

function logAudit(accion, entidad, detalle) {
  if (window.MonconAudit && typeof window.MonconAudit.log === 'function') {
    window.MonconAudit.log('control-sap', accion, entidad, detalle);
  }
}

function loadSavedMetaKpi() {
  try {
    const val = Number(localStorage.getItem(META_KPI_STORAGE_KEY));
    if (Number.isFinite(val) && val >= 50 && val <= 100) return Math.round(val);
  } catch (e) {}
  return 90;
}

function saveMetaKpi(val) {
  metaKpi = Math.max(50, Math.min(100, Math.round(Number(val) || 90)));
  try { localStorage.setItem(META_KPI_STORAGE_KEY, String(metaKpi)); } catch (e) {}
}

function normalizeCodeList(raw, fallback) {
  if (Array.isArray(raw)) {
    const clean = raw.map((x) => normalizeUpperPlain(x)).filter(Boolean);
    return clean.length ? clean : [...fallback];
  }
  const s = String(raw == null ? '' : raw);
  const parts = s.split(/[,;\n]+/).map((x) => normalizeUpperPlain(x)).filter(Boolean);
  return parts.length ? parts : [...fallback];
}

function normalizeUpperPlain(raw) {
  return String(raw == null ? '' : raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

function loadClassificationRules() {
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CLASSIFICATION_RULES };
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return { ...DEFAULT_CLASSIFICATION_RULES };
    return {
      pmsClasses: normalizeCodeList(p.pmsClasses, DEFAULT_CLASSIFICATION_RULES.pmsClasses),
      emergClasses: normalizeCodeList(p.emergClasses, DEFAULT_CLASSIFICATION_RULES.emergClasses),
      emergPriorities: normalizeCodeList(p.emergPriorities, DEFAULT_CLASSIFICATION_RULES.emergPriorities),
      emergKeywords: normalizeCodeList(p.emergKeywords, DEFAULT_CLASSIFICATION_RULES.emergKeywords),
      sameWeekBreak: typeof p.sameWeekBreak === 'boolean' ? p.sameWeekBreak : true
    };
  } catch (e) {
    return { ...DEFAULT_CLASSIFICATION_RULES };
  }
}

function saveClassificationRules(rules) {
  classificationRules = {
    pmsClasses: normalizeCodeList(rules.pmsClasses, DEFAULT_CLASSIFICATION_RULES.pmsClasses),
    emergClasses: normalizeCodeList(rules.emergClasses, DEFAULT_CLASSIFICATION_RULES.emergClasses),
    emergPriorities: normalizeCodeList(rules.emergPriorities, DEFAULT_CLASSIFICATION_RULES.emergPriorities),
    emergKeywords: normalizeCodeList(rules.emergKeywords, DEFAULT_CLASSIFICATION_RULES.emergKeywords),
    sameWeekBreak: Boolean(rules.sameWeekBreak)
  };
  try { localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(classificationRules)); } catch (e) {}
  syncRulesFormUI();
}

function syncRulesFormUI() {
  const r = classificationRules;
  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
  setVal('rulePmsClasses', r.pmsClasses.join(', '));
  setVal('ruleEmergClasses', r.emergClasses.join(', '));
  setVal('ruleEmergPriorities', r.emergPriorities.join(', '));
  setVal('ruleEmergKeywords', r.emergKeywords.join(', '));
  const chk = document.getElementById('ruleSameWeekBreak');
  if (chk) chk.checked = Boolean(r.sameWeekBreak);
}

/**
 * Motor de Auto-Clasificación SAP (PMS_PROGRAMADO vs EMERGENTE)
 */
function autoClassifySapOrder({ claseOrden, planMantenimiento, prioridad, descripcionTrabajo, fechaCreacion, semanaPlanificada }) {
  const rules = classificationRules || DEFAULT_CLASSIFICATION_RULES;
  const clase = normalizeUpperPlain(claseOrden);
  const plan = String(planMantenimiento == null ? '' : planMantenimiento).trim();
  const prio = normalizeUpperPlain(prioridad);
  const texto = normalizeUpperPlain(descripcionTrabajo);

  // 1. Prioridad explícita de emergencia (ej. 1 / Emergencia / Urgente)
  if (prio) {
    const prioMatch = rules.emergPriorities.some((ep) => {
      if (!ep) return false;
      if (ep.length === 1) return prio === ep || new RegExp(`^${ep}(?:\\b|\\s|-|:)`).test(prio);
      return prio === ep || prio.includes(ep);
    });
    if (prioMatch) return { tipoOrden: 'EMERGENTE', motivoAuto: `Prioridad (${prioridad})` };
  }

  // 2. Palabras clave en Texto Breve (EMG, EMERG, URGENTE, FALLA, DETENCION)
  if (texto) {
    const kwMatch = rules.emergKeywords.find((kw) => kw && texto.includes(kw));
    if (kwMatch) return { tipoOrden: 'EMERGENTE', motivoAuto: `Texto clave (${kwMatch})` };
  }

  // 3. Plan de Mantenimiento / Hoja de Ruta asignado -> PMS_PROGRAMADO
  if (plan) {
    return { tipoOrden: 'PMS_PROGRAMADO', motivoAuto: `Plan/Hoja Ruta (${plan})` };
  }

  // 4. Clase de Orden Emergente configurada
  if (clase && (clase === 'EMERGENTE' || rules.emergClasses.includes(clase) || /EMERG|URG|IMPREV|NO\s*PROG/.test(clase))) {
    return { tipoOrden: 'EMERGENTE', motivoAuto: `Clase orden (${clase})` };
  }

  // 5. Clase de Orden Preventiva/Predictiva configurada (ej. PM02, MP01)
  if (clase && (clase === 'PMS_PROGRAMADO' || rules.pmsClasses.includes(clase))) {
    return { tipoOrden: 'PMS_PROGRAMADO', motivoAuto: `Clase preventiva (${clase})` };
  }

  // 6. Quiebre de programa: SIN Plan de Mantenimiento + Fecha de Creación en la misma semana operativa
  if (rules.sameWeekBreak && !plan && fechaCreacion && semanaPlanificada) {
    const dtCreacion = parseFlexibleDate(fechaCreacion);
    if (dtCreacion && currentPmsCode(dtCreacion) === semanaPlanificada) {
      return { tipoOrden: 'EMERGENTE', motivoAuto: 'Quiebre de programa (creada misma semana)' };
    }
  }

  // 7. Correctivo explícito
  if (clase && (clase === 'CORRECTIVO' || /CORR|PM04|ZCO/.test(clase))) {
    return { tipoOrden: 'CORRECTIVO', motivoAuto: `Clase correctiva (${clase})` };
  }

  return { tipoOrden: 'PMS_PROGRAMADO', motivoAuto: 'Por defecto (PMS)' };
}

function normalizeOrderRecord(key, raw) {
  const numeroOrden = String((raw && raw.numeroOrden) || key || '').trim().toUpperCase();
  const tagEquipo = extractTag(raw && raw.tagEquipo);
  const area = extractArea(raw && raw.area, tagEquipo);
  const semanaPlanificada = normalizeWeekCode(raw && raw.semanaPlanificada);
  const tipoOrden = normalizeTipoOrden(raw && raw.tipoOrden);
  const estadoSAP = normalizeEstadoSAP(raw && raw.estadoSAP);

  const rawFechaProg = raw && raw.fechaProgramada ? parseFlexibleDate(raw.fechaProgramada) : null;
  const fechaProgramada = rawFechaProg ? formatDateLocal(rawFechaProg) : '';
  const rawFechaCreac = raw && raw.fechaCreacion ? parseFlexibleDate(raw.fechaCreacion) : null;
  const fechaCreacion = rawFechaCreac ? formatDateLocal(rawFechaCreac) : '';

  return {
    key,
    numeroOrden,
    numeroAviso: String((raw && raw.numeroAviso) || '').trim().toUpperCase(),
    tagEquipo,
    descripcionTrabajo: String((raw && raw.descripcionTrabajo) || '').trim(),
    area,
    semanaPlanificada,
    fechaProgramada,
    fechaCreacion,
    planMantenimiento: String((raw && raw.planMantenimiento) || '').trim().toUpperCase(),
    claseOrden: String((raw && raw.claseOrden) || '').trim().toUpperCase(),
    prioridad: String((raw && raw.prioridad) || '').trim(),
    clasificacionAuto: String((raw && raw.clasificacionAuto) || '').trim(),
    tipoManual: Boolean(raw && raw.tipoManual),
    tipoOrden,
    estadoSAP,
    tieneAdjunto: Boolean(raw && raw.tieneAdjunto),
    motivoDesviacion: String((raw && raw.motivoDesviacion) || '').trim(),
    reprogramado: Boolean(raw && raw.reprogramado)
  };
}

// ============================================================================
// CARGA DIRECTA EXCEL SAP (SHEETJS) + MAPEO GUARDADO + UPSERT INTELIGENTE
// ============================================================================

function loadSavedMapping() {
  try {
    const raw = localStorage.getItem(MAPPING_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    return null;
  }
}

function saveMappingToStorage(mapping) {
  try { localStorage.setItem(MAPPING_STORAGE_KEY, JSON.stringify(mapping)); } catch (e) {}
  updateSavedMappingIndicator();
}

function clearSavedMapping() {
  try { localStorage.removeItem(MAPPING_STORAGE_KEY); } catch (e) {}
  updateSavedMappingIndicator();
  toast('Mapeo SAP eliminado. La próxima carga abrirá la confirmación de columnas.', 'info');
}

function updateSavedMappingIndicator() {
  const saved = loadSavedMapping();
  const hasSaved = Boolean(saved && saved.numeroOrden);
  document.getElementById('savedMappingBadge')?.classList.toggle('hidden', !hasSaved);
  document.getElementById('btnResetMapping')?.classList.toggle('hidden', !hasSaved);
}

function findHeaderRowIndex(matrix) {
  let bestIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(matrix.length, 10);
  const allAliases = new Set(MAPPING_FIELDS.flatMap((f) => f.aliases));

  for (let i = 0; i < maxScan; i++) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    const nonEmpty = row.filter((c) => String(c == null ? '' : c).trim() !== '');
    if (nonEmpty.length < 2) continue;

    let score = 0;
    nonEmpty.forEach((cell) => {
      const tok = normalizeToken(cell);
      if (allAliases.has(tok)) score += 3;
      else if (Array.from(allAliases).some((al) => al.length >= 4 && tok.includes(al))) score += 1;
    });

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function autoDetectMapping(headers) {
  const mapping = {};
  const used = new Set();

  MAPPING_FIELDS.forEach((field) => {
    let match = headers.find((h) => !used.has(h) && field.aliases.includes(normalizeToken(h)));
    if (!match) {
      match = headers.find((h) => {
        if (used.has(h)) return false;
        const tok = normalizeToken(h);
        return field.aliases.some((al) => al.length >= 4 && (tok.includes(al) || al.includes(tok)));
      });
    }
    mapping[field.key] = match || '';
    if (match) used.add(match);
  });

  return mapping;
}

function matchesSavedMapping(saved, headers) {
  if (!saved || !saved.numeroOrden) return false;
  const setH = new Set(headers);
  if (!setH.has(saved.numeroOrden)) return false;
  const cols = Object.values(saved).filter(Boolean);
  return cols.length >= 2 && cols.every((c) => setH.has(c));
}

function buildUpsertRowsFromExcel(dataRows, headers, mapping) {
  const colIndex = new Map(headers.map((h, i) => [h, i]));
  const getCell = (row, fieldKey) => {
    const colName = mapping[fieldKey];
    if (!colName) return '';
    const idx = colIndex.get(colName);
    return idx !== undefined && idx < row.length ? row[idx] : '';
  };

  const rows = [];
  let skipped = 0;
  const userName = (window.MonconAuth && window.MonconAuth.profile && window.MonconAuth.profile.nombre) || '';

  dataRows.forEach((row) => {
    if (!Array.isArray(row) || row.every((c) => String(c == null ? '' : c).trim() === '')) return;

    const numeroOrden = String(getCell(row, 'numeroOrden') || '').trim().toUpperCase();
    const key = sanitizeKey(numeroOrden);
    if (!numeroOrden || !key) {
      skipped += 1;
      return;
    }

    const existing = ordersMap[key] && typeof ordersMap[key] === 'object' ? ordersMap[key] : null;
    const tagFromExcel = extractTag(getCell(row, 'tagEquipo'));
    const tagEquipo = tagFromExcel || (existing && existing.tagEquipo) || '';
    if (!tagEquipo) {
      skipped += 1;
      return;
    }

    const numeroAviso = String(getCell(row, 'numeroAviso') || '').trim().toUpperCase() || (existing && existing.numeroAviso) || '';
    const descripcionTrabajo = String(getCell(row, 'descripcionTrabajo') || '').trim() || (existing && existing.descripcionTrabajo) || '';

    const rawFechaProg = getCell(row, 'fechaProgramada');
    const parsedFechaProg = parseFlexibleDate(rawFechaProg);
    const fechaProgramada = parsedFechaProg
      ? formatDateLocal(parsedFechaProg)
      : ((existing && existing.fechaProgramada) || '');

    const rawFechaCreac = getCell(row, 'fechaCreacion');
    const parsedFechaCreac = parseFlexibleDate(rawFechaCreac);
    const fechaCreacion = parsedFechaCreac
      ? formatDateLocal(parsedFechaCreac)
      : ((existing && existing.fechaCreacion) || '');

    const rawWeek = getCell(row, 'semanaPlanificada');
    let semanaPlanificada = '';
    if (String(rawWeek == null ? '' : rawWeek).trim() !== '') {
      semanaPlanificada = normalizeWeekCode(rawWeek);
    } else if (parsedFechaProg) {
      semanaPlanificada = currentPmsCode(parsedFechaProg);
    } else if (existing && existing.semanaPlanificada) {
      semanaPlanificada = existing.semanaPlanificada;
    } else if (parsedFechaCreac) {
      semanaPlanificada = currentPmsCode(parsedFechaCreac);
    } else {
      semanaPlanificada = currentPmsCode();
    }

    const planMantenimiento = String(getCell(row, 'planMantenimiento') || '').trim().toUpperCase()
      || (existing && existing.planMantenimiento) || '';
    const claseOrden = String(getCell(row, 'tipoOrden') || '').trim().toUpperCase()
      || (existing && existing.claseOrden) || '';
    const prioridad = String(getCell(row, 'prioridad') || '').trim()
      || (existing && existing.prioridad) || '';

    let tipoOrden;
    let clasificacionAuto = '';
    const tipoManual = Boolean(existing && existing.tipoManual);
    if (tipoManual && existing && existing.tipoOrden) {
      tipoOrden = existing.tipoOrden;
      clasificacionAuto = existing.clasificacionAuto || 'Reclasificado manual';
    } else {
      const classified = autoClassifySapOrder({
        claseOrden,
        planMantenimiento,
        prioridad,
        descripcionTrabajo,
        fechaCreacion,
        semanaPlanificada
      });
      tipoOrden = classified.tipoOrden;
      clasificacionAuto = classified.motivoAuto;
    }

    const rawEstado = getCell(row, 'estadoSAP');
    const estadoSAP = String(rawEstado == null ? '' : rawEstado).trim() !== ''
      ? normalizeEstadoSAP(rawEstado)
      : ((existing && existing.estadoSAP) || 'PENDIENTE');

    // Upsert inteligente: preserva marcas manuales de adjuntos, motivos y reprogramación
    const rawAdj = getCell(row, 'tieneAdjunto');
    const tieneAdjunto = existing && existing.tieneAdjunto
      ? true
      : (String(rawAdj == null ? '' : rawAdj).trim() !== '' ? parseYesNo(rawAdj) : false);

    const rawMotivo = String(getCell(row, 'motivoDesviacion') || '').trim();
    const motivoDesviacion = (existing && existing.motivoDesviacion) ? existing.motivoDesviacion : rawMotivo;

    const rawReprog = getCell(row, 'reprogramado');
    const reprogramado = existing && typeof existing.reprogramado === 'boolean'
      ? existing.reprogramado
      : (String(rawReprog == null ? '' : rawReprog).trim() !== '' ? parseYesNo(rawReprog) : false);

    const area = (existing && existing.area)
      ? existing.area
      : extractArea(getCell(row, 'area'), tagEquipo);

    rows.push({
      key,
      isUpdate: Boolean(existing),
      payload: {
        numeroOrden,
        numeroAviso,
        tagEquipo,
        descripcionTrabajo,
        area,
        semanaPlanificada,
        fechaProgramada: fechaProgramada || (pmsWeekStartDate(semanaPlanificada) ? formatDateLocal(pmsWeekStartDate(semanaPlanificada)) : ''),
        fechaCreacion,
        planMantenimiento,
        claseOrden,
        prioridad,
        clasificacionAuto,
        tipoManual,
        tipoOrden,
        estadoSAP,
        tieneAdjunto,
        motivoDesviacion,
        reprogramado,
        updatedAt: Date.now(),
        updatedBy: userName
      }
    });
  });

  return { rows, skipped };
}

async function handleExcelFile(file) {
  if (!file) return;
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura. No puedes importar reportes SAP.', 'warning');
    return;
  }
  try {
    await ensureXLSX();
  } catch {
    toast('La librería SheetJS (XLSX) no se cargó. Revisa tu conexión a Internet.', 'error');
    return;
  }

  try {
    const buffer = await file.arrayBuffer();
    const workbook = window.XLSX.read(buffer, { type: 'array' });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) {
      toast('El archivo no contiene hojas válidas.', 'error');
      return;
    }

    const matrix = window.XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: '' });
    if (!matrix || matrix.length < 2) {
      toast('El archivo Excel no tiene suficientes filas para importar.', 'warning');
      return;
    }

    const headerRowIdx = findHeaderRowIndex(matrix);
    const seen = new Map();
    const headers = matrix[headerRowIdx].map((cell, idx) => {
      const base = String(cell == null ? '' : cell).trim() || `Columna ${idx + 1}`;
      const count = seen.get(base) || 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base} (${count + 1})`;
    });
    const dataRows = matrix.slice(headerRowIdx + 1);

    const saved = loadSavedMapping();
    if (matchesSavedMapping(saved, headers)) {
      const { rows, skipped } = buildUpsertRowsFromExcel(dataRows, headers, saved);
      if (rows.length > 0) {
        await commitExcelUpsert(rows, file.name, skipped, true);
        return;
      }
    }

    activeExcelImport = {
      fileName: file.name,
      headers,
      dataRows,
      mapping: autoDetectMapping(headers)
    };
    openMappingModal();
  } catch (err) {
    console.error('Error leyendo Excel SAP:', err);
    toast('No se pudo leer el archivo. Verifica que sea .xlsx, .xls o .csv válido.', 'error');
  }
}

function openMappingModal() {
  if (!activeExcelImport) return;
  const { fileName, headers, mapping } = activeExcelImport;

  setText('mappingFileInfo', `Archivo: ${fileName} · ${activeExcelImport.dataRows.length} filas detectadas`);

  const grid = document.getElementById('mappingFieldsGrid');
  if (grid) {
    grid.innerHTML = MAPPING_FIELDS.map((field) => {
      const options = ['<option value="">— No asignar —</option>']
        .concat(headers.map((h) => `<option value="${escapeHtml(h)}" ${mapping[field.key] === h ? 'selected' : ''}>${escapeHtml(h)}</option>`))
        .join('');
      return `
        <div>
          <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1" for="map_${field.key}">${escapeHtml(field.label)}</label>
          <select id="map_${field.key}" data-map-field="${field.key}" class="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-blue-500">
            ${options}
          </select>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('select[data-map-field]').forEach((sel) => {
      sel.addEventListener('change', () => {
        activeExcelImport.mapping[sel.dataset.mapField] = sel.value;
        renderMappingPreview();
      });
    });
  }

  renderMappingPreview();
  document.getElementById('mappingModal')?.classList.remove('hidden');
}

function renderMappingPreview() {
  if (!activeExcelImport) return;
  const { dataRows, headers, mapping } = activeExcelImport;
  const { rows, skipped } = buildUpsertRowsFromExcel(dataRows, headers, mapping);

  const nuevos = rows.filter((r) => !r.isUpdate).length;
  const updates = rows.filter((r) => r.isUpdate).length;

  setText('mappingPreviewSummary', `${rows.length} órdenes válidas (${updates} actualizar · ${nuevos} nuevas)`);
  setText('mappingPreviewWarnings', skipped ? `${skipped} fila(s) omitidas por faltar Orden o TAG` : '');

  const confirmBtn = document.getElementById('btnConfirmImport');
  if (confirmBtn) confirmBtn.disabled = rows.length === 0;

  const tbody = document.getElementById('mappingPreviewBody');
  if (!tbody) return;

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="py-6 text-center text-slate-500">Asigna al menos <strong>N° Orden SAP</strong> y <strong>TAG / Equipo</strong> para previsualizar.</td></tr>';
    return;
  }

  tbody.innerHTML = rows.slice(0, 40).map((r) => {
    const p = r.payload;
    const upsertBadge = r.isUpdate
      ? '<span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 font-bold">ACTUALIZAR</span>'
      : '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold">NUEVA</span>';
    const est = ESTADO_META[p.estadoSAP] || ESTADO_META.PENDIENTE;
    const tipo = TIPO_META[p.tipoOrden] || TIPO_META.PMS_PROGRAMADO;

    return `
      <tr>
        <td class="py-1.5 px-2.5">${upsertBadge}</td>
        <td class="py-1.5 px-2.5 font-bold text-blue-700 mono">${escapeHtml(p.numeroOrden)}</td>
        <td class="py-1.5 px-2.5 mono">${escapeHtml(p.semanaPlanificada)}</td>
        <td class="py-1.5 px-2.5 font-bold mono">${escapeHtml(p.tagEquipo)}</td>
        <td class="py-1.5 px-2.5 mono">${escapeHtml(p.area)}</td>
        <td class="py-1.5 px-2.5"><span class="px-1.5 py-0.5 rounded border text-[10px] font-bold ${tipo.badgeClass}">${escapeHtml(tipo.short)}</span></td>
        <td class="py-1.5 px-2.5"><span class="px-1.5 py-0.5 rounded border text-[10px] font-bold ${est.badgeClass}">${escapeHtml(est.label)}</span></td>
        <td class="py-1.5 px-2.5 max-w-[200px] truncate">${escapeHtml(p.descripcionTrabajo || '—')}</td>
      </tr>
    `;
  }).join('');
}

async function commitExcelUpsert(rows, fileName, skipped = 0, isAutomatic = false) {
  const batch = {};
  rows.forEach((r) => { batch[r.key] = r.payload; });

  const nuevos = rows.filter((r) => !r.isUpdate).length;
  const updates = rows.filter((r) => r.isUpdate).length;

  try {
    const uploadedWeeks = Array.from(new Set(rows.map((r) => r.payload && r.payload.semanaPlanificada).filter(Boolean)))
      .sort((a, b) => weekSortValue(b) - weekSortValue(a));
    if (uploadedWeeks.length > 0) {
      pendingUploadedWeek = uploadedWeeks[0];
    }
    await update(ref(db, COLLECTION_PATH), batch);
    logAudit('importar_sap', fileName, `Upsert ${rows.length} órdenes (${updates} actualizadas, ${nuevos} nuevas, ${skipped} omitidas)`);
    const prefix = isAutomatic ? 'Carga automática SAP completada' : 'Reporte SAP importado';
    toast(`${prefix}: ${updates} actualizadas · ${nuevos} nuevas${skipped ? ` (${skipped} omitidas)` : ''}.`, 'success');
  } catch (err) {
    console.error('Error en Upsert SAP:', err);
    toast('No se pudo guardar el reporte SAP en Firebase. Revisa las reglas publicadas.', 'error');
  }
}

async function downloadSampleSapExcel() {
  try {
    await ensureXLSX();
  } catch {
    toast('SheetJS no está disponible para generar el Excel de ejemplo.', 'error');
    return;
  }

  const sampleData = [
    // Semana PMS47-2026 (Noviembre 2026)
    { 'Orden': '31710101', 'Aviso': '11068101', 'Ubicación técnica': 'MH2401', 'Texto breve': 'MON.ANALIS.VIB/TERMOGR.CHANC.1° EF_30D', 'Grupo planif.': 'AR51', 'Semana': 'PMS47-2026', 'Fecha inicio extr.': '2026-11-20', 'Fecha entrada': '2026-11-05', 'Plan mant.prev.': 'MP-2401-30D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31710102', 'Aviso': '11068102', 'Ubicación técnica': 'MH2701', 'Texto breve': 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D', 'Grupo planif.': 'AR51', 'Semana': 'PMS47-2026', 'Fecha inicio extr.': '2026-11-21', 'Fecha entrada': '2026-11-05', 'Plan mant.prev.': 'MP-2701-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31710103', 'Aviso': '11068103', 'Ubicación técnica': 'MH3471', 'Texto breve': 'MONCON VIB Y TERMG TAMBOR MAG EF_28D', 'Grupo planif.': 'AR82', 'Semana': 'PMS47-2026', 'Fecha inicio extr.': '2026-11-22', 'Fecha entrada': '2026-11-06', 'Plan mant.prev.': 'MP-3471-28D', 'Clase de orden': 'MP01', 'Prioridad': '3', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31710104', 'Aviso': '11068104', 'Ubicación técnica': 'MH2501', 'Texto breve': 'MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_28D', 'Grupo planif.': 'AR52', 'Semana': 'PMS47-2026', 'Fecha inicio extr.': '2026-11-24', 'Fecha entrada': '2026-11-06', 'Plan mant.prev.': 'MP-2501-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB', 'Adjunto': 'NO', 'Motivo': 'Sin ventana operativa' },

    // Semana PMS48-2026 (Fin Noviembre / Inicio Diciembre 2026)
    { 'Orden': '31720201', 'Aviso': '11069201', 'Ubicación técnica': 'MH2702', 'Texto breve': 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D', 'Grupo planif.': 'AR50', 'Semana': 'PMS48-2026', 'Fecha inicio extr.': '2026-11-26', 'Fecha entrada': '2026-11-10', 'Plan mant.prev.': 'MP-2702-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31720202', 'Aviso': '11069202', 'Ubicación técnica': 'MH27203', 'Texto breve': 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D', 'Grupo planif.': 'AR82', 'Semana': 'PMS48-2026', 'Fecha inicio extr.': '2026-11-27', 'Fecha entrada': '2026-11-10', 'Plan mant.prev.': 'MP-27203-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31720203', 'Aviso': '11069203', 'Ubicación técnica': 'MH27153', 'Texto breve': 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D', 'Grupo planif.': 'AR54', 'Semana': 'PMS48-2026', 'Fecha inicio extr.': '2026-11-28', 'Fecha entrada': '2026-11-11', 'Plan mant.prev.': 'MP-27153-28D', 'Clase de orden': 'MP01', 'Prioridad': '3', 'Status sistema': 'LIB NOTI', 'Adjunto': 'NO', 'Motivo': '' },
    { 'Orden': '31720204', 'Aviso': '11069204', 'Ubicación técnica': 'MH3443', 'Texto breve': 'MONCON VIB Y TERMG TAMBOR MAG EF_28D', 'Grupo planif.': 'AR61', 'Semana': 'PMS48-2026', 'Fecha inicio extr.': '2026-11-29', 'Fecha entrada': '2026-11-11', 'Plan mant.prev.': 'MP-3443-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31720205', 'Aviso': '11069205', 'Ubicación técnica': 'MH3450', 'Texto breve': 'MONCON VIB Y TERMG TAMBOR MAG EF_28D', 'Grupo planif.': 'AR61', 'Semana': 'PMS48-2026', 'Fecha inicio extr.': '2026-12-01', 'Fecha entrada': '2026-11-11', 'Plan mant.prev.': 'MP-3450-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB', 'Adjunto': 'NO', 'Motivo': 'Falta repuesto' },

    // Semana PMS49-2026 (Diciembre 2026: 6 PMS + 2 Emergentes auto-clasificados)
    { 'Orden': '31730301', 'Aviso': '11070301', 'Ubicación técnica': 'MH3471', 'Texto breve': 'MONCON VIB Y TERMG TAMBOR MAG EF_28D', 'Grupo planif.': 'AR82', 'Semana': 'PMS49-2026', 'Fecha inicio extr.': '2026-12-03', 'Fecha entrada': '2026-11-18', 'Plan mant.prev.': 'MP-3471-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31730302', 'Aviso': '11070302', 'Ubicación técnica': 'MH2716', 'Texto breve': 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D', 'Grupo planif.': 'AR53', 'Semana': 'PMS49-2026', 'Fecha inicio extr.': '2026-12-04', 'Fecha entrada': '2026-11-18', 'Plan mant.prev.': 'MP-2716-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB NOTI', 'Adjunto': 'NO', 'Motivo': '' },
    { 'Orden': '31730303', 'Aviso': '11070303', 'Ubicación técnica': 'MH2717', 'Texto breve': 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D', 'Grupo planif.': 'AR53', 'Semana': 'PMS49-2026', 'Fecha inicio extr.': '2026-12-04', 'Fecha entrada': '2026-11-18', 'Plan mant.prev.': 'MP-2717-28D', 'Clase de orden': 'MP01', 'Prioridad': '3', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31730304', 'Aviso': '11070304', 'Ubicación técnica': 'MH2709', 'Texto breve': 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D', 'Grupo planif.': 'AR52', 'Semana': 'PMS49-2026', 'Fecha inicio extr.': '2026-12-05', 'Fecha entrada': '2026-11-19', 'Plan mant.prev.': 'MP-2709-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB NOTI', 'Adjunto': 'SI', 'Motivo': '' },
    { 'Orden': '31730305', 'Aviso': '11070305', 'Ubicación técnica': 'MH3121', 'Texto breve': 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D', 'Grupo planif.': 'AR61', 'Semana': 'PMS49-2026', 'Fecha inicio extr.': '2026-12-06', 'Fecha entrada': '2026-11-19', 'Plan mant.prev.': 'MP-3121-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB', 'Adjunto': 'NO', 'Motivo': 'Sin ventana operativa' },
    { 'Orden': '31730306', 'Aviso': '11070306', 'Ubicación técnica': 'MH3411', 'Texto breve': 'MONCON VIB Y TERMG TAMBOR MAG EF_28D', 'Grupo planif.': 'AR53', 'Semana': 'PMS49-2026', 'Fecha inicio extr.': '2026-12-06', 'Fecha entrada': '2026-11-19', 'Plan mant.prev.': 'MP-3411-28D', 'Clase de orden': 'PM02', 'Prioridad': '3', 'Status sistema': 'LIB', 'Adjunto': 'NO', 'Motivo': 'Atención emergencia' },
    { 'Orden': '20259901', 'Aviso': '11070901', 'Ubicación técnica': 'MH2702', 'Texto breve': 'EMG Revisión vibración polea cola MH2702', 'Grupo planif.': 'AR50', 'Semana': 'PMS49-2026', 'Fecha inicio extr.': '2026-12-05', 'Fecha entrada': '2026-12-05', 'Plan mant.prev.': '', 'Clase de orden': 'PM03', 'Prioridad': '1', 'Status sistema': 'LIB NOTI', 'Adjunto': 'NO', 'Motivo': '' },
    { 'Orden': '20259902', 'Aviso': '11070902', 'Ubicación técnica': 'MH3003', 'Texto breve': 'Inspección URGENTE reductor por falla alarma COP', 'Grupo planif.': 'AR54', 'Semana': 'PMS49-2026', 'Fecha inicio extr.': '2026-12-06', 'Fecha entrada': '2026-12-06', 'Plan mant.prev.': '', 'Clase de orden': '', 'Prioridad': 'Emergencia', 'Status sistema': 'LIB NOTI CTEC', 'Adjunto': 'SI', 'Motivo': '' }
  ];

  const ws = window.XLSX.utils.json_to_sheet(sampleData);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'IW38_Export');
  window.XLSX.writeFile(wb, `Ejemplo_Reporte_SAP_IW38_${formatDateLocal(new Date())}.xlsx`);
  toast('Excel SAP de ejemplo descargado. Arrástralo a la zona de carga para probar el dashboard.', 'info');
}

// ============================================================================
// POBLADO DE SELECTORES Y CONTEXTO
// ============================================================================

function populateStaticSelectors() {
  const plantaBadge = document.getElementById('plantaBadge');
  if (plantaBadge && CONFIG_PLANTA.identidad && CONFIG_PLANTA.identidad.planta) {
    plantaBadge.textContent = CONFIG_PLANTA.identidad.planta;
  }

  const metaInput = document.getElementById('metaKpiInput');
  if (metaInput) metaInput.value = String(metaKpi);

  const eqDatalist = document.getElementById('equiposDatalist');
  if (eqDatalist) {
    eqDatalist.innerHTML = Object.keys(AREA_BY_EQUIPMENT).sort()
      .map((t) => `<option value="${escapeHtml(t)}"></option>`).join('');
  }

  const motivoSel = document.getElementById('fMotivoDesviacion');
  if (motivoSel) {
    motivoSel.innerHTML = '<option value="">— Sin desviación —</option>' +
      DEVIATION_REASONS.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
  }

  const closeDefaultSel = document.getElementById('closeWeekDefaultReason');
  if (closeDefaultSel) {
    closeDefaultSel.innerHTML = DEVIATION_REASONS
      .map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
  }

  // Inicializar rango de fechas por defecto (últimos 30 días locales)
  const fromEl = document.getElementById('dateFromFilter');
  const toEl = document.getElementById('dateToFilter');
  if (fromEl && toEl && !fromEl.value && !toEl.value) {
    const today = new Date();
    const fromDt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
    fromEl.value = formatDateLocal(fromDt);
    toEl.value = formatDateLocal(today);
  }

  syncRulesFormUI();
  populateDynamicSelectors();
  updateSavedMappingIndicator();
}

function populateDynamicSelectors() {
  // Áreas
  const baseCodes = PLANT_AREAS.map((a) => a.codigo);
  const dataCodes = ordersList.map((o) => o.area).filter(Boolean);
  const allAreas = Array.from(new Set([...baseCodes, ...dataCodes])).sort();
  const labelMap = new Map(PLANT_AREAS.map((a) => [a.codigo, a.etiqueta || a.codigo]));

  const areaFilter = document.getElementById('areaFilter');
  if (areaFilter) {
    const prev = areaFilter.value || 'ALL';
    areaFilter.innerHTML = '<option value="ALL">Todas las Áreas</option>' +
      allAreas.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(labelMap.get(c) || c)}</option>`).join('');
    if (prev === 'ALL' || allAreas.includes(prev)) areaFilter.value = prev;
  }

  const fArea = document.getElementById('fArea');
  if (fArea) {
    const prev = fArea.value || '';
    fArea.innerHTML = '<option value="">Seleccionar área…</option>' +
      allAreas.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(labelMap.get(c) || c)}</option>`).join('');
    if (prev && allAreas.includes(prev)) fArea.value = prev;
  }

  // Semanas operativas ordenadas de la más reciente a la más antigua
  const weeks = Array.from(new Set(ordersList.map((o) => o.semanaPlanificada).filter(Boolean)))
    .sort((a, b) => weekSortValue(b) - weekSortValue(a) || b.localeCompare(a));

  const weekFilter = document.getElementById('weekFilter');
  if (weekFilter) {
    const prev = weekFilter.value || 'ALL';
    weekFilter.innerHTML = '<option value="ALL">Todas las Semanas</option>' +
      weeks.map((w) => `<option value="${escapeHtml(w)}">${escapeHtml(w)}</option>`).join('');

    if (pendingUploadedWeek && weeks.includes(pendingUploadedWeek)) {
      weekFilter.value = pendingUploadedWeek;
      pendingUploadedWeek = '';
      initialWeekApplied = true;
    } else if (!initialWeekApplied && weeks.length > 0) {
      weekFilter.value = weeks[0]; // Selecciona automáticamente la semana más reciente al entrar
      initialWeekApplied = true;
    } else if (prev === 'ALL' || weeks.includes(prev)) {
      weekFilter.value = prev;
    }
  }

  // Meses calendario disponibles (ordenados del más reciente al más antiguo)
  const months = Array.from(new Set(ordersList.map((o) => getOrderMonthKey(o)).filter(Boolean)))
    .sort((a, b) => b.localeCompare(a));

  const monthFilter = document.getElementById('monthFilter');
  if (monthFilter) {
    const prev = monthFilter.value || 'ALL';
    monthFilter.innerHTML = '<option value="ALL">Todos los Meses</option>' +
      months.map((ym) => `<option value="${escapeHtml(ym)}">${escapeHtml(formatMonthLabelES(ym))}</option>`).join('');

    if (!initialMonthApplied && months.length > 0) {
      monthFilter.value = months[0];
      initialMonthApplied = true;
    } else if (prev === 'ALL' || months.includes(prev)) {
      monthFilter.value = prev;
    }
  }
}

// ============================================================================
// CÁLCULO DE KPIs, SELECTOR TRIPLE DE PERÍODO Y GRÁFICOS (CHART.JS)
// ============================================================================

function setPeriodMode(mode) {
  if (!['week', 'month', 'range'].includes(mode)) return;
  activePeriodMode = mode;

  document.getElementById('periodWeekWrap')?.classList.toggle('hidden', mode !== 'week');
  document.getElementById('periodMonthWrap')?.classList.toggle('hidden', mode !== 'month');
  document.getElementById('periodRangeWrap')?.classList.toggle('hidden', mode !== 'range');

  document.querySelectorAll('.period-mode-btn').forEach((btn) => {
    const isActive = btn.dataset.periodMode === mode;
    btn.classList.toggle('bg-blue-600', isActive);
    btn.classList.toggle('text-white', isActive);
    btn.classList.toggle('shadow-sm', isActive);
    btn.classList.toggle('text-slate-600', !isActive);
  });

  updateKpiCards();
  renderCharts();
  renderTable();
}

function getActivePeriodInfo() {
  if (activePeriodMode === 'week') {
    const weekVal = document.getElementById('weekFilter')?.value || 'ALL';
    if (weekVal === 'ALL') {
      return { mode: 'week', label: 'Todas las Semanas (Histórico)', shortLabel: 'Histórico Completo', fileTag: 'Historico' };
    }
    return { mode: 'week', value: weekVal, label: `Semana Operativa ${weekVal}`, shortLabel: `Semana: ${weekVal}`, fileTag: weekVal };
  }

  if (activePeriodMode === 'month') {
    const monthVal = document.getElementById('monthFilter')?.value || 'ALL';
    if (monthVal === 'ALL') {
      return { mode: 'month', label: 'Todos los Meses (Histórico)', shortLabel: 'Todos los Meses', fileTag: 'TodosMeses' };
    }
    const labelEs = formatMonthLabelES(monthVal);
    return { mode: 'month', value: monthVal, label: `Mes ${labelEs}`, shortLabel: labelEs, fileTag: monthVal };
  }

  const fromVal = document.getElementById('dateFromFilter')?.value || '';
  const toVal = document.getElementById('dateToFilter')?.value || '';
  const fromCl = fromVal ? formatDateCL(fromVal) : 'Inicio';
  const toCl = toVal ? formatDateCL(toVal) : 'Hoy';
  const label = `Período ${fromCl} al ${toCl}`;
  const fileTag = `${fromVal || 'inicio'}_a_${toVal || 'hoy'}`;
  return { mode: 'range', from: fromVal, to: toVal, label, shortLabel: `${fromCl} al ${toCl}`, fileTag };
}

function getPeriodOrders() {
  const area = document.getElementById('areaFilter')?.value || 'ALL';
  const weekVal = document.getElementById('weekFilter')?.value || 'ALL';
  const monthVal = document.getElementById('monthFilter')?.value || 'ALL';
  const fromVal = document.getElementById('dateFromFilter')?.value || '';
  const toVal = document.getElementById('dateToFilter')?.value || '';

  return ordersList.filter((o) => {
    if (area !== 'ALL' && o.area !== area) return false;

    if (activePeriodMode === 'week') {
      if (weekVal !== 'ALL' && o.semanaPlanificada !== weekVal) return false;
    } else if (activePeriodMode === 'month') {
      if (monthVal !== 'ALL' && getOrderMonthKey(o) !== monthVal) return false;
    } else if (activePeriodMode === 'range') {
      const ymd = getOrderDateYMD(o);
      if (!ymd) return false;
      if (fromVal && ymd < fromVal) return false;
      if (toVal && ymd > toVal) return false;
    }
    return true;
  });
}

function getFilteredOrders() {
  const period = getPeriodOrders();
  const search = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  const tipo = document.getElementById('tipoFilter')?.value || 'ALL';
  const estado = document.getElementById('estadoFilter')?.value || 'ALL';
  const adjunto = document.getElementById('adjuntoFilter')?.value || 'ALL';

  const list = period.filter((o) => {
    if (tipo !== 'ALL' && o.tipoOrden !== tipo) return false;
    if (estado !== 'ALL' && o.estadoSAP !== estado) return false;
    if (adjunto === 'CON' && !o.tieneAdjunto) return false;
    if (adjunto === 'SIN' && o.tieneAdjunto) return false;

    if (activeQuickPill === 'REPROG' && !(o.estadoSAP === 'PENDIENTE' || o.reprogramado)) return false;
    if (activeQuickPill === 'SIN_ADJUNTO' && !((o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC') && !o.tieneAdjunto)) return false;
    if (activeQuickPill === 'FALTA_CTEC' && o.estadoSAP !== 'NOTI') return false;
    if (activeQuickPill === 'EMERGENTE' && o.tipoOrden !== 'EMERGENTE') return false;
    if (activeQuickPill === 'CICLO_PEND_SAP' && getCicloCrossStatus(o) !== 'MEDIDO_FALTA_SAP') return false;

    if (search) {
      const hay = [
        o.numeroOrden, o.numeroAviso, o.tagEquipo, o.area,
        o.descripcionTrabajo, o.semanaPlanificada, o.motivoDesviacion
      ].join(' ').toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  // Orden: Semana más reciente primero, luego de Lunes a Viernes (y fin de semana),
  // luego por prioridad (Pendientes/Reprog -> NOTI -> CTEC), área y TAG
  const getWeekdayInfo = (ymd) => {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return { order: 99, label: '' };
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    if (Number.isNaN(dt.getTime())) return { order: 99, label: '' };
    const jsDay = dt.getDay(); // 0=Dom, 1=Lun, ..., 5=Vie, 6=Sáb
    const order = jsDay === 0 ? 7 : jsDay; // Lun=1, Mar=2, Mié=3, Jue=4, Vie=5, Sáb=6, Dom=7
    const names = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    return { order, label: names[jsDay] || '' };
  };

  const priority = (o) => {
    if (o.reprogramado || o.estadoSAP === 'PENDIENTE') return 0;
    if (o.estadoSAP === 'NOTI' && !o.tieneAdjunto) return 1;
    if (o.estadoSAP === 'NOTI') return 2;
    if (o.estadoSAP === 'CTEC' && !o.tieneAdjunto) return 3;
    return 4;
  };

  list.sort((a, b) => {
    const ymdA = getOrderDateYMD(a);
    const ymdB = getOrderDateYMD(b);
    return (
      weekSortValue(b.semanaPlanificada) - weekSortValue(a.semanaPlanificada) ||
      getWeekdayInfo(ymdA).order - getWeekdayInfo(ymdB).order ||
      String(ymdA || '').localeCompare(String(ymdB || '')) ||
      priority(a) - priority(b) ||
      a.area.localeCompare(b.area) ||
      a.tagEquipo.localeCompare(b.tagEquipo)
    );
  });

  return list;
}

function computeKpis(periodOrders) {
  const pmsAll = periodOrders.filter((o) => o.tipoOrden === 'PMS_PROGRAMADO');
  const pmsExec = pmsAll.filter((o) => o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC');
  const adherenciaPct = pmsAll.length > 0 ? Math.round((pmsExec.length / pmsAll.length) * 1000) / 10 : 0;

  const notifiedAll = periodOrders.filter((o) => o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC');
  const withAttachment = notifiedAll.filter((o) => o.tieneAdjunto);
  const withoutAttachment = notifiedAll.filter((o) => !o.tieneAdjunto);
  const adjuntosPct = notifiedAll.length > 0 ? Math.round((withAttachment.length / notifiedAll.length) * 1000) / 10 : 0;

  const ctecAll = periodOrders.filter((o) => o.estadoSAP === 'CTEC');
  const notiPendingCtec = periodOrders.filter((o) => o.estadoSAP === 'NOTI');

  const emergentesAll = periodOrders.filter((o) => o.tipoOrden === 'EMERGENTE');
  const emergentesExec = emergentesAll.filter((o) => o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC');

  const reprogPend = periodOrders.filter((o) => o.reprogramado || (o.tipoOrden === 'PMS_PROGRAMADO' && o.estadoSAP === 'PENDIENTE'));
  const markedReprog = periodOrders.filter((o) => o.reprogramado);

  return {
    pmsTotal: pmsAll.length,
    pmsExec: pmsExec.length,
    adherenciaPct,
    notifiedTotal: notifiedAll.length,
    withAttachment: withAttachment.length,
    withoutAttachment: withoutAttachment.length,
    adjuntosPct,
    ctecTotal: ctecAll.length,
    notiPendingCtec: notiPendingCtec.length,
    emergentesTotal: emergentesAll.length,
    emergentesExec: emergentesExec.length,
    reprogTotal: reprogPend.length,
    markedReprog: markedReprog.length
  };
}

function updateKpiCards() {
  const period = getPeriodOrders();
  const k = computeKpis(period);
  const pInfo = getActivePeriodInfo();
  setText('activeWeekBadge', pInfo.shortLabel);
  setText('activePeriodSummary', pInfo.label);

  // Semáforo de Adherencia vs Meta KPI
  const card = document.getElementById('kpiCardAdherencia');
  const valEl = document.getElementById('kpiAdherencia');
  const iconEl = document.getElementById('kpiAdherenciaIcon');
  const meetsMeta = k.pmsTotal > 0 && k.adherenciaPct >= metaKpi;
  const nearMeta = k.pmsTotal > 0 && k.adherenciaPct >= (metaKpi - 10) && k.adherenciaPct < metaKpi;

  if (card && valEl && iconEl) {
    card.classList.remove('border-l-emerald-500', 'border-l-amber-500', 'border-l-rose-500', 'border-l-slate-400');
    valEl.classList.remove('text-emerald-700', 'text-amber-700', 'text-rose-700', 'text-slate-700');
    iconEl.classList.remove('text-emerald-600', 'text-amber-600', 'text-rose-600', 'text-slate-500');

    if (k.pmsTotal === 0) {
      card.classList.add('border-l-slate-400');
      valEl.classList.add('text-slate-700');
      iconEl.classList.add('text-slate-500');
    } else if (meetsMeta) {
      card.classList.add('border-l-emerald-500');
      valEl.classList.add('text-emerald-700');
      iconEl.classList.add('text-emerald-600');
    } else if (nearMeta) {
      card.classList.add('border-l-amber-500');
      valEl.classList.add('text-amber-700');
      iconEl.classList.add('text-amber-600');
    } else {
      card.classList.add('border-l-rose-500');
      valEl.classList.add('text-rose-700');
      iconEl.classList.add('text-rose-600');
    }
  }

  setText('kpiAdherencia', k.pmsTotal > 0 ? `${k.adherenciaPct.toFixed(1)}%` : '—');
  setText('kpiAdherenciaSub', `${k.pmsExec} / ${k.pmsTotal} PMS ejecutados · Meta ${metaKpi}%`);

  setText('kpiAdjuntos', k.notifiedTotal > 0 ? `${k.adjuntosPct.toFixed(1)}%` : '—');
  setText('kpiAdjuntosSub', `${k.withAttachment} con informe · ${k.withoutAttachment} sin adjunto`);

  setText('kpiCtec', k.ctecTotal);
  setText('kpiCtecSub', `${k.notiPendingCtec} NOTI pendientes de cierre CTEC`);

  setText('kpiEmergentes', k.emergentesTotal);
  setText('kpiEmergentesSub', `${k.emergentesExec} atendidas · ${k.emergentesTotal - k.emergentesExec} pendientes`);

  setText('kpiReprog', k.reprogTotal);
  setText('kpiReprogSub', `${k.markedReprog} marcadas REPROG · ${Math.max(0, k.reprogTotal - k.markedReprog)} pend. sin marcar`);

  setText('periodCount', period.length);
  setText('totalGlobalCount', ordersList.length);
}

function uiScale() {
  return document.documentElement.classList.contains('tv-mode') ? 1.5 : 1;
}

function isDarkTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function renderCharts() {
  if (!window.Chart) return;
  const dark = isDarkTheme();
  const scale = uiScale();
  const textColor = dark ? '#E2E8F0' : '#334155';
  const gridColor = dark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(148, 163, 184, 0.22)';
  const dpr = Math.max(2, window.devicePixelRatio || 1);

  renderAdherenceChart(textColor, gridColor, scale, dpr);
  renderDeviationsChart(textColor, gridColor, scale, dpr);
}

function buildAdherenceSeries(sourceOrders, limit = 12) {
  const byWeek = new Map();
  sourceOrders.forEach((o) => {
    if (o.tipoOrden !== 'PMS_PROGRAMADO') return;
    const w = o.semanaPlanificada;
    if (!byWeek.has(w)) byWeek.set(w, { total: 0, exec: 0 });
    const entry = byWeek.get(w);
    entry.total += 1;
    if (o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC') entry.exec += 1;
  });

  let sortedWeeks = Array.from(byWeek.keys())
    .sort((a, b) => weekSortValue(a) - weekSortValue(b) || a.localeCompare(b));
  if (limit > 0 && sortedWeeks.length > limit) {
    sortedWeeks = sortedWeeks.slice(-limit);
  }

  const labels = sortedWeeks.length ? sortedWeeks : ['Sin datos'];
  const values = sortedWeeks.length
    ? sortedWeeks.map((w) => {
        const e = byWeek.get(w);
        return e.total ? Math.round((e.exec / e.total) * 1000) / 10 : 0;
      })
    : [0];
  return { sortedWeeks, labels, values };
}

function buildAdherenceChartConfig(sourceOrders, { textColor, gridColor, scale, dpr, animation = true, limit = 12 }) {
  const { sortedWeeks, labels, values } = buildAdherenceSeries(sourceOrders, limit);
  const metaSeries = labels.map(() => metaKpi);
  const pointColors = values.map((v) => (v >= metaKpi ? '#10B981' : v >= metaKpi - 10 ? '#F59E0B' : '#EF4444'));

  return {
    weekCount: sortedWeeks.length,
    config: {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: '% Adherencia PMS',
            data: values,
            borderColor: '#0284C7',
            backgroundColor: 'rgba(2, 132, 199, 0.14)',
            borderWidth: 2.5 * scale,
            pointRadius: 5 * scale,
            pointHoverRadius: 7 * scale,
            pointBackgroundColor: pointColors,
            pointBorderColor: '#FFFFFF',
            pointBorderWidth: 1.5,
            fill: true,
            tension: 0.25
          },
          {
            label: `Meta KPI (${metaKpi}%)`,
            data: metaSeries,
            borderColor: '#10B981',
            borderWidth: 2 * scale,
            borderDash: [6, 5],
            pointRadius: 0,
            fill: false
          }
        ]
      },
      options: {
        responsive: animation,
        maintainAspectRatio: false,
        animation,
        devicePixelRatio: dpr,
        plugins: {
          legend: {
            position: 'top',
            labels: { color: textColor, font: { size: 11 * scale, weight: '600' }, usePointStyle: true }
          },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y}%`
            }
          }
        },
        scales: {
          x: {
            ticks: { color: textColor, font: { size: 10.5 * scale, weight: '600' } },
            grid: { color: gridColor }
          },
          y: {
            min: 0,
            max: 105,
            ticks: {
              color: textColor,
              font: { size: 10.5 * scale },
              callback: (v) => `${v}%`
            },
            grid: { color: gridColor }
          }
        }
      }
    }
  };
}

function buildParetoChartConfig(periodOrders, { textColor, gridColor, scale, dpr, animation = true }) {
  const deviated = periodOrders.filter((o) => o.motivoDesviacion || o.reprogramado || o.estadoSAP === 'PENDIENTE');
  const counts = new Map();

  deviated.forEach((o) => {
    const reason = o.motivoDesviacion || 'Sin motivo asignado';
    counts.set(reason, (counts.get(reason) || 0) + 1);
  });

  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const totalCases = deviated.length;
  const labels = sorted.length ? sorted.map(([r]) => r) : ['Sin desviaciones'];
  const values = sorted.length ? sorted.map(([, c]) => c) : [0];

  let running = 0;
  const cumulativePct = sorted.length
    ? values.map((v) => {
        running += v;
        return totalCases > 0 ? Math.round((running / totalCases) * 1000) / 10 : 0;
      })
    : [0];

  const palette = ['#E11D48', '#F59E0B', '#0284C7', '#8B5CF6', '#EC4899', '#14B8A6', '#64748B'];
  const colors = labels.map((_, i) => (sorted.length ? palette[i % palette.length] : '#CBD5E1'));

  return {
    caseCount: totalCases,
    sorted,
    config: {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: 'Órdenes',
            data: values,
            backgroundColor: colors,
            borderRadius: 6,
            maxBarThickness: 32,
            yAxisID: 'y'
          },
          {
            type: 'line',
            label: '% Acumulado (Pareto)',
            data: cumulativePct,
            borderColor: '#0B2545',
            backgroundColor: '#0B2545',
            borderWidth: 2 * scale,
            pointRadius: 3.5 * scale,
            pointBackgroundColor: '#FFFFFF',
            pointBorderColor: '#0B2545',
            pointBorderWidth: 1.5,
            tension: 0.2,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: animation,
        maintainAspectRatio: false,
        animation,
        devicePixelRatio: dpr,
        plugins: {
          legend: {
            position: 'top',
            labels: { color: textColor, font: { size: 10.5 * scale, weight: '600' }, usePointStyle: true }
          },
          tooltip: {
            callbacks: {
              label: (ctx) => ctx.dataset.yAxisID === 'y1'
                ? `${ctx.dataset.label}: ${ctx.parsed.y}%`
                : `${ctx.dataset.label}: ${ctx.parsed.y} orden(es)`
            }
          }
        },
        scales: {
          x: {
            ticks: { color: textColor, font: { size: 9.5 * scale, weight: '600' } },
            grid: { display: false }
          },
          y: {
            beginAtZero: true,
            position: 'left',
            ticks: { color: textColor, stepSize: 1, precision: 0, font: { size: 10 * scale } },
            grid: { color: gridColor }
          },
          y1: {
            beginAtZero: true,
            max: 100,
            position: 'right',
            ticks: { color: textColor, font: { size: 10 * scale }, callback: (v) => `${v}%` },
            grid: { drawOnChartArea: false }
          }
        }
      }
    }
  };
}

function renderAdherenceChart(textColor, gridColor, scale, dpr) {
  const canvas = document.getElementById('adherenceChart');
  if (!canvas) return;

  const area = document.getElementById('areaFilter')?.value || 'ALL';
  const sourceOrders = activePeriodMode === 'week'
    ? ordersList.filter((o) => area === 'ALL' || o.area === area)
    : getPeriodOrders();

  const { weekCount, config } = buildAdherenceChartConfig(sourceOrders, {
    textColor,
    gridColor,
    scale,
    dpr,
    animation: true,
    limit: activePeriodMode === 'week' ? 10 : 0
  });
  setText('trendWeeksCount', `${weekCount} semana${weekCount === 1 ? '' : 's'}`);

  if (adherenceChartInstance) adherenceChartInstance.destroy();
  adherenceChartInstance = new window.Chart(canvas, config);
}

function renderDeviationsChart(textColor, gridColor, scale, dpr) {
  const canvas = document.getElementById('deviationsChart');
  if (!canvas) return;

  const period = getPeriodOrders();
  const { caseCount, config } = buildParetoChartConfig(period, {
    textColor,
    gridColor,
    scale,
    dpr,
    animation: true
  });
  setText('deviationsCount', `${caseCount} caso${caseCount === 1 ? '' : 's'}`);

  if (deviationsChartInstance) deviationsChartInstance.destroy();
  deviationsChartInstance = new window.Chart(canvas, config);
}

// ============================================================================
// RENDERIZADO DE TABLA OPERATIVA Y CONTROLES RÁPIDOS EN FILA
// ============================================================================

function getCicloCrossStatus(order) {
  if (!ciclosLoaded) return 'NONE';
  const omKey = String(order.numeroOrden || '').trim().toUpperCase().replace(/^0+/, '');
  const mhKey = String(order.tagEquipo || '').trim().toUpperCase();
  const wkKey = String(order.semanaPlanificada || '').trim().toUpperCase();
  const inCiclos = (omKey && ciclosByOm.has(omKey)) || (wkKey && mhKey && ciclosByWeekMh.has(`${wkKey}|${mhKey}`));
  if (inCiclos && order.estadoSAP !== 'CTEC') return 'MEDIDO_FALTA_SAP';
  if (inCiclos && order.estadoSAP === 'CTEC') return 'OK';
  if (!inCiclos && order.estadoSAP === 'CTEC') return 'CTEC_SIN_CICLO';
  return 'NONE';
}

function updateQuickPillsUI() {
  document.getElementById('pillReprogBtn')?.classList.toggle('is-active', activeQuickPill === 'REPROG');
  document.getElementById('pillSinAdjuntoBtn')?.classList.toggle('is-active', activeQuickPill === 'SIN_ADJUNTO');
  document.getElementById('pillFaltaCtecBtn')?.classList.toggle('is-active', activeQuickPill === 'FALTA_CTEC');
  document.getElementById('pillEmergentesBtn')?.classList.toggle('is-active', activeQuickPill === 'EMERGENTE');
  document.getElementById('pillCicloPendSapBtn')?.classList.toggle('is-active', activeQuickPill === 'CICLO_PEND_SAP');
}

function renderTable() {
  const tbody = document.getElementById('sapTableBody');
  if (!tbody) return;

  const filtered = getFilteredOrders();
  setText('visibleCount', filtered.length);
  updateQuickPillsUI();

  const editable = canEdit();

  if (!filtered.length) {
    const emptyMsg = ordersList.length === 0
      ? 'No hay órdenes SAP cargadas todavía. Arrastra un <strong>Reporte Excel SAP (IW38/IW39)</strong> arriba o usa <strong>Descargar Excel Ejemplo SAP</strong> para probar.'
      : 'No se encontraron órdenes SAP que coincidan con los filtros actuales.';
    tbody.innerHTML = `
      <tr>
        <td colspan="${editable ? 10 : 9}" class="py-12 px-4 text-center text-slate-500">
          <i class="fa-solid fa-clipboard-list text-slate-300 text-2xl block mb-2"></i>
          <p class="text-xs">${emptyMsg}</p>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map((o) => {
    const tipo = TIPO_META[o.tipoOrden] || TIPO_META.PMS_PROGRAMADO;
    const est = ESTADO_META[o.estadoSAP] || ESTADO_META.PENDIENTE;
    const isNotified = o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC';

    const estadoControl = editable
      ? `<select data-inline-action="estado" data-key="${escapeHtml(o.key)}" class="rounded-md border px-2 py-1 text-[11px] font-bold mono cursor-pointer focus:outline-none ${est.badgeClass}">
           <option value="PENDIENTE" ${o.estadoSAP === 'PENDIENTE' ? 'selected' : ''}>PENDIENTE</option>
           <option value="NOTI" ${o.estadoSAP === 'NOTI' ? 'selected' : ''}>NOTI</option>
           <option value="CTEC" ${o.estadoSAP === 'CTEC' ? 'selected' : ''}>CTEC</option>
         </select>`
      : `<span class="inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold mono ${est.badgeClass}">${escapeHtml(est.label)}</span>`;

    const adjBtnClass = o.tieneAdjunto
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
      : (isNotified ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100' : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200');
    const adjLabel = o.tieneAdjunto ? 'Adjunto OK' : (isNotified ? 'Sin Adjunto' : 'Sin Adjunto');
    const adjIcon = o.tieneAdjunto ? 'fa-paperclip' : (isNotified ? 'fa-triangle-exclamation' : 'fa-minus');

    const adjControl = editable
      ? `<button type="button" data-action="toggle-adjunto" data-key="${escapeHtml(o.key)}" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-bold transition ${adjBtnClass}" title="Clic para marcar o desmarcar informe técnico adjunto">
           <i class="fa-solid ${adjIcon} text-[10px]"></i><span>${adjLabel}</span>
         </button>`
      : `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${adjBtnClass}"><i class="fa-solid ${adjIcon} text-[10px]"></i>${adjLabel}</span>`;

    const reasonOptions = ['<option value="">— Sin motivo —</option>']
      .concat(DEVIATION_REASONS.map((r) => `<option value="${escapeHtml(r)}" ${o.motivoDesviacion === r ? 'selected' : ''}>${escapeHtml(r)}</option>`));
    if (o.motivoDesviacion && !DEVIATION_REASONS.includes(o.motivoDesviacion)) {
      reasonOptions.push(`<option value="${escapeHtml(o.motivoDesviacion)}" selected>${escapeHtml(o.motivoDesviacion)}</option>`);
    }

    const motivoControl = editable
      ? `<select data-inline-action="motivo" data-key="${escapeHtml(o.key)}" class="max-w-[175px] w-full bg-white border border-slate-200 rounded-md px-2 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-blue-500">
           ${reasonOptions.join('')}
         </select>`
      : `<span class="text-[11px] text-slate-600">${escapeHtml(o.motivoDesviacion || '—')}</span>`;

    const reprogClass = o.reprogramado
      ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-500'
      : 'bg-slate-100 text-slate-500 border-slate-200 hover:border-rose-300 hover:text-rose-700';

    const reprogControl = editable
      ? `<button type="button" data-action="toggle-reprog" data-key="${escapeHtml(o.key)}" class="inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-bold transition ${reprogClass}" title="Enviar o quitar de Bandeja de Reprogramación">
           <i class="fa-solid fa-rotate-right text-[10px]"></i><span>${o.reprogramado ? 'REPROG' : 'No'}</span>
         </button>`
      : (o.reprogramado ? '<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-bold text-[10px]">REPROG</span>' : '<span class="text-slate-400">—</span>');

    const actionsCell = editable ? `
      <td class="py-2.5 px-3 text-right whitespace-nowrap">
        <div class="inline-flex items-center gap-1">
          <button type="button" data-action="edit" data-key="${escapeHtml(o.key)}" class="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition" title="Editar orden completa">
            <i class="fa-solid fa-pen-to-square"></i>
          </button>
          <button type="button" data-action="delete" data-key="${escapeHtml(o.key)}" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 transition" title="Eliminar orden">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </div>
      </td>
    ` : '';

    const tipoTooltip = o.clasificacionAuto
      ? `Clic para reclasificar entre PMS y Emergente · Regla: ${o.clasificacionAuto}`
      : 'Clic para reclasificar manualmente entre PMS y Emergente';

    const tipoControl = editable
      ? `<button type="button" data-action="toggle-tipo" data-key="${escapeHtml(o.key)}" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold transition hover:opacity-85 ${tipo.badgeClass}" title="${escapeHtml(tipoTooltip)}">
           <span>${escapeHtml(tipo.label)}</span>
           <i class="fa-solid fa-repeat text-[9px] opacity-70"></i>
         </button>`
      : `<span class="inline-flex px-2 py-0.5 rounded-md border text-[10px] font-bold ${tipo.badgeClass}" title="${escapeHtml(o.clasificacionAuto || '')}">${escapeHtml(tipo.label)}</span>`;

    const orderYmd = getOrderDateYMD(o);
    const orderDateCl = formatDateCL(orderYmd);
    const orderDayName = (() => {
      if (!orderYmd || !/^\d{4}-\d{2}-\d{2}$/.test(orderYmd)) return '';
      const [y, m, d] = orderYmd.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      if (Number.isNaN(dt.getTime())) return '';
      return ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][dt.getDay()] || '';
    })();
    const cicloSt = getCicloCrossStatus(o);
    const cicloBadge = cicloSt === 'MEDIDO_FALTA_SAP'
      ? '<div class="mt-0.5"><span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 border border-violet-200 text-[9px] font-bold" title="Equipo/OM ya registrado en Ciclos, falta cierre CTEC en SAP">⚠ En Ciclos · Falta CTEC</span></div>'
      : cicloSt === 'OK'
        ? '<div class="mt-0.5"><span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold" title="Cruce verificado: registrado en Ciclos y CTEC en SAP">✓ En Ciclos</span></div>'
        : cicloSt === 'CTEC_SIN_CICLO'
          ? '<div class="mt-0.5"><span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 text-[9px] font-semibold" title="Cerrado en SAP pero sin registro coincidente en Ciclos">Sin registro Ciclos</span></div>'
          : '';

    return `
      <tr class="hover:bg-slate-50 transition" data-severity="${est.severity}">
        <td class="py-2.5 px-3 whitespace-nowrap">
          <div class="font-bold text-slate-800 mono">${escapeHtml(o.semanaPlanificada)}</div>
          <div class="text-[10px] text-slate-500 mono">${orderDayName ? `<span class="font-bold text-blue-700">${orderDayName}</span> · ` : ''}${escapeHtml(orderDateCl)}</div>
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <div class="font-extrabold text-blue-700 mono">${escapeHtml(o.numeroOrden)}</div>
          ${o.numeroAviso ? `<div class="text-[11px] text-slate-500 mono">Aviso: ${escapeHtml(o.numeroAviso)}</div>` : ''}
          ${cicloBadge}
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <div class="font-extrabold text-slate-900 mono">${escapeHtml(o.tagEquipo)}</div>
          <div class="text-[11px] text-slate-500 mono">${escapeHtml(o.area)}</div>
        </td>
        <td class="py-2.5 px-3">
          <div class="font-medium text-slate-800 max-w-[260px] truncate" title="${escapeHtml(o.descripcionTrabajo)}">${escapeHtml(o.descripcionTrabajo || '—')}</div>
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">${tipoControl}</td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">${estadoControl}</td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">${adjControl}</td>
        <td class="py-2.5 px-3">${motivoControl}</td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">${reprogControl}</td>
        ${actionsCell}
      </tr>
    `;
  }).join('');
}

function renderAll() {
  populateDynamicSelectors();
  updateKpiCards();
  renderCharts();
  renderTable();
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(val);
}

// ============================================================================
// FIREBASE: SUSCRIPCIÓN Y ACTUALIZACIONES RÁPIDAS
// ============================================================================

function subscribeToFirebase() {
  if (firebaseSubscribed) return;
  firebaseSubscribed = true;

  const badge = document.getElementById('syncStatusBadge');
  onValue(ref(db, COLLECTION_PATH), (snapshot) => {
    const raw = snapshot.val() || {};
    ordersMap = raw;
    ordersList = Object.entries(raw)
      .filter(([, val]) => val && typeof val === 'object')
      .map(([key, val]) => normalizeOrderRecord(key, val));

    if (badge) {
      badge.innerHTML = '<i class="fa-solid fa-circle-check text-emerald-600"></i><span>Sincronizado con Firebase</span>';
    }
    renderAll();
  }, (err) => {
    console.error('Error leyendo Control SAP:', err);
    if (badge) {
      badge.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-rose-600"></i><span>Error de permisos o conexión Firebase</span>';
    }
    toast('No se pudo leer el nodo de Control SAP. Publica las reglas de moncon_control_sap_v1 en Firebase Console.', 'error');
  });

  // Cruce de solo lectura contra registros de Ciclos (moncon_ciclos_records_v3)
  onValue(ref(db, CICLOS_RECORDS_PATH), (snap) => {
    const rawC = snap.val() || {};
    const omSet = new Set();
    const wkMhSet = new Set();
    const items = Array.isArray(rawC) ? rawC : Object.values(rawC);
    items.forEach((rec) => {
      if (!rec || typeof rec !== 'object') return;
      const om = String(rec.om || rec.orden || rec.numeroOrden || '').trim().toUpperCase().replace(/^0+/, '');
      if (om) omSet.add(om);
      const mh = extractTag(rec.equipo || rec.tag || rec.tagEquipo || '');
      const wk = normalizeWeekCode(rec.semana || rec.pms || '');
      if (wk && mh) wkMhSet.add(`${wk}|${mh}`);
    });
    ciclosByOm = omSet;
    ciclosByWeekMh = wkMhSet;
    ciclosLoaded = true;
    if (ordersList.length) renderTable();
  }, () => {});
}

async function patchOrderField(key, patch, auditAction, auditDetail) {
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura.', 'warning');
    return;
  }
  const order = ordersList.find((o) => o.key === key);
  if (!order) return;

  try {
    await update(ref(db, `${COLLECTION_PATH}/${key}`), {
      ...patch,
      updatedAt: Date.now(),
      updatedBy: (window.MonconAuth && window.MonconAuth.profile && window.MonconAuth.profile.nombre) || ''
    });
    logAudit(auditAction, `${order.numeroOrden} · ${order.tagEquipo}`, auditDetail);
  } catch (err) {
    console.error('Error actualizando orden SAP:', err);
    toast('No se pudo actualizar la orden en Firebase.', 'error');
  }
}

async function deleteOrder(key) {
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura.', 'warning');
    return;
  }
  const order = ordersList.find((o) => o.key === key);
  if (!order) return;

  const ok = await confirmAction({
    title: `¿Eliminar orden ${order.numeroOrden}?`,
    message: `Se quitará la orden ${order.numeroOrden} (${order.tagEquipo} · ${order.semanaPlanificada}) del registro de Control SAP.`,
    confirmText: 'Eliminar orden',
    cancelText: 'Cancelar',
    tone: 'danger'
  });
  if (!ok) return;

  try {
    await remove(ref(db, `${COLLECTION_PATH}/${key}`));
    logAudit('eliminar', `${order.numeroOrden} · ${order.tagEquipo}`, `Semana ${order.semanaPlanificada}`);
    toast(`Orden ${order.numeroOrden} eliminada.`, 'success');
  } catch (err) {
    console.error('Error eliminando orden SAP:', err);
    toast('No se pudo eliminar la orden en Firebase.', 'error');
  }
}

// ============================================================================
// MODAL AGREGAR / EDITAR ORDEN
// ============================================================================

function openOrderModal(key = null) {
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura.', 'warning');
    return;
  }
  const form = document.getElementById('orderForm');
  const title = document.getElementById('orderModalTitle');
  form.reset();

  if (key) {
    const o = ordersList.find((item) => item.key === key);
    if (!o) return;
    if (window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
      window.MonconUI.marcarEdicion(`OM ${o.numeroOrden}`);
    }
    title.textContent = `Editar Orden SAP · ${o.numeroOrden}`;
    document.getElementById('fOrderKey').value = o.key;
    document.getElementById('fNumeroOrden').value = o.numeroOrden;
    document.getElementById('fNumeroAviso').value = o.numeroAviso;
    document.getElementById('fSemanaPlanificada').value = o.semanaPlanificada;
    document.getElementById('fFechaProgramada').value = getOrderDateYMD(o);
    document.getElementById('fTagEquipo').value = o.tagEquipo;
    ensureAreaOption(o.area);
    document.getElementById('fArea').value = o.area;
    document.getElementById('fTipoOrden').value = o.tipoOrden;
    document.getElementById('fDescripcionTrabajo').value = o.descripcionTrabajo;
    document.getElementById('fEstadoSAP').value = o.estadoSAP;
    ensureMotivoOption(o.motivoDesviacion);
    document.getElementById('fMotivoDesviacion').value = o.motivoDesviacion;
    document.getElementById('fTieneAdjunto').checked = o.tieneAdjunto;
    document.getElementById('fReprogramado').checked = o.reprogramado;
  } else {
    title.textContent = 'Nueva Orden / PMS';
    document.getElementById('fOrderKey').value = '';
    const activeWeek = document.getElementById('weekFilter')?.value;
    document.getElementById('fSemanaPlanificada').value = activeWeek && activeWeek !== 'ALL' ? activeWeek : currentPmsCode();
    document.getElementById('fFechaProgramada').value = formatDateLocal(new Date());
    document.getElementById('fTipoOrden').value = 'PMS_PROGRAMADO';
    document.getElementById('fEstadoSAP').value = 'PENDIENTE';
  }

  document.getElementById('orderModal').classList.remove('hidden');
  document.getElementById('fNumeroOrden').focus();
}

function ensureAreaOption(areaCode) {
  const sel = document.getElementById('fArea');
  if (!sel || !areaCode) return;
  if (!Array.from(sel.options).some((opt) => opt.value === areaCode)) {
    const opt = document.createElement('option');
    opt.value = areaCode;
    opt.textContent = areaCode;
    sel.appendChild(opt);
  }
}

function ensureMotivoOption(motivo) {
  const sel = document.getElementById('fMotivoDesviacion');
  if (!sel || !motivo) return;
  if (!Array.from(sel.options).some((opt) => opt.value === motivo)) {
    const opt = document.createElement('option');
    opt.value = motivo;
    opt.textContent = motivo;
    sel.appendChild(opt);
  }
}

async function handleOrderFormSubmit(event) {
  event.preventDefault();
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura.', 'warning');
    return;
  }

  const oldKey = document.getElementById('fOrderKey').value.trim();
  const numeroOrden = document.getElementById('fNumeroOrden').value.trim().toUpperCase();
  const numeroAviso = document.getElementById('fNumeroAviso').value.trim().toUpperCase();
  const rawFechaProg = document.getElementById('fFechaProgramada')?.value.trim() || '';
  const parsedFechaProg = rawFechaProg ? parseFlexibleDate(rawFechaProg) : null;
  const semanaPlanificada = normalizeWeekCode(document.getElementById('fSemanaPlanificada').value);
  const fechaProgramada = parsedFechaProg
    ? formatDateLocal(parsedFechaProg)
    : (pmsWeekStartDate(semanaPlanificada) ? formatDateLocal(pmsWeekStartDate(semanaPlanificada)) : '');
  const tagEquipo = extractTag(document.getElementById('fTagEquipo').value);
  const area = extractArea(document.getElementById('fArea').value, tagEquipo);
  const tipoOrden = normalizeTipoOrden(document.getElementById('fTipoOrden').value);
  const descripcionTrabajo = document.getElementById('fDescripcionTrabajo').value.trim();
  const estadoSAP = normalizeEstadoSAP(document.getElementById('fEstadoSAP').value);
  const motivoDesviacion = document.getElementById('fMotivoDesviacion').value.trim();
  const tieneAdjunto = document.getElementById('fTieneAdjunto').checked;
  const reprogramado = document.getElementById('fReprogramado').checked;

  if (!numeroOrden || !tagEquipo || !descripcionTrabajo) {
    toast('Completa N° Orden SAP, TAG Equipo y Descripción del Trabajo.', 'error');
    return;
  }

  const newKey = sanitizeKey(numeroOrden);
  const existing = oldKey ? ordersMap[oldKey] : ordersMap[newKey];
  const payload = {
    ...(existing && typeof existing === 'object' ? existing : {}),
    numeroOrden,
    numeroAviso,
    tagEquipo,
    descripcionTrabajo,
    area,
    semanaPlanificada,
    fechaProgramada,
    tipoOrden,
    tipoManual: true,
    estadoSAP,
    tieneAdjunto,
    motivoDesviacion,
    reprogramado,
    updatedAt: Date.now(),
    updatedBy: (window.MonconAuth && window.MonconAuth.profile && window.MonconAuth.profile.nombre) || ''
  };

  try {
    const batch = { [newKey]: payload };
    if (oldKey && oldKey !== newKey) batch[oldKey] = null;
    await update(ref(db, COLLECTION_PATH), batch);
    logAudit(oldKey ? 'editar' : 'crear', `${numeroOrden} · ${tagEquipo}`, `${semanaPlanificada} · ${estadoSAP} · Adjunto:${tieneAdjunto ? 'SI' : 'NO'}`);
    closeModal('orderModal');
    toast(oldKey ? `Orden ${numeroOrden} actualizada.` : `Orden ${numeroOrden} creada.`, 'success');
  } catch (err) {
    console.error('Error guardando orden SAP:', err);
    toast('No se pudo guardar la orden en Firebase.', 'error');
  }
}

// ============================================================================
// CIERRE SEMANAL / PASAR PENDIENTES A REPROGRAMACIÓN
// ============================================================================

function openCloseWeekModal() {
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura. No puedes cerrar el período.', 'warning');
    return;
  }

  const period = getPeriodOrders();
  const pInfo = getActivePeriodInfo();
  const pendingPms = period.filter((o) =>
    o.tipoOrden === 'PMS_PROGRAMADO' && o.estadoSAP !== 'NOTI' && o.estadoSAP !== 'CTEC'
  );

  if (!pendingPms.length) {
    toast(`No hay órdenes PMS pendientes (!= NOTI y != CTEC) en ${pInfo.label}.`, 'info');
    return;
  }

  setText('closeWeekSubtitle', `${pInfo.label} · ${pendingPms.length} orden(es) PMS no ejecutadas detectadas`);

  const defaultReason = document.getElementById('closeWeekDefaultReason')?.value || DEVIATION_REASONS[0];
  const tbody = document.getElementById('closeWeekTableBody');
  if (tbody) {
    tbody.innerHTML = pendingPms.map((o) => {
      const currentReason = o.motivoDesviacion || defaultReason;
      const reasonOptions = DEVIATION_REASONS.map((r) =>
        `<option value="${escapeHtml(r)}" ${currentReason === r ? 'selected' : ''}>${escapeHtml(r)}</option>`
      );
      if (currentReason && !DEVIATION_REASONS.includes(currentReason)) {
        reasonOptions.push(`<option value="${escapeHtml(currentReason)}" selected>${escapeHtml(currentReason)}</option>`);
      }

      return `
        <tr data-close-row="${escapeHtml(o.key)}">
          <td class="py-2 px-2.5 text-center">
            <input type="checkbox" class="close-week-check rounded border-slate-300 text-rose-600" data-key="${escapeHtml(o.key)}" checked />
          </td>
          <td class="py-2 px-2.5 font-bold text-blue-700 mono whitespace-nowrap">${escapeHtml(o.numeroOrden)}</td>
          <td class="py-2 px-2.5 mono whitespace-nowrap">${escapeHtml(o.semanaPlanificada)}</td>
          <td class="py-2 px-2.5 whitespace-nowrap">
            <span class="font-bold mono text-slate-900">${escapeHtml(o.tagEquipo)}</span>
            <span class="text-slate-500 mono ml-1">(${escapeHtml(o.area)})</span>
          </td>
          <td class="py-2 px-2.5 max-w-[220px] truncate" title="${escapeHtml(o.descripcionTrabajo)}">${escapeHtml(o.descripcionTrabajo || '—')}</td>
          <td class="py-2 px-2.5">
            <select class="close-week-reason w-full bg-white border border-slate-200 rounded-md px-2 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-rose-500" data-key="${escapeHtml(o.key)}">
              ${reasonOptions.join('')}
            </select>
          </td>
        </tr>
      `;
    }).join('');
  }

  const selectAll = document.getElementById('closeWeekSelectAll');
  if (selectAll) selectAll.checked = true;
  updateCloseWeekCounter();
  document.getElementById('closeWeekModal')?.classList.remove('hidden');
}

function updateCloseWeekCounter() {
  const checks = Array.from(document.querySelectorAll('#closeWeekTableBody .close-week-check'));
  const selected = checks.filter((c) => c.checked).length;
  setText('closeWeekCounter', `${selected} de ${checks.length} orden(es) seleccionadas para pasar a REPROG`);
  const btn = document.getElementById('btnConfirmCloseWeek');
  if (btn) btn.disabled = selected === 0;
}

async function confirmCloseWeek() {
  if (!canEdit()) return;
  const rows = Array.from(document.querySelectorAll('#closeWeekTableBody tr[data-close-row]'));
  const selectedItems = [];

  rows.forEach((tr) => {
    const chk = tr.querySelector('.close-week-check');
    const sel = tr.querySelector('.close-week-reason');
    if (chk && chk.checked) {
      selectedItems.push({
        key: chk.dataset.key,
        motivoDesviacion: (sel && sel.value) ? sel.value.trim() : DEVIATION_REASONS[0]
      });
    }
  });

  if (!selectedItems.length) {
    toast('Selecciona al menos una orden PMS para marcar como REPROG.', 'warning');
    return;
  }

  const pInfo = getActivePeriodInfo();
  const userName = (window.MonconAuth && window.MonconAuth.profile && window.MonconAuth.profile.nombre) || '';
  const nowTs = Date.now();
  const batch = {};

  selectedItems.forEach(({ key, motivoDesviacion }) => {
    batch[`${key}/reprogramado`] = true;
    batch[`${key}/motivoDesviacion`] = motivoDesviacion;
    batch[`${key}/cerradoEnPeriodo`] = pInfo.label;
    batch[`${key}/updatedAt`] = nowTs;
    batch[`${key}/updatedBy`] = userName;
  });

  try {
    const uploadedWeeks = Array.from(new Set(rows.map((r) => r.payload && r.payload.semanaPlanificada).filter(Boolean)))
      .sort((a, b) => weekSortValue(b) - weekSortValue(a));
    if (uploadedWeeks.length > 0) {
      pendingUploadedWeek = uploadedWeeks[0];
    }
    await update(ref(db, COLLECTION_PATH), batch);
    logAudit('cierre_semanal', pInfo.label, `${selectedItems.length} PMS pendientes pasadas a REPROG`);
    closeModal('closeWeekModal');
    toast(`Cierre aplicado: ${selectedItems.length} orden(es) PMS marcadas como REPROG.`, 'success');
  } catch (err) {
    console.error('Error en cierre semanal SAP:', err);
    toast('No se pudo guardar el cierre semanal en Firebase.', 'error');
  }
}

// ============================================================================
// EXPORTACIÓN: DOBLE PDF EJECUTIVO (pdf-report.js) Y CSV
// ============================================================================

function getPdfStamp() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  return { dd, mm, yy, stamp: `${dd}-${mm}-${yy}` };
}

function getStatusPillForKpis(k) {
  if (k.pmsTotal === 0) return { text: 'SIN PMS PROGRAMADOS', tone: 'info' };
  if (k.adherenciaPct < metaKpi - 10) return { text: `BAJO META (${k.adherenciaPct.toFixed(1)}%)`, tone: 'critical' };
  if (k.adherenciaPct < metaKpi) return { text: `ALERTA ADHERENCIA (${k.adherenciaPct.toFixed(1)}%)`, tone: 'warning' };
  return { text: `META CUMPLIDA (${k.adherenciaPct.toFixed(1)}%)`, tone: 'normal' };
}

/**
 * Renderiza un gráfico Chart.js en un canvas fuera de pantalla con fondo blanco sólido (#FFFFFF)
 * y tipografía oscura (#0F172A), independiente de si la UI está en Modo Sala (oscuro).
 */
function captureCleanWhiteChart(chartConfig, width = 1100, height = 430) {
  if (!window.Chart) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const whiteBgPlugin = {
    id: 'monconPdfWhiteBg',
    beforeDraw(chart) {
      const c = chart.ctx;
      c.save();
      c.fillStyle = '#FFFFFF';
      c.fillRect(0, 0, chart.width, chart.height);
      c.restore();
    }
  };

  const configClone = {
    ...chartConfig,
    plugins: [...(chartConfig.plugins || []), whiteBgPlugin]
  };

  const tempChart = new window.Chart(ctx, configClone);
  const dataUrl = canvas.toDataURL('image/png', 1.0);
  tempChart.destroy();
  return { dataUrl, width, height };
}

// BOTÓN 1: PDF OPERATIVO (PMS & REPROGRAMACIÓN)
async function exportOperationalSapPdf() {
  const period = getPeriodOrders();
  const filtered = getFilteredOrders();
  if (!period.length) {
    toast('No hay órdenes SAP en el período seleccionado para generar el PDF Operativo.', 'warning');
    return;
  }

  const k = computeKpis(period);
  const { dd, mm, yy } = getPdfStamp();
  const pInfo = getActivePeriodInfo();
  const areaSel = document.getElementById('areaFilter');
  const areaText = areaSel && areaSel.value !== 'ALL' ? areaSel.selectedOptions[0].text : 'Todas las áreas';
  const statusPill = getStatusPillForKpis(k);

  const sections = [];

  // Sección 1: Tabla exclusiva de PMS Pendientes para Reprogramación (REPROG)
  const reprogList = period.filter((o) =>
    o.reprogramado || (o.tipoOrden === 'PMS_PROGRAMADO' && o.estadoSAP !== 'NOTI' && o.estadoSAP !== 'CTEC')
  );
  if (reprogList.length > 0) {
    const reprogRows = reprogList.map((o) => [
      o.numeroOrden,
      o.semanaPlanificada,
      formatDateCL(getOrderDateYMD(o)),
      `${o.tagEquipo} (${o.area})`,
      o.descripcionTrabajo || '—',
      o.motivoDesviacion || 'Sin motivo asignado',
      o.reprogramado ? 'REPROG' : o.estadoSAP
    ]);
    const reprogHighlight = {};
    reprogList.forEach((_, idx) => { reprogHighlight[idx] = 'critical'; });

    sections.push({
      heading: `PMS Pendientes para Reprogramación (${reprogList.length} órdenes)`,
      note: 'Listado exclusivo de órdenes PMS no ejecutadas o marcadas REPROG con su motivo de desviación.',
      table: {
        headers: ['Orden SAP', 'Semana', 'Fecha', 'Equipo / Área', 'Descripción del Trabajo', 'Motivo Desviación', 'Marca'],
        widths: [1.15, 1.05, 1.0, 1.35, 2.3, 1.75, 0.85],
        rows: reprogRows,
        highlight: reprogHighlight
      }
    });
  } else {
    sections.push({
      heading: 'PMS Pendientes para Reprogramación',
      tone: 'normal',
      paragraphs: ['No se registran órdenes PMS pendientes ni marcadas para reprogramación en el período seleccionado.']
    });
  }

  // Sección 2: Listado de Órdenes Emergentes del período
  const emergList = period.filter((o) => o.tipoOrden === 'EMERGENTE');
  if (emergList.length > 0) {
    const emergHighlight = {};
    const emergRows = emergList.map((o, idx) => {
      emergHighlight[idx] = o.estadoSAP === 'PENDIENTE' ? 'critical' : 'warning';
      return [
        o.numeroOrden,
        o.semanaPlanificada,
        formatDateCL(getOrderDateYMD(o)),
        `${o.tagEquipo} (${o.area})`,
        o.descripcionTrabajo || '—',
        o.estadoSAP,
        o.tieneAdjunto ? 'OK' : 'FALTA'
      ];
    });

    sections.push({
      heading: `Órdenes Emergentes del Período (${emergList.length})`,
      note: 'Trabajos no programados (quiebre de programa, prioridad crítica o emergencia operacional).',
      table: {
        headers: ['Orden SAP', 'Semana', 'Fecha', 'Equipo / Área', 'Descripción', 'Estado', 'Adjunto'],
        widths: [1.15, 1.05, 1.0, 1.35, 2.7, 0.85, 0.8],
        rows: emergRows,
        highlight: emergHighlight
      }
    });
  } else {
    sections.push({
      heading: 'Órdenes Emergentes del Período',
      tone: 'info',
      paragraphs: ['No se registraron órdenes emergentes en el período seleccionado.']
    });
  }

  // Sección 3: Control de Adjuntos Técnicos (NOTI sin adjunto) y Cierres CTEC
  const missingAdj = period.filter((o) => (o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC') && !o.tieneAdjunto);
  const notiNoCtec = period.filter((o) => o.estadoSAP === 'NOTI');
  sections.push({
    heading: 'Cumplimiento de Adjuntos Técnicos y Cierres CTEC',
    tone: (missingAdj.length > 0 || notiNoCtec.length > 0) ? 'warning' : 'normal',
    paragraphs: [
      { text: `Cumplimiento de Adjuntos Técnicos (NOTI + CTEC): ${k.adjuntosPct.toFixed(1)}% (${k.withAttachment} con informe adjunto vs. ${k.withoutAttachment} sin adjunto sobre ${k.notifiedTotal} órdenes ejecutadas).`, bold: true },
      `Cierres Técnicos (CTEC): ${k.ctecTotal} órdenes cerradas técnicamente y ${k.notiPendingCtec} órdenes en estado NOTI pendientes de cierre CTEC.`
    ]
  });

  // Sección 4: Detalle Operativo de Órdenes SAP en vista
  const detailHighlight = {};
  const detailRows = filtered.map((o, idx) => {
    if (o.estadoSAP === 'PENDIENTE' || o.reprogramado) detailHighlight[idx] = 'critical';
    else if (o.estadoSAP === 'NOTI' && !o.tieneAdjunto) detailHighlight[idx] = 'warning';

    return [
      o.numeroOrden,
      o.semanaPlanificada,
      `${o.tagEquipo} (${o.area})`,
      (TIPO_META[o.tipoOrden] || {}).short || o.tipoOrden,
      o.estadoSAP,
      o.tieneAdjunto ? 'SI' : 'NO',
      o.descripcionTrabajo || '—',
      o.motivoDesviacion || '—'
    ];
  });

  sections.push({
    heading: `Detalle Operativo de Órdenes SAP (${filtered.length} en vista)`,
    table: {
      headers: ['Orden', 'Semana', 'Equipo / Área', 'Tipo', 'Estado', 'Adj.', 'Descripción', 'Motivo'],
      widths: [1.2, 1.1, 1.45, 0.8, 0.9, 0.55, 2.55, 1.5],
      rows: detailRows,
      highlight: detailHighlight
    }
  });

  const prefix = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.sap) || 'SAP-';
  const identidad = CONFIG_PLANTA.identidad || {};

  try {
    await generateCorporatePdf({
      title: 'Informe Operativo SAP · PMS y Reprogramación',
      subtitle: `${identidad.organizacion || 'CPF Ingeniería Ltda'} · ${identidad.planta || 'Mina Los Colorados'} · ${pInfo.label}`,
      reference: `${prefix}OP-${dd}${mm}${yy}`,
      status: statusPill,
      meta: [
        { label: 'Período Evaluado', value: pInfo.label },
        { label: 'Área Planta', value: areaText },
        { label: 'Meta Adherencia', value: `${metaKpi}%` }
      ],
      kpis: [
        {
          label: 'Adherencia PMS',
          value: k.pmsTotal > 0 ? `${k.adherenciaPct.toFixed(1)}%` : '—',
          sub: `${k.pmsExec}/${k.pmsTotal} ejecutadas · Meta ${metaKpi}%`,
          tone: k.adherenciaPct >= metaKpi ? 'normal' : (k.adherenciaPct >= metaKpi - 10 ? 'warning' : 'critical')
        },
        {
          label: 'Adjuntos Técnicos',
          value: k.notifiedTotal > 0 ? `${k.adjuntosPct.toFixed(1)}%` : '—',
          sub: `${k.withAttachment} con adj. · ${k.withoutAttachment} sin adj.`,
          tone: k.withoutAttachment === 0 ? 'normal' : 'warning'
        },
        {
          label: 'Cierres CTEC',
          value: String(k.ctecTotal),
          sub: `${k.notiPendingCtec} NOTI sin CTEC`,
          tone: k.notiPendingCtec > 0 ? 'info' : 'normal'
        },
        {
          label: 'Emerg. / Reprog.',
          value: `${k.emergentesTotal} / ${k.reprogTotal}`,
          sub: 'Emergentes / Bandeja Reprog',
          tone: k.reprogTotal > 0 ? 'critical' : 'navy'
        }
      ],
      sections,
      fileName: `PDF_Operativo_SAP_${pInfo.fileTag}.pdf`
    });
  } catch (err) {
    console.error('Error generando PDF Operativo SAP:', err);
    toast('No se pudo generar el PDF Operativo SAP.', 'error');
  }
}

// BOTÓN 2: PDF RESUMEN EJECUTIVO (CIERRE DE PERÍODO / ESTADÍSTICAS)
async function exportExecutiveSapPdf() {
  const period = getPeriodOrders();
  if (!period.length) {
    toast('No hay órdenes SAP en el período seleccionado para generar el PDF Resumen Ejecutivo.', 'warning');
    return;
  }

  const k = computeKpis(period);
  const { dd, mm, yy } = getPdfStamp();
  const pInfo = getActivePeriodInfo();
  const areaSel = document.getElementById('areaFilter');
  const areaText = areaSel && areaSel.value !== 'ALL' ? areaSel.selectedOptions[0].text : 'Todas las áreas';
  const statusPill = getStatusPillForKpis(k);

  // Agrupación semana a semana dentro del período seleccionado
  const weekMap = new Map();
  period.forEach((o) => {
    const w = o.semanaPlanificada || 'SIN-SEM';
    if (!weekMap.has(w)) {
      weekMap.set(w, {
        pmsTotal: 0, pmsExec: 0, notified: 0, adjOk: 0, ctec: 0, emerg: 0, reprog: 0
      });
    }
    const row = weekMap.get(w);
    const isExec = o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC';
    if (o.tipoOrden === 'PMS_PROGRAMADO') {
      row.pmsTotal += 1;
      if (isExec) row.pmsExec += 1;
    }
    if (isExec) {
      row.notified += 1;
      if (o.tieneAdjunto) row.adjOk += 1;
    }
    if (o.estadoSAP === 'CTEC') row.ctec += 1;
    if (o.tipoOrden === 'EMERGENTE') row.emerg += 1;
    if (o.reprogramado || (o.tipoOrden === 'PMS_PROGRAMADO' && !isExec)) row.reprog += 1;
  });

  const sortedWeeks = Array.from(weekMap.keys())
    .sort((a, b) => weekSortValue(a) - weekSortValue(b) || a.localeCompare(b));

  const weeklyHighlight = {};
  const weeklyRows = sortedWeeks.map((w, idx) => {
    const d = weekMap.get(w);
    const adh = d.pmsTotal > 0 ? Math.round((d.pmsExec / d.pmsTotal) * 1000) / 10 : 0;
    const adjPct = d.notified > 0 ? Math.round((d.adjOk / d.notified) * 1000) / 10 : 0;
    if (d.pmsTotal > 0) {
      if (adh < metaKpi - 10) weeklyHighlight[idx] = 'critical';
      else if (adh < metaKpi) weeklyHighlight[idx] = 'warning';
      else weeklyHighlight[idx] = 'normal';
    }
    return [
      w,
      String(d.pmsTotal),
      String(d.pmsExec),
      d.pmsTotal > 0 ? `${adh.toFixed(1)}%` : '—',
      d.notified > 0 ? `${d.adjOk}/${d.notified} (${adjPct.toFixed(0)}%)` : '—',
      String(d.ctec),
      String(d.emerg),
      String(d.reprog)
    ];
  });

  // Fila total consolidada
  weeklyRows.push([
    'TOTAL PERÍODO',
    String(k.pmsTotal),
    String(k.pmsExec),
    k.pmsTotal > 0 ? `${k.adherenciaPct.toFixed(1)}%` : '—',
    k.notifiedTotal > 0 ? `${k.withAttachment}/${k.notifiedTotal} (${k.adjuntosPct.toFixed(0)}%)` : '—',
    String(k.ctecTotal),
    String(k.emergentesTotal),
    String(k.reprogTotal)
  ]);
  weeklyHighlight[weeklyRows.length - 1] = 'info';

  // Captura limpia de ambos gráficos sobre fondo blanco sólido (#FFFFFF)
  const pdfTextColor = '#0F172A';
  const pdfGridColor = '#E2E8F0';
  const adherenceSource = sortedWeeks.length > 1
    ? period
    : ordersList.filter((o) => {
        const area = document.getElementById('areaFilter')?.value || 'ALL';
        return area === 'ALL' || o.area === area;
      });
  const adherenceCfg = buildAdherenceChartConfig(adherenceSource, {
    textColor: pdfTextColor,
    gridColor: pdfGridColor,
    scale: 1.15,
    dpr: 2,
    animation: false,
    limit: sortedWeeks.length > 1 ? 0 : 10
  });
  const paretoCfg = buildParetoChartConfig(period, {
    textColor: pdfTextColor,
    gridColor: pdfGridColor,
    scale: 1.15,
    dpr: 2,
    animation: false
  });

  const adherenceImg = captureCleanWhiteChart(adherenceCfg.config, 1100, 420);
  const paretoImg = captureCleanWhiteChart(paretoCfg.config, 1100, 420);

  // Causa principal de desviación para el resumen gerencial
  const topCause = paretoCfg.sorted.length
    ? `${paretoCfg.sorted[0][0]} (${paretoCfg.sorted[0][1]} caso${paretoCfg.sorted[0][1] === 1 ? '' : 's'})`
    : 'Sin desviaciones registradas';

  const sections = [];

  // Sección 1: Resumen Gerencial de Adherencia
  sections.push({
    heading: 'Resumen Gerencial de Adherencia y Gestión',
    tone: statusPill.tone,
    paragraphs: [
      {
        text: `Durante ${pInfo.label} (${areaText}), la adherencia al programa PMS alcanzó ${k.pmsTotal > 0 ? `${k.adherenciaPct.toFixed(1)}%` : 'N/A'} (${k.pmsExec} de ${k.pmsTotal} órdenes PMS ejecutadas) frente a una meta definida de ${metaKpi}%.`,
        bold: true
      },
      `Se registraron ${k.notifiedTotal} órdenes ejecutadas en total (NOTI + CTEC), con ${k.adjuntosPct.toFixed(1)}% de cumplimiento en adjuntos técnicos (${k.withAttachment} con respaldo / ${k.withoutAttachment} sin adjunto) y ${k.ctecTotal} cierres técnicos CTEC completos.`,
      `Se atendieron ${k.emergentesExec} de ${k.emergentesTotal} órdenes emergentes fuera de programa y quedaron ${k.reprogTotal} órdenes en bandeja de reprogramación. Principal causa de desviación: ${topCause}.`
    ]
  });

  // Sección 2: Tabla Comparativa Semana a Semana
  sections.push({
    heading: `Comparativa Semana a Semana (${sortedWeeks.length} semana${sortedWeeks.length === 1 ? '' : 's'})`,
    note: 'Evolución semanal de adherencia PMS, cumplimiento de adjuntos técnicos, cierres CTEC, emergentes y reprogramaciones.',
    table: {
      headers: ['Semana', 'PMS Prog.', 'PMS Ejec.', '% Adher.', 'Adjuntos OK', 'CTEC', 'Emerg.', 'Reprog.'],
      widths: [1.35, 0.9, 0.9, 0.95, 1.5, 0.75, 0.8, 0.85],
      rows: weeklyRows,
      highlight: weeklyHighlight
    }
  });

  // Sección 3: Gráfico Tendencia de Adherencia
  if (adherenceImg) {
    sections.push({
      heading: 'Tendencia de Adherencia PMS vs. Meta',
      image: {
        dataUrl: adherenceImg.dataUrl,
        width: adherenceImg.width,
        height: adherenceImg.height,
        caption: `Evolución porcentual de adherencia semanal vs. Meta KPI (${metaKpi}%) · ${pInfo.label}.`
      }
    });
  }

  // Sección 4: Gráfico Pareto de Causas de Desviación
  if (paretoImg) {
    sections.push({
      heading: 'Pareto de Causas de Desviación / Reprogramación',
      image: {
        dataUrl: paretoImg.dataUrl,
        width: paretoImg.width,
        height: paretoImg.height,
        caption: `Distribución de causas y porcentaje acumulado sobre ${paretoCfg.caseCount} orden(es) con desviación en ${pInfo.label}.`
      }
    });
  }

  // Sección 5: Consolidado de Trabajos Ejecutados y Emergentes por Área
  const areaMap = new Map();
  period.forEach((o) => {
    const a = o.area || 'PLANTA';
    if (!areaMap.has(a)) areaMap.set(a, { pmsTotal: 0, pmsExec: 0, emergTotal: 0, emergExec: 0, ctec: 0, reprog: 0 });
    const entry = areaMap.get(a);
    const isExec = o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC';
    if (o.tipoOrden === 'PMS_PROGRAMADO') {
      entry.pmsTotal += 1;
      if (isExec) entry.pmsExec += 1;
    } else if (o.tipoOrden === 'EMERGENTE') {
      entry.emergTotal += 1;
      if (isExec) entry.emergExec += 1;
    }
    if (o.estadoSAP === 'CTEC') entry.ctec += 1;
    if (o.reprogramado || (o.tipoOrden === 'PMS_PROGRAMADO' && !isExec)) entry.reprog += 1;
  });

  const areaRows = Array.from(areaMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([areaCode, d]) => {
      const adh = d.pmsTotal > 0 ? `${(Math.round((d.pmsExec / d.pmsTotal) * 1000) / 10).toFixed(1)}%` : '—';
      return [
        areaCode,
        String(d.pmsTotal),
        String(d.pmsExec),
        adh,
        `${d.emergExec}/${d.emergTotal}`,
        String(d.ctec),
        String(d.reprog)
      ];
    });

  sections.push({
    heading: 'Consolidado de Trabajos Ejecutados y Emergentes por Área',
    table: {
      headers: ['Área', 'PMS Prog.', 'PMS Ejec.', '% Adherencia', 'Emerg. Ejec/Tot', 'CTEC', 'Reprog.'],
      widths: [1.3, 1.0, 1.0, 1.15, 1.35, 0.9, 0.9],
      rows: areaRows
    }
  });

  // Sub-listado de trabajos emergentes ejecutados o registrados en el período
  const emergentes = period.filter((o) => o.tipoOrden === 'EMERGENTE');
  if (emergentes.length > 0) {
    sections.push({
      heading: `Detalle Consolidado de Emergentes (${emergentes.length})`,
      table: {
        headers: ['Orden SAP', 'Fecha', 'Equipo / Área', 'Descripción del Trabajo', 'Estado', 'Adj.'],
        widths: [1.15, 1.0, 1.4, 3.2, 0.85, 0.65],
        rows: emergentes.map((o) => [
          o.numeroOrden,
          formatDateCL(getOrderDateYMD(o)),
          `${o.tagEquipo} (${o.area})`,
          o.descripcionTrabajo || '—',
          o.estadoSAP,
          o.tieneAdjunto ? 'SI' : 'NO'
        ])
      }
    });
  }

  // Detalle operativo completo de órdenes del período hasta la fecha
  sections.push({
    heading: `Detalle Operativo de Órdenes del Período (${period.length})`,
    note: 'Incluye estado SAP (PENDIENTE / NOTI / CTEC), respaldo adjunto y motivo de desviación o reprogramación.',
    table: {
      headers: ['Orden', 'Fecha', 'Área / Equipo', 'Descripción', 'Tipo', 'Estado', 'Adj.', 'Motivo / Obs.'],
      widths: [0.95, 0.85, 1.25, 2.35, 0.75, 0.75, 0.5, 1.4],
      rows: period.map((o) => [
        o.numeroOrden,
        formatDateCL(getOrderDateYMD(o)),
        `${o.tagEquipo} (${o.area})`,
        o.descripcionTrabajo || '—',
        o.tipoOrden === 'EMERGENTE' ? 'Emerg.' : o.tipoOrden === 'CORRECTIVO' ? 'Corr.' : 'PMS',
        o.estadoSAP,
        o.tieneAdjunto ? 'SI' : 'NO',
        o.motivoDesviacion || (o.reprogramado ? 'Reprogramado' : '—')
      ]),
      highlight: period.map((o) => (o.estadoSAP === 'PENDIENTE' || o.reprogramado ? 'warning' : null))
    }
  });

  const prefix = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.sap) || 'SAP-';
  const identidad = CONFIG_PLANTA.identidad || {};

  try {
    await generateCorporatePdf({
      title: `Informe Consolidado Gestión SAP · Al ${dd}-${mm}-${yy}`,
      subtitle: `${identidad.organizacion || 'CPF Ingeniería Ltda'} · ${identidad.planta || 'Mina Los Colorados'} · ${pInfo.label}`,
      reference: `${prefix}CON-${dd}${mm}${yy}`,
      status: statusPill,
      meta: [
        { label: 'Período Consolidado', value: pInfo.label },
        { label: 'Área Planta', value: areaText },
        { label: 'Meta KPI Adherencia', value: `${metaKpi}%` }
      ],
      kpis: [
        {
          label: 'Adherencia PMS',
          value: k.pmsTotal > 0 ? `${k.adherenciaPct.toFixed(1)}%` : '—',
          sub: `${k.pmsExec}/${k.pmsTotal} ejecutadas`,
          tone: k.adherenciaPct >= metaKpi ? 'normal' : (k.adherenciaPct >= metaKpi - 10 ? 'warning' : 'critical')
        },
        {
          label: 'Adjuntos Técnicos',
          value: k.notifiedTotal > 0 ? `${k.adjuntosPct.toFixed(1)}%` : '—',
          sub: `${k.withAttachment} OK · ${k.withoutAttachment} faltan`,
          tone: k.withoutAttachment === 0 ? 'normal' : 'warning'
        },
        {
          label: 'Cierres CTEC',
          value: String(k.ctecTotal),
          sub: `${k.notiPendingCtec} NOTI pendientes`,
          tone: k.notiPendingCtec > 0 ? 'info' : 'normal'
        },
        {
          label: 'Ejec. / Emergentes',
          value: `${k.notifiedTotal} / ${k.emergentesTotal}`,
          sub: `${k.reprogTotal} en Reprogramación`,
          tone: k.reprogTotal > 0 ? 'warning' : 'navy'
        }
      ],
      sections,
      fileName: `PDF_Ejecutivo_SAP_${pInfo.fileTag}.pdf`
    });
  } catch (err) {
    console.error('Error generando PDF Resumen Ejecutivo SAP:', err);
    toast('No se pudo generar el PDF Resumen Ejecutivo SAP.', 'error');
  }
}

function exportFilteredCsv() {
  const filtered = getFilteredOrders();
  if (!filtered.length) {
    toast('No hay órdenes visibles para exportar a CSV.', 'warning');
    return;
  }

  const headers = [
    'numeroOrden', 'numeroAviso', 'semanaPlanificada', 'fechaProgramada', 'area', 'tagEquipo',
    'descripcionTrabajo', 'tipoOrden', 'claseOrden', 'planMantenimiento', 'prioridad',
    'estadoSAP', 'tieneAdjunto', 'motivoDesviacion', 'reprogramado'
  ];
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = [
    headers.join(';'),
    ...filtered.map((o) => [
      o.numeroOrden, o.numeroAviso, o.semanaPlanificada, getOrderDateYMD(o), o.area, o.tagEquipo,
      o.descripcionTrabajo, o.tipoOrden, o.claseOrden, o.planMantenimiento, o.prioridad,
      o.estadoSAP, o.tieneAdjunto ? 'SI' : 'NO', o.motivoDesviacion, o.reprogramado ? 'SI' : 'NO'
    ].map(cell).join(';'))
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Control_SAP_${formatDateLocal(new Date())}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// CONTROLES, EVENTOS Y ARRANQUE
// ============================================================================

function clearFilters() {
  activeQuickPill = null;
  ['searchInput'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
  ['tipoFilter', 'estadoFilter', 'adjuntoFilter'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = 'ALL'; });
  renderTable();
}

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
  if (id === 'orderModal' && window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
    window.MonconUI.marcarEdicion(null);
  }
}

function toggleQuickPill(code) {
  activeQuickPill = activeQuickPill === code ? null : code;
  renderTable();
}

function bindEvents() {
  const fileInput = document.getElementById('sapFileInput');
  fileInput?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) handleExcelFile(file);
  });

  // Zona Drag & Drop
  const dropzone = document.getElementById('sapDropzone');
  if (dropzone) {
    dropzone.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      fileInput?.click();
    });
    ['dragenter', 'dragover'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.remove('is-dragover');
      });
    });
    dropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleExcelFile(file);
    });
  }

  document.getElementById('btnDownloadSampleXlsx')?.addEventListener('click', (e) => {
    e.stopPropagation();
    downloadSampleSapExcel();
  });
  document.getElementById('btnResetMapping')?.addEventListener('click', (e) => {
    e.stopPropagation();
    clearSavedMapping();
  });
  document.getElementById('btnToggleRulesPanel')?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById('classificationRulesPanel')?.classList.toggle('hidden');
  });
  document.getElementById('btnSaveRules')?.addEventListener('click', () => {
    saveClassificationRules({
      pmsClasses: document.getElementById('rulePmsClasses')?.value || '',
      emergClasses: document.getElementById('ruleEmergClasses')?.value || '',
      emergPriorities: document.getElementById('ruleEmergPriorities')?.value || '',
      emergKeywords: document.getElementById('ruleEmergKeywords')?.value || '',
      sameWeekBreak: Boolean(document.getElementById('ruleSameWeekBreak')?.checked)
    });
    toast('Reglas de clasificación SAP guardadas en este navegador.', 'success');
  });
  document.getElementById('btnResetRules')?.addEventListener('click', () => {
    saveClassificationRules({ ...DEFAULT_CLASSIFICATION_RULES });
    toast('Reglas de clasificación SAP restablecidas a valores por defecto.', 'info');
  });

  document.getElementById('btnConfirmImport')?.addEventListener('click', async () => {
    if (!activeExcelImport) return;
    const { dataRows, headers, mapping, fileName } = activeExcelImport;
    const { rows, skipped } = buildUpsertRowsFromExcel(dataRows, headers, mapping);
    if (!rows.length) {
      toast('No hay órdenes válidas para importar con el mapeo actual.', 'warning');
      return;
    }
    const remember = document.getElementById('rememberMappingCheck')?.checked;
    if (remember) saveMappingToStorage(mapping);
    closeModal('mappingModal');
    await commitExcelUpsert(rows, fileName, skipped, false);
    activeExcelImport = null;
  });

  // Selector triple de período (Semana / Mes / Rango de Fechas)
  document.querySelectorAll('.period-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => setPeriodMode(btn.dataset.periodMode));
  });

  // Controles de contexto (Semana, Mes, Rango, Área, Meta KPI)
  ['weekFilter', 'monthFilter', 'dateFromFilter', 'dateToFilter', 'areaFilter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => {
      updateKpiCards();
      renderCharts();
      renderTable();
    });
  });
  document.getElementById('metaKpiInput')?.addEventListener('change', (e) => {
    saveMetaKpi(e.target.value);
    e.target.value = String(metaKpi);
    updateKpiCards();
    renderCharts();
  });

  // Cierre semanal / pasar pendientes a reprogramación
  document.getElementById('btnCerrarSemana')?.addEventListener('click', openCloseWeekModal);
  document.getElementById('btnApplyDefaultReason')?.addEventListener('click', () => {
    const val = document.getElementById('closeWeekDefaultReason')?.value || DEVIATION_REASONS[0];
    document.querySelectorAll('#closeWeekTableBody .close-week-reason').forEach((sel) => { sel.value = val; });
  });
  document.getElementById('closeWeekSelectAll')?.addEventListener('change', (e) => {
    const checked = Boolean(e.target.checked);
    document.querySelectorAll('#closeWeekTableBody .close-week-check').forEach((c) => { c.checked = checked; });
    updateCloseWeekCounter();
  });
  document.getElementById('closeWeekTableBody')?.addEventListener('change', (e) => {
    if (e.target.classList.contains('close-week-check')) updateCloseWeekCounter();
  });
  document.getElementById('btnConfirmCloseWeek')?.addEventListener('click', confirmCloseWeek);

  // Botones header
function buildWhatsappDailyMessage(dateYmd) {
  const ymd = dateYmd || formatDateLocal(new Date());
  const dateCl = formatDateCL(ymd);
  const pms = currentPmsCode(new Date(ymd + 'T00:00:00'));
  const period = getPeriodOrders();
  const k = computeKpis(period);

  const dayOrders = ordersList.filter((o) => getOrderDateYMD(o) === ymd);
  const dayExec = dayOrders.filter((o) => o.estadoSAP === 'NOTI' || o.estadoSAP === 'CTEC');
  const dayEmerg = dayOrders.filter((o) => o.tipoOrden === 'EMERGENTE');
  const dayPend = dayOrders.filter((o) => o.estadoSAP === 'PENDIENTE');

  const lines = [
    `*REPORTE DIARIO GESTIÓN SAP · MONCON*`,
    `📅 Fecha: *${dateCl}* (${pms})`,
    `🏭 Planta: ${(CONFIG_PLANTA.identidad && CONFIG_PLANTA.identidad.planta) || 'Mina Los Colorados'}`,
    ``,
    `*📊 AVANCE ACUMULADO DEL PERÍODO*`,
    `• Adherencia PMS: *${k.pmsTotal > 0 ? k.adherenciaPct.toFixed(1) + '%' : '—'}* (${k.pmsExec}/${k.pmsTotal})`,
    `• Adjuntos Técnicos: *${k.notifiedTotal > 0 ? k.adjuntosPct.toFixed(1) + '%' : '—'}* (${k.withAttachment} OK · ${k.withoutAttachment} pendientes)`,
    `• Cierres CTEC: *${k.ctecCount}* · Emergentes: *${k.emergCount}* · Reprog.: *${k.reprogCount}*`,
    ``,
    `*✅ REALIZADO HOY (${dayExec.length})*`
  ];

  if (!dayExec.length) {
    lines.push(`• Sin órdenes notificadas/cerradas con fecha ${dateCl}.`);
  } else {
    dayExec.forEach((o) => {
      const adj = o.tieneAdjunto ? '📎OK' : '⚠️Sin Adj.';
      const tag = o.tipoOrden === 'EMERGENTE' ? ' ⚡EMERG' : '';
      lines.push(`• *${o.area}* · ${o.tagEquipo} (OM ${o.numeroOrden}) — ${o.descripcionTrabajo || 'Actividad SAP'} [${o.estadoSAP} ${adj}${tag}]`);
    });
  }

  if (dayEmerg.length) {
    lines.push(``, `*⚡ EMERGENTES DEL DÍA (${dayEmerg.length})*`);
    dayEmerg.forEach((o) => {
      lines.push(`• ${o.area} · ${o.tagEquipo} (OM ${o.numeroOrden}) — ${o.descripcionTrabajo || '—'} [${o.estadoSAP}]`);
    });
  }

  if (dayPend.length) {
    lines.push(``, `*⏳ PENDIENTES DEL DÍA (${dayPend.length})*`);
    dayPend.forEach((o) => {
      const mot = o.motivoDesviacion ? ` — ${o.motivoDesviacion}` : '';
      lines.push(`• ${o.area} · ${o.tagEquipo} (OM ${o.numeroOrden})${mot}`);
    });
  }

  return { text: lines.join('\n'), count: dayExec.length, totalDay: dayOrders.length };
}

function updateWhatsappPreview() {
  const input = document.getElementById('waDateInput');
  const ymd = (input && input.value) || formatDateLocal(new Date());
  const { text, count, totalDay } = buildWhatsappDailyMessage(ymd);
  const ta = document.getElementById('waPreviewText');
  if (ta) ta.value = text;
  const badge = document.getElementById('waCountBadge');
  if (badge) badge.textContent = `${count} realizadas de ${totalDay} órdenes con fecha ${formatDateCL(ymd)}`;
}

function openWhatsappModal() {
  const input = document.getElementById('waDateInput');
  if (input && !input.value) input.value = formatDateLocal(new Date());
  updateWhatsappPreview();
  document.getElementById('whatsappModal')?.classList.remove('hidden');
}

  document.getElementById('btnNuevaOrden')?.addEventListener('click', () => openOrderModal(null));
  document.getElementById('btnWhatsappReport')?.addEventListener('click', openWhatsappModal);
  document.getElementById('waDateInput')?.addEventListener('change', updateWhatsappPreview);
  document.getElementById('btnCopyWhatsapp')?.addEventListener('click', async () => {
    const txt = document.getElementById('waPreviewText')?.value || '';
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      toast('Reporte WhatsApp copiado al portapapeles.', 'success');
    } catch (e) {
      toast('No se pudo copiar automáticamente; selecciona el texto y presiona Ctrl+C.', 'warning');
    }
  });
  document.getElementById('btnOpenWhatsappWeb')?.addEventListener('click', () => {
    const txt = document.getElementById('waPreviewText')?.value || '';
    if (!txt) return;
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
  });
  document.getElementById('btnExportPdfConsolidado')?.addEventListener('click', exportExecutiveSapPdf);
  document.getElementById('btnExportCsv')?.addEventListener('click', exportFilteredCsv);

  // Filtros píldora y barra secundaria
  document.getElementById('pillReprogBtn')?.addEventListener('click', () => toggleQuickPill('REPROG'));
  document.getElementById('pillSinAdjuntoBtn')?.addEventListener('click', () => toggleQuickPill('SIN_ADJUNTO'));
  document.getElementById('pillFaltaCtecBtn')?.addEventListener('click', () => toggleQuickPill('FALTA_CTEC'));
  document.getElementById('pillEmergentesBtn')?.addEventListener('click', () => toggleQuickPill('EMERGENTE'));
  document.getElementById('pillCicloPendSapBtn')?.addEventListener('click', () => toggleQuickPill('CICLO_PEND_SAP'));
  document.getElementById('clearFiltersBtn')?.addEventListener('click', clearFilters);

  // KPIs clicables
  const bindKpi = (id, pill) => {
    const el = document.getElementById(id);
    if (!el) return;
    const fn = () => { activeQuickPill = pill; renderTable(); };
    el.addEventListener('click', fn);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  };
  bindKpi('kpiCardAdjuntos', 'SIN_ADJUNTO');
  bindKpi('kpiCardCtec', 'FALTA_CTEC');
  bindKpi('kpiCardEmergentes', 'EMERGENTE');
  bindKpi('kpiCardReprog', 'REPROG');

  ['searchInput', 'tipoFilter', 'estadoFilter', 'adjuntoFilter'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener(id === 'searchInput' ? 'input' : 'change', renderTable);
  });

  // Delegación de acciones rápidas en tabla
  const tbody = document.getElementById('sapTableBody');
  tbody?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const { action, key } = btn.dataset;
    const order = ordersList.find((o) => o.key === key);
    if (!order) return;

    if (action === 'toggle-tipo') {
      const nextTipo = order.tipoOrden === 'EMERGENTE' ? 'PMS_PROGRAMADO' : 'EMERGENTE';
      patchOrderField(
        key,
        { tipoOrden: nextTipo, tipoManual: true, clasificacionAuto: 'Reclasificado manual' },
        'reclasificar_tipo',
        `Tipo cambiado a ${nextTipo}`
      );
    } else if (action === 'toggle-adjunto') {
      const next = !order.tieneAdjunto;
      patchOrderField(key, { tieneAdjunto: next }, 'adjunto', `Adjunto KPI: ${next ? 'OK' : 'Falta'}`);
    } else if (action === 'toggle-reprog') {
      const next = !order.reprogramado;
      patchOrderField(key, { reprogramado: next }, 'reprogramacion', `Reprogramado: ${next ? 'SI' : 'NO'}`);
    } else if (action === 'edit') {
      openOrderModal(key);
    } else if (action === 'delete') {
      deleteOrder(key);
    }
  });

  tbody?.addEventListener('change', (event) => {
    const sel = event.target.closest('select[data-inline-action]');
    if (!sel) return;
    const { inlineAction, key } = sel.dataset;
    if (inlineAction === 'estado') {
      const estadoSAP = normalizeEstadoSAP(sel.value);
      patchOrderField(key, { estadoSAP }, 'estado_sap', `Estado SAP cambiado a ${estadoSAP}`);
    } else if (inlineAction === 'motivo') {
      const motivoDesviacion = sel.value.trim();
      patchOrderField(key, { motivoDesviacion }, 'motivo_desviacion', motivoDesviacion || 'Sin motivo');
    }
  });

  // Formulario modal orden
  document.getElementById('orderForm')?.addEventListener('submit', handleOrderFormSubmit);
  document.getElementById('fTagEquipo')?.addEventListener('change', (e) => {
    const tag = extractTag(e.target.value);
    const mappedArea = AREA_BY_EQUIPMENT[tag];
    if (mappedArea) {
      ensureAreaOption(mappedArea);
      const areaSel = document.getElementById('fArea');
      if (areaSel && !areaSel.value) areaSel.value = mappedArea;
    }
  });

  // Cerrar modales
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  ['orderModal', 'mappingModal', 'closeWeekModal', 'whatsappModal'].forEach((id) => {
    const modal = document.getElementById(id);
    modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(id); });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal('orderModal');
      closeModal('mappingModal');
      closeModal('closeWeekModal');
      closeModal('whatsappModal');
    }
  });

  // Re-renderizar gráficos si el usuario alterna Modo Terreno / Modo Sala
  document.addEventListener('moncon-theme-change', () => {
    renderCharts();
  });
}

// Arranque seguro esperando moncon-auth-ready
populateStaticSelectors();
bindEvents();

if (window.MonconAuth && window.MonconAuth.user) {
  subscribeToFirebase();
} else {
  document.addEventListener('moncon-auth-ready', () => {
    subscribeToFirebase();
  }, { once: true });
}
