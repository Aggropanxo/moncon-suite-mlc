// ============================================================================
// BIBLIOTECA DE APOYO: CONCEPTOS, GLOSARIO, MÁQUINAS Y BUSCADOR
// ----------------------------------------------------------------------------
// - Conceptos: artículos por tema con bloques Básico / Intermedio / Avanzado.
// - Glosario: términos con búsqueda.
// - Máquinas: guía por tipo de equipo (fallas típicas, dónde medir, frecuencias).
// - Buscador: fichas de fallas (qué es, máquinas, tips, análisis, recomendaciones, órbita).
// Eventos: "biblioteca-open-search" (con detail.query) y "biblioteca-open-sim" (detail.fault).
// ============================================================================

import { ARTICLES, GLOSSARY, MACHINES, KNOWLEDGE, LEVELS } from './biblioteca-contenido.js?v=2026-12-07g';

const LEVEL_LABEL = { basico: 'Básico', intermedio: 'Intermedio', avanzado: 'Avanzado' };
const BLOCK_STYLE = {
  p: '',
  ul: '',
  tip: 'bg-blue-50 border-blue-200 text-blue-900',
  warn: 'bg-amber-50 border-amber-200 text-amber-900'
};

let depth = 'basico';
let activeArticle = ARTICLES[0].id;
let articleFilter = '';

function norm(value) {
  return String(value == null ? '' : value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function openSearch(query) {
  document.dispatchEvent(new CustomEvent('biblioteca-open-search', { detail: { query } }));
}

function openArticle(id) {
  activeArticle = id;
  if (window.bibliotecaSetTab) window.bibliotecaSetTab('conceptos');
  paintArticleList();
  paintReader();
  const reader = document.getElementById('artReader');
  if (reader) reader.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function visibleBlocks(article) {
  const max = LEVELS.indexOf(depth);
  return article.blocks.filter((b) => LEVELS.indexOf(b.n) <= max);
}

function levelBadge(n) {
  if (n === 'basico') return '';
  const tone = n === 'intermedio' ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-purple-50 text-purple-700 border-purple-200';
  return `<span class="ml-2 align-middle rounded-full border px-1.5 py-px text-[9px] font-bold uppercase tracking-wider ${tone}">${LEVEL_LABEL[n]}</span>`;
}

function renderBlock(b) {
  const badge = levelBadge(b.n);
  if (b.t === 'ul') {
    return `<div class="space-y-1">${badge ? `<div>${badge}</div>` : ''}<ul class="list-disc pl-5 space-y-1.5 text-[13px] text-slate-700 leading-relaxed">${b.v.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`;
  }
  if (b.t === 'tip' || b.t === 'warn') {
    const icon = b.t === 'tip' ? 'fa-lightbulb' : 'fa-triangle-exclamation';
    const label = b.t === 'tip' ? 'Consejo' : 'Atención';
    return `<div class="rounded-lg border ${BLOCK_STYLE[b.t]} p-3.5"><p class="text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1.5"><i class="fa-solid ${icon}"></i> ${label}${badge}</p><p class="mt-1.5 text-[13px] leading-relaxed">${esc(b.v)}</p></div>`;
  }
  return `<p class="text-[14px] text-slate-700 leading-relaxed">${badge}${esc(b.v)}</p>`;
}

// ---------------------------------------------------------------- CONCEPTOS
function renderConceptos() {
  const root = document.getElementById('tab-conceptos');
  if (!root) return;

  root.innerHTML = `
    <div class="grid lg:grid-cols-12 gap-4">
      <aside class="lg:col-span-4 xl:col-span-3 space-y-3">
        <div class="glass-card rounded-xl p-4">
          <p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Buscar en conceptos</p>
          <input id="artFilter" type="search" value="${esc(articleFilter)}" placeholder="Ej.: fase, FFT, rodamiento…"
            class="mt-2 w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" />
        </div>
        <div id="artList" class="glass-card rounded-xl p-2 space-y-3 max-h-[70vh] overflow-y-auto"></div>
      </aside>
      <article id="artReader" class="lg:col-span-8 xl:col-span-9 glass-card rounded-xl p-5 space-y-5"></article>
    </div>
  `;

  document.getElementById('artFilter').addEventListener('input', (e) => {
    articleFilter = e.target.value;
    paintArticleList();
  });
  paintArticleList();
  paintReader();
}

function paintArticleList() {
  const list = document.getElementById('artList');
  if (!list) return;
  const q = norm(articleFilter);
  const rank = (a) => {
    if (!q) return 0;
    if (norm(a.title).includes(q)) return 0;
    if (norm(a.summary).includes(q)) return 1;
    return 2;
  };
  const matches = ARTICLES
    .map((a, i) => ({ a, i }))
    .filter(({ a }) => !q || norm(a.title).includes(q) || norm(a.summary).includes(q) || a.blocks.some((b) => norm(b.v).includes(q)))
    .sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i)
    .map(({ a }) => a);

  if (!matches.length) {
    list.innerHTML = '<p class="p-4 text-xs text-slate-500 text-center">Sin artículos para esa búsqueda.</p>';
    return;
  }

  const sections = [...new Set(matches.map((a) => a.section))];
  list.innerHTML = sections.map((s) => `
    <div>
      <p class="px-2 pt-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">${esc(s)}</p>
      <div class="mt-1 space-y-0.5">
        ${matches.filter((a) => a.section === s).map((a) => `
          <button type="button" data-art="${a.id}" class="w-full text-left rounded-lg px-3 py-2 text-[12px] font-semibold transition ${a.id === activeArticle ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20' : 'text-slate-700 hover:bg-slate-100'}">
            ${esc(a.title)}
          </button>`).join('')}
      </div>
    </div>`).join('');

  list.querySelectorAll('[data-art]').forEach((btn) => btn.addEventListener('click', () => {
    activeArticle = btn.dataset.art;
    paintArticleList();
    paintReader();
    document.getElementById('artReader')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

function paintReader() {
  const reader = document.getElementById('artReader');
  if (!reader) return;
  const article = ARTICLES.find((a) => a.id === activeArticle) || ARTICLES[0];
  const blocks = visibleBlocks(article);
  const hidden = article.blocks.length - blocks.length;

  reader.innerHTML = `
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-700">${esc(article.section)}</p>
        <h2 class="text-xl font-extrabold text-slate-900 mt-1">${esc(article.title)}</h2>
        <p class="text-xs text-slate-500 mt-1">${esc(article.summary)}</p>
      </div>
      <div class="flex flex-wrap gap-1.5" id="depthBar">
        ${LEVELS.map((l) => `<button type="button" data-depth="${l}" class="filter-btn ${l === depth ? 'active' : ''}">${LEVEL_LABEL[l]}</button>`).join('')}
      </div>
    </div>
    <p class="text-[11px] text-slate-500">
      Nivel de lectura: <strong class="text-slate-700">${LEVEL_LABEL[depth]}</strong>.
      ${depth === 'basico' ? 'Lo esencial para entender el tema.' : depth === 'intermedio' ? 'Incluye criterios de análisis y detalles de aplicación.' : 'Incluye fundamentos técnicos y casos avanzados.'}
      ${hidden > 0 ? `<span class="text-blue-700">Hay ${hidden} bloque(s) más en niveles superiores.</span>` : ''}
    </p>
    <div class="space-y-4">${blocks.map(renderBlock).join('')}</div>
    ${article.see && article.see.length ? `
      <div class="pt-4 border-t border-slate-200">
        <p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Ver también en el buscador técnico</p>
        <div class="mt-2 flex flex-wrap gap-1.5">
          ${article.see.map((s) => `<button type="button" data-see="${esc(s)}" class="filter-btn">${esc(s)}</button>`).join('')}
        </div>
      </div>` : ''}
  `;

  reader.querySelectorAll('[data-depth]').forEach((btn) => btn.addEventListener('click', () => {
    depth = btn.dataset.depth;
    paintReader();
  }));
  reader.querySelectorAll('[data-see]').forEach((btn) => btn.addEventListener('click', () => openSearch(btn.dataset.see)));
}

// ------------------------------------------------------------- GLOSARIO
function renderGlosario() {
  const root = document.getElementById('tab-glosario');
  if (!root) return;
  root.innerHTML = `
    <div class="glass-card rounded-xl p-5">
      <h2 class="text-sm font-extrabold uppercase tracking-wider text-slate-900">Glosario</h2>
      <p class="text-[11px] text-slate-500 mt-0.5">Términos de vibraciones y monitoreo de condición, en lenguaje simple.</p>
      <input id="glosFilter" type="search" placeholder="Buscar término o definición…"
        class="mt-3 w-full bg-white border border-slate-300 rounded-lg px-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" />
    </div>
    <div id="glosList" class="grid md:grid-cols-2 gap-3"></div>
  `;
  const sorted = [...GLOSSARY].sort((a, b) => a.term.localeCompare(b.term, 'es'));
  const cleanTerm = (term) => term.split('/')[0].split('(')[0].trim();
  const articleFor = (term) => {
    const q = norm(cleanTerm(term));
    const ranked = ARTICLES
      .map((a, i) => ({
        a,
        i,
        rank: norm(a.title).includes(q) ? 0
          : norm(a.summary).includes(q) ? 1
          : a.blocks.some((b) => norm(b.v).includes(q)) ? 2
          : 99
      }))
      .filter((x) => x.rank < 99)
      .sort((x, y) => x.rank - y.rank || x.i - y.i);
    return ranked.length ? ranked[0].a : null;
  };
  const paint = (query) => {
    const q = norm(query);
    const items = sorted.filter((g) => !q || norm(g.term).includes(q) || norm(g.def).includes(q));
    document.getElementById('glosList').innerHTML = items.length
      ? items.map((g) => {
        const article = articleFor(g.term);
        const link = article
          ? `<button type="button" data-glos-art="${article.id}" class="mt-2 text-[11px] font-semibold text-blue-700 hover:underline">Ver concepto: ${esc(article.title)} →</button>`
          : `<button type="button" data-see="${esc(cleanTerm(g.term))}" class="mt-2 text-[11px] font-semibold text-blue-700 hover:underline">Buscar en el buscador técnico →</button>`;
        return `
        <div class="glass-card rounded-xl p-4">
          <p class="text-sm font-extrabold text-slate-900">${esc(g.term)}</p>
          <p class="text-[12px] text-slate-600 leading-relaxed mt-1">${esc(g.def)}</p>
          ${link}
        </div>`;
      }).join('')
      : '<p class="md:col-span-2 p-6 text-center text-xs text-slate-500">Sin términos para esa búsqueda.</p>';
    document.querySelectorAll('#glosList [data-glos-art]').forEach((btn) => btn.addEventListener('click', () => openArticle(btn.dataset.glosArt)));
    document.querySelectorAll('#glosList [data-see]').forEach((btn) => btn.addEventListener('click', () => openSearch(btn.dataset.see)));
  };
  document.getElementById('glosFilter').addEventListener('input', (e) => paint(e.target.value));
  paint('');
}

// ------------------------------------------------------------- MÁQUINAS
function renderMaquinas() {
  const root = document.getElementById('tab-maquinas');
  if (!root) return;
  root.innerHTML = `
    <div class="glass-card rounded-xl p-5">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-sm font-extrabold uppercase tracking-wider text-slate-900">Guía por tipo de máquina</h2>
        <span class="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-1 text-[10px] font-bold text-blue-700">${MACHINES.length} equipos</span>
      </div>
      <p class="text-[11px] text-slate-500 mt-0.5">Qué fallas aparecen en cada equipo, dónde medir y qué frecuencias esperar. Pulsa una falla para abrir su ficha.</p>
    </div>
    <div id="maqGrid" class="grid md:grid-cols-2 xl:grid-cols-3 gap-4"></div>
  `;
  const grid = document.getElementById('maqGrid');
  grid.innerHTML = MACHINES.map((m) => `
    <article class="glass-card rounded-xl p-5 flex flex-col gap-3">
      <h3 class="text-base font-extrabold text-slate-900">${esc(m.name)}</h3>
      <p class="text-[12px] text-slate-600 leading-relaxed">${esc(m.desc)}</p>
      <div>
        <p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Fallas típicas</p>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          ${m.faults.map((f) => `<button type="button" data-see="${esc(f)}" class="rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700 transition">${esc(f)}</button>`).join('')}
        </div>
      </div>
      <div>
        <p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Dónde medir</p>
        <ul class="mt-1 list-disc pl-4 text-[12px] text-slate-700 space-y-0.5">${m.measure.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="rounded-lg bg-slate-50 border border-slate-200 p-3">
        <p class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Frecuencias de referencia</p>
        <p class="mt-1 text-[12px] text-slate-700 leading-relaxed">${esc(m.freq)}</p>
      </div>
      <div>
        <p class="text-[10px] font-bold uppercase tracking-wider text-amber-700">Consejos</p>
        <ul class="mt-1 list-disc pl-4 text-[12px] text-slate-700 space-y-0.5">${m.tips.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
    </article>
  `).join('');
  grid.querySelectorAll('[data-see]').forEach((btn) => btn.addEventListener('click', () => openSearch(btn.dataset.see)));
}

// ------------------------------------------------------------- BUSCADOR
let lastQuery = '';

function scoreEntry(entry, q) {
  if (!q) return 0;
  let score = 0;
  if (norm(entry.title).includes(q)) score += 6;
  if (entry.aliases.some((a) => norm(a) === q)) score += 8;
  else if (entry.aliases.some((a) => norm(a).includes(q) || q.includes(norm(a)))) score += 4;
  if (entry.machines.some((m) => norm(m).includes(q))) score += 3;
  if (norm(entry.orbit.shape).includes(q) || norm(entry.orbit.description).includes(q)) score += 2;
  if (norm(entry.what).includes(q) || entry.signs.some((s) => norm(s).includes(q))) score += 1;
  return score;
}

function search(query) {
  const q = norm(query);
  if (!q) return [];
  return KNOWLEDGE
    .map((entry) => ({ entry, score: scoreEntry(entry, q) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.entry);
}

function list(items) {
  return `<ul class="mt-2 space-y-1.5 text-[12px] text-slate-700 leading-relaxed list-disc pl-4">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
}

function block(icon, title, content, tone = 'slate') {
  const tones = {
    slate: 'bg-white border-slate-200 text-slate-900',
    blue: 'bg-blue-50 border-blue-200 text-blue-900',
    amber: 'bg-amber-50 border-amber-200 text-amber-900',
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-900'
  };
  return `
    <div class="rounded-xl border ${tones[tone]} p-4">
      <p class="text-[11px] font-extrabold uppercase tracking-wider flex items-center gap-1.5"><i class="fa-solid ${icon}"></i> ${title}</p>
      ${content}
    </div>
  `;
}

function renderEntry(entry) {
  return `
    <article class="glass-card rounded-xl p-5 space-y-4">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span class="inline-block rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-500">${esc(entry.category)}</span>
          <h2 class="text-lg font-extrabold text-slate-900 mt-1">${esc(entry.title)}</h2>
        </div>
        ${entry.simFault ? `<button type="button" data-open-sim="${entry.simFault}" class="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold px-3 py-2 transition"><i class="fa-solid fa-wave-square"></i> Simular</button>` : ''}
      </div>

      ${block('fa-circle-info', 'Qué es', `<p class="mt-2 text-[13px] leading-relaxed">${esc(entry.what)}</p>`, 'blue')}

      <div class="grid lg:grid-cols-2 gap-4">
        ${block('fa-industry', 'Máquinas donde se detecta', list(entry.machines))}
        ${block('fa-chart-column', 'Señales en el espectro', list(entry.signs))}
      </div>

      <div class="grid lg:grid-cols-2 gap-4">
        ${block('fa-lightbulb', 'Tips para detectarlo', list(entry.tips), 'amber')}
        ${block('fa-magnifying-glass-chart', 'Cómo analizarlo', `<ol class="mt-2 space-y-1.5 text-[12px] text-slate-700 leading-relaxed list-decimal pl-4">${entry.analysis.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`)}
      </div>

      <div class="grid lg:grid-cols-2 gap-4">
        ${block('fa-screwdriver-wrench', 'Recomendaciones', list(entry.recommendations), 'emerald')}
        ${block('fa-circle-nodes', `Órbita · ${esc(entry.orbit.shape)}`, `
          <p class="mt-2 text-[12px] text-slate-700 leading-relaxed">${esc(entry.orbit.description)}</p>
          <p class="mt-3 text-[10px] font-bold uppercase tracking-wider text-slate-500">Máquinas donde se aplica</p>
          <div class="mt-1.5 flex flex-wrap gap-1.5">${entry.orbit.machines.map((m) => `<span class="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">${esc(m)}</span>`).join('')}</div>
        `)}
      </div>
    </article>
  `;
}

function renderResults(query) {
  const box = document.getElementById('kbResult');
  if (!box) return;
  lastQuery = query;
  const results = search(query);
  const titles = KNOWLEDGE.map((e) => e.title);

  box.innerHTML = !query.trim()
    ? `<div class="glass-card rounded-xl p-8 text-center"><i class="fa-solid fa-magnifying-glass text-2xl text-slate-300"></i><p class="text-sm font-bold text-slate-700 mt-3">Escribe una falla, un síntoma o una máquina</p><p class="text-xs text-slate-500 mt-1">Por ejemplo: desbalanceo, soltura, bomba, órbita, rodamiento.</p></div>`
    : results.length
      ? `${results.length > 1 ? `<div class="flex flex-wrap gap-1.5">${results.slice(1).map((e) => `<button type="button" data-kb="${esc(e.title)}" class="filter-btn">${esc(e.title)}</button>`).join('')}</div>` : ''}${renderEntry(results[0])}`
      : `<div class="glass-card rounded-xl p-8 text-center"><i class="fa-solid fa-circle-question text-2xl text-slate-300"></i><p class="text-sm font-bold text-slate-700 mt-3">No encontramos «${esc(query)}»</p><p class="text-xs text-slate-500 mt-1">Prueba con: ${titles.map(esc).join(', ')}.</p></div>`;

  bindResultActions(box);
}

function bindResultActions(scope) {
  scope.querySelectorAll('[data-kb]').forEach((btn) => btn.addEventListener('click', () => setQuery(btn.dataset.kb)));
  scope.querySelectorAll('[data-open-sim]').forEach((btn) => btn.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('biblioteca-open-sim', { detail: { fault: btn.dataset.openSim } }));
  }));
}

function setQuery(query) {
  const input = document.getElementById('kbInput');
  if (input) input.value = query;
  renderResults(query);
}

function renderSearch(query = lastQuery) {
  const root = document.getElementById('tab-buscar');
  if (!root) return;
  const aliases = [...new Set(KNOWLEDGE.flatMap((e) => e.aliases))];

  root.innerHTML = `
    <div class="glass-card rounded-xl p-5">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-sm font-extrabold uppercase tracking-wider text-slate-900">Buscador técnico</h2>
        <span class="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-1 text-[10px] font-bold text-blue-700">${KNOWLEDGE.length} fichas</span>
      </div>
      <p class="text-[11px] text-slate-500 mt-0.5">Qué es, en qué máquinas se detecta, tips, análisis, recomendaciones y órbita de cada falla.</p>
      <div class="relative mt-3">
        <i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
        <input id="kbInput" type="search" value="${esc(query)}" list="kbList" placeholder="Ej.: desbalanceo, desalineación, soltura, bomba, órbita…"
          class="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" />
        <datalist id="kbList">${aliases.map((a) => `<option value="${esc(a)}"></option>`).join('')}</datalist>
      </div>
      <div class="mt-3 flex flex-wrap gap-1.5">
        ${['desbalanceo', 'desalineación', 'soltura', 'rodamiento', 'oil whirl', 'bomba', 'correa', 'engranajes'].map((s) => `<button type="button" data-kb="${esc(s)}" class="filter-btn">${esc(s)}</button>`).join('')}
      </div>
    </div>
    <div id="kbResult" class="space-y-4"></div>
  `;

  const input = document.getElementById('kbInput');
  input.addEventListener('input', () => renderResults(input.value));
  bindResultActions(root);
  renderResults(query);
}

// ------------------------------------------------------------- ARRANQUE
document.addEventListener('biblioteca-open-search', (event) => {
  const query = event.detail && event.detail.query ? event.detail.query : '';
  if (window.bibliotecaSetTab) window.bibliotecaSetTab('buscar');
  renderSearch(query);
});

renderConceptos();
renderGlosario();
renderMaquinas();
renderSearch('desbalanceo');
