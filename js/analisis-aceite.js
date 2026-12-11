// ============================================================================
// Análisis de Aceite (Tribología y Tendencias) — MONCON Suite
// Lee el formato histórico multi-hoja de Excel (ej. A52-AH2705, A52-RE2705),
// calcula variaciones (▲ / ▼) por variable vs. muestra anterior válida,
// evalúa límites y genera diagnóstico automático de desgaste/contaminación.
// ============================================================================

import { db, ref, onValue, set, get } from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';
import { ensureXLSX } from './vendor-loader.js?v=2026-12-10g';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-11a';

const COL = CONFIG_PLANTA.firebase.colecciones;
const NODE_OIL = COL.analisisAceite || 'moncon_analisis_aceite_v1';
const MH_RE = CONFIG_PLANTA.firebase.reglaMh.expresion || /^MH\d{3,6}[A-Z]?$/;

// Límites de referencia por defecto cuando el Excel no trae un número en columna B ("Límites")
const DEFAULT_LIMITS = {
  'fierro (fe) ppm': { warn: 70, crit: 100 },
  'cromo (cr) ppm': { warn: 5, crit: 15 },
  'plomo (pb) ppm': { warn: 15, crit: 20 },
  'cobre (cu) ppm': { warn: 35, crit: 50 },
  'estaño (sn) ppm': { warn: 10, crit: 20 },
  'aluminio (al) ppm': { warn: 15, crit: 25 },
  'niquel (ni) ppm': { warn: 5, crit: 15 },
  'silicio (si) ppm': { warn: 25, crit: 35 },
  'sodio (na) ppm': { warn: 15, crit: 30 },
  'potasio (k) ppm': { warn: 15, crit: 30 },
  'libre de agua (ppm)': { warn: 200, crit: 500 },
  '>4': { warn: 22, crit: 24 },
  '>6': { warn: 20, crit: 21 },
  '>14': { warn: 16, crit: 17 },
  'ferrocheck ppm': { warn: 200, crit: 500 }
};

const GROUP_ICONS = {
  'desgaste': { icon: 'fa-gears', color: 'text-rose-600' },
  'contaminaci': { icon: 'fa-droplet', color: 'text-amber-600' },
  'aditivos': { icon: 'fa-flask', color: 'text-blue-600' },
  'part': { icon: 'fa-braille', color: 'text-purple-600' },
  'iso': { icon: 'fa-filter', color: 'text-sky-600' },
  'viscosidad': { icon: 'fa-temperature-half', color: 'text-emerald-600' }
};

let activosMap = {};
let currentMh = '';
let componentsMap = {}; // { compId: { id, sheetName, meta, variables, samples } }
let activeCompId = '';
let activeSampleIdx = -1;
let selectedExactIndices = new Set();
let trendChart = null;

const $ = (id) => document.getElementById(id);

function notify(msg, type = 'info') {
  if (window.MonconUI && window.MonconUI.toast) window.MonconUI.toast(msg, type);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normKey(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const MONTH_MAP = {
  ene: 1, enero: 1, jan: 1, january: 1,
  feb: 2, febrero: 2, february: 2,
  mar: 3, marzo: 3, march: 3,
  abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5,
  jun: 6, junio: 6, june: 6,
  jul: 7, julio: 7, july: 7,
  ago: 8, agosto: 8, aug: 8, august: 8,
  sep: 9, sept: 9, septiembre: 9, september: 9,
  oct: 10, octubre: 10, october: 10,
  nov: 11, noviembre: 11, november: 11,
  dic: 12, diciembre: 12, dec: 12, december: 12
};

function formatExcelCellValue(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return '';
    // Evitar ruido de punto flotante típico de Excel (ej. 14.200000000000001)
    const rounded = Math.round(raw * 10000) / 10000;
    return String(rounded);
  }
  return String(raw).trim();
}

function parseNum(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null;
  const s = String(v).trim();
  if (!s || /^(\?|-|sinreg|no\s*se\s*analiza|no\s*se\s*pasa|sin\s*insumos|q\d+|n\/a|n\/d|nd|s\/m|s\/d|trazas?)$/i.test(s)) return null;

  // Valores bajo límite de detección (ej. "<1", "< 0.5", "<= 2") se interpretan como el valor numérico positivo bajo umbral
  let cleaned = s.replace(/\*+$/g, '').trim();
  const ltMatch = cleaned.match(/^<\s*=?\s*([0-9.,\s]+)(?:\s*[a-zA-Z%°/]+)?$/);
  if (ltMatch) {
    cleaned = ltMatch[1].trim();
  } else {
    // Quitar prefijo ">" solo si viene seguido de número (ej. ">100") y unidades finales (ppm, cSt, %, etc.)
    cleaned = cleaned.replace(/^>\s*=?\s*/, '').replace(/\s*(ppm|cst|%|mg\/l|p\/ml|um|µm)$/i, '').trim();
  }

  // Quitar espacios internos de miles (ej. "1 250")
  cleaned = cleaned.replace(/(?<=\d)\s+(?=\d{3}\b)/g, '');

  // Formato europeo/chileno: 1.234,56
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    // Formato US: 1,234.56
    cleaned = cleaned.replace(/,/g, '');
  } else if (/^-?\d+,\d+$/.test(cleaned)) {
    // Decimal con coma: 12,5
    cleaned = cleaned.replace(',', '.');
  }

  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : null;
}

function normalizeExcelDate(val) {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return `${val.getUTCFullYear()}-${String(val.getUTCMonth() + 1).padStart(2, '0')}-${String(val.getUTCDate()).padStart(2, '0')}`;
  }
  if (typeof val === 'number' && val > 20000 && val < 80000) {
    if (window.XLSX && window.XLSX.SSF && typeof window.XLSX.SSF.parse_date_code === 'function') {
      const dc = window.XLSX.SSF.parse_date_code(val);
      if (dc && dc.y && dc.m && dc.d) {
        return `${String(dc.y).padStart(4, '0')}-${String(dc.m).padStart(2, '0')}-${String(dc.d).padStart(2, '0')}`;
      }
    }
    const d = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }
  }
  const s = String(val).trim();
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(s)) {
    const parts = s.slice(0, 10).split(/[-/]/);
    return `${parts[0]}-${String(Number(parts[1])).padStart(2, '0')}-${String(Number(parts[2])).padStart(2, '0')}`;
  }

  // Formato con nombre de mes en español o inglés: "15-ene-25", "03/Ago/2025", "12 mar 2024"
  const mText = s.match(/^(\d{1,2})[-/.\s]+([a-zA-ZáéíóúñÁÉÍÓÚÑ]+)[-/.\s]+(\d{2,4})$/);
  if (mText) {
    const dd = Number(mText[1]);
    const mm = MONTH_MAP[mText[2].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')];
    const yyyy = mText[3].length === 2 ? `20${mText[3]}` : mText[3];
    if (mm && dd >= 1 && dd <= 31) {
      return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let p1 = Number(m[1]);
    let p2 = Number(m[2]);
    const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
    // Si p2 > 12, viene en formato M/D/YYYY (como ocurre en varias columnas del Excel)
    let dd = p1;
    let mm = p2;
    if (p2 > 12 && p1 <= 12) {
      mm = p1;
      dd = p2;
    }
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }
  return s;
}

function formatDisplayDate(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || 'Sin fecha';
  const [y, m, d] = ymd.split('-');
  return `${d}-${m}-${y.slice(-2)}`;
}

function getVarLimit(v) {
  const excelLim = parseNum(v.limit);
  if (excelLim !== null) {
    return { warn: Math.round(excelLim * 0.95 * 10) / 10, crit: excelLim, source: 'Excel' };
  }
  const def = DEFAULT_LIMITS[normKey(v.name)];
  if (def) return { ...def, source: 'Ref' };
  return null;
}

function evalVariable(v, rawVal) {
  const n = parseNum(rawVal);
  if (n === null) return { level: 0, state: 'S/D', cls: '' };
  const lim = getVarLimit(v);
  if (lim) {
    if (n >= lim.crit) return { level: 3, state: 'Crítico', cls: 'sev-critico' };
    if (n >= lim.warn) return { level: 2, state: 'Alerta', cls: 'sev-alerta' };
    return { level: 1, state: 'Normal', cls: 'sev-normal' };
  }
  // Partículas grandes (>50 um o >100 um) sin límite explícito
  if (/part/i.test(v.group)) {
    if ((/>100/i.test(v.sublabel) && n >= 10) || (/50-100/i.test(v.sublabel) && n >= 50) || (n >= 400)) {
      return { level: 2, state: 'Elevado', cls: 'sev-alerta' };
    }
  }
  return { level: 1, state: 'Normal', cls: '' };
}

function getLatestSampleDate(comp) {
  if (!comp || !Array.isArray(comp.samples)) return '';
  let maxD = '';
  comp.samples.forEach((s) => {
    if (s && s.fecha && /^\d{4}-\d{2}-\d{2}$/.test(s.fecha) && s.fecha > maxD) {
      maxD = s.fecha;
    }
  });
  return maxD;
}

function subtractMonthsYmd(ymd, months) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1 - months, d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function populateExcelDateControls(comp) {
  const spanEl = $('oilExcelDateSpan');
  const fromSel = $('oilExcelFrom');
  const toSel = $('oilExcelTo');
  if (!comp || !Array.isArray(comp.samples) || !comp.samples.length) {
    if (spanEl) spanEl.textContent = 'Rango en Excel: —';
    if (fromSel) fromSel.innerHTML = '<option value="">Inicio</option>';
    if (toSel) toSel.innerHTML = '<option value="">Fin</option>';
    return;
  }

  const validDates = [];
  const seen = new Set();
  comp.samples.forEach((s) => {
    if (s && s.fecha && /^\d{4}-\d{2}-\d{2}$/.test(s.fecha) && !seen.has(s.fecha)) {
      seen.add(s.fecha);
      validDates.push(s.fecha);
    }
  });
  validDates.sort();

  if (spanEl) {
    spanEl.textContent = validDates.length
      ? `Excel: ${formatDisplayDate(validDates[0])} → ${formatDisplayDate(validDates[validDates.length - 1])} (${comp.samples.length} muestras)`
      : `Excel: ${comp.samples.length} muestras (sin fechas válidas)`;
  }

  if (fromSel && toSel) {
    const curFrom = ($('oilDateFrom') && $('oilDateFrom').value) || '';
    const curTo = ($('oilDateTo') && $('oilDateTo').value) || '';

    fromSel.innerHTML = '<option value="">Inicio</option>' + validDates
      .map((d) => `<option value="${d}">${formatDisplayDate(d)}</option>`)
      .join('');
    toSel.innerHTML = '<option value="">Fin</option>' + validDates
      .slice()
      .reverse()
      .map((d) => `<option value="${d}">${formatDisplayDate(d)}</option>`)
      .join('');

    fromSel.value = validDates.includes(curFrom) ? curFrom : '';
    toSel.value = validDates.includes(curTo) ? curTo : '';
  }
}

function renderExactDatesChips(comp) {
  const list = $('oilExactDatesList');
  if (!list || !comp || !Array.isArray(comp.samples)) return;
  list.innerHTML = '';

  // Mostrar de la más reciente a la más antigua para elegir rápido
  for (let i = comp.samples.length - 1; i >= 0; i--) {
    const s = comp.samples[i];
    const active = selectedExactIndices.has(i);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.sampleIdx = String(i);
    btn.className = active
      ? 'px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-600 text-white border border-blue-600 transition'
      : 'px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 hover:bg-blue-50 transition';
    btn.textContent = `${formatDisplayDate(s.fecha)}${s.muestraNro ? ` #${s.muestraNro}` : ''}`;
    btn.addEventListener('click', () => {
      if (selectedExactIndices.has(i)) {
        selectedExactIndices.delete(i);
      } else {
        selectedExactIndices.add(i);
      }
      activeSampleIdx = -1;
      refreshSelectors();
    });
    list.appendChild(btn);
  }
}

function applyWindowPreset(comp) {
  const preset = $('oilWindowPreset') ? $('oilWindowPreset').value : '6m';
  const latest = getLatestSampleDate(comp);

  const rangeBox = $('oilRangeControls');
  const exactBox = $('oilExactDatesBox');
  if (rangeBox) rangeBox.classList.toggle('hidden', preset === 'exact');
  if (exactBox) exactBox.classList.toggle('hidden', preset !== 'exact');

  if (preset === 'exact') {
    if (comp && Array.isArray(comp.samples) && comp.samples.length && selectedExactIndices.size === 0) {
      // Por defecto marcar las últimas 5 muestras al entrar a modo fechas exactas
      const start = Math.max(0, comp.samples.length - 5);
      for (let i = start; i < comp.samples.length; i++) selectedExactIndices.add(i);
    }
    populateExcelDateControls(comp);
    renderExactDatesChips(comp);
    return;
  }

  if (preset === 'custom') {
    populateExcelDateControls(comp);
    return;
  }

  if (preset === '2026') {
    if ($('oilDateFrom')) $('oilDateFrom').value = '2026-01-01';
    if ($('oilDateTo')) $('oilDateTo').value = '2026-12-31';
    populateExcelDateControls(comp);
    return;
  }

  if (!latest || preset === 'all') {
    if ($('oilDateFrom')) $('oilDateFrom').value = '';
    if ($('oilDateTo')) $('oilDateTo').value = '';
    populateExcelDateControls(comp);
    return;
  }

  const months = preset === '6m' ? 6 : (preset === '12m' ? 12 : 24);
  if ($('oilDateFrom')) $('oilDateFrom').value = subtractMonthsYmd(latest, months);
  if ($('oilDateTo')) $('oilDateTo').value = latest;
  populateExcelDateControls(comp);
}

function getFilteredSampleIndices(comp) {
  if (!comp || !Array.isArray(comp.samples) || !comp.samples.length) return [];
  const preset = $('oilWindowPreset') ? $('oilWindowPreset').value : '6m';

  if (preset === 'exact') {
    const exact = Array.from(selectedExactIndices)
      .filter((idx) => idx >= 0 && idx < comp.samples.length)
      .sort((a, b) => a - b);
    return exact.length ? exact : [comp.samples.length - 1];
  }

  const from = ($('oilDateFrom') && $('oilDateFrom').value) || '';
  const to = ($('oilDateTo') && $('oilDateTo').value) || '';

  const indices = [];
  comp.samples.forEach((s, idx) => {
    const f = s && s.fecha ? s.fecha : '';
    const isIso = /^\d{4}-\d{2}-\d{2}$/.test(f);
    if ((from || to) && !isIso) return;
    if (from && f < from) return;
    if (to && f > to) return;
    indices.push(idx);
  });

  // Si el rango quedó vacío (ej. componente sin muestras en últimos 6m), mostrar al menos la última muestra
  if (!indices.length) return [comp.samples.length - 1];
  return indices;
}

function findPrevValidValue(comp, sampleIdx, varKey) {
  if (!comp || !Array.isArray(comp.samples)) return { val: null, fecha: '' };
  const cur = comp.samples[sampleIdx];
  if (cur && cur.esLineaBase) return { val: null, fecha: '' };

  const preset = $('oilWindowPreset') ? $('oilWindowPreset').value : '6m';
  if (preset === 'exact') {
    const filtered = getFilteredSampleIndices(comp);
    const pos = filtered.indexOf(sampleIdx);
    for (let k = pos - 1; k >= 0; k--) {
      const s = comp.samples[filtered[k]];
      const v = s && s.values ? s.values[varKey] : null;
      if (parseNum(v) !== null) {
        return { val: parseNum(v), fecha: s.fecha || '' };
      }
      if (s && s.esLineaBase) break;
    }
    return { val: null, fecha: '' };
  }

  const from = ($('oilDateFrom') && $('oilDateFrom').value) || '';
  for (let i = sampleIdx - 1; i >= 0; i--) {
    const s = comp.samples[i];
    if (from && s && s.fecha && s.fecha < from) break;
    const v = s && s.values ? s.values[varKey] : null;
    if (parseNum(v) !== null) {
      return { val: parseNum(v), fecha: s.fecha || '' };
    }
    if (s && s.esLineaBase) break;
  }
  return { val: null, fecha: '' };
}

function deltaBadge(curRaw, prevObj) {
  const c = parseNum(curRaw);
  const p = prevObj ? prevObj.val : null;
  if (c === null || p === null) return '<span class="text-slate-400 text-[10px]">—</span>';
  const diff = Math.round((c - p) * 100) / 100;
  if (diff === 0) return `<span class="text-slate-400 text-[10px]" title="Igual a ${p} (${prevObj.fecha})">▬ 0</span>`;
  const pct = p !== 0 ? Math.round(((c - p) / Math.abs(p)) * 100) : null;
  const pctStr = pct !== null ? ` (${pct > 0 ? '+' : ''}${pct}%)` : '';
  if (diff > 0) {
    const strong = (pct !== null && pct >= 25) || diff >= 10;
    return `<span class="${strong ? 'text-rose-600 font-bold' : 'text-amber-600 font-semibold'} text-[10px]" title="Subió desde ${p} (${prevObj.fecha})">▲ +${diff}${pctStr}</span>`;
  }
  return `<span class="text-emerald-600 font-semibold text-[10px]" title="Bajó desde ${p} (${prevObj.fecha})">▼ ${diff}${pctStr}</span>`;
}

// ============================================================================
// Parser del Excel Histórico de Análisis de Aceite (Multi-hoja horizontal)
// ============================================================================
function parseOilSheet(ws, sheetName) {
  const grid = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
  if (!grid.length) return null;

  const meta = {
    empresa: '',
    area: '',
    tagEquipo: '',
    idComponente: '',
    tagComponente: '',
    idMuestra: '',
    litros: '',
    lubricante: ''
  };

  // Extraer metadatos de las primeras 10 filas
  for (let r = 0; r < Math.min(10, grid.length); r++) {
    const row = grid[r] || [];
    for (let c = 0; c < Math.min(10, row.length); c++) {
      const cell = String(row[c] ?? '').trim();
      if (!cell) continue;
      const nextVal = () => {
        for (let k = c + 1; k <= c + 3; k++) {
          const v = String(row[k] ?? '').trim();
          if (v) return v;
        }
        return '';
      };
      if (/^EMPRESA\s*-\s*FAENA/i.test(cell)) meta.empresa = nextVal();
      else if (/^IDENTIFICACI[OÓ]N\s+AREA/i.test(cell)) meta.area = nextVal();
      else if (/^TAG\s+EQUIPO/i.test(cell)) meta.tagEquipo = nextVal();
      else if (/^ID\s+COMPONENTE/i.test(cell)) meta.idComponente = nextVal();
      else if (/^TAG\s+COMPONENTE/i.test(cell)) meta.tagComponente = nextVal();
      else if (/^IDENTIFICACI[OÓ]N\s+MUESTRA/i.test(cell)) meta.idMuestra = nextVal();
      else if (/^LITROS\s+DE\s+ACEITE/i.test(cell)) meta.litros = nextVal();
      else if (/^ID\s+DEL\s+LUBRICANTE/i.test(cell)) meta.lubricante = nextVal();
    }
  }

  // Ubicar fila y columna de FECHA MUESTRA (buscar filas 0..35 y cols 0..2)
  let fechaRowIdx = -1;
  let labelColIdx = 0;
  for (let r = 0; r < Math.min(35, grid.length); r++) {
    const row = grid[r] || [];
    for (let c = 0; c <= 2; c++) {
      const a = String(row[c] ?? '').trim();
      if (/^FECHA\s*(DE\s+)?MUESTRA$/i.test(a)) {
        fechaRowIdx = r;
        labelColIdx = c;
        break;
      }
    }
    if (fechaRowIdx >= 0) break;
  }
  if (fechaRowIdx < 0) return null;

  // Encontrar columnas de muestras dinámicamente (desde labelColIdx + 1 en adelante)
  // Solo aceptar columnas cuya cabecera sea una fecha válida (YYYY-MM-DD) para evitar columnas de texto/notas
  const fechaRow = grid[fechaRowIdx] || [];
  const sampleCols = [];
  for (let c = labelColIdx + 1; c < fechaRow.length; c++) {
    const rawF = fechaRow[c];
    if (rawF === '' || rawF === null || rawF === undefined) continue;
    const rawStr = String(rawF).trim();
    if (/^(l[ií]mites|l\.\s*base|unidad(es)?|observaci[oó]n|comentarios?|promedio)$/i.test(rawStr)) continue;
    const normF = normalizeExcelDate(rawF);
    if (/^\d{4}-\d{2}-\d{2}$/.test(normF)) {
      sampleCols.push({ colIdx: c, fecha: normF, fechaRaw: rawStr });
    }
  }
  if (!sampleCols.length) return null;

  // Buscar filas de cabecera de muestra (Muestra N°, Horas, Aviso SAP, Condición)
  const metaRows = {};
  for (let r = fechaRowIdx + 1; r < Math.min(fechaRowIdx + 10, grid.length); r++) {
    const a = String((grid[r] && grid[r][labelColIdx]) ?? '').trim().toUpperCase();
    if (/MUESTRA\s*N|N[ª°]\s*(DE\s+)?MUESTRA/i.test(a)) metaRows.muestraNro = r;
    else if (/HORAS\s+(DEL\s+)?ACEITE/i.test(a)) metaRows.horasAceite = r;
    else if (/HORAS\s+(DEL\s+)?COMPONENTE/i.test(a)) metaRows.horasComp = r;
    else if (/HORAS\s+(DEL\s+)?EQUIPO/i.test(a)) metaRows.horasEquipo = r;
    else if (/AVISO\s+SAP/i.test(a)) metaRows.avisoSap = r;
    else if (/CONDICI[OÓ]N/i.test(a)) metaRows.condicion = r;
  }

  // Recorrer filas de variables (desde fechaRowIdx + 1 hasta el final)
  // Soporta celdas combinadas verticalmente donde colA viene vacía pero colB trae el sub-rango (ej. partículas 6-14, >100, ISO)
  const variables = [];
  let currentGroup = 'General';
  let lastVarName = '';
  let limitColIdx = labelColIdx + 1;
  let baseColIdx = labelColIdx + 2;
  const firstSampleCol = sampleCols[0].colIdx;

  for (let r = fechaRowIdx + 1; r < grid.length; r++) {
    const row = grid[r] || [];
    const colA = String(row[labelColIdx] ?? '').trim();

    // Detectar cabecera de grupo buscando "Límites" o "L. Base" entre labelColIdx+1 y firstSampleCol-1
    let foundLimitCol = -1;
    let foundBaseCol = -1;
    for (let c = labelColIdx + 1; c < firstSampleCol; c++) {
      const txt = String(row[c] ?? '').trim();
      if (/^l[ií]mites$/i.test(txt)) foundLimitCol = c;
      else if (/^l\.\s*base$/i.test(txt)) foundBaseCol = c;
    }
    if (colA && (foundLimitCol >= 0 || foundBaseCol >= 0)) {
      currentGroup = colA;
      lastVarName = '';
      if (foundLimitCol >= 0) limitColIdx = foundLimitCol;
      if (foundBaseCol >= 0) baseColIdx = foundBaseCol;
      continue;
    }

    const colB = formatExcelCellValue(row[limitColIdx]);
    const colC = baseColIdx < firstSampleCol ? formatExcelCellValue(row[baseColIdx]) : '';

    if (!colA && !colB) continue;
    if (colA && /^(MUESTRA\s*N|N[ª°]\s*(DE\s+)?MUESTRA|HORAS\s+(DEL\s+)?|N[ª°]\s+DE\s+AVISO|AVISO\s+SAP|CONDICI[OÓ]N\s+DEL)/i.test(colA)) continue;

    // Si colA está vacía (celda combinada), verificar si la fila tiene datos en las columnas de muestra
    if (!colA && colB) {
      const hasAnyData = sampleCols.some((sc) => {
        const val = row[sc.colIdx];
        return val !== '' && val !== null && val !== undefined;
      });
      if (!hasAnyData) continue;
    }

    const varName = colA || lastVarName || currentGroup;
    if (colA) lastVarName = colA;

    // Es una variable de análisis
    const isParticleRange = !colA || /\d+\s*-\s*\d+|>\s*\d+/i.test(colB);
    const key = `v${variables.length}`;
    variables.push({
      key,
      group: currentGroup,
      name: varName,
      sublabel: isParticleRange ? colB : '',
      limit: isParticleRange ? '' : colB,
      base: colC,
      rowIdx: r
    });
  }

  // Construir array de muestras y ordenar cronológicamente
  const samples = sampleCols.map((sc, idx) => {
    const getMeta = (rIdx) => (rIdx !== undefined && grid[rIdx] ? formatExcelCellValue(grid[rIdx][sc.colIdx]) : '');
    const values = {};
    variables.forEach((v) => {
      const raw = grid[v.rowIdx] ? grid[v.rowIdx][sc.colIdx] : '';
      values[v.key] = formatExcelCellValue(raw);
    });
    return {
      _origIdx: idx,
      id: `S-${idx}-${sc.fecha || 'NA'}`,
      fecha: sc.fecha,
      fechaRaw: sc.fechaRaw,
      muestraNro: getMeta(metaRows.muestraNro),
      horasAceite: getMeta(metaRows.horasAceite),
      horasComp: getMeta(metaRows.horasComp),
      horasEquipo: getMeta(metaRows.horasEquipo),
      avisoSap: getMeta(metaRows.avisoSap),
      condicion: getMeta(metaRows.condicion),
      values
    };
  });

  samples.sort((a, b) => {
    const aIso = /^\d{4}-\d{2}-\d{2}$/.test(a.fecha);
    const bIso = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha);
    if (aIso && bIso && a.fecha !== b.fecha) return a.fecha < b.fecha ? -1 : 1;
    if (aIso && !bIso) return -1;
    if (!aIso && bIso) return 1;
    return a._origIdx - b._origIdx;
  });
  samples.forEach((s) => { delete s._origIdx; });

  // Extraer MH del TAG componente, nombre de hoja o ID muestra
  let mh = '';
  const candidates = [meta.tagComponente, sheetName, meta.idMuestra, meta.idComponente];
  for (const cand of candidates) {
    const s = String(cand || '').toUpperCase();
    const mMh = s.match(/MH\d{3,6}[A-Z]?/);
    if (mMh) { mh = mMh[0]; break; }
    const mNum = s.match(/\b(\d{4,6})\b/);
    if (mNum) { mh = `MH${mNum[1]}`; break; }
  }

  const cleanCompId = String(meta.idMuestra || sheetName || 'COMP').replace(/[.#$\[\]\/]/g, '-');
  return {
    id: cleanCompId,
    mh,
    sheetName,
    label: `${meta.idMuestra || sheetName} — ${meta.idComponente || 'Componente'}`,
    meta,
    variables: variables.map(({ key, group, name, sublabel, limit, base }) => ({ key, group, name, sublabel, limit, base })),
    samples,
    updatedAt: Date.now()
  };
}

// ============================================================================
// Diagnóstico Automático Tribología (Flexible + Análisis y Recomendación)
// ============================================================================
function buildTribologyReport(comp, sampleIdx) {
  const sample = comp.samples[sampleIdx];
  let critCount = 0;
  let warnCount = 0;
  const findings = [];

  const wearAlerts = [];
  const particleAlerts = [];
  const contamAlerts = [];
  const isoAlerts = [];
  const ferroAlerts = [];
  const risingTrends = [];
  const drasticJumps = [];

  const filtered = getFilteredSampleIndices(comp);
  const posInWindow = filtered.indexOf(sampleIdx);
  const recentWindow = posInWindow >= 0 ? filtered.slice(Math.max(0, posInWindow - 3), posInWindow + 1) : [sampleIdx];

  let primaryCritCount = 0;
  comp.variables.forEach((v) => {
    const raw = sample.values[v.key];
    const n = parseNum(raw);
    if (n === null) return;

    const ev = evalVariable(v, raw);
    const prev = findPrevValidValue(comp, sampleIdx, v.key);
    const fullName = v.sublabel ? `${v.name} (${v.sublabel})` : v.name;
    const lim = getVarLimit(v);
    const gNorm = normKey(v.group);
    const nNorm = normKey(v.name);

    // Evaluar tendencia sostenida en las últimas muestras de la ventana
    const seqVals = recentWindow
      .map((i) => parseNum(comp.samples[i] && comp.samples[i].values ? comp.samples[i].values[v.key] : null))
      .filter((x) => x !== null);
    const isSteadyRise = seqVals.length >= 3
      && seqVals[seqVals.length - 1] > seqVals[0]
      && seqVals.every((val, idx) => idx === 0 || val >= seqVals[idx - 1])
      && !/aditivos/i.test(gNorm);

    if (ev.level === 3) {
      critCount++;
      if (/desgaste|agua/i.test(`${gNorm} ${nNorm}`) && !/part|iso|ferrocheck/i.test(`${gNorm} ${nNorm}`)) {
        primaryCritCount++;
      }
      findings.push(`<strong class="text-rose-700">[SOBRE LÍMITE] ${escapeHtml(fullName)}:</strong> ${n}${lim ? ` (Límite: ${lim.crit})` : ''}${prev.val !== null ? ` · Anterior: ${prev.val}` : ''}.`);
    } else if (ev.level === 2) {
      warnCount++;
      findings.push(`<strong class="text-amber-700">[SEGUIMIENTO] ${escapeHtml(fullName)}:</strong> ${n}${lim ? ` (Límite: ${lim.crit})` : ''}${prev.val !== null ? ` · Anterior: ${prev.val}` : ''}.`);
    } else if (prev.val !== null && prev.val > 0 && n > prev.val) {
      const pct = Math.round(((n - prev.val) / prev.val) * 100);
      if (pct >= 50 && n >= 10 && !/aditivos/i.test(gNorm)) {
        findings.push(`<strong class="text-blue-700">[ALZA +${pct}%] ${escapeHtml(fullName)}:</strong> subió de ${prev.val} a ${n} respecto a ${formatDisplayDate(prev.fecha)}.`);
      }
    }

    if (ev.level >= 2 || isSteadyRise) {
      const labelVal = `${fullName}: ${n}${prev.val !== null ? ` (ant. ${prev.val})` : ''}`;
      if (/ferrocheck/i.test(nNorm)) ferroAlerts.push(labelVal);
      else if (/iso/i.test(gNorm) || /^>(4|6|14)$/.test(nNorm)) isoAlerts.push(labelVal);
      else if (/part/i.test(gNorm)) particleAlerts.push(labelVal);
      else if (/contaminaci/i.test(gNorm) || /agua|silicio|sodio|potasio/i.test(nNorm)) contamAlerts.push(labelVal);
      else if (/desgaste/i.test(gNorm)) wearAlerts.push(labelVal);

      if (isSteadyRise && n >= 10) {
        risingTrends.push(`${fullName} (${seqVals.join(' → ')})`);
      }
    }

    // Detectar salto brusco aislado de una muestra a otra (posible mala muestra o contaminación externa en planta de fierro)
    if (!/aditivos/i.test(gNorm) && prev.val !== null) {
      const isJump = (prev.val > 0 && n >= prev.val * 3 && (n - prev.val) >= 15)
        || (prev.val === 0 && n >= 25 && !/part/i.test(gNorm));
      if (isJump && !isSteadyRise) {
        drasticJumps.push(`${fullName} (${prev.val} → ${n})`);
      }
    }
  });

  // Diagnóstico equilibrado (no alarmista): Crítico solo si hay metal de desgaste/agua sobre límite o >= 2 variables críticas simultáneas
  const autoState = (primaryCritCount > 0 || critCount >= 2) ? 'critico' : ((critCount > 0 || warnCount > 0) ? 'alerta' : 'normal');
  const fechaTxt = formatDisplayDate(sample.fecha);
  const compTxt = comp.label || activeCompId;

  // ==========================================================================
  // Motor de Correlación Tribológica (estándar ISO 18436-4 / Noria / Mobil Serv)
  // ==========================================================================
  const getElState = (re) => {
    const v = comp.variables.find((x) => re.test(normKey(x.name)));
    if (!v) return { val: null, prev: null, level: 0, rising: false };
    const raw = sample.values[v.key];
    const val = parseNum(raw);
    const prevObj = findPrevValidValue(comp, sampleIdx, v.key);
    const ev = evalVariable(v, raw);
    const rising = val !== null && prevObj.val !== null && val > prevObj.val && ((val - prevObj.val) >= 3 || (prevObj.val > 0 && (val - prevObj.val) / prevObj.val >= 0.35));
    return { val, prev: prevObj.val, level: ev.level, rising };
  };

  const elFe = getElState(/fierro|\(fe\)/i);
  const elAl = getElState(/aluminio|\(al\)/i);
  const elSi = getElState(/silicio|\(si\)/i);
  const elNa = getElState(/sodio|\(na\)/i);
  const elK = getElState(/potasio|\(k\)/i);
  const elCu = getElState(/cobre|\(cu\)/i);
  const elPb = getElState(/plomo|\(pb\)/i);
  const elSn = getElState(/esta[ñn]o|\(sn\)/i);
  const elAgua = getElState(/agua/i);
  const elFerro = getElState(/ferrocheck/i);

  const isHighOrRising = (el) => el.level >= 2 || el.rising;
  const hasFe = isHighOrRising(elFe);
  const hasAl = isHighOrRising(elAl) || (elAl.val !== null && elAl.val >= 5 && elAl.rising);
  const hasSi = isHighOrRising(elSi);
  const hasNa = isHighOrRising(elNa) || (elNa.val !== null && elNa.val >= 10);
  const hasK = isHighOrRising(elK) || (elK.val !== null && elK.val >= 10);
  const hasAgua = elAgua.level >= 2 || (elAgua.val !== null && elAgua.val >= 200);
  const hasBronze = isHighOrRising(elCu) || isHighOrRising(elPb) || isHighOrRising(elSn);
  const hasPartOrFerro = particleAlerts.length > 0 || elFerro.level >= 2 || ferroAlerts.length > 0;

  const diagCauses = [];
  const diagRecs = [];

  // 1. Correlación Tierra / Polvo Ambiental (Fe + Al + Si) vs Silicio aislado (destape / silicona)
  if (hasSi && (hasAl || hasFe)) {
    diagCauses.push(`El aumento conjunto de Silicio${hasAl ? ', Aluminio' : ''}${hasFe ? ' y Fierro' : ''} indica probable ingreso de tierra/polvo ambiental al sistema, generando desgaste abrasivo.`);
    diagRecs.push('Revisar respiraderos, sellos y tapas de inspección, y programar filtración o cambio de aceite.');
  } else if (hasSi && !hasAl && !hasFe) {
    diagCauses.push('El aumento aislado de Silicio (sin alza de Aluminio ni Fierro) suele corresponder a restos de silicona/sellante tras un destape o intervención, y no necesariamente a ingreso de tierra.');
    diagRecs.push('Mantener seguimiento en el próximo muestreo para confirmar que el Silicio se estabilice o baje.');
  }

  // 2. Correlación Agua / Refrigerante (Na, K, Agua)
  if (hasAgua || (hasNa && hasK)) {
    diagCauses.push('La presencia de Agua y/o alza de Sodio y Potasio sugiere contaminación con agua o refrigerante en el lubricante.');
    diagRecs.push('Revisar sellos, enfriador y drenar agua libre; evaluar cambio de aceite o deshidratación.');
  } else if (hasNa) {
    diagCauses.push('El aumento de Sodio indica posible ingreso de humedad o contaminación con agua en el sistema.');
    diagRecs.push('Verificar estanqueidad, respiraderos y confirmar presencia de humedad en el próximo muestreo.');
  }

  // 3. Correlación Desgaste Ferroso (solo Fe o Fe + partículas/Ferrocheck)
  if (hasFe && !hasSi) {
    if (hasPartOrFerro) {
      diagCauses.push('El alza de Fierro acompañada de partículas de desgaste/Ferrocheck sugiere desgaste mecánico activo en engranajes o rodamientos.');
      diagRecs.push('Evaluar cambio de aceite o filtración, cruzar con vibraciones/temperatura y revisar tapón magnético en la próxima mantención.');
    } else {
      diagCauses.push('El aumento aislado de Fierro sugiere un inicio de desgaste mecánico en componentes ferrosos (engranajes o rodamientos).');
      diagRecs.push('Mantener seguimiento en el próximo muestreo y complementar con mediciones de vibración y temperatura.');
    }
  }

  // 4. Correlación Bronce / Cojinetes (Cu, Pb, Sn)
  if (hasBronze) {
    diagCauses.push('El alza de Cobre/Plomo/Estaño apunta a desgaste en elementos de bronce o metales blandos (jaulas, bujes o coronas).');
    diagRecs.push('Revisar temperatura de operación y confirmar evolución en el próximo muestreo.');
  }

  // 5. Limpieza ISO sin metales altos
  if (isoAlerts.length && !hasFe && !hasSi && !hasBronze) {
    diagCauses.push('El código de limpieza ISO 4406 está fuera de objetivo, aunque todavía sin reflejarse en un desgaste metálico alto.');
    diagRecs.push('Programar filtración / diálisis del aceite para recuperar la limpieza y evitar desgaste futuro.');
  }

  // 6. Salto drástico de una muestra a otra (posible mala muestra o contaminación externa)
  if (drasticJumps.length) {
    diagCauses.push(`Se detectó un salto brusco en ${drasticJumps.slice(0, 3).join(', ')} respecto a la muestra anterior, lo que podría deberse a una mala toma de muestra o contaminación externa propia del entorno de planta de fierro.`);
    diagRecs.unshift('Se recomienda tomar una contramuestra antes de intervenir el equipo para confirmar si la variación es real o corresponde a contaminación externa en el muestreo.');
  }

  let analysisText = '';
  let recommendationText = '';

  if (diagCauses.length) {
    analysisText = `Muestra del ${fechaTxt}: ${diagCauses.join(' ')}${risingTrends.length ? ` (Tendencia al alza: ${risingTrends.slice(0, 2).join('; ')}).` : ''}`;
    recommendationText = Array.from(new Set(diagRecs)).join(' ');
    if (autoState === 'critico' && !/cambio de aceite/i.test(recommendationText)) {
      recommendationText += ' Por superar parámetros establecidos, evaluar cambio de aceite y generar aviso SAP.';
    }
  } else if (autoState === 'critico') {
    analysisText = `En la muestra del ${fechaTxt} hay valores por sobre sus parámetros establecidos.`;
    recommendationText = 'Se recomienda realizar cambio de aceite o filtración y revisar el componente en la próxima mantención programada.';
  } else if (autoState === 'alerta') {
    analysisText = `En la muestra del ${fechaTxt} aumentaron algunos valores, pero el equipo aún se mantiene en un rango aceptable de operación.`;
    recommendationText = 'Mantener seguimiento en el próximo muestreo para verificar si los valores se estabilizan.';
  } else {
    analysisText = `En la muestra del ${fechaTxt} todos los valores del análisis de aceite se mantienen estables y dentro de parámetros normales.`;
    recommendationText = 'Continuar con el programa normal de muestreo; no se requieren acciones adicionales.';
  }

  return {
    autoState,
    critCount,
    warnCount,
    findings,
    analysisText,
    recommendationText
  };
}

function renderDiagnosis(comp, sampleIdx, forceRegen = false) {
  const banner = $('oilVerdictBanner');
  const title = $('oilVerdictTitle');
  const sub = $('oilVerdictSub');
  const badge = $('oilVerdictBadge');
  const fBox = $('oilFindingsBox');
  const fList = $('oilFindingsList');
  const modeSel = $('oilDiagMode');
  const tipoAvisoSel = $('oilTipoAviso');
  const analysisEl = $('oilDiagAnalysis');
  const recEl = $('oilDiagRecommendation');

  if (!comp || sampleIdx < 0 || !comp.samples[sampleIdx]) {
    if (fBox) fBox.classList.add('hidden');
    if (analysisEl) analysisEl.value = '';
    if (recEl) recEl.value = '';
    return;
  }

  const sample = comp.samples[sampleIdx];
  const rep = buildTribologyReport(comp, sampleIdx);

  const mode = sample.diagOverride || 'auto';
  if (modeSel) modeSel.value = mode;
  const tipoAviso = sample.tipoAviso || 'auto';
  if (tipoAvisoSel) tipoAvisoSel.value = tipoAviso;

  const effectiveState = mode === 'auto' ? rep.autoState : mode;
  const defaultAviso = effectiveState === 'critico' ? 'AVISO A2' : (effectiveState === 'alerta' ? 'AVISO A1' : 'SIN AVISO');
  const effectiveAviso = tipoAviso === 'auto' ? defaultAviso : tipoAviso;

  if (effectiveState === 'critico') {
    banner.className = 'rounded-xl border border-rose-300 bg-rose-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-rose-900 mt-0.5';
    title.textContent = `CONDICIÓN CRÍTICA — ${comp.label}`;
    sub.className = 'text-xs text-rose-700 mt-0.5';
    sub.textContent = mode === 'auto'
      ? `${rep.critCount} variable(s) sobre límite${rep.warnCount ? ` y ${rep.warnCount} en seguimiento` : ''}. Revisar análisis y recomendación.`
      : 'Condición ajustada manualmente por el analista.';
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-rose-600 text-white';
    badge.textContent = `CRÍTICO · ${effectiveAviso}`;
  } else if (effectiveState === 'alerta') {
    banner.className = 'rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-amber-900 mt-0.5';
    title.textContent = `SEGUIMIENTO / ALERTA — ${comp.label}`;
    sub.className = 'text-xs text-amber-800 mt-0.5';
    sub.textContent = mode === 'auto'
      ? `${rep.warnCount + rep.critCount} variable(s) a observar. Revisar análisis y recomendación.`
      : 'Condición ajustada manualmente por el analista.';
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-amber-500 text-slate-950';
    badge.textContent = `SEGUIMIENTO · ${effectiveAviso}`;
  } else {
    banner.className = 'rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-emerald-900 mt-0.5';
    title.textContent = `CONDICIÓN NORMAL — ${comp.label}`;
    sub.className = 'text-xs text-emerald-700 mt-0.5';
    sub.textContent = mode === 'auto'
      ? 'Variables dentro de los límites establecidos. Continuar monitoreo según programa.'
      : 'Condición ajustada manualmente por el analista.';
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-emerald-600 text-white';
    badge.textContent = effectiveAviso === 'SIN AVISO' ? 'NORMAL' : `NORMAL · ${effectiveAviso}`;
  }

  if (rep.findings.length) {
    fList.innerHTML = rep.findings.slice(0, 10).map((f) => `<li>${f}</li>`).join('');
    fBox.classList.remove('hidden');
  } else {
    fBox.classList.add('hidden');
  }

  if (analysisEl) {
    analysisEl.value = (!forceRegen && sample.diagAnalysis) ? sample.diagAnalysis : rep.analysisText;
  }
  if (recEl) {
    recEl.value = (!forceRegen && sample.diagRecommendation) ? sample.diagRecommendation : rep.recommendationText;
  }
}

// ============================================================================
// Renderizado de Tablas por Grupo (Desgaste, Contaminación, Aditivos, etc.)
// ============================================================================
function renderVariableTables() {
  const container = $('oilGroupsContainer');
  const comp = componentsMap[activeCompId];
  if (!container || !comp || activeSampleIdx < 0) return;

  const sample = comp.samples[activeSampleIdx];
  container.innerHTML = '';

  // Agrupar variables manteniendo el orden exacto del Excel
  const groups = [];
  const groupMap = {};
  comp.variables.forEach((v) => {
    if (!groupMap[v.group]) {
      groupMap[v.group] = { name: v.group, vars: [] };
      groups.push(groupMap[v.group]);
    }
    groupMap[v.group].vars.push(v);
  });

  groups.forEach((grp) => {
    const iconEntry = Object.entries(GROUP_ICONS).find(([k]) => grp.name.toLowerCase().includes(k));
    const iconCls = iconEntry ? `${iconEntry[1].icon} ${iconEntry[1].color}` : 'fa-table text-slate-600';

    const sec = document.createElement('section');
    sec.className = 'bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-2.5';

    const rowsHtml = grp.vars.map((v) => {
      const curRaw = sample.values[v.key] ?? '';
      const prev = findPrevValidValue(comp, activeSampleIdx, v.key);
      const ev = evalVariable(v, curRaw);
      const lim = getVarLimit(v);
      const limText = v.limit ? v.limit : (lim ? `${lim.crit} (ref)` : '—');

      return `
        <tr class="hover:bg-slate-50/80">
          <td class="py-1.5 px-2.5 font-semibold text-slate-800">
            ${escapeHtml(v.name)}
            ${v.sublabel ? `<span class="ml-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">${escapeHtml(v.sublabel)}</span>` : ''}
          </td>
          <td class="py-1.5 px-2 text-center text-slate-500 text-[11px]">${escapeHtml(limText)}</td>
          <td class="py-1.5 px-2 text-center text-slate-500 text-[11px]">
            ${prev.val !== null ? `<div>${prev.val}</div>${prev.fecha ? `<div class="text-[9px] text-slate-400">${escapeHtml(formatDisplayDate(prev.fecha))}</div>` : ''}` : '—'}
          </td>
          <td class="py-1.5 px-2 text-center">
            <input data-vkey="${escapeHtml(v.key)}" value="${escapeHtml(curRaw)}" placeholder="—"
              class="val-input rounded-lg bg-white border border-slate-300 px-1.5 py-1 text-xs text-slate-900 focus:outline-none focus:border-blue-500 ${ev.cls}" />
          </td>
          <td class="py-1.5 px-2 text-center whitespace-nowrap">${deltaBadge(curRaw, prev)}</td>
          <td class="py-1.5 px-2 text-center">
            <span class="inline-block px-2 py-0.5 rounded-full text-[10px] border ${ev.cls || 'border-slate-200 text-slate-500 bg-slate-50'}">${ev.state}</span>
          </td>
        </tr>
      `;
    }).join('');

    const filteredIdx = getFilteredSampleIndices(comp);
    const posFiltered = filteredIdx.indexOf(activeSampleIdx);
    const prevSampleRef = posFiltered > 0 ? comp.samples[filteredIdx[posFiltered - 1]] : (activeSampleIdx > 0 ? comp.samples[activeSampleIdx - 1] : null);
    const prevHeaderLabel = prevSampleRef && prevSampleRef.fecha
      ? `Anterior (${formatDisplayDate(prevSampleRef.fecha)}${prevSampleRef.muestraNro ? ` · #${prevSampleRef.muestraNro}` : ''})`
      : 'Muestra Anterior';
    const curHeaderLabel = `Actual (${formatDisplayDate(sample.fecha)}${sample.muestraNro ? ` · #${sample.muestraNro}` : ''})`;
    sec.innerHTML = `
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-extrabold text-slate-900">
          <i class="fa-solid ${iconCls} mr-1.5"></i>${escapeHtml(grp.name)}
        </h2>
        <span class="text-[11px] text-slate-400 font-semibold">${grp.vars.length} variables</span>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-xs text-left border-collapse" data-no-auto-paginate="true">
          <thead>
            <tr class="border-b border-slate-200 text-[11px] font-bold text-slate-600 bg-slate-50">
              <th class="py-2 px-2.5">Variable</th>
              <th class="py-2 px-2 text-center">Límite</th>
              <th class="py-2 px-2 text-center">${escapeHtml(prevHeaderLabel)}</th>
              <th class="py-2 px-2 text-center">${escapeHtml(curHeaderLabel)}</th>
              <th class="py-2 px-2 text-center">Variación (▲ / ▼)</th>
              <th class="py-2 px-2 text-center">Estado</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200">${rowsHtml}</tbody>
        </table>
      </div>
    `;
    container.appendChild(sec);
  });

  container.querySelectorAll('input[data-vkey]').forEach((inp) => {
    inp.addEventListener('change', () => {
      sample.values[inp.dataset.vkey] = inp.value.trim();
      renderVariableTables();
      renderDiagnosis(comp, activeSampleIdx);
      renderChart();
    });
  });
}

// ============================================================================
// Gráfico de Tendencia Histórica
// ============================================================================
function populateChartSelector(comp) {
  const sel = $('oilChartVar');
  if (!sel || !comp) return;
  const prev = sel.value;
  sel.innerHTML = '';

  const autoOpt = document.createElement('option');
  autoOpt.value = '__changed__';
  autoOpt.textContent = '★ Variables con cambios vs. muestra anterior (Multi-línea)';
  sel.appendChild(autoOpt);

  comp.variables.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.key;
    opt.textContent = v.sublabel ? `${v.group} — ${v.name} (${v.sublabel})` : `${v.group} — ${v.name}`;
    sel.appendChild(opt);
  });
  if (prev && Array.from(sel.options).some((o) => o.value === prev)) {
    sel.value = prev;
  } else {
    sel.value = '__changed__';
  }
}

const EVENT_TYPES = {
  cambio_aceite: { label: 'Cambio de Aceite', tag: 'ACEITE', cls: 'bg-amber-50 border-amber-300 text-amber-900', icon: 'fa-oil-can text-amber-600' },
  cambio_reductor: { label: 'Cambio de Reductor', tag: 'REDUCTOR', cls: 'bg-rose-50 border-rose-300 text-rose-900', icon: 'fa-gears text-rose-600' },
  filtracion: { label: 'Filtración / Diálisis', tag: 'FILTRACIÓN', cls: 'bg-sky-50 border-sky-300 text-sky-900', icon: 'fa-filter text-sky-600' }
};

function renderComponentEvents(comp) {
  const list = $('oilEventsList');
  const countEl = $('oilEventsCount');
  if (!list) return;
  if (!comp) {
    list.innerHTML = '<span>Sin eventos registrados para este componente.</span>';
    if (countEl) countEl.textContent = '0 eventos';
    return;
  }
  const eventos = Array.isArray(comp.eventos) ? comp.eventos.slice().sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '')) : [];
  if (countEl) countEl.textContent = `${eventos.length} evento(s)`;
  if (!eventos.length) {
    list.innerHTML = '<span>Sin eventos registrados para este componente.</span>';
    return;
  }

  list.innerHTML = '';
  eventos.forEach((ev) => {
    const meta = EVENT_TYPES[ev.tipo] || EVENT_TYPES.cambio_aceite;
    const chip = document.createElement('div');
    chip.className = `inline-flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-xl border text-[11px] ${meta.cls}`;
    chip.innerHTML = `
      <i class="fa-solid ${meta.icon}"></i>
      <span class="font-extrabold">${escapeHtml(meta.label)}</span>
      <span class="font-mono font-bold">${escapeHtml(formatDisplayDate(ev.fecha))}</span>
      ${ev.nota ? `<span class="opacity-80">· ${escapeHtml(ev.nota)}</span>` : ''}
      <button type="button" data-ev-graph="${escapeHtml(ev.fecha)}" class="ml-1 px-1.5 py-0.5 rounded bg-white/80 hover:bg-white text-blue-700 font-bold text-[10px] border border-blue-200 transition" title="Graficar tendencia desde esta fecha">
        <i class="fa-solid fa-chart-line mr-0.5"></i>Graficar desde aquí
      </button>
      <button type="button" data-ev-del="${escapeHtml(ev.id)}" data-roles="administrador,analista" class="px-1 text-slate-400 hover:text-rose-600 font-bold" title="Eliminar evento">×</button>
    `;
    list.appendChild(chip);
  });

  list.querySelectorAll('button[data-ev-graph]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if ($('oilChartFrom')) $('oilChartFrom').value = btn.dataset.evGraph || '';
      if ($('oilChartTo')) $('oilChartTo').value = '';
      renderChart();
      notify(`Gráfico filtrado desde ${formatDisplayDate(btn.dataset.evGraph)}.`, 'info');
    });
  });

  list.querySelectorAll('button[data-ev-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.evDel;
      comp.eventos = (comp.eventos || []).filter((e) => e.id !== id);
      renderComponentEvents(comp);
      renderChart();
      notify('Evento eliminado. Recuerda presionar Guardar para persistir en Firebase.', 'info');
    });
  });
}

const CHART_PALETTE = [
  '#ef4444', // rojo (ej. Fe)
  '#06b6d4', // cyan
  '#f59e0b', // ámbar
  '#10b981', // esmeralda
  '#8b5cf6', // violeta
  '#ec4899', // rosa
  '#3b82f6', // azul
  '#f97316'  // naranjo
];

function renderChart() {
  const canvas = $('oilTrendChart');
  const comp = componentsMap[activeCompId];
  if (!canvas || typeof Chart === 'undefined' || !comp) return;

  const vKey = $('oilChartVar').value || '__changed__';
  const chartFrom = ($('oilChartFrom') && $('oilChartFrom').value) || '';
  const chartTo = ($('oilChartTo') && $('oilChartTo').value) || '';
  const rangeLimit = Number($('oilChartRange').value || 0);

  let slice = [];
  if (chartFrom || chartTo) {
    const ranged = comp.samples.filter((s) => {
      const f = s && s.fecha ? s.fecha : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
      if (chartFrom && f < chartFrom) return false;
      if (chartTo && f > chartTo) return false;
      return true;
    });
    slice = rangeLimit > 0 ? ranged.slice(-rangeLimit) : ranged;
  } else if (rangeLimit > 0) {
    const endIdx = activeSampleIdx >= 0 ? activeSampleIdx + 1 : comp.samples.length;
    slice = comp.samples.slice(Math.max(0, endIdx - rangeLimit), endIdx);
  } else {
    const filteredIndices = getFilteredSampleIndices(comp);
    slice = filteredIndices.map((idx) => comp.samples[idx]);
  }

  const eventos = Array.isArray(comp.eventos) ? comp.eventos : [];
  const labels = slice.map((s, idx) => {
    const prevDate = idx > 0 ? (slice[idx - 1].fecha || '') : '';
    const curDate = s.fecha || '';
    const hitEvents = eventos.filter((ev) => ev.fecha && curDate && ev.fecha <= curDate && (!prevDate || ev.fecha > prevDate));
    const evPrefix = hitEvents.length
      ? `[${hitEvents.map((e) => (EVENT_TYPES[e.tipo] ? EVENT_TYPES[e.tipo].tag : 'EVENTO')).join('+')}] `
      : '';
    return `${evPrefix}${s.esLineaBase ? '[BASE] ' : ''}${formatDisplayDate(s.fecha) || s.muestraNro || '—'}`;
  });

  const cs = getComputedStyle(document.documentElement);
  const cssVar = (name, fb) => cs.getPropertyValue(name).trim() || fb;
  const cAccent = cssVar('--mp-accent', '#06b6d4');
  const cAccentBg = cssVar('--mp-accent-bg', 'rgba(6, 182, 212, 0.14)');
  const cCrit = cssVar('--status-crit', '#ef4444');
  const cMuted = cssVar('--mp-text-muted', '#94a3b8');
  const cGrid = cssVar('--mp-border', 'rgba(255, 255, 255, 0.08)');

  const datasets = [];

  if (vKey === '__changed__') {
    const sample = comp.samples[activeSampleIdx] || slice[slice.length - 1];
    const changed = [];
    if (sample) {
      comp.variables.forEach((v) => {
        const cur = parseNum(sample.values && sample.values[v.key]);
        const prev = findPrevValidValue(comp, activeSampleIdx, v.key);
        if (cur !== null && prev.val !== null && cur !== prev.val) {
          const absDiff = Math.abs(cur - prev.val);
          const pctDiff = prev.val !== 0 ? Math.abs((cur - prev.val) / prev.val) : absDiff;
          // Priorizar desgaste y contaminación por sobre aditivos
          const priority = /desgaste|contaminaci|ferrocheck/i.test(`${v.group} ${v.name}`) ? 2 : (/aditivos/i.test(v.group) ? 0.5 : 1);
          changed.push({ v, diff: Math.round((cur - prev.val) * 100) / 100, score: (absDiff + pctDiff * 10) * priority });
        }
      });
    }
    changed.sort((a, b) => b.score - a.score);
    let selectedVars = changed.slice(0, 6).map((x) => ({ v: x.v, diff: x.diff }));

    // Respaldo si no hubo cambios vs. muestra anterior: graficar primeras 3 variables clave (ej. Fe, Si, Cu)
    if (!selectedVars.length) {
      selectedVars = comp.variables
        .filter((v) => /fierro|silicio|aluminio|cobre/i.test(v.name))
        .slice(0, 4)
        .map((v) => ({ v, diff: 0 }));
    }

    selectedVars.forEach((item, idx) => {
      const color = CHART_PALETTE[idx % CHART_PALETTE.length];
      const baseName = item.v.sublabel ? `${item.v.name} (${item.v.sublabel})` : item.v.name;
      const diffTxt = item.diff > 0 ? ` (▲+${item.diff})` : item.diff < 0 ? ` (▼${item.diff})` : '';
      datasets.push({
        label: `${baseName}${diffTxt}`,
        data: slice.map((s) => parseNum(s.values[item.v.key])),
        borderColor: color,
        backgroundColor: 'transparent',
        tension: 0.25,
        fill: false,
        spanGaps: true,
        pointRadius: 3.5,
        borderWidth: 2
      });
    });
  } else {
    const v = comp.variables.find((x) => x.key === vKey);
    if (!v) return;
    const values = slice.map((s) => parseNum(s.values[v.key]));
    const lim = getVarLimit(v);
    datasets.push({
      label: v.sublabel ? `${v.name} (${v.sublabel})` : v.name,
      data: values,
      borderColor: cAccent,
      backgroundColor: cAccentBg,
      tension: 0.25,
      fill: true,
      spanGaps: true,
      pointRadius: 3.5
    });
    if (lim) {
      datasets.push({
        label: `Límite Crítico (${lim.crit})`,
        data: labels.map(() => lim.crit),
        borderColor: cCrit,
        borderDash: [6, 4],
        pointRadius: 0,
        borderWidth: 1.5
      });
    }
  }

  if (trendChart) trendChart.destroy();
  trendChart = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      devicePixelRatio: Math.max(2, window.devicePixelRatio || 1),
      plugins: { legend: { labels: { color: cMuted, font: { size: 11 } } } },
      scales: {
        x: { ticks: { color: cMuted, font: { size: 10 }, maxRotation: 45 }, grid: { color: cGrid } },
        y: { beginAtZero: true, ticks: { color: cMuted, font: { size: 10 } }, grid: { color: cGrid } }
      }
    }
  });
}

// ============================================================================
// Gestión de Componente / Muestra activa y Firebase
// ============================================================================
function loadActiveSample() {
  const comp = componentsMap[activeCompId];
  if (!comp) return;
  const s = comp.samples[activeSampleIdx];
  if (!s) return;

  $('oilMetaLub').textContent = comp.meta.lubricante || '—';
  $('oilMetaLitros').textContent = comp.meta.litros || '—';
  $('oilMetaArea').textContent = comp.meta.area || '—';
  $('oilMetaTagEq').textContent = comp.meta.tagEquipo || '—';

  $('oilFecha').value = s.fecha || '';
  $('oilMuestraNro').value = s.muestraNro || '';
  $('oilHorasAceite').value = s.horasAceite || '';
  $('oilHorasComp').value = s.horasComp || '';
  $('oilAvisoSap').value = s.avisoSap || '';
  $('oilCondicion').value = s.condicion || '';
  if ($('oilBaselineCheck')) $('oilBaselineCheck').checked = Boolean(s.esLineaBase);

  renderDiagnosis(comp, activeSampleIdx);
  renderVariableTables();
  renderComponentEvents(comp);
  populateChartSelector(comp);
  renderChart();
}

function pickBestComponentId(compsObj) {
  const ids = Object.keys(compsObj || {});
  if (!ids.length) return '';
  let bestId = ids[0];
  let bestDate = getLatestSampleDate(compsObj[bestId]);
  ids.forEach((id) => {
    const d = getLatestSampleDate(compsObj[id]);
    if (d && (!bestDate || d > bestDate)) {
      bestDate = d;
      bestId = id;
    }
  });
  return bestId;
}

function refreshSelectors() {
  const compSel = $('oilCompSelect');
  compSel.innerHTML = '';
  const ids = Object.keys(componentsMap);
  if (!ids.length) {
    compSel.innerHTML = '<option value="">Sin componentes cargados</option>';
    $('oilSampleSelect').innerHTML = '<option value="">Sin muestras</option>';
    return;
  }
  ids.forEach((id) => {
    const opt = document.createElement('option');
    opt.value = id;
    const latestD = getLatestSampleDate(componentsMap[id]);
    const latestTxt = latestD ? ` · últ. ${formatDisplayDate(latestD)}` : '';
    opt.textContent = `${componentsMap[id].label} (${componentsMap[id].samples.length} muestras${latestTxt})`;
    compSel.appendChild(opt);
  });
  if (!activeCompId || !componentsMap[activeCompId]) activeCompId = pickBestComponentId(componentsMap);
  compSel.value = activeCompId;

  // Renderizar pestañas tipo hojas de Excel para cambiar de componente con 1 clic
  const tabsBar = $('oilComponentTabs');
  if (tabsBar) {
    if (ids.length) {
      tabsBar.classList.remove('hidden');
      tabsBar.innerHTML = '';
      ids.forEach((id) => {
        const c = componentsMap[id];
        const isActive = id === activeCompId;
        const latestD = getLatestSampleDate(c);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isActive
          ? 'px-3.5 py-2 rounded-t-xl text-xs font-extrabold bg-white text-blue-700 border border-b-0 border-blue-300 shadow-xs flex items-center gap-2 transition'
          : 'px-3 py-1.5 rounded-t-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200 flex items-center gap-2 transition';
        btn.innerHTML = `
          <i class="fa-solid fa-file-excel ${isActive ? 'text-emerald-600' : 'text-slate-400'}"></i>
          <span>${escapeHtml(c.sheetName || c.id)}</span>
          <span class="px-1.5 py-0.5 rounded-full text-[10px] ${isActive ? 'bg-blue-50 text-blue-700' : 'bg-white/70 text-slate-500'}">${c.samples.length}${latestD ? ` · ${formatDisplayDate(latestD)}` : ''}</span>
        `;
        btn.addEventListener('click', () => {
          if (activeCompId === id) return;
          activeCompId = id;
          activeSampleIdx = -1;
          selectedExactIndices.clear();
          refreshSelectors();
        });
        tabsBar.appendChild(btn);
      });
    } else {
      tabsBar.classList.add('hidden');
      tabsBar.innerHTML = '';
    }
  }

  const comp = componentsMap[activeCompId];
  applyWindowPreset(comp);
  const filteredIndices = getFilteredSampleIndices(comp);
  if ($('oilWindowCount')) {
    $('oilWindowCount').textContent = `${filteredIndices.length} de ${comp.samples.length} muestras`;
  }

  const sampleSel = $('oilSampleSelect');
  sampleSel.innerHTML = '';
  // Mostrar de la más reciente a la más antigua dentro de la ventana seleccionada
  for (let k = filteredIndices.length - 1; k >= 0; k--) {
    const i = filteredIndices[k];
    const s = comp.samples[i];
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = `${s.fecha || 'Sin fecha'} · Muestra #${s.muestraNro || '—'}${s.avisoSap ? ' · SAP ' + s.avisoSap : ''}`;
    sampleSel.appendChild(opt);
  }
  if (!filteredIndices.includes(activeSampleIdx)) {
    activeSampleIdx = filteredIndices[filteredIndices.length - 1];
  }
  sampleSel.value = String(activeSampleIdx);
  loadActiveSample();
}

async function selectEquipo(mh) {
  const clean = String(mh || '').trim().toUpperCase();
  if (!MH_RE.test(clean)) return;
  currentMh = clean;
  $('oilEquipoInput').value = clean;
  $('oilEquipoSuggest').classList.add('hidden');

  try {
    const snap = await get(ref(db, `${NODE_OIL}/${clean}`));
    componentsMap = snap.val() || {};
  } catch (e) {
    componentsMap = {};
  }
  activeCompId = '';
  activeSampleIdx = -1;
  selectedExactIndices.clear();
  refreshSelectors();
}

async function saveCurrentComponent() {
  const inputMh = ($('oilEquipoInput') && $('oilEquipoInput').value || '').trim().toUpperCase();
  if ((!currentMh || !MH_RE.test(currentMh)) && MH_RE.test(inputMh)) {
    currentMh = inputMh;
  }
  const comp = componentsMap[activeCompId];
  if (!currentMh || !MH_RE.test(currentMh) || !comp) {
    notify('Selecciona o escribe un equipo MH válido (ej. MH2705) y un componente primero.', 'warning');
    return;
  }
  const s = comp.samples[activeSampleIdx];
  if (s) {
    s.fecha = $('oilFecha').value || '';
    s.muestraNro = $('oilMuestraNro').value.trim();
    s.horasAceite = $('oilHorasAceite').value.trim();
    s.horasComp = $('oilHorasComp').value.trim();
    s.avisoSap = $('oilAvisoSap').value.trim();
    s.condicion = $('oilCondicion').value.trim();
    s.esLineaBase = Boolean($('oilBaselineCheck') && $('oilBaselineCheck').checked);
    s.diagOverride = $('oilDiagMode') ? $('oilDiagMode').value : 'auto';
    s.tipoAviso = $('oilTipoAviso') ? $('oilTipoAviso').value : 'auto';
    s.diagAnalysis = $('oilDiagAnalysis') ? $('oilDiagAnalysis').value.trim() : '';
    s.diagRecommendation = $('oilDiagRecommendation') ? $('oilDiagRecommendation').value.trim() : '';
  }
  comp.updatedAt = Date.now();
  const cleanPayload = JSON.parse(JSON.stringify(comp));

  const btn = $('oilBtnSave');
  if (btn) btn.disabled = true;
  try {
    await set(ref(db, `${NODE_OIL}/${currentMh}/${comp.id}`), cleanPayload);
    if (window.MonconAudit && window.MonconAudit.log) {
      window.MonconAudit.log('analisis_aceite', 'guardar_muestra', currentMh, `${comp.id} · ${s ? s.fecha : ''}`);
    }
    notify(`Análisis de aceite de ${currentMh} (${comp.id}) guardado en Firebase.`, 'success');
  } catch (err) {
    console.error('Error guardando análisis de aceite:', err);
    const msg = err && err.code === 'PERMISSION_DENIED'
      ? 'Firebase rechazó guardar por permisos. Verifica tu rol o publica firebase-rules.json.'
      : `No se pudo guardar en Firebase: ${(err && err.message) || 'error desconocido'}`;
    notify(msg, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleExcelImport(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  try {
    await ensureXLSX();
  } catch {
    notify('Librería Excel (SheetJS) aún no cargó. Recarga la página.', 'error');
    return;
  }

  let wb;
  try {
    const buf = await file.arrayBuffer();
    wb = window.XLSX.read(buf, { type: 'array', cellDates: false });
  } catch (err) {
    notify('No se pudo leer el archivo Excel: ' + (err.message || ''), 'error');
    return;
  }

  const imported = [];
  wb.SheetNames.forEach((name) => {
    const parsed = parseOilSheet(wb.Sheets[name], name);
    if (parsed) imported.push(parsed);
  });

  if (!imported.length) {
    notify('No se detectaron hojas con formato de Análisis de Aceite ("FECHA MUESTRA").', 'warning');
    return;
  }

  // Detectar siempre el TAG MH del Excel recién subido (hojas o nombre del archivo)
  let foundMh = imported.find((c) => c.mh && MH_RE.test(c.mh))?.mh || '';
  if (!foundMh) {
    const mFile = file.name.toUpperCase().match(/MH\d{3,6}[A-Z]?/);
    if (mFile && MH_RE.test(mFile[0])) foundMh = mFile[0];
    else {
      const mNum = file.name.match(/\b(\d{4,6})\b/);
      if (mNum) foundMh = `MH${mNum[1]}`;
    }
  }

  if (foundMh && MH_RE.test(foundMh)) {
    if (foundMh !== currentMh) {
      // Cambió de equipo: limpiar componentes del equipo anterior para no mezclarlos
      componentsMap = {};
    }
    currentMh = foundMh;
    $('oilEquipoInput').value = currentMh;
  }

  imported.forEach((c) => {
    componentsMap[c.id] = c;
  });
  // Seleccionar automáticamente la hoja/componente con la muestra más reciente (ej. 2026)
  const importedMap = {};
  imported.forEach((c) => { importedMap[c.id] = c; });
  activeCompId = pickBestComponentId(importedMap);
  activeSampleIdx = -1;
  selectedExactIndices.clear();
  refreshSelectors();

  if (currentMh && MH_RE.test(currentMh)) {
    try {
      for (const c of imported) {
        await set(ref(db, `${NODE_OIL}/${currentMh}/${c.id}`), c);
      }
      const totalSamples = imported.reduce((acc, c) => acc + c.samples.length, 0);
      notify(`Excel importado (${currentMh}): ${imported.length} componente(s) y ${totalSamples} muestras históricas guardadas.`, 'success');
    } catch (err) {
      notify(`Excel leído en pantalla (${imported.length} componentes), pero Firebase rechazó guardar por permisos. Publica firebase-rules.json.`, 'warning');
    }
  } else {
    notify(`Excel leído (${imported.length} componentes). Ingresa un código MH para guardar en Firebase.`, 'info');
  }
}

function initModule() {
  onValue(ref(db, COL.activosCriticos || 'activos_criticos'), (snap) => {
    activosMap = snap.val() || {};
  });

  $('oilEquipoInput').addEventListener('input', () => {
    const q = ($('oilEquipoInput').value || '').trim().toUpperCase();
    const box = $('oilEquipoSuggest');
    if (q.length < 2) { box.classList.add('hidden'); return; }
    const matches = Object.keys(activosMap)
      .filter((mh) => MH_RE.test(mh) && `${mh} ${(activosMap[mh] && activosMap[mh].descripcion) || ''}`.toUpperCase().includes(q))
      .sort()
      .slice(0, 12);
    if (!matches.length) { box.classList.add('hidden'); return; }
    box.innerHTML = '';
    matches.forEach((mh) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center justify-between text-xs';
      btn.innerHTML = `<span class="font-bold text-slate-900">${mh}</span><span class="text-slate-500 truncate ml-2">${(activosMap[mh] && activosMap[mh].area) || ''}</span>`;
      btn.addEventListener('click', () => selectEquipo(mh));
      box.appendChild(btn);
    });
    box.classList.remove('hidden');
  });

  $('oilEquipoInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      selectEquipo($('oilEquipoInput').value);
    }
  });

  $('oilCompSelect').addEventListener('change', () => {
    activeCompId = $('oilCompSelect').value;
    activeSampleIdx = -1;
    selectedExactIndices.clear();
    refreshSelectors();
  });

  $('oilSampleSelect').addEventListener('change', () => {
    activeSampleIdx = Number($('oilSampleSelect').value);
    loadActiveSample();
  });

  $('oilBtnNewSample').addEventListener('click', () => {
    const comp = componentsMap[activeCompId];
    if (!comp) { notify('Carga un Excel o selecciona un componente primero.', 'warning'); return; }
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const blankVals = {};
    comp.variables.forEach((v) => { blankVals[v.key] = ''; });
    comp.samples.push({
      id: `S-${Date.now()}`,
      fecha: iso,
      muestraNro: '',
      horasAceite: '',
      horasComp: '',
      horasEquipo: '',
      avisoSap: '',
      condicion: '',
      values: blankVals
    });
    activeSampleIdx = comp.samples.length - 1;
    refreshSelectors();
    notify('Nueva muestra creada. Ingresa los resultados del laboratorio y guarda.', 'info');
  });

  $('oilImportFile').addEventListener('change', handleExcelImport);
  $('oilBtnSave').addEventListener('click', saveCurrentComponent);
  $('oilChartVar').addEventListener('change', renderChart);
  $('oilChartRange').addEventListener('change', renderChart);
  if ($('oilChartFrom')) $('oilChartFrom').addEventListener('change', renderChart);
  if ($('oilChartTo')) $('oilChartTo').addEventListener('change', renderChart);
  if ($('oilChartClearRange')) {
    $('oilChartClearRange').addEventListener('click', () => {
      if ($('oilChartFrom')) $('oilChartFrom').value = '';
      if ($('oilChartTo')) $('oilChartTo').value = '';
      renderChart();
    });
  }
  if ($('oilEventAddBtn')) {
    $('oilEventAddBtn').addEventListener('click', () => {
      const comp = componentsMap[activeCompId];
      if (!comp) { notify('Selecciona un equipo y componente primero.', 'warning'); return; }
      const fecha = ($('oilEventDate') && $('oilEventDate').value) || '';
      const tipo = ($('oilEventType') && $('oilEventType').value) || 'cambio_aceite';
      const nota = ($('oilEventNote') && $('oilEventNote').value.trim()) || '';
      if (!fecha) { notify('Indica la fecha del evento.', 'warning'); return; }
      if (!Array.isArray(comp.eventos)) comp.eventos = [];
      comp.eventos.push({ id: `EV-${Date.now()}`, fecha, tipo, nota });
      if ($('oilEventNote')) $('oilEventNote').value = '';
      renderComponentEvents(comp);
      renderChart();
      notify('Intervención registrada. Presiona Guardar para persistir en Firebase.', 'success');
    });
  }
async function exportOilPdf() {
  const comp = componentsMap[activeCompId];
  if (!comp || activeSampleIdx < 0 || !comp.samples[activeSampleIdx]) {
    notify('Selecciona un equipo, componente y muestra antes de generar el PDF.', 'warning');
    return;
  }

  const s = comp.samples[activeSampleIdx];
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const stamp = `${dd}-${mm}-${yy}`;
  const identidad = CONFIG_PLANTA.identidad || {};

  let critCount = 0;
  let warnCount = 0;
  const rows = [];
  const highlight = {};

  comp.variables.forEach((v) => {
    const raw = s.values && s.values[v.key];
    const n = parseNum(raw);
    const displayVal = raw !== undefined && raw !== null && String(raw).trim() !== '' ? String(raw).trim() : '—';
    const prev = findPrevValidValue(comp, activeSampleIdx, v.key);
    const lim = getVarLimit(v);
    const ev = n !== null ? evalVariable(v, raw) : { level: 0 };
    if (ev.level === 3) critCount++;
    else if (ev.level === 2) warnCount++;

    const stateLabel = ev.level === 3 ? 'CRÍTICO' : ev.level === 2 ? 'ALERTA' : ev.level === 1 ? 'PRECAUCIÓN' : 'NORMAL';
    if (ev.level === 3) highlight[rows.length] = 'critical';
    else if (ev.level === 2) highlight[rows.length] = 'warning';

    const varLabel = v.sublabel ? `${v.name} (${v.sublabel})` : v.name;
    const limText = lim ? `${lim.warn} / ${lim.crit}` : '—';
    const prevText = prev.val !== null ? `${prev.val} (${prev.fecha || 'ant.'})` : '—';
    rows.push([v.group || 'General', varLabel, displayVal, prevText, limText, stateLabel]);
  });

  const mode = s.diagOverride || ($('oilDiagMode') ? $('oilDiagMode').value : 'auto');
  const effState = mode === 'auto' ? (critCount > 0 ? 'critico' : warnCount > 0 ? 'alerta' : 'normal') : mode;
  const tipoAviso = s.tipoAviso || ($('oilTipoAviso') ? $('oilTipoAviso').value : 'auto');
  const defAviso = effState === 'critico' ? 'AVISO A2' : effState === 'alerta' ? 'AVISO A1' : 'SIN AVISO';
  const effAviso = tipoAviso === 'auto' ? defAviso : tipoAviso;
  const statusTone = effState === 'critico' ? 'critical' : effState === 'alerta' ? 'warning' : 'normal';
  const statusText = effState === 'critico' ? `CRÍTICO · ${effAviso}` : effState === 'alerta' ? `SEGUIMIENTO · ${effAviso}` : (effAviso === 'SIN AVISO' ? 'NORMAL' : `NORMAL · ${effAviso}`);

  const analysisText = $('oilDiagAnalysis') ? $('oilDiagAnalysis').value.trim() : '';
  const recommendationText = $('oilDiagRecommendation') ? $('oilDiagRecommendation').value.trim() : '';

  const sections = [
    {
      heading: 'Diagnóstico Tribológico y Análisis Técnico',
      tone: statusTone,
      paragraphs: [
        $('oilVerdictTitle') ? $('oilVerdictTitle').textContent.trim() : statusText,
        analysisText || ($('oilVerdictSub') ? $('oilVerdictSub').textContent.trim() : '')
      ].filter(Boolean)
    },
    ...(recommendationText ? [{
      heading: 'Recomendación',
      tone: statusTone,
      paragraphs: recommendationText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    }] : []),
    ...(Array.isArray(comp.eventos) && comp.eventos.length ? [{
      heading: 'Historial de Intervenciones (Cambios de Aceite / Reductor)',
      paragraphs: comp.eventos
        .slice()
        .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))
        .map((ev) => `${formatDisplayDate(ev.fecha)} · ${(EVENT_TYPES[ev.tipo] && EVENT_TYPES[ev.tipo].label) || ev.tipo}${ev.nota ? ` — ${ev.nota}` : ''}`)
    }] : []),
    {
      heading: 'Resultados de Laboratorio vs. Muestra Anterior',
      table: {
        headers: ['Grupo', 'Variable', 'Actual', 'Anterior', 'Lím. Alerta/Crít.', 'Estado'],
        rows,
        widths: [1.1, 2.2, 0.9, 1.3, 1.1, 0.9],
        highlight
      }
    }
  ];

  if (trendChart && trendChart.canvas) {
    const varName = $('oilChartVar') && $('oilChartVar').selectedOptions[0] ? $('oilChartVar').selectedOptions[0].textContent : 'Variable';
    sections.push({
      heading: 'Tendencia Histórica',
      image: {
        dataUrl: trendChart.canvas.toDataURL('image/png'),
        width: trendChart.canvas.width,
        height: trendChart.canvas.height,
        caption: `Evolución histórica: ${varName}`
      }
    });
  }

  try {
    await generateCorporatePdf({
      title: `Análisis de Aceite · ${currentMh || comp.meta.tagEquipo || 'Equipo'}`,
      subtitle: `${identidad.organizacion || 'CPF Ingeniería Ltda'} · ${identidad.planta || 'Mina Los Colorados'} · ${comp.label || activeCompId}`,
      fileName: `Aceite_${currentMh || 'MH'}_${comp.id || activeCompId}_${s.fecha || stamp}.pdf`,
      reference: `OIL-${(currentMh || 'MH').replace(/[^A-Z0-9]/gi, '')}-${dd}${mm}${yy}`,
      status: { text: statusText, tone: statusTone },
      meta: [
        { label: 'Equipo (MH)', value: currentMh || comp.meta.tagEquipo || '—' },
        { label: 'Componente', value: comp.label || activeCompId },
        { label: 'Fecha Muestra', value: s.fecha || '—' },
        { label: 'N° Muestra', value: s.muestraNro || '—' },
        { label: 'Lubricante / Litros', value: `${comp.meta.lubricante || '—'} · ${comp.meta.litros || '—'}` },
        { label: 'Aviso SAP / Condición', value: `${s.avisoSap || '—'} · ${s.condicion || '—'}` }
      ],
      kpis: [
        { label: 'Variables Críticas', value: String(critCount), tone: critCount > 0 ? 'critical' : 'normal' },
        { label: 'Variables en Alerta', value: String(warnCount), tone: warnCount > 0 ? 'warning' : 'normal' },
        { label: 'Horas Aceite', value: s.horasAceite ? `${s.horasAceite} h` : '—', tone: 'info' },
        { label: 'Horas Componente', value: s.horasComp ? `${s.horasComp} h` : '—', tone: 'navy' }
      ],
      sections
    });
  } catch (err) {
    console.error('Error generando PDF de Análisis de Aceite:', err);
    notify('No se pudo generar el PDF de Análisis de Aceite.', 'error');
  }
}

  $('oilBtnPdf').addEventListener('click', exportOilPdf);

  $('oilWindowPreset').addEventListener('change', () => {
    activeSampleIdx = -1;
    refreshSelectors();
  });
  $('oilExcelFrom').addEventListener('change', () => {
    $('oilDateFrom').value = $('oilExcelFrom').value || '';
    $('oilWindowPreset').value = 'custom';
    activeSampleIdx = -1;
    refreshSelectors();
  });
  $('oilExcelTo').addEventListener('change', () => {
    $('oilDateTo').value = $('oilExcelTo').value || '';
    $('oilWindowPreset').value = 'custom';
    activeSampleIdx = -1;
    refreshSelectors();
  });
  $('oilDateFrom').addEventListener('change', () => {
    $('oilWindowPreset').value = 'custom';
    activeSampleIdx = -1;
    refreshSelectors();
  });
  $('oilDateTo').addEventListener('change', () => {
    $('oilWindowPreset').value = 'custom';
    activeSampleIdx = -1;
    refreshSelectors();
  });
  $('oilExactLast5').addEventListener('click', () => {
    const comp = componentsMap[activeCompId];
    if (!comp || !Array.isArray(comp.samples)) return;
    selectedExactIndices.clear();
    const start = Math.max(0, comp.samples.length - 5);
    for (let i = start; i < comp.samples.length; i++) selectedExactIndices.add(i);
    activeSampleIdx = -1;
    refreshSelectors();
  });
  $('oilExactAll').addEventListener('click', () => {
    const comp = componentsMap[activeCompId];
    if (!comp || !Array.isArray(comp.samples)) return;
    selectedExactIndices.clear();
    for (let i = 0; i < comp.samples.length; i++) selectedExactIndices.add(i);
    activeSampleIdx = -1;
    refreshSelectors();
  });
  $('oilExactClear').addEventListener('click', () => {
    selectedExactIndices.clear();
    activeSampleIdx = -1;
    refreshSelectors();
  });

  if ($('oilDiagMode')) {
    $('oilDiagMode').addEventListener('change', () => {
      const comp = componentsMap[activeCompId];
      if (!comp || activeSampleIdx < 0 || !comp.samples[activeSampleIdx]) return;
      comp.samples[activeSampleIdx].diagOverride = $('oilDiagMode').value;
      renderDiagnosis(comp, activeSampleIdx, false);
    });
  }
  if ($('oilTipoAviso')) {
    $('oilTipoAviso').addEventListener('change', () => {
      const comp = componentsMap[activeCompId];
      if (!comp || activeSampleIdx < 0 || !comp.samples[activeSampleIdx]) return;
      comp.samples[activeSampleIdx].tipoAviso = $('oilTipoAviso').value;
      renderDiagnosis(comp, activeSampleIdx, false);
    });
  }
  if ($('oilDiagRegen')) {
    $('oilDiagRegen').addEventListener('click', () => {
      const comp = componentsMap[activeCompId];
      if (!comp || activeSampleIdx < 0 || !comp.samples[activeSampleIdx]) return;
      comp.samples[activeSampleIdx].diagAnalysis = '';
      comp.samples[activeSampleIdx].diagRecommendation = '';
      renderDiagnosis(comp, activeSampleIdx, true);
      notify('Análisis técnico y recomendación regenerados desde los datos.', 'info');
    });
  }
  if ($('oilDiagAnalysis')) {
    $('oilDiagAnalysis').addEventListener('input', () => {
      const comp = componentsMap[activeCompId];
      if (comp && activeSampleIdx >= 0 && comp.samples[activeSampleIdx]) {
        comp.samples[activeSampleIdx].diagAnalysis = $('oilDiagAnalysis').value;
      }
    });
  }
  if ($('oilDiagRecommendation')) {
    $('oilDiagRecommendation').addEventListener('input', () => {
      const comp = componentsMap[activeCompId];
      if (comp && activeSampleIdx >= 0 && comp.samples[activeSampleIdx]) {
        comp.samples[activeSampleIdx].diagRecommendation = $('oilDiagRecommendation').value;
      }
    });
  }

  // ==========================================================================
  // PDF Consolidado Multi-Equipo (elegir equipos o los subidos hoy)
  // ==========================================================================
  let batchItems = [];
  const batchSelected = new Set();

  function isSameLocalDay(ts) {
    if (!ts) return false;
    const d = new Date(ts);
    const now = new Date();
    return d.getFullYear() === now.getFullYear()
      && d.getMonth() === now.getMonth()
      && d.getDate() === now.getDate();
  }

  function updateBatchCount() {
    if ($('oilBatchSelCount')) {
      $('oilBatchSelCount').textContent = `${batchSelected.size} seleccionado(s)`;
    }
  }

  function renderBatchList() {
    const box = $('oilBatchList');
    if (!box) return;
    if (!batchItems.length) {
      box.innerHTML = '<div class="p-3 text-center text-slate-400">No hay análisis de aceite guardados en Firebase.</div>';
      updateBatchCount();
      return;
    }
    box.innerHTML = '';
    batchItems.forEach((item) => {
      const row = document.createElement('label');
      row.className = 'flex items-center justify-between gap-2 px-2.5 py-2 hover:bg-white cursor-pointer rounded-lg';
      const checked = batchSelected.has(item.uid);
      const todayBadge = item.isToday ? '<span class="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[9px] font-extrabold">HOY</span>' : '';
      const stateCls = item.state === 'critico'
        ? 'bg-rose-100 text-rose-700'
        : item.state === 'alerta'
          ? 'bg-amber-100 text-amber-800'
          : 'bg-emerald-100 text-emerald-700';
      row.innerHTML = `
        <div class="flex items-center gap-2 min-w-0">
          <input type="checkbox" data-batch-uid="${escapeHtml(item.uid)}" ${checked ? 'checked' : ''} class="rounded border-slate-300 text-emerald-600" />
          <div class="min-w-0">
            <div class="font-bold text-slate-800 truncate">${escapeHtml(item.mh)} · ${escapeHtml(item.comp.label || item.compId)} ${todayBadge}</div>
            <div class="text-[10px] text-slate-500">Últ. muestra: ${escapeHtml(formatDisplayDate(item.sample.fecha))}${item.sample.muestraNro ? ` (#${escapeHtml(item.sample.muestraNro)})` : ''}</div>
          </div>
        </div>
        <span class="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${stateCls}">${item.stateLabel}</span>
      `;
      box.appendChild(row);
    });

    box.querySelectorAll('input[data-batch-uid]').forEach((cb) => {
      cb.addEventListener('change', () => {
        if (cb.checked) batchSelected.add(cb.dataset.batchUid);
        else batchSelected.delete(cb.dataset.batchUid);
        updateBatchCount();
      });
    });
    updateBatchCount();
  }

  async function openBatchPdfModal() {
    const modal = $('oilBatchPdfModal');
    const box = $('oilBatchList');
    if (!modal || !box) return;
    modal.classList.remove('hidden');
    box.innerHTML = '<div class="p-3 text-center text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1.5"></i>Cargando equipos desde Firebase...</div>';

    try {
      const snap = await get(ref(db, NODE_OIL));
      const allData = snap.val() || {};
      batchItems = [];
      batchSelected.clear();

      Object.entries(allData).forEach(([mh, comps]) => {
        if (!MH_RE.test(mh) || !comps || typeof comps !== 'object') return;
        Object.entries(comps).forEach(([compId, comp]) => {
          if (!comp || !Array.isArray(comp.samples) || !comp.samples.length) return;
          // Tomar la muestra más reciente y filtrar solo componentes con muestras 2026
          let lastIdx = -1;
          let maxDate = '';
          comp.samples.forEach((s, i) => {
            const f = s && s.fecha ? String(s.fecha) : '';
            if (/^\d{4}-\d{2}-\d{2}$/.test(f) && f >= maxDate) {
              maxDate = f;
              lastIdx = i;
            }
          });
          if (lastIdx < 0 || maxDate < '2026-01-01') return;

          const sample = comp.samples[lastIdx];
          const rep = buildTribologyReport(comp, lastIdx);
          const mode = sample.diagOverride || 'auto';
          const state = mode === 'auto' ? rep.autoState : mode;
          const stateLabel = state === 'critico' ? 'CRÍTICO · A2' : state === 'alerta' ? 'SEGUIMIENTO · A1' : 'NORMAL';
          const isToday = isSameLocalDay(comp.updatedAt);
          const uid = `${mh}::${compId}`;
          batchItems.push({ uid, mh, compId, comp, sample, lastIdx, rep, state, stateLabel, isToday, maxDate, updatedAt: comp.updatedAt || 0 });
        });
      });

      batchItems.sort((a, b) => (b.maxDate || '').localeCompare(a.maxDate || '') || ((b.updatedAt || 0) - (a.updatedAt || 0)));
      // Pre-seleccionar los subidos hoy; si no hay de hoy, el equipo actual
      const todayItems = batchItems.filter((x) => x.isToday);
      if (todayItems.length) {
        todayItems.forEach((x) => batchSelected.add(x.uid));
      } else if (currentMh && activeCompId) {
        const curUid = `${currentMh}::${activeCompId}`;
        if (batchItems.some((x) => x.uid === curUid)) batchSelected.add(curUid);
      }
      renderBatchList();
    } catch (err) {
      console.error('Error cargando lista multi-equipo:', err);
      box.innerHTML = '<div class="p-3 text-center text-rose-600">No se pudo leer la lista de equipos desde Firebase.</div>';
    }
  }

  async function generateBatchOilPdf() {
    const chosen = batchItems.filter((x) => batchSelected.has(x.uid));
    if (!chosen.length) {
      notify('Selecciona al menos un equipo para generar el PDF consolidado.', 'warning');
      return;
    }

    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear()).slice(-2);
    const stamp = `${dd}-${mm}-${yy}`;
    const identidad = CONFIG_PLANTA.identidad || {};

    let critTotal = 0;
    let warnTotal = 0;
    let normTotal = 0;
    const summaryRows = [];
    const summaryHighlight = {};

    const findVarVal = (comp, sample, regex) => {
      const v = (comp.variables || []).find((x) => regex.test(String(x.name || '')));
      if (!v) return '—';
      const raw = sample.values && sample.values[v.key];
      return raw !== undefined && raw !== null && String(raw).trim() !== '' ? String(raw).trim() : '—';
    };

    const detailSections = [];
    chosen.forEach((item, idx) => {
      if (item.state === 'critico') { critTotal++; summaryHighlight[idx] = 'critical'; }
      else if (item.state === 'alerta') { warnTotal++; summaryHighlight[idx] = 'warning'; }
      else { normTotal++; }

      const feVal = findVarVal(item.comp, item.sample, /fierro|\(fe\)/i);
      const siVal = findVarVal(item.comp, item.sample, /silicio|\(si\)/i);
      const iso6 = findVarVal(item.comp, item.sample, /^>\s*6$/);
      const iso14 = findVarVal(item.comp, item.sample, /^>\s*14$/);
      const isoTxt = (iso6 !== '—' || iso14 !== '—') ? `${iso6}/${iso14}` : '—';

      summaryRows.push([
        item.mh,
        item.comp.label || item.compId,
        formatDisplayDate(item.sample.fecha),
        feVal,
        siVal,
        isoTxt,
        item.stateLabel
      ]);

      const analysisTxt = item.sample.diagAnalysis || item.rep.analysisText;
      const recTxt = item.sample.diagRecommendation || item.rep.recommendationText;
      detailSections.push({
        heading: `${item.mh} — ${item.comp.label || item.compId} (${formatDisplayDate(item.sample.fecha)} · ${item.stateLabel})`,
        tone: item.state === 'critico' ? 'critical' : item.state === 'alerta' ? 'warning' : 'normal',
        paragraphs: [
          `Análisis Técnico: ${analysisTxt}`,
          ...recTxt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l, i) => (i === 0 ? `Recomendación: ${l}` : l))
        ]
      });
    });

    const overallTone = critTotal > 0 ? 'critical' : warnTotal > 0 ? 'warning' : 'normal';
    const overallStatus = critTotal > 0 ? `${critTotal} CRÍTICO(S)` : warnTotal > 0 ? `${warnTotal} EN SEGUIMIENTO` : 'TODOS NORMALES';

    try {
      await generateCorporatePdf({
        title: `Informe Consolidado de Análisis de Aceite (${chosen.length} equipos)`,
        subtitle: `${identidad.organizacion || 'CPF Ingeniería Ltda'} · ${identidad.planta || 'Mina Los Colorados'} · Fecha ${stamp}`,
        fileName: `Aceite_Consolidado_${chosen.length}eq_${stamp}.pdf`,
        reference: `OIL-BATCH-${dd}${mm}${yy}`,
        status: { text: overallStatus, tone: overallTone },
        meta: [
          { label: 'Fecha Emisión', value: stamp },
          { label: 'Equipos Incluidos', value: chosen.map((x) => x.mh).filter((v, i, a) => a.indexOf(v) === i).join(', ') }
        ],
        kpis: [
          { label: 'Componentes', value: String(chosen.length), tone: 'navy' },
          { label: 'Críticos (A2)', value: String(critTotal), tone: critTotal > 0 ? 'critical' : 'normal' },
          { label: 'Seguimiento (A1)', value: String(warnTotal), tone: warnTotal > 0 ? 'warning' : 'normal' },
          { label: 'Normales', value: String(normTotal), tone: 'normal' }
        ],
        sections: [
          {
            heading: 'Resumen Ejecutivo de Equipos Evaluados',
            table: {
              headers: ['Equipo', 'Componente', 'Fecha', 'Fe (ppm)', 'Si (ppm)', 'ISO 6/14', 'Estado'],
              rows: summaryRows,
              widths: [0.9, 2.2, 0.9, 0.8, 0.8, 0.9, 1.1],
              highlight: summaryHighlight
            }
          },
          ...detailSections
        ]
      });
      $('oilBatchPdfModal').classList.add('hidden');
    } catch (err) {
      console.error('Error generando PDF consolidado:', err);
      notify('No se pudo generar el PDF consolidado.', 'error');
    }
  }

  if ($('oilBtnBatchPdf')) $('oilBtnBatchPdf').addEventListener('click', openBatchPdfModal);
  if ($('oilBatchClose')) $('oilBatchClose').addEventListener('click', () => $('oilBatchPdfModal').classList.add('hidden'));
  if ($('oilBatchCancel')) $('oilBatchCancel').addEventListener('click', () => $('oilBatchPdfModal').classList.add('hidden'));
  if ($('oilBatchTodayBtn')) {
    $('oilBatchTodayBtn').addEventListener('click', () => {
      batchSelected.clear();
      batchItems.filter((x) => x.isToday).forEach((x) => batchSelected.add(x.uid));
      renderBatchList();
    });
  }
  if ($('oilBatchAllBtn')) {
    $('oilBatchAllBtn').addEventListener('click', () => {
      batchItems.forEach((x) => batchSelected.add(x.uid));
      renderBatchList();
    });
  }
  if ($('oilBatchNoneBtn')) {
    $('oilBatchNoneBtn').addEventListener('click', () => {
      batchSelected.clear();
      renderBatchList();
    });
  }
  if ($('oilBatchGenerate')) $('oilBatchGenerate').addEventListener('click', generateBatchOilPdf);

  // ==========================================================================
  // Panel Histórico de Análisis Subidos (Control de Avisos y Seguimiento)
  // ==========================================================================
  let histBoardItems = [];
  let histBoardFilter = 'all';

  function renderHistoryBoard() {
    const tbody = $('oilHistTableBody');
    const lblCount = $('oilHistCountLabel');
    if (!tbody) return;

    const critN = histBoardItems.filter((x) => x.state === 'critico').length;
    const warnN = histBoardItems.filter((x) => x.state === 'alerta').length;
    const normN = histBoardItems.filter((x) => x.state === 'normal').length;
    if ($('oilHistBadgeCrit')) $('oilHistBadgeCrit').textContent = `${critN} Aviso A2`;
    if ($('oilHistBadgeWarn')) $('oilHistBadgeWarn').textContent = `${warnN} Seguimiento A1`;
    if ($('oilHistBadgeNorm')) $('oilHistBadgeNorm').textContent = `${normN} Normal`;

    const filtered = histBoardItems.filter((x) => {
      if (histBoardFilter === 'all') return true;
      if (histBoardFilter === 'today') return x.isToday;
      return x.state === histBoardFilter;
    });

    if (lblCount) lblCount.textContent = `Mostrando ${filtered.length} de ${histBoardItems.length} componente(s)`;

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="py-4 text-center text-slate-400">Sin análisis en este filtro.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map((item) => {
      const actionBadge = item.state === 'critico'
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-700 border border-rose-200">REQUIERE AVISO A2</span>'
        : item.state === 'alerta'
          ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200">SEGUIMIENTO · A1</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">NORMAL</span>';
      const todayTag = item.isToday ? ' <span class="px-1 py-0.5 rounded bg-blue-100 text-blue-700 text-[9px] font-extrabold">HOY</span>' : '';
      return `
        <tr class="hover:bg-slate-50/90">
          <td class="py-2 px-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">${escapeHtml(item.mh)}${todayTag}</td>
          <td class="py-2 px-2.5 text-slate-700 font-semibold">${escapeHtml(item.comp.label || item.compId)}</td>
          <td class="py-2 px-2 text-center text-slate-600 whitespace-nowrap">${escapeHtml(formatDisplayDate(item.sample.fecha))}</td>
          <td class="py-2 px-2 text-center font-mono text-[11px] text-slate-700 whitespace-nowrap">Fe:${escapeHtml(item.fe)} · Si:${escapeHtml(item.si)} · ISO:${escapeHtml(item.iso)}</td>
          <td class="py-2 px-2 text-center whitespace-nowrap">${actionBadge}</td>
          <td class="py-2 px-2 text-center font-mono text-[11px] text-slate-600">${escapeHtml(item.sample.avisoSap || '—')}</td>
          <td class="py-2 px-2 text-right">
            <button type="button" data-open-mh="${escapeHtml(item.mh)}" data-open-comp="${escapeHtml(item.compId)}"
              class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition">
              Abrir
            </button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('button[data-open-mh]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mh = btn.dataset.openMh;
        const cid = btn.dataset.openComp;
        await selectEquipo(mh);
        if (cid && componentsMap[cid]) {
          activeCompId = cid;
          activeSampleIdx = -1;
          selectedExactIndices.clear();
          refreshSelectors();
        }
        notify(`Cargado ${mh} (${cid}).`, 'info');
      });
    });
  }

  if ($('oilHistFilters')) {
    $('oilHistFilters').querySelectorAll('button[data-hfilter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        histBoardFilter = btn.dataset.hfilter || 'all';
        $('oilHistFilters').querySelectorAll('button[data-hfilter]').forEach((b) => {
          b.classList.toggle('ring-2', b === btn);
          b.classList.toggle('ring-blue-500', b === btn);
        });
        renderHistoryBoard();
      });
    });
  }

  onValue(ref(db, NODE_OIL), (snap) => {
    const allData = snap.val() || {};
    const list = [];
    const findVal = (comp, sample, re) => {
      const v = (comp.variables || []).find((x) => re.test(String(x.name || '')));
      if (!v) return '—';
      const raw = sample.values && sample.values[v.key];
      return raw !== undefined && raw !== null && String(raw).trim() !== '' ? String(raw).trim() : '—';
    };

    Object.entries(allData).forEach(([mh, comps]) => {
      if (!MH_RE.test(mh) || !comps || typeof comps !== 'object') return;
      Object.entries(comps).forEach(([compId, comp]) => {
        if (!comp || !Array.isArray(comp.samples) || !comp.samples.length) return;
        // Tomar la muestra con fecha más reciente y excluir componentes sin muestras 2026
        let lastIdx = -1;
        let maxDate = '';
        comp.samples.forEach((s, i) => {
          const f = s && s.fecha ? String(s.fecha) : '';
          if (/^\d{4}-\d{2}-\d{2}$/.test(f) && f >= maxDate) {
            maxDate = f;
            lastIdx = i;
          }
        });
        if (lastIdx < 0 || maxDate < '2026-01-01') return;

        const sample = comp.samples[lastIdx];
        const rep = buildTribologyReport(comp, lastIdx);
        const mode = sample.diagOverride || 'auto';
        const state = mode === 'auto' ? rep.autoState : mode;
        const priority = state === 'critico' ? 3 : state === 'alerta' ? 2 : 1;
        const iso6 = findVal(comp, sample, /^>\s*6$/);
        const iso14 = findVal(comp, sample, /^>\s*14$/);
        list.push({
          mh,
          compId,
          comp,
          sample,
          state,
          priority,
          maxDate,
          isToday: isSameLocalDay(comp.updatedAt),
          updatedAt: comp.updatedAt || 0,
          fe: findVal(comp, sample, /fierro|\(fe\)/i),
          si: findVal(comp, sample, /silicio|\(si\)/i),
          iso: (iso6 !== '—' || iso14 !== '—') ? `${iso6}/${iso14}` : '—'
        });
      });
    });

    list.sort((a, b) => (b.priority - a.priority) || (b.maxDate || '').localeCompare(a.maxDate || ''));
    histBoardItems = list;
    renderHistoryBoard();
  });
}

if (window.MonconAuth && window.MonconAuth.user) {
  initModule();
} else {
  document.addEventListener('moncon-auth-ready', initModule, { once: true });
}
