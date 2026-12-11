// ============================================================================
// Mediciones por TAG (Vibraciones, Temperatura y CF+) — MONCON Suite
// Motor dinámico multi-equipo / multi-componente fiel al diseño del Excel
// L/A = Lado Derecho · L/B = Lado Izquierdo · Avisos SAP: A1 y A2
// ============================================================================

import { db, ref, onValue, set, update, get } from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';
import { ensureXLSX } from './vendor-loader.js?v=2026-12-10g';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-11a';

const COL = CONFIG_PLANTA.firebase.colecciones;
const NODE_TAG = COL.medicionesTag || 'moncon_mediciones_tag_v1';
const MH_RE = CONFIG_PLANTA.firebase.reglaMh.expresion || /^MH\d{3,6}[A-Z]?$/;

// Rangos exactos Grupo II Rígido y Grupo I Rígido con avisos SAP A1 / A2
const SEVERITY_RULES = {
  G2: {
    label: 'Grupo II Rígido',
    vib: { bueno: 1.4, satisf: 2.8, insat: 4.5 },
    cf: { bueno: 5, satisf: 10, insat: 15 },
    temp: { bueno: 36, satisf: 46, insat: 66 }
  },
  G1: {
    label: 'Grupo I Rígido',
    vib: { bueno: 2.3, satisf: 4.5, insat: 7.1 },
    cf: { bueno: 5, satisf: 10, insat: 15 },
    temp: { bueno: 36, satisf: 46, insat: 66 }
  }
};

const DEFAULT_PULLEYS = [
  { item: '1', elemento: 'Motriz' },
  { item: '2', elemento: 'Defl. Tensor' },
  { item: '3', elemento: 'Tensora' },
  { item: '4', elemento: 'Defl. Tensor' },
  { item: '5', elemento: 'Defl. Cola' },
  { item: '6', elemento: 'Cola' }
];

const DEFAULT_POINTS = [
  ['Motor', 'M1H'], ['Motor', 'M1V'], ['Motor', 'M1A'],
  ['Motor', 'M2H'], ['Motor', 'M2V'], ['Motor', 'M2A'],
  ['Reductor', 'G2H'], ['Reductor', 'G2V'], ['Reductor', 'G3V'], ['Reductor', 'G3A'],
  ['Reductor', 'G4H'], ['Reductor', 'G4V'], ['Reductor', 'G4A'],
  ['Reductor', 'G5H'], ['Reductor', 'G5V'], ['Reductor', 'G5A'],
  ['Reductor', 'G6H'], ['Reductor', 'G6V'], ['Reductor', 'G6A'],
  ['Reductor', 'G7H'], ['Reductor', 'G7V'], ['Reductor', 'G7A'],
  ['Reductor', 'G8H'], ['Reductor', 'G8V'], ['Reductor', 'G8A']
];

let activosMap = {};
let currentMh = '';
let historyList = []; // ordenado por fecha desc
let activeRecord = null;
let prevRecord = null;
let trendChart = null;

const $ = (id) => document.getElementById(id);

function notify(msg, type = 'info') {
  if (window.MonconUI && window.MonconUI.toast) window.MonconUI.toast(msg, type);
}

function setLoading(active, text = 'Procesando...') {
  const bar = $('mtLoadingBar');
  const lbl = $('mtLoadingText');
  if (lbl && text) lbl.textContent = text;
  if (bar) bar.classList.toggle('hidden', !active);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

function formatDisplayDate(ymd) {
  if (ymd === null || ymd === undefined || ymd === '') return 'Sin fecha';
  let s = String(ymd).trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (num > 20000 && num < 80000) {
      s = normalizeExcelDate(num);
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || 'Sin fecha';
  const [y, m, d] = s.split('-');
  return `${d}-${m}-${y.slice(-2)}`;
}

function parseNum(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null;
  let s = String(v).trim();
  if (!s || /^(s\/m|s\/d|-|n\/a|n\/d|nd|sinreg|\?)$/i.test(s)) return null;
  s = s.replace(/\s*(mm\/s|°\s*c|c|ge|cf\+?)\s*$/i, '').trim();
  s = s.replace(/(?<=\d)\s+(?=\d{3}\b)/g, '');
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, '');
  } else if (/^-?\d+,\d+$/.test(s)) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : null;
}

function evalMetric(type, val, groupKey = 'G2') {
  const n = parseNum(val);
  if (n === null) return { level: 0, state: 'S/M', sap: 'Sin aviso', cls: '' };
  const rulesGroup = SEVERITY_RULES[groupKey] || SEVERITY_RULES.G2;
  const r = rulesGroup[type];
  if (!r) return { level: 0, state: '—', sap: 'Sin aviso', cls: '' };
  if (n <= r.bueno) return { level: 1, state: 'Bueno', sap: 'Sin aviso', cls: 'sev-bueno' };
  if (n <= r.satisf) return { level: 2, state: type === 'temp' ? 'Precaución' : 'Satisfactorio', sap: 'Monitoreo', cls: 'sev-satisfactorio' };
  if (n <= r.insat) return { level: 3, state: type === 'temp' ? 'Alerta' : 'Insatisfactorio', sap: 'A1 (A1-3/4/5)', cls: 'sev-insatisfactorio' };
  return { level: 4, state: type === 'temp' ? 'Detención' : 'Inaceptable', sap: 'A2 (A2-1/2)', cls: 'sev-inaceptable' };
}

function trendBadge(curVal, prevVal) {
  const c = parseNum(curVal);
  const p = parseNum(prevVal);
  if (c === null || p === null || p === 0) return '<span class="text-slate-400 text-[10px]">—</span>';
  const pct = Math.round(((c - p) / p) * 100);
  if (pct >= 15) return `<span class="text-rose-600 font-bold text-[10px]" title="Subió desde ${p}">▲ +${pct}%</span>`;
  if (pct <= -15) return `<span class="text-emerald-600 font-bold text-[10px]" title="Bajó desde ${p}">▼ ${pct}%</span>`;
  return `<span class="text-slate-500 text-[10px]" title="Estable vs ${p}">▬ ${pct >= 0 ? '+' : ''}${pct}%</span>`;
}

function renderSeverityReference() {
  const g = $('mtGrupoIso').value || 'G2';
  const r = SEVERITY_RULES[g] || SEVERITY_RULES.G2;
  $('mtSeverityRef').innerHTML = `
    <div><strong>${r.label} — Vibración (mm/s):</strong> &lt;${r.vib.bueno} Bueno · ${r.vib.bueno}–${r.vib.satisf} Satisf. · ${r.vib.satisf}–${r.vib.insat} Insat. (<span class="text-amber-700 font-bold">A1</span>) · &gt;${r.vib.insat} Inacept. (<span class="text-rose-700 font-bold">A2</span>)</div>
    <div><strong>CF+ (Cojinetes):</strong> 1–5 Bueno · 6–10 Satisf. · 11–15 Insat. (<span class="text-amber-700 font-bold">A1</span>) · &gt;15 Inacept. (<span class="text-rose-700 font-bold">A2</span>)</div>
    <div><strong>Temperatura (°C):</strong> ≤36 Bueno · 36–46 Precaución · 46–66 Alerta (<span class="text-amber-700 font-bold">A1</span>) · &gt;66 Detención (<span class="text-rose-700 font-bold">A2</span>)</div>
  `;
}

// ============================================================================
// Secciones por defecto y compatibilidad con registros antiguos (pulleys/points)
// ============================================================================
function buildDefaultSections() {
  return [
    {
      id: 'sec-pulleys',
      title: 'Registro Vibraciones y Temperaturas — Pulleys / Descansos',
      columns: [
        { key: 'item', group: '', label: 'N°', type: 'text', width: 'w-12' },
        { key: 'elemento', group: '', label: 'Elemento', type: 'text' },
        { key: 'laVib', group: 'L/A (Der)', label: 'mm/s', type: 'vib' },
        { key: 'laTemp', group: 'L/A (Der)', label: '°C', type: 'temp' },
        { key: 'laCf', group: 'L/A (Der)', label: 'CF+', type: 'cf' },
        { key: 'lbVib', group: 'L/B (Izq)', label: 'mm/s', type: 'vib' },
        { key: 'lbTemp', group: 'L/B (Izq)', label: '°C', type: 'temp' },
        { key: 'lbCf', group: 'L/B (Izq)', label: 'CF+', type: 'cf' },
        { key: 'aviso', group: '', label: 'Aviso SAP', type: 'aviso' },
        { key: 'obs', group: '', label: 'Observaciones', type: 'obs' }
      ],
      rows: DEFAULT_PULLEYS.map((p) => ({
        item: p.item, elemento: p.elemento,
        laVib: '', laTemp: '', laCf: '',
        lbVib: '', lbTemp: '', lbCf: '',
        aviso: '', obs: ''
      }))
    },
    {
      id: 'sec-points',
      title: 'Registro por Puntos — Motor y Reductor',
      columns: [
        { key: 'componente', group: '', label: 'Componente', type: 'text' },
        { key: 'punto', group: '', label: 'Punto', type: 'text' },
        { key: 'vib', group: '', label: 'Valor Global (mm/s)', type: 'vib' },
        { key: 'temp', group: '', label: 'Temperatura (°C)', type: 'temp' },
        { key: 'aviso', group: '', label: 'Aviso SAP', type: 'aviso' },
        { key: 'obs', group: '', label: 'Observaciones', type: 'obs' }
      ],
      rows: DEFAULT_POINTS.map(([componente, punto]) => ({
        componente, punto, vib: '', temp: '', aviso: '', obs: ''
      }))
    }
  ];
}

function ensureSections(rec) {
  if (!rec) return;
  if (Array.isArray(rec.sections) && rec.sections.length) return;

  const sections = [];
  if (Array.isArray(rec.pulleys) && rec.pulleys.length) {
    sections.push({
      id: 'sec-pulleys',
      title: 'Registro Vibraciones y Temperaturas — Pulleys / Descansos',
      columns: [
        { key: 'item', group: '', label: 'N°', type: 'text', width: 'w-12' },
        { key: 'elemento', group: '', label: 'Elemento', type: 'text' },
        { key: 'laVib', group: 'L/A (Der)', label: 'mm/s', type: 'vib' },
        { key: 'laTemp', group: 'L/A (Der)', label: '°C', type: 'temp' },
        { key: 'laCf', group: 'L/A (Der)', label: 'CF+', type: 'cf' },
        { key: 'lbVib', group: 'L/B (Izq)', label: 'mm/s', type: 'vib' },
        { key: 'lbTemp', group: 'L/B (Izq)', label: '°C', type: 'temp' },
        { key: 'lbCf', group: 'L/B (Izq)', label: 'CF+', type: 'cf' },
        { key: 'aviso', group: '', label: 'Aviso SAP', type: 'aviso' },
        { key: 'obs', group: '', label: 'Observaciones', type: 'obs' }
      ],
      rows: rec.pulleys.map((p, idx) => ({
        item: String(p.item ?? idx + 1),
        elemento: p.elemento || '',
        laVib: p.laVib ?? '', laTemp: p.laTemp ?? '', laCf: p.laCf ?? '',
        lbVib: p.lbVib ?? '', lbTemp: p.lbTemp ?? '', lbCf: p.lbCf ?? '',
        aviso: p.aviso || '', obs: p.obs || ''
      }))
    });
  }
  if (Array.isArray(rec.points) && rec.points.length) {
    sections.push({
      id: 'sec-points',
      title: 'Registro por Puntos — Motor y Reductor',
      columns: [
        { key: 'componente', group: '', label: 'Componente', type: 'text' },
        { key: 'punto', group: '', label: 'Punto', type: 'text' },
        { key: 'vib', group: '', label: 'Valor Global (mm/s)', type: 'vib' },
        { key: 'temp', group: '', label: 'Temperatura (°C)', type: 'temp' },
        { key: 'aviso', group: '', label: 'Aviso SAP', type: 'aviso' },
        { key: 'obs', group: '', label: 'Observaciones', type: 'obs' }
      ],
      rows: rec.points.map((pt) => ({
        componente: pt.componente || '',
        punto: pt.punto || '',
        vib: pt.vib ?? '',
        temp: pt.temp ?? '',
        aviso: pt.aviso || '',
        obs: pt.obs || ''
      }))
    });
  }
  rec.sections = sections.length ? sections : buildDefaultSections();
}

function getRowIdentity(sec, row, idx) {
  const textCols = (sec.columns || []).filter((c) => c.type === 'text');
  const parts = textCols.map((c) => String(row[c.key] || '').trim()).filter(Boolean);
  return parts.length ? parts.join(' — ') : `Fila ${idx + 1}`;
}

function findPrevRow(prevRec, secIdx, sec, row, rowIdx) {
  if (!prevRec) return null;
  ensureSections(prevRec);
  const prevSec = (prevRec.sections || []).find((s) => s.title === sec.title) || (prevRec.sections || [])[secIdx];
  if (!prevSec || !Array.isArray(prevSec.rows)) return null;
  const id = getRowIdentity(sec, row, rowIdx).toLowerCase();
  const byId = prevSec.rows.find((r, i) => getRowIdentity(prevSec, r, i).toLowerCase() === id);
  return byId || prevSec.rows[rowIdx] || null;
}

function createBlankRecord(mh, template = null) {
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  let sections;
  if (template) {
    ensureSections(template);
    sections = (template.sections || []).map((sec, sIdx) => ({
      id: sec.id || `sec-${sIdx}`,
      title: sec.title || `Tabla ${sIdx + 1}`,
      columns: (sec.columns || []).map((c) => ({ ...c })),
      rows: (sec.rows || []).map((r) => {
        const blank = {};
        (sec.columns || []).forEach((c) => {
          blank[c.key] = c.type === 'text' ? (r[c.key] ?? '') : '';
        });
        return blank;
      })
    }));
  } else {
    sections = buildDefaultSections();
  }

  return {
    id: `M-${Date.now()}`,
    equipo: mh,
    area: $('mtArea').value || (activosMap[mh] && activosMap[mh].area) || '',
    grupoIso: $('mtGrupoIso').value || 'G2',
    fecha: iso,
    programa: '',
    om: '',
    instrumento: 'Fluke 805 FC / HIKMICRO G31',
    medidoPor: (window.MonconAuth && window.MonconAuth.profile && window.MonconAuth.profile.nombre) || '',
    evento: '',
    sections,
    updatedAt: Date.now()
  };
}

// ============================================================================
// Evaluación Automática (Veredicto A1 / A2)
// ============================================================================
function evaluateVerdict() {
  if (!activeRecord) return;
  ensureSections(activeRecord);
  const g = $('mtGrupoIso').value || 'G2';
  let maxLevel = 0;
  let a1Count = 0;
  let a2Count = 0;
  let sharpRiseCount = 0;

  (activeRecord.sections || []).forEach((sec, sIdx) => {
    const metricCols = (sec.columns || []).filter((c) => c.type === 'vib' || c.type === 'temp' || c.type === 'cf');
    (sec.rows || []).forEach((row, rIdx) => {
      const prevRow = findPrevRow(prevRecord, sIdx, sec, row, rIdx);
      metricCols.forEach((col) => {
        const cur = row[col.key];
        const prev = prevRow ? prevRow[col.key] : null;
        const ev = evalMetric(col.type, cur, g);
        if (ev.level > maxLevel) maxLevel = ev.level;
        if (ev.level === 3) a1Count++;
        if (ev.level === 4) a2Count++;
        const c = parseNum(cur);
        const p = parseNum(prev);
        if (c !== null && p !== null && p > 0 && ((c - p) / p) >= 0.30 && ev.level >= 2) {
          sharpRiseCount++;
        }
      });
    });
  });

  const banner = $('mtVerdictBanner');
  const title = $('mtVerdictTitle');
  const sub = $('mtVerdictSub');
  const badge = $('mtVerdictBadge');

  if (a2Count > 0) {
    banner.className = 'rounded-xl border border-rose-300 bg-rose-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-rose-900 mt-0.5';
    title.textContent = 'AMERITA INFORME URGENTE — Aviso SAP A2';
    sub.className = 'text-xs text-rose-700 mt-0.5';
    sub.textContent = `${a2Count} medición(es) en nivel Inaceptable/Detención${a1Count ? ` y ${a1Count} en nivel A1` : ''}. Emitir informe técnico OM y aviso A2.`;
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-rose-600 text-white';
    badge.textContent = 'INFORME URGENTE · A2';
  } else if (a1Count > 0 || sharpRiseCount > 0) {
    banner.className = 'rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-amber-900 mt-0.5';
    title.textContent = 'AMERITA INFORME / SEGUIMIENTO — Aviso SAP A1';
    sub.className = 'text-xs text-amber-800 mt-0.5';
    sub.textContent = `${a1Count} punto(s) en Insatisfactorio/Alerta${sharpRiseCount ? ` y ${sharpRiseCount} alza(s) brusca(s) ≥30%` : ''}. Evaluar informe OM y acotar ciclo.`;
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-amber-500 text-slate-950';
    badge.textContent = 'AMERITA INFORME · A1';
  } else if (maxLevel > 0) {
    banner.className = 'rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-emerald-900 mt-0.5';
    title.textContent = 'NO AMERITA INFORME — Valores en rango normal';
    sub.className = 'text-xs text-emerald-700 mt-0.5';
    sub.textContent = 'Mantener monitoreo de acuerdo a ciclo normal de medición (Sin aviso SAP).';
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-emerald-600 text-white';
    badge.textContent = 'SIN AVISO · CICLO NORMAL';
  } else {
    banner.className = 'rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-slate-900 mt-0.5';
    title.textContent = `${currentMh || 'Equipo'} — Ingresa mediciones o carga un Excel`;
    sub.className = 'text-xs text-slate-500 mt-0.5';
    sub.textContent = 'Los umbrales ISO, CF+, temperatura y tendencia se evalúan en tiempo real.';
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-slate-200 text-slate-700';
    badge.textContent = 'SIN DATOS';
  }
}

// ============================================================================
// Renderizado Dinámico de Secciones (fiel al diseño del Excel)
// ============================================================================
function buildSectionThead(columns, hasAvisoCol) {
  const hasGroups = columns.some((c) => c.group && c.group.trim() !== '');
  if (!hasGroups) {
    const ths = columns.map((c) => {
      const align = (c.type === 'vib' || c.type === 'temp' || c.type === 'cf' || c.type === 'aviso') ? 'text-center' : 'text-left';
      return `<th class="py-2 px-2 ${align} border-b border-slate-200 whitespace-nowrap">${escapeHtml(c.label)}</th>`;
    }).join('');
    const extraEstado = hasAvisoCol ? '' : '<th class="py-2 px-2 text-center border-b border-slate-200 whitespace-nowrap">Estado / SAP</th>';
    return `<tr class="text-[11px] font-bold text-slate-600 bg-slate-50">${ths}${extraEstado}<th class="py-2 px-1 border-b border-slate-200 w-8"></th></tr>`;
  }

  // Cabecera agrupada de 2 filas (igual que el Excel con celdas combinadas)
  const row1 = [];
  const row2 = [];
  let i = 0;
  while (i < columns.length) {
    const col = columns[i];
    if (!col.group) {
      const align = (col.type === 'vib' || col.type === 'temp' || col.type === 'cf' || col.type === 'aviso') ? 'text-center' : 'text-left';
      row1.push(`<th rowspan="2" class="py-2 px-2 ${align} border-b border-r border-slate-200 whitespace-nowrap">${escapeHtml(col.label)}</th>`);
      i++;
    } else {
      const grp = col.group;
      let span = 0;
      while (i + span < columns.length && columns[i + span].group === grp) {
        row2.push(`<th class="py-1.5 px-1.5 text-center border-b border-r border-slate-200 whitespace-nowrap">${escapeHtml(columns[i + span].label)}</th>`);
        span++;
      }
      row1.push(`<th colspan="${span}" class="py-1.5 px-2 text-center border-b border-r border-slate-200 bg-slate-100/80 font-extrabold text-slate-700">${escapeHtml(grp)}</th>`);
      i += span;
    }
  }
  if (!hasAvisoCol) {
    row1.push('<th rowspan="2" class="py-2 px-2 text-center border-b border-r border-slate-200 whitespace-nowrap">Estado / SAP</th>');
  }
  row1.push('<th rowspan="2" class="py-2 px-1 border-b border-slate-200 w-8"></th>');

  return `
    <tr class="text-[11px] font-bold text-slate-600 bg-slate-50">${row1.join('')}</tr>
    <tr class="text-[10px] font-bold text-slate-500 bg-slate-50">${row2.join('')}</tr>
  `;
}

function isRedundantAreaEquipoCol(col) {
  return col && col.type === 'text' && !col.group && /^(área|area|equipo|tag)$/i.test(String(col.label || '').trim());
}

function getCleanVisibleCols(cols) {
  let seenObs = false;
  return (cols || []).filter((c) => {
    if (isRedundantAreaEquipoCol(c)) return false;
    if (c.type === 'obs') {
      if (seenObs) return false;
      seenObs = true;
    }
    return true;
  });
}

let activeObsTarget = null;
function openObsModal(sIdx, rIdx, cKey, rowLabel) {
  const modal = $('mtObsModal');
  const txt = $('mtObsModalText');
  const sub = $('mtObsModalSub');
  if (!modal || !txt || !activeRecord) return;
  const sec = activeRecord.sections && activeRecord.sections[sIdx];
  const row = sec && sec.rows && sec.rows[rIdx];
  if (!row) return;
  activeObsTarget = { sIdx, rIdx, cKey };
  if (sub) sub.textContent = `${sec.title || 'Medición'} · ${rowLabel || `Fila ${rIdx + 1}`}`;
  txt.value = row[cKey] ?? '';
  modal.classList.remove('hidden');
  setTimeout(() => txt.focus(), 20);
}

function closeObsModal() {
  const modal = $('mtObsModal');
  if (modal) modal.classList.add('hidden');
  activeObsTarget = null;
}

function renderTables() {
  const container = $('mtSectionsContainer');
  if (!container || !activeRecord) return;
  ensureSections(activeRecord);
  const g = $('mtGrupoIso').value || 'G2';
  container.innerHTML = '';

  const prevDateTxt = prevRecord && prevRecord.fecha ? formatDisplayDate(prevRecord.fecha) : '';

  (activeRecord.sections || []).forEach((sec, sIdx) => {
    const cols = sec.columns || [];
    const visibleCols = getCleanVisibleCols(cols);
    const rows = sec.rows || [];
    const hasAvisoCol = visibleCols.some((c) => c.type === 'aviso');
    const metricCols = visibleCols.filter((c) => c.type === 'vib' || c.type === 'temp' || c.type === 'cf');

    const sectionEl = document.createElement('section');
    sectionEl.className = 'bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3';

    const rowsHtml = rows.map((row, rIdx) => {
      const prevRow = findPrevRow(prevRecord, sIdx, sec, row, rIdx);
      let maxSev = 0;
      let worstEv = { level: 0, state: 'S/M', sap: '', cls: '' };

      metricCols.forEach((mc) => {
        const ev = evalMetric(mc.type, row[mc.key], g);
        if (ev.level > maxSev) {
          maxSev = ev.level;
          worstEv = ev;
        }
      });
      const sugSap = maxSev === 4 ? 'A2' : (maxSev === 3 ? 'A1' : '—');

      const tds = visibleCols.map((col) => {
        const val = row[col.key] ?? '';
        if (col.type === 'vib' || col.type === 'temp' || col.type === 'cf') {
          const ev = evalMetric(col.type, val, g);
          const prevRaw = prevRow ? prevRow[col.key] : null;
          const prevNum = parseNum(prevRaw);
          const trB = trendBadge(val, prevRaw);
          const prevTxt = prevNum !== null
            ? `<div class="text-[9px] text-slate-400 leading-tight" title="Medición anterior${prevDateTxt ? ` (${prevDateTxt})` : ''}">Ant: ${prevNum}</div>`
            : '';
          return `<td class="py-1.5 px-1 text-center align-top">
            <input data-sidx="${sIdx}" data-ridx="${rIdx}" data-ckey="${escapeHtml(col.key)}" data-mtype="${col.type}" value="${escapeHtml(val)}" placeholder="S/M"
              class="val-input rounded-lg bg-white border border-slate-300 px-1.5 py-1 text-xs text-slate-900 focus:outline-none focus:border-blue-500 ${ev.cls}" />
            ${prevTxt}
            <div class="mt-0.5" data-trend-slot="1">${trB}</div>
          </td>`;
        }
        if (col.type === 'aviso') {
          return `<td class="py-1.5 px-1.5 text-center align-top">
            <input data-sidx="${sIdx}" data-ridx="${rIdx}" data-ckey="${escapeHtml(col.key)}" value="${escapeHtml(val)}" placeholder="${sugSap}"
              class="w-20 rounded-lg bg-white border border-slate-300 px-2 py-1 text-xs text-center font-semibold text-amber-800 focus:outline-none focus:border-blue-500" />
          </td>`;
        }
        if (col.type === 'obs') {
          const rowIdLbl = getRowIdentity(sec, row, rIdx);
          return `<td class="py-1.5 px-1.5 align-top">
            <div class="flex items-center gap-1 min-w-[165px]">
              <input data-sidx="${sIdx}" data-ridx="${rIdx}" data-ckey="${escapeHtml(col.key)}" data-obs-open="1" data-row-label="${escapeHtml(rowIdLbl)}" value="${escapeHtml(val)}" placeholder="Observaciones..." readonly title="Haz clic para ver o editar la observación completa"
                class="w-full cursor-pointer rounded-lg bg-white border border-slate-300 px-2 py-1 text-xs text-slate-800 hover:border-blue-400 focus:outline-none focus:border-blue-500 truncate" />
              <button type="button" data-obs-btn="1" data-sidx="${sIdx}" data-ridx="${rIdx}" data-ckey="${escapeHtml(col.key)}" data-row-label="${escapeHtml(rowIdLbl)}" title="Abrir observación completa"
                class="shrink-0 px-1.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-500 hover:text-blue-600 border border-slate-200 text-[10px] transition">
                <i class="fa-solid fa-up-right-and-down-left-from-center"></i>
              </button>
            </div>
          </td>`;
        }
        // text (componente, elemento, punto, item)
        const isNarrow = col.width === 'w-12' || /^(n°|items?|#)$/i.test(col.label);
        return `<td class="py-1.5 px-1.5 align-top">
          <input data-sidx="${sIdx}" data-ridx="${rIdx}" data-ckey="${escapeHtml(col.key)}" value="${escapeHtml(val)}"
            class="${isNarrow ? 'w-12 text-center' : 'w-full min-w-[95px]'} rounded-lg bg-slate-50 border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-900 focus:bg-white focus:outline-none focus:border-blue-500" />
        </td>`;
      }).join('');

      const extraEstado = hasAvisoCol ? '' : `<td class="py-1.5 px-2 text-center align-top">
        <span class="inline-block px-2 py-0.5 rounded-full text-[10px] border ${worstEv.cls || 'border-slate-200 text-slate-500 bg-slate-50'}">${worstEv.state}${worstEv.level >= 3 ? ' · ' + sugSap : ''}</span>
      </td>`;

      const delBtn = `<td class="py-1.5 px-1 text-center align-top">
        <button type="button" data-del-sidx="${sIdx}" data-del-ridx="${rIdx}" title="Eliminar fila"
          class="text-slate-400 hover:text-rose-600 p-1 rounded transition"><i class="fa-solid fa-xmark"></i></button>
      </td>`;

      return `<tr class="hover:bg-slate-50/80">${tds}${extraEstado}${delBtn}</tr>`;
    }).join('');

    sectionEl.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-sm font-extrabold text-slate-900">
            <i class="fa-solid ${sIdx === 0 ? 'fa-circle-nodes text-blue-600' : 'fa-gears text-amber-600'} mr-1.5"></i>${escapeHtml(sec.title || `Sección ${sIdx + 1}`)}
            <span class="ml-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">${rows.length} filas</span>
          </h2>
          <p class="text-[11px] text-slate-500">Deja vacío para <strong>S/M</strong>.${prevDateTxt ? ` Comparando contra medición anterior: <strong>${escapeHtml(prevDateTxt)}</strong>.` : ''} Los íconos <span class="text-rose-600 font-bold">▲</span> / <span class="text-emerald-600 font-bold">▼</span> muestran la variación.</p>
        </div>
        <button type="button" data-add-row-sidx="${sIdx}" data-roles="administrador,analista"
          class="text-xs px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-semibold">
          <i class="fa-solid fa-plus mr-1"></i>Agregar Fila
        </button>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-xs text-left border-collapse" data-no-auto-paginate="true">
          <thead>${buildSectionThead(visibleCols, hasAvisoCol)}</thead>
          <tbody class="divide-y divide-slate-200">${rowsHtml}</tbody>
        </table>
      </div>
    `;

    container.appendChild(sectionEl);
  });

  // Bind inputs (actualización en tiempo real al escribir + re-render al confirmar)
  container.querySelectorAll('input[data-sidx]').forEach((inp) => {
    if (inp.dataset.mtype) {
      inp.addEventListener('input', () => {
        const sIdx = Number(inp.dataset.sidx);
        const rIdx = Number(inp.dataset.ridx);
        const cKey = inp.dataset.ckey;
        const mType = inp.dataset.mtype;
        const val = inp.value.trim();
        const sec = activeRecord.sections[sIdx];
        const row = sec.rows[rIdx];
        row[cKey] = val;

        const ev = evalMetric(mType, val, $('mtGrupoIso').value || 'G2');
        inp.classList.remove('sev-bueno', 'sev-satisfactorio', 'sev-insatisfactorio', 'sev-inaceptable');
        if (ev.cls) inp.classList.add(ev.cls);

        const prevRow = findPrevRow(prevRecord, sIdx, sec, row, rIdx);
        const slot = inp.parentElement && inp.parentElement.querySelector('[data-trend-slot]');
        if (slot) slot.innerHTML = trendBadge(val, prevRow ? prevRow[cKey] : null);
        evaluateVerdict();
      });
    }
    inp.addEventListener('change', () => {
      const sIdx = Number(inp.dataset.sidx);
      const rIdx = Number(inp.dataset.ridx);
      const cKey = inp.dataset.ckey;
      activeRecord.sections[sIdx].rows[rIdx][cKey] = inp.value.trim();
      renderTables();
      evaluateVerdict();
      populateChartPointSelector();
      renderChart();
    });
  });

  // Bind abrir modal de observación completa
  container.querySelectorAll('[data-obs-open], [data-obs-btn]').forEach((el) => {
    el.addEventListener('click', () => {
      openObsModal(Number(el.dataset.sidx), Number(el.dataset.ridx), el.dataset.ckey, el.dataset.rowLabel || '');
    });
  });

  // Bind add row
  container.querySelectorAll('button[data-add-row-sidx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sIdx = Number(btn.dataset.addRowSidx);
      const sec = activeRecord.sections[sIdx];
      const newRow = {};
      (sec.columns || []).forEach((c) => { newRow[c.key] = ''; });
      sec.rows.push(newRow);
      renderTables();
      populateChartPointSelector();
    });
  });

  // Bind delete row
  container.querySelectorAll('button[data-del-sidx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sIdx = Number(btn.dataset.delSidx);
      const rIdx = Number(btn.dataset.delRidx);
      activeRecord.sections[sIdx].rows.splice(rIdx, 1);
      renderTables();
      evaluateVerdict();
      populateChartPointSelector();
      renderChart();
    });
  });
}

// ============================================================================
// Gráfico de Tendencia Histórica (dinámico para cualquier componente/columna)
// ============================================================================
const CHART_PALETTE = [
  '#ef4444', // rojo
  '#06b6d4', // cyan
  '#f59e0b', // ámbar
  '#10b981', // esmeralda
  '#8b5cf6', // violeta
  '#ec4899', // rosa
  '#3b82f6', // azul
  '#f97316'  // naranjo
];

function populateChartPointSelector() {
  const sel = $('mtChartPoint');
  if (!sel || !activeRecord) return;
  ensureSections(activeRecord);
  const prevChoice = sel.value;
  sel.innerHTML = '';

  const autoOpt = document.createElement('option');
  autoOpt.value = '__changed__';
  autoOpt.textContent = '★ Puntos con variaciones vs. medición anterior (Multi-línea)';
  sel.appendChild(autoOpt);

  (activeRecord.sections || []).forEach((sec, sIdx) => {
    const groups = new Set();
    (sec.columns || []).forEach((c) => {
      if (c.type === 'vib' || c.type === 'temp' || c.type === 'cf') {
        groups.add(c.group || '');
      }
    });
    const groupList = Array.from(groups);
    (sec.rows || []).forEach((row, rIdx) => {
      const label = getRowIdentity(sec, row, rIdx);
      if (groupList.length <= 1) {
        const opt = document.createElement('option');
        opt.value = `SEC::${sIdx}::${rIdx}::${groupList[0] || ''}`;
        opt.textContent = `${label}`;
        sel.appendChild(opt);
      } else {
        groupList.forEach((grp) => {
          const opt = document.createElement('option');
          opt.value = `SEC::${sIdx}::${rIdx}::${grp}`;
          opt.textContent = grp ? `${label} — ${grp}` : label;
          sel.appendChild(opt);
        });
      }
    });
  });

  if (prevChoice && Array.from(sel.options).some((o) => o.value === prevChoice)) {
    sel.value = prevChoice;
  } else {
    sel.value = '__changed__';
  }
}

function extractMetricFromRecord(rec, secTitle, sIdx, targetIdentity, rIdx, metric, grpName) {
  ensureSections(rec);
  const sec = (rec.sections || []).find((s) => s.title === secTitle) || (rec.sections || [])[sIdx];
  if (!sec) return null;
  const row = (sec.rows || []).find((r, i) => getRowIdentity(sec, r, i).toLowerCase() === targetIdentity) || (sec.rows || [])[rIdx];
  if (!row) return null;
  const col = (sec.columns || []).find((c) => c.type === metric && (!grpName || c.group === grpName));
  return col ? parseNum(row[col.key]) : null;
}

function renderChart() {
  const canvas = $('mtTrendChart');
  if (!canvas || typeof Chart === 'undefined' || !activeRecord) return;

  const key = $('mtChartPoint').value || '__changed__';
  const metric = $('mtChartMetric').value || 'vib';
  const g = $('mtGrupoIso').value || 'G2';
  const rules = (SEVERITY_RULES[g] || SEVERITY_RULES.G2)[metric];

  const ordered = [...historyList];
  if (!ordered.some((r) => r.id === activeRecord.id)) ordered.push(activeRecord);
  ordered.sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));

  const chartFrom = ($('mtChartFrom') && $('mtChartFrom').value) || '';
  const chartTo = ($('mtChartTo') && $('mtChartTo').value) || '';
  const rangeLimit = Number(($('mtChartRange') && $('mtChartRange').value) || 0);

  let slice = ordered;
  if (chartFrom || chartTo) {
    slice = ordered.filter((r) => {
      const f = r && r.fecha ? r.fecha : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
      if (chartFrom && f < chartFrom) return false;
      if (chartTo && f > chartTo) return false;
      return true;
    });
    if (rangeLimit > 0) slice = slice.slice(-rangeLimit);
  } else if (rangeLimit > 0) {
    const activePos = ordered.findIndex((r) => r.id === activeRecord.id);
    const endIdx = activePos >= 0 ? activePos + 1 : ordered.length;
    slice = ordered.slice(Math.max(0, endIdx - rangeLimit), endIdx);
  }

  const labels = slice.map((rec) => {
    const fTxt = formatDisplayDate(rec.fecha);
    return `${rec.esLineaBase ? '[BASE] ' : ''}${rec.evento ? `${fTxt} (${rec.evento.slice(0, 14)})` : fTxt}`;
  });

  const cs = getComputedStyle(document.documentElement);
  const cssVar = (name, fb) => cs.getPropertyValue(name).trim() || fb;
  const cAccent = cssVar('--mp-accent', '#06b6d4');
  const cAccentBg = cssVar('--mp-accent-bg', 'rgba(6, 182, 212, 0.14)');
  const cWarn = cssVar('--status-warn', '#f59e0b');
  const cCrit = cssVar('--status-crit', '#ef4444');
  const cMuted = cssVar('--mp-text-muted', '#94a3b8');
  const cGrid = cssVar('--mp-border', 'rgba(255, 255, 255, 0.08)');

  const datasets = [];

  if (key === '__changed__') {
    ensureSections(activeRecord);
    const changed = [];
    const fallbackTop = [];

    (activeRecord.sections || []).forEach((sec, sIdx) => {
      const metricCols = (sec.columns || []).filter((c) => c.type === metric);
      (sec.rows || []).forEach((row, rIdx) => {
        const idLabel = getRowIdentity(sec, row, rIdx);
        const targetId = idLabel.toLowerCase();
        const prevRow = findPrevRow(prevRecord, sIdx, sec, row, rIdx);

        metricCols.forEach((col) => {
          const cur = parseNum(row[col.key]);
          if (cur === null) return;
          const fullLabel = col.group ? `${idLabel} — ${col.group}` : idLabel;
          const ev = evalMetric(metric, cur, g);
          fallbackTop.push({ secTitle: sec.title, sIdx, targetId, rIdx, grpName: col.group || '', label: fullLabel, cur, diff: 0, score: cur + ev.level * 10 });

          const prev = prevRow ? parseNum(prevRow[col.key]) : null;
          if (prev !== null && cur !== prev) {
            const absDiff = Math.abs(cur - prev);
            const pctDiff = prev !== 0 ? Math.abs((cur - prev) / prev) : absDiff;
            const diff = Math.round((cur - prev) * 100) / 100;
            changed.push({
              secTitle: sec.title,
              sIdx,
              targetId,
              rIdx,
              grpName: col.group || '',
              label: fullLabel,
              diff,
              score: (absDiff + pctDiff * 5) * (ev.level >= 3 ? 2 : 1)
            });
          }
        });
      });
    });

    changed.sort((a, b) => b.score - a.score);
    let selected = changed.slice(0, 6);
    if (!selected.length) {
      fallbackTop.sort((a, b) => b.score - a.score);
      selected = fallbackTop.slice(0, 4);
    }

    selected.forEach((item, idx) => {
      const color = CHART_PALETTE[idx % CHART_PALETTE.length];
      const diffTxt = item.diff > 0 ? ` (▲+${item.diff})` : item.diff < 0 ? ` (▼${item.diff})` : '';
      datasets.push({
        label: `${item.label}${diffTxt}`,
        data: slice.map((rec) => extractMetricFromRecord(rec, item.secTitle, item.sIdx, item.targetId, item.rIdx, metric, item.grpName)),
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
    const [, sIdxStr, rIdxStr, grpName] = key.split('::');
    const sIdx = Number(sIdxStr);
    const rIdx = Number(rIdxStr);
    const activeSec = (activeRecord.sections || [])[sIdx];
    const activeRow = activeSec && activeSec.rows && activeSec.rows[rIdx];
    const targetIdentity = activeSec && activeRow ? getRowIdentity(activeSec, activeRow, rIdx).toLowerCase() : '';
    const values = slice.map((rec) => activeSec
      ? extractMetricFromRecord(rec, activeSec.title, sIdx, targetIdentity, rIdx, metric, grpName)
      : null);

    datasets.push({
      label: $('mtChartPoint').selectedOptions[0]?.textContent || 'Punto',
      data: values,
      borderColor: cAccent,
      backgroundColor: cAccentBg,
      tension: 0.25,
      fill: true,
      spanGaps: true,
      pointRadius: 4
    });
  }

  if (rules) {
    datasets.push(
      {
        label: `Límite A1 (${rules.satisf})`,
        data: labels.map(() => rules.satisf),
        borderColor: cWarn,
        borderDash: [6, 4],
        pointRadius: 0,
        borderWidth: 1.5
      },
      {
        label: `Límite A2 (${rules.insat})`,
        data: labels.map(() => rules.insat),
        borderColor: cCrit,
        borderDash: [6, 4],
        pointRadius: 0,
        borderWidth: 1.5
      }
    );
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
// Carga / Guardado Firebase
// ============================================================================
function loadRecordIntoForm(rec) {
  activeRecord = JSON.parse(JSON.stringify(rec));
  ensureSections(activeRecord);

  const idx = historyList.findIndex((r) => r.id === rec.id);
  if (activeRecord.esLineaBase) {
    prevRecord = null;
  } else if (idx >= 0) {
    prevRecord = historyList.slice(idx + 1).find((r) => countNumericValues(r) > 0) || historyList[idx + 1] || null;
  } else {
    prevRecord = historyList.find((r) => r.id !== rec.id && countNumericValues(r) > 0) || (historyList[0] && historyList[0].id !== rec.id ? historyList[0] : null);
  }
  if (prevRecord) ensureSections(prevRecord);

  $('mtGrupoIso').value = activeRecord.grupoIso || 'G2';
  if (activeRecord.area) $('mtArea').value = activeRecord.area;
  $('mtFecha').value = activeRecord.fecha || '';
  $('mtPrograma').value = activeRecord.programa || '';
  $('mtOm').value = activeRecord.om || '';
  $('mtInstrumento').value = activeRecord.instrumento || 'Fluke 805 FC / HIKMICRO G31';
  $('mtMedidoPor').value = activeRecord.medidoPor || '';
  $('mtEvento').value = activeRecord.evento || '';
  if ($('mtBaselineCheck')) $('mtBaselineCheck').checked = Boolean(activeRecord.esLineaBase);

  renderSeverityReference();
  renderTables();
  evaluateVerdict();
  populateChartPointSelector();
  renderChart();
}

function refreshHistorySelect() {
  const sel = $('mtHistorySelect');
  sel.innerHTML = '';
  if (!historyList.length) {
    sel.innerHTML = '<option value="">Sin mediciones previas (nueva)</option>';
    return;
  }
  historyList.forEach((r) => {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = `${r.fecha || 'Sin fecha'} · PMS ${r.programa || '—'} · OM ${r.om || '—'}${r.evento ? ' · ' + r.evento : ''}`;
    sel.appendChild(opt);
  });
  if (activeRecord) sel.value = activeRecord.id;
}

function countNumericValues(rec) {
  if (!rec) return 0;
  ensureSections(rec);
  let count = 0;
  (rec.sections || []).forEach((sec) => {
    const metricCols = (sec.columns || []).filter((c) => c.type === 'vib' || c.type === 'temp' || c.type === 'cf');
    (sec.rows || []).forEach((row) => {
      metricCols.forEach((col) => {
        if (parseNum(row[col.key]) !== null) count++;
      });
    });
  });
  return count;
}

async function selectEquipo(mh, preferredRecordId = '') {
  const clean = String(mh || '').trim().toUpperCase();
  if (!MH_RE.test(clean)) return;
  currentMh = clean;
  $('mtEquipoInput').value = clean;
  $('mtEquipoSuggest').classList.add('hidden');

  const act = activosMap[clean];
  if (act && act.area) $('mtArea').value = act.area;

  try {
    const snap = await get(ref(db, `${NODE_TAG}/${clean}`));
    const raw = snap.val() || {};
    historyList = Object.values(raw).filter((x) => x && x.id).sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  } catch (e) {
    historyList = [];
  }

  refreshHistorySelect();
  if (historyList.length) {
    const preferred = preferredRecordId ? historyList.find((r) => r.id === preferredRecordId) : null;
    const withData = historyList.find((r) => countNumericValues(r) > 0);
    loadRecordIntoForm(preferred || withData || historyList[0]);
  } else {
    loadRecordIntoForm(createBlankRecord(clean));
  }
}

async function saveCurrentRecord() {
  const inputMh = ($('mtEquipoInput') && $('mtEquipoInput').value || '').trim().toUpperCase();
  if ((!currentMh || !MH_RE.test(currentMh)) && MH_RE.test(inputMh)) {
    currentMh = inputMh;
  }
  if (!currentMh || !MH_RE.test(currentMh) || !activeRecord) {
    notify('Selecciona o escribe un código MH válido primero.', 'warning');
    return;
  }
  activeRecord.equipo = currentMh;
  activeRecord.area = $('mtArea').value || '';
  activeRecord.grupoIso = $('mtGrupoIso').value || 'G2';
  activeRecord.fecha = $('mtFecha').value || '';
  activeRecord.programa = $('mtPrograma').value.trim();
  activeRecord.om = $('mtOm').value.trim();
  activeRecord.instrumento = $('mtInstrumento').value.trim();
  activeRecord.medidoPor = $('mtMedidoPor').value.trim();
  activeRecord.evento = $('mtEvento').value.trim();
  activeRecord.esLineaBase = Boolean($('mtBaselineCheck') && $('mtBaselineCheck').checked);
  activeRecord.updatedAt = Date.now();

  const cleanId = String(activeRecord.id).replace(/[.#$\[\]\/]/g, '-');
  activeRecord.id = cleanId;
  const cleanPayload = JSON.parse(JSON.stringify(activeRecord));

  const btn = $('mtBtnSave');
  if (btn) btn.disabled = true;
  try {
    await set(ref(db, `${NODE_TAG}/${currentMh}/${cleanId}`), cleanPayload);
    if (window.MonconAudit && window.MonconAudit.log) {
      window.MonconAudit.log('mediciones_tag', 'guardar_medicion', currentMh, `Fecha ${activeRecord.fecha} · OM ${activeRecord.om || '—'}`);
    }
    notify(`Medición de ${currentMh} guardada correctamente.`, 'success');
    await selectEquipo(currentMh);
  } catch (err) {
    console.error('Error guardando medición por TAG:', err);
    const msg = err && err.code === 'PERMISSION_DENIED'
      ? 'Firebase rechazó guardar por permisos. Verifica tu rol o publica firebase-rules.json.'
      : `No se pudo guardar en Firebase: ${(err && err.message) || 'error desconocido'}`;
    notify(msg, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ============================================================================
// Importador Inteligente de Excel (.xlsx/.xls) y CSV — Fiel al diseño del Excel
// ============================================================================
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
    let dd = Number(m[1]);
    let mm = Number(m[2]);
    const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
    if (mm > 12 && dd <= 12) {
      const tmp = dd; dd = mm; mm = tmp;
    }
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }
  return s;
}

function nextNonEmpty(row, startIdx, maxOffset = 5) {
  for (let k = 1; k <= maxOffset; k++) {
    const v = row[startIdx + k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

function sheetToUnmergedGrid(ws) {
  const grid = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
  const merges = ws['!merges'] || [];
  merges.forEach((m) => {
    const topVal = grid[m.s.r] && grid[m.s.r][m.s.c];
    if (topVal === undefined || topVal === null || String(topVal).trim() === '') return;
    const isNumeric = typeof topVal === 'number' || /^\d+([.,]\d+)?$/.test(String(topVal).trim());
    // Propagar merges horizontales (cabeceras agrupadas) y verticales en columnas de texto (nombres de componentes)
    for (let r = m.s.r; r <= m.e.r; r++) {
      if (!grid[r]) grid[r] = [];
      for (let c = m.s.c; c <= m.e.c; c++) {
        if (r === m.s.r && c === m.s.c) continue;
        if (!isNumeric || r === m.s.r) {
          if (grid[r][c] === undefined || grid[r][c] === '') {
            grid[r][c] = topVal;
          }
        }
      }
    }
  });
  return grid.map((row) => (row || []).map((c) => {
    if (c === null || c === undefined) return '';
    if (typeof c === 'number') return Number.isFinite(c) ? Math.round(c * 10000) / 10000 : '';
    return String(c).trim();
  }));
}

function classifyColumnType(groupText, labelText) {
  const combined = `${groupText} ${labelText}`.toLowerCase();
  if (/(°\s*c|temp|temperatura)/i.test(combined)) return 'temp';
  if (/(cf\+|cf\b|cojinete|rodamiento|ge\b|acel)/i.test(combined)) return 'cf';
  if (/(mm\/s|vib|vibraci[oó]n|vel|valor\s*global|global|rms|\bh\b|\bv\b|\ba\b|horiz|vert|axial)/i.test(combined)) return 'vib';
  if (/(aviso|sap|estado|severidad|condici[oó]n)/i.test(combined)) return 'aviso';
  if (/(obs|observaci|comentario|nota)/i.test(combined)) return 'obs';
  return 'text';
}

function isHeaderKeyword(cellText) {
  const s = String(cellText || '').trim();
  if (!s || s.length > 45) return false;
  return /^(item|n°|nro|#|elemento|componente|punto|posici[oó]n|descanso|pulley|polea|equipo|tag|mm\/s|vib.*|vibraci[oó]n|valor.*|global|rms|°c|temp.*|temperatura|cf\+?|ge|l\/a.*|l\/b.*|lado.*|aviso.*|sap|estado|severidad|obs.*|observaciones|esquema|h|v|a)$/i.test(s);
}

function isTableHeaderRow(row) {
  let hits = 0;
  let nonEmpty = 0;
  for (let c = 0; c < row.length; c++) {
    const v = String(row[c] ?? '').trim();
    if (!v) continue;
    nonEmpty++;
    if (isHeaderKeyword(v)) hits++;
  }
  return nonEmpty >= 3 && hits >= 2;
}

function isSubHeaderRow(row) {
  let metricHits = 0;
  let nonEmpty = 0;
  for (let c = 0; c < row.length; c++) {
    const v = String(row[c] ?? '').trim();
    if (!v) continue;
    nonEmpty++;
    if (/^(mm\/s|°c|temp|cf\+?|ge|vib|vel|h|v|a|rms|valor|aviso|obs)/i.test(v)) metricHits++;
  }
  return nonEmpty >= 2 && metricHits >= 2;
}

function isLegendOrFooterRow(joined) {
  return /^(tabla\s+de\s+severidad|bueno\s*:|satisfactorio\s*:|insatisfactorio\s*:|inaceptable\s*:|simbolog[ií]a|leyenda|s\/m\s*=|l\/a\s*=)/i.test(joined.trim());
}

function isMetadataRow(joined) {
  return /(fecha\s*(medici[oó]n)?\s*:?|orden\s+de\s+mantenimiento|n°\s*om\b|medido\s+por|n°\s*programa|instrumento\s*:)/i.test(joined);
}

function extractBlocksFromGrid(grid, sheetName, fallbackMh) {
  const blocks = [];
  let cur = null;
  let detectedMh = fallbackMh || '';

  const startNewBlock = () => {
    if (cur && (cur.sections.length || cur.fecha || cur.om)) blocks.push(cur);
    cur = {
      id: `IMP-${Date.now()}-${blocks.length}-${Math.random().toString(36).slice(2, 6)}`,
      equipo: detectedMh || 'MH0000',
      area: $('mtArea').value || '',
      grupoIso: $('mtGrupoIso').value || 'G2',
      fecha: '',
      programa: '',
      om: '',
      instrumento: 'Fluke 805 FC / HIKMICRO G31',
      medidoPor: '',
      evento: '',
      sections: [],
      updatedAt: Date.now()
    };
  };

  let i = 0;
  while (i < grid.length) {
    const row = grid[i] || [];
    const strRow = row.map((c) => String(c ?? '').trim());
    const joined = strRow.filter(Boolean).join(' ').trim();

    if (!joined) {
      i++;
      continue;
    }

    // Intentar detectar código MH en cualquier celda si aún no lo tenemos
    if (!detectedMh || !MH_RE.test(detectedMh)) {
      const mCell = joined.toUpperCase().match(/\bMH\d{3,6}[A-Z]?\b/);
      if (mCell) detectedMh = mCell[0];
    }

    // Inicio explícito de bloque
    if (/REGISTROS?\s+(DE\s+)?VIBRACIONES|MEDICIONES?\s+(DE\s+)?VIBRACIONES|PLANILLA\s+DE\s+MEDICI[OÓ]N/i.test(joined)) {
      startNewBlock();
      i++;
      continue;
    }

    // Metadatos
    if (/Fecha(\s+Medici[oó]n)?/i.test(joined) && !isTableHeaderRow(strRow)) {
      if (!cur || cur.sections.length > 0) startNewBlock();
      const fIdx = strRow.findIndex((c) => /Fecha(\s+Medici[oó]n)?/i.test(c));
      if (fIdx >= 0) {
        const rawF = nextNonEmpty(row, fIdx, 4);
        if (rawF) cur.fecha = normalizeExcelDate(rawF);
      }
      const pIdx = strRow.findIndex((c) => /Programa|PMS/i.test(c));
      if (pIdx >= 0) {
        const rawP = nextNonEmpty(row, pIdx, 4);
        if (rawP) cur.programa = String(rawP);
      }
      i++;
      continue;
    }

    if (/Orden\s+de\s+Mantenimiento|\bOM\b/i.test(joined) && !isTableHeaderRow(strRow)) {
      if (!cur) startNewBlock();
      const oIdx = strRow.findIndex((c) => /Orden\s+de\s+Mantenimiento|\bOM\b/i.test(c));
      if (oIdx >= 0) {
        const rawOm = nextNonEmpty(row, oIdx, 4);
        if (rawOm) cur.om = String(rawOm);
      }
      i++;
      continue;
    }

    if (/Medido\s+por|T[eé]cnico|Inspector/i.test(joined) && !isTableHeaderRow(strRow)) {
      if (!cur) startNewBlock();
      const mIdx = strRow.findIndex((c) => /Medido\s+por|T[eé]cnico|Inspector/i.test(c));
      if (mIdx >= 0) {
        const rawM = nextNonEmpty(row, mIdx, 4);
        if (rawM) cur.medidoPor = String(rawM);
      }
      i++;
      continue;
    }

    if (/Instrumento/i.test(joined) && !isTableHeaderRow(strRow)) {
      if (!cur) startNewBlock();
      const insIdx = strRow.findIndex((c) => /Instrumento/i.test(c));
      if (insIdx >= 0) {
        const rawIns = nextNonEmpty(row, insIdx, 4);
        if (rawIns) cur.instrumento = String(rawIns);
      }
      i++;
      continue;
    }

    // Detectar cabecera de tabla (1 o 2 filas)
    if (isTableHeaderRow(strRow)) {
      if (!cur) startNewBlock();

      // Título de sección: revisar la fila anterior si tenía texto corto no-metadato
      let secTitle = '';
      if (i > 0) {
        const prevJoined = (grid[i - 1] || []).map((c) => String(c ?? '').trim()).filter(Boolean).join(' ').trim();
        if (prevJoined && prevJoined.length <= 90 && !isMetadataRow(prevJoined) && !isTableHeaderRow(grid[i - 1])) {
          secTitle = prevJoined;
        }
      }

      const headerRow1 = strRow;
      let headerRow2 = null;
      let dataStart = i + 1;

      if (i + 1 < grid.length && isSubHeaderRow((grid[i + 1] || []).map((c) => String(c ?? '').trim()))) {
        headerRow2 = (grid[i + 1] || []).map((c) => String(c ?? '').trim());
        dataStart = i + 2;
      }

      // Construir columnas dinámicas exactamente como vienen en el Excel
      const maxCols = Math.max(headerRow1.length, headerRow2 ? headerRow2.length : 0);
      const rawCols = [];
      for (let c = 0; c < maxCols; c++) {
        const h1 = headerRow1[c] || '';
        const h2 = headerRow2 ? (headerRow2[c] || '') : '';
        if (!h1 && !h2) continue;
        // Ignorar columna "Esquema" puramente visual
        if (/^esquema$/i.test(h1) && !h2) continue;

        let group = '';
        let label = '';
        if (headerRow2 && h1 && h2 && h1.toLowerCase() !== h2.toLowerCase()) {
          group = h1;
          label = h2;
        } else {
          label = h2 || h1;
        }

        const type = classifyColumnType(group, label);
        rawCols.push({ colIdx: c, key: `c${c}`, group, label, type });
      }

      // Leer todas las filas de datos bajo esta cabecera
      const dataRows = [];
      let blankStreak = 0;
      let r = dataStart;
      while (r < grid.length) {
        const rArr = (grid[r] || []).map((c) => String(c ?? '').trim());
        const rJoined = rArr.filter(Boolean).join(' ').trim();

        if (!rJoined) {
          blankStreak++;
          if (blankStreak >= 2) break;
          r++;
          continue;
        }
        blankStreak = 0;

        if (
          /REGISTROS?\s+(DE\s+)?VIBRACIONES|MEDICIONES?\s+(DE\s+)?VIBRACIONES/i.test(rJoined) ||
          isMetadataRow(rJoined) ||
          isTableHeaderRow(rArr) ||
          isLegendOrFooterRow(rJoined)
        ) {
          break;
        }

        const obj = {};
        let hasAnyValue = false;
        rawCols.forEach((col) => {
          const val = rArr[col.colIdx] ?? '';
          obj[col.key] = val;
          if (val !== '') hasAnyValue = true;
        });

        if (hasAnyValue) {
          dataRows.push(obj);
        }
        r++;
      }

      if (dataRows.length > 0 && rawCols.length >= 2) {
        if (!secTitle) {
          const hasPulleys = rawCols.some((c) => /l\/a|l\/b|elemento|pulley|descanso/i.test(`${c.group} ${c.label}`));
          secTitle = hasPulleys
            ? 'Registro Vibraciones y Temperaturas — Pulleys / Descansos'
            : `Registro por Puntos (${sheetName || 'Excel'})`;
        }
        cur.sections.push({
          id: `sec-${cur.sections.length}`,
          title: secTitle,
          columns: rawCols.map(({ key, group, label, type }) => ({ key, group, label, type })),
          rows: dataRows
        });
      }

      i = r;
      continue;
    }

    i++;
  }

  if (cur && (cur.sections.length || cur.fecha || cur.om)) blocks.push(cur);
  return { blocks, detectedMh };
}

async function handleCsvImport(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  setLoading(true, `Leyendo "${file.name}"...`);
  // Dar un tick al navegador para pintar el ícono de cargando antes de parsear el Excel
  await new Promise((r) => setTimeout(r, 30));

  try {
    // Intentar extraer MH del nombre del archivo si no hay uno seleccionado
    if (!currentMh || !MH_RE.test(currentMh)) {
      const mFile = file.name.toUpperCase().match(/MH\d{3,6}[A-Z]?/);
      if (mFile) {
        currentMh = mFile[0];
        $('mtEquipoInput').value = currentMh;
      } else {
        const mNum = file.name.match(/\b(\d{3,6})\b/);
        if (mNum) {
          currentMh = `MH${mNum[1]}`;
          $('mtEquipoInput').value = currentMh;
        }
      }
    }

    const allBlocks = [];
    try {
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        try {
          await ensureXLSX();
        } catch {
          notify('Librería Excel (SheetJS) aún no cargó. Verifica tu conexión y recarga.', 'error');
          return;
        }
        const buf = await file.arrayBuffer();
        const wb = window.XLSX.read(buf, { type: 'array', cellDates: false });
        wb.SheetNames.forEach((sheetName) => {
          const ws = wb.Sheets[sheetName];
          const grid = sheetToUnmergedGrid(ws);
          const { blocks, detectedMh } = extractBlocksFromGrid(grid, sheetName, currentMh);
          if ((!currentMh || !MH_RE.test(currentMh)) && detectedMh && MH_RE.test(detectedMh)) {
            currentMh = detectedMh;
            $('mtEquipoInput').value = currentMh;
          }
          blocks.forEach((b) => allBlocks.push(b));
        });
      } else {
        const text = await file.text();
        const grid = text.split(/\r?\n/).map((line) => line.split(',').map((c) => c.replace(/^"|"$/g, '').trim()));
        const { blocks, detectedMh } = extractBlocksFromGrid(grid, file.name, currentMh);
        if ((!currentMh || !MH_RE.test(currentMh)) && detectedMh && MH_RE.test(detectedMh)) {
          currentMh = detectedMh;
          $('mtEquipoInput').value = currentMh;
        }
        blocks.forEach((b) => allBlocks.push(b));
      }
    } catch (err) {
      console.error('Error leyendo Excel/CSV:', err);
      notify('No se pudo leer el archivo Excel/CSV: ' + (err.message || ''), 'error');
      return;
    }

    const rawValidBlocks = allBlocks.filter((b) => b.sections && b.sections.length > 0);
    const blocksWithData = rawValidBlocks.filter((b) => countNumericValues(b) > 0);
    const validBlocks = blocksWithData.length ? blocksWithData : rawValidBlocks;
    if (!validBlocks.length) {
      notify('No se detectaron tablas de mediciones válidas en el archivo. Verifica que el Excel tenga encabezados de columnas (Elemento/Componente, mm/s, °C, etc.).', 'warning');
      return;
    }

    if (!currentMh || !MH_RE.test(currentMh)) {
      notify('Ingresa el código MH (ej. MH2705) en el campo Equipo y vuelve a subir el Excel.', 'warning');
      return;
    }

    const totalRows = validBlocks.reduce((acc, b) => acc + b.sections.reduce((sAcc, s) => sAcc + s.rows.length, 0), 0);
    validBlocks.forEach((b) => { b.equipo = currentMh; });
    validBlocks.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    const bestImportedId = validBlocks[0].id;

    // Mostrar en pantalla inmediatamente antes de sincronizar con Firebase
    historyList = validBlocks;
    refreshHistorySelect();
    loadRecordIntoForm(historyList[0]);

    setLoading(true, `Guardando ${validBlocks.length} medición(es) de ${currentMh} en Firebase...`);
    try {
      const batchUpdates = {};
      validBlocks.forEach((b) => {
        batchUpdates[b.id] = JSON.parse(JSON.stringify(b));
      });
      await update(ref(db, `${NODE_TAG}/${currentMh}`), batchUpdates);
      notify(`Importado ${currentMh}: ${validBlocks.length} medición(es) histórica(s) y ${totalRows} fila(s) guardadas.`, 'success');
      await selectEquipo(currentMh, bestImportedId);
    } catch (err) {
      console.error('Error guardando historial en Firebase:', err);
      const denied = /permission/i.test(String(err && err.message || ''));
      notify(
        denied
          ? `Excel leído en pantalla (${validBlocks.length} registros, ${totalRows} filas), pero Firebase rechazó guardar por permisos. Publica firebase-rules.json.`
          : `Excel leído en pantalla (${validBlocks.length} registros, ${totalRows} filas), pero hubo un error al guardar en Firebase.`,
        'warning'
      );
    }
  } finally {
    setLoading(false);
  }
}

// ============================================================================
// Inicialización del módulo
// ============================================================================
function initModule() {
  const areaSel = $('mtArea');
  areaSel.innerHTML = '<option value="">Seleccionar área...</option>';
  (CONFIG_PLANTA.areas || []).forEach((a) => {
    const opt = document.createElement('option');
    opt.value = a.codigo;
    opt.textContent = a.etiqueta;
    areaSel.appendChild(opt);
  });

  renderSeverityReference();

  onValue(ref(db, COL.activosCriticos || 'activos_criticos'), (snap) => {
    activosMap = snap.val() || {};
  });

  $('mtEquipoInput').addEventListener('input', () => {
    const q = ($('mtEquipoInput').value || '').trim().toUpperCase();
    const box = $('mtEquipoSuggest');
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

  $('mtEquipoInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      selectEquipo($('mtEquipoInput').value);
    }
  });

  $('mtGrupoIso').addEventListener('change', () => {
    renderSeverityReference();
    renderTables();
    evaluateVerdict();
    renderChart();
  });

  $('mtHistorySelect').addEventListener('change', () => {
    const rec = historyList.find((r) => r.id === $('mtHistorySelect').value);
    if (rec) loadRecordIntoForm(rec);
  });

  $('mtBtnNewFromPrev').addEventListener('click', () => {
    if (!currentMh) { notify('Ingresa un equipo MH primero.', 'warning'); return; }
    const latestWithData = historyList.find((r) => countNumericValues(r) > 0) || historyList[0] || activeRecord;
    loadRecordIntoForm(createBlankRecord(currentMh, latestWithData));
    notify('Nueva medición creada. Al escribir cada valor verás la variación en tiempo real contra la medición anterior.', 'info');
  });

  $('mtBtnSave').addEventListener('click', saveCurrentRecord);
  $('mtImportCsv').addEventListener('change', handleCsvImport);
  $('mtChartPoint').addEventListener('change', renderChart);
  $('mtChartMetric').addEventListener('change', renderChart);
async function exportTagPdf() {
  if (!activeRecord || !currentMh) {
    notify('Selecciona o carga un equipo MH antes de generar el PDF.', 'warning');
    return;
  }

  ensureSections(activeRecord);
  const g = ($('mtGrupoIso') && $('mtGrupoIso').value) || 'G2';
  const groupLabel = (SEVERITY_RULES[g] && SEVERITY_RULES[g].label) || g;
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const stamp = `${dd}-${mm}-${yy}`;
  const identidad = CONFIG_PLANTA.identidad || {};

  let a1Count = 0;
  let a2Count = 0;
  let totalPoints = 0;
  const sections = [];

  (activeRecord.sections || []).forEach((sec, sIdx) => {
    const cols = getCleanVisibleCols(sec.columns || []);
    const metricCols = cols.filter((c) => c.type === 'vib' || c.type === 'temp' || c.type === 'cf');
    const headers = cols.map((c) => (c.group ? `${c.group} ${c.label}` : c.label));
    const widths = cols.map((c) => (c.type === 'obs' ? 2.6 : (c.type === 'text' ? 1.1 : 0.85)));
    const highlight = {};
    const rows = (sec.rows || []).map((row, rIdx) => {
      let rowTone = null;
      const cells = cols.map((col) => {
        const val = row[col.key];
        if (col.type === 'vib' || col.type === 'temp' || col.type === 'cf') {
          const ev = evalMetric(col.type, val, g);
          if (ev.level > 0) totalPoints++;
          if (ev.level === 4) { a2Count++; rowTone = 'critical'; }
          else if (ev.level === 3) { a1Count++; if (rowTone !== 'critical') rowTone = 'warning'; }
        }
        return val !== undefined && val !== null && String(val).trim() !== '' ? String(val).trim() : '—';
      });
      if (rowTone) highlight[rIdx] = rowTone;
      return cells;
    });

    if (rows.length) {
      sections.push({
        heading: sec.title || `Sección ${sIdx + 1}`,
        table: { headers, rows, widths, highlight }
      });
    }
  });

  const statusTone = a2Count > 0 ? 'critical' : a1Count > 0 ? 'warning' : 'normal';
  const statusText = a2Count > 0 ? 'INFORME URGENTE · A2' : a1Count > 0 ? 'AMERITA INFORME · A1' : 'SIN AVISO · NORMAL';

  sections.unshift({
    heading: 'Veredicto Técnico',
    tone: statusTone,
    paragraphs: [
      ($('mtVerdictTitle') && $('mtVerdictTitle').textContent.trim()) || statusText,
      ($('mtVerdictSub') && $('mtVerdictSub').textContent.trim()) || ''
    ].filter(Boolean)
  });

  if (trendChart && trendChart.canvas) {
    const ptLabel = $('mtChartPoint') && $('mtChartPoint').selectedOptions[0] ? $('mtChartPoint').selectedOptions[0].textContent : 'Punto';
    sections.push({
      heading: 'Tendencia Histórica',
      image: {
        dataUrl: trendChart.canvas.toDataURL('image/png'),
        width: trendChart.canvas.width,
        height: trendChart.canvas.height,
        caption: `Evolución histórica en ${ptLabel}`
      }
    });
  }

  try {
    await generateCorporatePdf({
      title: `Mediciones por TAG · ${currentMh}`,
      subtitle: `${identidad.organizacion || 'CPF Ingeniería Ltda'} · ${identidad.planta || 'Mina Los Colorados'} · ${groupLabel}`,
      fileName: `Mediciones_TAG_${currentMh}_${activeRecord.fecha || stamp}.pdf`,
      reference: `TAG-${currentMh}-${dd}${mm}${yy}`,
      status: { text: statusText, tone: statusTone },
      meta: [
        { label: 'Equipo (MH)', value: currentMh },
        { label: 'Área', value: activeRecord.area || ($('mtArea') && $('mtArea').value) || '—' },
        { label: 'Fecha Medición', value: activeRecord.fecha || stamp },
        { label: 'OM / Programa', value: `${activeRecord.om || '—'} · ${activeRecord.programa || '—'}` },
        { label: 'Medido por', value: activeRecord.medidoPor || '—' },
        { label: 'Instrumento', value: activeRecord.instrumento || 'Fluke 805 FC / HIKMICRO G31' }
      ],
      kpis: [
        { label: 'Puntos Evaluados', value: String(totalPoints), tone: 'navy' },
        { label: 'Nivel A2 (Inacept.)', value: String(a2Count), tone: a2Count > 0 ? 'critical' : 'normal' },
        { label: 'Nivel A1 (Insatisf.)', value: String(a1Count), tone: a1Count > 0 ? 'warning' : 'normal' },
        { label: 'Norma ISO', value: groupLabel, tone: 'info' }
      ],
      sections
    });
  } catch (err) {
    console.error('Error generando PDF Mediciones TAG:', err);
    notify('No se pudo generar el PDF de Mediciones TAG.', 'error');
  }
}

  $('mtBtnPdf').addEventListener('click', exportTagPdf);
  if ($('mtChartRange')) $('mtChartRange').addEventListener('change', renderChart);
  if ($('mtChartFrom')) $('mtChartFrom').addEventListener('change', renderChart);
  if ($('mtChartTo')) $('mtChartTo').addEventListener('change', renderChart);
  if ($('mtChartClearRange')) {
    $('mtChartClearRange').addEventListener('click', () => {
      if ($('mtChartFrom')) $('mtChartFrom').value = '';
      if ($('mtChartTo')) $('mtChartTo').value = '';
      renderChart();
    });
  }
  if ($('mtObsModalSave')) {
    $('mtObsModalSave').addEventListener('click', () => {
      if (activeObsTarget && activeRecord) {
        const { sIdx, rIdx, cKey } = activeObsTarget;
        const sec = activeRecord.sections && activeRecord.sections[sIdx];
        if (sec && sec.rows && sec.rows[rIdx]) {
          sec.rows[rIdx][cKey] = ($('mtObsModalText') && $('mtObsModalText').value.trim()) || '';
          renderTables();
        }
      }
      closeObsModal();
    });
  }
  if ($('mtObsModalCancel')) $('mtObsModalCancel').addEventListener('click', closeObsModal);
  if ($('mtObsModalClose')) $('mtObsModalClose').addEventListener('click', closeObsModal);
  if ($('mtObsModal')) {
    $('mtObsModal').addEventListener('click', (e) => {
      if (e.target === $('mtObsModal')) closeObsModal();
    });
  }
}

if (window.MonconAuth && window.MonconAuth.user) {
  initModule();
} else {
  document.addEventListener('moncon-auth-ready', initModule, { once: true });
}
