// ============================================================================
// CONTROL DE SENSORES DYNAMOX — MONCON Suite
// ----------------------------------------------------------------------------
// Flujo diario: exportar reporte Excel desde Dynamox (.xlsx / .xls / .csv) y
// cargarlo directo por drag & drop con SheetJS. Auto-detecta columnas (ES/EN),
// guarda el mapeo en localStorage para cargas automáticas futuras, aplica regla
// automática de Gateway (EN_LINEA / SIN_GATEWAY), hace Upsert en Firebase por
// idSensor preservando área/observaciones previas, y exporta Hoja de Ruta PDF.
// ============================================================================

import { db, ref, onValue, update, remove } from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-06h';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-06n';

const COLLECTION_PATH = CONFIG_PLANTA.firebase.colecciones.sensoresDynamox;
const AREA_BY_EQUIPMENT = CONFIG_PLANTA.areaPorEquipo || {};
const PLANT_AREAS = Array.isArray(CONFIG_PLANTA.areas) ? CONFIG_PLANTA.areas : [];
const KEY_SANITIZE_RE = CONFIG_PLANTA.firebase.saneamientoId || /[.#$\[\]\/]/g;
const MAPPING_STORAGE_KEY = 'moncon_dynamox_excel_map_v1';

const CONEXION_META = {
  EN_LINEA: {
    label: 'En Línea',
    short: 'Con Gateway',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    icon: 'fa-wifi'
  },
  SIN_GATEWAY: {
    label: 'Sin Gateway',
    short: 'Descarga Manual',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    icon: 'fa-mobile-screen-button'
  },
  FUERA_DE_SERVICIO: {
    label: 'Fuera de Servicio',
    short: 'F/S',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-300',
    icon: 'fa-power-off'
  }
};

// Definición de campos mapeables desde Excel Dynamox (español e inglés)
const MAPPING_FIELDS = [
  {
    key: 'idSensor',
    label: 'ID / Serie Sensor *',
    required: true,
    aliases: ['serial', 'serialnumber', 'serie', 'seriesensor', 'idsensor', 'dynalogger', 'dynaloggerserial', 'sensorserial', 'sensorid', 'codigosensor', 'mac', 'deviceid', 'sensor']
  },
  {
    key: 'tagEquipo',
    label: 'Asset / TAG Equipo *',
    required: true,
    aliases: ['asset', 'assetname', 'assettag', 'tagequipo', 'tag', 'equipo', 'equipment', 'machine', 'machinetag', 'codigoequipo', 'activo', 'mh']
  },
  {
    key: 'puntoMedicion',
    label: 'Spot / Punto Medición',
    required: false,
    aliases: ['spot', 'spotname', 'point', 'pointname', 'puntomedicion', 'punto', 'posicion', 'component', 'componente', 'measuringpoint']
  },
  {
    key: 'gatewayAsociado',
    label: 'Gateway Asociado',
    required: false,
    aliases: ['gateway', 'gatewayname', 'gatewayid', 'lastgateway', 'ultimogateway', 'gatewayasociado', 'gw', 'antena']
  },
  {
    key: 'fechaUltimaDescarga',
    label: 'Last Sync / Últ. Descarga',
    required: false,
    aliases: ['lastsync', 'lastsynchronization', 'lastcollection', 'lastreading', 'lastcommunication', 'lastseen', 'ultimasincronizacion', 'ultimadescarga', 'ultimarecoleccion', 'fechaultimadescarga', 'fechadescarga', 'syncdate', 'sincronizacion']
  },
  {
    key: 'nivelBateria',
    label: 'Battery / Batería (%)',
    required: false,
    aliases: ['battery', 'batterylevel', 'batterypercent', 'bateria', 'nivelbateria', 'bat', 'pila', 'carga', 'batterypercentage']
  },
  {
    key: 'nombreEquipo',
    label: 'Nombre / Descripción Equipo',
    required: false,
    aliases: ['assetdescription', 'equipmentname', 'machinename', 'nombreequipo', 'descripcionequipo', 'descripcion', 'description', 'nombre']
  },
  {
    key: 'area',
    label: 'Área Planta (opcional)',
    required: false,
    aliases: ['area', 'areaplanta', 'plantarea', 'sector', 'hierarchy', 'jerarquia', 'location', 'ubicacion']
  },
  {
    key: 'subArea',
    label: 'Subárea (opcional)',
    required: false,
    aliases: ['subarea', 'subsector', 'system', 'sistema', 'line', 'linea']
  },
  {
    key: 'modeloSensor',
    label: 'Modelo Sensor (opcional)',
    required: false,
    aliases: ['model', 'modelo', 'modelosensor', 'dynaloggermodel', 'sensortype', 'tiposensor', 'hardware', 'type']
  },
  {
    key: 'estadoConexion',
    label: 'Estado Explícito (opcional)',
    required: false,
    aliases: ['estadoconexion', 'status', 'connectionstatus', 'connectivity', 'estado', 'conexion']
  },
  {
    key: 'observaciones',
    label: 'Observaciones (opcional)',
    required: false,
    aliases: ['observaciones', 'observacion', 'obs', 'notes', 'note', 'comments', 'comment', 'comentarios', 'notas']
  }
];

// Estado en memoria
let sensorsMap = {};
let sensorsList = [];
let quickLowBattery = false;
let quickSinGatewayMode = false;
let firebaseSubscribed = false;
let activeExcelImport = null; // { fileName, headers, dataRows, mapping }
let activePackImport = null; // { filesMeta, gateways, rows, stats, label }
const MH_TAG_RE = /^MH\d{3,6}[A-Z]?$/;

// ============================================================================
// UTILIDADES DE FECHA, TEXTO Y PERMISOS
// ============================================================================

function formatDateLocal(dt) {
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function todayLocalISO() {
  return formatDateLocal(new Date());
}

function formatDateDisplay(isoStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoStr || ''))) return 'Sin fecha';
  const [y, m, d] = isoStr.split('-');
  return `${d}-${m}-${y.slice(-2)}`;
}

function isValidCalendarDate(y, m, d) {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function parseFlexibleDate(raw) {
  if (raw === null || raw === undefined) return '';
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return formatDateLocal(raw);
  }

  // Serial numérico de Excel (entero o con decimales de hora, ej. 46350.612)
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 30000 && raw < 70000) {
    const epoch = new Date(1899, 11, 30);
    epoch.setDate(epoch.getDate() + Math.floor(raw));
    return formatDateLocal(epoch);
  }

  const s = String(raw).trim();
  if (!s || s === '-' || /^n\/a$/i.test(s) || /^sin\s*fecha$/i.test(s) || /^null$/i.test(s)) return '';

  // Serial numérico venido como texto
  if (/^\d{5}([.,]\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s.replace(',', '.')));
    if (serial > 30000 && serial < 70000) {
      const epoch = new Date(1899, 11, 30);
      epoch.setDate(epoch.getDate() + serial);
      return formatDateLocal(epoch);
    }
  }

  // YYYY-MM-DD o YYYY/MM/DD (con o sin hora / T)
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    const yyyy = Number(m[1]);
    const mm = Number(m[2]);
    const dd = Number(m[3]);
    if (isValidCalendarDate(yyyy, mm, dd)) {
      return `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  // DD-MM-YYYY, DD/MM/YYYY, DD-MM-YY, DD/MM/YY (con o sin hora)
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (m) {
    let first = Number(m[1]);
    let second = Number(m[2]);
    let yyyy = Number(m[3]);
    if (yyyy < 100) yyyy += 2000;
    // Si el segundo número > 12, viene en formato inglés MM/DD/YYYY
    let dd = first;
    let mm = second;
    if (second > 12 && first <= 12) {
      mm = first;
      dd = second;
    }
    if (isValidCalendarDate(yyyy, mm, dd)) {
      return `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  return '';
}

function calcDaysElapsed(isoStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoStr || ''))) return null;
  const [y, m, d] = isoStr.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today.getTime() - target.getTime()) / 86400000);
  return diff < 0 ? 0 : diff;
}

function classifySyncStatus(daysElapsed) {
  if (daysElapsed === null || daysElapsed > 15) {
    return {
      code: 'ROJO',
      label: daysElapsed === null ? 'Sin fecha' : `${daysElapsed}d atraso`,
      severity: 'crit',
      pdfTone: 'critical',
      chipClass: 'mp-chip mp-chip--crit',
      dotClass: 'mp-dot mp-dot--crit'
    };
  }
  if (daysElapsed >= 8) {
    return {
      code: 'AMBAR',
      label: `${daysElapsed}d · Atención`,
      severity: 'warn',
      pdfTone: 'warning',
      chipClass: 'mp-chip mp-chip--warn',
      dotClass: 'mp-dot mp-dot--warn'
    };
  }
  return {
    code: 'VERDE',
    label: daysElapsed === 0 ? 'Hoy (0d)' : `${daysElapsed}d · Al día`,
    severity: 'ok',
    pdfTone: 'normal',
    chipClass: 'mp-chip mp-chip--ok',
    dotClass: 'mp-dot mp-dot--ok'
  };
}

function isEmptyGatewayValue(raw) {
  const s = String(raw == null ? '' : raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return !s || s === '-' || s === '--' || s === 'n/a' || s === 'na' || s === 'none' || s === 'null' || s === 'sin gateway' || s === 'no gateway' || s === 'manual' || s === 'ninguno';
}

function isOutOfServiceText(raw) {
  const s = String(raw == null ? '' : raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  return s === 'FUERA_DE_SERVICIO' || /FUERA\s*DE\s*SERVICIO|F\/S|^FS$|OUT\s*OF\s*SERVICE|DECOMMISSIONED|INACTIVO|DESINSTALADO|DETENIDO/.test(s);
}

function normalizeConexion(raw) {
  const s = String(raw == null ? '' : raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (!s) return 'SIN_GATEWAY';
  if (isOutOfServiceText(s)) return 'FUERA_DE_SERVICIO';
  if (s === 'EN_LINEA' || /EN\s*LINEA|ONLINE|CON\s*GATEWAY|CONECTADO|ACTIVO/.test(s) || (s.includes('GATEWAY') && !s.includes('SIN'))) {
    return 'EN_LINEA';
  }
  return 'SIN_GATEWAY';
}

function parseBattery(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Excel a veces guarda porcentajes como 0.85 en vez de 85
    const val = raw > 0 && raw <= 1 ? raw * 100 : raw;
    return Math.max(0, Math.min(100, Math.round(val)));
  }
  const s = String(raw).trim();
  if (!s || /^no[-_\s]?status$/i.test(s) || /^n\/a$/i.test(s) || s === '-') return null;
  // Rangos de Dynamox: "91 - 100%", "71 - 90%", "51 - 70%", "31 - 50%"
  const rangeMatch = s.match(/(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)\s*%?/);
  if (rangeMatch) {
    const low = Number(rangeMatch[1].replace(',', '.'));
    const high = Number(rangeMatch[2].replace(',', '.'));
    if (Number.isFinite(low) && Number.isFinite(high)) {
      return Math.max(0, Math.min(100, Math.round((low + high) / 2)));
    }
  }
  const cleaned = s.replace('%', '').replace(',', '.').trim();
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  const val = n > 0 && n <= 1 && !s.includes('%') ? n * 100 : n;
  return Math.max(0, Math.min(100, Math.round(val)));
}

function sanitizeKey(idSensor) {
  return String(idSensor || '')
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

function extractTagAndName(rawAsset, rawName) {
  const asset = String(rawAsset == null ? '' : rawAsset).trim();
  const name = String(rawName == null ? '' : rawName).trim();

  // Si Asset trae un código MH embebido (ej. "MH2702 - Correa 2702")
  const mhMatch = asset.match(/\b(MH\d{3,6}[A-Z]?)\b/i);
  if (mhMatch) {
    const tag = mhMatch[1].toUpperCase();
    const rest = asset.replace(mhMatch[0], '').replace(/^[\s\-–·:\/]+|[\s\-–·:\/]+$/g, '').trim();
    return {
      tagEquipo: tag,
      nombreEquipo: name || rest
    };
  }

  return {
    tagEquipo: asset.toUpperCase(),
    nombreEquipo: name
  };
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
    window.MonconAudit.log('dynamox', accion, entidad, detalle);
  }
}

function normalizeSensorRecord(key, raw) {
  const tagEquipo = String((raw && raw.tagEquipo) || '').trim().toUpperCase();
  const idSensor = String((raw && raw.idSensor) || key || '').trim().toUpperCase();
  const areaRaw = String((raw && raw.area) || '').trim().toUpperCase();
  const area = areaRaw || AREA_BY_EQUIPMENT[tagEquipo] || CONFIG_PLANTA.areaPorDefecto || 'PLANTA';
  const estadoConexion = normalizeConexion(raw && raw.estadoConexion);
  const gatewayRaw = String((raw && raw.gatewayAsociado) || '').trim();
  const gatewayAsociado = estadoConexion === 'SIN_GATEWAY' ? 'N/A' : (isEmptyGatewayValue(gatewayRaw) ? 'N/A' : gatewayRaw);
  const fechaUltimaDescarga = parseFlexibleDate(raw && raw.fechaUltimaDescarga);
  const nivelBateria = parseBattery(raw && raw.nivelBateria);
  const diasTranscurridos = calcDaysElapsed(fechaUltimaDescarga);
  const sync = classifySyncStatus(diasTranscurridos);

  return {
    key,
    tagEquipo,
    nombreEquipo: String((raw && raw.nombreEquipo) || '').trim(),
    area,
    subArea: String((raw && raw.subArea) || '').trim(),
    idSensor,
    modeloSensor: String((raw && raw.modeloSensor) || 'DynaLogger TcA+').trim(),
    puntoMedicion: String((raw && raw.puntoMedicion) || '').trim(),
    estadoConexion,
    gatewayAsociado,
    fechaUltimaDescarga,
    nivelBateria,
    observaciones: String((raw && raw.observaciones) || '').trim(),
    diasTranscurridos,
    sync
  };
}

// ============================================================================
// MAPEO GUARDADO EN LOCALSTORAGE + AUTO-DETECCIÓN SHEETJS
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
  try {
    localStorage.setItem(MAPPING_STORAGE_KEY, JSON.stringify(mapping));
  } catch (e) {}
  updateSavedMappingIndicator();
}

function clearSavedMapping() {
  try {
    localStorage.removeItem(MAPPING_STORAGE_KEY);
  } catch (e) {}
  updateSavedMappingIndicator();
  toast('Mapeo guardado eliminado. La próxima carga pedirá confirmar las columnas.', 'info');
}

function updateSavedMappingIndicator() {
  const saved = loadSavedMapping();
  const badge = document.getElementById('savedMappingBadge');
  const resetBtn = document.getElementById('btnResetMapping');
  const hasSaved = Boolean(saved && saved.idSensor);
  badge?.classList.toggle('hidden', !hasSaved);
  resetBtn?.classList.toggle('hidden', !hasSaved);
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
  const usedHeaders = new Set();

  MAPPING_FIELDS.forEach((field) => {
    // 1. Coincidencia exacta por alias normalizado
    let match = headers.find((h) => !usedHeaders.has(h) && field.aliases.includes(normalizeToken(h)));
    // 2. Coincidencia parcial segura
    if (!match) {
      match = headers.find((h) => {
        if (usedHeaders.has(h)) return false;
        const tok = normalizeToken(h);
        return field.aliases.some((al) => al.length >= 4 && (tok.includes(al) || al.includes(tok)));
      });
    }
    mapping[field.key] = match || '';
    if (match) usedHeaders.add(match);
  });

  return mapping;
}

function matchesSavedMapping(saved, headers) {
  if (!saved || !saved.idSensor) return false;
  const headerSet = new Set(headers);
  if (!headerSet.has(saved.idSensor)) return false;
  if (saved.tagEquipo && !headerSet.has(saved.tagEquipo)) return false;

  // Verificar que todas las columnas configuradas en el mapeo guardado existan en este Excel
  const configuredCols = Object.values(saved).filter(Boolean);
  return configuredCols.length >= 2 && configuredCols.every((col) => headerSet.has(col));
}

function buildUpsertRowsFromExcel(dataRows, headers, mapping) {
  const colIndex = new Map(headers.map((h, i) => [h, i]));
  const getCell = (row, fieldKey) => {
    const colName = mapping[fieldKey];
    if (!colName) return '';
    const idx = colIndex.get(colName);
    return idx !== undefined && idx < row.length ? row[idx] : '';
  };

  const results = [];
  let skipped = 0;
  const userName = (window.MonconAuth && window.MonconAuth.profile && window.MonconAuth.profile.nombre) || '';

  dataRows.forEach((row) => {
    if (!Array.isArray(row) || row.every((c) => String(c == null ? '' : c).trim() === '')) return;

    const rawId = String(getCell(row, 'idSensor') || '').trim().toUpperCase();
    const key = sanitizeKey(rawId);
    if (!rawId || !key) {
      skipped += 1;
      return;
    }

    const existing = sensorsMap[key] && typeof sensorsMap[key] === 'object' ? sensorsMap[key] : null;
    const { tagEquipo: parsedTag, nombreEquipo: parsedName } = extractTagAndName(
      getCell(row, 'tagEquipo'),
      getCell(row, 'nombreEquipo')
    );

    const tagEquipo = parsedTag || (existing && existing.tagEquipo) || '';
    if (!tagEquipo) {
      skipped += 1;
      return;
    }

    const nombreEquipo = parsedName || (existing && existing.nombreEquipo) || '';
    const puntoMedicion = String(getCell(row, 'puntoMedicion') || '').trim() || (existing && existing.puntoMedicion) || '';
    const modeloSensor = String(getCell(row, 'modeloSensor') || '').trim() || (existing && existing.modeloSensor) || 'DynaLogger TcA+';

    // Regla automática de Estado por Gateway:
    // Si gateway tiene nombre/ID -> EN_LINEA; si viene vacío/nulo -> SIN_GATEWAY.
    // Solo si el Excel trae estado explícito F/S se respeta FUERA_DE_SERVICIO.
    const rawGw = String(getCell(row, 'gatewayAsociado') || '').trim();
    const rawExplicitStatus = String(getCell(row, 'estadoConexion') || '').trim();
    const hasGateway = !isEmptyGatewayValue(rawGw);

    let estadoConexion = hasGateway ? 'EN_LINEA' : 'SIN_GATEWAY';
    if (rawExplicitStatus && isOutOfServiceText(rawExplicitStatus)) {
      estadoConexion = 'FUERA_DE_SERVICIO';
    }
    const gatewayAsociado = hasGateway ? rawGw : 'N/A';

    const parsedDate = parseFlexibleDate(getCell(row, 'fechaUltimaDescarga'));
    const fechaUltimaDescarga = parsedDate || (existing && existing.fechaUltimaDescarga) || '';

    const parsedBat = parseBattery(getCell(row, 'nivelBateria'));
    const nivelBateria = parsedBat !== null ? parsedBat : (existing && existing.nivelBateria !== undefined ? existing.nivelBateria : null);

    // Upsert inteligente: si ya existe, preserva área, subárea y observaciones de planta
    const excelArea = String(getCell(row, 'area') || '').trim().toUpperCase();
    const excelSubArea = String(getCell(row, 'subArea') || '').trim();
    const excelObs = String(getCell(row, 'observaciones') || '').trim();

    const area = (existing && existing.area)
      ? existing.area
      : (excelArea || AREA_BY_EQUIPMENT[tagEquipo] || CONFIG_PLANTA.areaPorDefecto || 'PLANTA');
    const subArea = (existing && existing.subArea) ? existing.subArea : excelSubArea;
    const observaciones = (existing && existing.observaciones) ? existing.observaciones : excelObs;

    results.push({
      key,
      isUpdate: Boolean(existing),
      payload: {
        tagEquipo,
        nombreEquipo,
        area,
        subArea,
        idSensor: rawId,
        modeloSensor,
        puntoMedicion,
        estadoConexion,
        gatewayAsociado,
        fechaUltimaDescarga,
        nivelBateria,
        observaciones,
        updatedAt: Date.now(),
        updatedBy: userName
      }
    });
  });

  return { rows: results, skipped };
}

// ============================================================================
// IMPORTACIÓN PACK MULTI-CSV DYNAMOX (DETECCIÓN AUTOMÁTICA + CRUCE RELACIONAL)
// ============================================================================

const PACK_TYPE_META = {
  spot_sensorized: { label: 'Sensorización', icon: 'fa-microchip' },
  spot_battery: { label: 'Baterías', icon: 'fa-battery-half' },
  spot_gateways: { label: 'Enlace Gateways', icon: 'fa-diagram-project' },
  spot_collection: { label: 'Colecta / Jerarquía', icon: 'fa-clock-rotate-left' },
  gw_status: { label: 'Estado Gateways', icon: 'fa-tower-broadcast' },
  gw_connectivity_dates: { label: 'Conectividad GW', icon: 'fa-signal' },
  gw_collection_dates: { label: 'Colecta GW', icon: 'fa-satellite-dish' }
};

function cleanHeaderToken(raw) {
  return String(raw == null ? '' : raw)
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

function detectDynamoxPackFileType(rawHeaders) {
  const cols = new Set(rawHeaders.map(cleanHeaderToken).filter(Boolean));
  if (cols.has('gatewayid') && cols.has('connectivity')) return 'gw_status';
  if (cols.has('gatewayid') && cols.has('last_days_connectivity')) return 'gw_connectivity_dates';
  if (cols.has('gatewayid') && cols.has('last_days_collection')) return 'gw_collection_dates';
  if (cols.has('spotid') && cols.has('sensorized')) return 'spot_sensorized';
  if (cols.has('spotid') && cols.has('batterylevel')) return 'spot_battery';
  if (cols.has('spotid') && (cols.has('lastcollectiondate') || cols.has('sensormodel') || cols.has('location'))) return 'spot_collection';
  if (cols.has('spotid') && (cols.has('gatewayid') || cols.has('gatewaydyid') || cols.has('gatewayname'))) return 'spot_gateways';
  return null;
}

function extractAreaFromLocation(locationStr) {
  const raw = String(locationStr || '').trim();
  if (!raw) return '';
  const norm = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const areaMatch = norm.match(/\bAREA\s*(\d{2})\b/);
  if (areaMatch) {
    const candidate = `AREA ${areaMatch[1]}`;
    const found = PLANT_AREAS.find((a) => a.codigo === candidate);
    return found ? found.codigo : candidate;
  }
  for (const a of PLANT_AREAS) {
    const aliases = [a.codigo, ...(Array.isArray(a.alias) ? a.alias : [])];
    if (aliases.some((al) => norm.includes(String(al).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()))) {
      return a.codigo;
    }
  }
  return '';
}

function parseTableObjectsFromMatrix(matrix) {
  if (!matrix || matrix.length < 2) return { headers: [], objects: [] };
  const rawHeaders = matrix[0].map((c) => String(c == null ? '' : c).replace(/^\uFEFF/, '').trim());
  const keys = rawHeaders.map(cleanHeaderToken);
  const objects = [];
  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    if (!row || !row.some((v) => String(v == null ? '' : v).trim() !== '')) continue;
    const obj = {};
    keys.forEach((k, idx) => {
      if (k) obj[k] = row[idx] == null ? '' : String(row[idx]).trim();
    });
    objects.push(obj);
  }
  return { headers: rawHeaders, objects };
}

async function readFileAsMatrix(file) {
  const buffer = await file.arrayBuffer();
  const workbook = window.XLSX.read(buffer, { type: 'array', raw: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  return window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
}

function buildPackImportResult(parsedFiles) {
  const gatewaysById = new Map();
  const spotsById = new Map();
  const filesMeta = [];

  const ensureGw = (id) => {
    const gid = String(id || '').trim();
    if (!gid) return null;
    if (!gatewaysById.has(gid)) {
      gatewaysById.set(gid, {
        gatewayId: gid,
        gatewayDyid: '',
        gatewayName: '',
        connectivity: '',
        lastConnectivity: '',
        lastCollection: '',
        spotCount: 0
      });
    }
    return gatewaysById.get(gid);
  };

  const ensureSpot = (spotId) => {
    const sid = String(spotId || '').trim();
    if (!sid) return null;
    if (!spotsById.has(sid)) {
      spotsById.set(sid, {
        spotId: sid,
        spotDyid: '',
        spotName: '',
        assetName: '',
        location: '',
        subsetName: '',
        componentName: '',
        sensorModel: '',
        batteryRaw: '',
        hasBatteryField: false,
        lastCollectionDate: '',
        lastCollectionAgent: '',
        gatewayIds: [],
        gatewayNames: [],
        hasGatewayField: false,
        sensorized: null
      });
    }
    return spotsById.get(sid);
  };

  parsedFiles.forEach((pf) => {
    filesMeta.push({
      fileName: pf.fileName,
      type: pf.type,
      count: pf.objects.length
    });

    if (pf.type === 'gw_status') {
      pf.objects.forEach((r) => {
        const gw = ensureGw(r.gatewayid);
        if (!gw) return;
        if (r.gatewaydyid) gw.gatewayDyid = r.gatewaydyid;
        if (r.gatewayname) gw.gatewayName = r.gatewayname;
        if (r.connectivity) gw.connectivity = r.connectivity.toLowerCase();
      });
    } else if (pf.type === 'gw_connectivity_dates') {
      pf.objects.forEach((r) => {
        const gw = ensureGw(r.gatewayid);
        if (!gw) return;
        if (r.gatewaydyid) gw.gatewayDyid = r.gatewaydyid;
        if (r.gatewayname) gw.gatewayName = r.gatewayname;
        if (r.last_days_connectivity) gw.lastConnectivity = parseFlexibleDate(r.last_days_connectivity);
      });
    } else if (pf.type === 'gw_collection_dates') {
      pf.objects.forEach((r) => {
        const gw = ensureGw(r.gatewayid);
        if (!gw) return;
        if (r.gatewaydyid) gw.gatewayDyid = r.gatewaydyid;
        if (r.gatewayname) gw.gatewayName = r.gatewayname;
        if (r.last_days_collection) gw.lastCollection = parseFlexibleDate(r.last_days_collection);
      });
    } else if (pf.type === 'spot_sensorized') {
      pf.objects.forEach((r) => {
        const sp = ensureSpot(r.spotid);
        if (!sp) return;
        if (r.assetname) sp.assetName = r.assetname;
        if (r.spotdyid) sp.spotDyid = r.spotdyid;
        if (r.spotname) sp.spotName = r.spotname;
        sp.sensorized = /^true$/i.test(String(r.sensorized || ''));
      });
    } else if (pf.type === 'spot_battery') {
      pf.objects.forEach((r) => {
        const sp = ensureSpot(r.spotid);
        if (!sp) return;
        if (r.assetname) sp.assetName = r.assetname;
        if (r.spotdyid) sp.spotDyid = r.spotdyid;
        if (r.spotname) sp.spotName = r.spotname;
        sp.batteryRaw = r.batterylevel || '';
        sp.hasBatteryField = true;
      });
    } else if (pf.type === 'spot_gateways') {
      pf.objects.forEach((r) => {
        const sp = ensureSpot(r.spotid);
        if (!sp) return;
        if (r.assetname) sp.assetName = r.assetname;
        if (r.spotdyid) sp.spotDyid = r.spotdyid;
        if (r.spotname) sp.spotName = r.spotname;
        sp.hasGatewayField = true;
        const ids = String(r.gatewayid || '').split(';').map((s) => s.trim()).filter(Boolean);
        const names = String(r.gatewayname || '').split(';').map((s) => s.trim()).filter(Boolean);
        sp.gatewayIds = ids;
        sp.gatewayNames = names;
      });
    } else if (pf.type === 'spot_collection') {
      pf.objects.forEach((r) => {
        const sp = ensureSpot(r.spotid);
        if (!sp) return;
        if (r.machinename) sp.assetName = r.machinename;
        if (r.spotdyid) sp.spotDyid = r.spotdyid;
        if (r.spotname) sp.spotName = r.spotname;
        if (r.location) sp.location = r.location;
        if (r.subsetname) sp.subsetName = r.subsetname;
        if (r.componentname) sp.componentName = r.componentname;
        if (r.sensormodel) sp.sensorModel = r.sensormodel;
        if (r.lastcollectiondate) sp.lastCollectionDate = parseFlexibleDate(r.lastcollectiondate);
        if (r.lastcollectionagent) sp.lastCollectionAgent = r.lastcollectionagent;
        if (r.gatewayname && !sp.gatewayNames.length) {
          sp.gatewayNames = String(r.gatewayname).split(';').map((s) => s.trim()).filter(Boolean);
        }
      });
    }
  });

  // Contar cuántos spots sensorizados cuelgan de cada gateway
  spotsById.forEach((sp) => {
    if (sp.sensorized === false || !sp.spotDyid) return;
    sp.gatewayIds.forEach((gid) => {
      const gw = gatewaysById.get(gid);
      if (gw) gw.spotCount += 1;
    });
  });

  const rows = [];
  let skippedUnsensorized = 0;
  let skippedNonMh = 0;
  let skippedNoSerial = 0;
  const dedup = new Map();
  const nowIso = new Date().toISOString();
  const userEmail = (window.MonconAuth && window.MonconAuth.email) || '';

  spotsById.forEach((sp) => {
    if (sp.sensorized === false) {
      skippedUnsensorized += 1;
      return;
    }
    const idSensor = String(sp.spotDyid || '').trim().toUpperCase();
    if (!idSensor) {
      skippedNoSerial += 1;
      return;
    }
    const { tagEquipo, nombreEquipo } = extractTagAndName(sp.assetName, '');
    if (!MH_TAG_RE.test(tagEquipo)) {
      skippedNonMh += 1;
      return;
    }

    const key = sanitizeKey(idSensor);
    const existing = sensorsMap[key] || null;

    // Determinar estado de conexión y gateway consolidado
    let estadoConexion = existing ? existing.estadoConexion : 'SIN_GATEWAY';
    let gatewayAsociado = existing ? existing.gatewayAsociado : 'N/A';
    let gwOfflineNote = '';

    if (sp.hasGatewayField) {
      if (sp.gatewayIds.length > 0 || sp.gatewayNames.length > 0) {
        const displayNames = sp.gatewayNames.length ? sp.gatewayNames : sp.gatewayIds;
        gatewayAsociado = displayNames.join(' / ');
        const knownGws = sp.gatewayIds.map((gid) => gatewaysById.get(gid)).filter(Boolean);
        const anyOnline = knownGws.length === 0 || knownGws.some((g) => g.connectivity !== 'offline');
        if (anyOnline) {
          estadoConexion = 'EN_LINEA';
        } else {
          estadoConexion = 'SIN_GATEWAY';
          gwOfflineNote = `[GW Offline: ${gatewayAsociado}]`;
        }
      } else {
        estadoConexion = 'SIN_GATEWAY';
        gatewayAsociado = 'N/A';
      }
    }

    // Fecha de última descarga: priorizar fecha del spot; si está en línea con gateway online y no trae fecha propia, usar última colecta (o conectividad) del gateway
    let fechaUltimaDescarga = sp.lastCollectionDate || (existing && existing.fechaUltimaDescarga) || '';
    if (!fechaUltimaDescarga && estadoConexion === 'EN_LINEA' && sp.gatewayIds.length) {
      const gwDates = sp.gatewayIds
        .map((gid) => {
          const gw = gatewaysById.get(gid);
          return (gw && (gw.lastCollection || gw.lastConnectivity)) || '';
        })
        .filter(Boolean)
        .sort();
      if (gwDates.length) fechaUltimaDescarga = gwDates[gwDates.length - 1];
    }

    const parsedBat = sp.hasBatteryField ? parseBattery(sp.batteryRaw) : null;
    const nivelBateria = parsedBat !== null ? parsedBat : (existing && existing.nivelBateria != null ? existing.nivelBateria : null);

    const areaFromLoc = extractAreaFromLocation(sp.location);
    const area = areaFromLoc || (existing && existing.area) || AREA_BY_EQUIPMENT[tagEquipo] || CONFIG_PLANTA.areaPorDefecto || 'PLANTA';
    const subArea = sp.subsetName || (existing && existing.subArea) || '';
    const modeloSensor = sp.sensorModel ? `DynaLogger ${sp.sensorModel}` : ((existing && existing.modeloSensor) || 'DynaLogger TcA+');
    const puntoMedicion = sp.componentName && sp.spotName
      ? `${sp.componentName} · ${sp.spotName}`
      : (sp.spotName || (existing && existing.puntoMedicion) || '');

    const prevObs = (existing && existing.observaciones) || '';
    let observaciones = prevObs;
    if (gwOfflineNote && !prevObs.includes(gwOfflineNote)) {
      observaciones = prevObs ? `${prevObs} · ${gwOfflineNote}` : gwOfflineNote;
    }

    dedup.set(key, {
      key,
      isUpdate: Boolean(existing),
      payload: {
        tagEquipo,
        nombreEquipo: nombreEquipo || (existing && existing.nombreEquipo) || '',
        area,
        subArea,
        idSensor,
        modeloSensor,
        puntoMedicion,
        estadoConexion,
        gatewayAsociado,
        fechaUltimaDescarga,
        nivelBateria,
        observaciones,
        actualizadoEn: nowIso,
        actualizadoPor: userEmail
      }
    });
  });

  dedup.forEach((val) => rows.push(val));

  return {
    filesMeta,
    gateways: Array.from(gatewaysById.values()),
    rows,
    stats: {
      skippedUnsensorized,
      skippedNonMh,
      skippedNoSerial,
      unrecognized: parsedFiles.filter((p) => !p.type).length
    },
    label: `Pack Dynamox (${parsedFiles.length} archivos)`
  };
}

function openPackImportModal(pack) {
  activePackImport = pack;
  const recognized = pack.filesMeta.filter((f) => f.type);
  const unrecognized = pack.filesMeta.filter((f) => !f.type);

  setText(
    'packImportSubtitle',
    `${recognized.length} de ${pack.filesMeta.length} archivo(s) reconocidos automáticamente · Cruce por spotId y gatewayId`
  );

  const checklistEl = document.getElementById('packFilesChecklist');
  if (checklistEl) {
    const cards = recognized.map((f) => {
      const meta = PACK_TYPE_META[f.type] || { label: f.type, icon: 'fa-file-csv' };
      return `
        <div class="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px]">
          <div class="flex items-center justify-between gap-1 font-bold text-emerald-800">
            <span><i class="fa-solid ${meta.icon} mr-1.5"></i>${escapeHtml(meta.label)}</span>
            <span class="mono">${f.count}</span>
          </div>
          <p class="text-[10px] text-emerald-700/80 truncate mt-0.5" title="${escapeHtml(f.fileName)}">${escapeHtml(f.fileName)}</p>
        </div>
      `;
    });
    unrecognized.forEach((f) => {
      cards.push(`
        <div class="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px]">
          <div class="font-bold text-amber-800"><i class="fa-solid fa-circle-question mr-1"></i>No reconocido</div>
          <p class="text-[10px] text-amber-700 truncate mt-0.5" title="${escapeHtml(f.fileName)}">${escapeHtml(f.fileName)}</p>
        </div>
      `);
    });
    checklistEl.innerHTML = cards.join('');
  }

  // Resumen de gateways
  const gwBox = document.getElementById('packGatewaysBox');
  if (gwBox) {
    if (pack.gateways.length > 0) {
      gwBox.classList.remove('hidden');
      const online = pack.gateways.filter((g) => g.connectivity === 'online').length;
      const offlineList = pack.gateways.filter((g) => g.connectivity === 'offline');
      setText('packGatewaysSummary', `${pack.gateways.length} total · ${online} online · ${offlineList.length} offline`);
      const offEl = document.getElementById('packGatewaysOfflineList');
      if (offEl) {
        if (offlineList.length) {
          offEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation mr-1"></i>Gateways OFFLINE: ${offlineList.map((g) => `<span class="font-bold">${escapeHtml(g.gatewayName || g.gatewayDyid)}</span> (${g.spotCount} sensores)`).join(' · ')}`;
        } else {
          offEl.innerHTML = '<span class="text-emerald-700"><i class="fa-solid fa-circle-check mr-1"></i>Todos los gateways reportados están online.</span>';
        }
      }
    } else {
      gwBox.classList.add('hidden');
    }
  }

  const nuevos = pack.rows.filter((r) => !r.isUpdate).length;
  const updates = pack.rows.filter((r) => r.isUpdate).length;
  const enLinea = pack.rows.filter((r) => r.payload.estadoConexion === 'EN_LINEA').length;
  const sinGw = pack.rows.filter((r) => r.payload.estadoConexion === 'SIN_GATEWAY').length;
  setText(
    'packPreviewSummary',
    `${pack.rows.length} sensores válidos (${updates} actualizar · ${nuevos} nuevos · ${enLinea} En Línea · ${sinGw} Sin Gateway)`
  );

  const warnParts = [];
  if (pack.stats.skippedUnsensorized) warnParts.push(`${pack.stats.skippedUnsensorized} puntos sin sensor (sensorized=False)`);
  if (pack.stats.skippedNonMh) warnParts.push(`${pack.stats.skippedNonMh} no-MH omitidos`);
  if (pack.stats.skippedNoSerial) warnParts.push(`${pack.stats.skippedNoSerial} sin serie`);
  setText('packPreviewWarnings', warnParts.join(' · '));

  const confirmBtn = document.getElementById('btnConfirmPackImport');
  if (confirmBtn) confirmBtn.disabled = pack.rows.length === 0;

  const tbody = document.getElementById('packPreviewBody');
  if (tbody) {
    if (!pack.rows.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="py-6 text-center text-slate-500">No se encontraron sensores válidos para importar. Incluye al menos un CSV de spots (Batería, Enlace Gateways, Sensorización o Colecta).</td></tr>';
    } else {
      tbody.innerHTML = pack.rows.slice(0, 40).map((r) => {
        const p = r.payload;
        const upsertBadge = r.isUpdate
          ? '<span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 font-bold">ACTUALIZAR</span>'
          : '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold">NUEVO</span>';
        const conn = CONEXION_META[p.estadoConexion] || CONEXION_META.SIN_GATEWAY;
        return `
          <tr>
            <td class="py-1.5 px-2.5">${upsertBadge}</td>
            <td class="py-1.5 px-2.5 font-bold text-blue-700 mono">${escapeHtml(p.idSensor)}</td>
            <td class="py-1.5 px-2.5 font-bold mono">${escapeHtml(p.tagEquipo)}</td>
            <td class="py-1.5 px-2.5 mono">${escapeHtml(p.area)}</td>
            <td class="py-1.5 px-2.5">${escapeHtml(p.puntoMedicion || '—')}</td>
            <td class="py-1.5 px-2.5"><span class="px-1.5 py-0.5 rounded border text-[10px] font-bold ${conn.badgeClass}">${escapeHtml(conn.label)}</span></td>
            <td class="py-1.5 px-2.5 mono">${escapeHtml(p.gatewayAsociado)}</td>
            <td class="py-1.5 px-2.5 mono">${escapeHtml(formatDateDisplay(p.fechaUltimaDescarga))}</td>
            <td class="py-1.5 px-2.5 mono">${p.nivelBateria !== null ? `${p.nivelBateria}%` : '—'}</td>
          </tr>
        `;
      }).join('');
    }
  }

  document.getElementById('packImportModal')?.classList.remove('hidden');
}

async function handleSelectedFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura. No puedes importar reportes.', 'warning');
    return;
  }
  if (!window.XLSX) {
    toast('La librería SheetJS (XLSX) no se cargó. Revisa tu conexión a Internet.', 'error');
    return;
  }

  // Si es 1 solo archivo, probar si es un CSV nativo de Dynamox; si no, usar el flujo Excel clásico
  if (files.length === 1) {
    try {
      const matrix = await readFileAsMatrix(files[0]);
      const { headers, objects } = parseTableObjectsFromMatrix(matrix);
      const detectedType = detectDynamoxPackFileType(headers);
      if (detectedType) {
        const pack = buildPackImportResult([{ fileName: files[0].name, type: detectedType, objects }]);
        openPackImportModal(pack);
        return;
      }
    } catch (e) {
      // fallback al flujo Excel clásico
    }
    await handleExcelFile(files[0]);
    return;
  }

  // Múltiples archivos: procesar como Pack Multi-CSV Dynamox
  try {
    const parsedFiles = await Promise.all(files.map(async (f) => {
      const matrix = await readFileAsMatrix(f);
      const { headers, objects } = parseTableObjectsFromMatrix(matrix);
      const type = detectDynamoxPackFileType(headers);
      return { fileName: f.name, type, objects };
    }));
    const pack = buildPackImportResult(parsedFiles);
    openPackImportModal(pack);
  } catch (err) {
    console.error('Error procesando pack Dynamox:', err);
    toast('No se pudieron leer los archivos seleccionados. Verifica que sean CSV o Excel válidos.', 'error');
  }
}

async function handleExcelFile(file) {
  if (!file) return;
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura. No puedes importar reportes.', 'warning');
    return;
  }
  if (!window.XLSX) {
    toast('La librería SheetJS (XLSX) no se cargó. Revisa tu conexión a Internet.', 'error');
    return;
  }

  try {
    const buffer = await file.arrayBuffer();
    const workbook = window.XLSX.read(buffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      toast('El archivo no contiene hojas válidas.', 'error');
      return;
    }

    const sheet = workbook.Sheets[firstSheetName];
    const matrix = window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
    if (!matrix || matrix.length < 2) {
      toast('El archivo Excel no tiene suficientes filas para importar.', 'warning');
      return;
    }

    const headerRowIdx = findHeaderRowIndex(matrix);
    const rawHeaders = matrix[headerRowIdx];
    const seen = new Map();
    const headers = rawHeaders.map((cell, idx) => {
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

    // Primera carga o encabezados distintos: abrir confirmación rápida de mapeo
    const detected = autoDetectMapping(headers);
    activeExcelImport = {
      fileName: file.name,
      headers,
      dataRows,
      mapping: detected
    };
    openMappingModal();
  } catch (err) {
    console.error('Error leyendo Excel Dynamox:', err);
    toast('No se pudo leer el archivo. Asegúrate de que sea un .xlsx, .xls o .csv válido.', 'error');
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
          <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1" for="map_${field.key}">
            ${escapeHtml(field.label)}
          </label>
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
  const enLinea = rows.filter((r) => r.payload.estadoConexion === 'EN_LINEA').length;
  const sinGw = rows.filter((r) => r.payload.estadoConexion === 'SIN_GATEWAY').length;

  setText('mappingPreviewSummary', `${rows.length} sensores válidos (${updates} actualizar · ${nuevos} nuevos · ${enLinea} En Línea · ${sinGw} Sin Gateway)`);
  setText('mappingPreviewWarnings', skipped ? `${skipped} fila(s) omitidas por faltar Serie o TAG` : '');

  const confirmBtn = document.getElementById('btnConfirmImport');
  if (confirmBtn) confirmBtn.disabled = rows.length === 0;

  const tbody = document.getElementById('mappingPreviewBody');
  if (!tbody) return;

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="py-6 text-center text-slate-500">Asigna al menos las columnas de <strong>ID / Serie Sensor</strong> y <strong>Asset / TAG Equipo</strong> para previsualizar.</td></tr>';
    return;
  }

  tbody.innerHTML = rows.slice(0, 40).map((r) => {
    const p = r.payload;
    const upsertBadge = r.isUpdate
      ? '<span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 font-bold">ACTUALIZAR</span>'
      : '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold">NUEVO</span>';
    const conn = CONEXION_META[p.estadoConexion] || CONEXION_META.SIN_GATEWAY;

    return `
      <tr>
        <td class="py-1.5 px-2.5">${upsertBadge}</td>
        <td class="py-1.5 px-2.5 font-bold text-blue-700 mono">${escapeHtml(p.idSensor)}</td>
        <td class="py-1.5 px-2.5 font-bold mono">${escapeHtml(p.tagEquipo)}</td>
        <td class="py-1.5 px-2.5 mono">${escapeHtml(p.area)}</td>
        <td class="py-1.5 px-2.5">${escapeHtml(p.puntoMedicion || '—')}</td>
        <td class="py-1.5 px-2.5"><span class="px-1.5 py-0.5 rounded border text-[10px] font-bold ${conn.badgeClass}">${escapeHtml(conn.label)}</span></td>
        <td class="py-1.5 px-2.5 mono">${escapeHtml(p.gatewayAsociado)}</td>
        <td class="py-1.5 px-2.5 mono">${escapeHtml(formatDateDisplay(p.fechaUltimaDescarga))}</td>
        <td class="py-1.5 px-2.5 mono">${p.nivelBateria !== null ? `${p.nivelBateria}%` : '—'}</td>
      </tr>
    `;
  }).join('');
}

async function commitExcelUpsert(rows, fileName, skipped = 0, isAutomatic = false) {
  const batch = {};
  rows.forEach((r) => {
    batch[r.key] = r.payload;
  });

  const nuevos = rows.filter((r) => !r.isUpdate).length;
  const updates = rows.filter((r) => r.isUpdate).length;

  try {
    await update(ref(db, COLLECTION_PATH), batch);
    logAudit(
      'importar_excel',
      fileName,
      `Upsert ${rows.length} sensores (${updates} actualizados, ${nuevos} nuevos, ${skipped} omitidos)`
    );
    const prefix = isAutomatic ? 'Carga automática completada' : 'Reporte Dynamox importado';
    toast(`${prefix}: ${updates} actualizados · ${nuevos} nuevos${skipped ? ` (${skipped} omitidos)` : ''}.`, 'success');
  } catch (err) {
    console.error('Error ejecutando Upsert en Firebase:', err);
    const detail = (err && (err.code || err.message)) ? ` (${err.code || err.message})` : '';
    toast(`No se pudo guardar el reporte en Firebase${detail}. Revisa tus permisos o las reglas publicadas.`, 'error');
  }
}

function downloadSampleDynamoxExcel() {
  if (!window.XLSX) {
    toast('SheetJS no está disponible para generar el archivo de ejemplo.', 'error');
    return;
  }

  const daysAgoIso = (n) => {
    const dt = new Date();
    dt.setDate(dt.getDate() - n);
    return formatDateLocal(dt);
  };

  const sampleData = [
    {
      'Asset': 'MH2702 - Correa Transportadora 2702',
      'Spot': 'Motor Lado Acoplo',
      'Serial': 'DYN-50A101',
      'Model': 'DynaLogger TcA+',
      'Gateway': 'GW-AR50-SALA01',
      'Last Sync': daysAgoIso(1),
      'Battery (%)': 92,
      'Area': 'AR50'
    },
    {
      'Asset': 'MH2702 - Correa Transportadora 2702',
      'Spot': 'Reductor Eje Alta',
      'Serial': 'DYN-50A102',
      'Model': 'DynaLogger HF+',
      'Gateway': 'GW-AR50-SALA01',
      'Last Sync': daysAgoIso(3),
      'Battery (%)': 84,
      'Area': 'AR50'
    },
    {
      'Asset': 'MH2501 - HPGR Chancado Terciario',
      'Spot': 'Descanso Rodillo Fijo',
      'Serial': 'DYN-52B204',
      'Model': 'DynaLogger HF+',
      'Gateway': '',
      'Last Sync': daysAgoIso(22),
      'Battery (%)': 16,
      'Area': 'AR52'
    },
    {
      'Asset': 'MH3471 - Tambor Magnético 3471',
      'Spot': 'Descanso Lado Motriz',
      'Serial': 'DYN-82C309',
      'Model': 'DynaLogger TcA+',
      'Gateway': '',
      'Last Sync': daysAgoIso(12),
      'Battery (%)': 58,
      'Area': 'AR82'
    },
    {
      'Asset': 'MH2401 - Chancador Primario',
      'Spot': 'Piñón Excéntrica',
      'Serial': 'DYN-51D415',
      'Model': 'DynaLogger TcA+',
      'Gateway': 'GW-AR51-CHANC1',
      'Last Sync': daysAgoIso(0),
      'Battery (%)': 77,
      'Area': 'AR51'
    },
    {
      'Asset': 'MH27153 - Correa 27153',
      'Spot': 'Polea Cola Lado Derecho',
      'Serial': 'DYN-54E520',
      'Model': 'DynaLogger TcA+',
      'Gateway': '',
      'Last Sync': daysAgoIso(19),
      'Battery (%)': 14,
      'Area': 'AR54'
    }
  ];

  const ws = window.XLSX.utils.json_to_sheet(sampleData);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Dynamox_Sensors');
  window.XLSX.writeFile(wb, `Ejemplo_Reporte_Dynamox_${todayLocalISO()}.xlsx`);
  toast('Excel de ejemplo descargado. Arrástralo a la zona de carga para probar el flujo.', 'info');
}

// ============================================================================
// POBLADO DE CATÁLOGOS Y SELECTORES
// ============================================================================

function populateStaticSelectors() {
  const plantaBadge = document.getElementById('plantaBadge');
  if (plantaBadge && CONFIG_PLANTA.identidad && CONFIG_PLANTA.identidad.planta) {
    plantaBadge.textContent = CONFIG_PLANTA.identidad.planta;
  }

  const eqDatalist = document.getElementById('equiposDatalist');
  if (eqDatalist) {
    const tags = Object.keys(AREA_BY_EQUIPMENT).sort();
    eqDatalist.innerHTML = tags.map((t) => `<option value="${escapeHtml(t)}"></option>`).join('');
  }

  populateAreaSelectors();
  updateSavedMappingIndicator();
}

function populateAreaSelectors() {
  const baseCodes = PLANT_AREAS.map((a) => a.codigo);
  const dataCodes = sensorsList.map((s) => s.area).filter(Boolean);
  const allCodes = Array.from(new Set([...baseCodes, ...dataCodes])).sort();
  const labelMap = new Map(PLANT_AREAS.map((a) => [a.codigo, a.etiqueta || a.codigo]));

  const areaFilter = document.getElementById('areaFilter');
  if (areaFilter) {
    const prev = areaFilter.value || 'ALL';
    areaFilter.innerHTML = '<option value="ALL">Todas las Áreas</option>' +
      allCodes.map((code) => `<option value="${escapeHtml(code)}">${escapeHtml(labelMap.get(code) || code)}</option>`).join('');
    if (prev === 'ALL' || allCodes.includes(prev)) areaFilter.value = prev;
  }

  const fArea = document.getElementById('fArea');
  if (fArea) {
    const prev = fArea.value || '';
    fArea.innerHTML = '<option value="">Seleccionar área…</option>' +
      allCodes.map((code) => `<option value="${escapeHtml(code)}">${escapeHtml(labelMap.get(code) || code)}</option>`).join('');
    if (prev && allCodes.includes(prev)) fArea.value = prev;
  }
}

// ============================================================================
// FILTRADO, ORDENAMIENTO Y RENDERIZADO
// ============================================================================

function getFilteredSensors() {
  const search = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  const area = document.getElementById('areaFilter')?.value || 'ALL';
  const conexion = document.getElementById('conexionFilter')?.value || 'ALL';
  const syncCode = document.getElementById('syncFilter')?.value || 'ALL';
  const sortBy = document.getElementById('sortFilter')?.value || 'ATRASO_DESC';

  const filtered = sensorsList.filter((s) => {
    if (area !== 'ALL' && s.area !== area) return false;
    if (conexion !== 'ALL' && s.estadoConexion !== conexion) return false;
    if (syncCode !== 'ALL' && s.sync.code !== syncCode) return false;
    if (quickLowBattery && (s.nivelBateria === null || s.nivelBateria >= 20)) return false;

    if (search) {
      const hay = [
        s.tagEquipo,
        s.nombreEquipo,
        s.area,
        s.subArea,
        s.idSensor,
        s.modeloSensor,
        s.puntoMedicion,
        s.gatewayAsociado,
        s.observaciones
      ].join(' ').toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const daysRank = (s) => (s.diasTranscurridos === null ? 999999 : s.diasTranscurridos);
  const batRank = (s) => (s.nivelBateria === null ? 999 : s.nivelBateria);

  filtered.sort((a, b) => {
    switch (sortBy) {
      case 'ATRASO_ASC':
        return daysRank(a) - daysRank(b) || a.tagEquipo.localeCompare(b.tagEquipo);
      case 'BATERIA_ASC':
        return batRank(a) - batRank(b) || daysRank(b) - daysRank(a);
      case 'TAG_ASC':
        return a.tagEquipo.localeCompare(b.tagEquipo) || a.puntoMedicion.localeCompare(b.puntoMedicion);
      case 'AREA_ASC':
        return a.area.localeCompare(b.area) || a.tagEquipo.localeCompare(b.tagEquipo);
      case 'ATRASO_DESC':
      default:
        return daysRank(b) - daysRank(a) || a.area.localeCompare(b.area) || a.tagEquipo.localeCompare(b.tagEquipo);
    }
  });

  return filtered;
}

function updateKpis() {
  const total = sensorsList.length;
  const uniqueTags = new Set(sensorsList.map((s) => s.tagEquipo).filter(Boolean)).size;
  const enLinea = sensorsList.filter((s) => s.estadoConexion === 'EN_LINEA').length;
  const sinGateway = sensorsList.filter((s) => s.estadoConexion === 'SIN_GATEWAY').length;
  const criticos = sensorsList.filter((s) => s.sync.code === 'ROJO').length;
  const lowBattery = sensorsList.filter((s) => s.nivelBateria !== null && s.nivelBateria < 20).length;
  const sinGwCriticos = sensorsList.filter((s) => s.estadoConexion === 'SIN_GATEWAY' && s.sync.code === 'ROJO').length;

  setText('kpiTotal', total);
  setText('kpiTotalSub', `${uniqueTags} equipos monitoreados · ${lowBattery} batería < 20%`);
  setText('kpiEnLinea', enLinea);
  setText('kpiEnLineaSub', total ? `${Math.round((enLinea / total) * 100)}% con telemetría vía Gateway` : 'Sincronización automática vía Gateway');
  setText('kpiSinGateway', sinGateway);
  setText('kpiSinGatewaySub', `${sinGwCriticos} de ellos con > 15 días sin descarga`);
  setText('kpiCriticos', criticos);
  setText('kpiCriticosSub', '> 15 días sin sincronizar o sin fecha');
  setText('totalCount', total);
}

function updateQuickPillsState() {
  const conexionVal = document.getElementById('conexionFilter')?.value || 'ALL';
  const sortVal = document.getElementById('sortFilter')?.value || 'ATRASO_DESC';
  const syncVal = document.getElementById('syncFilter')?.value || 'ALL';

  const isSinGwActive = quickSinGatewayMode && conexionVal === 'SIN_GATEWAY' && sortVal === 'ATRASO_DESC';
  document.getElementById('quickSinGatewayBtn')?.classList.toggle('is-active', isSinGwActive);
  document.getElementById('quickLowBatteryBtn')?.classList.toggle('is-active', quickLowBattery);
  document.getElementById('quickCriticosBtn')?.classList.toggle('is-active', syncVal === 'ROJO');
}

function renderBatteryCell(level) {
  if (level === null) {
    return '<span class="text-slate-400 mono">—</span>';
  }
  let toneText = 'text-emerald-700';
  let barClass = 'bg-emerald-500';
  let alertIcon = '';
  if (level < 20) {
    toneText = 'text-rose-700 font-extrabold';
    barClass = 'bg-rose-500';
    alertIcon = '<i class="fa-solid fa-triangle-exclamation text-[10px] mr-1" title="Batería crítica (< 20%)"></i>';
  } else if (level <= 40) {
    toneText = 'text-amber-700 font-bold';
    barClass = 'bg-amber-500';
  }

  return `
    <div class="inline-flex flex-col items-center gap-1 min-w-[66px]">
      <span class="mono text-xs ${toneText}">${alertIcon}${level}%</span>
      <div class="w-14 h-1.5 rounded-full bg-slate-200 overflow-hidden">
        <div class="h-full ${barClass}" style="width: ${level}%"></div>
      </div>
    </div>
  `;
}

function renderTable() {
  const tbody = document.getElementById('sensorsTableBody');
  if (!tbody) return;

  const filtered = getFilteredSensors();
  setText('visibleCount', filtered.length);
  updateQuickPillsState();

  const editable = canEdit();

  if (!filtered.length) {
    const emptyMsg = sensorsList.length === 0
      ? 'No hay sensores Dynamox registrados todavía. Arrastra un <strong>Reporte Excel Dynamox</strong> arriba o usa <strong>Descargar Excel Ejemplo</strong> para probar hoy mismo.'
      : 'No se encontraron sensores que coincidan con los filtros seleccionados.';
    tbody.innerHTML = `
      <tr>
        <td colspan="${editable ? 10 : 9}" class="py-12 px-4 text-center text-slate-500">
          <i class="fa-solid fa-tower-broadcast text-slate-300 text-2xl block mb-2"></i>
          <p class="text-xs">${emptyMsg}</p>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map((s) => {
    const conn = CONEXION_META[s.estadoConexion] || CONEXION_META.SIN_GATEWAY;
    const daysText = s.diasTranscurridos === null ? 'Sin registro' : `${s.diasTranscurridos} día${s.diasTranscurridos === 1 ? '' : 's'}`;
    const gwLine = s.estadoConexion === 'EN_LINEA'
      ? `<div class="text-[11px] text-slate-500 mono mt-0.5 truncate max-w-[165px]" title="${escapeHtml(s.gatewayAsociado)}"><i class="fa-solid fa-wifi text-[10px] mr-1 text-emerald-600"></i>${escapeHtml(s.gatewayAsociado)}</div>`
      : `<div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(s.gatewayAsociado || 'N/A')}</div>`;

    const actionsCell = editable ? `
      <td class="py-2.5 px-3 text-right whitespace-nowrap">
        <div class="inline-flex items-center gap-1.5">
          <button type="button" data-action="download-today" data-key="${escapeHtml(s.key)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition inline-flex items-center gap-1 shadow-sm" title="Registrar descarga hoy (${todayLocalISO()})">
            <i class="fa-solid fa-check-double"></i>
            <span class="hidden xl:inline">Descargar Hoy</span>
            <span class="xl:hidden">Hoy</span>
          </button>
          <button type="button" data-action="edit" data-key="${escapeHtml(s.key)}" class="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition" title="Editar sensor">
            <i class="fa-solid fa-pen-to-square"></i>
          </button>
          <button type="button" data-action="delete" data-key="${escapeHtml(s.key)}" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 transition" title="Eliminar sensor">
            <i class="fa-solid fa-trash-can"></i>
          </button>
        </div>
      </td>
    ` : '';

    return `
      <tr class="hover:bg-slate-50 transition" data-severity="${s.sync.severity}">
        <td class="py-2.5 px-3.5 whitespace-nowrap">
          <span class="${s.sync.chipClass}">
            <span class="${s.sync.dotClass}"></span>
            ${escapeHtml(s.sync.label)}
          </span>
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <div class="font-bold text-slate-900 mono">${escapeHtml(s.area)}</div>
          ${s.subArea ? `<div class="text-[11px] text-slate-500 truncate max-w-[140px]" title="${escapeHtml(s.subArea)}">${escapeHtml(s.subArea)}</div>` : ''}
        </td>
        <td class="py-2.5 px-3">
          <div class="font-extrabold text-slate-900 mono">${escapeHtml(s.tagEquipo)}</div>
          <div class="text-[11px] text-slate-500 truncate max-w-[200px]" title="${escapeHtml(s.nombreEquipo)}">${escapeHtml(s.nombreEquipo || '—')}</div>
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <div class="font-bold text-blue-700 mono">${escapeHtml(s.idSensor)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(s.modeloSensor)}</div>
        </td>
        <td class="py-2.5 px-3">
          <div class="font-medium text-slate-800 max-w-[180px] truncate" title="${escapeHtml(s.puntoMedicion)}">${escapeHtml(s.puntoMedicion || '—')}</div>
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-bold ${conn.badgeClass}">
            <i class="fa-solid ${conn.icon} text-[10px]"></i>
            ${escapeHtml(conn.label)}
          </span>
          ${gwLine}
        </td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">
          <div class="font-semibold text-slate-900 mono">${escapeHtml(formatDateDisplay(s.fechaUltimaDescarga))}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(daysText)}</div>
        </td>
        <td class="py-2.5 px-3 text-center whitespace-nowrap">
          ${renderBatteryCell(s.nivelBateria)}
        </td>
        <td class="py-2.5 px-3">
          <div class="text-[11px] text-slate-600 max-w-[210px] truncate" title="${escapeHtml(s.observaciones)}">${escapeHtml(s.observaciones || '—')}</div>
        </td>
        ${actionsCell}
      </tr>
    `;
  }).join('');
}

function renderAll() {
  populateAreaSelectors();
  updateKpis();
  renderTable();
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(val);
}

// ============================================================================
// FIREBASE: SUSCRIPCIÓN Y ACCIONES INDIVIDUALES
// ============================================================================

function subscribeToFirebase() {
  if (firebaseSubscribed) return;
  firebaseSubscribed = true;

  const badge = document.getElementById('syncStatusBadge');
  const collectionRef = ref(db, COLLECTION_PATH);

  onValue(collectionRef, (snapshot) => {
    const raw = snapshot.val() || {};
    sensorsMap = raw;
    sensorsList = Object.entries(raw)
      .filter(([, val]) => val && typeof val === 'object')
      .map(([key, val]) => normalizeSensorRecord(key, val));

    if (badge) {
      badge.innerHTML = '<i class="fa-solid fa-circle-check text-emerald-600"></i><span>Sincronizado con Firebase</span>';
    }
    renderAll();
  }, (error) => {
    console.error('Error leyendo sensores Dynamox:', error);
    const errDetail = (error && (error.code || error.message)) ? ` (${error.code || error.message})` : '';
    if (badge) {
      badge.innerHTML = `<i class="fa-solid fa-triangle-exclamation text-rose-600"></i><span>Error Firebase${escapeHtml(errDetail)}</span>`;
    }
    const tbody = document.getElementById('sensorsTableBody');
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="10" class="py-10 px-4 text-center text-rose-700">
            <i class="fa-solid fa-triangle-exclamation mr-2"></i>
            <strong>No se pudo cargar el inventario desde Firebase${escapeHtml(errDetail)}.</strong>
            <div class="text-[11px] text-slate-500 mt-1">Verifica tu conexión o que las reglas de <code class="mono">moncon_sensores_dynamox_v1</code> en <code class="mono">firebase-rules.json</code> estén publicadas en Firebase Console.</div>
          </td>
        </tr>
      `;
    }
    toast('No se pudo leer el nodo de sensores Dynamox. Verifica las reglas publicadas en Firebase Console.', 'error');
  });
}

async function markDownloadedToday(key) {
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura.', 'warning');
    return;
  }
  const sensor = sensorsList.find((s) => s.key === key);
  if (!sensor) return;

  const today = todayLocalISO();
  try {
    await update(ref(db, `${COLLECTION_PATH}/${key}`), {
      fechaUltimaDescarga: today,
      updatedAt: Date.now(),
      updatedBy: (window.MonconAuth && window.MonconAuth.profile && window.MonconAuth.profile.nombre) || ''
    });
    logAudit('descarga_hoy', `${sensor.tagEquipo} · ${sensor.idSensor}`, `Fecha última descarga actualizada a ${formatDateDisplay(today)}`);
    toast(`Descarga registrada hoy (${formatDateDisplay(today)}) para ${sensor.tagEquipo} · ${sensor.idSensor}.`, 'success');
  } catch (err) {
    console.error('Error registrando descarga hoy:', err);
    toast('No se pudo actualizar la fecha de descarga en Firebase.', 'error');
  }
}

async function deleteSensor(key) {
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura.', 'warning');
    return;
  }
  const sensor = sensorsList.find((s) => s.key === key);
  if (!sensor) return;

  const ok = await confirmAction({
    title: `¿Eliminar sensor ${sensor.idSensor}?`,
    message: `Se quitará el registro del equipo ${sensor.tagEquipo} (${sensor.puntoMedicion || 'sin punto'}) del inventario Dynamox.`,
    confirmText: 'Eliminar sensor',
    cancelText: 'Cancelar',
    tone: 'danger'
  });
  if (!ok) return;

  try {
    await remove(ref(db, `${COLLECTION_PATH}/${key}`));
    logAudit('eliminar', `${sensor.tagEquipo} · ${sensor.idSensor}`, `Eliminado de área ${sensor.area}`);
    toast(`Sensor ${sensor.idSensor} eliminado.`, 'success');
  } catch (err) {
    console.error('Error eliminando sensor:', err);
    toast('No se pudo eliminar el sensor en Firebase.', 'error');
  }
}

// ============================================================================
// MODAL AGREGAR / EDITAR SENSOR
// ============================================================================

function openSensorModal(key = null) {
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura.', 'warning');
    return;
  }
  const form = document.getElementById('sensorForm');
  const title = document.getElementById('sensorModalTitle');
  form.reset();

  if (key) {
    const s = sensorsList.find((item) => item.key === key);
    if (!s) return;
    if (window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
      window.MonconUI.marcarEdicion(s.idSensor);
    }
    title.textContent = `Editar Sensor · ${s.idSensor}`;
    document.getElementById('fRecordKey').value = s.key;
    document.getElementById('fTagEquipo').value = s.tagEquipo;
    document.getElementById('fNombreEquipo').value = s.nombreEquipo;
    ensureAreaOption(s.area);
    document.getElementById('fArea').value = s.area;
    document.getElementById('fSubArea').value = s.subArea;
    document.getElementById('fIdSensor').value = s.idSensor;
    document.getElementById('fModeloSensor').value = s.modeloSensor;
    document.getElementById('fPuntoMedicion').value = s.puntoMedicion;
    document.getElementById('fEstadoConexion').value = s.estadoConexion;
    document.getElementById('fGatewayAsociado').value = s.gatewayAsociado;
    document.getElementById('fFechaUltimaDescarga').value = s.fechaUltimaDescarga;
    document.getElementById('fNivelBateria').value = s.nivelBateria !== null ? String(s.nivelBateria) : '';
    document.getElementById('fObservaciones').value = s.observaciones;
  } else {
    title.textContent = 'Nuevo Sensor Dynamox';
    document.getElementById('fRecordKey').value = '';
    document.getElementById('fModeloSensor').value = 'DynaLogger TcA+';
    document.getElementById('fEstadoConexion').value = 'SIN_GATEWAY';
    document.getElementById('fGatewayAsociado').value = 'N/A';
    document.getElementById('fFechaUltimaDescarga').value = todayLocalISO();
    document.getElementById('fNivelBateria').value = '100';
  }

  document.getElementById('sensorModal').classList.remove('hidden');
  document.getElementById('fTagEquipo').focus();
}

function ensureAreaOption(areaCode) {
  const sel = document.getElementById('fArea');
  if (!sel || !areaCode) return;
  const exists = Array.from(sel.options).some((opt) => opt.value === areaCode);
  if (!exists) {
    const opt = document.createElement('option');
    opt.value = areaCode;
    opt.textContent = areaCode;
    sel.appendChild(opt);
  }
}

async function handleSensorFormSubmit(event) {
  event.preventDefault();
  if (!canEdit()) {
    toast('Tu perfil es de solo lectura.', 'warning');
    return;
  }

  const oldKey = document.getElementById('fRecordKey').value.trim();
  const tagEquipo = document.getElementById('fTagEquipo').value.trim().toUpperCase();
  const nombreEquipo = document.getElementById('fNombreEquipo').value.trim();
  const area = document.getElementById('fArea').value.trim().toUpperCase();
  const subArea = document.getElementById('fSubArea').value.trim();
  const idSensor = document.getElementById('fIdSensor').value.trim().toUpperCase();
  const modeloSensor = document.getElementById('fModeloSensor').value.trim() || 'DynaLogger TcA+';
  const puntoMedicion = document.getElementById('fPuntoMedicion').value.trim();
  const estadoConexion = normalizeConexion(document.getElementById('fEstadoConexion').value);
  let gatewayAsociado = document.getElementById('fGatewayAsociado').value.trim();
  const fechaUltimaDescarga = parseFlexibleDate(document.getElementById('fFechaUltimaDescarga').value);
  const nivelBateria = parseBattery(document.getElementById('fNivelBateria').value);
  const observaciones = document.getElementById('fObservaciones').value.trim();

  if (!tagEquipo || !idSensor || !area || !puntoMedicion) {
    toast('Completa los campos obligatorios: TAG Equipo, Área, ID Sensor y Punto de Medición.', 'error');
    return;
  }

  if (estadoConexion === 'SIN_GATEWAY' || isEmptyGatewayValue(gatewayAsociado)) {
    gatewayAsociado = 'N/A';
  }

  const newKey = sanitizeKey(idSensor);
  if (!newKey) {
    toast('El ID / Serie del sensor no es válido.', 'error');
    return;
  }

  const payload = {
    tagEquipo,
    nombreEquipo,
    area,
    subArea,
    idSensor,
    modeloSensor,
    puntoMedicion,
    estadoConexion,
    gatewayAsociado,
    fechaUltimaDescarga,
    nivelBateria,
    observaciones,
    updatedAt: Date.now(),
    updatedBy: (window.MonconAuth && window.MonconAuth.profile && window.MonconAuth.profile.nombre) || ''
  };

  try {
    const batch = { [newKey]: payload };
    if (oldKey && oldKey !== newKey) {
      batch[oldKey] = null;
    }
    await update(ref(db, COLLECTION_PATH), batch);
    logAudit(oldKey ? 'editar' : 'crear', `${tagEquipo} · ${idSensor}`, `${area} · ${estadoConexion} · Bat: ${nivelBateria ?? '—'}%`);
    closeModal('sensorModal');
    toast(oldKey ? `Sensor ${idSensor} actualizado.` : `Sensor ${idSensor} agregado al inventario.`, 'success');
  } catch (err) {
    console.error('Error guardando sensor:', err);
    toast('No se pudo guardar el sensor en Firebase. Revisa los permisos.', 'error');
  }
}

// ============================================================================
// EXPORTACIÓN: HOJA DE RUTA PDF (js/pdf-report.js) Y CSV
// ============================================================================

async function exportRoutePdf() {
  const filtered = getFilteredSensors();
  if (!filtered.length) {
    toast('No hay sensores visibles en la tabla para exportar.', 'warning');
    return;
  }

  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const stamp = `${dd}-${mm}-${yy}`;

  const areaSel = document.getElementById('areaFilter');
  const connSel = document.getElementById('conexionFilter');
  const syncSel = document.getElementById('syncFilter');
  const searchVal = (document.getElementById('searchInput')?.value || '').trim();

  const filterParts = [];
  if (areaSel && areaSel.value !== 'ALL') filterParts.push(`Área: ${areaSel.selectedOptions[0].text}`);
  if (connSel && connSel.value !== 'ALL') filterParts.push(`Estado: ${connSel.selectedOptions[0].text}`);
  if (syncSel && syncSel.value !== 'ALL') filterParts.push(`Semáforo: ${syncSel.selectedOptions[0].text}`);
  if (quickLowBattery) filterParts.push('Batería < 20%');
  if (searchVal) filterParts.push(`Búsqueda: "${searchVal}"`);
  const filterSummary = filterParts.length ? filterParts.join(' · ') : 'Inventario completo (sin filtros)';

  const countManual = filtered.filter((s) => s.estadoConexion === 'SIN_GATEWAY').length;
  const countCrit = filtered.filter((s) => s.sync.code === 'ROJO').length;
  const countLowBat = filtered.filter((s) => s.nivelBateria !== null && s.nivelBateria < 20).length;

  let statusPill = { text: 'RUTA AL DÍA', tone: 'normal' };
  if (countCrit > 0) statusPill = { text: `${countCrit} CRÍTICOS > 15D`, tone: 'critical' };
  else if (countManual > 0 || countLowBat > 0) statusPill = { text: 'ATENCIÓN TERRENO', tone: 'warning' };

  const headers = ['TAG / Equipo', 'Área', 'Sensor / Modelo', 'Punto Medición', 'Conexión / GW', 'Últ. Desc.', 'Días', 'Bat.', 'Observaciones'];
  const widths = [2.2, 1.1, 1.8, 1.7, 1.7, 1.15, 0.75, 0.75, 2.0];
  const highlight = {};

  const rows = filtered.map((s, idx) => {
    if (s.sync.code === 'ROJO') highlight[idx] = 'critical';
    else if (s.sync.code === 'AMBAR') highlight[idx] = 'warning';

    const connLabel = (CONEXION_META[s.estadoConexion] || {}).label || s.estadoConexion;
    const gwInfo = s.estadoConexion === 'EN_LINEA' ? `${connLabel} (${s.gatewayAsociado})` : connLabel;
    const dias = s.diasTranscurridos === null ? 'S/F' : `${s.diasTranscurridos}d`;
    const bat = s.nivelBateria !== null ? `${s.nivelBateria}%` : '—';
    const equipoCell = s.nombreEquipo ? `${s.tagEquipo} - ${s.nombreEquipo}` : s.tagEquipo;
    const areaCell = s.subArea ? `${s.area} / ${s.subArea}` : s.area;
    const sensorCell = `${s.idSensor} (${s.modeloSensor})`;

    return [
      equipoCell,
      areaCell,
      sensorCell,
      s.puntoMedicion || '—',
      gwInfo,
      formatDateDisplay(s.fechaUltimaDescarga),
      dias,
      bat,
      s.observaciones || '—'
    ];
  });

  const prefix = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.dynamox) || 'DYN-';
  const identidad = CONFIG_PLANTA.identidad || {};

  try {
    await generateCorporatePdf({
      title: 'Hoja de Ruta · Sensores Dynamox',
      subtitle: `${identidad.organizacion || 'CPF Ingeniería Ltda'} · ${identidad.planta || 'Mina Los Colorados'} · Control de Descargas y Gateways`,
      reference: `${prefix}${dd}${mm}${yy}`,
      status: statusPill,
      meta: [
        { label: 'Fecha de emisión', value: stamp },
        { label: 'Sensores en ruta', value: String(filtered.length) },
        { label: 'Filtros aplicados', value: filterSummary, wide: true }
      ],
      kpis: [
        { label: 'En Hoja de Ruta', value: String(filtered.length), sub: 'Sensores filtrados', tone: 'navy' },
        { label: 'Sin Gateway', value: String(countManual), sub: 'Descarga manual App', tone: 'warning' },
        { label: 'Desactualizados', value: String(countCrit), sub: '> 15 días o sin fecha', tone: 'critical' },
        { label: 'Batería < 20%', value: String(countLowBat), sub: 'Cambio prioritario', tone: countLowBat > 0 ? 'critical' : 'normal' }
      ],
      sections: [
        {
          heading: 'Detalle de sensores para inspección / descarga',
          note: 'Semáforo de sincronización: Verde (0-7 días), Ámbar (8-15 días, fila destacada), Rojo (> 15 días o sin fecha, fila crítica).',
          table: { headers, rows, widths, highlight }
        }
      ],
      fileName: `Hoja_Ruta_Dynamox_${stamp}.pdf`
    });
  } catch (err) {
    console.error('Error generando PDF Dynamox:', err);
    toast('No se pudo generar la Hoja de Ruta PDF.', 'error');
  }
}

function exportFilteredCsv() {
  const filtered = getFilteredSensors();
  if (!filtered.length) {
    toast('No hay sensores visibles para exportar a CSV.', 'warning');
    return;
  }

  const headers = [
    'tagEquipo', 'nombreEquipo', 'area', 'subArea', 'idSensor', 'modeloSensor',
    'puntoMedicion', 'estadoConexion', 'gatewayAsociado', 'fechaUltimaDescarga',
    'diasTranscurridos', 'semaforo', 'nivelBateria', 'observaciones'
  ];

  const csvCell = (val) => `"${String(val == null ? '' : val).replace(/"/g, '""')}"`;
  const lines = [
    headers.join(';'),
    ...filtered.map((s) => [
      s.tagEquipo,
      s.nombreEquipo,
      s.area,
      s.subArea,
      s.idSensor,
      s.modeloSensor,
      s.puntoMedicion,
      s.estadoConexion,
      s.gatewayAsociado,
      formatDateDisplay(s.fechaUltimaDescarga),
      s.diasTranscurridos !== null ? s.diasTranscurridos : '',
      s.sync.code,
      s.nivelBateria !== null ? s.nivelBateria : '',
      s.observaciones
    ].map(csvCell).join(';'))
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Sensores_Dynamox_${todayLocalISO()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// CONTROLES, DRAG & DROP Y EVENTOS
// ============================================================================

function clearAllFilters() {
  quickLowBattery = false;
  quickSinGatewayMode = false;
  const search = document.getElementById('searchInput');
  const area = document.getElementById('areaFilter');
  const conn = document.getElementById('conexionFilter');
  const sync = document.getElementById('syncFilter');
  const sort = document.getElementById('sortFilter');
  if (search) search.value = '';
  if (area) area.value = 'ALL';
  if (conn) conn.value = 'ALL';
  if (sync) sync.value = 'ALL';
  if (sort) sort.value = 'ATRASO_DESC';
  renderTable();
}

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
  if (id === 'sensorModal' && window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
    window.MonconUI.marcarEdicion(null);
  }
}

function bindEvents() {
  const fileInput = document.getElementById('dynamoxFileInput');
  fileInput?.addEventListener('change', (e) => {
    const files = e.target.files;
    if (files && files.length) handleSelectedFiles(files);
    e.target.value = '';
  });

  // Zona Drag & Drop
  const dropzone = document.getElementById('dynamoxDropzone');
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
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) handleSelectedFiles(files);
    });
  }

  document.getElementById('btnConfirmPackImport')?.addEventListener('click', async () => {
    if (!activePackImport || !activePackImport.rows.length) return;
    const { rows, label, stats } = activePackImport;
    const skippedTotal = (stats.skippedUnsensorized || 0) + (stats.skippedNonMh || 0) + (stats.skippedNoSerial || 0);
    closeModal('packImportModal');
    await commitExcelUpsert(rows, label, skippedTotal, false);
    activePackImport = null;
  });

  document.getElementById('btnDownloadSampleXlsx')?.addEventListener('click', (e) => {
    e.stopPropagation();
    downloadSampleDynamoxExcel();
  });
  document.getElementById('btnResetMapping')?.addEventListener('click', (e) => {
    e.stopPropagation();
    clearSavedMapping();
  });

  document.getElementById('btnConfirmImport')?.addEventListener('click', async () => {
    if (!activeExcelImport) return;
    const { dataRows, headers, mapping, fileName } = activeExcelImport;
    const { rows, skipped } = buildUpsertRowsFromExcel(dataRows, headers, mapping);
    if (!rows.length) {
      toast('No hay filas válidas para importar con el mapeo actual.', 'warning');
      return;
    }
    const remember = document.getElementById('rememberMappingCheck')?.checked;
    if (remember) saveMappingToStorage(mapping);
    closeModal('mappingModal');
    await commitExcelUpsert(rows, fileName, skipped, false);
    activeExcelImport = null;
  });

  document.getElementById('btnNuevoSensor')?.addEventListener('click', () => openSensorModal(null));
  document.getElementById('btnExportPdf')?.addEventListener('click', exportRoutePdf);
  document.getElementById('btnExportCsv')?.addEventListener('click', exportFilteredCsv);

  // Filtros en vivo
  ['searchInput', 'areaFilter', 'conexionFilter', 'syncFilter', 'sortFilter'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const evt = id === 'searchInput' ? 'input' : 'change';
    el.addEventListener(evt, () => {
      if (id === 'conexionFilter' && el.value !== 'SIN_GATEWAY') {
        quickSinGatewayMode = false;
      }
      renderTable();
    });
  });

  // Botones de filtro rápido
  document.getElementById('quickSinGatewayBtn')?.addEventListener('click', () => {
    quickSinGatewayMode = !quickSinGatewayMode;
    const conn = document.getElementById('conexionFilter');
    const sort = document.getElementById('sortFilter');
    if (quickSinGatewayMode) {
      if (conn) conn.value = 'SIN_GATEWAY';
      if (sort) sort.value = 'ATRASO_DESC';
    } else {
      if (conn) conn.value = 'ALL';
    }
    renderTable();
  });

  document.getElementById('quickLowBatteryBtn')?.addEventListener('click', () => {
    quickLowBattery = !quickLowBattery;
    renderTable();
  });

  document.getElementById('quickCriticosBtn')?.addEventListener('click', () => {
    const sync = document.getElementById('syncFilter');
    const sort = document.getElementById('sortFilter');
    if (!sync) return;
    if (sync.value === 'ROJO') {
      sync.value = 'ALL';
    } else {
      sync.value = 'ROJO';
      if (sort) sort.value = 'ATRASO_DESC';
    }
    renderTable();
  });

  document.getElementById('clearFiltersBtn')?.addEventListener('click', clearAllFilters);

  // Tarjetas KPI clicables
  const bindKpiCard = (id, handler) => {
    const card = document.getElementById(id);
    if (!card) return;
    card.addEventListener('click', handler);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handler();
      }
    });
  };

  bindKpiCard('kpiCardTotal', clearAllFilters);
  bindKpiCard('kpiCardEnLinea', () => {
    quickSinGatewayMode = false;
    document.getElementById('conexionFilter').value = 'EN_LINEA';
    document.getElementById('syncFilter').value = 'ALL';
    renderTable();
  });
  bindKpiCard('kpiCardSinGateway', () => {
    quickSinGatewayMode = true;
    document.getElementById('conexionFilter').value = 'SIN_GATEWAY';
    document.getElementById('sortFilter').value = 'ATRASO_DESC';
    renderTable();
  });
  bindKpiCard('kpiCardCriticos', () => {
    document.getElementById('syncFilter').value = 'ROJO';
    document.getElementById('sortFilter').value = 'ATRASO_DESC';
    renderTable();
  });

  // Delegación de acciones de fila
  document.getElementById('sensorsTableBody')?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const { action, key } = btn.dataset;
    if (action === 'download-today') markDownloadedToday(key);
    else if (action === 'edit') openSensorModal(key);
    else if (action === 'delete') deleteSensor(key);
  });

  // Formulario modal sensor
  document.getElementById('sensorForm')?.addEventListener('submit', handleSensorFormSubmit);
  document.getElementById('btnSetDateToday')?.addEventListener('click', () => {
    document.getElementById('fFechaUltimaDescarga').value = todayLocalISO();
  });

  // Autocompletado de área al ingresar TAG MH conocido
  document.getElementById('fTagEquipo')?.addEventListener('change', (e) => {
    const tag = e.target.value.trim().toUpperCase();
    const mappedArea = AREA_BY_EQUIPMENT[tag];
    if (mappedArea) {
      ensureAreaOption(mappedArea);
      const areaSel = document.getElementById('fArea');
      if (areaSel && !areaSel.value) areaSel.value = mappedArea;
    }
  });

  // Ajuste automático de gateway al cambiar estado de conexión
  document.getElementById('fEstadoConexion')?.addEventListener('change', (e) => {
    const gwInput = document.getElementById('fGatewayAsociado');
    if (!gwInput) return;
    if (e.target.value === 'SIN_GATEWAY') {
      gwInput.value = 'N/A';
    } else if (e.target.value === 'EN_LINEA' && isEmptyGatewayValue(gwInput.value)) {
      gwInput.value = '';
    }
  });

  // Cerrar modales con botón, backdrop o Escape
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  ['sensorModal', 'mappingModal', 'packImportModal'].forEach((id) => {
    const modal = document.getElementById(id);
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(id);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal('sensorModal');
      closeModal('mappingModal');
      closeModal('packImportModal');
    }
  });
}

// ============================================================================
// ARRANQUE SEGURO (espera moncon-auth-ready según AGENTS.md)
// ============================================================================

populateStaticSelectors();
bindEvents();

if (window.MonconAuth && window.MonconAuth.user) {
  subscribeToFirebase();
} else {
  document.addEventListener('moncon-auth-ready', () => {
    subscribeToFirebase();
  }, { once: true });
}
