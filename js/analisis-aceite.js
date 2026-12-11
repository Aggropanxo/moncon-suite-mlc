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

function parseNum(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (!s || /^(\?|-|sinreg|no\s*se\s*analiza|no\s*se\s*pasa|sin\s*insumos|q\d+|n\/a|s\/m)/i.test(s)) return null;
  // Limpiar separadores de miles tipo "1,157" o "2,088.8"
  let cleaned = s.replace(/\*+$/g, '').trim();
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '');
  } else if (/^\d+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function normalizeExcelDate(val) {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return `${val.getUTCFullYear()}-${String(val.getUTCMonth() + 1).padStart(2, '0')}-${String(val.getUTCDate()).padStart(2, '0')}`;
  }
  if (typeof val === 'number' && val > 20000 && val < 80000) {
    const d = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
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
    return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }
  return s;
}

function getVarLimit(v) {
  const excelLim = parseNum(v.limit);
  if (excelLim !== null) {
    return { warn: Math.round(excelLim * 0.75 * 10) / 10, crit: excelLim, source: 'Excel' };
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

function applyWindowPreset(comp) {
  const preset = $('oilWindowPreset') ? $('oilWindowPreset').value : '6m';
  const latest = getLatestSampleDate(comp);
  if (preset === 'custom') return;

  if (!latest || preset === 'all') {
    if ($('oilDateFrom')) $('oilDateFrom').value = '';
    if ($('oilDateTo')) $('oilDateTo').value = '';
    return;
  }

  const months = preset === '6m' ? 6 : (preset === '12m' ? 12 : 24);
  if ($('oilDateFrom')) $('oilDateFrom').value = subtractMonthsYmd(latest, months);
  if ($('oilDateTo')) $('oilDateTo').value = latest;
}

function getFilteredSampleIndices(comp) {
  if (!comp || !Array.isArray(comp.samples) || !comp.samples.length) return [];
  const from = ($('oilDateFrom') && $('oilDateFrom').value) || '';
  const to = ($('oilDateTo') && $('oilDateTo').value) || '';

  const indices = [];
  comp.samples.forEach((s, idx) => {
    const f = s && s.fecha ? s.fecha : '';
    if (from && f && f < from) return;
    if (to && f && f > to) return;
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

  // Ubicar fila de FECHA MUESTRA
  let fechaRowIdx = -1;
  for (let r = 8; r < Math.min(20, grid.length); r++) {
    const a = String((grid[r] && grid[r][0]) ?? '').trim();
    if (/^FECHA\s+MUESTRA$/i.test(a)) {
      fechaRowIdx = r;
      break;
    }
  }
  if (fechaRowIdx < 0) return null;

  // Encontrar columnas de muestras (desde col D = índice 3 en adelante)
  const fechaRow = grid[fechaRowIdx] || [];
  const sampleCols = [];
  for (let c = 3; c < fechaRow.length; c++) {
    const rawF = fechaRow[c];
    if (rawF !== '' && rawF !== null && rawF !== undefined) {
      sampleCols.push({ colIdx: c, fecha: normalizeExcelDate(rawF) });
    }
  }
  if (!sampleCols.length) return null;

  // Buscar filas de cabecera de muestra (Muestra N°, Horas, Aviso SAP, Condición)
  const metaRows = {};
  for (let r = fechaRowIdx + 1; r < Math.min(fechaRowIdx + 8, grid.length); r++) {
    const a = String((grid[r] && grid[r][0]) ?? '').trim().toUpperCase();
    if (/MUESTRA\s+N/i.test(a)) metaRows.muestraNro = r;
    else if (/HORAS\s+DEL\s+ACEITE/i.test(a)) metaRows.horasAceite = r;
    else if (/HORAS\s+DEL\s+COMPONENTE/i.test(a)) metaRows.horasComp = r;
    else if (/HORAS\s+DEL\s+EQUIPO/i.test(a)) metaRows.horasEquipo = r;
    else if (/AVISO\s+SAP/i.test(a)) metaRows.avisoSap = r;
    else if (/CONDICION/i.test(a)) metaRows.condicion = r;
  }

  // Recorrer filas de variables (desde fechaRowIdx + 6 hasta el final)
  const variables = [];
  let currentGroup = 'General';
  for (let r = fechaRowIdx + 1; r < grid.length; r++) {
    const row = grid[r] || [];
    const colA = String(row[0] ?? '').trim();
    const colB = String(row[1] ?? '').trim();
    const colC = String(row[2] ?? '').trim();
    if (!colA) continue;
    if (/^(MUESTRA\s+N|HORAS\s+DEL|N[ª°]\s+DE\s+AVISO|CONDICION\s+DEL)/i.test(colA)) continue;

    // Detectar cabecera de grupo (columna B dice "Límites" o columna C dice "L. Base")
    if (/^l[ií]mites$/i.test(colB) || /^l\.\s*base$/i.test(colC)) {
      currentGroup = colA;
      continue;
    }

    // Es una variable de análisis
    const isParticleRange = /\d+\s*-\s*\d+|>\s*100/i.test(colB);
    const key = `v${variables.length}`;
    variables.push({
      key,
      group: currentGroup,
      name: colA,
      sublabel: isParticleRange ? colB : '',
      limit: isParticleRange ? '' : colB,
      base: colC,
      rowIdx: r
    });
  }

  // Construir array de muestras
  const samples = sampleCols.map((sc, idx) => {
    const getMeta = (rIdx) => (rIdx !== undefined && grid[rIdx] ? String(grid[rIdx][sc.colIdx] ?? '').trim() : '');
    const values = {};
    variables.forEach((v) => {
      const raw = grid[v.rowIdx] ? grid[v.rowIdx][sc.colIdx] : '';
      values[v.key] = raw === null || raw === undefined ? '' : String(raw).trim();
    });
    return {
      id: `S-${idx}-${sc.fecha || 'NA'}`,
      fecha: sc.fecha,
      muestraNro: getMeta(metaRows.muestraNro),
      horasAceite: getMeta(metaRows.horasAceite),
      horasComp: getMeta(metaRows.horasComp),
      horasEquipo: getMeta(metaRows.horasEquipo),
      avisoSap: getMeta(metaRows.avisoSap),
      condicion: getMeta(metaRows.condicion),
      values
    };
  });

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
// Diagnóstico Automático Tribología (Apoyo al Analista)
// ============================================================================
function renderDiagnosis(comp, sampleIdx) {
  const banner = $('oilVerdictBanner');
  const title = $('oilVerdictTitle');
  const sub = $('oilVerdictSub');
  const badge = $('oilVerdictBadge');
  const fBox = $('oilFindingsBox');
  const fList = $('oilFindingsList');

  if (!comp || sampleIdx < 0 || !comp.samples[sampleIdx]) {
    fBox.classList.add('hidden');
    return;
  }

  const sample = comp.samples[sampleIdx];
  let critCount = 0;
  let warnCount = 0;
  const findings = [];

  comp.variables.forEach((v) => {
    const raw = sample.values[v.key];
    const n = parseNum(raw);
    if (n === null) return;

    const ev = evalVariable(v, raw);
    const prev = findPrevValidValue(comp, sampleIdx, v.key);
    const fullName = v.sublabel ? `${v.name} (${v.sublabel})` : v.name;
    const lim = getVarLimit(v);

    if (ev.level === 3) {
      critCount++;
      findings.push(`<strong class="text-rose-700">[CRÍTICO] ${escapeHtml(fullName)}:</strong> ${n}${lim ? ` (Límite: ${lim.crit})` : ''}${prev.val !== null ? ` · Anterior: ${prev.val}` : ''}.`);
    } else if (ev.level === 2) {
      warnCount++;
      findings.push(`<strong class="text-amber-700">[ALERTA] ${escapeHtml(fullName)}:</strong> ${n}${lim ? ` (Límite: ${lim.crit})` : ''}${prev.val !== null ? ` · Anterior: ${prev.val}` : ''}.`);
    } else if (prev.val !== null && prev.val > 0 && n > prev.val) {
      const pct = Math.round(((n - prev.val) / prev.val) * 100);
      if (pct >= 50 && n >= 10 && !/aditivos/i.test(v.group)) {
        findings.push(`<strong class="text-blue-700">[ALZA +${pct}%] ${escapeHtml(fullName)}:</strong> subió de ${prev.val} a ${n} respecto a ${prev.fecha}.`);
      }
    }
  });

  if (critCount > 0) {
    banner.className = 'rounded-xl border border-rose-300 bg-rose-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-rose-900 mt-0.5';
    title.textContent = `CONDICIÓN CRÍTICA — ${comp.label}`;
    sub.className = 'text-xs text-rose-700 mt-0.5';
    sub.textContent = `${critCount} variable(s) sobre límite crítico${warnCount ? ` y ${warnCount} en alerta` : ''}. Revisar desgaste/contaminación y evaluar aviso SAP A2 o cambio de aceite.`;
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-rose-600 text-white';
    badge.textContent = 'CRÍTICO · AVISO A2';
  } else if (warnCount > 0) {
    banner.className = 'rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-amber-900 mt-0.5';
    title.textContent = `ALERTA / SEGUIMIENTO — ${comp.label}`;
    sub.className = 'text-xs text-amber-800 mt-0.5';
    sub.textContent = `${warnCount} variable(s) en rango de alerta o tendencia alcista. Programar remuestreo / filtración y evaluar aviso SAP A1.`;
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-amber-500 text-slate-950';
    badge.textContent = 'ALERTA · AVISO A1';
  } else {
    banner.className = 'rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.className = 'text-base font-extrabold text-emerald-900 mt-0.5';
    title.textContent = `CONDICIÓN NORMAL — ${comp.label}`;
    sub.className = 'text-xs text-emerald-700 mt-0.5';
    sub.textContent = 'Variables dentro de los límites establecidos. Continuar monitoreo según programa.';
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-emerald-600 text-white';
    badge.textContent = 'NORMAL';
  }

  if (findings.length) {
    fList.innerHTML = findings.slice(0, 10).map((f) => `<li>${f}</li>`).join('');
    fBox.classList.remove('hidden');
  } else {
    fBox.classList.add('hidden');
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
          <td class="py-1.5 px-2 text-center text-slate-500 text-[11px]">${prev.val !== null ? prev.val : '—'}</td>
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
              <th class="py-2 px-2 text-center">Muestra Anterior</th>
              <th class="py-2 px-2 text-center">Valor Actual</th>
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
  comp.variables.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.key;
    opt.textContent = v.sublabel ? `${v.group} — ${v.name} (${v.sublabel})` : `${v.group} — ${v.name}`;
    sel.appendChild(opt);
  });
  if (prev && Array.from(sel.options).some((o) => o.value === prev)) {
    sel.value = prev;
  }
}

function renderChart() {
  const canvas = $('oilTrendChart');
  const comp = componentsMap[activeCompId];
  if (!canvas || typeof Chart === 'undefined' || !comp) return;

  const vKey = $('oilChartVar').value;
  const v = comp.variables.find((x) => x.key === vKey);
  if (!v) return;

  const filteredIndices = getFilteredSampleIndices(comp);
  const filteredSamples = filteredIndices.map((idx) => comp.samples[idx]);
  const rangeLimit = Number($('oilChartRange').value || 0);
  const slice = rangeLimit > 0 ? filteredSamples.slice(-rangeLimit) : filteredSamples;
  const labels = slice.map((s) => `${s.esLineaBase ? '[BASE] ' : ''}${s.fecha || s.muestraNro || '—'}`);
  const values = slice.map((s) => parseNum(s.values[v.key]));
  const lim = getVarLimit(v);

  const cs = getComputedStyle(document.documentElement);
  const cssVar = (name, fb) => cs.getPropertyValue(name).trim() || fb;
  const cAccent = cssVar('--mp-accent', '#06b6d4');
  const cAccentBg = cssVar('--mp-accent-bg', 'rgba(6, 182, 212, 0.14)');
  const cCrit = cssVar('--status-crit', '#ef4444');
  const cMuted = cssVar('--mp-text-muted', '#94a3b8');
  const cGrid = cssVar('--mp-border', 'rgba(255, 255, 255, 0.08)');

  const datasets = [
    {
      label: v.sublabel ? `${v.name} (${v.sublabel})` : v.name,
      data: values,
      borderColor: cAccent,
      backgroundColor: cAccentBg,
      tension: 0.25,
      fill: true,
      spanGaps: true,
      pointRadius: 3.5
    }
  ];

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
  populateChartSelector(comp);
  renderChart();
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
    opt.textContent = `${componentsMap[id].label} (${componentsMap[id].samples.length} muestras)`;
    compSel.appendChild(opt);
  });
  if (!activeCompId || !componentsMap[activeCompId]) activeCompId = ids[0];
  compSel.value = activeCompId;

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
  refreshSelectors();
}

async function saveCurrentComponent() {
  const comp = componentsMap[activeCompId];
  if (!currentMh || !MH_RE.test(currentMh) || !comp) {
    notify('Selecciona un equipo MH y un componente primero.', 'warning');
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
  }
  comp.updatedAt = Date.now();
  await set(ref(db, `${NODE_OIL}/${currentMh}/${comp.id}`), comp);
  if (window.MonconAudit && window.MonconAudit.log) {
    window.MonconAudit.log('analisis_aceite', 'guardar_muestra', currentMh, `${comp.id} · ${s ? s.fecha : ''}`);
  }
  notify(`Análisis de aceite de ${currentMh} (${comp.id}) guardado.`, 'success');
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

  if (!currentMh || !MH_RE.test(currentMh)) {
    const foundMh = imported.find((c) => c.mh && MH_RE.test(c.mh))?.mh;
    if (foundMh) {
      currentMh = foundMh;
      $('oilEquipoInput').value = currentMh;
    }
  }

  imported.forEach((c) => {
    componentsMap[c.id] = c;
  });
  activeCompId = imported[0].id;
  activeSampleIdx = imported[0].samples.length - 1;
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

  const statusTone = critCount > 0 ? 'critical' : warnCount > 0 ? 'warning' : 'normal';
  const statusText = critCount > 0 ? 'CRÍTICO · AVISO A2' : warnCount > 0 ? 'ALERTA · AVISO A1' : 'NORMAL';

  const sections = [
    {
      heading: 'Diagnóstico Tribológico',
      tone: statusTone,
      paragraphs: [
        $('oilVerdictTitle') ? $('oilVerdictTitle').textContent.trim() : statusText,
        $('oilVerdictSub') ? $('oilVerdictSub').textContent.trim() : ''
      ].filter(Boolean)
    },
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
}

if (window.MonconAuth && window.MonconAuth.user) {
  initModule();
} else {
  document.addEventListener('moncon-auth-ready', initModule, { once: true });
}
