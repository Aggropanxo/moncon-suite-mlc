// ============================================================================
// Centro de Operaciones 360° por Equipo (MH) — MONCON Suite
// Cruza Ciclos, Hallazgos, Gestión SAP, Vibraciones/Temp y Análisis de Aceite
// para generar diagnóstico correlacionado, recomendaciones y gráficos cruzados.
// ============================================================================

import { db, ref, onValue, get } from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-11a';

const COL = CONFIG_PLANTA.firebase.colecciones;
const MH_RE = CONFIG_PLANTA.firebase.reglaMh.expresion || /^MH\d{3,6}[A-Z]?$/;

let activosMap = {};
let allHallazgos = [];
let allSapOrders = [];
let allCiclosCfg = {};
let currentMh = '';
let currentData = null;
let availableSeries = []; // [{ id, label, unit, source, points: [{ fecha, val }] }]
let crossChart = null;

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

function parseNum(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (!s || /^(\?|-|sinreg|no\s*se|sin\s*insumos|n\/a|s\/m)/i.test(s)) return null;
  let cleaned = s.replace(/\*+$/g, '').replace(/\s*(mm\/s|°c|ppm|cst)\s*$/i, '').trim();
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) cleaned = cleaned.replace(/,/g, '');
  else if (/^\d+,\d+$/.test(cleaned)) cleaned = cleaned.replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function setBadge(id, text, cls) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = `px-1.5 py-0.5 rounded text-[10px] font-bold ${cls}`;
}

// ============================================================================
// Extracción de series históricas (Vibraciones/Temp + Aceite) para gráfico cruzado
// ============================================================================
function buildCrossSeries(vibRecords, oilComponents) {
  const series = [];

  // 1. Series desde Mediciones TAG (Vibraciones / Temperatura / CF+)
  const orderedVib = [...(vibRecords || [])].sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));
  const vibBuckets = {};
  orderedVib.forEach((rec) => {
    if (!rec.fecha) return;
    // Soportar tanto nuevo formato `sections` como antiguo `pulleys`/`points`
    if (Array.isArray(rec.sections)) {
      rec.sections.forEach((sec) => {
        const textCols = (sec.columns || []).filter((c) => c.type === 'text');
        const numCols = (sec.columns || []).filter((c) => c.type === 'vib' || c.type === 'temp' || c.type === 'cf');
        (sec.rows || []).forEach((row, rIdx) => {
          const rowName = textCols.map((c) => String(row[c.key] || '').trim()).filter(Boolean).join(' ') || `Fila ${rIdx + 1}`;
          numCols.forEach((col) => {
            const val = parseNum(row[col.key]);
            if (val === null) return;
            const unit = col.type === 'temp' ? '°C' : (col.type === 'cf' ? 'CF+' : 'mm/s');
            const label = `[VIB] ${rowName}${col.group ? ' ' + col.group : ''} (${col.label || unit})`;
            const id = `VIB::${label}`;
            if (!vibBuckets[id]) vibBuckets[id] = { id, label, unit, source: 'vib', points: [] };
            vibBuckets[id].points.push({ fecha: rec.fecha, val });
          });
        });
      });
    } else {
      (rec.points || []).forEach((pt) => {
        const v = parseNum(pt.vib);
        if (v !== null) {
          const label = `[VIB] ${pt.componente} ${pt.punto} (mm/s)`;
          const id = `VIB::${label}`;
          if (!vibBuckets[id]) vibBuckets[id] = { id, label, unit: 'mm/s', source: 'vib', points: [] };
          vibBuckets[id].points.push({ fecha: rec.fecha, val: v });
        }
        const t = parseNum(pt.temp);
        if (t !== null) {
          const label = `[TEMP] ${pt.componente} ${pt.punto} (°C)`;
          const id = `VIB::${label}`;
          if (!vibBuckets[id]) vibBuckets[id] = { id, label, unit: '°C', source: 'vib', points: [] };
          vibBuckets[id].points.push({ fecha: rec.fecha, val: t });
        }
      });
    }
  });
  Object.values(vibBuckets).forEach((s) => {
    if (s.points.length) series.push(s);
  });

  // 2. Series desde Análisis de Aceite
  Object.values(oilComponents || {}).forEach((comp) => {
    if (!comp || !Array.isArray(comp.variables) || !Array.isArray(comp.samples)) return;
    const compShort = comp.id || comp.sheetName || 'Aceite';
    comp.variables.forEach((v) => {
      const pts = [];
      comp.samples.forEach((s) => {
        if (!s.fecha) return;
        const val = parseNum(s.values && s.values[v.key]);
        if (val !== null) pts.push({ fecha: s.fecha, val });
      });
      if (pts.length) {
        const vName = v.sublabel ? `${v.name} (${v.sublabel})` : v.name;
        const label = `[ACEITE ${compShort}] ${vName}`;
        series.push({ id: `OIL::${compShort}::${v.key}`, label, unit: '', source: 'oil', points: pts });
      }
    });
  });

  return series;
}

function populateCrossSelectors() {
  const selA = $('coSeriesA');
  const selB = $('coSeriesB');
  selA.innerHTML = '';
  selB.innerHTML = '<option value="">— Solo Eje Izquierdo —</option>';

  if (!availableSeries.length) {
    selA.innerHTML = '<option value="">Sin series numéricas cargadas</option>';
    return;
  }

  availableSeries.forEach((s) => {
    const optA = document.createElement('option');
    optA.value = s.id;
    optA.textContent = s.label;
    selA.appendChild(optA);

    const optB = document.createElement('option');
    optB.value = s.id;
    optB.textContent = s.label;
    selB.appendChild(optB);
  });

  // Preseleccionar inteligentemente: una serie de Aceite (Fe o Ferrocheck) y una de Vibración si existen ambas
  const oilFe = availableSeries.find((s) => s.source === 'oil' && /fierro|\(fe\)|ferrocheck/i.test(s.label));
  const firstVib = availableSeries.find((s) => s.source === 'vib');
  if (firstVib && oilFe) {
    selA.value = firstVib.id;
    selB.value = oilFe.id;
  } else if (oilFe) {
    selA.value = oilFe.id;
    const secondOil = availableSeries.find((s) => s.source === 'oil' && s.id !== oilFe.id && /ferrocheck|silicio|>6|fatiga/i.test(s.label));
    if (secondOil) selB.value = secondOil.id;
  }
}

function renderCrossChart() {
  const canvas = $('coCrossChart');
  if (!canvas || typeof Chart === 'undefined') return;

  const sA = availableSeries.find((s) => s.id === $('coSeriesA').value);
  const sB = availableSeries.find((s) => s.id === $('coSeriesB').value);

  if (crossChart) crossChart.destroy();
  if (!sA && !sB) return;

  // Unificar fechas ordenadas
  const dateSet = new Set();
  if (sA) sA.points.forEach((p) => dateSet.add(p.fecha));
  if (sB) sB.points.forEach((p) => dateSet.add(p.fecha));
  const labels = Array.from(dateSet).sort();

  const mapPoints = (ser) => {
    const m = {};
    ser.points.forEach((p) => { m[p.fecha] = p.val; });
    return labels.map((d) => (m[d] !== undefined ? m[d] : null));
  };

  const datasets = [];
  if (sA) {
    datasets.push({
      label: sA.label,
      data: mapPoints(sA),
      borderColor: '#0284c7',
      backgroundColor: 'rgba(2, 132, 199, 0.12)',
      yAxisID: 'y',
      tension: 0.25,
      spanGaps: true,
      pointRadius: 3.5
    });
  }
  if (sB) {
    datasets.push({
      label: sB.label,
      data: mapPoints(sB),
      borderColor: '#e11d48',
      backgroundColor: 'rgba(225, 29, 72, 0.10)',
      yAxisID: 'y1',
      tension: 0.25,
      spanGaps: true,
      pointRadius: 3.5
    });
  }

  crossChart = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      devicePixelRatio: Math.max(2, window.devicePixelRatio || 1),
      plugins: { legend: { labels: { color: '#334155', font: { size: 11 } } } },
      scales: {
        x: { ticks: { color: '#475569', font: { size: 10 }, maxRotation: 45 }, grid: { color: 'rgba(148,163,184,0.18)' } },
        y: { type: 'linear', position: 'left', beginAtZero: true, ticks: { color: '#0369a1', font: { size: 10 } }, grid: { color: 'rgba(148,163,184,0.18)' } },
        y1: { type: 'linear', position: 'right', display: Boolean(sB), beginAtZero: true, ticks: { color: '#be123c', font: { size: 10 } }, grid: { drawOnChartArea: false } }
      }
    }
  });
}

// ============================================================================
// Motor de Evaluación, Correlación y Recomendaciones 360°
// ============================================================================
function evaluateAndRender360(data) {
  const { mh, asset, cicloCfg, hallazgos, sapOrders, vibRecords, oilComponents } = data;

  // Ficha activo
  $('coAssetMh').textContent = mh;
  $('coAssetArea').textContent = (asset && asset.area) || 'Área s/i';
  $('coAssetDesc').textContent = (asset && (asset.descripcion || asset.nombre)) || 'Equipo registrado en MONCON Suite';

  // 1. Ciclo
  const cycleDays = cicloCfg && cicloCfg.cycleDays ? Number(cicloCfg.cycleDays) : 30;
  $('kpiCicloVal').textContent = `${cycleDays} días`;
  $('kpiCicloSub').textContent = (cicloCfg && cicloCfg.note) ? cicloCfg.note : (cycleDays < 30 ? 'Ciclo acotado por seguimiento' : 'Ciclo estándar');
  setBadge('kpiCicloBadge', cycleDays < 30 ? 'ACOTADO' : 'NORMAL', cycleDays < 30 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800');

  // 2. Hallazgos activos
  const activeHall = hallazgos.filter((h) => !/cerrad|normaliz|resuelt/i.test(String(h.estado || h.status || '')));
  const critHall = activeHall.filter((h) => /crit|emerg|deten|a2/i.test(String(h.criticidad || h.severidad || '')));
  $('kpiHallVal').textContent = `${activeHall.length} activo(s)`;
  $('kpiHallSub').textContent = hallazgos.length ? `${hallazgos.length} total en historial` : 'Sin hallazgos registrados';
  setBadge(
    'kpiHallBadge',
    critHall.length ? 'CRÍTICO' : (activeHall.length ? 'ALERTA' : 'OK'),
    critHall.length ? 'bg-rose-100 text-rose-800' : (activeHall.length ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800')
  );

  // 3. SAP
  const pendingSap = sapOrders.filter((o) => o.estadoSAP === 'PENDIENTE' || o.reprogramado);
  const notiSinAdj = sapOrders.filter((o) => o.estadoSAP === 'NOTI' && !o.tieneAdjunto);
  $('kpiSapVal').textContent = `${pendingSap.length} pend. / ${sapOrders.length} total`;
  $('kpiSapSub').textContent = notiSinAdj.length ? `${notiSinAdj.length} NOTI sin informe adjunto` : (sapOrders.length ? 'Órdenes al día' : 'Sin órdenes SAP cargadas');
  setBadge(
    'kpiSapBadge',
    pendingSap.length ? 'PENDIENTE' : (sapOrders.length ? 'AL DÍA' : 'S/D'),
    pendingSap.length ? 'bg-amber-100 text-amber-800' : (sapOrders.length ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600')
  );

  // 4. Vibraciones / Temp (peor valor en la última medición)
  const sortedVib = [...vibRecords].sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  const lastVib = sortedVib[0] || null;
  let maxVib = null;
  let maxTemp = null;
  let maxCf = null;
  if (lastVib) {
    if (Array.isArray(lastVib.sections)) {
      lastVib.sections.forEach((sec) => {
        (sec.columns || []).forEach((col) => {
          if (col.type !== 'vib' && col.type !== 'temp' && col.type !== 'cf') return;
          (sec.rows || []).forEach((r) => {
            const n = parseNum(r[col.key]);
            if (n === null) return;
            if (col.type === 'vib' && (maxVib === null || n > maxVib)) maxVib = n;
            if (col.type === 'temp' && (maxTemp === null || n > maxTemp)) maxTemp = n;
            if (col.type === 'cf' && (maxCf === null || n > maxCf)) maxCf = n;
          });
        });
      });
    } else {
      (lastVib.points || []).forEach((pt) => {
        const v = parseNum(pt.vib);
        const t = parseNum(pt.temp);
        if (v !== null && (maxVib === null || v > maxVib)) maxVib = v;
        if (t !== null && (maxTemp === null || t > maxTemp)) maxTemp = t;
      });
    }
  }
  const vibCrit = (maxVib !== null && maxVib > 4.5) || (maxTemp !== null && maxTemp > 66) || (maxCf !== null && maxCf > 15);
  const vibWarn = !vibCrit && ((maxVib !== null && maxVib > 2.8) || (maxTemp !== null && maxTemp > 46) || (maxCf !== null && maxCf > 10));
  $('kpiVibVal').textContent = lastVib ? `${maxVib !== null ? maxVib + ' mm/s' : '—'}${maxTemp !== null ? ' · ' + maxTemp + '°C' : ''}` : 'Sin datos';
  $('kpiVibSub').textContent = lastVib ? `Última: ${lastVib.fecha || '—'} (${vibRecords.length} reg.)` : 'Carga mediciones en Mediciones TAG';
  setBadge(
    'kpiVibBadge',
    !lastVib ? 'S/D' : (vibCrit ? 'CRÍTICO' : (vibWarn ? 'ALERTA' : 'NORMAL')),
    !lastVib ? 'bg-slate-100 text-slate-600' : (vibCrit ? 'bg-rose-100 text-rose-800' : (vibWarn ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'))
  );

  // 5. Análisis de Aceite (revisar última muestra de cada componente)
  const oilComps = Object.values(oilComponents || {});
  let oilCrit = false;
  let oilWarn = false;
  let oilFeHigh = false;
  let oilSiHigh = false;
  let oilWaterHigh = false;
  let oilSummaryParts = [];
  let lastOilDate = '';
  oilComps.forEach((comp) => {
    if (!comp || !Array.isArray(comp.samples) || !comp.samples.length) return;
    const s = comp.samples[comp.samples.length - 1];
    if (s.fecha && s.fecha > lastOilDate) lastOilDate = s.fecha;
    (comp.variables || []).forEach((v) => {
      const n = parseNum(s.values && s.values[v.key]);
      if (n === null) return;
      const name = v.name.toLowerCase();
      if (name.includes('fierro') && n >= 70) {
        if (n >= 100) oilCrit = true; else oilWarn = true;
        oilFeHigh = true;
        oilSummaryParts.push(`Fe=${n}ppm`);
      }
      if (name.includes('ferrocheck') && n >= 200) {
        if (n >= 500) oilCrit = true; else oilWarn = true;
        oilFeHigh = true;
        oilSummaryParts.push(`Ferro=${n}`);
      }
      if (name.includes('silicio') && n >= 25) {
        if (n >= 35) oilCrit = true; else oilWarn = true;
        oilSiHigh = true;
        oilSummaryParts.push(`Si=${n}ppm`);
      }
      if (name.includes('agua') && n >= 200) {
        if (n >= 500) oilCrit = true; else oilWarn = true;
        oilWaterHigh = true;
        oilSummaryParts.push(`Agua=${n}ppm`);
      }
      if (name === '>6' && n >= 21) {
        oilCrit = true;
        oilSummaryParts.push(`ISO>6=${n}`);
      }
    });
  });
  $('kpiOilVal').textContent = oilComps.length ? (oilSummaryParts.length ? oilSummaryParts.slice(0, 2).join(' · ') : `${oilComps.length} comp. OK`) : 'Sin datos';
  $('kpiOilSub').textContent = oilComps.length ? `Última muestra: ${lastOilDate || '—'}` : 'Carga Excel en Análisis Aceite';
  setBadge(
    'kpiOilBadge',
    !oilComps.length ? 'S/D' : (oilCrit ? 'CRÍTICO' : (oilWarn ? 'ALERTA' : 'NORMAL')),
    !oilComps.length ? 'bg-slate-100 text-slate-600' : (oilCrit ? 'bg-rose-100 text-rose-800' : (oilWarn ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'))
  );

  // ==========================================================================
  // Motor de Correlación Cruzada y Puntaje de Salud (0 - 100)
  // ==========================================================================
  let score = 100;
  const correlations = [];
  const actions = [];

  if (critHall.length) score -= 30;
  else if (activeHall.length) score -= 15;
  if (vibCrit) score -= 30;
  else if (vibWarn) score -= 15;
  if (oilCrit) score -= 30;
  else if (oilWarn) score -= 15;
  if (pendingSap.length) score -= 10;
  score = Math.max(5, score);

  // Reglas de cruce entre técnicas (Triángulo PdM)
  if (oilFeHigh && ((maxCf !== null && maxCf > 10) || vibCrit || vibWarn)) {
    correlations.push(`<strong class="text-rose-700">Triángulo PdM · Falla de Rodamiento Etapa 2–3:</strong> Desgaste ferroso (${oilSummaryParts.filter((p) => /Fe|Ferro/i.test(p)).join(', ')}) combinado con impacto/vibración (${maxCf !== null ? `CF+ ${maxCf}` : `${maxVib ?? '—'} mm/s`}).`);
    actions.push('Tomar espectro de envolvente / alta frecuencia y emitir <strong>Aviso SAP A2</strong>.');
  }
  if (oilSiHigh && oilFeHigh) {
    correlations.push('<strong class="text-amber-700">Triángulo PdM · Contaminación Abrasiva:</strong> Silicio (Si) + Fierro elevados indican ingreso de polvo por sello o respiradero dañado.');
    actions.push('Inspeccionar sellos, retenes y respiraderos; programar filtración o cambio de aceite.');
  }
  if (maxTemp !== null && maxTemp > 46 && (oilWaterHigh || oilCrit || oilWarn)) {
    correlations.push(`<strong class="text-amber-700">Triángulo PdM · Estrés Térmico Lubricante:</strong> Temperatura elevada (${maxTemp}°C) con condición tribológica alterada.`);
    actions.push('Verificar nivel/viscosidad de lubricante, enfriamiento y carga del equipo.');
  }

  if ((oilCrit || oilWarn) && (vibCrit || vibWarn)) {
    correlations.push('<strong class="text-rose-700">Cruce Aceite + Vibraciones:</strong> Desgaste/contaminación en lubricante confirmado por vibración/temperatura elevada. Alta probabilidad de falla mecánica activa (rodamiento/engranaje).');
    actions.push('Emitir/escalar <strong>Aviso SAP A2</strong> y planificar intervención correctiva.');
    actions.push('Acotar ciclo de monitoreo a <strong>7 días</strong> e inspeccionar tapón magnético/filtros.');
  } else if (oilCrit || oilWarn) {
    correlations.push(`<strong class="text-amber-700">Alerta Tribológica (Aceite):</strong> ${oilSummaryParts.join(', ') || 'Variables sobre límite'} sin confirmación severa aún en vibraciones (etapa temprana de desgaste o contaminación).`);
    actions.push('Realizar remuestreo de confirmación, revisar respiración/sellos y evaluar filtración o cambio de aceite.');
    actions.push('Reforzar medición de vibraciones en el componente afectado en el próximo ciclo.');
  } else if (vibCrit || vibWarn) {
    correlations.push(`<strong class="text-amber-700">Alerta Vibración/Temperatura:</strong> Máx. ${maxVib ?? '—'} mm/s / ${maxTemp ?? '—'} °C con aceite en rango normal (sugiere desalineamiento, soltura mecánica, desbalanceo o falta de lubricación en descanso).`);
    actions.push('Inspeccionar alineamiento, fijaciones, poleas/descansos y emitir <strong>Aviso SAP A1</strong>.');
  }

  if (activeHall.length && pendingSap.length) {
    correlations.push(`<strong class="text-rose-700">Riesgo de Backlog:</strong> Existen ${activeHall.length} hallazgo(s) abierto(s) y ${pendingSap.length} orden(es) SAP pendiente(s)/reprogramada(s).`);
    actions.push('Priorizar ejecución de OM pendiente en reunión de programación semanal.');
  }

  if (!correlations.length) {
    correlations.push('Sin anomalías cruzadas detectadas entre las técnicas cargadas para este equipo.');
    actions.push('Mantener monitoreo preventivo según ciclo normal de 30 días.');
  }

  // Banner de decisión
  const banner = $('coDecisionBanner');
  const scoreEl = $('coHealthScore');
  const titleEl = $('coDecisionTitle');
  const subEl = $('coDecisionSub');
  const badgeEl = $('coDecisionBadge');

  scoreEl.textContent = String(score);
  if (score <= 55) {
    banner.className = 'rounded-xl border border-rose-300 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-4';
    scoreEl.className = 'score-ring w-14 h-14 rounded-2xl bg-rose-600 text-white flex flex-col items-center justify-center font-extrabold text-xl shrink-0';
    titleEl.className = 'text-base font-extrabold text-rose-900 mt-0.5';
    titleEl.textContent = `${mh} — CONDICIÓN CRÍTICA (Intervención Prioritaria)`;
    subEl.className = 'text-xs text-rose-700 mt-0.5';
    subEl.textContent = 'Se detectaron alertas críticas o convergencia entre técnicas. Revisar recomendaciones inmediatas.';
    badgeEl.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-rose-600 text-white';
    badgeEl.textContent = 'CRÍTICO · A2';
  } else if (score <= 80) {
    banner.className = 'rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-4';
    scoreEl.className = 'score-ring w-14 h-14 rounded-2xl bg-amber-500 text-slate-950 flex flex-col items-center justify-center font-extrabold text-xl shrink-0';
    titleEl.className = 'text-base font-extrabold text-amber-900 mt-0.5';
    titleEl.textContent = `${mh} — EN SEGUIMIENTO / ALERTA`;
    subEl.className = 'text-xs text-amber-800 mt-0.5';
    subEl.textContent = 'El equipo presenta desviaciones que requieren seguimiento acotado y planificación preventiva.';
    badgeEl.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-amber-500 text-slate-950';
    badgeEl.textContent = 'ALERTA · A1';
  } else {
    banner.className = 'rounded-xl border border-emerald-300 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-4';
    scoreEl.className = 'score-ring w-14 h-14 rounded-2xl bg-emerald-600 text-white flex flex-col items-center justify-center font-extrabold text-xl shrink-0';
    titleEl.className = 'text-base font-extrabold text-emerald-900 mt-0.5';
    titleEl.textContent = `${mh} — OPERACIÓN NORMAL`;
    subEl.className = 'text-xs text-emerald-700 mt-0.5';
    subEl.textContent = 'Todas las técnicas disponibles se encuentran dentro de rangos aceptables.';
    badgeEl.className = 'px-3 py-1.5 rounded-full text-xs font-extrabold bg-emerald-600 text-white';
    badgeEl.textContent = 'NORMAL';
  }

  $('coCorrelationsList').innerHTML = correlations.map((c) => `<li>${c}</li>`).join('');
  $('coActionsList').innerHTML = actions.map((a) => `<li>${a}</li>`).join('');
  $('coRecsContainer').classList.remove('hidden');

  // Tablas consolidadas de Hallazgos y SAP
  $('coHallazgosTable').innerHTML = hallazgos.length
    ? `<table class="w-full text-left border-collapse"><thead><tr class="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600"><th class="py-1.5 px-2">Fecha</th><th class="py-1.5 px-2">Criticidad</th><th class="py-1.5 px-2">Estado</th><th class="py-1.5 px-2">Descripción</th></tr></thead><tbody class="divide-y divide-slate-100">${hallazgos.slice(0, 8).map((h) => `<tr><td class="py-1.5 px-2 whitespace-nowrap">${escapeHtml(h.fecha || '—')}</td><td class="py-1.5 px-2 font-bold">${escapeHtml(h.criticidad || h.severidad || '—')}</td><td class="py-1.5 px-2">${escapeHtml(h.estado || '—')}</td><td class="py-1.5 px-2">${escapeHtml(h.descripcion || h.sintoma || h.detalle || '—')}</td></tr>`).join('')}</tbody></table>`
    : '<p class="text-xs text-slate-400 py-4 text-center">Sin hallazgos registrados para este equipo.</p>';

  $('coSapTable').innerHTML = sapOrders.length
    ? `<table class="w-full text-left border-collapse"><thead><tr class="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600"><th class="py-1.5 px-2">Semana</th><th class="py-1.5 px-2">N° Orden</th><th class="py-1.5 px-2">Estado</th><th class="py-1.5 px-2">Trabajo</th></tr></thead><tbody class="divide-y divide-slate-100">${sapOrders.slice(0, 8).map((o) => `<tr><td class="py-1.5 px-2 whitespace-nowrap">${escapeHtml(o.semanaPlanificada || '—')}</td><td class="py-1.5 px-2 font-bold text-blue-700">${escapeHtml(o.numeroOrden || '—')}</td><td class="py-1.5 px-2 font-bold">${escapeHtml(o.estadoSAP || '—')}</td><td class="py-1.5 px-2">${escapeHtml(o.descripcionTrabajo || '—')}</td></tr>`).join('')}</tbody></table>`
    : '<p class="text-xs text-slate-400 py-4 text-center">Sin órdenes SAP asociadas a este equipo.</p>';

  // Guardar resumen de texto plano para WhatsApp
  currentData.summaryText = [
    `*RESUMEN 360° EQUIPO ${mh}* (${(asset && asset.area) || 'MLC'})`,
    `• Salud Integral: *${score}/100* (${badgeEl.textContent})`,
    `• Ciclo: ${cycleDays} días`,
    `• Hallazgos activos: ${activeHall.length}`,
    `• SAP pendientes: ${pendingSap.length} / ${sapOrders.length}`,
    `• Vibraciones/Temp: ${$('kpiVibVal').textContent}`,
    `• Análisis Aceite: ${$('kpiOilVal').textContent}`,
    `*Recomendaciones:*`,
    ...actions.map((a) => `- ${a.replace(/<[^>]+>/g, '')}`)
  ].join('\n');
}

// ============================================================================
// Carga paralela de todos los módulos para un MH
// ============================================================================
async function loadEquipo360(mhRaw) {
  const mh = String(mhRaw || '').trim().toUpperCase();
  if (!MH_RE.test(mh)) {
    notify('Ingresa un código MH válido (ej. MH2705).', 'warning');
    return;
  }
  currentMh = mh;
  $('coEquipoInput').value = mh;
  $('coEquipoSuggest').classList.add('hidden');

  const safeGet = async (path) => {
    try {
      const s = await get(ref(db, path));
      return s.val();
    } catch (e) {
      return null;
    }
  };

  const [cicloCfg, vibRaw, oilRaw] = await Promise.all([
    safeGet(`${COL.ciclosConfig || 'moncon_ciclos_config_v3'}/${mh}`),
    safeGet(`${COL.medicionesTag || 'moncon_mediciones_tag_v1'}/${mh}`),
    safeGet(`${COL.analisisAceite || 'moncon_analisis_aceite_v1'}/${mh}`)
  ]);

  const hallazgos = allHallazgos.filter((h) => String(h.equipo || h.tag || '').toUpperCase() === mh);
  const sapOrders = allSapOrders.filter((o) => String(o.tagEquipo || '').toUpperCase() === mh);
  const vibRecords = vibRaw ? Object.values(vibRaw).filter(Boolean) : [];
  const oilComponents = oilRaw || {};

  currentData = {
    mh,
    asset: activosMap[mh] || null,
    cicloCfg,
    hallazgos,
    sapOrders,
    vibRecords,
    oilComponents
  };

  evaluateAndRender360(currentData);
  availableSeries = buildCrossSeries(vibRecords, oilComponents);
  populateCrossSelectors();
  renderCrossChart();
}

function renderBadActorsRanking() {
  const container = $('coBadActorsTable');
  const badge = $('coBadActorsBadge');
  if (!container) return;

  const map = new Map();
  const ensure = (mh) => {
    const clean = String(mh || '').trim().toUpperCase();
    if (!MH_RE.test(clean)) return null;
    if (!map.has(clean)) {
      const asset = activosMap[clean] || {};
      map.set(clean, {
        mh: clean,
        area: asset.area || '—',
        desc: asset.descripcion || asset.nombre || '—',
        critHall: 0,
        activeHall: 0,
        totalHall: 0,
        sapPend: 0,
        cycleDays: 30,
        risk: 0
      });
    }
    return map.get(clean);
  };

  allHallazgos.forEach((h) => {
    const item = ensure(h.equipo || h.tag);
    if (!item) return;
    item.totalHall++;
    const closed = /cerrad|normaliz|resuelt/i.test(String(h.estado || h.status || ''));
    if (!closed) {
      item.activeHall++;
      if (/crit|emerg|deten|a2/i.test(String(h.criticidad || h.severidad || ''))) {
        item.critHall++;
        item.risk += 25;
      } else {
        item.risk += 12;
      }
    }
  });

  allSapOrders.forEach((o) => {
    const item = ensure(o.tagEquipo);
    if (!item) return;
    if (o.estadoSAP === 'PENDIENTE' || o.reprogramado) {
      item.sapPend++;
      item.risk += 12;
    } else if (o.estadoSAP === 'NOTI' && !o.tieneAdjunto) {
      item.risk += 6;
    }
  });

  Object.entries(allCiclosCfg || {}).forEach(([mh, cfg]) => {
    const item = ensure(mh);
    if (!item || !cfg) return;
    const days = Number(cfg.cycleDays) || 30;
    item.cycleDays = days;
    if (days < 30) item.risk += 15;
  });

  map.forEach((item) => {
    if (item.totalHall > 2) item.risk += (item.totalHall - 2) * 5;
  });

  const top = Array.from(map.values())
    .filter((x) => x.risk > 0)
    .sort((a, b) => b.risk - a.risk || b.critHall - a.critHall || b.activeHall - a.activeHall)
    .slice(0, 10);

  if (badge) badge.textContent = `${top.length} priorizado(s)`;
  if (!top.length) {
    container.innerHTML = '<p class="text-xs text-slate-400 py-4 text-center">Sin equipos con riesgo acumulado en PdM / SAP.</p>';
    return;
  }

  container.innerHTML = `
    <table class="mp-table mp-table--compact w-full text-left border-collapse">
      <thead>
        <tr>
          <th>#</th>
          <th>Equipo</th>
          <th>Área</th>
          <th>Ciclo</th>
          <th>Hall. Activos (Crít.)</th>
          <th>Histórico</th>
          <th>SAP Pend.</th>
          <th class="text-right">Índice Riesgo</th>
        </tr>
      </thead>
      <tbody>
        ${top.map((r, i) => `
          <tr data-bad-mh="${escapeHtml(r.mh)}" data-severity="${r.critHall > 0 || r.risk >= 50 ? 'crit' : 'warn'}" class="cursor-pointer">
            <td class="num font-bold">${i + 1}</td>
            <td class="num font-extrabold text-cyan-400">${escapeHtml(r.mh)}</td>
            <td>${escapeHtml(r.area)}</td>
            <td class="num">${r.cycleDays}d</td>
            <td class="num">${r.activeHall} (${r.critHall})</td>
            <td class="num">${r.totalHall}</td>
            <td class="num">${r.sapPend}</td>
            <td class="num text-right font-extrabold">${r.risk}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>`;

  container.querySelectorAll('tr[data-bad-mh]').forEach((tr) => {
    tr.addEventListener('click', () => loadEquipo360(tr.getAttribute('data-bad-mh')));
  });
}

function initModule() {
  onValue(ref(db, COL.activosCriticos || 'activos_criticos'), (snap) => {
    activosMap = snap.val() || {};
    renderBadActorsRanking();
  });

  onValue(ref(db, COL.hallazgos || 'moncon_hallazgos_v4'), (snap) => {
    const raw = snap.val() || {};
    allHallazgos = Object.values(raw).filter(Boolean);
    renderBadActorsRanking();
    if (currentMh) loadEquipo360(currentMh);
  });

  onValue(ref(db, COL.controlSap || 'moncon_control_sap_v1'), (snap) => {
    const raw = snap.val() || {};
    allSapOrders = Object.values(raw).filter(Boolean);
    renderBadActorsRanking();
    if (currentMh) loadEquipo360(currentMh);
  });

  onValue(ref(db, COL.ciclosConfig || 'moncon_ciclos_config_v3'), (snap) => {
    allCiclosCfg = snap.val() || {};
    renderBadActorsRanking();
  });

  $('coEquipoInput').addEventListener('input', () => {
    const q = ($('coEquipoInput').value || '').trim().toUpperCase();
    const box = $('coEquipoSuggest');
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
      btn.addEventListener('click', () => loadEquipo360(mh));
      box.appendChild(btn);
    });
    box.classList.remove('hidden');
  });

  $('coEquipoInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      loadEquipo360($('coEquipoInput').value);
    }
  });

  $('coBtnLoad').addEventListener('click', () => loadEquipo360($('coEquipoInput').value));
  $('coSeriesA').addEventListener('change', renderCrossChart);
  $('coSeriesB').addEventListener('change', renderCrossChart);
async function exportCoPdf() {
  if (!currentData || !currentMh) {
    notify('Consulta un equipo MH antes de generar el PDF.', 'warning');
    return;
  }

  const { mh, asset, cicloCfg, hallazgos, sapOrders } = currentData;
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const stamp = `${dd}-${mm}-${yy}`;
  const identidad = CONFIG_PLANTA.identidad || {};

  const badgeText = ($('coVerdictBadge') && $('coVerdictBadge').textContent.trim()) || 'NORMAL';
  const statusTone = /cr[ií]tico/i.test(badgeText) ? 'critical' : /alerta|atenci/i.test(badgeText) ? 'warning' : 'normal';
  const cycleDays = cicloCfg && cicloCfg.cycleDays ? Number(cicloCfg.cycleDays) : 30;

  const correlations = Array.from(document.querySelectorAll('#coCorrelationsList li')).map((li) => li.textContent.trim()).filter(Boolean);
  const actions = Array.from(document.querySelectorAll('#coActionsList li')).map((li) => li.textContent.trim()).filter(Boolean);

  const sections = [];
  if (correlations.length || actions.length) {
    sections.push({
      heading: 'Diagnóstico Correlacionado y Acciones',
      tone: statusTone,
      paragraphs: [
        ...correlations.map((c) => `Correlación: ${c}`),
        ...actions.map((a) => `Acción: ${a}`)
      ]
    });
  }

  if (hallazgos.length) {
    sections.push({
      heading: 'Hallazgos del Equipo',
      table: {
        headers: ['Fecha', 'Criticidad', 'Estado', 'Descripción'],
        rows: hallazgos.slice(0, 15).map((h) => [
          h.fecha || '—',
          h.criticidad || h.severidad || '—',
          h.estado || '—',
          h.descripcion || h.sintoma || h.detalle || '—'
        ]),
        widths: [1, 1.1, 1, 2.9]
      }
    });
  }

  if (sapOrders.length) {
    sections.push({
      heading: 'Órdenes SAP Asociadas',
      table: {
        headers: ['Semana', 'N° Orden', 'Estado', 'Trabajo'],
        rows: sapOrders.slice(0, 15).map((o) => [
          o.semanaPlanificada || '—',
          o.numeroOrden || '—',
          o.estadoSAP || '—',
          o.descripcionTrabajo || '—'
        ]),
        widths: [1, 1.1, 1, 2.9]
      }
    });
  }

  if (crossChart && crossChart.canvas) {
    sections.push({
      heading: 'Tendencia Cruzada Multitécnica',
      image: {
        dataUrl: crossChart.canvas.toDataURL('image/png'),
        width: crossChart.canvas.width,
        height: crossChart.canvas.height,
        caption: `Comparativo histórico de variables para ${mh}`
      }
    });
  }

  try {
    await generateCorporatePdf({
      title: `Centro de Operaciones 360° · ${mh}`,
      subtitle: `${identidad.organizacion || 'CPF Ingeniería Ltda'} · ${identidad.planta || 'Mina Los Colorados'} · ${(asset && (asset.descripcion || asset.nombre)) || 'Vista Integral'}`,
      fileName: `Operaciones_360_${mh}_${stamp}.pdf`,
      reference: `CO360-${mh}-${dd}${mm}${yy}`,
      status: { text: badgeText, tone: statusTone },
      meta: [
        { label: 'Equipo (MH)', value: mh },
        { label: 'Área Planta', value: (asset && asset.area) || '—' },
        { label: 'Fecha Emisión', value: stamp },
        { label: 'Descripción', value: (asset && (asset.descripcion || asset.nombre)) || '—', wide: true }
      ],
      kpis: [
        { label: 'Ciclo Medición', value: `${cycleDays} días`, sub: ($('kpiCicloBadge') && $('kpiCicloBadge').textContent) || '', tone: cycleDays < 30 ? 'warning' : 'normal' },
        { label: 'Hallazgos', value: ($('kpiHallVal') && $('kpiHallVal').textContent) || '0', sub: ($('kpiHallBadge') && $('kpiHallBadge').textContent) || '', tone: statusTone },
        { label: 'Gestión SAP', value: ($('kpiSapVal') && $('kpiSapVal').textContent) || '—', sub: ($('kpiSapBadge') && $('kpiSapBadge').textContent) || '', tone: 'info' },
        { label: 'Vib. / Aceite', value: ($('kpiVibVal') && $('kpiVibVal').textContent) || '—', sub: ($('kpiOilVal') && $('kpiOilVal').textContent) || '', tone: 'navy' }
      ],
      sections
    });
  } catch (err) {
    console.error('Error generando PDF Centro 360°:', err);
    notify('No se pudo generar el PDF del equipo.', 'error');
  }
}

  $('coBtnPdf').addEventListener('click', exportCoPdf);

  $('coBtnCopySummary').addEventListener('click', async () => {
    if (!currentData || !currentData.summaryText) {
      notify('Consulta un equipo MH primero para copiar su resumen.', 'warning');
      return;
    }
    try {
      await navigator.clipboard.writeText(currentData.summaryText);
      notify('Resumen ejecutivo copiado al portapapeles (listo para WhatsApp).', 'success');
    } catch (e) {
      notify('No se pudo copiar automáticamente al portapapeles.', 'warning');
    }
  });

  // Soportar ?mh=MH2705 en la URL
  const params = new URLSearchParams(window.location.search);
  const initialMh = params.get('mh');
  if (initialMh && MH_RE.test(initialMh.toUpperCase())) {
    loadEquipo360(initialMh);
  }
}

if (window.MonconAuth && window.MonconAuth.user) {
  initModule();
} else {
  document.addEventListener('moncon-auth-ready', initModule, { once: true });
}
