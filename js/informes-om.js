// ============================================================================
// INFORMES TÉCNICOS POR EQUIPO — RESPALDO OM / MH SAP (MONCON Suite)
// ----------------------------------------------------------------------------
// Conectado a Firebase RTDB:
//   - activos_criticos/{MH}       (area, descripcion, componentes, bitacora)
//   - historial_informes/{id}     (informes emitidos y base histórica)
//   - moncon_control_sap_v1/{om}  (sincronización automática Adjunto OK)
// ============================================================================

import { db, ref, onValue, set, update, push, get, remove } from './firebase-config.js';
import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-11a';
import { ensureXLSX } from './vendor-loader.js?v=2026-12-10g';

const PATH_ACTIVOS = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.activosCriticos) || 'activos_criticos';
const PATH_HISTORIAL = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.historialInformes) || 'historial_informes';
const PATH_CONTROL_SAP = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.controlSap) || 'moncon_control_sap_v1';

const AREA_BY_EQUIPMENT = CONFIG_PLANTA.areaPorEquipo || {};
const PLANT_AREAS = Array.isArray(CONFIG_PLANTA.areas) ? CONFIG_PLANTA.areas : [];
const MH_REGEX = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.reglaMh && CONFIG_PLANTA.firebase.reglaMh.expresion) || /^MH\d{3,6}[A-Z]?$/;
const KEY_SANITIZE_RE = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.saneamientoId) || /[.#$\[\]\/]/g;

const MOTIVOS_NO_MEDIDO = [
  'Equipo detenido',
  'Sin acceso / Seguridad',
  'Sensor Dynamox sin gateway',
  'Punto obstruido/dañado'
];

const CAUSAS_AUMENTO = [
  'Desbalanceo',
  'Desalineamiento',
  'Soltura mecánica',
  'Rodamiento',
  'Cambio de carga operacional'
];

const TIPO_DEFAULTS = {
  vibracion: { label: 'Vibración', unidad: 'mm/s', alerta: 4.5, critico: 7.1, badge: 'bg-sky-50 text-sky-700 border-sky-200', icon: 'fa-wave-square' },
  termografia: { label: 'Termografía', unidad: '°C', alerta: 70, critico: 85, badge: 'bg-orange-50 text-orange-700 border-orange-200', icon: 'fa-temperature-high' },
  ultrasonido: { label: 'Ultrasonido', unidad: 'dB', alerta: 35, critico: 50, badge: 'bg-purple-50 text-purple-700 border-purple-200', icon: 'fa-ear-listen' },
  aceite: { label: 'Lubricación / Aceite', unidad: 'ppm', alerta: 80, critico: 120, badge: 'bg-amber-50 text-amber-700 border-amber-200', icon: 'fa-oil-can' },
  inspeccion: { label: 'Inspección Mecánica', unidad: 'nivel', alerta: 2, critico: 3, badge: 'bg-slate-100 text-slate-700 border-slate-300', icon: 'fa-magnifying-glass' }
};

const SEVERITY_RANK = {
  NO_MEDIDO: -1,
  SIN_DATO: 0,
  NORMAL: 1,
  ALERTA: 2,
  CRITICO: 3
};

// Estado en memoria
let activosMap = {};        // { MH2401: { area, descripcion, componentes: [...], bitacora: [...] } }
let historialMap = {};      // { id: { ... } }
let sapOrdersMap = {};      // { orderKey: { numeroOrden, tagEquipo, tieneAdjunto, ... } }

let currentMh = '';
let workingComponents = []; // Copia editable de componentes del MH actual
let readingsState = {};     // { [compId]: { valor, noMedido, motivoNoMedido, causaAumento, detalleAumento } }
let firebaseSubscribed = false;

// ============================================================================
// UTILIDADES GENERALES
// ============================================================================

function canWrite() {
  const role = String((window.MonconAuth && window.MonconAuth.role) || '').toLowerCase();
  return role === 'administrador' || role === 'analista';
}

function currentUserName() {
  const session = window.MonconAuth;
  if (!session) return 'Analista';
  const profile = session.profile || {};
  const email = (session.user && session.user.email) || '';
  return String(profile.nombre || (session.user && session.user.displayName) || email.split('@')[0] || 'Analista').trim();
}

function notify(msg, type = 'info', title) {
  if (window.MonconUI && typeof window.MonconUI.toast === 'function') {
    window.MonconUI.toast(msg, { type, title });
  } else {
    console.log(`[${type}] ${msg}`);
  }
}

async function askConfirm(options) {
  if (window.MonconUI && typeof window.MonconUI.confirm === 'function') {
    return window.MonconUI.confirm(options);
  }
  return true;
}

function logAudit(accion, entidad, detalle) {
  if (window.MonconAudit && typeof window.MonconAudit.log === 'function') {
    try {
      window.MonconAudit.log('informes-om', accion, entidad, detalle);
    } catch (e) {
      console.warn('Error auditoría:', e);
    }
  }
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeKey(raw) {
  return String(raw || '')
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

function slugId(text) {
  return String(text == null ? '' : text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'comp';
}

function todayLocalISO() {
  const dt = new Date();
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatDateBusiness(isoStr) {
  if (!isoStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(isoStr))) return '—';
  const [y, m, d] = String(isoStr).split('-');
  return `${d}-${m}-${y.slice(-2)}`;
}

function normalizeTipo(rawTipo) {
  const t = normalizeToken(rawTipo);
  if (t.includes('term') || t.includes('temp')) return 'termografia';
  if (t.includes('ultra') || t.includes('end')) return 'ultrasonido';
  if (t.includes('aceit') || t.includes('lubri')) return 'aceite';
  if (t.includes('inspec') || t.includes('visual') || t.includes('mecan')) return 'inspeccion';
  return 'vibracion';
}

function parseNumberLocale(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw).trim().replace(',', '.').replace(/[^\d.-]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function normalizeComponent(raw, idx) {
  const tipo = normalizeTipo(raw && raw.tipo);
  const def = TIPO_DEFAULTS[tipo] || TIPO_DEFAULTS.vibracion;
  const nombre = String((raw && raw.nombre) || `Componente ${idx + 1}`).trim();
  const id = (raw && raw.id) ? String(raw.id) : `${slugId(nombre)}_${tipo}_${idx + 1}`;
  const alerta = parseNumberLocale(raw && raw.umbralAlerta);
  const critico = parseNumberLocale(raw && raw.umbralCritico);
  const ultimoCambio = (raw && raw.ultimoCambio && raw.ultimoCambio.fecha)
    ? {
        fecha: String(raw.ultimoCambio.fecha),
        om: String(raw.ultimoCambio.om || '').trim(),
        motivo: String(raw.ultimoCambio.motivo || '').trim(),
        registradoPor: String(raw.ultimoCambio.registradoPor || '').trim(),
        timestamp: Number(raw.ultimoCambio.timestamp || 0)
      }
    : null;

  return {
    id,
    nombre,
    tipo,
    unidad: String((raw && raw.unidad) || def.unidad).trim(),
    umbralAlerta: alerta !== null ? alerta : def.alerta,
    umbralCritico: critico !== null ? critico : def.critico,
    ultimoCambio
  };
}

function normalizeBitacora(rawBitacora) {
  if (!rawBitacora) return [];
  const entries = Array.isArray(rawBitacora)
    ? rawBitacora.filter(Boolean)
    : Object.entries(rawBitacora).map(([k, v]) => ({ _key: k, ...(v || {}) }));
  return entries.sort((a, b) => {
    const fa = String(a.fecha || '');
    const fb = String(b.fecha || '');
    if (fa !== fb) return fb.localeCompare(fa);
    return Number(b.timestamp || 0) - Number(a.timestamp || 0);
  });
}

function normalizeAsset(mh, raw) {
  const compsRaw = raw && raw.componentes
    ? (Array.isArray(raw.componentes) ? raw.componentes : Object.values(raw.componentes))
    : [];
  const componentes = compsRaw.filter(Boolean).map((c, idx) => normalizeComponent(c, idx));
  const area = String((raw && raw.area) || AREA_BY_EQUIPMENT[mh] || '').trim();
  return {
    mh,
    area,
    descripcion: String((raw && raw.descripcion) || '').trim(),
    componentes,
    bitacora: normalizeBitacora(raw && raw.bitacora),
    updatedAt: Number((raw && raw.updatedAt) || 0)
  };
}

function serializeComponentsForDb(comps) {
  return comps.map((c) => {
    const out = {
      id: c.id,
      nombre: c.nombre,
      tipo: c.tipo,
      unidad: c.unidad,
      umbralAlerta: Number(c.umbralAlerta),
      umbralCritico: Number(c.umbralCritico)
    };
    if (c.ultimoCambio && c.ultimoCambio.fecha) {
      out.ultimoCambio = {
        fecha: c.ultimoCambio.fecha,
        om: c.ultimoCambio.om || '',
        motivo: c.ultimoCambio.motivo || '',
        registradoPor: c.ultimoCambio.registradoPor || '',
        timestamp: Number(c.ultimoCambio.timestamp || Date.now())
      };
    }
    return out;
  });
}

// ============================================================================
// EVALUACIÓN DE CRITICIDAD Y COMPARACIÓN HISTÓRICA (CON NUEVA LÍNEA BASE)
// ============================================================================

function evaluateCriticality(valor, comp, noMedido) {
  if (noMedido) return 'NO_MEDIDO';
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return 'SIN_DATO';
  if (valor >= Number(comp.umbralCritico)) return 'CRITICO';
  if (valor >= Number(comp.umbralAlerta)) return 'ALERTA';
  return 'NORMAL';
}

function getPreviousValidReading(mh, comp, currentDateIso) {
  if (!mh || !comp) return null;
  const baselineDate = (comp.ultimoCambio && comp.ultimoCambio.fecha) ? String(comp.ultimoCambio.fecha) : '';

  const reports = Object.values(historialMap || {})
    .filter((r) => r && String(r.mh || '').toUpperCase() === mh)
    .sort((a, b) => {
      const fa = String(a.fechaInspeccion || '');
      const fb = String(b.fechaInspeccion || '');
      if (fa !== fb) return fb.localeCompare(fa);
      return Number(b.timestamp || 0) - Number(a.timestamp || 0);
    });

  const targetNameNorm = normalizeToken(comp.nombre);

  for (const rep of reports) {
    const repDate = String(rep.fechaInspeccion || '');
    // Respetar Nueva Línea Base: ignorar lecturas anteriores a la fecha de reemplazo
    if (baselineDate && repDate && repDate < baselineDate) continue;
    // Evitar comparar contra un informe de fecha futura respecto a la inspección actual
    if (currentDateIso && repDate && repDate > currentDateIso) continue;

    const lecturas = Array.isArray(rep.lecturas) ? rep.lecturas : [];
    const match = lecturas.find((l) => {
      if (!l || l.noMedido) return false;
      const val = parseNumberLocale(l.valor);
      if (val === null) return false;
      if (l.componenteId && comp.id && l.componenteId === comp.id) return true;
      return normalizeToken(l.componenteNombre) === targetNameNorm && normalizeTipo(l.tipo) === comp.tipo;
    });

    if (match) {
      const val = parseNumberLocale(match.valor);
      return {
        valor: val,
        fecha: repDate,
        criticidad: match.criticidad || evaluateCriticality(val, comp, false),
        om: rep.numeroOrden || ''
      };
    }
  }
  return null;
}

function computeComponentEvaluation(comp) {
  const st = readingsState[comp.id] || {
    valor: '',
    noMedido: false,
    motivoNoMedido: '',
    causaAumento: '',
    detalleAumento: ''
  };
  const fechaActual = (document.getElementById('fechaInspeccionInput') && document.getElementById('fechaInspeccionInput').value) || todayLocalISO();
  const numVal = st.noMedido ? null : parseNumberLocale(st.valor);
  const criticidad = evaluateCriticality(numVal, comp, st.noMedido);
  const prev = getPreviousValidReading(currentMh, comp, fechaActual);

  let variacionPct = null;
  let subioCriticidad = false;
  if (!st.noMedido && numVal !== null && prev && prev.valor !== null) {
    if (prev.valor > 0) {
      variacionPct = ((numVal - prev.valor) / prev.valor) * 100;
    } else if (prev.valor === 0 && numVal > 0) {
      variacionPct = 100;
    }
    if (SEVERITY_RANK[criticidad] > SEVERITY_RANK[prev.criticidad]) {
      subioCriticidad = true;
    }
  }

  const requiereJustificacion = !st.noMedido && numVal !== null && (
    (variacionPct !== null && variacionPct >= 15) || subioCriticidad
  );

  // Indicador de nueva línea base vigente (componente cambiado y sin lectura previa post-cambio o reciente <= 60 días)
  let nuevaLineaBase = false;
  if (comp.ultimoCambio && comp.ultimoCambio.fecha) {
    if (!prev) {
      nuevaLineaBase = true;
    } else {
      const diffMs = new Date(`${fechaActual}T00:00:00`) - new Date(`${comp.ultimoCambio.fecha}T00:00:00`);
      const diffDays = Math.round(diffMs / 86400000);
      if (Number.isFinite(diffDays) && diffDays >= 0 && diffDays <= 60) {
        nuevaLineaBase = true;
      }
    }
  }

  return {
    comp,
    state: st,
    valor: numVal,
    criticidad,
    prev,
    variacionPct,
    subioCriticidad,
    requiereJustificacion,
    nuevaLineaBase
  };
}

function computeGlobalCriticality(evals) {
  let maxRank = 0;
  let global = 'SIN_DATO';
  evals.forEach((ev) => {
    const r = SEVERITY_RANK[ev.criticidad] || 0;
    if (r > maxRank) {
      maxRank = r;
      global = ev.criticidad;
    }
  });
  return global;
}

// ============================================================================
// POBLADO DE SELECTS, DATALISTS Y CHIPS RÁPIDOS
// ============================================================================

function populateAreaSelects() {
  const areaOptions = ['<option value="">Seleccionar área…</option>'];
  const seen = new Set();
  PLANT_AREAS.forEach((a) => {
    if (!seen.has(a.codigo)) {
      seen.add(a.codigo);
      areaOptions.push(`<option value="${escapeHtml(a.codigo)}">${escapeHtml(a.etiqueta || a.codigo)}</option>`);
    }
  });
  const html = areaOptions.join('');
  const areaSel = document.getElementById('areaSelect');
  const cloneAreaSel = document.getElementById('cloneTargetArea');
  if (areaSel) {
    const cur = areaSel.value;
    areaSel.innerHTML = html;
    if (cur) areaSel.value = cur;
  }
  if (cloneAreaSel) {
    const cur = cloneAreaSel.value;
    cloneAreaSel.innerHTML = html;
    if (cur) cloneAreaSel.value = cur;
  }
}

function populateMhCatalogUI() {
  const mhSet = new Set(Object.keys(activosMap));
  Object.keys(AREA_BY_EQUIPMENT).forEach((k) => {
    if (MH_REGEX.test(k)) mhSet.add(k);
  });
  const sorted = Array.from(mhSet).sort();

  const dl = document.getElementById('mhDatalist');
  if (dl) {
    dl.innerHTML = sorted.map((mh) => {
      const asset = activosMap[mh];
      const area = (asset && asset.area) || AREA_BY_EQUIPMENT[mh] || '';
      const count = asset ? `${asset.componentes.length} comp.` : 'catálogo';
      return `<option value="${escapeHtml(mh)}">${escapeHtml(mh)} · ${escapeHtml(area)} (${count})</option>`;
    }).join('');
  }

  const assetsKeys = Object.keys(activosMap).sort();
  const badge = document.getElementById('assetsLoadedBadge');
  if (badge) {
    badge.textContent = `${assetsKeys.length} ${assetsKeys.length === 1 ? 'activo' : 'activos'} en RTDB`;
  }

  const chipsWrap = document.getElementById('quickAssetsChips');
  if (chipsWrap) {
    if (!assetsKeys.length) {
      chipsWrap.innerHTML = '<span class="text-xs text-slate-400">Aún no hay equipos en activos_criticos. Escribe un código MH (ej. MH2401) para crear el primero.</span>';
    } else {
      chipsWrap.innerHTML = assetsKeys.slice(0, 24).map((mh) => {
        const a = activosMap[mh];
        const active = mh === currentMh;
        const cls = active
          ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
          : 'bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border-slate-200';
        return `<button type="button" data-select-mh="${escapeHtml(mh)}" class="px-2.5 py-1 rounded-lg text-[11px] font-bold mono border transition ${cls}">
          ${escapeHtml(mh)} <span class="opacity-75 font-sans text-[10px]">(${a.componentes.length})</span>
        </button>`;
      }).join('');
    }
  }

  // Poblar selector de origen en modal de clonación
  const cloneSrc = document.getElementById('cloneSourceMh');
  if (cloneSrc) {
    const prevVal = cloneSrc.value;
    const opts = ['<option value="">Seleccionar MH a clonar…</option>'];
    assetsKeys.forEach((mh) => {
      const a = activosMap[mh];
      opts.push(`<option value="${escapeHtml(mh)}">${escapeHtml(mh)} · ${escapeHtml(a.area || 'Sin área')} (${a.componentes.length} comp.)</option>`);
    });
    cloneSrc.innerHTML = opts.join('');
    if (prevVal && activosMap[prevVal]) cloneSrc.value = prevVal;
  }
}

function populateOmSuggestionsForMh(mh) {
  const dl = document.getElementById('omDatalist');
  if (!dl) return;
  const orders = Object.values(sapOrdersMap || {}).filter((o) => {
    if (!o || !o.numeroOrden) return false;
    if (!mh) return true;
    return String(o.tagEquipo || '').toUpperCase() === mh;
  });
  dl.innerHTML = orders.slice(0, 40).map((o) => {
    const adj = o.tieneAdjunto ? 'Adjunto OK' : 'Sin Adjunto';
    return `<option value="${escapeHtml(o.numeroOrden)}">${escapeHtml(o.numeroOrden)} · ${escapeHtml(o.tagEquipo || '')} · ${escapeHtml(o.estadoSAP || '')} (${adj})</option>`;
  }).join('');
  updateOmSapMatchBadge();
}

function updateOmSapMatchBadge() {
  const omInput = document.getElementById('omInput');
  const badge = document.getElementById('omSapMatchBadge');
  if (!omInput || !badge) return;
  const rawOm = omInput.value.trim();
  if (!rawOm) {
    badge.className = 'text-[10px] text-slate-500 mt-1';
    badge.textContent = 'Vinculación automática con Control SAP';
    return;
  }
  const key = sanitizeKey(rawOm);
  const found = sapOrdersMap[key];
  if (found) {
    if (found.tieneAdjunto) {
      badge.className = 'text-[10px] font-bold text-emerald-700 mt-1';
      badge.innerHTML = `<i class="fa-solid fa-circle-check mr-1"></i>OM encontrada en Control SAP (${escapeHtml(found.estadoSAP || 'OK')} · ya tiene Adjunto OK)`;
    } else {
      badge.className = 'text-[10px] font-bold text-blue-700 mt-1';
      badge.innerHTML = `<i class="fa-solid fa-link mr-1"></i>OM encontrada en Control SAP (${escapeHtml(found.estadoSAP || 'LIB')}) · se marcará Adjunto OK al emitir`;
    }
    const avisoInput = document.getElementById('avisoSapInput');
    if (avisoInput && !avisoInput.value.trim() && found.numeroAviso) {
      avisoInput.value = found.numeroAviso;
    }
  } else {
    badge.className = 'text-[10px] text-slate-500 mt-1';
    badge.innerHTML = '<i class="fa-solid fa-circle-info mr-1"></i>OM no registrada aún en Control SAP (se emitirá el PDF normalmente)';
  }
}

// ============================================================================
// SELECCIÓN Y CARGA DE UN EQUIPO MH
// ============================================================================

function selectEquipment(rawMh, { preserveReadings = false } = {}) {
  const mh = String(rawMh || '').trim().toUpperCase();
  const mhInput = document.getElementById('mhInput');
  const hint = document.getElementById('mhStatusHint');
  const banner = document.getElementById('newAssetBanner');
  const bannerMh = document.getElementById('newAssetMhLabel');
  const areaSelect = document.getElementById('areaSelect');
  const descInput = document.getElementById('equipoDescInput');

  if (mhInput && mhInput.value.trim().toUpperCase() !== mh) {
    mhInput.value = mh;
  }

  if (!mh) {
    currentMh = '';
    workingComponents = [];
    readingsState = {};
    if (banner) banner.classList.add('hidden');
    if (hint) {
      hint.className = 'text-[10px] text-slate-500 mt-1';
      hint.textContent = 'Regla MH: MH + 3–6 dígitos + letra opcional';
    }
    renderAll();
    return;
  }

  if (!MH_REGEX.test(mh)) {
    currentMh = '';
    workingComponents = [];
    if (banner) banner.classList.add('hidden');
    if (hint) {
      hint.className = 'text-[10px] font-bold text-rose-600 mt-1';
      hint.textContent = 'Formato inválido. Debe cumplir MH + 3–6 dígitos + letra opcional (ej. MH2401).';
    }
    renderAll();
    return;
  }

  const changedAsset = currentMh !== mh;
  currentMh = mh;
  if (changedAsset && !preserveReadings) {
    readingsState = {};
    if (window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
      window.MonconUI.marcarEdicion(mh);
    }
  }

  const asset = activosMap[mh];
  if (asset) {
    if (hint) {
      hint.className = 'text-[10px] font-bold text-emerald-700 mt-1';
      hint.innerHTML = `<i class="fa-solid fa-check mr-1"></i>Cargado desde activos_criticos/${escapeHtml(mh)} (${asset.componentes.length} comp.)`;
    }
    if (banner) banner.classList.add('hidden');
    if (areaSelect) areaSelect.value = asset.area || AREA_BY_EQUIPMENT[mh] || '';
    if (descInput) descInput.value = asset.descripcion || '';
    workingComponents = asset.componentes.map((c) => ({ ...c, ultimoCambio: c.ultimoCambio ? { ...c.ultimoCambio } : null }));
  } else {
    if (hint) {
      hint.className = 'text-[10px] font-bold text-amber-700 mt-1';
      hint.innerHTML = `<i class="fa-solid fa-triangle-exclamation mr-1"></i>No existe en activos_criticos (puedes crearlo o clonarlo)`;
    }
    if (banner) banner.classList.remove('hidden');
    if (bannerMh) bannerMh.textContent = mh;
    if (areaSelect) areaSelect.value = AREA_BY_EQUIPMENT[mh] || '';
    if (descInput && changedAsset) descInput.value = '';
    if (changedAsset) workingComponents = [];
  }

  populateOmSuggestionsForMh(mh);
  renderAll();
}

// ============================================================================
// RENDERIZADO: TABLA DE COMPONENTES, KPIS, BITÁCORA E HISTORIAL
// ============================================================================

function renderAll() {
  populateMhCatalogUI();
  renderComponentsTable();
  renderKpis();
  renderBitacora();
  renderHistoryTable();
}

function renderKpis() {
  const evals = workingComponents.map((c) => computeComponentEvaluation(c));
  const total = evals.length;
  const measured = evals.filter((e) => !e.state.noMedido && e.valor !== null);
  const notMeasured = evals.filter((e) => e.state.noMedido);
  const increases = evals.filter((e) => e.requiereJustificacion);
  const pendingJust = increases.filter((e) => !e.state.causaAumento || !String(e.state.detalleAumento || '').trim());
  const baselineNew = evals.filter((e) => e.nuevaLineaBase);
  const globalCrit = computeGlobalCriticality(evals);

  const critCard = document.getElementById('kpiCardCriticidad');
  const critEl = document.getElementById('kpiCriticidad');
  const critSub = document.getElementById('kpiCriticidadSub');

  if (critCard && critEl && critSub) {
    critCard.classList.remove('border-l-emerald-500', 'border-l-amber-500', 'border-l-rose-500', 'border-l-slate-400');
    critEl.classList.remove('text-emerald-700', 'text-amber-700', 'text-rose-700', 'text-slate-600');
    if (globalCrit === 'CRITICO') {
      critCard.classList.add('border-l-rose-500');
      critEl.classList.add('text-rose-700');
      critEl.textContent = 'CRÍTICO';
      critSub.textContent = `${evals.filter((e) => e.criticidad === 'CRITICO').length} punto(s) en nivel crítico`;
    } else if (globalCrit === 'ALERTA') {
      critCard.classList.add('border-l-amber-500');
      critEl.classList.add('text-amber-700');
      critEl.textContent = 'ALERTA';
      critSub.textContent = `${evals.filter((e) => e.criticidad === 'ALERTA').length} punto(s) en nivel de alerta`;
    } else if (globalCrit === 'NORMAL') {
      critCard.classList.add('border-l-emerald-500');
      critEl.classList.add('text-emerald-700');
      critEl.textContent = 'NORMAL';
      critSub.textContent = 'Todos los puntos medidos en rango normal';
    } else {
      critCard.classList.add('border-l-slate-400');
      critEl.classList.add('text-slate-600');
      critEl.textContent = 'SIN LECTURAS';
      critSub.textContent = total ? 'Ingresa o importa mediciones' : 'Selecciona un equipo MH';
    }
  }

  const cobEl = document.getElementById('kpiCobertura');
  const cobSub = document.getElementById('kpiCoberturaSub');
  if (cobEl && cobSub) {
    cobEl.textContent = `${measured.length} / ${total}`;
    cobSub.textContent = `${measured.length} medidos · ${notMeasured.length} no medidos`;
  }

  const incEl = document.getElementById('kpiAumentos');
  const incSub = document.getElementById('kpiAumentosSub');
  if (incEl && incSub) {
    incEl.textContent = String(increases.length);
    incSub.textContent = pendingJust.length
      ? `${pendingJust.length} pendiente(s) de justificar`
      : (increases.length ? 'Todos justificados correctamente' : 'Sin alzas significativas');
  }

  const lbEl = document.getElementById('kpiLineaBase');
  const lbSub = document.getElementById('kpiLineaBaseSub');
  if (lbEl && lbSub) {
    lbEl.textContent = String(baselineNew.length);
    lbSub.textContent = baselineNew.length
      ? 'Con cambio de componente reciente'
      : 'Sin cambios recientes registrados';
  }
}

function renderCritBadge(criticidad) {
  if (criticidad === 'CRITICO') {
    return '<span class="mp-chip mp-chip--crit"><span class="mp-dot mp-dot--crit"></span>CRÍTICO</span>';
  }
  if (criticidad === 'ALERTA') {
    return '<span class="mp-chip mp-chip--warn"><span class="mp-dot mp-dot--warn"></span>ALERTA</span>';
  }
  if (criticidad === 'NORMAL') {
    return '<span class="mp-chip mp-chip--ok"><span class="mp-dot mp-dot--ok"></span>NORMAL</span>';
  }
  if (criticidad === 'NO_MEDIDO') {
    return '<span class="mp-chip mp-chip--neutral"><i class="fa-solid fa-ban text-[9px]"></i>NO MEDIDO</span>';
  }
  return '<span class="text-[11px] text-slate-400 font-semibold">—</span>';
}

function renderComponentsTable() {
  const tbody = document.getElementById('componentsTableBody');
  const titleEl = document.getElementById('tableMhTitle');
  if (titleEl) {
    titleEl.textContent = currentMh ? `${currentMh} (${workingComponents.length} comp.)` : 'Sin equipo';
  }
  if (!tbody) return;

  if (!currentMh) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="py-12 text-center text-slate-500">
          Selecciona o ingresa un código <strong class="mono">MH</strong> arriba para cargar sus componentes desde <code class="mono">activos_criticos</code>.
        </td>
      </tr>`;
    return;
  }

  if (!workingComponents.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="py-12 text-center text-slate-500">
          El equipo <strong class="mono text-slate-800">${escapeHtml(currentMh)}</strong> aún no tiene componentes configurados.
          Usa <strong>Agregar Componente</strong> o <strong>Clonar Equipo Similar</strong>.
        </td>
      </tr>`;
    return;
  }

  const editable = canWrite();
  const rowsHtml = [];

  workingComponents.forEach((comp, idx) => {
    const ev = computeComponentEvaluation(comp);
    const tipoMeta = TIPO_DEFAULTS[comp.tipo] || TIPO_DEFAULTS.vibracion;
    const sevAttr = ev.criticidad === 'CRITICO' ? 'crit'
      : ev.criticidad === 'ALERTA' ? 'warn'
      : ev.criticidad === 'NORMAL' ? 'ok'
      : '';
    const rowClasses = [
      ev.state.noMedido ? 'row-not-measured' : '',
      ev.requiereJustificacion ? 'row-increase-alert' : ''
    ].filter(Boolean).join(' ');

    const baselineBadge = comp.ultimoCambio && comp.ultimoCambio.fecha
      ? `<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
          <i class="fa-solid fa-flag-checkered text-[9px]"></i>
          <span>Nueva Línea Base · ${escapeHtml(formatDateBusiness(comp.ultimoCambio.fecha))}${comp.ultimoCambio.om ? ` (OM ${escapeHtml(comp.ultimoCambio.om)})` : ''}</span>
        </div>`
      : '';

    let prevHtml = '<span class="text-slate-400 text-[11px]">Sin historial</span>';
    if (ev.prev) {
      const varTxt = ev.variacionPct !== null
        ? `${ev.variacionPct >= 0 ? '+' : ''}${ev.variacionPct.toFixed(1)}%`
        : '—';
      const varCls = ev.requiereJustificacion
        ? 'text-rose-700 bg-rose-50 border-rose-200'
        : (ev.variacionPct !== null && ev.variacionPct < 0 ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-slate-600 bg-slate-100 border-slate-200');
      prevHtml = `
        <div class="flex flex-col items-center gap-0.5">
          <span class="mono font-bold text-slate-700">${ev.prev.valor} ${escapeHtml(comp.unidad)}</span>
          <span class="text-[10px] text-slate-400 mono">${escapeHtml(formatDateBusiness(ev.prev.fecha))}</span>
          <span class="px-1.5 py-0.5 rounded text-[10px] font-extrabold mono border ${varCls}">${varTxt}</span>
        </div>`;
    } else if (comp.ultimoCambio && comp.ultimoCambio.fecha) {
      prevHtml = '<span class="text-[10px] font-bold text-indigo-700">1ª lectura post-cambio</span>';
    }

    const motivoSelectHtml = ev.state.noMedido
      ? `<select data-comp-motivo="${escapeHtml(comp.id)}" class="mt-1.5 w-full bg-white border ${!ev.state.motivoNoMedido ? 'border-rose-400' : 'border-slate-300'} rounded-md px-2 py-1 text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-blue-500">
          <option value="">Seleccionar motivo *</option>
          ${MOTIVOS_NO_MEDIDO.map((m) => `<option value="${escapeHtml(m)}" ${ev.state.motivoNoMedido === m ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}
        </select>`
      : '';

    rowsHtml.push(`
      <tr data-severity="${sevAttr}" class="${rowClasses}">
        <td class="py-3 px-3 whitespace-normal">
          <div class="font-bold text-slate-900">${escapeHtml(comp.nombre)}</div>
          ${baselineBadge}
        </td>
        <td class="py-3 px-3 text-center">
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${tipoMeta.badge}">
            <i class="fa-solid ${tipoMeta.icon} text-[9px]"></i>${escapeHtml(tipoMeta.label)}
          </span>
        </td>
        <td class="py-3 px-3 text-center mono text-[11px]">
          <span class="text-amber-700 font-bold" title="Umbral Alerta">${comp.umbralAlerta}</span>
          <span class="text-slate-400 mx-0.5">/</span>
          <span class="text-rose-700 font-bold" title="Umbral Crítico">${comp.umbralCritico}</span>
          <span class="text-slate-400 ml-0.5">${escapeHtml(comp.unidad)}</span>
        </td>
        <td class="py-3 px-3 text-center whitespace-normal">
          <label class="toggle-switch justify-center gap-2">
            <input type="checkbox" data-comp-nomedido="${escapeHtml(comp.id)}" ${ev.state.noMedido ? 'checked' : ''} />
            <span class="toggle-track"></span>
            <span class="text-[11px] font-semibold ${ev.state.noMedido ? 'text-slate-700' : 'text-slate-400'}">${ev.state.noMedido ? 'NO MEDIDO' : 'Medido'}</span>
          </label>
          ${motivoSelectHtml}
        </td>
        <td class="py-3 px-3 text-center">
          <div class="inline-flex items-center gap-1">
            <input type="number" step="0.01" data-comp-valor="${escapeHtml(comp.id)}" value="${ev.state.noMedido ? '' : escapeHtml(ev.state.valor)}" ${ev.state.noMedido ? 'disabled placeholder="NO MEDIDO"' : 'placeholder="0.00"'}
              class="w-24 bg-white border ${ev.criticidad === 'CRITICO' ? 'border-rose-400 text-rose-700' : ev.criticidad === 'ALERTA' ? 'border-amber-400 text-amber-700' : ev.criticidad === 'NORMAL' ? 'border-emerald-400 text-emerald-700' : 'border-slate-200 text-slate-900'} rounded-lg px-2 py-1.5 text-xs font-extrabold mono text-center focus:outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-400" />
            <span class="text-[10px] font-semibold text-slate-400 mono">${escapeHtml(comp.unidad)}</span>
          </div>
        </td>
        <td class="py-3 px-3 text-center">${prevHtml}</td>
        <td class="py-3 px-3 text-center">${renderCritBadge(ev.criticidad)}</td>
        <td class="py-3 px-3 text-right" ${editable ? '' : 'style="display:none"'}>
          <div class="inline-flex items-center gap-1">
            <button type="button" data-action="replace-comp" data-index="${idx}" class="px-2 py-1 rounded-md text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition" title="Registrar Cambio de Componente (Nueva Línea Base)">
              <i class="fa-solid fa-wrench mr-1"></i>Cambio
            </button>
            <button type="button" data-action="edit-comp" data-index="${idx}" class="w-7 h-7 rounded-md text-slate-500 hover:text-blue-700 hover:bg-blue-50 border border-transparent hover:border-blue-200 transition flex items-center justify-center" title="Editar componente y umbrales">
              <i class="fa-solid fa-pen text-[11px]"></i>
            </button>
            <button type="button" data-action="delete-comp" data-index="${idx}" class="w-7 h-7 rounded-md text-slate-400 hover:text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition flex items-center justify-center" title="Eliminar componente">
              <i class="fa-solid fa-trash-can text-[11px]"></i>
            </button>
          </div>
        </td>
      </tr>
    `);

    // Fila obligatoria de Justificación de Aumento (>= +15% o alza de criticidad)
    if (ev.requiereJustificacion) {
      const missingCause = !ev.state.causaAumento;
      const missingDetail = !String(ev.state.detalleAumento || '').trim();
      const reasonTrigger = [
        ev.variacionPct !== null && ev.variacionPct >= 15 ? `variación +${ev.variacionPct.toFixed(1)}% (≥ +15%)` : '',
        ev.subioCriticidad ? `alza de criticidad (${ev.prev.criticidad} → ${ev.criticidad})` : ''
      ].filter(Boolean).join(' y ');

      rowsHtml.push(`
        <tr class="row-increase-alert">
          <td colspan="8" class="px-4 py-3 whitespace-normal border-l-4 border-l-amber-500">
            <div class="flex flex-col lg:flex-row lg:items-center gap-3">
              <div class="flex items-start gap-2 min-w-[240px]">
                <i class="fa-solid fa-arrow-trend-up text-amber-600 mt-0.5"></i>
                <div class="text-[11px]">
                  <p class="font-extrabold text-amber-900">Resumen de Causa de Aumento Obligatorio</p>
                  <p class="text-amber-800">Detectado en <strong>${escapeHtml(comp.nombre)}</strong> por ${escapeHtml(reasonTrigger)}.</p>
                </div>
              </div>
              <div class="flex-1 grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <div>
                  <select data-comp-causa="${escapeHtml(comp.id)}" class="w-full bg-white border ${missingCause ? 'border-rose-400' : 'border-amber-300'} rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900 focus:outline-none focus:border-amber-500">
                    <option value="">Seleccionar causa principal *</option>
                    ${CAUSAS_AUMENTO.map((c) => `<option value="${escapeHtml(c)}" ${ev.state.causaAumento === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
                  </select>
                </div>
                <div class="md:col-span-2">
                  <input type="text" data-comp-detalle="${escapeHtml(comp.id)}" value="${escapeHtml(ev.state.detalleAumento || '')}" placeholder="Detalle técnico obligatorio (ej. espectro muestra pico 1X dominante en lado acople, se solicita balanceo en próxima parada) *"
                    class="w-full bg-white border ${missingDetail ? 'border-rose-400' : 'border-amber-300'} rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-amber-500" />
                </div>
              </div>
            </div>
          </td>
        </tr>
      `);
    }
  });

  tbody.innerHTML = rowsHtml.join('');
}

function renderBitacora() {
  const title = document.getElementById('bitacoraMhTitle');
  const countBadge = document.getElementById('bitacoraCountBadge');
  const listEl = document.getElementById('bitacoraList');
  if (title) title.textContent = currentMh || '—';

  const asset = currentMh ? activosMap[currentMh] : null;
  const entries = asset ? asset.bitacora : [];
  if (countBadge) countBadge.textContent = String(entries.length);
  if (!listEl) return;

  if (!entries.length) {
    listEl.innerHTML = '<p class="text-slate-400 text-center py-8">Sin registros de cambio de componentes para este equipo.</p>';
    return;
  }

  listEl.innerHTML = entries.map((b) => `
    <div class="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3 space-y-1">
      <div class="flex items-center justify-between gap-2">
        <span class="font-extrabold text-slate-900">
          <i class="fa-solid fa-wrench text-indigo-600 mr-1.5"></i>${escapeHtml(b.componenteNombre || 'Componente')}
        </span>
        <span class="px-2 py-0.5 rounded-md text-[10px] font-bold mono bg-white border border-indigo-200 text-indigo-700">
          ${escapeHtml(formatDateBusiness(b.fecha))}
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
        ${b.om ? `<span class="mono font-bold text-blue-700">OM ${escapeHtml(b.om)}</span>` : ''}
        ${b.usuario ? `<span>· Por ${escapeHtml(b.usuario)}</span>` : ''}
      </div>
      ${b.motivo ? `<p class="text-[11px] text-slate-700 leading-relaxed">${escapeHtml(b.motivo)}</p>` : ''}
    </div>
  `).join('');
}

function renderHistoryTable() {
  const tbody = document.getElementById('historyTableBody');
  const countBadge = document.getElementById('historyCountBadge');
  const filterByMh = document.getElementById('filterHistoryByMhCheck');
  if (!tbody) return;

  const onlyCurrent = filterByMh && filterByMh.checked && currentMh;
  const list = Object.entries(historialMap || {})
    .map(([id, r]) => ({ id, ...(r || {}) }))
    .filter((r) => r.mh && (!onlyCurrent || String(r.mh).toUpperCase() === currentMh))
    .sort((a, b) => {
      const fa = String(a.fechaInspeccion || '');
      const fb = String(b.fechaInspeccion || '');
      if (fa !== fb) return fb.localeCompare(fa);
      return Number(b.timestamp || 0) - Number(a.timestamp || 0);
    });

  if (countBadge) countBadge.textContent = String(list.length);

  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="py-8 text-center text-slate-400">No hay informes OM registrados para este filtro.</td></tr>';
    return;
  }

  tbody.innerHTML = list.slice(0, 60).map((r) => {
    const sapBadge = r.sapAdjuntoSincronizado
      ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">OK</span>'
      : '<span class="text-[10px] text-slate-400">—</span>';
    return `
      <tr>
        <td class="py-2 px-3 mono font-semibold">${escapeHtml(formatDateBusiness(r.fechaInspeccion))}</td>
        <td class="py-2 px-3">
          <span class="font-extrabold mono text-slate-900">${escapeHtml(r.mh)}</span>
          <span class="text-[10px] text-slate-500 ml-1">${escapeHtml(r.area || '')}</span>
        </td>
        <td class="py-2 px-3 mono font-bold text-blue-700">${escapeHtml(r.numeroOrden || '—')}</td>
        <td class="py-2 px-3 text-center">${renderCritBadge(r.criticidadGlobal || 'NORMAL')}</td>
        <td class="py-2 px-3 text-center">${sapBadge}</td>
        <td class="py-2 px-3 text-right">
          <div class="inline-flex items-center gap-1">
            <button type="button" data-history-pdf="${escapeHtml(r.id)}" class="px-2 py-1 rounded text-[10px] font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition" title="Re-emitir PDF de este informe">
              <i class="fa-regular fa-file-pdf mr-1"></i>PDF
            </button>
            <button type="button" data-history-load="${escapeHtml(r.id)}" class="px-2 py-1 rounded text-[10px] font-bold bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 transition" title="Cargar datos en el editor">
              <i class="fa-solid fa-folder-open"></i>
            </button>
            ${canWrite() ? `<button type="button" data-history-del="${escapeHtml(r.id)}" class="px-1.5 py-1 rounded text-[10px] text-slate-400 hover:text-rose-600 transition" title="Eliminar informe"><i class="fa-solid fa-trash-can"></i></button>` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ============================================================================
// PERSISTENCIA EN activos_criticos (CREAR, CLONAR, COMPONENTES, CAMBIO)
// ============================================================================

async function saveCurrentAssetStructure(silent = false) {
  if (!canWrite()) {
    notify('Tu rol es de solo lectura.', 'warning');
    return false;
  }
  if (!currentMh || !MH_REGEX.test(currentMh)) {
    notify('Ingresa un código MH válido antes de guardar.', 'warning');
    return false;
  }
  const area = (document.getElementById('areaSelect') && document.getElementById('areaSelect').value) || AREA_BY_EQUIPMENT[currentMh] || CONFIG_PLANTA.areaPorDefecto;
  const descripcion = (document.getElementById('equipoDescInput') && document.getElementById('equipoDescInput').value.trim()) || '';

  try {
    await update(ref(db, `${PATH_ACTIVOS}/${currentMh}`), {
      area,
      descripcion,
      componentes: serializeComponentsForDb(workingComponents),
      updatedAt: Date.now()
    });
    logAudit('guardar_activo', currentMh, `Área ${area} · ${workingComponents.length} componentes`);
    if (!silent) notify(`Estructura de ${currentMh} guardada en activos_criticos.`, 'success');
    return true;
  } catch (err) {
    notify(`Error al guardar ${currentMh}: ${err.message}`, 'error');
    return false;
  }
}

async function handleCloneSubmit(e) {
  e.preventDefault();
  if (!canWrite()) {
    notify('No tienes permisos para clonar equipos.', 'warning');
    return;
  }
  const sourceMh = String(document.getElementById('cloneSourceMh').value || '').trim().toUpperCase();
  const targetMh = String(document.getElementById('cloneTargetMh').value || '').trim().toUpperCase();
  const targetArea = String(document.getElementById('cloneTargetArea').value || '').trim();
  const targetDesc = String(document.getElementById('cloneTargetDesc').value || '').trim();

  if (!sourceMh || !activosMap[sourceMh]) {
    notify('Selecciona un equipo origen válido.', 'warning');
    return;
  }
  if (!MH_REGEX.test(targetMh)) {
    notify('El nuevo código MH no cumple la regla (MH + 3–6 dígitos + letra opcional).', 'warning');
    return;
  }
  if (!targetArea) {
    notify('Selecciona el área del nuevo equipo.', 'warning');
    return;
  }
  if (activosMap[targetMh]) {
    const ok = await askConfirm({
      title: `Sobrescribir ${targetMh}`,
      message: `El código ${targetMh} ya existe en activos_criticos. ¿Deseas reemplazar su lista de componentes con los de ${sourceMh}?`,
      confirmText: 'Sobrescribir componentes',
      tone: 'danger'
    });
    if (!ok) return;
  }

  const source = activosMap[sourceMh];
  const clonedComponents = source.componentes.map((c, idx) => ({
    id: `${slugId(c.nombre)}_${c.tipo}_${idx + 1}`,
    nombre: c.nombre,
    tipo: c.tipo,
    unidad: c.unidad,
    umbralAlerta: Number(c.umbralAlerta),
    umbralCritico: Number(c.umbralCritico)
  }));

  try {
    await update(ref(db, `${PATH_ACTIVOS}/${targetMh}`), {
      area: targetArea,
      descripcion: targetDesc || source.descripcion || '',
      componentes: clonedComponents,
      clonadoDe: sourceMh,
      updatedAt: Date.now()
    });
    logAudit('clonar_activo', targetMh, `Clonado desde ${sourceMh} (${clonedComponents.length} componentes)`);
    closeModal('cloneModal');
    notify(`Equipo ${targetMh} clonado desde ${sourceMh} con ${clonedComponents.length} componentes.`, 'success');
    // Seleccionar el nuevo equipo una vez sincronizado
    setTimeout(() => selectEquipment(targetMh), 150);
  } catch (err) {
    notify(`Error al clonar equipo: ${err.message}`, 'error');
  }
}

function openComponentModal(editIndex = -1) {
  if (!currentMh || !MH_REGEX.test(currentMh)) {
    notify('Primero ingresa o selecciona un código MH válido.', 'warning');
    return;
  }
  const title = document.getElementById('componentModalTitle');
  const idxInput = document.getElementById('compEditIndex');
  const nombreInput = document.getElementById('compNombre');
  const tipoSel = document.getElementById('compTipo');
  const unidadInput = document.getElementById('compUnidad');
  const alertaInput = document.getElementById('compUmbralAlerta');
  const criticoInput = document.getElementById('compUmbralCritico');

  idxInput.value = String(editIndex);
  if (editIndex >= 0 && workingComponents[editIndex]) {
    const c = workingComponents[editIndex];
    title.textContent = `Editar Componente · ${currentMh}`;
    nombreInput.value = c.nombre;
    tipoSel.value = c.tipo;
    unidadInput.value = c.unidad;
    alertaInput.value = String(c.umbralAlerta);
    criticoInput.value = String(c.umbralCritico);
  } else {
    const def = TIPO_DEFAULTS.vibracion;
    title.textContent = `Agregar Componente · ${currentMh}`;
    nombreInput.value = '';
    tipoSel.value = 'vibracion';
    unidadInput.value = def.unidad;
    alertaInput.value = String(def.alerta);
    criticoInput.value = String(def.critico);
  }
  openModal('componentModal');
  nombreInput.focus();
}

async function handleComponentSubmit(e) {
  e.preventDefault();
  if (!canWrite()) return;
  const idx = Number(document.getElementById('compEditIndex').value);
  const nombre = document.getElementById('compNombre').value.trim();
  const tipo = document.getElementById('compTipo').value;
  const unidad = document.getElementById('compUnidad').value.trim() || (TIPO_DEFAULTS[tipo] && TIPO_DEFAULTS[tipo].unidad) || 'mm/s';
  const umbralAlerta = parseNumberLocale(document.getElementById('compUmbralAlerta').value);
  const umbralCritico = parseNumberLocale(document.getElementById('compUmbralCritico').value);

  if (!nombre || umbralAlerta === null || umbralCritico === null) {
    notify('Completa nombre y umbrales numéricos.', 'warning');
    return;
  }
  if (umbralCritico <= umbralAlerta) {
    notify('El umbral Crítico debe ser mayor que el umbral de Alerta.', 'warning');
    return;
  }

  if (idx >= 0 && workingComponents[idx]) {
    workingComponents[idx] = {
      ...workingComponents[idx],
      nombre,
      tipo,
      unidad,
      umbralAlerta,
      umbralCritico
    };
  } else {
    const newId = `${slugId(nombre)}_${tipo}_${Date.now().toString(36).slice(-4)}`;
    workingComponents.push({
      id: newId,
      nombre,
      tipo,
      unidad,
      umbralAlerta,
      umbralCritico,
      ultimoCambio: null
    });
  }

  closeModal('componentModal');
  await saveCurrentAssetStructure(true);
  notify(idx >= 0 ? `Componente "${nombre}" actualizado.` : `Componente "${nombre}" agregado a ${currentMh}.`, 'success');
  renderAll();
}

async function handleDeleteComponent(idx) {
  if (!canWrite() || !workingComponents[idx]) return;
  const comp = workingComponents[idx];
  const ok = await askConfirm({
    title: 'Eliminar componente',
    message: `¿Quitar "${comp.nombre}" de la estructura de ${currentMh} en activos_criticos?`,
    confirmText: 'Eliminar',
    tone: 'danger'
  });
  if (!ok) return;
  workingComponents.splice(idx, 1);
  delete readingsState[comp.id];
  await saveCurrentAssetStructure(true);
  notify(`Componente "${comp.nombre}" eliminado de ${currentMh}.`, 'info');
  renderAll();
}

function openReplacementModal(idx) {
  if (!canWrite() || !workingComponents[idx]) return;
  const comp = workingComponents[idx];
  document.getElementById('repCompIndex').value = String(idx);
  document.getElementById('repCompNameLabel').textContent = `${comp.nombre} (${currentMh})`;
  document.getElementById('repFecha').value = todayLocalISO();
  document.getElementById('repOm').value = (document.getElementById('omInput') && document.getElementById('omInput').value.trim()) || '';
  document.getElementById('repMotivo').value = '';
  openModal('replacementModal');
  document.getElementById('repOm').focus();
}

async function handleReplacementSubmit(e) {
  e.preventDefault();
  if (!canWrite()) return;
  const idx = Number(document.getElementById('repCompIndex').value);
  const comp = workingComponents[idx];
  if (!comp || !currentMh) return;

  const fecha = document.getElementById('repFecha').value;
  const om = document.getElementById('repOm').value.trim().toUpperCase();
  const motivo = document.getElementById('repMotivo').value.trim();

  if (!fecha || !om || !motivo) {
    notify('Completa fecha de reemplazo, N° OM y motivo.', 'warning');
    return;
  }

  const usuario = currentUserName();
  const nowTs = Date.now();
  comp.ultimoCambio = { fecha, om, motivo, registradoPor: usuario, timestamp: nowTs };

  try {
    await update(ref(db, `${PATH_ACTIVOS}/${currentMh}`), {
      area: (document.getElementById('areaSelect') && document.getElementById('areaSelect').value) || AREA_BY_EQUIPMENT[currentMh] || CONFIG_PLANTA.areaPorDefecto,
      descripcion: (document.getElementById('equipoDescInput') && document.getElementById('equipoDescInput').value.trim()) || '',
      componentes: serializeComponentsForDb(workingComponents),
      updatedAt: nowTs
    });

    await push(ref(db, `${PATH_ACTIVOS}/${currentMh}/bitacora`), {
      tipo: 'CAMBIO_COMPONENTE',
      componenteId: comp.id,
      componenteNombre: comp.nombre,
      fecha,
      om,
      motivo,
      usuario,
      timestamp: nowTs
    });

    logAudit('cambio_componente', `${currentMh} · ${comp.nombre}`, `Nueva línea base desde ${fecha} · OM ${om}`);
    closeModal('replacementModal');
    notify(`Cambio registrado en ${comp.nombre}. Nueva Línea Base activa desde ${formatDateBusiness(fecha)}.`, 'success');
    renderAll();
  } catch (err) {
    notify(`Error al registrar cambio de componente: ${err.message}`, 'error');
  }
}

// ============================================================================
// IMPORTACIÓN DE LECTURAS DESDE EXCEL DYNAMOX (.xlsx / .xls / .csv)
// ============================================================================

function findColIndex(headers, aliases) {
  const normHeaders = headers.map((h) => normalizeToken(h));
  for (const alias of aliases) {
    const idx = normHeaders.findIndex((h) => h === alias);
    if (idx >= 0) return idx;
  }
  for (const alias of aliases) {
    const idx = normHeaders.findIndex((h) => h.includes(alias));
    if (idx >= 0) return idx;
  }
  return -1;
}

function tokenSimilarityScore(a, b) {
  const tokensA = String(a || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  const tokensB = String(b || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  if (!tokensA.length || !tokensB.length) return 0;
  let hits = 0;
  tokensA.forEach((ta) => {
    if (tokensB.some((tb) => tb === ta || tb.includes(ta) || ta.includes(tb))) hits += 1;
  });
  return hits / Math.max(tokensA.length, tokensB.length);
}

async function handleDynamoxExcelImport(file) {
  if (!file) return;
  try {
    await ensureXLSX();
  } catch {
    notify('La librería SheetJS (XLSX) no está cargada.', 'error');
    return;
  }

  try {
    const data = await file.arrayBuffer();
    const workbook = window.XLSX.read(data, { type: 'array' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const matrix = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (!matrix || matrix.length < 2) {
      notify('El archivo Excel no contiene filas de datos.', 'warning');
      return;
    }

    // Buscar la fila de encabezados en las primeras 10 filas
    let headerRowIdx = 0;
    for (let i = 0; i < Math.min(10, matrix.length); i++) {
      const nonEmpty = matrix[i].filter((c) => String(c || '').trim() !== '').length;
      if (nonEmpty >= 3) {
        headerRowIdx = i;
        break;
      }
    }

    const headers = matrix[headerRowIdx].map((h) => String(h || '').trim());
    const rows = matrix.slice(headerRowIdx + 1).filter((r) => r.some((c) => String(c || '').trim() !== ''));

    const colAsset = findColIndex(headers, ['asset', 'assetname', 'assettag', 'tagequipo', 'tag', 'equipo', 'equipment', 'machine', 'activo', 'mh']);
    const colSpot = findColIndex(headers, ['spot', 'spotname', 'point', 'pointname', 'puntomedicion', 'punto', 'componente', 'component', 'posicion']);
    const colVel = findColIndex(headers, ['velrms', 'velocityrms', 'velocidadrms', 'velocidad', 'velocity', 'rms', 'vibracion', 'vibration', 'mms', 'overall', 'global']);
    const colTemp = findColIndex(headers, ['temperature', 'temperatura', 'temp', 'grados', 'celsius']);

    if (colVel < 0 && colTemp < 0) {
      notify('No se detectaron columnas de Vibración (RMS/mm/s) ni Temperatura (°C) en el archivo Dynamox.', 'warning');
      return;
    }

    // Si no hay MH seleccionado, intentar detectar un MH único en el archivo
    if (!currentMh && colAsset >= 0) {
      const foundMhs = new Set();
      rows.forEach((r) => {
        const m = String(r[colAsset] || '').toUpperCase().match(/MH\d{3,6}[A-Z]?/);
        if (m) foundMhs.add(m[0]);
      });
      if (foundMhs.size === 1) {
        selectEquipment(Array.from(foundMhs)[0]);
      } else if (foundMhs.size > 1) {
        notify(`El Excel contiene múltiples equipos (${Array.from(foundMhs).slice(0, 4).join(', ')}). Selecciona primero el MH que deseas cargar.`, 'warning');
        return;
      }
    }

    if (!currentMh || !workingComponents.length) {
      notify('Selecciona primero un equipo MH con componentes configurados antes de importar el Excel de Dynamox.', 'warning');
      return;
    }

    // Filtrar filas que pertenezcan al MH actual (si existe columna Asset)
    const mhRows = colAsset >= 0
      ? rows.filter((r) => {
          const txt = String(r[colAsset] || '').toUpperCase();
          return !txt || txt.includes(currentMh);
        })
      : rows;

    if (!mhRows.length) {
      notify(`No se encontraron filas para el equipo ${currentMh} en el archivo seleccionado.`, 'warning');
      return;
    }

    let matchedCount = 0;
    workingComponents.forEach((comp) => {
      let bestRow = null;
      let bestScore = 0;

      mhRows.forEach((r) => {
        const spotName = colSpot >= 0 ? String(r[colSpot] || '').trim() : '';
        const score = spotName ? tokenSimilarityScore(comp.nombre, spotName) : 0.2;
        if (score > bestScore) {
          bestScore = score;
          bestRow = r;
        }
      });

      if (!bestRow || bestScore < 0.25) return;

      let importedVal = null;
      if (comp.tipo === 'vibracion' && colVel >= 0) {
        importedVal = parseNumberLocale(bestRow[colVel]);
      } else if (comp.tipo === 'termografia' && colTemp >= 0) {
        importedVal = parseNumberLocale(bestRow[colTemp]);
      } else if (colVel >= 0) {
        importedVal = parseNumberLocale(bestRow[colVel]);
      }

      if (importedVal !== null) {
        const prev = readingsState[comp.id] || {};
        readingsState[comp.id] = {
          ...prev,
          valor: String(importedVal),
          noMedido: false,
          motivoNoMedido: ''
        };
        matchedCount += 1;
      }
    });

    renderComponentsTable();
    renderKpis();

    if (matchedCount > 0) {
      notify(`Se importaron ${matchedCount} lectura(s) desde Dynamox para ${currentMh}. Revisa semáforos y variaciones.`, 'success');
    } else {
      notify(`No se pudo emparejar ningún punto del Excel con los nombres de componentes de ${currentMh}. Verifica los nombres de Spot.`, 'warning');
    }
  } catch (err) {
    notify(`Error al leer Excel Dynamox: ${err.message}`, 'error');
  }
}

// ============================================================================
// VALIDACIÓN, GUARDADO, SINCRONIZACIÓN CONTROL SAP Y PDF OFICIAL
// ============================================================================

function validateBeforeReport() {
  const errors = [];
  const mh = currentMh;
  const area = (document.getElementById('areaSelect') && document.getElementById('areaSelect').value) || '';
  const numeroOrden = (document.getElementById('omInput') && document.getElementById('omInput').value.trim().toUpperCase()) || '';
  const fechaInspeccion = (document.getElementById('fechaInspeccionInput') && document.getElementById('fechaInspeccionInput').value) || '';

  if (!mh || !MH_REGEX.test(mh)) errors.push('Ingresa un código MH válido (ej. MH2401).');
  if (!area) errors.push('Selecciona el Área Planta del equipo.');
  if (!numeroOrden) errors.push('Ingresa el N° de Orden de Mantenimiento (OM SAP).');
  if (!fechaInspeccion) errors.push('Selecciona la Fecha de Inspección.');
  if (!workingComponents.length) errors.push('El equipo debe tener al menos un componente configurado.');

  const evals = workingComponents.map((c) => computeComponentEvaluation(c));
  evals.forEach((ev) => {
    if (ev.state.noMedido) {
      if (!ev.state.motivoNoMedido) {
        errors.push(`"${ev.comp.nombre}" está marcado como NO MEDIDO: selecciona el motivo obligatorio.`);
      }
    } else if (ev.valor === null) {
      errors.push(`"${ev.comp.nombre}" no tiene lectura ingresada (ingresa el valor o márcalo como NO MEDIDO).`);
    }

    if (ev.requiereJustificacion) {
      if (!ev.state.causaAumento) {
        errors.push(`"${ev.comp.nombre}" presenta aumento significativo: selecciona la Causa de Aumento.`);
      }
      if (!String(ev.state.detalleAumento || '').trim()) {
        errors.push(`"${ev.comp.nombre}" presenta aumento significativo: completa el detalle técnico de la causa.`);
      }
    }
  });

  const alertBox = document.getElementById('validationAlertBox');
  const alertList = document.getElementById('validationAlertList');
  if (alertBox && alertList) {
    if (errors.length) {
      alertList.innerHTML = errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('');
      alertBox.classList.remove('hidden');
    } else {
      alertBox.classList.add('hidden');
      alertList.innerHTML = '';
    }
  }

  return { valid: errors.length === 0, errors, evals };
}

function buildReportPayload(evals) {
  const mh = currentMh;
  const area = (document.getElementById('areaSelect') && document.getElementById('areaSelect').value) || '';
  const descripcionEquipo = (document.getElementById('equipoDescInput') && document.getElementById('equipoDescInput').value.trim()) || '';
  const numeroOrden = (document.getElementById('omInput') && document.getElementById('omInput').value.trim().toUpperCase()) || '';
  const numeroAviso = (document.getElementById('avisoSapInput') && document.getElementById('avisoSapInput').value.trim().toUpperCase()) || '';
  const fechaInspeccion = (document.getElementById('fechaInspeccionInput') && document.getElementById('fechaInspeccionInput').value) || todayLocalISO();
  const analista = (document.getElementById('analistaInput') && document.getElementById('analistaInput').value.trim()) || currentUserName();
  const condicionOperacional = (document.getElementById('condicionOperacionalInput') && document.getElementById('condicionOperacionalInput').value.trim()) || 'En servicio';
  const resumenEjecutivo = (document.getElementById('resumenEjecutivoInput') && document.getElementById('resumenEjecutivoInput').value.trim()) || '';

  const lecturas = evals.map((ev) => ({
    componenteId: ev.comp.id,
    componenteNombre: ev.comp.nombre,
    tipo: ev.comp.tipo,
    unidad: ev.comp.unidad,
    umbralAlerta: Number(ev.comp.umbralAlerta),
    umbralCritico: Number(ev.comp.umbralCritico),
    noMedido: Boolean(ev.state.noMedido),
    motivoNoMedido: ev.state.noMedido ? String(ev.state.motivoNoMedido || '') : '',
    valor: ev.state.noMedido ? null : ev.valor,
    criticidad: ev.criticidad,
    valorAnterior: ev.prev ? ev.prev.valor : null,
    fechaAnterior: ev.prev ? ev.prev.fecha : null,
    criticidadAnterior: ev.prev ? ev.prev.criticidad : null,
    variacionPct: ev.variacionPct !== null ? Number(ev.variacionPct.toFixed(1)) : null,
    subioCriticidad: Boolean(ev.subioCriticidad),
    requiereJustificacion: Boolean(ev.requiereJustificacion),
    causaAumento: ev.requiereJustificacion ? String(ev.state.causaAumento || '') : '',
    detalleAumento: ev.requiereJustificacion ? String(ev.state.detalleAumento || '').trim() : '',
    nuevaLineaBase: Boolean(ev.nuevaLineaBase),
    cambioInfo: ev.comp.ultimoCambio ? {
      fecha: ev.comp.ultimoCambio.fecha,
      om: ev.comp.ultimoCambio.om || '',
      motivo: ev.comp.ultimoCambio.motivo || ''
    } : null
  }));

  const criticidadGlobal = computeGlobalCriticality(evals);

  return {
    mh,
    area,
    descripcionEquipo,
    numeroOrden,
    numeroAviso,
    fechaInspeccion,
    analista,
    condicionOperacional,
    resumenEjecutivo,
    criticidadGlobal,
    puntosTotales: lecturas.length,
    puntosMedidos: lecturas.filter((l) => !l.noMedido && l.valor !== null).length,
    puntosNoMedidosCount: lecturas.filter((l) => l.noMedido).length,
    puntosConAumentoCount: lecturas.filter((l) => l.requiereJustificacion).length,
    componentesCambiadosCount: lecturas.filter((l) => l.nuevaLineaBase).length,
    lecturas,
    timestamp: Date.now()
  };
}

function toneForCriticidadPdf(crit) {
  if (crit === 'CRITICO') return 'critical';
  if (crit === 'ALERTA') return 'warning';
  if (crit === 'NORMAL') return 'normal';
  if (crit === 'NO_MEDIDO') return 'neutral';
  return 'info';
}

async function emitOfficialPdf(report) {
  const lecturas = Array.isArray(report.lecturas) ? report.lecturas : [];
  const globalCrit = report.criticidadGlobal || 'NORMAL';
  const pref = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.informeOm) || 'INF-OM-';
  const refCode = `${pref}${report.numeroOrden || report.mh}`;

  const tableRows = [];
  const rowHighlight = {};

  lecturas.forEach((l, idx) => {
    const tipoLabel = (TIPO_DEFAULTS[l.tipo] && TIPO_DEFAULTS[l.tipo].label) || l.tipo;
    const compLabel = l.nuevaLineaBase && l.cambioInfo
      ? `${l.componenteNombre} [NUEVA L.B. ${formatDateBusiness(l.cambioInfo.fecha)}]`
      : l.componenteNombre;
    const lecturaStr = l.noMedido ? 'NO MEDIDO' : `${l.valor} ${l.unidad}`;
    const umbralesStr = `${l.umbralAlerta} / ${l.umbralCritico}`;
    const antStr = l.valorAnterior !== null
      ? `${l.valorAnterior} (${formatDateBusiness(l.fechaAnterior)})`
      : (l.nuevaLineaBase ? 'Nueva L. Base' : 'Sin hist.');
    const varStr = l.noMedido
      ? '—'
      : (l.variacionPct !== null ? `${l.variacionPct >= 0 ? '+' : ''}${Number(l.variacionPct).toFixed(1)}%` : '—');
    const estadoStr = l.noMedido ? 'NO MEDIDO' : (l.criticidad || 'NORMAL');

    tableRows.push([compLabel, tipoLabel, lecturaStr, umbralesStr, antStr, varStr, estadoStr]);
    rowHighlight[idx] = toneForCriticidadPdf(l.criticidad);
  });

  const sections = [
    {
      heading: 'Resultados de Monitoreo por Componente',
      note: 'Colores por criticidad: Verde = Normal, Ámbar = Alerta, Rojo = Crítico, Gris = Punto No Medido. Variación % calculada respecto a la última lectura válida dentro de la línea base vigente.',
      table: {
        headers: ['Componente', 'Técnica', 'Lectura', 'Umbrales A/C', 'Anterior', 'Var. %', 'Estado'],
        widths: [2.6, 1.2, 1.2, 1.2, 1.6, 0.9, 1.1],
        rows: tableRows,
        highlight: rowHighlight
      }
    }
  ];

  // Aviso de Componentes Reemplazados (Nueva Línea Base)
  const replaced = lecturas.filter((l) => l.cambioInfo && l.cambioInfo.fecha);
  if (replaced.length) {
    sections.push({
      heading: 'Aviso de Componentes Reemplazados (Nueva Línea Base)',
      tone: 'info',
      paragraphs: [
        { text: 'Los siguientes componentes cuentan con reemplazo reciente registrado en bitácora. La comparación histórica parte desde la fecha de instalación del componente nuevo:', bold: true },
        ...replaced.map((l) => `- ${l.componenteNombre}: Reemplazado el ${formatDateBusiness(l.cambioInfo.fecha)}${l.cambioInfo.om ? ` (OM ${l.cambioInfo.om})` : ''}. Motivo: ${l.cambioInfo.motivo || 'Reemplazo programado'}.`)
      ]
    });
  }

  // Aclaración Explícita de Puntos No Medidos
  const notMeasured = lecturas.filter((l) => l.noMedido);
  if (notMeasured.length) {
    sections.push({
      heading: 'Aclaración Explícita de Puntos No Medidos',
      tone: 'neutral',
      paragraphs: [
        { text: `Durante la inspección se registraron ${notMeasured.length} punto(s) marcados como NO MEDIDO por las siguientes condiciones de terreno:`, bold: true },
        ...notMeasured.map((l) => `- ${l.componenteNombre} (${(TIPO_DEFAULTS[l.tipo] && TIPO_DEFAULTS[l.tipo].label) || l.tipo}): Motivo -> ${l.motivoNoMedido || 'No especificado'}.`)
      ]
    });
  }

  // Resumen Técnico de Causa de Aumento
  const increases = lecturas.filter((l) => l.requiereJustificacion);
  if (increases.length) {
    sections.push({
      heading: 'Resumen Técnico — Causa de Aumento de Valores',
      tone: 'warning',
      paragraphs: [
        { text: 'Los siguientes puntos presentaron un aumento >= +15% respecto a la medición anterior o subieron de nivel de criticidad:', bold: true },
        ...increases.map((l) => {
          const vTxt = l.variacionPct !== null ? `${l.variacionPct >= 0 ? '+' : ''}${Number(l.variacionPct).toFixed(1)}%` : 'Alza de criticidad';
          return `- ${l.componenteNombre} (${l.valor} ${l.unidad} | ${vTxt} | ${l.criticidad}): Causa principal: ${l.causaAumento}. Detalle técnico: ${l.detalleAumento}`;
        })
      ]
    });
  }

  // Diagnóstico General y Recomendaciones
  sections.push({
    heading: 'Diagnóstico General y Recomendaciones',
    tone: toneForCriticidadPdf(globalCrit),
    paragraphs: [
      report.resumenEjecutivo || `Inspección de monitoreo de condiciones completada para ${report.mh} (OM ${report.numeroOrden}) con criticidad global ${globalCrit}.`
    ]
  });

  const fileName = `Informe_OM_${sanitizeKey(report.numeroOrden || 'SINOM')}_${report.mh}_${report.fechaInspeccion}.pdf`;

  return generateCorporatePdf({
    title: `Informe Técnico OM ${report.numeroOrden} · ${report.mh}`,
    subtitle: `${CONFIG_PLANTA.identidad.organizacion} · ${CONFIG_PLANTA.identidad.planta} · Respaldo Técnico SAP`,
    fileName,
    reference: refCode,
    status: {
      text: `CONDICIÓN GLOBAL: ${globalCrit}`,
      tone: toneForCriticidadPdf(globalCrit)
    },
    meta: [
      { label: 'Equipo (MH)', value: report.mh },
      { label: 'N° Orden SAP (OM)', value: report.numeroOrden || '—' },
      { label: 'Área Planta', value: report.area || '—' },
      { label: 'Fecha Inspección', value: formatDateBusiness(report.fechaInspeccion) },
      { label: 'Analista / Inspector', value: report.analista || '—' },
      { label: 'N° Aviso SAP', value: report.numeroAviso || '—' },
      ...(report.descripcionEquipo ? [{ label: 'Descripción / Condición Operacional', value: `${report.descripcionEquipo} · ${report.condicionOperacional || 'En servicio'}`, wide: true }] : [])
    ],
    kpis: [
      {
        label: 'Criticidad Global',
        value: globalCrit,
        sub: report.condicionOperacional || 'En servicio',
        tone: toneForCriticidadPdf(globalCrit)
      },
      {
        label: 'Cobertura Puntos',
        value: `${report.puntosMedidos} / ${report.puntosTotales}`,
        sub: `${report.puntosNoMedidosCount} no medido(s)`,
        tone: report.puntosNoMedidosCount > 0 ? 'warning' : 'info'
      },
      {
        label: 'Alzas >= +15%',
        value: String(report.puntosConAumentoCount),
        sub: report.puntosConAumentoCount > 0 ? 'Con causa técnica justificada' : 'Estable vs. anterior',
        tone: report.puntosConAumentoCount > 0 ? 'warning' : 'normal'
      },
      {
        label: 'Nueva Línea Base',
        value: String(report.componentesCambiadosCount),
        sub: report.componentesCambiadosCount > 0 ? 'Componente(s) reemplazado(s)' : 'Sin cambios recientes',
        tone: 'info'
      }
    ],
    sections,
    preview: true
  });
}

async function handleSaveAndEmit({ saveToDb = true } = {}) {
  const { valid, evals } = validateBeforeReport();
  if (!valid) {
    notify('Revisa los campos obligatorios marcados en rojo antes de emitir el PDF.', 'warning');
    return;
  }

  const report = buildReportPayload(evals);

  if (!saveToDb) {
    try {
      await emitOfficialPdf(report);
    } catch (err) {
      notify(`Error al generar vista previa PDF: ${err.message}`, 'error');
    }
    return;
  }

  if (!canWrite()) {
    notify('Tu rol es de solo lectura. Puedes usar "Solo Vista Previa PDF".', 'warning');
    return;
  }

  try {
    // 1. Asegurar que el equipo exista/esté actualizado en activos_criticos
    await saveCurrentAssetStructure(true);

    // 2. Sincronizar automáticamente Adjunto OK en moncon_control_sap_v1 si la OM existe
    let sapSynced = false;
    const autoSync = document.getElementById('autoSyncSapCheck') && document.getElementById('autoSyncSapCheck').checked;
    if (autoSync && report.numeroOrden) {
      const omKey = sanitizeKey(report.numeroOrden);
      const sapRef = ref(db, `${PATH_CONTROL_SAP}/${omKey}`);
      const snap = await get(sapRef);
      if (snap.exists()) {
        await update(sapRef, {
          tieneAdjunto: true,
          updatedAt: Date.now()
        });
        sapSynced = true;
      }
    }

    // 3. Guardar el informe en historial_informes
    const reportId = sanitizeKey(`${report.mh}_${report.numeroOrden}_${report.fechaInspeccion}_${Date.now().toString(36).slice(-4)}`);
    report.id = reportId;
    report.sapAdjuntoSincronizado = sapSynced;
    await set(ref(db, `${PATH_HISTORIAL}/${reportId}`), report);

    logAudit(
      'emitir_informe_om',
      `${report.mh} · OM ${report.numeroOrden}`,
      `Criticidad ${report.criticidadGlobal} · ${report.puntosMedidos}/${report.puntosTotales} medidos${sapSynced ? ' · SAP Adjunto OK' : ''}`
    );

    if (sapSynced) {
      notify(`Informe guardado y OM ${report.numeroOrden} marcada automáticamente con Adjunto OK en Control SAP.`, 'success');
    } else {
      notify(`Informe OM ${report.numeroOrden} (${report.mh}) guardado en historial_informes.`, 'success');
    }

    // 4. Abrir vista previa / descarga del PDF oficial
    await emitOfficialPdf(report);
  } catch (err) {
    notify(`Error al guardar o emitir informe: ${err.message}`, 'error');
  }
}

function loadHistoryReportIntoForm(reportId) {
  const rep = historialMap[reportId];
  if (!rep) return;

  selectEquipment(rep.mh);
  const omEl = document.getElementById('omInput');
  const avisoEl = document.getElementById('avisoSapInput');
  const fechaEl = document.getElementById('fechaInspeccionInput');
  const analistaEl = document.getElementById('analistaInput');
  const condEl = document.getElementById('condicionOperacionalInput');
  const resEl = document.getElementById('resumenEjecutivoInput');

  if (omEl) omEl.value = rep.numeroOrden || '';
  if (avisoEl) avisoEl.value = rep.numeroAviso || '';
  if (fechaEl) fechaEl.value = rep.fechaInspeccion || todayLocalISO();
  if (analistaEl) analistaEl.value = rep.analista || currentUserName();
  if (condEl) condEl.value = rep.condicionOperacional || '';
  if (resEl) resEl.value = rep.resumenEjecutivo || '';

  readingsState = {};
  (rep.lecturas || []).forEach((l) => {
    const targetComp = workingComponents.find((c) => c.id === l.componenteId || normalizeToken(c.nombre) === normalizeToken(l.componenteNombre));
    const key = targetComp ? targetComp.id : l.componenteId;
    if (key) {
      readingsState[key] = {
        valor: l.noMedido || l.valor === null || l.valor === undefined ? '' : String(l.valor),
        noMedido: Boolean(l.noMedido),
        motivoNoMedido: l.motivoNoMedido || '',
        causaAumento: l.causaAumento || '',
        detalleAumento: l.detalleAumento || ''
      };
    }
  });

  updateOmSapMatchBadge();
  renderComponentsTable();
  renderKpis();
  notify(`Informe OM ${rep.numeroOrden} (${rep.mh}) cargado en el editor.`, 'info');
}

// ============================================================================
// MODALES Y EVENTOS DE INTERFAZ
// ============================================================================

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

function updateClonePreview() {
  const srcMh = document.getElementById('cloneSourceMh').value;
  const box = document.getElementById('clonePreviewComponents');
  if (!box) return;
  const asset = activosMap[srcMh];
  if (!asset || !asset.componentes.length) {
    box.innerHTML = '<span class="text-slate-400">Selecciona un equipo origen con componentes para previsualizar.</span>';
    return;
  }
  box.innerHTML = asset.componentes.map((c) => `
    <div class="flex items-center justify-between gap-2 py-1 border-b border-slate-200/70 last:border-0">
      <span class="font-semibold text-slate-800">${escapeHtml(c.nombre)}</span>
      <span class="mono text-[11px] text-slate-500">${escapeHtml(c.tipo)} · A:${c.umbralAlerta} / C:${c.umbralCritico} ${escapeHtml(c.unidad)}</span>
    </div>
  `).join('');
}

function bindEvents() {
  // Cierre de modales
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  ['cloneModal', 'componentModal', 'replacementModal'].forEach((id) => {
    const overlay = document.getElementById(id);
    if (overlay) {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal(id);
      });
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal('cloneModal');
      closeModal('componentModal');
      closeModal('replacementModal');
    }
  });

  // Selección de equipo MH
  const mhInput = document.getElementById('mhInput');
  if (mhInput) {
    mhInput.addEventListener('change', () => selectEquipment(mhInput.value));
    mhInput.addEventListener('input', () => {
      const val = mhInput.value.trim().toUpperCase();
      if (activosMap[val]) selectEquipment(val);
    });
  }

  // Chips rápidos de activos
  const chipsWrap = document.getElementById('quickAssetsChips');
  if (chipsWrap) {
    chipsWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-select-mh]');
      if (btn) selectEquipment(btn.getAttribute('data-select-mh'));
    });
  }

  // OM SAP vinculación en vivo
  const omInput = document.getElementById('omInput');
  if (omInput) {
    omInput.addEventListener('input', updateOmSapMatchBadge);
    omInput.addEventListener('change', updateOmSapMatchBadge);
  }

  // Fecha inspección recalcula comparación histórica
  const fechaInput = document.getElementById('fechaInspeccionInput');
  if (fechaInput) {
    fechaInput.addEventListener('change', () => {
      renderComponentsTable();
      renderKpis();
    });
  }

  // Botones del banner de nuevo equipo
  const btnBannerCreate = document.getElementById('btnBannerCreate');
  if (btnBannerCreate) {
    btnBannerCreate.addEventListener('click', async () => {
      await saveCurrentAssetStructure(false);
    });
  }
  const btnBannerClone = document.getElementById('btnBannerClone');
  if (btnBannerClone) {
    btnBannerClone.addEventListener('click', () => {
      const targetInput = document.getElementById('cloneTargetMh');
      const targetArea = document.getElementById('cloneTargetArea');
      if (targetInput) targetInput.value = currentMh;
      if (targetArea) targetArea.value = AREA_BY_EQUIPMENT[currentMh] || '';
      openModal('cloneModal');
    });
  }

  // Clonar equipo
  const btnOpenClone = document.getElementById('btnOpenCloneModal');
  if (btnOpenClone) {
    btnOpenClone.addEventListener('click', () => {
      const srcSel = document.getElementById('cloneSourceMh');
      if (srcSel && currentMh && activosMap[currentMh]) {
        srcSel.value = currentMh;
        updateClonePreview();
      }
      openModal('cloneModal');
    });
  }
  const cloneSrcSel = document.getElementById('cloneSourceMh');
  if (cloneSrcSel) cloneSrcSel.addEventListener('change', updateClonePreview);
  const cloneTargetMh = document.getElementById('cloneTargetMh');
  if (cloneTargetMh) {
    cloneTargetMh.addEventListener('input', () => {
      const val = cloneTargetMh.value.trim().toUpperCase();
      const areaSel = document.getElementById('cloneTargetArea');
      if (areaSel && AREA_BY_EQUIPMENT[val]) areaSel.value = AREA_BY_EQUIPMENT[val];
    });
  }
  const cloneForm = document.getElementById('cloneForm');
  if (cloneForm) cloneForm.addEventListener('submit', handleCloneSubmit);

  // Gestión de componentes
  const btnAddComp = document.getElementById('btnAddComponent');
  if (btnAddComp) btnAddComp.addEventListener('click', () => openComponentModal(-1));
  const btnSaveAssetMeta = document.getElementById('btnSaveAssetMeta');
  if (btnSaveAssetMeta) btnSaveAssetMeta.addEventListener('click', () => saveCurrentAssetStructure(false));

  const compTipoSel = document.getElementById('compTipo');
  if (compTipoSel) {
    compTipoSel.addEventListener('change', () => {
      const def = TIPO_DEFAULTS[compTipoSel.value] || TIPO_DEFAULTS.vibracion;
      document.getElementById('compUnidad').value = def.unidad;
      document.getElementById('compUmbralAlerta').value = String(def.alerta);
      document.getElementById('compUmbralCritico').value = String(def.critico);
    });
  }
  const compForm = document.getElementById('componentForm');
  if (compForm) compForm.addEventListener('submit', handleComponentSubmit);

  // Cambio de componente (Nueva Línea Base)
  const repForm = document.getElementById('replacementForm');
  if (repForm) repForm.addEventListener('submit', handleReplacementSubmit);

  // Delegación de eventos en tabla de componentes
  const tbody = document.getElementById('componentsTableBody');
  if (tbody) {
    tbody.addEventListener('change', (e) => {
      const noMed = e.target.closest('[data-comp-nomedido]');
      if (noMed) {
        const compId = noMed.getAttribute('data-comp-nomedido');
        const cur = readingsState[compId] || {};
        readingsState[compId] = {
          ...cur,
          noMedido: noMed.checked,
          valor: noMed.checked ? '' : (cur.valor || ''),
          motivoNoMedido: noMed.checked ? (cur.motivoNoMedido || '') : ''
        };
        renderComponentsTable();
        renderKpis();
        return;
      }

      const motivoSel = e.target.closest('[data-comp-motivo]');
      if (motivoSel) {
        const compId = motivoSel.getAttribute('data-comp-motivo');
        readingsState[compId] = { ...(readingsState[compId] || {}), motivoNoMedido: motivoSel.value };
        renderKpis();
        return;
      }

      const causaSel = e.target.closest('[data-comp-causa]');
      if (causaSel) {
        const compId = causaSel.getAttribute('data-comp-causa');
        readingsState[compId] = { ...(readingsState[compId] || {}), causaAumento: causaSel.value };
        renderComponentsTable();
        renderKpis();
        return;
      }

      const valInp = e.target.closest('[data-comp-valor]');
      if (valInp) {
        const compId = valInp.getAttribute('data-comp-valor');
        readingsState[compId] = { ...(readingsState[compId] || {}), valor: valInp.value, noMedido: false };
        renderComponentsTable();
        renderKpis();
      }
    });

    tbody.addEventListener('input', (e) => {
      const detInp = e.target.closest('[data-comp-detalle]');
      if (detInp) {
        const compId = detInp.getAttribute('data-comp-detalle');
        readingsState[compId] = { ...(readingsState[compId] || {}), detalleAumento: detInp.value };
        renderKpis();
      }
    });

    tbody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const idx = Number(btn.getAttribute('data-index'));
      if (action === 'replace-comp') openReplacementModal(idx);
      else if (action === 'edit-comp') openComponentModal(idx);
      else if (action === 'delete-comp') handleDeleteComponent(idx);
    });
  }

  // Importar Excel Dynamox
  const excelInput = document.getElementById('dynamoxExcelInput');
  if (excelInput) {
    excelInput.addEventListener('change', async () => {
      const file = excelInput.files && excelInput.files[0];
      if (file) await handleDynamoxExcelImport(file);
      excelInput.value = '';
    });
  }

  // Limpiar lecturas
  const btnClean = document.getElementById('btnNuevoInformeLimpio');
  if (btnClean) {
    btnClean.addEventListener('click', () => {
      readingsState = {};
      const resEl = document.getElementById('resumenEjecutivoInput');
      if (resEl) resEl.value = '';
      const alertBox = document.getElementById('validationAlertBox');
      if (alertBox) alertBox.classList.add('hidden');
      renderComponentsTable();
      renderKpis();
      notify('Lecturas limpiadas para iniciar una nueva inspección.', 'info');
    });
  }

  // Emitir PDF / Vista Previa
  const btnTopPdf = document.getElementById('btnGeneratePdfTop');
  const btnSavePdf = document.getElementById('btnSaveAndEmitPdf');
  const btnPreviewPdf = document.getElementById('btnPreviewPdfOnly');
  if (btnTopPdf) btnTopPdf.addEventListener('click', () => handleSaveAndEmit({ saveToDb: canWrite() }));
  if (btnSavePdf) btnSavePdf.addEventListener('click', () => handleSaveAndEmit({ saveToDb: true }));
  if (btnPreviewPdf) btnPreviewPdf.addEventListener('click', () => handleSaveAndEmit({ saveToDb: false }));

  // Historial de informes
  const filterHistCheck = document.getElementById('filterHistoryByMhCheck');
  if (filterHistCheck) filterHistCheck.addEventListener('change', renderHistoryTable);

  const histTbody = document.getElementById('historyTableBody');
  if (histTbody) {
    histTbody.addEventListener('click', async (e) => {
      const pdfBtn = e.target.closest('[data-history-pdf]');
      if (pdfBtn) {
        const rep = historialMap[pdfBtn.getAttribute('data-history-pdf')];
        if (rep) await emitOfficialPdf(rep);
        return;
      }
      const loadBtn = e.target.closest('[data-history-load]');
      if (loadBtn) {
        loadHistoryReportIntoForm(loadBtn.getAttribute('data-history-load'));
        return;
      }
      const delBtn = e.target.closest('[data-history-del]');
      if (delBtn && canWrite()) {
        const id = delBtn.getAttribute('data-history-del');
        const rep = historialMap[id];
        const ok = await askConfirm({
          title: 'Eliminar informe histórico',
          message: `¿Eliminar el informe ${rep ? `${rep.mh} · OM ${rep.numeroOrden}` : id} de historial_informes?`,
          confirmText: 'Eliminar',
          tone: 'danger'
        });
        if (ok) {
          await remove(ref(db, `${PATH_HISTORIAL}/${id}`));
          logAudit('eliminar_informe_om', rep ? `${rep.mh} · ${rep.numeroOrden}` : id, 'Eliminado de historial_informes');
          notify('Informe eliminado del historial.', 'info');
        }
      }
    });
  }
}

// ============================================================================
// SUSCRIPCIÓN FIREBASE (SOLO DESPUÉS DE moncon-auth-ready)
// ============================================================================

function startFirebaseSync() {
  if (firebaseSubscribed) return;
  firebaseSubscribed = true;

  const badge = document.getElementById('syncStatusBadge');

  onValue(ref(db, PATH_ACTIVOS), (snap) => {
    const raw = snap.val() || {};
    const next = {};
    Object.entries(raw).forEach(([mhKey, val]) => {
      const mh = String(mhKey || '').trim().toUpperCase();
      if (!MH_REGEX.test(mh)) return;
      next[mh] = normalizeAsset(mh, val || {});
    });
    activosMap = next;

    if (badge) {
      badge.innerHTML = '<i class="fa-solid fa-circle-check text-emerald-600"></i><span>Sincronizado con Firebase RTDB</span>';
    }

    // Si hay un equipo activo, refrescar su estructura preservando lecturas en curso
    if (currentMh) {
      selectEquipment(currentMh, { preserveReadings: true });
    } else {
      // Auto-seleccionar equipo si vino por ?mh=MH2401 en la URL
      const paramMh = new URLSearchParams(location.search).get('mh');
      if (paramMh && MH_REGEX.test(paramMh.trim().toUpperCase())) {
        selectEquipment(paramMh.trim().toUpperCase());
      } else {
        populateMhCatalogUI();
      }
    }
  }, (err) => {
    if (badge) {
      badge.innerHTML = '<i class="fa-solid fa-circle-exclamation text-rose-600"></i><span>Error leyendo activos_criticos</span>';
    }
    notify(`Error al conectar con activos_criticos: ${err.message}`, 'error');
  });

  onValue(ref(db, PATH_HISTORIAL), (snap) => {
    historialMap = snap.val() || {};
    renderComponentsTable();
    renderKpis();
    renderHistoryTable();
  });

  onValue(ref(db, PATH_CONTROL_SAP), (snap) => {
    sapOrdersMap = snap.val() || {};
    populateOmSuggestionsForMh(currentMh);
  });
}

// ============================================================================
// ARRANQUE DEL MÓDULO
// ============================================================================

function applySpectralIaTransferIfPresent() {
  const params = new URLSearchParams(location.search);
  if (params.get('from') !== 'espectros-ia') return;
  let raw = null;
  try {
    raw = localStorage.getItem('moncon_espectro_ia_transfer_v1');
    if (raw) localStorage.removeItem('moncon_espectro_ia_transfer_v1');
  } catch (e) {}
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    const resumenEl = document.getElementById('resumenEjecutivoInput');
    if (resumenEl && data.resumenCompleto) {
      resumenEl.value = resumenEl.value
        ? `${resumenEl.value.trim()}\n\n${data.resumenCompleto}`
        : data.resumenCompleto;
    }
    notify(`Diagnóstico Espectral IA transferido${data.mh ? ` para ${data.mh}` : ''} y precargado en Conclusiones.`, 'success', 'Espectros IA');
  } catch (e) {}
}

function initModule() {
  populateAreaSelects();
  const fechaEl = document.getElementById('fechaInspeccionInput');
  if (fechaEl && !fechaEl.value) fechaEl.value = todayLocalISO();
  const analistaEl = document.getElementById('analistaInput');
  if (analistaEl && !analistaEl.value) analistaEl.value = currentUserName();
  const plantaBadge = document.getElementById('plantaBadge');
  if (plantaBadge && CONFIG_PLANTA.identidad && CONFIG_PLANTA.identidad.planta) {
    plantaBadge.textContent = CONFIG_PLANTA.identidad.planta;
  }

  applySpectralIaTransferIfPresent();
  bindEvents();
  startFirebaseSync();
}

document.addEventListener('moncon-auth-ready', () => {
  initModule();
});
