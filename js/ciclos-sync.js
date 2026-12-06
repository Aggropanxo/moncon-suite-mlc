// ============================================================================
// MOTOR COMPARTIDO DE CRUCE ÁREA REAL ↔ CICLOS ↔ TERRENO (MONCON Suite)
// ----------------------------------------------------------------------------
// Centraliza:
//   1. Evaluación en tiempo real del estado de cada MH en el ciclo vigente de
//      su área real (`PENDIENTE_EN_CICLO`, `MEDIDO_EN_CICLO`, `NO_MEDIDO`).
//   2. Cálculo en vivo del % de cumplimiento por área real para `ciclos.html`,
//      `mapa-planta.html`, `informes-om.html` y `sensores-dynamox.html`.
//   3. Actualización automática no destructiva de `moncon_ciclos_records_v3` y
//      `moncon_ciclos_config_v3/{MH}` al emitir un Informe OM o actualizar
//      lecturas desde Dynamox.
// ============================================================================

import { db, ref, get, set, update } from './firebase-config.js';
import {
  CONFIG_PLANTA,
  normalizarAreaPlanta,
  resolverAreaRealEquipo,
  obtenerReglasArea,
  obtenerCatalogoAreas
} from './config-planta.js?v=2026-12-06g';

const COL = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones) || {};
export const PATH_ACTIVOS_CRITICOS = COL.activosCriticos || 'activos_criticos';
export const PATH_CICLOS_RECORDS = COL.ciclosRecords || 'moncon_ciclos_records_v3';
export const PATH_CICLOS_CONFIG = COL.ciclosConfig || 'moncon_ciclos_config_v3';

const MH_REGEX = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.reglaMh && CONFIG_PLANTA.firebase.reglaMh.expresion) || /^MH\d{3,6}[A-Z]?$/;
const STAND_BY_WORDS = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.palabrasStandBy) || [
  'f/s', 'fuera de servicio', 'fuera de linea', 'fuera de línea',
  'detenido', 'detenida', 'reserva', 'stand by', 'standby', 'desarmado', 'desenergizado'
];

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function esCodigoMhValido(code) {
  return MH_REGEX.test(String(code || '').trim().toUpperCase());
}

export function formatearFechaLocalISO(dt = new Date()) {
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function hoyLocalISO() {
  return formatearFechaLocalISO(new Date());
}

export function formatearFechaNegocio(dateStr) {
  const s = String(dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || '—';
  const [y, m, d] = s.split('-');
  return `${d}-${m}-${y.slice(-2)}`;
}

// Semana calendario PMS: semana 1 = 1 al 7 de enero (nunca ISO week)
export function obtenerInfoSemanaPms(dateOrIso = new Date()) {
  let dt;
  if (dateOrIso instanceof Date) {
    dt = dateOrIso;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(dateOrIso || '').trim())) {
    dt = new Date(`${String(dateOrIso).trim()}T00:00:00`);
  } else {
    dt = new Date();
  }
  if (Number.isNaN(dt.getTime())) dt = new Date();

  const year = dt.getFullYear();
  const start = Date.UTC(year, 0, 1);
  const current = Date.UTC(year, dt.getMonth(), dt.getDate());
  const dayOfYear = Math.round((current - start) / 86400000) + 1;
  const weekNum = Math.floor((dayOfYear - 1) / 7) + 1;
  const week = String(weekNum).padStart(2, '0');
  const pref = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.pms) || 'PMS';
  return {
    week,
    year,
    code: `${pref}${week}-${year}`
  };
}

export function esMotivoDetencion(texto) {
  const s = String(texto || '').toLowerCase();
  if (!s) return false;
  return STAND_BY_WORDS.some((w) => s.includes(w));
}

function normalizarListaRecords(recordsRaw) {
  if (!recordsRaw) return [];
  const list = Array.isArray(recordsRaw) ? recordsRaw : Object.values(recordsRaw);
  return list.filter((r) => r && typeof r === 'object' && esCodigoMhCodeSafe(r.e));
}

function esCodigoMhCodeSafe(code) {
  return MH_REGEX.test(String(code || '').trim().toUpperCase());
}

function diffDaysLocal(refIso, targetIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(refIso || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(targetIso || ''))) {
    return null;
  }
  const refDt = new Date(`${refIso}T00:00:00`);
  const tgtDt = new Date(`${targetIso}T00:00:00`);
  if (Number.isNaN(refDt.getTime()) || Number.isNaN(tgtDt.getTime())) return null;
  return Math.round((refDt - tgtDt) / 86400000);
}

/**
 * Consolida el estado de ciclo por equipo MH cruzando:
 *   - activos_criticos/{MH} (fuente maestra de `area` real)
 *   - moncon_ciclos_records_v3 (historial de mediciones e intentos)
 *   - moncon_ciclos_config_v3/{MH} (ciclos personalizados, standby y último cruce)
 *   - extraEquipments (opcional, ej. tags presentes en Dynamox)
 */
export function construirIndiceCiclosPorEquipo({
  recordsRaw = [],
  configRaw = {},
  activosRaw = {},
  extraEquipments = [],
  refDateStr = hoyLocalISO()
} = {}) {
  const refIso = /^\d{4}-\d{2}-\d{2}$/.test(String(refDateStr || '')) ? refDateStr : hoyLocalISO();
  const refDate = new Date(`${refIso}T00:00:00`);
  const records = normalizarListaRecords(recordsRaw);
  const activos = (activosRaw && typeof activosRaw === 'object') ? activosRaw : {};
  const rawCfg = (configRaw && typeof configRaw === 'object') ? configRaw : {};

  const map = new Map();

  const ensureEntry = (mhRaw, rawAreaHint = '', critHint = false) => {
    const eq = String(mhRaw || '').trim().toUpperCase();
    if (!esCodigoMhValido(eq)) return null;
    if (!map.has(eq)) {
      const areaReal = resolverAreaRealEquipo(eq, rawAreaHint, activos);
      map.set(eq, {
        equipo: eq,
        area: areaReal,
        enActivosCriticos: Boolean(activos[eq]),
        critico: Boolean(critHint),
        lastEjecDate: '',
        lastEjecAct: '',
        lastEjecSem: '',
        lastEjecOm: '',
        lastProgDate: '',
        lastPendingProgDate: '',
        lastNoMedidoDate: '',
        lastNoMedidoMotivo: '',
        lastMotivo: '',
        latestRecordDate: '',
        latestSem: '',
        autoStandBy: false,
        totalMediciones: 0,
        totalPendientes: 0
      });
    } else if (rawAreaHint && (!activos[eq] || !activos[eq].area)) {
      const entry = map.get(eq);
      if (!entry.area || entry.area === CONFIG_PLANTA.areaPorDefecto) {
        entry.area = resolverAreaRealEquipo(eq, rawAreaHint, activos);
      }
    }
    return map.get(eq);
  };

  // 1. Sembrar todos los equipos de activos_criticos con su área real maestra
  Object.entries(activos).forEach(([mhKey, val]) => {
    if (!val || typeof val !== 'object') return;
    const critDirecto = String(val.criticidad || '').toUpperCase() === 'CRITICO';
    ensureEntry(mhKey, val.area || '', critDirecto);
  });

  // 2. Procesar todos los registros históricos de ciclos
  for (const r of records) {
    const eq = String(r.e || '').trim().toUpperCase();
    const item = ensureEntry(eq, r.a || '', r.c === 1);
    if (!item) continue;
    if (r.c === 1) item.critico = true;

    const recDate = r.fe || r.fp || '';
    const recSem = String(r.s || '').padStart(2, '0');
    const isMoreRecent = (recDate > item.latestRecordDate) || (recDate === item.latestRecordDate && recSem >= item.latestSem);

    if (isMoreRecent) {
      item.latestRecordDate = recDate;
      if (recSem) item.latestSem = recSem;
      if (!activos[eq] || !activos[eq].area) {
        const normRecArea = normalizarAreaPlanta(r.a, eq);
        if (normRecArea) item.area = normRecArea;
      }
      item.autoStandBy = (r.r !== 1 && esMotivoDetencion(r.m));
    }

    if (r.r === 1 && r.fe) {
      item.totalMediciones += 1;
      if (!item.lastEjecDate || r.fe >= item.lastEjecDate) {
        item.lastEjecDate = r.fe;
        item.lastEjecAct = r.ac || '';
        item.lastEjecSem = r.s || '';
        item.lastEjecOm = r.om || '';
      }
    } else if (r.r === 0) {
      item.totalPendientes += 1;
      const attemptDate = r.fp || r.fe || '';
      const motivoClean = String(r.m || '').trim();
      if (!item.lastProgDate || (attemptDate && attemptDate >= item.lastProgDate)) {
        item.lastProgDate = attemptDate;
        if (motivoClean) item.lastMotivo = motivoClean;
        if (!item.lastEjecAct) item.lastEjecAct = r.ac || '';
      }
      if (motivoClean) {
        if (!item.lastNoMedidoDate || (attemptDate && attemptDate >= item.lastNoMedidoDate)) {
          item.lastNoMedidoDate = attemptDate;
          item.lastNoMedidoMotivo = motivoClean;
        }
      } else if (attemptDate) {
        if (!item.lastPendingProgDate || attemptDate >= item.lastPendingProgDate) {
          item.lastPendingProgDate = attemptDate;
        }
      }
    }
  }

  // 3. Incorporar equipos configurados en moncon_ciclos_config_v3 (ignorando _ruf_rul)
  Object.entries(rawCfg).forEach(([mhKey, cfgVal]) => {
    if (!esCodigoMhValido(mhKey) || !cfgVal || typeof cfgVal !== 'object') return;
    const item = ensureEntry(mhKey, cfgVal.areaReal || '', Boolean(cfgVal.critico));
    if (!item) return;

    const uc = cfgVal.ultimoCiclo;
    if (uc && typeof uc === 'object' && uc.fecha) {
      if (!activos[item.equipo] && uc.area) {
        item.area = resolverAreaRealEquipo(item.equipo, uc.area, activos);
      }
      if (uc.estado === 'MEDIDO' && (!item.lastEjecDate || uc.fecha >= item.lastEjecDate)) {
        item.lastEjecDate = uc.fecha;
        item.lastEjecAct = uc.actividad || item.lastEjecAct;
        item.lastEjecSem = uc.semana || item.lastEjecSem;
        item.lastEjecOm = uc.om || item.lastEjecOm;
      } else if (uc.estado === 'NO_MEDIDO' && (!item.lastNoMedidoDate || uc.fecha >= item.lastNoMedidoDate)) {
        item.lastNoMedidoDate = uc.fecha;
        item.lastNoMedidoMotivo = String(uc.motivo || 'No medido en terreno').trim();
        item.lastMotivo = item.lastNoMedidoMotivo;
      }
    }
  });

  // 4. Incorporar equipos adicionales (p. ej. sensores Dynamox registrados)
  (Array.isArray(extraEquipments) ? extraEquipments : []).forEach((ext) => {
    if (!ext) return;
    if (typeof ext === 'string') ensureEntry(ext);
    else if (typeof ext === 'object') ensureEntry(ext.mh || ext.tagEquipo || ext.equipo, ext.area || '');
  });

  // 5. Calcular estado consolidado y estado en el ciclo actual por equipo
  const list = [];
  const mapByMh = {};
  const estadosDict = CONFIG_PLANTA.estadosCicloActual || {};
  const umbralProximo = Number(CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.umbralProximoDias) || 7;

  for (const [eq, item] of map.entries()) {
    const cfg = (rawCfg[eq] && typeof rawCfg[eq] === 'object') ? rawCfg[eq] : {};
    const areaReal = resolverAreaRealEquipo(eq, item.area || cfg.areaReal || '', activos);
    const reglasArea = obtenerReglasArea(areaReal);
    const defaultCycle = Number(reglasArea.cicloObjetivoDias) || Number(CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.cicloEstandarDias) || 30;
    const cycleDays = cfg.cycleDays ? Number(cfg.cycleDays) : defaultCycle;

    const effectiveLastDate = cfg.overrideLastDate || item.lastEjecDate || '';
    const isCritico = cfg.critico !== undefined ? Boolean(cfg.critico) : Boolean(item.critico);
    const isStandBy = cfg.standby !== undefined ? Boolean(cfg.standby) : Boolean(item.autoStandBy);
    const isSeguimiento = !isStandBy && cycleDays !== defaultCycle;

    let diasTranscurridos = null;
    let diasRestantes = null;
    let nextDateStr = '—';
    let projectedDateStr = '—';
    let projectedPms = '';
    let status = 'SIN_MEDICION';

    if (effectiveLastDate) {
      diasTranscurridos = diffDaysLocal(refIso, effectiveLastDate);
      if (diasTranscurridos !== null) {
        diasRestantes = cycleDays - diasTranscurridos;
        const lastDt = new Date(`${effectiveLastDate}T00:00:00`);
        const nextDt = new Date(lastDt);
        nextDt.setDate(nextDt.getDate() + cycleDays);
        nextDateStr = formatearFechaLocalISO(nextDt);

        const projected = new Date(nextDt);
        if (projected < refDate) {
          const deltaDays = Math.ceil((refDate - projected) / 86400000);
          const steps = Math.max(1, Math.ceil(deltaDays / cycleDays));
          projected.setDate(projected.getDate() + steps * cycleDays);
        }
        projectedDateStr = formatearFechaLocalISO(projected);
        projectedPms = obtenerInfoSemanaPms(projectedDateStr).code;
      }
    }

    if (isStandBy) {
      status = 'FUERA_DE_LINEA';
    } else if (effectiveLastDate && diasRestantes !== null) {
      if (diasRestantes < 0) status = 'VENCIDO';
      else if (diasRestantes <= umbralProximo) status = 'PROXIMO';
      else status = 'ALDIA';
    }

    // Determinación exacta del Estado en el Ciclo Actual:
    //   - NO_MEDIDO: Stand By activo o intento reciente (<= cycleDays) marcado como r=0 con motivo explícito
    //     cuya fecha sea >= última medición ejecutada.
    //   - MEDIDO_EN_CICLO: tiene medición válida dentro de su ventana de ciclo (diasRestantes >= 0) y no tiene
    //     una orden pendiente sin ejecutar posterior a esa medición.
    //   - PENDIENTE_EN_CICLO: vencido, sin medición histórica, o con orden programada pendiente posterior.
    const noMedidoDias = item.lastNoMedidoDate ? diffDaysLocal(refIso, item.lastNoMedidoDate) : null;
    const tieneNoMedidoVigente = Boolean(
      item.lastNoMedidoMotivo &&
      noMedidoDias !== null &&
      noMedidoDias <= cycleDays &&
      (!effectiveLastDate || item.lastNoMedidoDate >= effectiveLastDate)
    );

    let estadoCicloActual = 'PENDIENTE_EN_CICLO';
    let motivoCiclo = '';

    if (isStandBy || tieneNoMedidoVigente) {
      estadoCicloActual = 'NO_MEDIDO';
      motivoCiclo = tieneNoMedidoVigente
        ? item.lastNoMedidoMotivo
        : (cfg.note || item.lastMotivo || 'Stand By / Fuera de línea');
    } else if (
      effectiveLastDate &&
      diasRestantes !== null &&
      diasRestantes >= 0 &&
      (!item.lastPendingProgDate || effectiveLastDate >= item.lastPendingProgDate)
    ) {
      estadoCicloActual = 'MEDIDO_EN_CICLO';
    } else {
      estadoCicloActual = 'PENDIENTE_EN_CICLO';
    }

    const metaEstadoCiclo = estadosDict[estadoCicloActual] || {
      clave: estadoCicloActual,
      etiqueta: estadoCicloActual === 'MEDIDO_EN_CICLO' ? 'Medido en Ciclo' : (estadoCicloActual === 'NO_MEDIDO' ? 'No Medido' : 'Pendiente en Ciclo'),
      corta: estadoCicloActual === 'MEDIDO_EN_CICLO' ? 'Medido' : (estadoCicloActual === 'NO_MEDIDO' ? 'No Medido' : 'Pendiente'),
      css: estadoCicloActual === 'MEDIDO_EN_CICLO' ? 'mp-chip mp-chip--ok' : (estadoCicloActual === 'NO_MEDIDO' ? 'mp-chip mp-chip--neutral' : 'mp-chip mp-chip--warn'),
      icono: estadoCicloActual === 'MEDIDO_EN_CICLO' ? 'fa-circle-check' : (estadoCicloActual === 'NO_MEDIDO' ? 'fa-ban' : 'fa-clock'),
      orden: 0
    };

    const consolidated = {
      ...item,
      area: areaReal,
      reglasArea,
      critico: isCritico,
      isStandBy,
      cycleDays,
      defaultCycleDays: defaultCycle,
      isSeguimiento,
      effectiveLastDate,
      diasTranscurridos,
      diasRestantes,
      nextDateStr,
      projectedDateStr: isStandBy ? '—' : projectedDateStr,
      projectedPms: isStandBy ? '' : projectedPms,
      status,
      estadoCicloActual,
      metaEstadoCiclo,
      motivoCiclo,
      note: cfg.note || '',
      ultimoCiclo: cfg.ultimoCiclo || null
    };

    list.push(consolidated);
    mapByMh[eq] = consolidated;
  }

  const areasResumen = calcularAvanceCiclosPorArea(list, activos);

  return {
    list,
    mapByMh,
    areasResumen,
    catalogoAreas: obtenerCatalogoAreas(activos, list.map((x) => x.area))
  };
}

/**
 * Calcula en tiempo real el porcentaje de cumplimiento y desglose del ciclo
 * vigente para cada área real de la planta.
 */
export function calcularAvanceCiclosPorArea(consolidatedList = [], activosRaw = null) {
  const catalog = obtenerCatalogoAreas(activosRaw, consolidatedList.map((x) => x.area));
  const byArea = new Map();

  catalog.forEach((cat) => {
    byArea.set(cat.codigo, {
      area: cat.codigo,
      etiqueta: cat.etiqueta || cat.codigo,
      proceso: cat.proceso,
      reglas: cat.reglas,
      total: 0,
      enActivosCriticos: cat.totalActivosCriticos || 0,
      medidos: 0,
      pendientes: 0,
      noMedidos: 0,
      vencidos: 0,
      proximos: 0,
      pctCumplimiento: 0,
      pctCoberturaGestionada: 0
    });
  });

  consolidatedList.forEach((item) => {
    const areaKey = item.area || CONFIG_PLANTA.areaPorDefecto || 'PLANTA';
    if (!byArea.has(areaKey)) {
      const reglas = obtenerReglasArea(areaKey);
      byArea.set(areaKey, {
        area: areaKey,
        etiqueta: areaKey,
        proceso: reglas.proceso,
        reglas,
        total: 0,
        enActivosCriticos: 0,
        medidos: 0,
        pendientes: 0,
        noMedidos: 0,
        vencidos: 0,
        proximos: 0,
        pctCumplimiento: 0,
        pctCoberturaGestionada: 0
      });
    }
    const row = byArea.get(areaKey);
    row.total += 1;
    if (item.estadoCicloActual === 'MEDIDO_EN_CICLO') row.medidos += 1;
    else if (item.estadoCicloActual === 'NO_MEDIDO') row.noMedidos += 1;
    else row.pendientes += 1;

    if (item.status === 'VENCIDO') row.vencidos += 1;
    else if (item.status === 'PROXIMO') row.proximos += 1;
  });

  return Array.from(byArea.values())
    .filter((r) => r.total > 0 || r.enActivosCriticos > 0)
    .map((r) => {
      const pctCumplimiento = r.total > 0 ? Math.round((r.medidos / r.total) * 100) : 0;
      const pctCoberturaGestionada = r.total > 0 ? Math.round(((r.medidos + r.noMedidos) / r.total) * 100) : 0;
      return {
        ...r,
        pctCumplimiento,
        pctCoberturaGestionada
      };
    });
}

/**
 * Genera el HTML estandarizado de la insignia de estado en el ciclo actual
 * (`Pendiente en Ciclo`, `Medido en Ciclo`, `No Medido`).
 */
export function renderizarInsigniaCiclo(infoCiclo, { compact = false } = {}) {
  const estado = (infoCiclo && infoCiclo.estadoCicloActual) || 'PENDIENTE_EN_CICLO';
  const estadosDict = CONFIG_PLANTA.estadosCicloActual || {};
  const meta = (infoCiclo && infoCiclo.metaEstadoCiclo) || estadosDict[estado] || {
    etiqueta: 'Pendiente en Ciclo',
    corta: 'Pendiente',
    css: 'mp-chip mp-chip--warn',
    icono: 'fa-clock'
  };

  let tooltip = meta.etiqueta;
  if (infoCiclo) {
    if (estado === 'MEDIDO_EN_CICLO' && infoCiclo.effectiveLastDate) {
      tooltip = `Medido en Ciclo · Últ. ejec: ${formatearFechaNegocio(infoCiclo.effectiveLastDate)} (${infoCiclo.diasRestantes >= 0 ? `+${infoCiclo.diasRestantes}d restantes` : `${infoCiclo.diasRestantes}d`})`;
    } else if (estado === 'NO_MEDIDO') {
      tooltip = `No Medido en Ciclo · Motivo: ${infoCiclo.motivoCiclo || 'Justificado en terreno'}`;
    } else if (infoCiclo.effectiveLastDate) {
      tooltip = `Pendiente en Ciclo · Últ. ejec: ${formatearFechaNegocio(infoCiclo.effectiveLastDate)} (${infoCiclo.diasRestantes}d)`;
    } else {
      tooltip = 'Pendiente en Ciclo · Sin ejecución registrada en el ciclo actual';
    }
  }

  const label = compact ? meta.corta : meta.etiqueta;
  return `<span class="${escapeHtml(meta.css)}" title="${escapeHtml(tooltip)}"><i class="fa-solid ${escapeHtml(meta.icono)} text-[9px]"></i><span>${escapeHtml(label)}</span></span>`;
}

/**
 * Inserta o actualiza un registro dentro del arreglo de `moncon_ciclos_records_v3`
 * haciendo MERGE inteligente por `semana + MH + OM/origen` sin perder historial,
 * y unificando el nombre de `area` real del equipo.
 */
function fusionarRegistroEnHistorialCiclos(recordsList, nuevoRec) {
  const cleanList = normalizarListaRecords(recordsList);
  const eqTarget = nuevoRec.e;
  const semTarget = nuevoRec.s;
  const omTarget = String(nuevoRec.om || '').trim().toUpperCase();

  let updated = false;
  const next = cleanList.map((r) => {
    const eq = String(r.e || '').trim().toUpperCase();
    // Si el equipo coincide, sincronizamos también su área histórica con el área real
    const baseRec = eq === eqTarget ? { ...r, a: nuevoRec.a } : r;

    if (
      !updated &&
      eq === eqTarget &&
      String(r.s || '').padStart(2, '0') === semTarget &&
      String(r.om || '').trim().toUpperCase() === omTarget
    ) {
      updated = true;
      return {
        ...baseRec,
        ...nuevoRec
      };
    }
    return baseRec;
  });

  if (!updated) {
    next.push(nuevoRec);
  }
  return next;
}

/**
 * Cruza automáticamente una medición o reporte de "No Medido" desde terreno
 * (`informes-om.html` o `sensores-dynamox.html`) hacia el ciclo vigente del
 * área real en `ciclos.html`.
 */
export async function sincronizarEventoCicloPorArea({
  mh,
  area = '',
  fecha = '',
  realizado = true,
  motivo = '',
  om = '',
  actividad = '',
  fuente = 'terreno',
  critico = undefined,
  activosMap = null
} = {}) {
  const eq = String(mh || '').trim().toUpperCase();
  if (!esCodigoMhValido(eq)) {
    return { synced: false, reason: 'codigo_no_mh' };
  }

  // 1. Resolver área real validada contra activos_criticos/{MH}
  let activosLookup = activosMap;
  if (!activosLookup || !activosLookup[eq]) {
    try {
      const snapAsset = await get(ref(db, `${PATH_ACTIVOS_CRITICOS}/${eq}`));
      if (snapAsset.exists()) {
        activosLookup = { ...(activosLookup || {}), [eq]: snapAsset.val() };
      }
    } catch (e) {
      // Continuar con respaldo de catálogo si falla lectura puntual
    }
  }

  const areaReal = resolverAreaRealEquipo(eq, area, activosLookup);
  const reglasArea = obtenerReglasArea(areaReal);
  const fechaIso = /^\d{4}-\d{2}-\d{2}$/.test(String(fecha || '').trim()) ? String(fecha).trim() : hoyLocalISO();
  const pmsInfo = obtenerInfoSemanaPms(fechaIso);
  const omClean = String(om || fuente.toUpperCase()).trim().toUpperCase();
  const actClean = String(actividad || reglasArea.actividadCicloDefault || 'MONCON MEDICIÓN TERRENO').trim();
  const motivoClean = String(motivo || '').trim();

  // 2. Actualizar configuración individual del equipo en moncon_ciclos_config_v3/{MH}
  //    sin tocar otros equipos ni claves internas (_ruf_rul).
  let prevCfg = {};
  try {
    const cfgSnap = await get(ref(db, `${PATH_CICLOS_CONFIG}/${eq}`));
    if (cfgSnap.exists() && typeof cfgSnap.val() === 'object') {
      prevCfg = cfgSnap.val();
    }
  } catch (e) {}

  const nextCfg = {
    ...prevCfg,
    cycleDays: Number(prevCfg.cycleDays) || Number(reglasArea.cicloObjetivoDias) || 30,
    areaReal,
    ultimoCiclo: {
      estado: realizado ? 'MEDIDO' : 'NO_MEDIDO',
      fecha: fechaIso,
      semana: pmsInfo.week,
      pms: pmsInfo.code,
      area: areaReal,
      om: omClean,
      actividad: actClean,
      motivo: realizado ? motivoClean : (motivoClean || 'No medido en terreno'),
      fuente,
      updatedAt: Date.now()
    }
  };

  if (critico !== undefined) {
    nextCfg.critico = Boolean(critico);
  }

  if (realizado) {
    nextCfg.standby = false;
    delete nextCfg.overrideLastDate;
  } else {
    nextCfg.standby = esMotivoDetencion(motivoClean);
    if (motivoClean) nextCfg.note = motivoClean;
  }

  await set(ref(db, `${PATH_CICLOS_CONFIG}/${eq}`), nextCfg);

  // 3. Si moncon_ciclos_records_v3 ya está inicializado en RTDB, fusionar fila
  //    del ciclo semanal para reflejar inmediatamente el avance en ciclos.html
  const recSnap = await get(ref(db, PATH_CICLOS_RECORDS));
  if (recSnap.exists()) {
    const currentRecords = recSnap.val();
    const nuevoRec = {
      s: pmsInfo.week,
      fp: fechaIso,
      a: areaReal,
      e: eq,
      om: omClean,
      ac: actClean,
      t: 'D',
      tp: fuente === 'informes-om' ? 'Programada' : 'Seguimiento',
      r: realizado ? 1 : 0,
      fe: realizado ? fechaIso : '',
      m: realizado ? motivoClean : (motivoClean || 'No medido en terreno'),
      c: nextCfg.critico ? 1 : 0,
      origen: fuente
    };
    const merged = fusionarRegistroEnHistorialCiclos(currentRecords, nuevoRec);
    await set(ref(db, PATH_CICLOS_RECORDS), merged);
  }

  // 4. Sincronizar el área canónica en activos_criticos/{MH} si existía con alias antiguo
  if (activosLookup && activosLookup[eq] && activosLookup[eq].area !== areaReal) {
    try {
      await update(ref(db, `${PATH_ACTIVOS_CRITICOS}/${eq}`), {
        area: areaReal,
        updatedAt: Date.now()
      });
    } catch (e) {}
  }

  return {
    synced: true,
    mh: eq,
    area: areaReal,
    estadoCiclo: realizado ? 'MEDIDO_EN_CICLO' : 'NO_MEDIDO',
    semana: pmsInfo.week,
    pms: pmsInfo.code
  };
}

/**
 * Cruza en lote un conjunto de lecturas/sincronizaciones de sensores Dynamox
 * hacia los ciclos vigentes por área en una sola operación atómica.
 */
export async function sincronizarLoteDynamoxConCiclos(sensorPayloads = [], activosMap = null) {
  const items = Array.isArray(sensorPayloads) ? sensorPayloads : [];
  const byMh = new Map();

  items.forEach((p) => {
    if (!p || typeof p !== 'object') return;
    const eq = String(p.tagEquipo || p.mh || '').trim().toUpperCase();
    if (!esCodigoMhValido(eq)) return;
    if (!byMh.has(eq)) byMh.set(eq, []);
    byMh.get(eq).push(p);
  });

  if (byMh.size === 0) return { syncedCount: 0, areas: [] };

  let activosLookup = activosMap;
  if (!activosLookup || Object.keys(activosLookup).length === 0) {
    try {
      const snap = await get(ref(db, PATH_ACTIVOS_CRITICOS));
      activosLookup = snap.val() || {};
    } catch (e) {
      activosLookup = {};
    }
  }

  let currentConfig = {};
  try {
    const snapCfg = await get(ref(db, PATH_CICLOS_CONFIG));
    currentConfig = snapCfg.val() || {};
  } catch (e) {}

  let recordsExist = false;
  let workingRecords = [];
  try {
    const snapRec = await get(ref(db, PATH_CICLOS_RECORDS));
    if (snapRec.exists()) {
      recordsExist = true;
      workingRecords = normalizarListaRecords(snapRec.val());
    }
  } catch (e) {}

  const today = hoyLocalISO();
  const cfgPatch = {};
  const touchedAreas = new Set();
  let syncedCount = 0;

  for (const [eq, sensors] of byMh.entries()) {
    const sampleArea = sensors[0].area || '';
    const areaReal = resolverAreaRealEquipo(eq, sampleArea, activosLookup);
    const reglasArea = obtenerReglasArea(areaReal);
    const prevCfg = (currentConfig[eq] && typeof currentConfig[eq] === 'object') ? currentConfig[eq] : {};
    const cycleDays = Number(prevCfg.cycleDays) || Number(reglasArea.cicloObjetivoDias) || 30;

    const activeSensors = sensors.filter((s) => String(s.estadoConexion || '').toUpperCase() !== 'FUERA_DE_SERVICIO');
    let latestDate = '';
    let latestSensorInfo = null;

    activeSensors.forEach((s) => {
      const dt = String(s.fechaUltimaDescarga || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(dt) && (!latestDate || dt >= latestDate)) {
        latestDate = dt;
        latestSensorInfo = s;
      }
    });

    const elapsed = latestDate ? diffDaysLocal(today, latestDate) : null;

    if (latestDate && elapsed !== null && elapsed <= cycleDays) {
      const pmsInfo = obtenerInfoSemanaPms(latestDate);
      const actText = `LECTURA DYNAMOX (${latestSensorInfo.idSensor || 'SENSOR'}${latestSensorInfo.puntoMedicion ? ` · ${latestSensorInfo.puntoMedicion}` : ''})`;
      const nextEqCfg = {
        ...prevCfg,
        cycleDays,
        areaReal,
        standby: false,
        ultimoCiclo: {
          estado: 'MEDIDO',
          fecha: latestDate,
          semana: pmsInfo.week,
          pms: pmsInfo.code,
          area: areaReal,
          om: 'DYNAMOX',
          actividad: actText,
          motivo: '',
          fuente: 'dynamox',
          updatedAt: Date.now()
        }
      };
      delete nextEqCfg.overrideLastDate;
      cfgPatch[eq] = nextEqCfg;

      if (recordsExist) {
        workingRecords = fusionarRegistroEnHistorialCiclos(workingRecords, {
          s: pmsInfo.week,
          fp: latestDate,
          a: areaReal,
          e: eq,
          om: 'DYNAMOX',
          ac: actText,
          t: 'D',
          tp: 'Seguimiento',
          r: 1,
          fe: latestDate,
          m: '',
          c: nextEqCfg.critico ? 1 : 0,
          origen: 'dynamox'
        });
      }
      touchedAreas.add(areaReal);
      syncedCount += 1;
    } else if (activeSensors.length === 0 && sensors.length > 0) {
      // Todos los sensores reportados para este MH están Fuera de Servicio -> No Medido con motivo explícito
      const pmsInfo = obtenerInfoSemanaPms(today);
      const motivoFs = String(sensors[0].observaciones || 'Sensor Dynamox fuera de servicio').trim();
      cfgPatch[eq] = {
        ...prevCfg,
        cycleDays,
        areaReal,
        standby: esMotivoDetencion(motivoFs),
        note: motivoFs,
        ultimoCiclo: {
          estado: 'NO_MEDIDO',
          fecha: today,
          semana: pmsInfo.week,
          pms: pmsInfo.code,
          area: areaReal,
          om: 'DYNAMOX',
          actividad: 'CONTROL SENSORES DYNAMOX',
          motivo: motivoFs,
          fuente: 'dynamox',
          updatedAt: Date.now()
        }
      };
      if (recordsExist) {
        workingRecords = fusionarRegistroEnHistorialCiclos(workingRecords, {
          s: pmsInfo.week,
          fp: today,
          a: areaReal,
          e: eq,
          om: 'DYNAMOX',
          ac: 'CONTROL SENSORES DYNAMOX',
          t: 'D',
          tp: 'Seguimiento',
          r: 0,
          fe: '',
          m: motivoFs,
          c: prevCfg.critico ? 1 : 0,
          origen: 'dynamox'
        });
      }
      touchedAreas.add(areaReal);
      syncedCount += 1;
    }
  }

  if (Object.keys(cfgPatch).length > 0) {
    await update(ref(db, PATH_CICLOS_CONFIG), cfgPatch);
    if (recordsExist) {
      await set(ref(db, PATH_CICLOS_RECORDS), workingRecords);
    }
  }

  return {
    syncedCount,
    areas: Array.from(touchedAreas)
  };
}
