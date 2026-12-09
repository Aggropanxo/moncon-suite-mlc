// ============================================================================
// Mediciones por TAG (Vibraciones, Temperatura y CF+) — MONCON Suite
// L/A = Lado Derecho · L/B = Lado Izquierdo · Avisos SAP: A1 y A2
// ============================================================================

import { db, ref, onValue, set, get } from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';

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
  { item: 1, elemento: 'Motriz' },
  { item: 2, elemento: 'Defl. Tensor' },
  { item: 3, elemento: 'Tensora' },
  { item: 4, elemento: 'Defl. Tensor' },
  { item: 5, elemento: 'Defl. Cola' },
  { item: 6, elemento: 'Cola' }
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

function parseNum(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(',', '.');
  if (!s || /^s\/m$/i.test(s) || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function evalMetric(type, val, groupKey = 'G2') {
  const n = parseNum(val);
  if (n === null) return { level: 0, state: 'S/M', sap: 'Sin aviso', cls: '' };
  const r = (SEVERITY_RULES[groupKey] || SEVERITY_RULES.G2)[type];
  if (n <= r.bueno) return { level: 1, state: 'Bueno', sap: 'Sin aviso', cls: 'sev-bueno' };
  if (n <= r.satisf) return { level: 2, state: type === 'temp' ? 'Precaución' : 'Satisfactorio', sap: 'Monitoreo', cls: 'sev-satisfactorio' };
  if (n <= r.insat) return { level: 3, state: type === 'temp' ? 'Alerta' : 'Insatisfactorio', sap: 'A1 (A1-3/4/5)', cls: 'sev-insatisfactorio' };
  return { level: 4, state: type === 'temp' ? 'Detención' : 'Inaceptable', sap: 'A2 (A2-1/2)', cls: 'sev-inaceptable' };
}

function trendBadge(curVal, prevVal) {
  const c = parseNum(curVal);
  const p = parseNum(prevVal);
  if (c === null || p === null || p === 0) return '<span class="text-slate-500 text-[10px]">—</span>';
  const pct = Math.round(((c - p) / p) * 100);
  if (pct >= 15) return `<span class="text-rose-400 font-bold text-[10px]" title="Subió desde ${p}">▲ +${pct}%</span>`;
  if (pct <= -15) return `<span class="text-emerald-400 font-bold text-[10px]" title="Bajó desde ${p}">▼ ${pct}%</span>`;
  return `<span class="text-slate-400 text-[10px]" title="Estable vs ${p}">▬ ${pct >= 0 ? '+' : ''}${pct}%</span>`;
}

function renderSeverityReference() {
  const g = $('mtGrupoIso').value || 'G2';
  const r = SEVERITY_RULES[g] || SEVERITY_RULES.G2;
  $('mtSeverityRef').innerHTML = `
    <div><strong>${r.label} — Vibración (mm/s):</strong> &lt;${r.vib.bueno} Bueno · ${r.vib.bueno}–${r.vib.satisf} Satisf. · ${r.vib.satisf}–${r.vib.insat} Insat. (<span class="text-amber-300">A1</span>) · &gt;${r.vib.insat} Inacept. (<span class="text-rose-300">A2</span>)</div>
    <div><strong>CF+ (Cojinetes):</strong> 1–5 Bueno · 6–10 Satisf. · 11–15 Insat. (<span class="text-amber-300">A1</span>) · &gt;15 Inacept. (<span class="text-rose-300">A2</span>)</div>
    <div><strong>Temperatura (°C):</strong> ≤36 Bueno · 36–46 Precaución · 46–66 Alerta (<span class="text-amber-300">A1</span>) · &gt;66 Detención (<span class="text-rose-300">A2</span>)</div>
  `;
}

function createBlankRecord(mh, template = null) {
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const pulleys = template && Array.isArray(template.pulleys) && template.pulleys.length
    ? template.pulleys.map((p, idx) => ({ item: p.item || idx + 1, elemento: p.elemento, laVib: '', laTemp: '', laCf: '', lbVib: '', lbTemp: '', lbCf: '', aviso: '', obs: '' }))
    : DEFAULT_PULLEYS.map((p) => ({ ...p, laVib: '', laTemp: '', laCf: '', lbVib: '', lbTemp: '', lbCf: '', aviso: '', obs: '' }));

  const points = template && Array.isArray(template.points) && template.points.length
    ? template.points.map((pt) => ({ componente: pt.componente, punto: pt.punto, vib: '', temp: '', aviso: '', obs: '' }))
    : DEFAULT_POINTS.map(([componente, punto]) => ({ componente, punto, vib: '', temp: '', aviso: '', obs: '' }));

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
    pulleys,
    points,
    updatedAt: Date.now()
  };
}

function evaluateVerdict() {
  if (!activeRecord) return;
  const g = $('mtGrupoIso').value || 'G2';
  let maxLevel = 0;
  let a1Count = 0;
  let a2Count = 0;
  let sharpRiseCount = 0;

  const checkVal = (type, cur, prev) => {
    const ev = evalMetric(type, cur, g);
    if (ev.level > maxLevel) maxLevel = ev.level;
    if (ev.level === 3) a1Count++;
    if (ev.level === 4) a2Count++;
    const c = parseNum(cur);
    const p = parseNum(prev);
    if (c !== null && p !== null && p > 0 && ((c - p) / p) >= 0.30 && ev.level >= 2) {
      sharpRiseCount++;
    }
  };

  (activeRecord.pulleys || []).forEach((p, idx) => {
    const prevP = prevRecord && prevRecord.pulleys && prevRecord.pulleys[idx];
    checkVal('vib', p.laVib, prevP && prevP.laVib);
    checkVal('temp', p.laTemp, prevP && prevP.laTemp);
    checkVal('cf', p.laCf, prevP && prevP.laCf);
    checkVal('vib', p.lbVib, prevP && prevP.lbVib);
    checkVal('temp', p.lbTemp, prevP && prevP.lbTemp);
    checkVal('cf', p.lbCf, prevP && prevP.lbCf);
  });

  (activeRecord.points || []).forEach((pt) => {
    const prevPt = prevRecord && prevRecord.points && prevRecord.points.find((x) => x.punto === pt.punto && x.componente === pt.componente);
    checkVal('vib', pt.vib, prevPt && prevPt.vib);
    checkVal('temp', pt.temp, prevPt && prevPt.temp);
  });

  const banner = $('mtVerdictBanner');
  const title = $('mtVerdictTitle');
  const sub = $('mtVerdictSub');
  const badge = $('mtVerdictBadge');

  if (a2Count > 0) {
    banner.className = 'rounded-xl border border-rose-500/50 bg-rose-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.textContent = 'AMERITA INFORME URGENTE — Aviso SAP A2';
    sub.textContent = `${a2Count} medición(es) en nivel Inaceptable/Detención${a1Count ? ` y ${a1Count} en nivel A1` : ''}. Emitir informe técnico OM y aviso A2.`;
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-rose-600 text-white';
    badge.textContent = 'INFORME URGENTE · A2';
  } else if (a1Count > 0 || sharpRiseCount > 0) {
    banner.className = 'rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.textContent = 'AMERITA INFORME / SEGUIMIENTO — Aviso SAP A1';
    sub.textContent = `${a1Count} punto(s) en Insatisfactorio/Alerta${sharpRiseCount ? ` y ${sharpRiseCount} alza(s) brusca(s) ≥30%` : ''}. Evaluar informe OM y acotar ciclo.`;
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-amber-500 text-slate-950';
    badge.textContent = 'AMERITA INFORME · A1';
  } else if (maxLevel > 0) {
    banner.className = 'rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.textContent = 'NO AMERITA INFORME — Valores en rango normal';
    sub.textContent = 'Mantener monitoreo de acuerdo a ciclo normal de medición (Sin aviso SAP).';
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-emerald-600 text-white';
    badge.textContent = 'SIN AVISO · CICLO NORMAL';
  } else {
    banner.className = 'rounded-xl border border-slate-700 bg-slate-950/80 p-3.5 flex flex-wrap items-center justify-between gap-3';
    title.textContent = `${currentMh || 'Equipo'} — Ingresa mediciones`;
    sub.textContent = 'Completa los valores de Pulleys, Motor o Reductor para evaluar severidad y tendencia.';
    badge.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-slate-800 text-slate-300 border border-slate-700';
    badge.textContent = 'SIN DATOS';
  }
}

function renderTables() {
  if (!activeRecord) return;
  const g = $('mtGrupoIso').value || 'G2';

  // Pulleys
  const pBody = $('mtPulleysBody');
  pBody.innerHTML = '';
  (activeRecord.pulleys || []).forEach((p, idx) => {
    const prevP = prevRecord && prevRecord.pulleys && prevRecord.pulleys[idx];
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-800/30';

    const cellInput = (field, type, prevVal) => {
      const ev = evalMetric(type, p[field], g);
      const trB = trendBadge(p[field], prevVal);
      return `<td class="py-1.5 px-1 text-center">
        <input data-pidx="${idx}" data-pfield="${field}" value="${p[field] ?? ''}" placeholder="S/M"
          class="val-input rounded-lg bg-slate-950 border border-slate-700 px-1.5 py-1 text-xs ${ev.cls}" />
        <div class="mt-0.5">${trB}</div>
      </td>`;
    };

    const maxSev = Math.max(
      evalMetric('vib', p.laVib, g).level, evalMetric('temp', p.laTemp, g).level, evalMetric('cf', p.laCf, g).level,
      evalMetric('vib', p.lbVib, g).level, evalMetric('temp', p.lbTemp, g).level, evalMetric('cf', p.lbCf, g).level
    );
    const sugSap = maxSev === 4 ? 'A2' : (maxSev === 3 ? 'A1' : '—');

    tr.innerHTML = `
      <td class="py-1.5 px-2 font-semibold text-white whitespace-nowrap">${idx + 1}. ${p.elemento}</td>
      ${cellInput('laVib', 'vib', prevP && prevP.laVib)}
      ${cellInput('laTemp', 'temp', prevP && prevP.laTemp)}
      ${cellInput('laCf', 'cf', prevP && prevP.laCf)}
      ${cellInput('lbVib', 'vib', prevP && prevP.lbVib)}
      ${cellInput('lbTemp', 'temp', prevP && prevP.lbTemp)}
      ${cellInput('lbCf', 'cf', prevP && prevP.lbCf)}
      <td class="py-1.5 px-1.5 text-center">
        <input data-pidx="${idx}" data-pfield="aviso" value="${p.aviso || ''}" placeholder="${sugSap}" class="w-20 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-center text-amber-200" />
      </td>
      <td class="py-1.5 px-1.5">
        <input data-pidx="${idx}" data-pfield="obs" value="${p.obs || ''}" placeholder="Observaciones..." class="w-full min-w-[140px] rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-slate-200" />
      </td>
    `;
    pBody.appendChild(tr);
  });

  // Points (Motor / Reductor)
  const ptBody = $('mtPointsBody');
  ptBody.innerHTML = '';
  (activeRecord.points || []).forEach((pt, idx) => {
    const prevPt = prevRecord && prevRecord.points && prevRecord.points.find((x) => x.punto === pt.punto && x.componente === pt.componente);
    const evVib = evalMetric('vib', pt.vib, g);
    const evTemp = evalMetric('temp', pt.temp, g);
    const worst = evVib.level >= evTemp.level ? evVib : evTemp;

    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-800/30';
    tr.innerHTML = `
      <td class="py-1.5 px-2 font-semibold text-slate-300">${pt.componente}</td>
      <td class="py-1.5 px-2 font-bold text-white">${pt.punto}</td>
      <td class="py-1.5 px-2 text-center">
        <input data-ptidx="${idx}" data-ptfield="vib" value="${pt.vib ?? ''}" placeholder="S/M" class="val-input rounded-lg bg-slate-950 border border-slate-700 px-1.5 py-1 text-xs ${evVib.cls}" />
      </td>
      <td class="py-1.5 px-2 text-center">${trendBadge(pt.vib, prevPt && prevPt.vib)}</td>
      <td class="py-1.5 px-2 text-center">
        <input data-ptidx="${idx}" data-ptfield="temp" value="${pt.temp ?? ''}" placeholder="S/M" class="val-input rounded-lg bg-slate-950 border border-slate-700 px-1.5 py-1 text-xs ${evTemp.cls}" />
      </td>
      <td class="py-1.5 px-2 text-center">
        <span class="inline-block px-2 py-0.5 rounded-full text-[10px] border ${worst.cls || 'border-slate-700 text-slate-400'}">${worst.state}${worst.level >= 3 ? ' · ' + worst.sap : ''}</span>
      </td>
      <td class="py-1.5 px-2">
        <input data-ptidx="${idx}" data-ptfield="obs" value="${pt.obs || ''}" placeholder="Observaciones..." class="w-full min-w-[150px] rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-slate-200" />
      </td>
    `;
    ptBody.appendChild(tr);
  });

  // Bind inputs
  pBody.querySelectorAll('input').forEach((inp) => {
    inp.addEventListener('change', () => {
      const idx = Number(inp.dataset.pidx);
      activeRecord.pulleys[idx][inp.dataset.pfield] = inp.value.trim();
      renderTables();
      evaluateVerdict();
      renderChart();
    });
  });

  ptBody.querySelectorAll('input').forEach((inp) => {
    inp.addEventListener('change', () => {
      const idx = Number(inp.dataset.ptidx);
      activeRecord.points[idx][inp.dataset.ptfield] = inp.value.trim();
      renderTables();
      evaluateVerdict();
      renderChart();
    });
  });
}

function populateChartPointSelector() {
  const sel = $('mtChartPoint');
  if (!sel || !activeRecord) return;
  const prevChoice = sel.value;
  sel.innerHTML = '';

  (activeRecord.points || []).forEach((pt) => {
    const opt = document.createElement('option');
    opt.value = `PT::${pt.componente}::${pt.punto}`;
    opt.textContent = `${pt.componente} — ${pt.punto}`;
    sel.appendChild(opt);
  });
  (activeRecord.pulleys || []).forEach((p, idx) => {
    const optA = document.createElement('option');
    optA.value = `PL::${idx}::LA`;
    optA.textContent = `Pulley ${p.elemento} — L/A (Derecho)`;
    sel.appendChild(optA);
    const optB = document.createElement('option');
    optB.value = `PL::${idx}::LB`;
    optB.textContent = `Pulley ${p.elemento} — L/B (Izquierdo)`;
    sel.appendChild(optB);
  });

  if (prevChoice && Array.from(sel.options).some((o) => o.value === prevChoice)) {
    sel.value = prevChoice;
  }
}

function renderChart() {
  const canvas = $('mtTrendChart');
  if (!canvas || typeof Chart === 'undefined' || !activeRecord) return;

  const key = $('mtChartPoint').value || '';
  const metric = $('mtChartMetric').value || 'vib';
  const g = $('mtGrupoIso').value || 'G2';
  const rules = (SEVERITY_RULES[g] || SEVERITY_RULES.G2)[metric];

  const ordered = [...historyList];
  if (!ordered.some((r) => r.id === activeRecord.id)) ordered.push(activeRecord);
  ordered.sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));

  const labels = [];
  const values = [];
  ordered.forEach((rec) => {
    let val = null;
    if (key.startsWith('PT::')) {
      const [, comp, ptName] = key.split('::');
      const found = (rec.points || []).find((x) => x.componente === comp && x.punto === ptName);
      if (found) val = metric === 'temp' ? parseNum(found.temp) : (metric === 'vib' ? parseNum(found.vib) : null);
    } else if (key.startsWith('PL::')) {
      const [, idxStr, side] = key.split('::');
      const p = (rec.pulleys || [])[Number(idxStr)];
      if (p) {
        const prefix = side === 'LA' ? 'la' : 'lb';
        const suf = metric === 'temp' ? 'Temp' : (metric === 'cf' ? 'Cf' : 'Vib');
        val = parseNum(p[prefix + suf]);
      }
    }
    labels.push(rec.evento ? `${rec.fecha} (${rec.evento.slice(0, 14)})` : (rec.fecha || '—'));
    values.push(val);
  });

  if (trendChart) trendChart.destroy();
  trendChart = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: $('mtChartPoint').selectedOptions[0]?.textContent || 'Punto',
          data: values,
          borderColor: '#38bdf8',
          backgroundColor: 'rgba(56, 189, 248, 0.15)',
          tension: 0.25,
          fill: true,
          spanGaps: true,
          pointRadius: 4
        },
        {
          label: `Límite A1 (${rules.satisf})`,
          data: labels.map(() => rules.satisf),
          borderColor: '#f59e0b',
          borderDash: [6, 4],
          pointRadius: 0,
          borderWidth: 1.5
        },
        {
          label: `Límite A2 (${rules.insat})`,
          data: labels.map(() => rules.insat),
          borderColor: '#f43f5e',
          borderDash: [6, 4],
          pointRadius: 0,
          borderWidth: 1.5
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      devicePixelRatio: Math.max(2, window.devicePixelRatio || 1),
      plugins: { legend: { labels: { color: '#cbd5e1', font: { size: 11 } } } },
      scales: {
        x: { ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(148,163,184,0.1)' } },
        y: { beginAtZero: true, ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { color: 'rgba(148,163,184,0.1)' } }
      }
    }
  });
}

function loadRecordIntoForm(rec) {
  activeRecord = JSON.parse(JSON.stringify(rec));
  const idx = historyList.findIndex((r) => r.id === rec.id);
  prevRecord = idx >= 0 && idx + 1 < historyList.length ? historyList[idx + 1] : (historyList[0] && historyList[0].id !== rec.id ? historyList[0] : null);

  $('mtGrupoIso').value = activeRecord.grupoIso || 'G2';
  if (activeRecord.area) $('mtArea').value = activeRecord.area;
  $('mtFecha').value = activeRecord.fecha || '';
  $('mtPrograma').value = activeRecord.programa || '';
  $('mtOm').value = activeRecord.om || '';
  $('mtInstrumento').value = activeRecord.instrumento || 'Fluke 805 FC / HIKMICRO G31';
  $('mtMedidoPor').value = activeRecord.medidoPor || '';
  $('mtEvento').value = activeRecord.evento || '';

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

async function selectEquipo(mh) {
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
    loadRecordIntoForm(historyList[0]);
  } else {
    loadRecordIntoForm(createBlankRecord(clean));
  }
}

async function saveCurrentRecord() {
  if (!currentMh || !MH_RE.test(currentMh)) {
    notify('Selecciona un código MH válido primero.', 'warning');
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
  activeRecord.updatedAt = Date.now();

  const cleanId = String(activeRecord.id).replace(/[.#$\[\]\/]/g, '-');
  activeRecord.id = cleanId;
  await set(ref(db, `${NODE_TAG}/${currentMh}/${cleanId}`), activeRecord);

  if (window.MonconAudit && window.MonconAudit.log) {
    window.MonconAudit.log('mediciones_tag', 'guardar_medicion', currentMh, `Fecha ${activeRecord.fecha} · OM ${activeRecord.om || '—'}`);
  }
  notify(`Medición de ${currentMh} guardada correctamente.`, 'success');
  await selectEquipo(currentMh);
}

// Importador Excel (.xlsx/.xls) y CSV del formato histórico de Pulleys + Motor/Reductor
function normalizeExcelDate(val) {
  if (!val) return '';
  if (typeof val === 'number' && val > 20000 && val < 80000) {
    const d = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (m) {
    const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${yyyy}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  }
  return s;
}

function nextNonEmpty(row, startIdx, maxOffset = 4) {
  for (let k = 1; k <= maxOffset; k++) {
    const v = row[startIdx + k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

async function handleCsvImport(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  // Si no hay MH seleccionado aún, intentar extraerlo del nombre del archivo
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

  let rows = [];
  try {
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      if (typeof window.XLSX === 'undefined') {
        notify('Librería Excel (SheetJS) aún no cargó. Verifica tu conexión y recarga.', 'error');
        return;
      }
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array', cellDates: false });
      wb.SheetNames.forEach((sheetName) => {
        const sheetRows = window.XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '' });
        rows = rows.concat(sheetRows);
      });
    } else {
      const text = await file.text();
      rows = text.split(/\r?\n/).map((line) => line.split(',').map((c) => c.replace(/^"|"$/g, '').trim()));
    }
  } catch (err) {
    console.error('Error leyendo Excel/CSV:', err);
    notify('No se pudo leer el archivo Excel/CSV: ' + (err.message || ''), 'error');
    return;
  }

  const blocks = [];
  let cur = null;
  let lastComp = 'Motor';

  for (let i = 0; i < rows.length; i++) {
    const row = (rows[i] || []).map((c) => (c === null || c === undefined ? '' : String(c).trim()));
    const joined = row.join(' ');
    if (!joined.trim()) continue;

    if (/REGISTROS?\s+VIBRACIONES/i.test(joined)) {
      if (cur && (cur.fecha || cur.pulleys.length || cur.points.length)) blocks.push(cur);
      cur = createBlankRecord(currentMh || 'MH0000');
      cur.id = `IMP-${Date.now()}-${blocks.length}`;
      cur.pulleys = [];
      cur.points = [];
      lastComp = 'Motor';
      continue;
    }

    if (!cur) continue;

    if (/Fecha\s+Medici[oó]n/i.test(joined)) {
      const fIdx = row.findIndex((c) => /Fecha\s+Medici[oó]n/i.test(c));
      if (fIdx >= 0) {
        const rawF = nextNonEmpty(row, fIdx, 3);
        if (rawF) cur.fecha = normalizeExcelDate(rawF);
      }
      const pIdx = row.findIndex((c) => /Programa/i.test(c));
      if (pIdx >= 0) {
        const rawP = nextNonEmpty(row, pIdx, 3);
        if (rawP) cur.programa = rawP;
      }
      continue;
    }

    if (/Orden\s+de\s+Mantenimiento/i.test(joined)) {
      const oIdx = row.findIndex((c) => /Orden\s+de\s+Mantenimiento/i.test(c));
      if (oIdx >= 0) {
        const rawOm = nextNonEmpty(row, oIdx, 3);
        if (rawOm) cur.om = rawOm;
      }
      continue;
    }

    if (/Medido\s+por/i.test(joined)) {
      const mIdx = row.findIndex((c) => /Medido\s+por/i.test(c));
      if (mIdx >= 0) cur.medidoPor = nextNonEmpty(row, mIdx, 3);
      continue;
    }

    // Detectar fila de Pulley: columna con dígito 1..9 seguida de nombre de elemento
    let pulleyCol = -1;
    for (let c = 1; c <= 6; c++) {
      if (/^[1-9]$/.test(row[c] || '') && row[c + 1] && /[A-Za-zÁÉÍÓÚáéíóú]/.test(row[c + 1])) {
        pulleyCol = c;
        break;
      }
    }
    if (pulleyCol >= 0) {
      // Si aún no tenemos MH, intentar tomarlo de las columnas previas (ej: Área=52, Equipo=2705)
      if ((!currentMh || !MH_RE.test(currentMh)) && /^\d{3,6}$/.test(row[pulleyCol - 2] || '')) {
        currentMh = `MH${row[pulleyCol - 2]}`;
        $('mtEquipoInput').value = currentMh;
        cur.equipo = currentMh;
      }
      cur.pulleys.push({
        item: Number(row[pulleyCol]),
        elemento: row[pulleyCol + 1],
        laVib: row[pulleyCol + 2] || '',
        laTemp: row[pulleyCol + 3] || '',
        laCf: row[pulleyCol + 4] || '',
        lbVib: row[pulleyCol + 5] || '',
        lbTemp: row[pulleyCol + 6] || '',
        lbCf: row[pulleyCol + 7] || '',
        aviso: row[pulleyCol + 8] || '',
        obs: row[pulleyCol + 9] || ''
      });
      continue;
    }

    // Detectar fila de Punto Motor / Reductor (ej. M1H, G2V, G1..G6)
    let ptCol = -1;
    for (let c = 0; c <= 4; c++) {
      if (/^[MG]\d{1,2}[HVA]?$/i.test(row[c] || '')) {
        ptCol = c;
        break;
      }
    }
    if (ptCol >= 0) {
      const ptCode = row[ptCol].toUpperCase();
      const maybeComp = ptCol > 0 && row[ptCol - 1] ? row[ptCol - 1] : '';
      if (maybeComp) lastComp = maybeComp;
      else lastComp = ptCode.startsWith('M') ? 'Motor' : 'Reductor';

      // Soporta tanto formato con columna Esquema vacía (ptCol+2) como sin Esquema (ptCol+1)
      const offset = row[ptCol + 1] === '' ? 2 : 1;
      cur.points.push({
        componente: lastComp,
        punto: ptCode,
        vib: row[ptCol + offset] || '',
        temp: row[ptCol + offset + 1] || '',
        aviso: row[ptCol + offset + 2] || '',
        obs: row[ptCol + offset + 3] || ''
      });
    }
  }
  if (cur && (cur.fecha || cur.pulleys.length || cur.points.length)) blocks.push(cur);

  if (!blocks.length) {
    notify('No se detectaron bloques "REGISTROS VIBRACIONES" válidos en el archivo.', 'warning');
    return;
  }

  if (!currentMh || !MH_RE.test(currentMh)) {
    notify('Ingresa el código MH (ej. MH2705) en el campo Equipo y vuelve a subir el Excel.', 'warning');
    return;
  }

  blocks.forEach((b) => { b.equipo = currentMh; });

  try {
    for (const b of blocks) {
      await set(ref(db, `${NODE_TAG}/${currentMh}/${b.id}`), b);
    }
    notify(`Se importaron ${blocks.length} mediciones históricas para ${currentMh}.`, 'success');
    await selectEquipo(currentMh);
  } catch (err) {
    console.error('Error guardando historial en Firebase:', err);
    // Mostrar igual en pantalla aunque Firebase rechace por reglas
    historyList = blocks.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    refreshHistorySelect();
    loadRecordIntoForm(historyList[0]);
    const denied = /permission/i.test(String(err && err.message || ''));
    notify(
      denied
        ? `Excel leído (${blocks.length} registros), pero Firebase rechazó guardar por permisos. Publica firebase-rules.json en Firebase Console.`
        : `Excel leído (${blocks.length} registros), pero hubo un error al guardar en Firebase.`,
      'warning'
    );
  }
}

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
      btn.className = 'w-full text-left px-3 py-2 hover:bg-sky-600/25 flex items-center justify-between text-xs';
      btn.innerHTML = `<span class="font-bold text-white">${mh}</span><span class="text-slate-400 truncate ml-2">${(activosMap[mh] && activosMap[mh].area) || ''}</span>`;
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
    loadRecordIntoForm(createBlankRecord(currentMh, historyList[0] || activeRecord));
    notify('Nueva medición creada desde la plantilla anterior.', 'info');
  });

  $('mtBtnSave').addEventListener('click', saveCurrentRecord);
  $('mtImportCsv').addEventListener('change', handleCsvImport);
  $('mtChartPoint').addEventListener('change', renderChart);
  $('mtChartMetric').addEventListener('change', renderChart);

  $('mtAddPulleyBtn').addEventListener('click', () => {
    if (!activeRecord) return;
    const nombre = prompt('Nombre del nuevo Pulley / Descanso:');
    if (!nombre) return;
    activeRecord.pulleys.push({ item: activeRecord.pulleys.length + 1, elemento: nombre.trim(), laVib: '', laTemp: '', laCf: '', lbVib: '', lbTemp: '', lbCf: '', aviso: '', obs: '' });
    renderTables();
    populateChartPointSelector();
  });

  $('mtAddPointBtn').addEventListener('click', () => {
    if (!activeRecord) return;
    const comp = prompt('Componente (ej. Motor, Reductor, Bomba):', 'Motor');
    if (!comp) return;
    const pt = prompt('Nombre del punto (ej. M3H, B1V):');
    if (!pt) return;
    activeRecord.points.push({ componente: comp.trim(), punto: pt.trim().toUpperCase(), vib: '', temp: '', aviso: '', obs: '' });
    renderTables();
    populateChartPointSelector();
  });

  $('mtBtnPdf').addEventListener('click', () => window.print());
}

if (window.MonconAuth && window.MonconAuth.user) {
  initModule();
} else {
  document.addEventListener('moncon-auth-ready', initModule, { once: true });
}
