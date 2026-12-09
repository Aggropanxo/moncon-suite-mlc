// ============================================================================
// Módulo Ejecutivo MONCON Pro — Portal (index.html)
// 1. Hoja de Vida 360° del Activo (buscador unificado por MH)
// 2. Detector automático de Bad Actors (equipos reincidentes)
// 3. Indicador de Fallas Evitadas (Valor del MONCON)
// ============================================================================

import { db, ref, onValue } from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';

const COL = CONFIG_PLANTA.firebase.colecciones;
const MH_RE = CONFIG_PLANTA.firebase.reglaMh.expresion || /^MH\d{3,6}[A-Z]?$/;

const data = {
  activos: {},
  hallazgos: {},
  ciclosCfg: {},
  dynamox: {},
  informes: {}
};

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function mountPortalWidgets() {
  if (document.getElementById('monconProSection')) return;

  // Insertar justo después del primer <section> principal del portal
  const main = document.querySelector('main') || document.body;
  const firstSection = main.querySelector('section');

  const section = document.createElement('section');
  section.id = 'monconProSection';
  section.className = 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-5 mb-2';
  section.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <!-- 1. Buscador 360° Hoja de Vida -->
      <div class="glass-card mp-card rounded-2xl bg-white border border-slate-200 p-4 text-slate-800 shadow-sm flex flex-col justify-between gap-3">
        <div>
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <h3 class="text-xs font-bold uppercase tracking-wider text-blue-700">
              <i class="fa-solid fa-magnifying-glass-chart mr-1.5"></i>Hoja de Vida 360° del Equipo
            </h3>
            <span class="text-[10px] text-slate-500">Vista unificada</span>
          </div>
          <p class="text-[11px] text-slate-500 mb-2.5">Busca un equipo MH para ver en un clic su ciclo, hallazgos, sensores Dynamox e informes OM.</p>
          <div class="relative">
            <input id="proMhSearch" type="text" autocomplete="off" placeholder="Buscar MH (ej. 5101 o 09)..."
              class="w-full rounded-xl bg-white border border-slate-300 px-3 py-2 text-xs font-bold uppercase text-slate-900 focus:outline-none focus:border-blue-500" />
            <div id="proMhResults" class="hidden absolute left-0 right-0 top-full mt-1 z-40 max-h-56 overflow-y-auto rounded-xl bg-white border border-slate-300 shadow-xl divide-y divide-slate-100"></div>
          </div>
        </div>
      </div>

      <!-- 2. Top Bad Actors (Equipos Reincidentes) -->
      <div class="glass-card mp-card rounded-2xl bg-white border border-rose-200 p-4 text-slate-800 shadow-sm">
        <div class="flex items-center justify-between gap-2 mb-2">
          <h3 class="text-xs font-bold uppercase tracking-wider text-rose-700">
            <i class="fa-solid fa-fire-flame-curved mr-1.5"></i>Bad Actors (Reincidentes)
          </h3>
          <span id="proBadActorsCount" class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">0 equipos</span>
        </div>
        <div id="proBadActorsList" class="space-y-1.5 text-xs text-slate-600">Analizando reincidencia...</div>
      </div>

      <!-- 3. Valor MONCON: Fallas Evitadas -->
      <div class="glass-card mp-card rounded-2xl bg-white border border-emerald-200 p-4 text-slate-800 shadow-sm flex flex-col justify-between">
        <div class="flex items-center justify-between gap-2 mb-1">
          <h3 class="text-xs font-bold uppercase tracking-wider text-emerald-700">
            <i class="fa-solid fa-shield-halved mr-1.5"></i>Valor MONCON · Fallas Evitadas
          </h3>
          <span class="text-[10px] text-emerald-700 font-semibold">Confiabilidad</span>
        </div>
        <div class="flex items-baseline gap-4 my-1">
          <div>
            <div id="proAvoidedCount" class="text-2xl font-extrabold text-slate-900 tabular-nums">0</div>
            <div class="text-[11px] text-slate-500">Intervenciones planificadas</div>
          </div>
          <div class="border-l border-slate-200 pl-4">
            <div id="proAvoidedHours" class="text-2xl font-extrabold text-emerald-600 tabular-nums">0 h</div>
            <div class="text-[11px] text-slate-500">Detención estimada evitada</div>
          </div>
        </div>
        <p class="text-[11px] text-slate-500 mt-1">Calculado desde hallazgos críticos/alerta cerrados y marcados como falla evitada.</p>
      </div>
    </div>
  `;

  if (firstSection && firstSection.parentNode) {
    firstSection.insertAdjacentElement('afterend', section);
  } else {
    main.prepend(section);
  }

  // Modal Hoja de Vida 360°
  const modal = document.createElement('div');
  modal.id = 'proAsset360Modal';
  modal.className = 'fixed inset-0 z-[85] hidden bg-black/80 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-slate-900 border border-slate-700 text-slate-100 rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl" onclick="event.stopPropagation()">
      <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800">
        <div class="min-w-0">
          <h3 id="pro360Title" class="text-base font-extrabold text-white truncate">Hoja de Vida 360°</h3>
          <p id="pro360Sub" class="text-xs text-slate-400 truncate"></p>
        </div>
        <button id="pro360Close" type="button" class="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div id="pro360Body" class="p-5 overflow-y-auto space-y-4 text-xs"></div>
    </div>
  `;
  modal.addEventListener('click', () => modal.classList.add('hidden'));
  document.body.appendChild(modal);
  document.getElementById('pro360Close').addEventListener('click', () => modal.classList.add('hidden'));

  // Eventos buscador 360°
  const input = document.getElementById('proMhSearch');
  const results = document.getElementById('proMhResults');
  input.addEventListener('input', () => {
    const q = (input.value || '').trim().toUpperCase();
    if (q.length < 2) {
      results.classList.add('hidden');
      return;
    }
    const allMhs = new Set([
      ...Object.keys(data.activos || {}),
      ...Object.keys(data.ciclosCfg || {}),
      ...Object.values(data.hallazgos || {}).map((h) => h && h.equipo).filter(Boolean)
    ]);
    const matches = Array.from(allMhs)
      .filter((mh) => {
        if (!MH_RE.test(mh)) return false;
        const act = data.activos[mh] || {};
        const txt = `${mh} ${act.descripcion || ''} ${act.tipo || ''} ${act.area || ''}`.toUpperCase();
        return txt.includes(q);
      })
      .sort()
      .slice(0, 10);

    if (!matches.length) {
      results.classList.add('hidden');
      return;
    }
    results.innerHTML = '';
    matches.forEach((mh) => {
      const act = data.activos[mh] || {};
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'w-full text-left px-3 py-2 hover:bg-sky-600/25 flex items-center justify-between gap-2';
      btn.innerHTML = `
        <div class="min-w-0">
          <div class="font-bold text-white text-xs">${esc(mh)}</div>
          <div class="text-[11px] text-slate-400 truncate">${esc(act.descripcion || act.tipo || 'Activo MH')}</div>
        </div>
        <span class="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-sky-300 shrink-0">${esc(act.area || '—')}</span>
      `;
      btn.addEventListener('click', () => {
        results.classList.add('hidden');
        input.value = mh;
        openAsset360(mh);
      });
      results.appendChild(btn);
    });
    results.classList.remove('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !results.contains(e.target)) {
      results.classList.add('hidden');
    }
  });
}

function openAsset360(mh) {
  const modal = document.getElementById('proAsset360Modal');
  const title = document.getElementById('pro360Title');
  const sub = document.getElementById('pro360Sub');
  const body = document.getElementById('pro360Body');

  const act = data.activos[mh] || {};
  const cfg = data.ciclosCfg[mh] || {};
  const hallazgosEq = Object.values(data.hallazgos || {})
    .filter((h) => h && String(h.equipo || '').toUpperCase() === mh)
    .sort((a, b) => (b.creadoEn || 0) - (a.creadoEn || 0));

  const dynamoxEq = Object.values(data.dynamox || {})
    .filter((s) => s && String(s.equipo || s.mh || '').toUpperCase() === mh);

  const informesEq = Object.values(data.informes || {})
    .filter((inf) => inf && String(inf.equipo || inf.mh || '').toUpperCase() === mh);

  title.textContent = `${mh} — ${act.descripcion || act.tipo || 'Hoja de Vida 360°'}`;
  sub.textContent = `Área: ${act.area || cfg.areaReal || '—'} · Ciclo: ${cfg.cycleDays || 30} días · Criticidad: ${act.criticidad || '—'}`;

  const hallHtml = hallazgosEq.length
    ? hallazgosEq.slice(0, 8).map((h) => `
        <div class="rounded-xl bg-slate-950 border border-slate-800 p-2.5 flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="font-bold text-slate-100">${esc(h.criticidad || 'ALERTA')} · ${esc(h.estado || h.condicion || 'ACTIVO')} <span class="text-slate-400 font-normal">(${esc(h.fecha || '—')})</span></div>
            <p class="text-slate-300 mt-0.5">${esc(h.descripcion || h.sintoma || '')}</p>
          </div>
          ${h.foto ? `<a href="${esc(h.foto)}" target="_blank" rel="noopener" class="shrink-0 text-sky-400 hover:underline text-[11px]">Ver foto</a>` : ''}
        </div>
      `).join('')
    : '<p class="text-slate-400">Sin hallazgos registrados para este equipo.</p>';

  body.innerHTML = `
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <div class="rounded-xl bg-slate-950 border border-slate-800 p-3">
        <div class="text-[10px] text-slate-400">Hallazgos</div>
        <div class="text-lg font-extrabold text-white">${hallazgosEq.length}</div>
      </div>
      <div class="rounded-xl bg-slate-950 border border-slate-800 p-3">
        <div class="text-[10px] text-slate-400">Sensores Dynamox</div>
        <div class="text-lg font-extrabold text-sky-300">${dynamoxEq.length}</div>
      </div>
      <div class="rounded-xl bg-slate-950 border border-slate-800 p-3">
        <div class="text-[10px] text-slate-400">Informes OM</div>
        <div class="text-lg font-extrabold text-indigo-300">${informesEq.length}</div>
      </div>
      <div class="rounded-xl bg-slate-950 border border-slate-800 p-3">
        <div class="text-[10px] text-slate-400">Último Ciclo</div>
        <div class="text-sm font-bold text-emerald-300 mt-1">${esc((cfg.ultimoCiclo && cfg.ultimoCiclo.pms) || '—')}</div>
      </div>
    </div>

    <div class="space-y-2">
      <h4 class="text-xs font-bold uppercase tracking-wider text-amber-300">Historial de Hallazgos (${hallazgosEq.length})</h4>
      ${hallHtml}
    </div>
  `;

  modal.classList.remove('hidden');
}

function renderMonconProAnalytics() {
  const allH = Object.values(data.hallazgos || {}).filter((h) => h && h.equipo);

  // 1. Bad Actors (>= 2 hallazgos en el mismo MH)
  const byEq = {};
  allH.forEach((h) => {
    const eq = String(h.equipo).toUpperCase();
    if (!MH_RE.test(eq)) return;
    if (!byEq[eq]) byEq[eq] = [];
    byEq[eq].push(h);
  });

  const badActors = Object.entries(byEq)
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 4);

  const baCount = document.getElementById('proBadActorsCount');
  const baList = document.getElementById('proBadActorsList');
  if (baCount) baCount.textContent = `${badActors.length} equipo${badActors.length === 1 ? '' : 's'}`;
  if (baList) {
    if (!badActors.length) {
      baList.innerHTML = '<p class="text-[11px] text-slate-400">Sin equipos reincidentes (≥ 2 hallazgos) por el momento.</p>';
    } else {
      baList.innerHTML = '';
      badActors.forEach(([eq, list]) => {
        const last = list[list.length - 1] || {};
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'w-full text-left rounded-lg bg-slate-950/80 hover:bg-rose-500/15 border border-slate-800 px-2.5 py-1.5 flex items-center justify-between gap-2 transition';
        row.innerHTML = `
          <div class="min-w-0">
            <span class="font-bold text-white">${esc(eq)}</span>
            <span class="text-[11px] text-slate-400 ml-1.5 truncate">${esc(last.area || '')}</span>
          </div>
          <span class="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/20 text-rose-300">${list.length} hallazgos</span>
        `;
        row.addEventListener('click', () => openAsset360(eq));
        baList.appendChild(row);
      });
    }
  }

  // 2. Valor MONCON: Fallas Evitadas
  const avoided = allH.filter((h) => {
    const st = String(h.estado || h.condicion || '').toUpperCase();
    const crit = String(h.criticidad || '').toUpperCase();
    return h.fallaEvitada === true || ((st === 'RESUELTO' || st === 'CERRADO') && (crit === 'CRITICO' || crit === 'ALERTA'));
  });
  const totalHours = avoided.reduce((acc, h) => {
    const explicit = Number(h.horasEvitadas);
    if (Number.isFinite(explicit) && explicit > 0) return acc + explicit;
    const crit = String(h.criticidad || '').toUpperCase();
    return acc + (crit === 'CRITICO' ? 8 : 4);
  }, 0);

  const avCount = document.getElementById('proAvoidedCount');
  const avHours = document.getElementById('proAvoidedHours');
  if (avCount) avCount.textContent = String(avoided.length);
  if (avHours) avHours.textContent = `${totalHours} h`;
}

function startMonconPro() {
  mountPortalWidgets();
  onValue(ref(db, COL.activosCriticos || 'activos_criticos'), (s) => { data.activos = s.val() || {}; });
  onValue(ref(db, COL.ciclosConfig || 'moncon_ciclos_config_v3'), (s) => { data.ciclosCfg = s.val() || {}; });
  onValue(ref(db, COL.sensoresDynamox || 'moncon_sensores_dynamox_v1'), (s) => { data.dynamox = s.val() || {}; });
  onValue(ref(db, COL.historialInformes || 'historial_informes'), (s) => { data.informes = s.val() || {}; });
  onValue(ref(db, COL.hallazgos || 'moncon_hallazgos_v4'), (s) => {
    data.hallazgos = s.val() || {};
    renderMonconProAnalytics();
  });
}

if (window.MonconAuth && window.MonconAuth.user) {
  startMonconPro();
} else {
  document.addEventListener('moncon-auth-ready', startMonconPro, { once: true });
}
