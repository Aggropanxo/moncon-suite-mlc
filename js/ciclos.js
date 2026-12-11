// ============================================================================
// CONTROL DE CICLOS MONCON — MÓDULO SINCRONIZADO EN TIEMPO REAL
// ----------------------------------------------------------------------------
// Fuente centralizada de ciclos por equipo MH y cumplimiento por Área Real:
//   - Lee y actualiza en tiempo real:
//       * activos_criticos/{MH}           (fuente maestra de áreas reales)
//       * moncon_ciclos_records_v3        (historial semanal de mediciones)
//       * moncon_ciclos_config_v3/{MH}    (seguimientos, standby y último ciclo)
//       * historial_informes              (cruce en vivo con Informes OM)
//       * moncon_sensores_dynamox_v1      (cruce en vivo con Sensores Dynamox)
//       * moncon_control_sap_v1           (cruce informativo con órdenes SAP)
//   - Preserva siempre claves internas de moncon_ciclos_config_v3 (ej. _ruf_rul)
//     y metadatos de Hallazgos (findingId, findingSince, findingCount).
//   - Publica presencia de edición multiusuario vía MonconUI.marcarEdicion().
// ============================================================================

import { db, ref, onValue, set, update } from './firebase-config.js';
import {
  CONFIG_PLANTA,
  normalizarAreaPlanta,
  resolverAreaRealEquipo,
  obtenerReglasArea,
  obtenerCatalogoAreas
} from './config-planta.js?v=2026-12-09l';
import {
  construirIndiceCiclosPorEquipo,
  renderizarInsigniaCiclo,
  sincronizarEventoCicloPorArea,
  PATH_ACTIVOS_CRITICOS,
  PATH_CICLOS_RECORDS,
  PATH_CICLOS_CONFIG,
  esMotivoDetencion
} from './ciclos-sync.js?v=2026-12-06g';
import { generateCorporatePdf } from './pdf-report.js?v=2026-12-11a';
import { ensureXLSX } from './vendor-loader.js?v=2026-12-10g';

const COL = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones) || {};
const NODE_RECORDS = PATH_CICLOS_RECORDS;
const NODE_CONFIG = PATH_CICLOS_CONFIG;
const NODE_ACTIVOS = PATH_ACTIVOS_CRITICOS;
const NODE_HISTORIAL_OM = COL.historialInformes || 'historial_informes';
const NODE_DYNAMOX = COL.sensoresDynamox || 'moncon_sensores_dynamox_v1';
const NODE_CONTROL_SAP = COL.controlSap || 'moncon_control_sap_v1';

const MH_REGEX = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.reglaMh && CONFIG_PLANTA.firebase.reglaMh.expresion) || /^MH\d{3,6}[A-Z]?$/;
const DEFAULT_CYCLE_FALLBACK = Number(CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.cicloEstandarDias) || 30;
const CYCLE_MIN = Number(CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.rangoCicloDias && CONFIG_PLANTA.operativo.rangoCicloDias.min) || 1;
const CYCLE_MAX = Number(CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.rangoCicloDias && CONFIG_PLANTA.operativo.rangoCicloDias.max) || 365;

// ============================================================================
// UTILIDADES DE NOTIFICACIÓN, FECHA, SEMANA PMS Y VALIDACIÓN MH
// ============================================================================

function notifyUser(message, explicitType = '') {
  const text = String(message == null ? '' : message);
  const type = explicitType || (/error|no se pudo|solo se|debe|ingresa|pega |formato|por favor|solo lectura/i.test(text) ? 'error' : 'success');
  if (window.MonconUI && typeof window.MonconUI.toast === 'function') {
    window.MonconUI.toast(text, { type });
  } else {
    console.log(`[${type}] ${text}`);
  }
}

function canEdit() {
  const role = String((window.MonconAuth && window.MonconAuth.role) || '').toLowerCase();
  return role === 'administrador' || role === 'analista';
}

function formatDateLocal(dt) {
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function todayISO() {
  return formatDateLocal(new Date());
}

function formatDateDisplay(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return dateStr || '—';
  const [y, m, d] = dateStr.split('-');
  return `${d}-${m}-${y.slice(-2)}`;
}

// Semana PMS de lunes a domingo (ISO-8601): lunes 07-12-2026 = primer día de PMS50-2026.
function pmsWeekInfo(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const year = d.getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const week = Math.ceil((((d.getTime() - yearStart) / 86400000) + 1) / 7);
  return { week: String(week).padStart(2, '0'), year };
}

function currentPmsWeek(date = new Date()) {
  return pmsWeekInfo(date).week;
}

function pmsCodeForDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return '';
  const dt = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(dt.getTime())) return '';
  const info = pmsWeekInfo(dt);
  const pref = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.pms) || 'PMS';
  return `${pref}${info.week}-${info.year}`;
}

function updatePmsBadge() {
  const badge = document.getElementById('pmsBadge');
  const refInput = document.getElementById('refDateInput');
  const refStr = (refInput && refInput.value) || todayISO();
  const refDate = new Date(refStr + 'T00:00:00');
  const info = pmsWeekInfo(refDate);
  const pref = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.pms) || 'PMS';
  if (badge) badge.textContent = `Consolidado ${pref}${info.week}-${info.year}`;

  // Poblar selector de Proyección PMS (por defecto próxima semana = +7 días, ej. PMS51-2026)
  const nextDate = new Date(refDate.getTime() + 7 * 86400000);
  const nextInfo = pmsWeekInfo(nextDate);
  const tabLbl = document.getElementById('tabProyeccionLabel');
  if (tabLbl) tabLbl.textContent = `${pref}${nextInfo.week}`;

  const sel = document.getElementById('proyeccionWeekSelect');
  if (sel) {
    const prev = sel.value;
    const opts = [];
    for (let offset = 0; offset <= 4; offset++) {
      const dt = new Date(refDate.getTime() + offset * 7 * 86400000);
      const wi = pmsWeekInfo(dt);
      const code = `${pref}${wi.week}-${wi.year}`;
      const tag = offset === 0 ? ' (Actual)' : offset === 1 ? ' (Próxima)' : '';
      opts.push(`<option value="${code}">${code}${tag}</option>`);
    }
    sel.innerHTML = opts.join('');
    if (prev && Array.from(sel.options).some((o) => o.value === prev)) {
      sel.value = prev;
    } else {
      sel.value = `${pref}${nextInfo.week}-${nextInfo.year}`;
    }
  }
}

function isValidMhCode(code) {
  return MH_REGEX.test(String(code || '').trim().toUpperCase());
}

function isMhRecord(r) {
  return !!r && isValidMhCode(r.e);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsArg(value) {
  return escapeHtml(JSON.stringify(String(value == null ? '' : value)));
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

// ============================================================================
// HISTORIAL SEMILLA BASE (RESPALDO INICIAL SI RTDB ESTÁ VACÍO)
// ============================================================================

const SEED_RECORDS = [{"s":"49","fp":"2026-11-30","a":"AR61","e":"MH3121","om":"31697541","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo se encuentra con pila llena, no es posible el arranque","c":0},{"s":"49","fp":"2026-11-30","a":"AR82","e":"MH3471","om":"31725905","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-30","m":"","c":0},{"s":"49","fp":"2026-11-30","a":"AR82","e":"MH3479","om":"31725913","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-30","m":"","c":0},{"s":"49","fp":"2026-11-30","a":"AR53","e":"MH2716","om":"31727642","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-30","m":"","c":0},{"s":"49","fp":"2026-11-30","a":"AR53","e":"MH2717","om":"31727643","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-30","m":"","c":0},{"s":"49","fp":"2026-11-30","a":"AR61","e":"MH27100A","om":"31662428","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo detenido por necesidad operacional se utiliza 27101","c":0},{"s":"49","fp":"2026-11-30","a":"AR61","e":"MH27100B","om":"31662429","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-30","m":"","c":0},{"s":"49","fp":"2026-11-30","a":"AR53","e":"MH3410","om":"31678299","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-30","m":"","c":0},{"s":"49","fp":"2026-11-30","a":"AR53","e":"MH3403","om":"31698367","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-30","m":"","c":0},{"s":"49","fp":"2026-11-30","a":"AR61","e":"MH2793","om":"11070657","ac":"Medición de termografía y vibraciones por seguimiento a equipo.","t":"D","tp":"Programada","r":1,"fe":"2026-11-30","m":"","c":0},{"s":"49","fp":"2026-12-01","a":"AR52","e":"MH2709","om":"31727641","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-12-01","m":"","c":0},{"s":"49","fp":"2026-12-01","a":"AR53","e":"MH3411","om":"31731682","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Plantas detenidas por corte de correa MH2702","c":0},{"s":"49","fp":"2026-12-01","a":"AR53","e":"MH3412","om":"31731686","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Plantas detenidas por corte de correa MH2702","c":0},{"s":"49","fp":"2026-12-01","a":"AR53","e":"MH3421","om":"31731729","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Plantas detenidas por corte de correa MH2702","c":0},{"s":"49","fp":"2026-12-01","a":"AR53","e":"MH3422","om":"31731735","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Plantas detenidas por corte de correa MH2702","c":0},{"s":"49","fp":"2026-12-01","a":"AR53","e":"MH3423","om":"31731741","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Plantas detenidas por corte de correa MH2702","c":0},{"s":"49","fp":"2026-12-01","a":"AR84","e":"MH3020","om":"11070658","ac":"Medición de vibracion y termografia por","t":"D","tp":"Programada","r":1,"fe":"2026-12-01","m":"","c":0},{"s":"49","fp":"2026-12-02","a":"AR82","e":"MH3321","om":"11070663","ac":"Aplicación de tintas penetrantes sector base l/motriz de excitatriz (END).","t":"D","tp":"Programada","r":1,"fe":"2026-12-02","m":"","c":0},{"s":"49","fp":"2026-12-02","a":"AR82","e":"MH3322","om":"11070664","ac":"Aplicación de tintas penetrantes sector base l/motriz de excitatriz (END).","t":"D","tp":"Programada","r":1,"fe":"2026-12-02","m":"","c":0},{"s":"49","fp":"2026-12-02","a":"AR82","e":"MH3323","om":"11070665","ac":"Aplicación de tintas penetrantes sector base l/motriz de excitatriz (END).","t":"D","tp":"Programada","r":1,"fe":"2026-12-02","m":"","c":0},{"s":"49","fp":"2026-12-02","a":"AR82","e":"MH3324","om":"11069963","ac":"Aplicación de tintas penetrantes sector base l/motriz de excitatriz (END).","t":"D","tp":"Programada","r":1,"fe":"2026-12-02","m":"","c":0},{"s":"49","fp":"2026-12-03","a":"AR54","e":"MH3003","om":"11070650","ac":"Medición de vibracion y termografia, seguimiento a equipo.","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"49","fp":"2026-12-03","a":"AR52","e":"MH2713","om":"11070666","ac":"Medición de vibracion y termografia, seguimiento a equipo.","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"49","fp":"2026-12-03","a":"AR54","e":"MH2728","om":"11070667","ac":"Medición de vibracion y termografia, seguimiento a equipo.","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"49","fp":"2026-12-03","a":"AR61","e":"MH3280","om":"11070668","ac":"Medición de vibracion y termografia, seguimiento a equipo.","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"49","fp":"2026-12-03","a":"AR54","e":"MH2726","om":"11070669","ac":"Medición de vibracion y termografia, seguimiento a equipo.","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"49","fp":"2026-12-03","a":"AR54","e":"MH2724","om":"11070670","ac":"Medición de vibracion y termografia, seguimiento a equipo.","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"49","fp":"2026-12-03","a":"AR54","e":"MH27155","om":"11070671","ac":"Medición de vibracion y termografia, seguimiento a equipo.","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"48","fp":"2026-11-23","a":"AR82","e":"MH2421","om":"31695671","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.2° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-11-23","m":"","c":0},{"s":"48","fp":"2026-11-23","a":"AR82","e":"MH27203","om":"31727644","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-23","m":"","c":0},{"s":"48","fp":"2026-11-23","a":"AR82","e":"MH27206","om":"31727645","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-23","m":"","c":0},{"s":"48","fp":"2026-11-23","a":"AR82","e":"MH27207","om":"31727646","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-23","m":"","c":0},{"s":"48","fp":"2026-11-23","a":"AR82","e":"MH27210","om":"31727647","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-23","m":"","c":0},{"s":"48","fp":"2026-11-23","a":"AR54","e":"MH27153","om":"31729953","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-24","m":"","c":0},{"s":"48","fp":"2026-11-24","a":"AR61","e":"MH3443","om":"31727623","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-24","m":"","c":0},{"s":"48","fp":"2026-11-24","a":"AR61","e":"MH3442","om":"31727624","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-24","m":"","c":0},{"s":"48","fp":"2026-11-24","a":"AR61","e":"MH3444","om":"31727625","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-24","m":"","c":0},{"s":"48","fp":"2026-11-24","a":"AR61","e":"MH3445","om":"31727626","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-24","m":"","c":0},{"s":"48","fp":"2026-11-24","a":"AR61","e":"MH3446","om":"31727627","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-26","m":"","c":0},{"s":"48","fp":"2026-11-24","a":"AR61","e":"MH3447","om":"31727628","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-25","m":"","c":0},{"s":"48","fp":"2026-11-25","a":"AR84","e":"MH27306","om":"11070118","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-25","m":"","c":0},{"s":"48","fp":"2026-11-25","a":"AR61","e":"MH3448","om":"31727629","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-25","m":"","c":0},{"s":"48","fp":"2026-11-25","a":"AR61","e":"MH3449","om":"31727630","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-25","m":"","c":0},{"s":"48","fp":"2026-11-25","a":"AR61","e":"MH3450","om":"31727631","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S, componentes desarmados","c":0},{"s":"48","fp":"2026-11-25","a":"AR61","e":"MH3451","om":"31727632","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S, componentes desarmados","c":0},{"s":"48","fp":"2026-11-26","a":"AR54","e":"MH27138","om":"31729973","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de linea, segun infomacion entregada por COP","c":0},{"s":"48","fp":"2026-11-26","a":"AR54","e":"MH27136","om":"31729977","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-26","m":"","c":0},{"s":"48","fp":"2026-11-26","a":"AR54","e":"MH27144","om":"31729978","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-26","m":"","c":0},{"s":"48","fp":"2026-11-26","a":"AR54","e":"MH27143","om":"31729979","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-26","m":"","c":0},{"s":"48","fp":"2026-11-27","a":"AR54","e":"MH27155","om":"11070122","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF","t":"D","tp":"Programada","r":1,"fe":"2026-11-27","m":"","c":0},{"s":"48","fp":"2026-11-27","a":"AR50","e":"MH2702","om":"20259214","ac":"Evaluar polea de cola MH2702","t":"D","tp":"Emergente","r":1,"fe":"2026-11-27","m":"","c":1},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3471","om":"31725905","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Depende del 3479 para su operacion (Pedir a COP)","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3472","om":"31725906","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-16","m":"","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3473","om":"31725907","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-16","m":"","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3474","om":"31725908","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-16","m":"","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3475","om":"31725909","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-16","m":"","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3476","om":"31725910","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-16","m":"","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3477","om":"31725911","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-16","m":"","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3478","om":"31725912","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-16","m":"","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3479","om":"31725913","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio","c":0},{"s":"47","fp":"2026-11-16","a":"AR82","e":"MH3480","om":"31725914","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-16","m":"","c":0},{"s":"47","fp":"2026-11-17","a":"AR61","e":"MH27100","om":"31705373","ac":"MANT.PRED.MON ULTRASONID.POLEAS ED_ 336D","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"47","fp":"2026-11-17","a":"AR61","e":"MH27101","om":"31705379","ac":"MANT.PRED.MON ULTRASONID.POLEAS ED_ 336D","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"47","fp":"2026-11-17","a":"AR61","e":"MH3120","om":"31726515","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-17","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR82","e":"MH3481","om":"31725915","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR82","e":"MH3482","om":"31725916","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR82","e":"MH3483","om":"31725917","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR82","e":"MH3484","om":"31725918","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR82","e":"MH3485","om":"31725919","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR82","e":"MH3486","om":"31725920","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR84","e":"MH27501","om":"11069566","ac":"Medicion de vibración y termografía a MH27501","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR84","e":"MH27502","om":"11069567","ac":"Medicion de vibración y termografía a MH27502","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR84","e":"MH27504","om":"11069568","ac":"Medicion de vibración y termografía a MH27504","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-18","a":"AR84","e":"MH27505","om":"11069569","ac":"Medicion de vibración y termografía a MH27505","t":"D","tp":"Programada","r":1,"fe":"2026-11-18","m":"","c":0},{"s":"47","fp":"2026-11-19","a":"AR52","e":"MH3103","om":"31679537","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-19","m":"","c":0},{"s":"47","fp":"2026-11-19","a":"AR51","e":"MH2401","om":"31695617","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.1° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-11-17","m":"","c":1},{"s":"47","fp":"2026-11-19","a":"AR51","e":"MH2701","om":"31695737","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-17","m":"","c":1},{"s":"47","fp":"2026-11-19","a":"AR54","e":"MH2730","om":"31726523","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-19","m":"","c":0},{"s":"47","fp":"2026-11-19","a":"AR54","e":"MH2727","om":"11069565","ac":"Medicion de vibración y termografía a MH2727","t":"D","tp":"Programada","r":1,"fe":"2026-11-19","m":"","c":0},{"s":"47","fp":"2026-11-19","a":"AR54","e":"MH3003","om":"11069570","ac":"Medicion de vibración y termografía a MH3003","t":"D","tp":"Programada","r":1,"fe":"2026-11-19","m":"","c":0},{"s":"46","fp":"2026-11-09","a":"AR54","e":"MH27153","om":"20256756","ac":"Medicion de vib y temp MH27153","t":"D","tp":"Emergente","r":0,"fe":"","m":"area no disponible","c":0},{"s":"46","fp":"2026-11-09","a":"AR54","e":"MH27155","om":"20256755","ac":"Medicion de vib y temp MH27155","t":"D","tp":"Emergente","r":0,"fe":"","m":"area no disponible","c":0},{"s":"46","fp":"2026-11-09","a":"AR54","e":"MH2730","om":"20256754","ac":"Medicion de vib y temp MH2730","t":"D","tp":"Emergente","r":0,"fe":"","m":"area no disponible","c":0},{"s":"46","fp":"2026-11-09","a":"AR84","e":"MH27501","om":"20256753","ac":"Medicion de vib y temp MH27501","t":"D","tp":"Emergente","r":1,"fe":"","m":"","c":0},{"s":"46","fp":"2026-11-09","a":"AR54","e":"MH3003","om":"20256752","ac":"Medicion de vib y temp MH3003","t":"D","tp":"Emergente","r":0,"fe":"","m":"area no disponible","c":0},{"s":"46","fp":"2026-11-09","a":"AR54","e":"MH2724","om":"","ac":"Medicion de vib y temp polea de cola MH2724","t":"D","tp":"Emergente","r":0,"fe":"","m":"area no disponible","c":0},{"s":"45","fp":"2026-11-02","a":"AR52","e":"MH2501","om":"31695689","ac":"MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR52","e":"MH2708","om":"31695865","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR52","e":"MH2710","om":"31695909","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR52","e":"MH2712","om":"31695958","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR52","e":"MH2713","om":"31696024","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR52","e":"MH2714","om":"31696096","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR54","e":"MH27141","om":"31696044","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR54","e":"MH2727","om":"31696767","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR54","e":"MH2728","om":"31696797","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-02","a":"AR54","e":"MH2729","om":"31696827","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-02","m":"","c":0},{"s":"45","fp":"2026-11-03","a":"AR61","e":"MH27100","om":"31695900","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-03","m":"","c":0},{"s":"45","fp":"2026-11-03","a":"AR61","e":"MH2798","om":"31697431","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-03","m":"","c":0},{"s":"45","fp":"2026-11-03","a":"AR52","e":"AR52","om":"11066825","ac":"Inspeccion visual a equipos AR52","t":"D","tp":"Programada","r":1,"fe":"2026-11-03","m":"","c":0},{"s":"45","fp":"2026-11-03","a":"AR82","e":"AR82","om":"11066826","ac":"Inspeccion visual a equipos AR82","t":"D","tp":"Programada","r":1,"fe":"2026-11-03","m":"","c":0},{"s":"45","fp":"2026-11-04","a":"AR52","e":"MH2720","om":"31696456","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":0},{"s":"45","fp":"2026-11-04","a":"AR52","e":"MH2721","om":"31696579","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":0},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH27401","om":"31697099","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":1},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH27402","om":"31697117","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":1},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH27403","om":"31697137","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":1},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH27404","om":"31697156","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":1},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH27405","om":"31697175","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":1},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH27406","om":"31697194","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":1},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH27407","om":"31697212","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":1},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH27408","om":"31697231","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":1},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH3141","om":"31697580","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":0},{"s":"45","fp":"2026-11-04","a":"AR55","e":"MH3142","om":"31697604","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-04","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR55","e":"MH2741","om":"31697239","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":1},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3401","om":"31698351","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3402","om":"31698359","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3403","om":"31698367","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"F/S, Equipo desarmado","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3404","om":"31678293","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3405","om":"31698382","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3406","om":"31698390","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3407","om":"31698397","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3408","om":"31698405","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3409","om":"31698413","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3410","om":"31678299","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo detenido","c":0},{"s":"45","fp":"2026-11-05","a":"AR53","e":"MH3424","om":"31682084","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-11-05","m":"","c":0},{"s":"44","fp":"2026-10-26","a":"AR54","e":"MH27133","om":"31695976","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-26","a":"AR54","e":"MH27134","om":"31695982","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-26","a":"AR54","e":"MH27135","om":"31695988","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-26","a":"AR49","e":"MH2718A","om":"31696229","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-26","m":"","c":0},{"s":"44","fp":"2026-10-26","a":"AR49","e":"MH2718","om":"31696259","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-26","m":"","c":1},{"s":"44","fp":"2026-10-26","a":"AR54","e":"MH2724","om":"31696705","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-26","a":"AR54","e":"MH2726","om":"31696735","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-26","a":"AR49","e":"MH2718B","om":"31696255","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-26","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR52","e":"MH2703","om":"31695762","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-26","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR52","e":"MH2704","om":"31695790","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-26","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR52","e":"MH2705","om":"31695820","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-26","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR52","e":"MH2706","om":"31695845","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-26","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR52","e":"MH2711","om":"31695942","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-26","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR52","e":"MH27204","om":"31696296","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-28","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR52","e":"MH27205","om":"31696333","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-28","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR52","e":"MH3102","om":"31697488","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-27","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR61","e":"MH27100A","om":"20255032","ac":"Medicion de vib y temp MH27100A","t":"D","tp":"Emergente","r":1,"fe":"2026-10-27","m":"","c":0},{"s":"44","fp":"2026-10-27","a":"AR61","e":"MH27100B","om":"20255031","ac":"Medicion de vib y temp MH27100B","t":"D","tp":"Emergente","r":1,"fe":"2026-10-27","m":"","c":0},{"s":"44","fp":"2026-10-28","a":"AR82","e":"MH27208","om":"31696399","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-28","a":"AR82","e":"MH27211","om":"31696488","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-28","a":"AR82","e":"MH27213","om":"31696522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-28","a":"AR82","e":"MH27214","om":"31696533","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-28","a":"AR82","e":"MH27215","om":"31696544","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-28","a":"AR82","e":"MH27216","om":"31696559","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-28","a":"AR82","e":"MH27219","om":"31696564","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-27","m":"","c":0},{"s":"44","fp":"2026-10-28","a":"AR82","e":"MH27220","om":"31696611","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-29","a":"AR82","e":"MH3105","om":"31697522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-30","m":"","c":0},{"s":"44","fp":"2026-10-29","a":"AR84","e":"MH27302","om":"31696858","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-27","m":"","c":0},{"s":"44","fp":"2026-10-29","a":"AR84","e":"MH27303","om":"31696896","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-27","m":"","c":0},{"s":"44","fp":"2026-10-29","a":"AR84","e":"MH27304","om":"31696922","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-27","m":"","c":0},{"s":"44","fp":"2026-10-29","a":"AR84","e":"MH27305","om":"31696948","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-27","m":"","c":0},{"s":"44","fp":"2026-10-29","a":"AR61","e":"MH27101","om":"31695906","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-29","m":"","c":0},{"s":"44","fp":"2026-10-29","a":"AR61","e":"MH2790","om":"31697371","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-28","m":"","c":0},{"s":"44","fp":"2026-10-29","a":"AR61","e":"MH2791","om":"31697380","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-28","m":"","c":0},{"s":"44","fp":"2026-10-30","a":"AR84","e":"MH27310","om":"31697084","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-28","m":"","c":0},{"s":"44","fp":"2026-10-30","a":"AR84","e":"MH3130","om":"31697551","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo en reserva, necesidad operacional.","c":0},{"s":"43","fp":"2026-10-19","a":"AR52","e":"MH2712","om":"20253718","ac":"Realizar Medicion vibr y  temp motor","t":"D","tp":"Emergente","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH27150","om":"31674571","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH27151","om":"31678368","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH2780","om":"31679523","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH2781","om":"31679524","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH2782","om":"31679525","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH2783","om":"31679520","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH2785","om":"31679521","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH2786","om":"31679526","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH2787","om":"31679527","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-19","a":"AR61","e":"MH2788","om":"31679522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR52","e":"MH2709","om":"31678365","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR52","e":"MH2715","om":"31678369","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR53","e":"MH2716","om":"31678370","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR53","e":"MH2717","om":"31678371","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR52","e":"MH3103","om":"31679536","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-20","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR82","e":"MH3104","om":"31679533","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR53","e":"MH3411","om":"31678300","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR53","e":"MH3412","om":"31678301","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-20","a":"AR82","e":"MH4044","om":"31666607","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio por compresor F/S","c":0},{"s":"43","fp":"2026-10-20","a":"AR82","e":"MH4045","om":"31666608","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio por compresor F/S","c":0},{"s":"43","fp":"2026-10-20","a":"AR61","e":"MH27150","om":"20254000","ac":"Revision comp. internos reductor 27150","t":"D","tp":"Emergente","r":1,"fe":"2026-10-20","m":"","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH27100A","om":"31662428","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"NOTIFICAR","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH27100B","om":"31662429","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"NOTIFICAR","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH2784","om":"31697297","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH2792","om":"31697388","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH2793","om":"31697395","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH2794","om":"31697402","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH2795","om":"31697413","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_ 30D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH2796","om":"31697419","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH2797","om":"31697424","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-21","a":"AR61","e":"MH2799","om":"31697444","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-22","a":"AR50","e":"MH2702","om":"31674564","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-20","m":"","c":1},{"s":"43","fp":"2026-10-22","a":"AR61","e":"MH27100","om":"11065846","ac":"Medicion de vibración y temp en MH27100","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"43","fp":"2026-10-22","a":"AR52","e":"MH2713","om":"11065847","ac":"Medicion de vibración y temp MH2713","t":"D","tp":"Programada","r":1,"fe":"2026-10-20","m":"","c":0},{"s":"43","fp":"2026-10-22","a":"AR49","e":"MH2718B","om":"31674572","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-20","m":"","c":0},{"s":"43","fp":"2026-10-22","a":"AR54","e":"MH2727","om":"11064029","ac":"Medicion de vibración y temperatura en M","t":"D","tp":"Programada","r":1,"fe":"2026-10-19","m":"","c":0},{"s":"43","fp":"2026-10-22","a":"AR51","e":"MH3101","om":"31679538","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-22","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR53","e":"MH3413","om":"31682073","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR53","e":"MH3414","om":"31682074","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR53","e":"MH3415","om":"31682075","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR53","e":"MH3416","om":"31682076","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR53","e":"MH3417","om":"31682077","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR53","e":"MH3418","om":"31682078","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR53","e":"MH3419","om":"31682079","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR53","e":"MH3420","om":"31682080","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR54","e":"MH3002","om":"11065036","ac":"MH3002: Medición de vibración y termografía a equipo.","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-13","a":"AR54","e":"MH27155","om":"11065037","ac":"MH27155: Medición de vibración y termografía a equipo.","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-14","a":"AR53","e":"MH3421","om":"31682081","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-14","a":"AR53","e":"MH3422","om":"31682082","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-16","m":"","c":0},{"s":"42","fp":"2026-10-14","a":"AR53","e":"MH3423","om":"31682083","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-16","m":"","c":0},{"s":"42","fp":"2026-10-14","a":"AR53","e":"MH3424","om":"31682084","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo detenido.","c":0},{"s":"42","fp":"2026-10-14","a":"AR54","e":"MH27153","om":"31683764","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-14","a":"AR54","e":"MH2730","om":"11064905","ac":"Medición de vibración y temperatura a MH2730","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-14","a":"AR54","e":"MH27141","om":"11064916","ac":"Medicion de vibración y temperatura a MH27141","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-14","a":"AR54","e":"MH2727","om":"11064917","ac":"Medicion de vibración y temperatura a MH2727","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-15","a":"AR82","e":"MH27203","om":"31678372","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-15","a":"AR82","e":"MH27206","om":"31678373","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-15","a":"AR82","e":"MH27207","om":"31678374","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-15","a":"AR82","e":"MH27209","om":"31678375","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-15","a":"AR82","e":"MH27210","om":"31678376","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-15","a":"AR82","e":"MH27212","om":"31678377","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-14","m":"","c":0},{"s":"42","fp":"2026-10-15","a":"AR84","e":"MH27504","om":"11064920","ac":"Medicion de vibración y temperatura a MH27504","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-15","a":"AR84","e":"MH27505","om":"11064921","ac":"Medición de vibración y temperatura a MH27505","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-16","a":"AR52","e":"MH2709","om":"11064922","ac":"Medicion de vibración y temperatura a MH2709","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"42","fp":"2026-10-16","a":"AR52","e":"MH2713","om":"11064923","ac":"Medicion de vibración y temperatura a MH2713","t":"D","tp":"Programada","r":1,"fe":"2026-10-15","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3401","om":"31678290","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-05","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3402","om":"31678291","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-05","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3403","om":"31678292","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-05","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3404","om":"31678293","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo desarmado, F/S","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3405","om":"31678294","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-05","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3406","om":"31678295","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-05","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3407","om":"31678296","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-05","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3408","om":"31678297","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-05","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3409","om":"31678298","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-05","m":"","c":0},{"s":"41","fp":"2026-10-05","a":"AR53","e":"MH3410","om":"31678299","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S","c":0},{"s":"41","fp":"2026-10-06","a":"AR61","e":"MH27100A","om":"31662428","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR61","e":"MH27100B","om":"31662429","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR49","e":"MH2718B","om":"31674572","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR53","e":"MH3411","om":"31678300","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR53","e":"MH3412","om":"31678301","ac":"MONCON VIB Y TERMG TAMBOR MAG EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR52","e":"MH2709","om":"31678365","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR52","e":"MH2715","om":"31678369","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR53","e":"MH2716","om":"31678370","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR53","e":"MH2717","om":"31678371","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-06","a":"AR54","e":"MH2727","om":"11064029","ac":"Medicion de vibración y temperatura en MH2727","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH27150","om":"31674571","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH27151","om":"31678368","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH2783","om":"31679520","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH2785","om":"31679521","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH2788","om":"31679522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH2780","om":"31679523","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH2781","om":"31679524","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH2782","om":"31679525","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH2786","om":"31679526","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-07","a":"AR61","e":"MH2787","om":"31679527","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-08","a":"AR82","e":"MH4044","om":"31666607","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-08","a":"AR82","e":"MH4045","om":"31666608","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-08","a":"AR50","e":"MH2702","om":"31674564","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":1},{"s":"41","fp":"2026-10-08","a":"AR82","e":"MH3104","om":"31679533","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-08","a":"AR52","e":"MH3103","om":"31679536","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"41","fp":"2026-10-08","a":"AR51","e":"MH3101","om":"31679538","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Planta detenida por jornada de reflexion","c":0},{"s":"40","fp":"2026-09-28","a":"AR54","e":"MH27143","om":"31675817","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-28","m":"","c":0},{"s":"40","fp":"2026-09-28","a":"AR54","e":"MH27144","om":"11052824","ac":"Medición de vibraciones en polea N°3 de cola.","t":"D","tp":"Programada","r":1,"fe":"2026-09-28","m":"","c":0},{"s":"40","fp":"2026-09-28","a":"AR54","e":"MH2724","om":"31674574","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-28","m":"","c":0},{"s":"40","fp":"2026-09-28","a":"AR54","e":"MH2726","om":"31674575","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-28","m":"","c":0},{"s":"40","fp":"2026-09-28","a":"AR54","e":"MH2727","om":"31674576","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-28","m":"","c":0},{"s":"40","fp":"2026-09-28","a":"AR54","e":"MH2728","om":"31674577","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-28","m":"","c":0},{"s":"40","fp":"2026-09-28","a":"AR54","e":"MH2729","om":"31674578","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-28","m":"","c":0},{"s":"40","fp":"2026-09-28","a":"AR55","e":"MH2741","om":"31674586","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-28","m":"","c":1},{"s":"40","fp":"2026-09-29","a":"AR52","e":"MH2402","om":"31670859","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.2° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-29","m":"","c":0},{"s":"40","fp":"2026-09-29","a":"AR52","e":"MH2501","om":"31670860","ac":"MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-29","m":"","c":0},{"s":"40","fp":"2026-09-29","a":"AR82","e":"MH2502","om":"31670861","ac":"MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-29","m":"","c":0},{"s":"40","fp":"2026-09-29","a":"AR52","e":"MH2708","om":"31674565","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-29","m":"","c":0},{"s":"40","fp":"2026-09-29","a":"AR52","e":"MH2710","om":"31674567","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-29","m":"","c":0},{"s":"40","fp":"2026-09-29","a":"AR52","e":"MH2712","om":"31674569","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-29","m":"","c":0},{"s":"40","fp":"2026-09-29","a":"AR52","e":"MH2714","om":"31674570","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-29","m":"","c":0},{"s":"40","fp":"2026-09-29","a":"AR52","e":"MH2721","om":"31674573","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-29","m":"","c":0},{"s":"40","fp":"2026-09-30","a":"AR84","e":"MH27306","om":"11062823","ac":"Instalacion de sensores de vibración en MH27306","t":"D","tp":"Programada","r":1,"fe":"2026-09-30","m":"","c":0},{"s":"40","fp":"2026-09-30","a":"AR55","e":"MH27401","om":"31674579","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-30","m":"","c":1},{"s":"40","fp":"2026-09-30","a":"AR55","e":"MH27402","om":"31674580","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-30","m":"","c":1},{"s":"40","fp":"2026-09-30","a":"AR55","e":"MH27404","om":"31674581","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-30","m":"","c":1},{"s":"40","fp":"2026-09-30","a":"AR55","e":"MH27405","om":"31674582","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-30","m":"","c":1},{"s":"40","fp":"2026-09-30","a":"AR55","e":"MH27406","om":"31674583","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-30","m":"","c":1},{"s":"40","fp":"2026-09-30","a":"AR55","e":"MH27407","om":"31674584","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-30","m":"","c":1},{"s":"40","fp":"2026-09-30","a":"AR55","e":"MH27408","om":"31674585","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-30","m":"","c":1},{"s":"40","fp":"2026-10-01","a":"AR51","e":"MH2401","om":"31666603","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.1° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-10-01","m":"","c":1},{"s":"40","fp":"2026-10-01","a":"AR51","e":"MH2701","om":"31670862","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-01","m":"","c":1},{"s":"40","fp":"2026-10-01","a":"AR52","e":"MH2709","om":"11062824","ac":"Medicion de vibración y temp. en MH2709","t":"D","tp":"Programada","r":1,"fe":"2026-10-01","m":"","c":0},{"s":"40","fp":"2026-10-01","a":"AR52","e":"MH2713","om":"11062825","ac":"Medicion de vibración y temp. en MH2713","t":"D","tp":"Programada","r":1,"fe":"2026-10-01","m":"","c":0},{"s":"40","fp":"2026-10-01","a":"SSEE","e":"MH8005C","om":"31337822","ac":"TERMOGRAF. LÍNEA DISTRIBUCIÓN MH8005C_6M","t":"D","tp":"Programada","r":0,"fe":"","m":"Sin licencias de conducir area Mina","c":0},{"s":"40","fp":"2026-10-01","a":"SSEE","e":"MH8005D","om":"31337823","ac":"TERMOGRAF. LÍNEA DISTRIBUCIÓN MH8005D_6M","t":"D","tp":"Programada","r":0,"fe":"","m":"Sin licencias de conducir area Mina","c":0},{"s":"40","fp":"2026-10-02","a":"AR61","e":"MH27100","om":"31674566","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-10-02","m":"","c":0},{"s":"40","fp":"2026-10-02","a":"AR61","e":"MH2798","om":"11061697","ac":"Realizar medicion de vibraciones a motor (realizar completa)","t":"D","tp":"Programada","r":1,"fe":"2026-10-02","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH2709","om":"11061699","ac":"Medicion de vibración y temp a MH2709","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH2713","om":"11061700","ac":"Medicion de vibración y temperatura a MH2713","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH2703","om":"31670863","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH2704","om":"31670864","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH2705","om":"31670865","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH2706","om":"31670866","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH2711","om":"31670867","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH27204","om":"31670870","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH27205","om":"31670871","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-21","a":"AR52","e":"MH2720","om":"31670872","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-21","m":"","c":0},{"s":"39","fp":"2026-09-22","a":"AR84","e":"MH27302","om":"31670873","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-22","a":"AR84","e":"MH27303","om":"31670874","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-22","a":"AR84","e":"MH3130","om":"31670877","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"39","fp":"2026-09-22","a":"AR84","e":"MH27304","om":"31672704","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-22","a":"AR84","e":"MH27305","om":"31672705","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-22","a":"AR84","e":"MH27310","om":"31672706","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-22","a":"AR61","e":"MH2791","om":"31672707","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"39","fp":"2026-09-22","a":"AR61","e":"MH2792","om":"31672708","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR54","e":"MH2727","om":"11061702","ac":"Medicion de vibración y temperatura a MH2727","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR54","e":"MH2730","om":"11061703","ac":"Medicion de vibración y temperatura a MH2730 L/IZQ.","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR54","e":"MH27141","om":"31668971","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR54","e":"MH27133","om":"31668976","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR54","e":"MH27134","om":"31668979","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR54","e":"MH27135","om":"31669040","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR54","e":"MH27136","om":"31669043","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR54","e":"MH27144","om":"31669047","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR49","e":"MH2718A","om":"31670868","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":0},{"s":"39","fp":"2026-09-23","a":"AR49","e":"MH2718","om":"31670869","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-23","m":"","c":1},{"s":"39","fp":"2026-09-24","a":"AR61","e":"MH27101","om":"31659459","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"39","fp":"2026-09-24","a":"AR61","e":"MH2793","om":"31662423","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"39","fp":"2026-09-24","a":"AR61","e":"MH2795","om":"31662424","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_ 30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"39","fp":"2026-09-24","a":"AR61","e":"MH2796","om":"31662425","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"39","fp":"2026-09-24","a":"AR61","e":"MH3120","om":"31670875","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"39","fp":"2026-09-24","a":"AR61","e":"MH2790","om":"31672709","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-24","m":"","c":0},{"s":"38","fp":"2026-09-14","a":"AR84","e":"MH27501","om":"11060868","ac":"Medicion de vibración y temp MH27501","t":"D","tp":"Programada","r":1,"fe":"2026-09-15","m":"","c":0},{"s":"38","fp":"2026-09-14","a":"AR84","e":"MH27502","om":"11060870","ac":"Medicion de vibración y temp MH27502","t":"D","tp":"Programada","r":1,"fe":"2026-09-16","m":"","c":0},{"s":"38","fp":"2026-09-14","a":"AR84","e":"MH27504","om":"11060874","ac":"Medicion de vibración y temp MH27504","t":"D","tp":"Programada","r":1,"fe":"2026-09-16","m":"","c":0},{"s":"38","fp":"2026-09-14","a":"AR84","e":"MH27505","om":"11060875","ac":"Medicion de vibración y temp MH27505","t":"D","tp":"Programada","r":1,"fe":"2026-09-16","m":"","c":0},{"s":"38","fp":"2026-09-14","a":"AR84","e":"MH27306","om":"11060925","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF","t":"D","tp":"Programada","r":1,"fe":"2026-09-15","m":"","c":0},{"s":"38","fp":"2026-09-15","a":"SSEE","e":"MH8100","om":"31547825","ac":"TERMOGRAFÍA PATIO SEP N°1 MH8100_30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-15","m":"","c":0},{"s":"38","fp":"2026-09-15","a":"AR82","e":"MH2421","om":"31666604","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.2° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-15","m":"","c":0},{"s":"38","fp":"2026-09-15","a":"AR82","e":"MH4044","om":"31666607","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio por compresor F/S","c":0},{"s":"38","fp":"2026-09-15","a":"AR82","e":"MH4045","om":"31666608","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio por compresor F/S","c":0},{"s":"38","fp":"2026-09-16","a":"AR52","e":"MH2713","om":"11060761","ac":"Medicion de vib y temp MH2713","t":"D","tp":"Programada","r":1,"fe":"2026-09-16","m":"","c":0},{"s":"38","fp":"2026-09-16","a":"AR52","e":"MH2709","om":"11060794","ac":"Medicion de vib y temp MH2709","t":"D","tp":"Programada","r":1,"fe":"2026-09-16","m":"","c":0},{"s":"38","fp":"2026-09-16","a":"AR54","e":"MH27503","om":"11060871","ac":"Medicion de vibración y temp MH27503","t":"D","tp":"Programada","r":1,"fe":"2026-09-14","m":"","c":0},{"s":"38","fp":"2026-09-16","a":"SSEE","e":"MH81100","om":"31451308","ac":"TERMOGRAFÍA PATIO SEP N°2 MH81100_30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-17","m":"","c":0},{"s":"38","fp":"2026-09-16","a":"SSEE","e":"MH8005B","om":"31662414","ac":"TERMOGRAF. LÍNEA DISTRIBUCIÓN MH8005B_6M","t":"D","tp":"Programada","r":1,"fe":"2026-09-14","m":"","c":0},{"s":"38","fp":"2026-09-17","a":"AR54","e":"MH27138","om":"31669044","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-14","m":"","c":0},{"s":"38","fp":"2026-09-17","a":"AR54","e":"MH27153","om":"31669052","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-14","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH27203","om":"31662415","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH27206","om":"31662416","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH27207","om":"31662417","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH27210","om":"31662418","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH27211","om":"31662419","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH27216","om":"31662420","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH3104","om":"31662426","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-07","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH3105","om":"31662427","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR50","e":"MH4004","om":"31662430","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-07","a":"AR82","e":"MH4043","om":"31662431","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-08","a":"AR61","e":"MH2787","om":"31659486","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-08","m":"","c":0},{"s":"37","fp":"2026-09-08","a":"AR61","e":"MH27100A","om":"31662428","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"no fue posible dar arranque por funcionamiento del 27101","c":0},{"s":"37","fp":"2026-09-08","a":"AR61","e":"MH27100B","om":"31662429","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"no fue posible dar arranque por funcionamiento del 27101","c":0},{"s":"37","fp":"2026-09-08","a":"AR61","e":"MH2780","om":"31664603","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-08","m":"","c":0},{"s":"37","fp":"2026-09-08","a":"AR61","e":"MH2781","om":"31664604","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-08","m":"","c":0},{"s":"37","fp":"2026-09-08","a":"AR61","e":"MH2782","om":"31664605","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-08","m":"","c":0},{"s":"37","fp":"2026-09-08","a":"AR61","e":"MH2786","om":"31664606","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-08","m":"","c":0},{"s":"37","fp":"2026-09-08","a":"AR52","e":"MH2713","om":"31664607","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-07","m":"","c":0},{"s":"37","fp":"2026-09-08","a":"AR53","e":"MH2716","om":"31664608","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-07","m":"","c":0},{"s":"37","fp":"2026-09-08","a":"AR53","e":"MH2717","om":"31664609","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-07","m":"","c":0},{"s":"37","fp":"2026-09-09","a":"SEPT","e":"MH8001","om":"31662413","ac":"TERMOGRAFÍA SEP TAP-OFF MH8001_6M","t":"D","tp":"Programada","r":1,"fe":"2026-09-09","m":"","c":0},{"s":"37","fp":"2026-09-09","a":"AR82","e":"MH27213","om":"31664739","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-09","m":"","c":0},{"s":"37","fp":"2026-09-09","a":"AR82","e":"MH27214","om":"31664740","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-09","m":"","c":0},{"s":"37","fp":"2026-09-09","a":"AR82","e":"MH27215","om":"31664741","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-09","m":"","c":0},{"s":"37","fp":"2026-09-09","a":"AR82","e":"MH27219","om":"31664742","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-09","m":"","c":0},{"s":"37","fp":"2026-09-09","a":"AR82","e":"MH27220","om":"31664743","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-09","m":"","c":0},{"s":"37","fp":"2026-09-10","a":"LITR","e":"MH8004B","om":"31547826","ac":"TERMOGRAFÍA LÍNEA TRANSMISIÓN MH8004B_3M","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-10","a":"AR54","e":"MH2723","om":"31659483","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-07","m":"","c":0},{"s":"37","fp":"2026-09-10","a":"LIDB","e":"MH8005A","om":"31662412","ac":"TERMOGRAFÍA LÍNEA TRANSMISIÓN MH8005A_3M","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"37","fp":"2026-09-10","a":"AR54","e":"MH2730","om":"31662421","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-07","m":"","c":0},{"s":"37","fp":"2026-09-10","a":"AR52","e":"MH2709","om":"31664744","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-07","m":"","c":0},{"s":"37","fp":"2026-09-10","a":"AR82","e":"MH27208","om":"31664745","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-10","m":"","c":0},{"s":"36","fp":"2026-08-31","a":"AR82","e":"MH4041","om":"31648808","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-31","m":"","c":0},{"s":"36","fp":"2026-08-31","a":"AR52","e":"MH2402","om":"31649498","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.2° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-08-31","m":"","c":0},{"s":"36","fp":"2026-08-31","a":"AR52","e":"MH2501","om":"31649499","ac":"MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-31","m":"","c":0},{"s":"36","fp":"2026-08-31","a":"AR82","e":"MH2502","om":"31649500","ac":"MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-31","m":"","c":0},{"s":"36","fp":"2026-08-31","a":"AR54","e":"MH2727","om":"31653027","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-31","m":"","c":0},{"s":"36","fp":"2026-08-31","a":"AR54","e":"MH2728","om":"31653028","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-31","m":"","c":0},{"s":"36","fp":"2026-08-31","a":"AR54","e":"MH2729","om":"31653029","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-31","m":"","c":0},{"s":"36","fp":"2026-08-31","a":"AR52","e":"MH2710","om":"31659466","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-31","m":"","c":0},{"s":"36","fp":"2026-09-01","a":"AR54","e":"MH2724","om":"31653025","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-01","m":"","c":0},{"s":"36","fp":"2026-09-01","a":"AR54","e":"MH2726","om":"31653026","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-01","m":"","c":0},{"s":"36","fp":"2026-09-01","a":"AR54","e":"MH27143","om":"31659469","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-01","m":"","c":0},{"s":"36","fp":"2026-09-01","a":"AR52","e":"MH2721","om":"31660569","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"36","fp":"2026-09-01","a":"AR49","e":"MH2718B","om":"31660570","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-01","m":"","c":0},{"s":"36","fp":"2026-09-01","a":"AR52","e":"MH2713","om":"31660571","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-01","m":"","c":0},{"s":"36","fp":"2026-09-01","a":"AR52","e":"MH2714","om":"31660572","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-01","m":"","c":0},{"s":"36","fp":"2026-09-01","a":"AR52","e":"MH2712","om":"31660573","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-01","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR55","e":"MH2741","om":"31659484","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":1},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3256","om":"31660598","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3257","om":"31660599","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3258","om":"31660600","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3259","om":"31660601","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3260","om":"31660602","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3261","om":"31660603","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3262","om":"31660604","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3263","om":"31660605","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3264","om":"31660606","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3265","om":"31660607","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3266","om":"31660608","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3267","om":"31660609","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3268","om":"31660610","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3269","om":"31660611","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3270","om":"31660612","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3271","om":"31660613","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-02","a":"AR61","e":"MH3280","om":"31660614","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-09-02","m":"","c":0},{"s":"36","fp":"2026-09-03","a":"AR61","e":"MH2798","om":"31653030","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"36","fp":"2026-09-03","a":"AR61","e":"MH2799","om":"31653031","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"36","fp":"2026-09-03","a":"AR61","e":"MH27150","om":"31659470","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"36","fp":"2026-09-03","a":"AR61","e":"MH27151","om":"31659471","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"36","fp":"2026-09-03","a":"AR61","e":"MH2784","om":"31659485","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"36","fp":"2026-09-03","a":"AR61","e":"MH2794","om":"31659487","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"36","fp":"2026-09-03","a":"AR61","e":"MH2797","om":"31659488","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"36","fp":"2026-09-03","a":"AR61","e":"MH27100","om":"31660615","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-09-03","m":"","c":0},{"s":"35","fp":"2026-08-24","a":"AR52","e":"MH2709","om":"31649506","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-24","a":"AR52","e":"MH2715","om":"31649558","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-24","a":"AR55","e":"MH3141","om":"31649562","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-24","a":"AR55","e":"MH3142","om":"31649563","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-24","a":"AR55","e":"MH27401","om":"31652997","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":1},{"s":"35","fp":"2026-08-24","a":"AR55","e":"MH27402","om":"31652998","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":1},{"s":"35","fp":"2026-08-24","a":"AR52","e":"MH3102","om":"31653020","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-24","a":"AR52","e":"MH3103","om":"31653021","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-24","a":"AR52","e":"MH2708","om":"31653023","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-24","a":"AR52","e":"MH2714","om":"31653024","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2783","om":"31653006","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2784","om":"31653010","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2785","om":"31653011","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2788","om":"31653012","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2790","om":"31653013","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2791","om":"31653014","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2792","om":"31653015","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2793","om":"31653016","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2795","om":"31653017","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_ 30D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-25","a":"AR61","e":"MH2796","om":"31653018","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-08-25","m":"","c":0},{"s":"35","fp":"2026-08-26","a":"AR54","e":"MH3001","om":"31649557","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":0},{"s":"35","fp":"2026-08-26","a":"AR82","e":"MH27209","om":"31652990","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":0},{"s":"35","fp":"2026-08-26","a":"AR82","e":"MH27212","om":"31652993","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":0},{"s":"35","fp":"2026-08-26","a":"AR84","e":"MH27304","om":"31652994","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":0},{"s":"35","fp":"2026-08-26","a":"AR84","e":"MH27305","om":"31652995","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":0},{"s":"35","fp":"2026-08-26","a":"AR84","e":"MH27310","om":"31652996","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":0},{"s":"35","fp":"2026-08-26","a":"AR55","e":"MH2741","om":"31653005","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":1},{"s":"35","fp":"2026-08-26","a":"AR51","e":"MH3101","om":"31653019","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":0},{"s":"35","fp":"2026-08-26","a":"AR50","e":"MH2702","om":"31653022","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-26","m":"","c":1},{"s":"35","fp":"2026-08-27","a":"AR55","e":"MH27403","om":"31652999","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-27","m":"","c":1},{"s":"35","fp":"2026-08-27","a":"AR55","e":"MH27404","om":"31653000","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-27","m":"","c":1},{"s":"35","fp":"2026-08-27","a":"AR55","e":"MH27405","om":"31653001","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-27","m":"","c":1},{"s":"35","fp":"2026-08-27","a":"AR55","e":"MH27406","om":"31653002","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-27","m":"","c":1},{"s":"35","fp":"2026-08-27","a":"AR52","e":"MH27204","om":"20245860","ac":"Medicion de vibraciones MH27204","t":"D","tp":"Emergente","r":1,"fe":"2026-08-27","m":"","c":0},{"s":"35","fp":"2026-08-27","a":"AR52","e":"MH2708","om":"20245888","ac":"Medicion de vibraciones MH2708 Pcola","t":"D","tp":"Emergente","r":1,"fe":"2026-08-27","m":"","c":0},{"s":"35","fp":"2026-08-27","a":"AR55","e":"MH27407","om":"31653003","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-27","m":"","c":1},{"s":"35","fp":"2026-08-27","a":"AR55","e":"MH27408","om":"31653004","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-27","m":"","c":1},{"s":"34","fp":"2026-08-17","a":"AR52","e":"MH2703","om":"31649502","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-17","a":"AR52","e":"MH2704","om":"31649503","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-17","a":"AR52","e":"MH2705","om":"31649504","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-17","a":"AR52","e":"MH2706","om":"31649505","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-17","a":"AR52","e":"MH27204","om":"31649567","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-17","a":"AR52","e":"MH27205","om":"31649568","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-17","a":"AR52","e":"MH2720","om":"31650453","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-17","a":"AR52","e":"MH2721","om":"31650454","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"","m":"","c":0},{"s":"34","fp":"2026-08-18","a":"AR54","e":"MH27133","om":"31649513","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-18","a":"AR54","e":"MH27134","om":"31649517","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-18","a":"AR54","e":"MH27135","om":"31649521","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-18","a":"AR54","e":"MH27136","om":"31649524","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-18","a":"AR54","e":"MH27137","om":"31649530","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de linea","c":0},{"s":"34","fp":"2026-08-18","a":"AR54","e":"MH27138","om":"31649533","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-18","a":"AR54","e":"MH27141","om":"31649538","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-18","a":"AR54","e":"MH27143","om":"31649540","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-18","m":"","c":0},{"s":"34","fp":"2026-08-19","a":"AR61","e":"MH27120","om":"31649508","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"linea amarila","c":0},{"s":"34","fp":"2026-08-19","a":"AR61","e":"MH27148","om":"31649549","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"linea amarila","c":0},{"s":"34","fp":"2026-08-19","a":"AR61","e":"MH27149","om":"31649556","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"linea amarila","c":0},{"s":"34","fp":"2026-08-19","a":"AR61","e":"MH3120","om":"31649559","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-19","a":"AR61","e":"MH3121","om":"31649560","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"linea amarila","c":0},{"s":"34","fp":"2026-08-19","a":"AR84","e":"MH3130","om":"31649561","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-19","a":"AR61","e":"MH27100","om":"31650450","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-19","a":"AR61","e":"MH27101","om":"31650451","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-20","a":"AR51","e":"MH2701","om":"31649501","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":1},{"s":"34","fp":"2026-08-20","a":"AR52","e":"MH2711","om":"31649507","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-20","a":"AR49","e":"MH2718A","om":"31649565","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-20","a":"AR49","e":"MH2718B","om":"31649566","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-20","a":"AR51","e":"MH2401","om":"31650449","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.1° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":1},{"s":"34","fp":"2026-08-20","a":"AR49","e":"MH2718","om":"31650452","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":1},{"s":"34","fp":"2026-08-20","a":"AR84","e":"MH27302","om":"31650455","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-20","a":"AR84","e":"MH27303","om":"31650456","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-20","m":"","c":0},{"s":"34","fp":"2026-08-21","a":"AR54","e":"MH27144","om":"31649542","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-21","m":"","c":0},{"s":"34","fp":"2026-08-21","a":"AR54","e":"MH27153","om":"31649564","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-21","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3212","om":"31648789","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3213","om":"31648790","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3216","om":"31648791","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3217","om":"31648792","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3218","om":"31648793","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3219","om":"31648794","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3220","om":"31648795","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3221","om":"31648796","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3222","om":"31648797","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH3223","om":"31648798","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH2716","om":"31648820","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR53","e":"MH2717","om":"31648821","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR54","e":"MH27138","om":"20243484","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR54","e":"MH2724","om":"20243483","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR54","e":"MH2726","om":"20243482","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR54","e":"MH2730","om":"20243481","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-10","a":"AR84","e":"MH27305","om":"20243479","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-08-10","m":"","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH2780","om":"31648799","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-11","m":"","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH2786","om":"31648800","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-11","m":"","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH2787","om":"31648801","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-08-11","m":"","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH2781","om":"31648802","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-11","m":"","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH2782","om":"31648803","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-11","m":"","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH3252","om":"31648804","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-11","m":"","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH3253","om":"31648805","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S motor desarmado","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH3254","om":"31648806","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-11","m":"","c":0},{"s":"33","fp":"2026-08-11","a":"AR61","e":"MH3255","om":"31648807","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-11","m":"","c":0},{"s":"33","fp":"2026-08-12","a":"AR82","e":"MH4041","om":"31648808","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo se encuentra en mantenimiento","c":0},{"s":"33","fp":"2026-08-12","a":"AR82","e":"MH4043","om":"31648809","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-12","a":"AR82","e":"MH4044","om":"31648810","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-12","a":"AR82","e":"MH4045","om":"31648811","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-12","a":"AR82","e":"MH2421","om":"31648812","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.2° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-12","a":"AR82","e":"MH27208","om":"31648813","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-13","a":"AR82","e":"MH4042","om":"31648814","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S","c":0},{"s":"33","fp":"2026-08-13","a":"AR82","e":"MH27219","om":"31648815","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-13","a":"AR82","e":"MH27213","om":"31648816","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-13","a":"AR82","e":"MH27214","om":"31648817","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-13","a":"AR82","e":"MH27215","om":"31648818","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"33","fp":"2026-08-13","a":"AR82","e":"MH27220","om":"31648819","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-13","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR52","e":"MH2713","om":"31639519","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR52","e":"MH2714","om":"31639520","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR52","e":"MH2708","om":"31639521","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR52","e":"MH2712","om":"31639522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR50","e":"MH2702","om":"31639523","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":1},{"s":"32","fp":"2026-08-03","a":"AR50","e":"MH3201","om":"31639524","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR50","e":"MH3202","om":"31639525","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR50","e":"MH3203","om":"31639526","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR50","e":"MH3204","om":"31639527","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-03","a":"AR50","e":"MH3205","om":"31639528","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-08-03","m":"","c":0},{"s":"32","fp":"2026-08-04","a":"AR54","e":"MH2727","om":"31639536","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-04","m":"","c":0},{"s":"32","fp":"2026-08-04","a":"AR54","e":"MH2726","om":"31639537","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-04","m":"","c":0},{"s":"32","fp":"2026-08-04","a":"AR54","e":"MH2728","om":"31639539","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-04","m":"","c":0},{"s":"32","fp":"2026-08-04","a":"AR54","e":"MH2729","om":"31639540","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-04","m":"","c":0},{"s":"32","fp":"2026-08-04","a":"AR54","e":"MH2730","om":"31639541","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-04","m":"","c":0},{"s":"32","fp":"2026-08-04","a":"AR54","e":"MH2724","om":"31639542","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-04","m":"","c":0},{"s":"32","fp":"2026-08-05","a":"AR61","e":"MH27150","om":"31639545","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo desenergizado, sin posibilidad de arranque","c":0},{"s":"32","fp":"2026-08-05","a":"AR61","e":"MH27151","om":"31639546","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo desenergizado, sin posibilidad de arranque","c":0},{"s":"32","fp":"2026-08-05","a":"AR61","e":"MH2799","om":"31639547","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-05","m":"","c":0},{"s":"32","fp":"2026-08-05","a":"AR61","e":"MH2798","om":"31639548","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-05","m":"","c":0},{"s":"32","fp":"2026-08-05","a":"AR61","e":"MH27100A","om":"31639549","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-05","m":"","c":0},{"s":"32","fp":"2026-08-05","a":"AR61","e":"MH27100B","om":"31639550","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-05","m":"","c":0},{"s":"32","fp":"2026-08-06","a":"AR82","e":"MH27203","om":"31639551","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-06","m":"","c":0},{"s":"32","fp":"2026-08-06","a":"AR82","e":"MH27206","om":"31639563","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-06","m":"","c":0},{"s":"32","fp":"2026-08-06","a":"AR82","e":"MH27207","om":"31639564","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-06","m":"","c":0},{"s":"32","fp":"2026-08-06","a":"AR82","e":"MH27210","om":"31639565","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-06","m":"","c":0},{"s":"32","fp":"2026-08-06","a":"AR82","e":"MH3104","om":"31639567","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-06","m":"","c":0},{"s":"32","fp":"2026-08-06","a":"AR82","e":"MH3105","om":"31639568","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-06","m":"","c":0},{"s":"32","fp":"2026-08-07","a":"AR82","e":"MH27211","om":"31639570","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-07","m":"","c":0},{"s":"32","fp":"2026-08-07","a":"AR82","e":"MH27216","om":"31639571","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-08-07","m":"","c":0},{"s":"31","fp":"2026-07-27","a":"AR51","e":"MH2701","om":"20241378","ac":"Tecnica tintas END POLEA 11 MH2701","t":"D","tp":"Emergente","r":1,"fe":"2026-07-27","m":"","c":1},{"s":"31","fp":"2026-07-27","a":"AR51","e":"MH4001","om":"20241376","ac":"Medicion de vib y temp MH4001","t":"D","tp":"Emergente","r":1,"fe":"2026-07-27","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR49","e":"OM AR49","om":"20241522","ac":"Medicion de vib y temp / Sensores AR49","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR50","e":"OM AR50","om":"20241556","ac":"Medicion de vib y temp / Sensores AR50","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR51","e":"OM AR51","om":"20241521","ac":"Medicion de vib y temp / Sensores AR51","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR52","e":"OM AR52","om":"20241520","ac":"Medicion de vib y temp / Sensores AR52","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR53","e":"OM AR53","om":"20241519","ac":"Medicion de vib y temp / Sensores AR53","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR54","e":"OM AR54","om":"20241518","ac":"Medicion de vib y temp / Sensores AR54","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR55","e":"OM AR55","om":"20241523","ac":"Medicion de vib y temp / Sensores AR55","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR61","e":"OM AR61","om":"20241517","ac":"Medicion de vib y temp / Sensores AR61","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR82","e":"OM AR82","om":"20241516","ac":"Medicion de vib y temp / Sensores AR82","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR84","e":"OM AR84","om":"20241515","ac":"Medicion de vib y temp / Sensores AR84","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR82","e":"MH27213","om":"20241624","ac":"Instalacion de sensores MH27213 RED","t":"D","tp":"Emergente","r":1,"fe":"2026-07-28","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR82","e":"MH27214","om":"20241623","ac":"Instalacion de sensores MH27214 RED","t":"D","tp":"Emergente","r":1,"fe":"2026-07-28","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR50","e":"MH3201","om":"20241622","ac":"Instalacion de sensores MH3201","t":"D","tp":"Emergente","r":1,"fe":"2026-07-28","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR50","e":"MH3202","om":"20241621","ac":"Instalacion de sensores MH3202","t":"D","tp":"Emergente","r":1,"fe":"2026-07-28","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR50","e":"MH3203","om":"20241620","ac":"Instalacion de sensores MH3203","t":"D","tp":"Emergente","r":1,"fe":"2026-07-28","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR50","e":"MH3204","om":"20241619","ac":"Instalacion de sensores MH3204","t":"D","tp":"Emergente","r":1,"fe":"2026-07-28","m":"","c":0},{"s":"31","fp":"2026-07-28","a":"AR50","e":"MH3205","om":"20241618","ac":"Instalacion de sensores MH3205","t":"D","tp":"Emergente","r":1,"fe":"2026-07-28","m":"","c":0},{"s":"31","fp":"2026-07-29","a":"AR51","e":"MH2701","om":"20241736","ac":"Inspeccion ultrasonido polea 11 MH2701","t":"D","tp":"Emergente","r":1,"fe":"2026-07-29","m":"","c":1},{"s":"31","fp":"2026-07-30","a":"AR51","e":"MH2701","om":"20241888","ac":"Medicion de vib y temp MH2701","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":1},{"s":"31","fp":"2026-07-30","a":"AR52","e":"MH2709","om":"20241887","ac":"Medicion de vib y temp MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-30","a":"AR52","e":"MH2711","om":"20241886","ac":"Medicion de vib y temp MH2711","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-30","a":"AR52","e":"MH2713","om":"20241885","ac":"Medicion de vib y temp MH2713","t":"D","tp":"Emergente","r":1,"fe":"2026-07-30","m":"","c":0},{"s":"31","fp":"2026-07-30","a":"AR50","e":"MH4004","om":"20241884","ac":"Medicion de vib y temp MH4004","t":"D","tp":"Emergente","r":0,"fe":"","m":"Equipo detenido","c":0},{"s":"31","fp":"2026-07-30","a":"AR52","e":"MH4005","om":"20241883","ac":"Medicion de vib y temp MH4005","t":"D","tp":"Emergente","r":0,"fe":"","m":"Equipo detenido","c":0},{"s":"30","fp":"2026-07-20","a":"AR52","e":"MH2713","om":"31639519","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR52","e":"MH2714","om":"31639520","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR52","e":"MH2708","om":"31639521","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR52","e":"MH2712","om":"31639522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR50","e":"MH2702","om":"31639523","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":1},{"s":"30","fp":"2026-07-20","a":"AR50","e":"MH3201","om":"31639524","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR50","e":"MH3202","om":"31639525","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR50","e":"MH3203","om":"31639526","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR50","e":"MH3204","om":"31639527","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR50","e":"MH3205","om":"31639528","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-20","a":"AR61","e":"MH2783","om":"11053946","ac":"Realizar END a polea deflectora N°4 en transportador.","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-21","a":"AR54","e":"MH2726","om":"31639537","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-21","a":"AR54","e":"MH2727","om":"31639536","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-21","a":"AR54","e":"MH2728","om":"31639539","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-21","a":"AR54","e":"MH2729","om":"31639540","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-21","a":"AR54","e":"MH2730","om":"31639541","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-21","a":"AR54","e":"MH2724","om":"31639542","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-22","a":"AR61","e":"MH27150","om":"31639545","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-22","a":"AR61","e":"MH27151","om":"31639546","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-22","a":"AR61","e":"MH2799","om":"31639547","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-22","a":"AR61","e":"MH2798","om":"31639548","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-22","a":"AR61","e":"MH27100A","om":"31639549","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-22","a":"AR61","e":"MH27100B","om":"31639550","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-23","a":"AR82","e":"MH27203","om":"31639551","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-23","a":"AR82","e":"MH27206","om":"31639563","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-23","a":"AR82","e":"MH27207","om":"31639564","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-23","a":"AR82","e":"MH27210","om":"31639565","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-23","a":"AR82","e":"MH3104","om":"31639567","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-23","a":"AR82","e":"MH3105","om":"31639568","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-24","a":"AR82","e":"MH27211","om":"31639570","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"30","fp":"2026-07-24","a":"AR82","e":"MH27216","om":"31639571","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Personal no se encuentra en faena debido a contingencia ambiental","c":0},{"s":"29","fp":"2026-07-13","a":"AR84","e":"MH27302","om":"31636417","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-13","a":"AR84","e":"MH27303","om":"31636418","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-13","a":"AR84","e":"MH27304","om":"31636419","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-13","a":"AR84","e":"MH27305","om":"31636420","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-13","a":"AR84","e":"MH27306","om":"31636421","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-13","a":"AR84","e":"MH27310","om":"31636422","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-14","a":"AR61","e":"MH2791","om":"31636427","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-13","m":"","c":0},{"s":"29","fp":"2026-07-14","a":"AR61","e":"MH2792","om":"31636428","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-13","m":"","c":0},{"s":"29","fp":"2026-07-14","a":"AR61","e":"MH2797","om":"31636429","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-07-13","m":"","c":0},{"s":"29","fp":"2026-07-14","a":"AR61","e":"MH2793","om":"31636430","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-07-13","m":"","c":0},{"s":"29","fp":"2026-07-14","a":"AR61","e":"MH2795","om":"31636432","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_ 30D","t":"D","tp":"Programada","r":1,"fe":"2026-07-13","m":"","c":0},{"s":"29","fp":"2026-07-14","a":"AR61","e":"MH2796","om":"31636433","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-07-13","m":"","c":0},{"s":"29","fp":"2026-07-14","a":"AR54","e":"MH2728","om":"20240741","ac":"Medicion vib y temp polea cola 2728","t":"D","tp":"Emergente","r":0,"fe":"","m":"","c":0},{"s":"29","fp":"2026-07-14","a":"AR82","e":"MH27212","om":"20240742","ac":"Medicion vibraciones y termo MH27212","t":"D","tp":"Emergente","r":1,"fe":"2026-07-14","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR61","e":"MH2790","om":"31636434","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR61","e":"MH2788","om":"31636435","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR61","e":"MH27100","om":"31636448","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR61","e":"MH27101","om":"31636450","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR61","e":"MH2783","om":"31636451","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR61","e":"MH2785","om":"31636452","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR61","e":"MH2798","om":"20240412","ac":"Medicion vib y temp 2798","t":"D","tp":"Emergente","r":1,"fe":"2026-07-15","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR84","e":"MH27305","om":"11053471","ac":"Realizar END a ejes de polea cola de transportador","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"29","fp":"2026-07-15","a":"AR84","e":"MH27310","om":"11053472","ac":"Realizar END a ejes de polea cola de transportador","t":"D","tp":"Programada","r":0,"fe":"","m":"","c":0},{"s":"28","fp":"2026-07-06","a":"AR52","e":"MH2720","om":"31631480","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-06","m":"","c":0},{"s":"28","fp":"2026-07-06","a":"AR52","e":"MH2721","om":"31631481","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-06","m":"","c":0},{"s":"28","fp":"2026-07-06","a":"AR52","e":"MH3102","om":"31631500","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-06","m":"","c":0},{"s":"28","fp":"2026-07-06","a":"AR52","e":"MH3103","om":"31631522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-06","m":"","c":0},{"s":"28","fp":"2026-07-06","a":"AR52","e":"MH2703","om":"31631525","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-06","m":"","c":0},{"s":"28","fp":"2026-07-06","a":"AR52","e":"MH2704","om":"31631528","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-06","m":"","c":0},{"s":"28","fp":"2026-07-07","a":"AR52","e":"MH2705","om":"31631531","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-07","m":"","c":0},{"s":"28","fp":"2026-07-07","a":"AR52","e":"MH2711","om":"31631532","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-07","m":"","c":0},{"s":"28","fp":"2026-07-07","a":"AR52","e":"MH27204","om":"31631534","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-07","m":"","c":0},{"s":"28","fp":"2026-07-07","a":"AR52","e":"MH27205","om":"31631535","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-07","m":"","c":0},{"s":"28","fp":"2026-07-07","a":"AR52","e":"MH2709","om":"31631536","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-07","m":"","c":0},{"s":"28","fp":"2026-07-07","a":"AR52","e":"MH2706","om":"31631537","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-07","m":"","c":0},{"s":"28","fp":"2026-07-08","a":"AR55","e":"MH27401","om":"31631541","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-08","m":"","c":1},{"s":"28","fp":"2026-07-08","a":"AR55","e":"MH27402","om":"31631542","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-08","m":"","c":1},{"s":"28","fp":"2026-07-08","a":"AR55","e":"MH27403","om":"31631543","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-08","m":"","c":1},{"s":"28","fp":"2026-07-08","a":"AR55","e":"MH27404","om":"31631545","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-08","m":"","c":1},{"s":"28","fp":"2026-07-08","a":"AR55","e":"MH27405","om":"31631546","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-08","m":"","c":1},{"s":"28","fp":"2026-07-08","a":"AR55","e":"MH27406","om":"31631547","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-08","m":"","c":1},{"s":"28","fp":"2026-07-09","a":"AR51","e":"MH2401","om":"31631548","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.1° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-07-09","m":"","c":1},{"s":"28","fp":"2026-07-09","a":"AR51","e":"MH3101","om":"31631551","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-09","m":"","c":0},{"s":"28","fp":"2026-07-09","a":"AR51","e":"MH4001","om":"31631553","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-09","m":"","c":0},{"s":"28","fp":"2026-07-09","a":"AR51","e":"MH2701","om":"31631555","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-09","m":"","c":1},{"s":"28","fp":"2026-07-09","a":"AR50","e":"MH4004","om":"31631557","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-09","m":"","c":0},{"s":"28","fp":"2026-07-09","a":"AR61","e":"MH2786","om":"20239602","ac":"Medicion de vib y temp cto motriz 2786","t":"D","tp":"Emergente","r":1,"fe":"2026-07-09","m":"","c":0},{"s":"28","fp":"2026-07-10","a":"AR55","e":"MH27407","om":"31631559","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-10","m":"","c":1},{"s":"28","fp":"2026-07-10","a":"AR55","e":"MH27408","om":"31631560","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-10","m":"","c":1},{"s":"28","fp":"2026-07-10","a":"AR82","e":"MH4042","om":"20239668","ac":"Medicion de vib y temp cto motriz 4042","t":"D","tp":"Emergente","r":1,"fe":"2026-07-10","m":"","c":0},{"s":"28","fp":"2026-07-10","a":"AR55","e":"MH2741","om":"20239669","ac":"Medicion de vib y temp polea tensora","t":"D","tp":"Emergente","r":1,"fe":"2026-07-10","m":"","c":1},{"s":"27","fp":"2026-06-30","a":"AR61","e":"MH27120","om":"31629052","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo pertenece a linea amarilla. Material en tolva, sin posibilidad de arranque","c":0},{"s":"27","fp":"2026-06-30","a":"AR61","e":"MH2780","om":"31629058","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-30","m":"","c":0},{"s":"27","fp":"2026-06-30","a":"AR61","e":"MH2781","om":"31629061","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-30","m":"","c":0},{"s":"27","fp":"2026-06-30","a":"AR61","e":"MH2782","om":"31629063","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-30","m":"","c":0},{"s":"27","fp":"2026-06-30","a":"AR61","e":"MH2786","om":"31629064","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-30","m":"","c":0},{"s":"27","fp":"2026-06-30","a":"AR61","e":"MH2787","om":"31629077","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-06-30","m":"","c":0},{"s":"27","fp":"2026-07-01","a":"AR82","e":"MH27208","om":"31629078","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-01","m":"","c":0},{"s":"27","fp":"2026-07-01","a":"AR82","e":"MH4042","om":"31629109","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-01","m":"","c":0},{"s":"27","fp":"2026-07-01","a":"AR82","e":"MH27213","om":"31629079","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-01","m":"","c":0},{"s":"27","fp":"2026-07-01","a":"AR82","e":"MH27214","om":"31629080","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-01","m":"","c":0},{"s":"27","fp":"2026-07-01","a":"AR82","e":"MH27215","om":"31629085","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-01","m":"","c":0},{"s":"27","fp":"2026-07-01","a":"AR82","e":"MH27220","om":"31629086","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-01","m":"","c":0},{"s":"27","fp":"2026-07-01","a":"AR52","e":"MH2704","om":"20238387","ac":"Medicion de vib y temp cto motriz 2704","t":"D","tp":"Emergente","r":1,"fe":"2026-07-01","m":"","c":0},{"s":"27","fp":"2026-07-02","a":"AR49","e":"MH2718","om":"31629129","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-02","m":"","c":1},{"s":"27","fp":"2026-07-02","a":"AR53","e":"MH2716","om":"31629113","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-02","m":"","c":0},{"s":"27","fp":"2026-07-02","a":"AR53","e":"MH2717","om":"31629114","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-02","m":"","c":0},{"s":"27","fp":"2026-07-02","a":"AR55","e":"MH2741","om":"31629128","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-02","m":"","c":1},{"s":"27","fp":"2026-07-02","a":"AR49","e":"MH2718A","om":"31629130","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-02","m":"","c":0},{"s":"27","fp":"2026-07-02","a":"AR49","e":"MH2718B","om":"31629131","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-07-02","m":"","c":0},{"s":"26","fp":"2026-06-22","a":"AR52","e":"MH2402","om":"20237021","ac":"Medicion de vib y temp MH2402","t":"D","tp":"Emergente","r":1,"fe":"2026-06-22","m":"","c":0},{"s":"26","fp":"2026-06-22","a":"AR52","e":"MH2501","om":"20237019","ac":"Medicion de vib y temp MH2501","t":"D","tp":"Emergente","r":1,"fe":"2026-06-22","m":"","c":0},{"s":"26","fp":"2026-06-22","a":"AR51","e":"MH2701","om":"20237018","ac":"Medicion de vib y temp MH2701","t":"D","tp":"Emergente","r":1,"fe":"2026-06-22","m":"","c":1},{"s":"26","fp":"2026-06-22","a":"AR52","e":"MH2706","om":"20237017","ac":"Medicion de vib y temp MH2706","t":"D","tp":"Emergente","r":1,"fe":"2026-06-22","m":"","c":0},{"s":"26","fp":"2026-06-22","a":"AR52","e":"MH2709","om":"20237016","ac":"Medicion de vib y temp MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-06-22","m":"","c":0},{"s":"26","fp":"2026-06-22","a":"AR52","e":"MH2712","om":"20237015","ac":"Medicion de vib y temp MH2712","t":"D","tp":"Emergente","r":1,"fe":"2026-06-22","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR52","e":"MH2708","om":"20237233","ac":"Medicion de vib y temp MH2708","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR52","e":"MH2713","om":"20237232","ac":"Medicion de vib y temp MH2713","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR52","e":"MH2715","om":"20237231","ac":"Medicion de vib y temp MH2715","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR54","e":"MH2726","om":"20237230","ac":"Medicion de vib y temp MH2726","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR54","e":"MH2727","om":"20237229","ac":"Medicion de vib y temp MH2727","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR54","e":"MH2728","om":"20237228","ac":"Medicion de vib y temp MH2728","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR54","e":"MH2730","om":"20237227","ac":"Medicion de vib y temp MH2730","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR61","e":"MH2786","om":"20237226","ac":"Medicion de vib y temp MH2786","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR61","e":"MH2794","om":"20237225","ac":"Medicion de vib y temp MH2794","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-23","a":"AR61","e":"MH2798","om":"20237224","ac":"Medicion de vib y temp MH2798","t":"D","tp":"Emergente","r":1,"fe":"2026-06-23","m":"","c":0},{"s":"26","fp":"2026-06-25","a":"AR82","e":"MH27206","om":"20237503","ac":"Medicion de vib y temp motor MH27206","t":"D","tp":"Emergente","r":1,"fe":"2026-06-25","m":"","c":0},{"s":"26","fp":"2026-06-25","a":"AR82","e":"MH27216","om":"20237504","ac":"Medicion de vib y temp motor MH27216","t":"D","tp":"Emergente","r":1,"fe":"2026-06-25","m":"","c":0},{"s":"26","fp":"2026-06-25","a":"AR82","e":"MH27207","om":"20237506","ac":"Medicion de vib y temp motor MH27207","t":"D","tp":"Emergente","r":1,"fe":"2026-06-25","m":"","c":0},{"s":"26","fp":"2026-06-25","a":"AR82","e":"MH27208","om":"20237507","ac":"Medicion de vib y temp motor MH27208","t":"D","tp":"Emergente","r":1,"fe":"2026-06-25","m":"","c":0},{"s":"26","fp":"2026-06-25","a":"AR82","e":"MH27203","om":"20237508","ac":"Medicion de vib y temp motor MH27203","t":"D","tp":"Emergente","r":1,"fe":"2026-06-25","m":"","c":0},{"s":"26","fp":"2026-06-25","a":"AR52","e":"MH2501","om":"20237509","ac":"Medicion de vib y temp motor MH2501","t":"D","tp":"Emergente","r":1,"fe":"2026-06-25","m":"","c":0},{"s":"26","fp":"2026-06-26","a":"AR82","e":"MH3104","om":"20237674","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-06-26","m":"","c":0},{"s":"26","fp":"2026-06-26","a":"AR82","e":"MH3105","om":"20237675","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-06-26","m":"","c":0},{"s":"26","fp":"2026-06-26","a":"AR54","e":"MH2726","om":"20237676","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-06-26","m":"","c":0},{"s":"24","fp":"2026-06-08","a":"AR54","e":"MH27153","om":"20235001","ac":"Medicion de vibraciones y temp MH27153","t":"D","tp":"Emergente","r":1,"fe":"2026-06-08","m":"","c":0},{"s":"24","fp":"2026-06-08","a":"AR54","e":"MH2724","om":"20235000","ac":"Medicion de vibraciones y temp MH2724","t":"D","tp":"Emergente","r":1,"fe":"2026-06-08","m":"","c":0},{"s":"24","fp":"2026-06-08","a":"AR61","e":"MH2793","om":"20234999","ac":"Medicion de vibraciones y temp MH2793","t":"D","tp":"Emergente","r":1,"fe":"2026-06-08","m":"","c":0},{"s":"24","fp":"2026-06-08","a":"AR61","e":"MH2795","om":"20234998","ac":"Medicion de vibraciones y temp MH2795","t":"D","tp":"Emergente","r":1,"fe":"2026-06-08","m":"","c":0},{"s":"24","fp":"2026-06-08","a":"AR61","e":"MH2796","om":"20234997","ac":"Medicion de vibraciones y temp MH2796","t":"D","tp":"Emergente","r":1,"fe":"2026-06-08","m":"","c":0},{"s":"24","fp":"2026-06-08","a":"AR61","e":"MH2798","om":"20234996","ac":"Medicion de vibraciones y temp MH2798","t":"D","tp":"Emergente","r":1,"fe":"2026-06-08","m":"","c":0},{"s":"24","fp":"2026-06-09","a":"AR61","e":"MH2790","om":"20235139","ac":"Medicion de vibraciones y temp MH2790","t":"D","tp":"Emergente","r":1,"fe":"2026-06-09","m":"","c":0},{"s":"24","fp":"2026-06-09","a":"AR61","e":"MH2791","om":"20235138","ac":"Medicion de vibraciones y temp MH2791","t":"D","tp":"Emergente","r":1,"fe":"2026-06-09","m":"","c":0},{"s":"24","fp":"2026-06-09","a":"AR61","e":"MH2792","om":"20235137","ac":"Medicion de vibraciones y temp MH2792","t":"D","tp":"Emergente","r":1,"fe":"2026-06-09","m":"","c":0},{"s":"24","fp":"2026-06-09","a":"AR61","e":"MH2786","om":"20235140","ac":"Medicion de vibraciones y temp MH2786","t":"D","tp":"Emergente","r":1,"fe":"2026-06-09","m":"","c":0},{"s":"24","fp":"2026-06-09","a":"AR61","e":"MH2709","om":"20235144","ac":"Medicion de vibraciones y temp MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-06-09","m":"","c":0},{"s":"24","fp":"2026-06-09","a":"AR61","e":"MH2713","om":"20235143","ac":"Medicion de vibraciones y temp MH2713","t":"D","tp":"Emergente","r":1,"fe":"2026-06-09","m":"","c":0},{"s":"24","fp":"2026-06-09","a":"AR84","e":"MH27305","om":"20235142","ac":"Medicion de vibraciones y temp MH27305","t":"D","tp":"Emergente","r":1,"fe":"2026-06-09","m":"","c":0},{"s":"24","fp":"2026-06-10","a":"AR49","e":"-","om":"20235339","ac":"Retiro de sensores en componentes AR49","t":"D","tp":"Emergente","r":1,"fe":"2026-06-10","m":"","c":0},{"s":"24","fp":"2026-06-10","a":"AR50","e":"-","om":"20235338","ac":"Retiro de sensores en componentes AR50","t":"D","tp":"Emergente","r":1,"fe":"2026-06-10","m":"","c":0},{"s":"24","fp":"2026-06-10","a":"AR51","e":"-","om":"20235336","ac":"Retiro de sensores en componentes AR51","t":"D","tp":"Emergente","r":1,"fe":"2026-06-10","m":"","c":0},{"s":"24","fp":"2026-06-10","a":"AR52","e":"-","om":"20235335","ac":"Retiro de sensores en componentes AR52","t":"D","tp":"Emergente","r":1,"fe":"2026-06-10","m":"","c":0},{"s":"24","fp":"2026-06-10","a":"AR82","e":"-","om":"20235334","ac":"Retiro de sensores en componentes AR82","t":"D","tp":"Emergente","r":1,"fe":"2026-06-10","m":"","c":0},{"s":"23","fp":"2026-06-01","a":"AR52","e":"MH2706","om":"31615247","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-01","m":"","c":0},{"s":"23","fp":"2026-06-01","a":"AR52","e":"MH2708","om":"31615248","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-01","m":"","c":0},{"s":"23","fp":"2026-06-01","a":"AR52","e":"MH2709","om":"31615249","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-01","m":"","c":0},{"s":"23","fp":"2026-06-01","a":"AR52","e":"MH2712","om":"31615250","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-01","m":"","c":0},{"s":"23","fp":"2026-06-01","a":"AR52","e":"MH2713","om":"31615251","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-01","m":"","c":0},{"s":"23","fp":"2026-06-01","a":"AR52","e":"MH2714","om":"31615252","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-01","m":"","c":0},{"s":"23","fp":"2026-06-01","a":"AR51","e":"MH2701","om":"20233922","ac":"Medicion de vibraciones y temp MH2701","t":"D","tp":"Emergente","r":1,"fe":"2026-06-02","m":"","c":1},{"s":"23","fp":"2026-06-01","a":"AR84","e":"MH27305","om":"20233921","ac":"Medicion de vibraciones y temp P2 27305","t":"D","tp":"Emergente","r":1,"fe":"2026-06-01","m":"","c":0},{"s":"23","fp":"2026-06-02","a":"AR55","e":"MH2741","om":"31615253","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-02","m":"","c":1},{"s":"23","fp":"2026-06-02","a":"AR55","e":"MH3141","om":"31615254","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-02","m":"","c":0},{"s":"23","fp":"2026-06-02","a":"AR55","e":"MH3142","om":"31615255","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-02","m":"","c":0},{"s":"23","fp":"2026-06-02","a":"AR82","e":"MH27216","om":"31615256","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-02","m":"","c":0},{"s":"23","fp":"2026-06-02","a":"AR82","e":"MH27219","om":"31615257","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-02","m":"","c":0},{"s":"23","fp":"2026-06-02","a":"AR82","e":"MH4044","om":"31615258","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-02","m":"","c":0},{"s":"23","fp":"2026-06-03","a":"AR51","e":"MH4001","om":"31615259","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-03","m":"","c":0},{"s":"23","fp":"2026-06-03","a":"AR51","e":"MH2701","om":"31615260","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-03","m":"","c":1},{"s":"23","fp":"2026-06-03","a":"AR61","e":"MH2797","om":"31615265","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-06-03","m":"","c":0},{"s":"23","fp":"2026-06-03","a":"AR61","e":"MH2798","om":"31615266","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-03","m":"","c":0},{"s":"23","fp":"2026-06-03","a":"AR61","e":"MH2799","om":"31615267","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-03","m":"","c":0},{"s":"23","fp":"2026-06-03","a":"AR52","e":"MH2708","om":"11047991","ac":"Realizar medición de ultrasonido a polea P5 de transportador.","t":"D","tp":"Programada","r":1,"fe":"2026-06-03","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR54","e":"MH2727","om":"31615286","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR54","e":"MH2726","om":"31615287","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR54","e":"MH2729","om":"31615288","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR54","e":"MH2730","om":"31615289","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR54","e":"MH3001","om":"31615290","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR54","e":"MH2728","om":"31615309","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR82","e":"MH4041","om":"20234475","ac":"Medicion de vibraciones y temp MH4041","t":"D","tp":"Emergente","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR52","e":"MH2708","om":"20234477","ac":"Medicion de vibraciones y temp MH2708 P5","t":"D","tp":"Emergente","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"23","fp":"2026-06-04","a":"AR54","e":"MH2798","om":"20234476","ac":"Medicion de vibraciones y temp MH2798 P3","t":"D","tp":"Emergente","r":1,"fe":"2026-06-04","m":"","c":0},{"s":"22","fp":"2026-05-25","a":"AR52","e":"MH2703","om":"31612317","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-25","m":"","c":0},{"s":"22","fp":"2026-05-25","a":"AR52","e":"MH2704","om":"31612318","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-25","m":"","c":0},{"s":"22","fp":"2026-05-25","a":"AR52","e":"MH2705","om":"31612319","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-25","m":"","c":0},{"s":"22","fp":"2026-05-25","a":"AR52","e":"MH2711","om":"31612320","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-25","m":"","c":0},{"s":"22","fp":"2026-05-25","a":"AR52","e":"MH27204","om":"31612321","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-25","m":"","c":0},{"s":"22","fp":"2026-05-25","a":"AR52","e":"MH27205","om":"31612322","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-25","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR50","e":"MH2702","om":"31612323","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":1},{"s":"22","fp":"2026-05-26","a":"AR50","e":"MH3201","om":"31612324","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR50","e":"MH3202","om":"31612327","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR50","e":"MH3203","om":"31612328","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR50","e":"MH3204","om":"31612329","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR50","e":"MH3205","om":"31612330","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR50","e":"MH4004","om":"31612331","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR55","e":"MH27401","om":"31612325","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":1},{"s":"22","fp":"2026-05-26","a":"AR55","e":"MH27402","om":"31612326","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-26","m":"","c":1},{"s":"22","fp":"2026-05-26","a":"AR61","e":"MH27144","om":"11048117","ac":"medición de vibraciones polea culata","t":"D","tp":"Emergente","r":1,"fe":"2026-05-26","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR61","e":"MH27100","om":"20232995","ac":"Medicion de vibraciones y temp P2 27100","t":"D","tp":"Emergente","r":1,"fe":"2026-05-26","m":"","c":0},{"s":"22","fp":"2026-05-26","a":"AR51","e":"MH2701","om":"20232996","ac":"Medicion de vibraciones y temp P10 2701","t":"D","tp":"Emergente","r":1,"fe":"2026-05-26","m":"","c":1},{"s":"22","fp":"2026-05-27","a":"AR55","e":"MH27403","om":"31612332","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-27","m":"","c":1},{"s":"22","fp":"2026-05-27","a":"AR55","e":"MH27404","om":"31612333","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-27","m":"","c":1},{"s":"22","fp":"2026-05-27","a":"AR55","e":"MH27405","om":"31591931","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-27","m":"","c":1},{"s":"22","fp":"2026-05-27","a":"AR55","e":"MH27406","om":"31612336","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-27","m":"","c":1},{"s":"22","fp":"2026-05-27","a":"AR55","e":"MH27407","om":"31612334","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-27","m":"","c":1},{"s":"22","fp":"2026-05-27","a":"AR55","e":"MH27408","om":"31612335","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-27","m":"","c":1},{"s":"22","fp":"2026-05-28","a":"AR82","e":"MH27203","om":"31612340","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-28","m":"","c":0},{"s":"22","fp":"2026-05-28","a":"AR82","e":"MH27206","om":"31612343","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-28","m":"","c":0},{"s":"22","fp":"2026-05-28","a":"AR82","e":"MH27207","om":"31612345","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-28","m":"","c":0},{"s":"22","fp":"2026-05-28","a":"AR82","e":"MH27210","om":"31612347","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-28","m":"","c":0},{"s":"22","fp":"2026-05-28","a":"AR82","e":"MH27211","om":"31612348","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-28","m":"","c":0},{"s":"22","fp":"2026-05-28","a":"AR82","e":"MH4043","om":"31612349","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-28","m":"","c":0},{"s":"22","fp":"2026-05-28","a":"AR52","e":"MH2708","om":"20233419","ac":"Medicion de vibraciones y temp P5 2708","t":"D","tp":"Emergente","r":1,"fe":"2026-05-28","m":"","c":0},{"s":"22","fp":"2026-05-28","a":"AR82","e":"AR82","om":"20233418","ac":"Instalacion de sensores AR82","t":"D","tp":"Emergente","r":1,"fe":"2026-05-28","m":"","c":0},{"s":"22","fp":"2026-05-29","a":"AR54","e":"MH27143","om":"31612350","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-29","m":"","c":0},{"s":"22","fp":"2026-05-29","a":"AR54","e":"MH27144","om":"31612352","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-29","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR53","e":"MH3223","om":"31608396","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR53","e":"MH3219","om":"31533561","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR53","e":"MH3220","om":"31533562","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR53","e":"MH3221","om":"31533563","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR53","e":"MH3222","om":"31533564","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR49","e":"MH2718","om":"31608388","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":1},{"s":"21","fp":"2026-05-18","a":"AR49","e":"MH2718A","om":"31608390","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR49","e":"MH2718B","om":"31608392","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR53","e":"MH2716","om":"31608393","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR53","e":"MH2717","om":"31608394","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR52","e":"MH2715","om":"20231802","ac":"Medicion de vibraciones y temp MH2715","t":"D","tp":"Emergente","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-18","a":"AR54","e":"MH2727","om":"20231801","ac":"Medicion de vibraciones y temp MH2727","t":"D","tp":"Emergente","r":1,"fe":"2026-05-18","m":"","c":0},{"s":"21","fp":"2026-05-19","a":"AR61","e":"MH2781","om":"31608397","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-19","m":"","c":0},{"s":"21","fp":"2026-05-19","a":"AR61","e":"MH2782","om":"31608399","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-19","m":"","c":0},{"s":"21","fp":"2026-05-19","a":"AR61","e":"MH2783","om":"31608401","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-19","m":"","c":0},{"s":"21","fp":"2026-05-19","a":"AR61","e":"MH2785","om":"31608402","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-19","m":"","c":0},{"s":"21","fp":"2026-05-19","a":"AR61","e":"MH27150","om":"31608403","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-19","m":"","c":0},{"s":"21","fp":"2026-05-19","a":"AR61","e":"MH27151","om":"31608404","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-19","m":"","c":0},{"s":"21","fp":"2026-05-20","a":"AR84","e":"MH27302","om":"31608405","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-20","m":"","c":0},{"s":"21","fp":"2026-05-20","a":"AR84","e":"MH27303","om":"31608406","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-20","m":"","c":0},{"s":"21","fp":"2026-05-20","a":"AR84","e":"MH27304","om":"31608407","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-20","m":"","c":0},{"s":"21","fp":"2026-05-20","a":"AR84","e":"MH27305","om":"31608408","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-20","m":"","c":0},{"s":"21","fp":"2026-05-20","a":"AR84","e":"MH27306","om":"31608409","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-20","m":"","c":0},{"s":"21","fp":"2026-05-20","a":"AR84","e":"MH27310","om":"31608412","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-20","m":"","c":0},{"s":"20","fp":"2026-05-11","a":"AR52","e":"MH2501","om":"31559395","ac":"MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-11","m":"","c":0},{"s":"20","fp":"2026-05-11","a":"AR82","e":"MH27212","om":"31604331","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-11","m":"","c":0},{"s":"20","fp":"2026-05-11","a":"AR52","e":"MH2715","om":"31604333","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-11","m":"","c":0},{"s":"20","fp":"2026-05-11","a":"AR82","e":"MH4041","om":"31604336","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-11","m":"","c":0},{"s":"20","fp":"2026-05-11","a":"AR82","e":"MH27209","om":"31604368","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-11","m":"","c":0},{"s":"20","fp":"2026-05-12","a":"AR61","e":"MH3252","om":"31533567","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-12","m":"","c":0},{"s":"20","fp":"2026-05-12","a":"AR61","e":"MH3253","om":"31533569","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-12","m":"","c":0},{"s":"20","fp":"2026-05-12","a":"AR61","e":"MH3254","om":"31604337","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-12","m":"","c":0},{"s":"20","fp":"2026-05-12","a":"AR61","e":"MH3255","om":"31604338","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-12","m":"","c":0},{"s":"20","fp":"2026-05-12","a":"AR61","e":"MH3256","om":"31604340","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-12","m":"","c":0},{"s":"20","fp":"2026-05-12","a":"AR61","e":"MH3257","om":"31604341","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-12","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR61","e":"MH27100","om":"31585340","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR61","e":"MH2791","om":"31604342","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR61","e":"MH2792","om":"31604343","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR61","e":"MH27101","om":"31604344","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR61","e":"MH2786","om":"31604345","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR61","e":"MH2787","om":"31604346","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR61","e":"MH2783","om":"20231017","ac":"Medicion de vibraciones y temp MH2783","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR82","e":"MH27211","om":"20231021","ac":"Medicion de vibraciones y temp MH27211","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR52","e":"MH2712","om":"20231026","ac":"Medicion de vibraciones y temp MH2712","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR51","e":"MH2701","om":"20231029","ac":"Medicion de vibraciones y temp MH2701","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":1},{"s":"20","fp":"2026-05-13","a":"AR52","e":"MH2706","om":"20231028","ac":"Medicion de vibraciones y temp MH2706","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR52","e":"MH2709","om":"20231027","ac":"Medicion de vibraciones y temp MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR52","e":"MH2713","om":"20231025","ac":"Medicion de vibraciones y temp MH2713","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR52","e":"MH2715","om":"20231024","ac":"Medicion de vibraciones y temp MH2715","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR82","e":"MH27209","om":"20231022","ac":"Medicion de vibraciones y temp MH27209","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR54","e":"MH2730","om":"20231018","ac":"Medicion de vibraciones y temp MH2730","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR54","e":"MH2727","om":"20231019","ac":"Medicion de vibraciones y temp MH2727","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR82","e":"MH27216","om":"20231020","ac":"Medicion de vibraciones y temp MH27216","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-13","a":"AR82","e":"MH27206","om":"20231023","ac":"Medicion de vibraciones y temp MH27206","t":"D","tp":"Emergente","r":1,"fe":"2026-05-13","m":"","c":0},{"s":"20","fp":"2026-05-14","a":"AR52","e":"MH3102","om":"31604347","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-14","m":"","c":0},{"s":"20","fp":"2026-05-14","a":"AR52","e":"MH3103","om":"31604348","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-14","m":"","c":0},{"s":"20","fp":"2026-05-14","a":"AR52","e":"MH2720","om":"31604349","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-14","m":"","c":0},{"s":"20","fp":"2026-05-14","a":"AR52","e":"MH2721","om":"31604360","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-14","m":"","c":0},{"s":"20","fp":"2026-05-14","a":"AR82","e":"MH3104","om":"31604361","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-14","m":"","c":0},{"s":"20","fp":"2026-05-14","a":"AR82","e":"MH3105","om":"31604362","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-14","m":"","c":0},{"s":"20","fp":"2026-05-14","a":"AR54","e":"MH2726","om":"20231214","ac":"Medicion de vibraciones y temp MH2726 P1","t":"D","tp":"Emergente","r":1,"fe":"2026-05-14","m":"","c":0},{"s":"20","fp":"2026-05-14","a":"AR82","e":"MH3321","om":"20231215","ac":"Medicion de termografia MH3321","t":"D","tp":"Emergente","r":1,"fe":"2026-05-14","m":"","c":0},{"s":"20","fp":"2026-05-15","a":"AR51","e":"MH3101","om":"31604363","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-15","m":"","c":0},{"s":"20","fp":"2026-05-15","a":"AR54","e":"MH2727","om":"20231287","ac":"Medicion de vibraciones y temp MH2727","t":"D","tp":"Emergente","r":1,"fe":"2026-05-15","m":"","c":0},{"s":"20","fp":"2026-05-15","a":"AR51","e":"MH2401","om":"31604364","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.1° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-05-15","m":"","c":1},{"s":"19","fp":"2026-05-04","a":"AR53","e":"MH3212","om":"31533554","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-04","a":"AR53","e":"MH3213","om":"31533555","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-04","a":"AR53","e":"MH3216","om":"31533558","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-04","a":"AR53","e":"MH3217","om":"31533559","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-04","a":"AR53","e":"MH3218","om":"31533560","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-04","a":"AR52","e":"MH2708","om":"31601206","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-04","a":"AR52","e":"MH4005","om":"31601207","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-04","a":"AR52","e":"MH2712","om":"31601208","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-04","a":"AR61","e":"MH27101","om":"11044272","ac":"Instalacion de sensores V&T 27101 (Pulley deflectora y contrapeso)","t":"D","tp":"Programada","r":1,"fe":"2026-05-04","m":"","c":0},{"s":"19","fp":"2026-05-05","a":"AR82","e":"MH27208","om":"31601209","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-05","m":"","c":0},{"s":"19","fp":"2026-05-05","a":"AR82","e":"MH27213","om":"31601210","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-05","m":"","c":0},{"s":"19","fp":"2026-05-05","a":"AR82","e":"MH27214","om":"31601211","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-05","m":"","c":0},{"s":"19","fp":"2026-05-05","a":"AR82","e":"MH27215","om":"31601212","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-05","m":"","c":0},{"s":"19","fp":"2026-05-05","a":"AR82","e":"MH27220","om":"31601213","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-05","m":"","c":0},{"s":"19","fp":"2026-05-05","a":"AR82","e":"MH4042","om":"31601214","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-05","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH3265","om":"31533612","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH3266","om":"31533619","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH3267","om":"31533626","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH2793","om":"31601215","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH2795","om":"31601216","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_ 30D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH2796","om":"31601217","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH2797","om":"31601218","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH2798","om":"31601219","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-06","a":"AR61","e":"MH2799","om":"31601220","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-06","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH3262","om":"31533591","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH3263","om":"31533598","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH3264","om":"31533605","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH27100A","om":"31601221","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH27100B","om":"31601222","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH2780","om":"31601223","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH2788","om":"31601224","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH2790","om":"31601225","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"19","fp":"2026-05-07","a":"AR61","e":"MH3120","om":"31601226","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-05-07","m":"","c":0},{"s":"18","fp":"2026-04-27","a":"AR52","e":"MH2706","om":"31597502","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-27","m":"","c":0},{"s":"18","fp":"2026-04-27","a":"AR52","e":"MH27204","om":"31597512","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-27","m":"","c":0},{"s":"18","fp":"2026-04-27","a":"AR52","e":"MH27205","om":"31597513","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-27","m":"","c":0},{"s":"18","fp":"2026-04-27","a":"AR52","e":"MH2713","om":"31597514","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-27","m":"","c":0},{"s":"18","fp":"2026-04-27","a":"AR52","e":"MH2714","om":"31597515","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-27","m":"","c":0},{"s":"18","fp":"2026-04-27","a":"AR52","e":"MH2709","om":"31597517","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-27","m":"","c":0},{"s":"18","fp":"2026-04-27","a":"AR61","e":"MH27101","om":"11042522","ac":"Instalacion de sensores V&T en 27101","t":"D","tp":"Programada","r":0,"fe":"","m":"No realizada debido a manlift indicaba desnivel por lo que se bloqueaba","c":0},{"s":"18","fp":"2026-04-28","a":"AR55","e":"MH3142","om":"31597589","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-28","m":"","c":0},{"s":"18","fp":"2026-04-28","a":"AR51","e":"MH4001","om":"31597519","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-28","m":"","c":0},{"s":"18","fp":"2026-04-28","a":"AR51","e":"MH2701","om":"31597521","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-28","m":"","c":1},{"s":"18","fp":"2026-04-28","a":"AR55","e":"MH2741","om":"31597522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-28","m":"","c":1},{"s":"18","fp":"2026-04-28","a":"AR55","e":"MH3141","om":"31597569","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-28","m":"","c":0},{"s":"18","fp":"2026-04-28","a":"AR61","e":"MH2781","om":"20228767","ac":"Medicion de vibraciones y temp MH2781","t":"D","tp":"Emergente","r":1,"fe":"2026-04-28","m":"","c":0},{"s":"18","fp":"2026-04-29","a":"AR61","e":"MH3268","om":"31533633","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-29","m":"","c":0},{"s":"18","fp":"2026-04-29","a":"AR61","e":"MH3269","om":"31533640","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-29","m":"","c":0},{"s":"18","fp":"2026-04-29","a":"AR61","e":"MH3270","om":"31533647","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-29","m":"","c":0},{"s":"18","fp":"2026-04-29","a":"AR61","e":"MH3271","om":"31533654","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-29","m":"","c":0},{"s":"18","fp":"2026-04-29","a":"AR61","e":"MH3280","om":"31533656","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-29","m":"","c":0},{"s":"18","fp":"2026-04-29","a":"AR54","e":"MH2724","om":"31594123","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-29","m":"","c":0},{"s":"18","fp":"2026-04-29","a":"AR54","e":"MH2727","om":"31597590","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-29","m":"","c":0},{"s":"18","fp":"2026-04-29","a":"AR54","e":"MH2726","om":"31597591","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-29","m":"","c":0},{"s":"18","fp":"2026-04-30","a":"AR54","e":"MH2728","om":"31597592","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-30","m":"","c":0},{"s":"18","fp":"2026-04-30","a":"AR54","e":"MH2729","om":"31597594","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-30","m":"","c":0},{"s":"18","fp":"2026-04-30","a":"AR54","e":"MH2730","om":"31597595","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-30","m":"","c":0},{"s":"18","fp":"2026-04-30","a":"AR54","e":"MH3001","om":"31597596","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-30","m":"","c":0},{"s":"18","fp":"2026-04-30","a":"AR54","e":"MH27136","om":"31597597","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-30","m":"","c":0},{"s":"18","fp":"2026-04-30","a":"AR54","e":"MH27138","om":"31597598","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-30","m":"","c":0},{"s":"18","fp":"2026-04-30","a":"AR61","e":"MH27100A","om":"20228768","ac":"Medicion de vibraciones y temp MH27100A","t":"D","tp":"Emergente","r":1,"fe":"2026-04-30","m":"","c":0},{"s":"17","fp":"2026-04-20","a":"AR49","e":"MH2718","om":"31594087","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-20","m":"","c":1},{"s":"17","fp":"2026-04-20","a":"AR49","e":"MH2718A","om":"31594088","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-20","m":"","c":0},{"s":"17","fp":"2026-04-20","a":"AR49","e":"MH2718B","om":"31594089","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-20","m":"","c":0},{"s":"17","fp":"2026-04-20","a":"AR50","e":"MH4004","om":"31594092","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-20","m":"","c":0},{"s":"17","fp":"2026-04-20","a":"AR50","e":"MH2702","om":"31594093","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-20","m":"","c":1},{"s":"17","fp":"2026-04-20","a":"AR61","e":"MH27101","om":"11042522","ac":"Instalacion de sensores V&T en 27101","t":"D","tp":"Programada","r":0,"fe":"","m":"No realizada debido a manlift indicaba desnivel por lo que se bloqueaba","c":0},{"s":"17","fp":"2026-04-21","a":"AR82","e":"MH27203","om":"31594103","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-21","m":"","c":0},{"s":"17","fp":"2026-04-21","a":"AR82","e":"MH27206","om":"31594104","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-21","m":"","c":0},{"s":"17","fp":"2026-04-21","a":"AR82","e":"MH27207","om":"31594105","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-21","m":"","c":0},{"s":"17","fp":"2026-04-21","a":"AR82","e":"MH27210","om":"31594107","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-21","m":"","c":0},{"s":"17","fp":"2026-04-21","a":"AR82","e":"MH27211","om":"31594108","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-21","m":"","c":0},{"s":"17","fp":"2026-04-21","a":"AR82","e":"MH27216","om":"31594110","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-21","m":"","c":0},{"s":"17","fp":"2026-04-22","a":"AR84","e":"MH27302","om":"31594111","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-22","m":"","c":0},{"s":"17","fp":"2026-04-22","a":"AR84","e":"MH27303","om":"31594112","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-22","m":"","c":0},{"s":"17","fp":"2026-04-22","a":"AR84","e":"MH27304","om":"31594113","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-22","m":"","c":0},{"s":"17","fp":"2026-04-22","a":"AR84","e":"MH27305","om":"31594114","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-22","m":"","c":0},{"s":"17","fp":"2026-04-22","a":"AR84","e":"MH27310","om":"31594116","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-22","m":"","c":0},{"s":"17","fp":"2026-04-22","a":"AR84","e":"MH27306","om":"31594118","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-22","m":"","c":0},{"s":"17","fp":"2026-04-22","a":"AR52","e":"MH2713","om":"20227732","ac":"Medicion de vibraciones y temp MH2713","t":"D","tp":"Emergente","r":1,"fe":"2026-04-22","m":"","c":0},{"s":"17","fp":"2026-04-23","a":"AR82","e":"MH27219","om":"31594120","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-23","m":"","c":0},{"s":"17","fp":"2026-04-23","a":"AR52","e":"MH2704","om":"31594124","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-23","m":"","c":0},{"s":"17","fp":"2026-04-23","a":"AR52","e":"MH2703","om":"31594125","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-23","m":"","c":0},{"s":"17","fp":"2026-04-23","a":"AR52","e":"MH2711","om":"31594126","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-23","m":"","c":0},{"s":"17","fp":"2026-04-23","a":"AR82","e":"MH4044","om":"31594127","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-23","m":"","c":0},{"s":"17","fp":"2026-04-23","a":"AR52","e":"MH2705","om":"31594129","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-23","m":"","c":0},{"s":"16","fp":"2026-04-13","a":"AR55","e":"MH27401","om":"31540262","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-13","m":"","c":1},{"s":"16","fp":"2026-04-13","a":"AR55","e":"MH27402","om":"31533496","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-13","m":"","c":1},{"s":"16","fp":"2026-04-13","a":"AR55","e":"MH27403","om":"31591928","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-13","m":"","c":1},{"s":"16","fp":"2026-04-13","a":"AR55","e":"MH27404","om":"31591929","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-13","m":"","c":1},{"s":"16","fp":"2026-04-13","a":"AR55","e":"MH27405","om":"31591930","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-13","m":"","c":1},{"s":"16","fp":"2026-04-13","a":"AR55","e":"MH27406","om":"31591933","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-13","m":"","c":1},{"s":"16","fp":"2026-04-14","a":"AR82","e":"MH3104","om":"31591934","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-14","m":"","c":0},{"s":"16","fp":"2026-04-14","a":"AR82","e":"MH3105","om":"31591935","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-14","m":"","c":0},{"s":"16","fp":"2026-04-14","a":"AR61","e":"MH27100A","om":"20225787","ac":"Medicion de vibraciones y temp MH27100A","t":"D","tp":"Emergente","r":1,"fe":"2026-04-14","m":"","c":0},{"s":"16","fp":"2026-04-14","a":"AR52","e":"MH2705","om":"20226524","ac":"Instalacion de sensores V&T 2705 P2 P4","t":"D","tp":"Emergente","r":1,"fe":"2026-04-14","m":"","c":0},{"s":"16","fp":"2026-04-15","a":"AR61","e":"MH2781","om":"31580282","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-16","m":"","c":0},{"s":"16","fp":"2026-04-15","a":"AR61","e":"MH2782","om":"31591936","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-16","m":"","c":0},{"s":"16","fp":"2026-04-15","a":"AR61","e":"MH2783","om":"31591937","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-16","m":"","c":0},{"s":"16","fp":"2026-04-15","a":"AR61","e":"MH2785","om":"31591940","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-16","m":"","c":0},{"s":"16","fp":"2026-04-15","a":"AR61","e":"MH2786","om":"31591941","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-14","m":"","c":0},{"s":"16","fp":"2026-04-15","a":"AR61","e":"MH2787","om":"31591942","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-04-16","m":"","c":0},{"s":"16","fp":"2026-04-15","a":"AR61","e":"MH2726","om":"20226687","ac":"Medicion de vibraciones y temp MH2726","t":"D","tp":"Emergente","r":1,"fe":"2026-04-15","m":"","c":0},{"s":"16","fp":"2026-04-16","a":"AR54","e":"MH27153","om":"31540241","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-16","m":"","c":0},{"s":"16","fp":"2026-04-16","a":"AR61","e":"MH27120","om":"31591946","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-17","m":"","c":0},{"s":"16","fp":"2026-04-16","a":"AR61","e":"MH27150","om":"31591947","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-17","m":"","c":0},{"s":"16","fp":"2026-04-16","a":"AR61","e":"MH27151","om":"31591948","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-17","m":"","c":0},{"s":"16","fp":"2026-04-16","a":"AR53","e":"MH2716","om":"31591949","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-16","m":"","c":0},{"s":"16","fp":"2026-04-16","a":"AR53","e":"MH2717","om":"31591950","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-16","m":"","c":0},{"s":"16","fp":"2026-04-17","a":"AR55","e":"MH27407","om":"31591951","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-17","m":"","c":1},{"s":"16","fp":"2026-04-17","a":"AR55","e":"MH27408","om":"31591952","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-17","m":"","c":1},{"s":"15","fp":"2026-04-06","a":"AR50","e":"MH3201","om":"31533530","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR50","e":"MH3202","om":"31533532","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR50","e":"MH3203","om":"31533534","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR50","e":"MH3204","om":"31533536","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR50","e":"MH3205","om":"31533538","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR52","e":"MH3102","om":"31585321","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR52","e":"MH3103","om":"31585322","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR82","e":"MH27206","om":"20225270","ac":"Medicion de vibraciones y temp MH27206","t":"D","tp":"Emergente","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR82","e":"MH27216","om":"20225269","ac":"Medicion de vibraciones y temp MH27216","t":"D","tp":"Emergente","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-06","a":"AR54","e":"MH2723","om":"20219097","ac":"Medir vibraciones y termografias MH2723","t":"D","tp":"Emergente","r":1,"fe":"2026-04-06","m":"","c":0},{"s":"15","fp":"2026-04-07","a":"AR61","e":"MH2793","om":"31585323","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-04-07","m":"","c":0},{"s":"15","fp":"2026-04-07","a":"AR61","e":"MH2795","om":"31585326","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_ 30D","t":"D","tp":"Programada","r":1,"fe":"2026-04-07","m":"","c":0},{"s":"15","fp":"2026-04-07","a":"AR61","e":"MH2796","om":"31585328","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-04-07","m":"","c":0},{"s":"15","fp":"2026-04-07","a":"AR61","e":"MH2797","om":"31583239","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-04-07","m":"","c":0},{"s":"15","fp":"2026-04-07","a":"AR61","e":"MH2798","om":"31585330","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-07","m":"","c":0},{"s":"15","fp":"2026-04-07","a":"AR61","e":"MH2799","om":"31585332","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-07","m":"","c":0},{"s":"15","fp":"2026-04-08","a":"AR54","e":"MH27137","om":"31533453","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo detenido fuera de linea","c":0},{"s":"15","fp":"2026-04-08","a":"AR54","e":"MH27144","om":"31533459","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-08","m":"","c":0},{"s":"15","fp":"2026-04-08","a":"AR54","e":"MH27134","om":"31540234","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-08","m":"","c":0},{"s":"15","fp":"2026-04-08","a":"AR54","e":"MH27135","om":"31540235","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-08","m":"","c":0},{"s":"15","fp":"2026-04-08","a":"AR61","e":"MH2791","om":"31585338","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-08","m":"","c":0},{"s":"15","fp":"2026-04-08","a":"AR61","e":"MH2792","om":"31585339","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-08","m":"","c":0},{"s":"15","fp":"2026-04-09","a":"AR61","e":"MH27100","om":"11040811","ac":"Seguimiento de medicion de vibraciones y temp MH27100","t":"D","tp":"Programada","r":1,"fe":"2026-04-09","m":"","c":0},{"s":"15","fp":"2026-04-09","a":"AR52","e":"MH2720","om":"31585341","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-09","m":"","c":0},{"s":"15","fp":"2026-04-09","a":"AR52","e":"MH2721","om":"31585342","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-09","m":"","c":0},{"s":"15","fp":"2026-04-09","a":"AR51","e":"MH2401","om":"31585343","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.1° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-04-09","m":"","c":1},{"s":"15","fp":"2026-04-09","a":"AR51","e":"MH3101","om":"31585344","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-09","m":"","c":0},{"s":"15","fp":"2026-04-09","a":"AR61","e":"MH2780","om":"20225786","ac":"Medicion de temp cto motriz MH2780","t":"D","tp":"Emergente","r":1,"fe":"2026-04-09","m":"","c":0},{"s":"15","fp":"2026-04-09","a":"AR61","e":"MH27100A","om":"20225787","ac":"Medicion de vibraciones y temp MH27100A","t":"D","tp":"Emergente","r":0,"fe":"","m":"Equipo detenido , sin posibilidad de arranque en vacio","c":0},{"s":"15","fp":"2026-04-09","a":"AR61","e":"MH27101","om":"11034263","ac":"MH-27101 Realizar Medición de vibración (polea P5 con golpeteo)","t":"D","tp":"Programada","r":1,"fe":"2026-04-09","m":"","c":0},{"s":"14","fp":"2026-03-30","a":"AR82","e":"MH27212","om":"31582053","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-30","m":"","c":0},{"s":"14","fp":"2026-03-30","a":"AR82","e":"MH27213","om":"31582057","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-30","m":"","c":0},{"s":"14","fp":"2026-03-30","a":"AR82","e":"MH27214","om":"31582059","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-30","m":"","c":0},{"s":"14","fp":"2026-03-30","a":"AR82","e":"MH27215","om":"31582061","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-30","m":"","c":0},{"s":"14","fp":"2026-03-30","a":"AR82","e":"MH27220","om":"31582062","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-30","m":"","c":0},{"s":"14","fp":"2026-03-30","a":"AR82","e":"MH27208","om":"31582063","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-30","m":"","c":0},{"s":"14","fp":"2026-03-31","a":"AR82","e":"MH4043","om":"31533676","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-31","m":"","c":0},{"s":"14","fp":"2026-03-31","a":"AR52","e":"MH2712","om":"31578786","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-31","m":"","c":0},{"s":"14","fp":"2026-03-31","a":"AR52","e":"MH2708","om":"31582065","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-31","m":"","c":0},{"s":"14","fp":"2026-03-31","a":"AR52","e":"MH2709","om":"31582066","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-31","m":"","c":0},{"s":"14","fp":"2026-03-31","a":"AR52","e":"MH4005","om":"31582070","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-31","m":"","c":0},{"s":"14","fp":"2026-03-31","a":"AR82","e":"MH4045","om":"31582072","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-31","m":"","c":0},{"s":"14","fp":"2026-03-31","a":"AR54","e":"MH27142","om":"20224353","ac":"Medicion de vibraciones y temp MH27142","t":"D","tp":"Emergente","r":1,"fe":"2026-03-31","m":"","c":0},{"s":"14","fp":"2026-03-31","a":"AR52","e":"MH2721","om":"20224354","ac":"Medicion de vibraciones y temp MH2721","t":"D","tp":"Emergente","r":1,"fe":"2026-03-31","m":"","c":0},{"s":"14","fp":"2026-04-01","a":"AR61","e":"MH27100A","om":"31582074","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-01","m":"","c":0},{"s":"14","fp":"2026-04-01","a":"AR61","e":"MH27100B","om":"31582077","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-01","m":"","c":0},{"s":"14","fp":"2026-04-01","a":"AR82","e":"MH3321","om":"31582079","ac":"ANALISIS.VIBR/TERMOG.MON.HARN.EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-01","m":"","c":0},{"s":"14","fp":"2026-04-01","a":"AR82","e":"MH3322","om":"31582080","ac":"ANALISIS.VIBR/TERMOG.MON.HARN.EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-01","m":"","c":0},{"s":"14","fp":"2026-04-01","a":"AR82","e":"MH3323","om":"31582082","ac":"ANALISIS.VIBR/TERMOG.MON.HARN.EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-01","m":"","c":0},{"s":"14","fp":"2026-04-01","a":"AR82","e":"MH3324","om":"31582085","ac":"ANALISIS.VIBR/TERMOG.MON.HARN.EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-01","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR61","e":"MH3121","om":"31533525","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo sin posibilidad de arranque por temas de polucion","c":0},{"s":"14","fp":"2026-04-02","a":"AR61","e":"MH2790","om":"31582090","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-02","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR61","e":"MH2788","om":"31582092","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-02","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR61","e":"MH2780","om":"31582094","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-02","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR61","e":"MH27100","om":"31582095","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-02","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR61","e":"MH3120","om":"31582096","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-04-02","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR52","e":"MH2713","om":"20224743","ac":"Med vibraciones y temp MH2713 P4 P2 P5","t":"D","tp":"Emergente","r":1,"fe":"2026-04-02","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR52","e":"MH2714","om":"20224742","ac":"Med vibraciones y temp MH2714 P4 P5","t":"D","tp":"Emergente","r":1,"fe":"2026-04-02","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR52","e":"MH2721","om":"20224740","ac":"Med vibraciones y temp MH2721 p2","t":"D","tp":"Emergente","r":1,"fe":"2026-04-02","m":"","c":0},{"s":"14","fp":"2026-04-02","a":"AR49","e":"MH2718","om":"20224741","ac":"Med vibraciones y temp MH2718 P1","t":"D","tp":"Emergente","r":1,"fe":"2026-04-02","m":"","c":1},{"s":"13","fp":"2026-03-23","a":"AR52","e":"MH2713","om":"31578787","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-23","m":"","c":0},{"s":"13","fp":"2026-03-23","a":"AR52","e":"MH2714","om":"31578788","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-23","m":"","c":0},{"s":"13","fp":"2026-03-23","a":"AR54","e":"MH3001","om":"31578790","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-23","m":"","c":0},{"s":"13","fp":"2026-03-23","a":"AR54","e":"MH2724","om":"31578791","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-23","m":"","c":0},{"s":"13","fp":"2026-03-23","a":"AR52","e":"MH2709","om":"20223086","ac":"Medicion de vibraciones y temp MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-03-23","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3262","om":"31533589","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3263","om":"31533596","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3264","om":"31533603","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3265","om":"31533610","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3266","om":"31533617","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3267","om":"31533624","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3268","om":"31533631","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3269","om":"31533638","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3270","om":"31533645","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR61","e":"MH3271","om":"31533652","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR54","e":"MH2726","om":"31578792","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR54","e":"MH2727","om":"31578793","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-24","a":"AR54","e":"MH27153","om":"20223316","ac":"Medicion de vibraciones y temp MH27153","t":"D","tp":"Emergente","r":1,"fe":"2026-03-24","m":"","c":0},{"s":"13","fp":"2026-03-25","a":"AR82","e":"AR82","om":"11022066","ac":"Instalar sensores vibracion y temp AR82","t":"D","tp":"Programada","r":1,"fe":"2026-03-25","m":"","c":0},{"s":"13","fp":"2026-03-25","a":"AR52","e":"AR52","om":"11037933","ac":"Instalar sensores vibración y temperatur","t":"D","tp":"Programada","r":1,"fe":"2026-03-25","m":"","c":0},{"s":"13","fp":"2026-03-25","a":"AR52","e":"MH2712","om":"20219444","ac":"Medir vib y temp descansos MH2712","t":"D","tp":"Emergente","r":1,"fe":"2026-03-25","m":"","c":0},{"s":"13","fp":"2026-03-26","a":"AR49","e":"MH4069","om":"31526353","ac":"TERM VIBR MON SUP POLVO MH4069 EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo detenido","c":0},{"s":"13","fp":"2026-03-26","a":"AR55","e":"MH3142","om":"31533528","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-26","m":"","c":0},{"s":"13","fp":"2026-03-26","a":"AR55","e":"MH3141","om":"31540280","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-26","m":"","c":0},{"s":"13","fp":"2026-03-26","a":"AR55","e":"MH2741","om":"31578794","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-26","m":"","c":1},{"s":"13","fp":"2026-03-26","a":"AR84","e":"MH27310","om":"20223692","ac":"Medicion de vibraciones y temp MH27310","t":"D","tp":"Emergente","r":1,"fe":"2026-03-26","m":"","c":0},{"s":"13","fp":"2026-03-26","a":"AR54","e":"MH27143","om":"20223691","ac":"Medicion de vibraciones y temp MH27143","t":"D","tp":"Emergente","r":1,"fe":"2026-03-26","m":"","c":0},{"s":"13","fp":"2026-03-26","a":"AR61","e":"MH2798","om":"20223712","ac":"Medicion de vibraciones y temp MH2798","t":"D","tp":"Emergente","r":1,"fe":"2026-03-26","m":"","c":0},{"s":"12","fp":"2026-03-16","a":"AR52","e":"MH2704","om":"31575150","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-16","m":"","c":0},{"s":"12","fp":"2026-03-16","a":"AR49","e":"MH2718","om":"31575151","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-16","m":"","c":1},{"s":"12","fp":"2026-03-16","a":"AR49","e":"MH2718A","om":"31575152","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-16","m":"","c":0},{"s":"12","fp":"2026-03-16","a":"AR49","e":"MH2718B","om":"31575153","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-16","m":"","c":0},{"s":"12","fp":"2026-03-16","a":"AR52","e":"MH2709","om":"20220319","ac":"Medir vib y temp conjunto motriz MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-03-16","m":"","c":0},{"s":"12","fp":"2026-03-16","a":"AR52","e":"MH2709","om":"20220980","ac":"Medir vibraciones reductor MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-03-16","m":"","c":0},{"s":"12","fp":"2026-03-16","a":"AR52","e":"M22402","om":"20222073","ac":"Medir vib y temp motor M2 2402","t":"D","tp":"Emergente","r":1,"fe":"2026-03-16","m":"","c":0},{"s":"12","fp":"2026-03-17","a":"AR82","e":"MH4044","om":"31533677","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-17","m":"","c":0},{"s":"12","fp":"2026-03-17","a":"AR82","e":"MH27206","om":"31575155","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-17","m":"","c":0},{"s":"12","fp":"2026-03-17","a":"AR82","e":"MH27207","om":"31575157","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-17","m":"","c":0},{"s":"12","fp":"2026-03-17","a":"AR82","e":"MH27210","om":"31575159","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-17","m":"","c":0},{"s":"12","fp":"2026-03-18","a":"AR52","e":"MH2705","om":"31575185","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-18","m":"","c":0},{"s":"12","fp":"2026-03-18","a":"AR52","e":"MH2706","om":"31575186","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-18","m":"","c":0},{"s":"12","fp":"2026-03-18","a":"AR52","e":"MH2711","om":"31575207","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-18","m":"","c":0},{"s":"12","fp":"2026-03-18","a":"AR52","e":"MH2703","om":"31575248","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-18","m":"","c":0},{"s":"12","fp":"2026-03-19","a":"AR54","e":"MH2723","om":"31533477","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo detenido. sin posibilidad de arranque debido a que es equipo de emergencia.","c":0},{"s":"12","fp":"2026-03-19","a":"AR54","e":"MH2728","om":"31575283","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-19","m":"","c":0},{"s":"12","fp":"2026-03-19","a":"AR54","e":"MH2729","om":"31575290","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-19","m":"","c":0},{"s":"12","fp":"2026-03-19","a":"AR54","e":"MH2730","om":"31575291","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-19","m":"","c":0},{"s":"12","fp":"2026-03-20","a":"AR52","e":"MH27204","om":"31575292","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-20","m":"","c":0},{"s":"12","fp":"2026-03-20","a":"AR52","e":"MH27205","om":"31575305","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-20","m":"","c":0},{"s":"11","fp":"2026-03-09","a":"AR54","e":"MH27133","om":"31533440","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-09","m":"","c":0},{"s":"11","fp":"2026-03-09","a":"AR54","e":"MH27134","om":"31533444","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-09","m":"","c":0},{"s":"11","fp":"2026-03-09","a":"AR55","e":"MH27401","om":"31533495","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-09","m":"","c":1},{"s":"11","fp":"2026-03-09","a":"AR55","e":"MH27402","om":"31540263","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-09","m":"","c":1},{"s":"11","fp":"2026-03-09","a":"AR55","e":"MH27403","om":"31540264","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-09","m":"","c":1},{"s":"11","fp":"2026-03-09","a":"AR55","e":"MH27404","om":"31540265","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-09","m":"","c":1},{"s":"11","fp":"2026-03-09","a":"AR54","e":"MH2728","om":"20221037","ac":"Medir vib y temp conjunto motriz MH2728","t":"D","tp":"Emergente","r":1,"fe":"2026-03-09","m":"","c":0},{"s":"11","fp":"2026-03-09","a":"AR54","e":"MH27135","om":"20221036","ac":"Medir vib y temp conjunto motriz MH27135","t":"D","tp":"Emergente","r":1,"fe":"2026-03-09","m":"","c":0},{"s":"11","fp":"2026-03-10","a":"AR84","e":"MH27306","om":"31495341","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-10","m":"","c":0},{"s":"11","fp":"2026-03-10","a":"AR84","e":"MH3130","om":"31533526","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-10","m":"","c":0},{"s":"11","fp":"2026-03-10","a":"AR84","e":"MH27305","om":"31569655","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-10","m":"","c":0},{"s":"11","fp":"2026-03-10","a":"AR84","e":"MH27304","om":"31569656","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-10","m":"","c":0},{"s":"11","fp":"2026-03-10","a":"AR84","e":"MH27303","om":"31569657","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-10","m":"","c":0},{"s":"11","fp":"2026-03-10","a":"AR84","e":"MH27302","om":"31569658","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-10","m":"","c":0},{"s":"11","fp":"2026-03-11","a":"AR54","e":"MH27141","om":"31526350","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-11","m":"","c":0},{"s":"11","fp":"2026-03-11","a":"AR54","e":"MH27135","om":"31533448","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-11","m":"","c":0},{"s":"11","fp":"2026-03-11","a":"AR54","e":"MH27136","om":"31533452","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-11","m":"","c":0},{"s":"11","fp":"2026-03-11","a":"AR54","e":"MH27138","om":"31533457","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-11","m":"","c":0},{"s":"11","fp":"2026-03-11","a":"AR54","e":"MH27143","om":"31533458","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-11","m":"","c":0},{"s":"11","fp":"2026-03-11","a":"AR54","e":"MH2728","om":"20221333","ac":"Medir vib y temp conjunto motriz MH2728","t":"D","tp":"Emergente","r":1,"fe":"2026-03-11","m":"","c":0},{"s":"11","fp":"2026-03-12","a":"AR55","e":"MH27405","om":"31533499","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-12","m":"","c":1},{"s":"11","fp":"2026-03-12","a":"AR55","e":"MH27406","om":"31533500","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-12","m":"","c":1},{"s":"11","fp":"2026-03-12","a":"AR55","e":"MH27407","om":"31540268","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-12","m":"","c":1},{"s":"11","fp":"2026-03-12","a":"AR55","e":"MH27408","om":"31540269","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-12","m":"","c":1},{"s":"11","fp":"2026-03-12","a":"AR51","e":"MH2701","om":"31569659","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-12","m":"","c":1},{"s":"11","fp":"2026-03-12","a":"AR82","e":"MH27216","om":"20221481","ac":"Medir vib y temp motor MH27216","t":"D","tp":"Emergente","r":1,"fe":"2026-03-12","m":"","c":0},{"s":"10","fp":"2026-03-02","a":"AR52","e":"MH2704","om":"11030331","ac":"Medicion de vibraciones y termografía en polea cola N°2.","t":"D","tp":"Programada","r":1,"fe":"2026-03-02","m":"","c":0},{"s":"10","fp":"2026-03-02","a":"AR50","e":"MH2702","om":"31566877","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-02","m":"","c":1},{"s":"10","fp":"2026-03-02","a":"AR52","e":"MH3103","om":"31566878","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-02","m":"","c":0},{"s":"10","fp":"2026-03-02","a":"AR52","e":"MH3102","om":"31566895","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-02","m":"","c":0},{"s":"10","fp":"2026-03-02","a":"AR52","e":"MH2720","om":"31566896","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-02","m":"","c":0},{"s":"10","fp":"2026-03-02","a":"AR52","e":"MH2721","om":"31566897","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-02","m":"","c":0},{"s":"10","fp":"2026-03-02","a":"AR52","e":"MH2501","om":"20219768","ac":"Control temperaturas prensa MH2501","t":"D","tp":"Emergente","r":1,"fe":"2026-03-02","m":"ACTIVIDAD DE MONITOREO CONTINUO","c":0},{"s":"10","fp":"2026-03-03","a":"AR61","e":"MH27120","om":"31533439","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-03","m":"","c":0},{"s":"10","fp":"2026-03-03","a":"AR84","e":"MH27310","om":"31533494","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-03","m":"","c":0},{"s":"10","fp":"2026-03-03","a":"AR61","e":"MH2787","om":"31540271","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-03-03","m":"","c":0},{"s":"10","fp":"2026-03-03","a":"AR61","e":"MH2786","om":"31566898","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-03","m":"","c":0},{"s":"10","fp":"2026-03-03","a":"AR61","e":"MH27101","om":"31566899","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-04","m":"","c":0},{"s":"10","fp":"2026-03-04","a":"AR61","e":"MH2781","om":"11027610","ac":"Medición de vibración y termografia (ruido anormal unidad motriz).","t":"D","tp":"Programada","r":1,"fe":"2026-03-04","m":"","c":0},{"s":"10","fp":"2026-03-04","a":"AR61","e":"MH2782","om":"31566900","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-04","m":"","c":0},{"s":"10","fp":"2026-03-04","a":"AR61","e":"MH2783","om":"31566901","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-04","m":"","c":0},{"s":"10","fp":"2026-03-04","a":"AR61","e":"MH2785","om":"31566902","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-04","m":"","c":0},{"s":"10","fp":"2026-03-04","a":"AR61","e":"MH27150","om":"31566903","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-04","m":"","c":0},{"s":"10","fp":"2026-03-04","a":"AR61","e":"MH27151","om":"31566904","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-04","m":"","c":0},{"s":"10","fp":"2026-03-05","a":"AR82","e":"MH27203","om":"31567036","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-05","m":"","c":0},{"s":"10","fp":"2026-03-05","a":"AR82","e":"MH27216","om":"31567037","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-05","m":"","c":0},{"s":"10","fp":"2026-03-05","a":"AR82","e":"MH3104","om":"31567038","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-05","m":"","c":0},{"s":"10","fp":"2026-03-05","a":"AR82","e":"MH3105","om":"31567039","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-05","m":"","c":0},{"s":"10","fp":"2026-03-05","a":"AR82","e":"MH27219","om":"31567120","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-05","m":"","c":0},{"s":"10","fp":"2026-03-05","a":"AR52","e":"MH2709","om":"20220446","ac":"Realizar END componentes MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-03-05","m":"","c":0},{"s":"10","fp":"2026-03-05","a":"AR82","e":"MH27211","om":"31567126","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-05","m":"","c":0},{"s":"10","fp":"2026-03-06","a":"AR53","e":"MH2716","om":"31567034","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-06","m":"","c":0},{"s":"10","fp":"2026-03-06","a":"AR53","e":"MH2717","om":"31567035","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-03-06","m":"","c":0},{"s":"10","fp":"2026-03-06","a":"AR52","e":"MH2709","om":"20220537","ac":"Medic. vibraciones Motriz MH2709","t":"D","tp":"Emergente","r":1,"fe":"2026-03-06","m":"","c":0},{"s":"09","fp":"2026-02-23","a":"AR82","e":"MH4042","om":"31509885","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S debido a falla de valvula","c":0},{"s":"09","fp":"2026-02-23","a":"AR51","e":"MH2401","om":"31533431","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.1° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"","m":"","c":1},{"s":"09","fp":"2026-02-23","a":"AR51","e":"MH3101","om":"31533520","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-23","m":"","c":0},{"s":"09","fp":"2026-02-23","a":"AR82","e":"MH3287","om":"31533658","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-23","m":"","c":0},{"s":"09","fp":"2026-02-23","a":"AR82","e":"MH3288","om":"31533661","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"","m":"","c":0},{"s":"09","fp":"2026-02-23","a":"AR82","e":"MH4043","om":"31533676","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo no operativo, depende de carga de AR82 para que este en funcionamiento, Al momento de realizar mediciones equipo se detiene en reiteradas ocaciones.","c":0},{"s":"09","fp":"2026-02-23","a":"AR82","e":"MH4044","om":"31533677","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S debido a falla de valvula","c":0},{"s":"09","fp":"2026-02-23","a":"AR54","e":"MH2730","om":"20219102","ac":"Medir vibraciones y termografias MH2730","t":"D","tp":"Emergente","r":0,"fe":"","m":"","c":0},{"s":"09","fp":"2026-02-23","a":"AR54","e":"MH2727","om":"20219100","ac":"Medir vibraciones y termografias MH2727","t":"D","tp":"Emergente","r":1,"fe":"2026-02-23","m":"","c":0},{"s":"09","fp":"2026-02-23","a":"AR54","e":"MH2723","om":"20219097","ac":"Medir vibraciones y termografias MH2723","t":"D","tp":"Emergente","r":0,"fe":"","m":"No se realiza","c":0},{"s":"09","fp":"2026-02-23","a":"AR54","e":"MH2728","om":"20219101","ac":"Medir vibraciones y termografias MH2728","t":"D","tp":"Emergente","r":0,"fe":"","m":"No se realiza","c":0},{"s":"09","fp":"2026-02-23","a":"AR54","e":"MH2726","om":"20219099","ac":"Medir vibraciones y termografias MH2726","t":"D","tp":"Emergente","r":1,"fe":"2026-02-23","m":"","c":0},{"s":"09","fp":"2026-02-23","a":"AR54","e":"MH2724","om":"20219098","ac":"Medir vibraciones y termografias MH2724","t":"D","tp":"Emergente","r":1,"fe":"2026-02-23","m":"","c":0},{"s":"09","fp":"2026-02-23","a":"AR84","e":"MH27306","om":"20219104","ac":"Medir vibraciones y termografias MH27306","t":"D","tp":"Emergente","r":0,"fe":"","m":"No se realiza","c":0},{"s":"09","fp":"2026-02-23","a":"AR84","e":"MH27302","om":"20219103","ac":"Medir vibraciones y termografias MH27302","t":"D","tp":"Emergente","r":0,"fe":"","m":"No se realiza","c":0},{"s":"09","fp":"2026-02-23","a":"AR51","e":"MH2701","om":"20219107","ac":"Inspeccion Ultrasonido poleas MH2701","t":"D","tp":"Emergente","r":0,"fe":"","m":"No se realiza","c":1},{"s":"09","fp":"2026-02-23","a":"AR84","e":"MH27310","om":"20219105","ac":"Medir vibraciones y termografias MH27310","t":"D","tp":"Emergente","r":1,"fe":"2026-02-23","m":"","c":0},{"s":"09","fp":"2026-02-24","a":"AR52","e":"MH2501","om":"11031074","ac":"Medir Vibraciones motor desacop 2501 Fij","t":"D","tp":"Programada","r":0,"fe":"","m":"No se realiza","c":0},{"s":"09","fp":"2026-02-24","a":"AR55","e":"AR55","om":"11034662","ac":"Instalacion de sensores vibración y temperatura AR55.","t":"D","tp":"Programada","r":1,"fe":"2026-02-24","m":"","c":0},{"s":"09","fp":"2026-02-24","a":"AR84","e":"AR84","om":"11034664","ac":"Instalacion de sensores vibración y temperatura A84","t":"D","tp":"Programada","r":1,"fe":"2026-02-24","m":"","c":0},{"s":"09","fp":"2026-02-24","a":"AR82","e":"AR82","om":"20219238","ac":"Instalacion sensores vib y temp AR82","t":"D","tp":"Emergente","r":1,"fe":"2026-02-24","m":"","c":0},{"s":"09","fp":"2026-02-25","a":"AR49","e":"AR49","om":"11034663","ac":"Instalacion de sensores vibración y temperatura AR49","t":"D","tp":"Programada","r":1,"fe":"2026-02-25","m":"","c":0},{"s":"09","fp":"2026-02-25","a":"AR82","e":"MH2421","om":"11034665","ac":"Levantamiento/inspeccion visual a MH2421","t":"D","tp":"Programada","r":1,"fe":"2026-02-25","m":"","c":0},{"s":"09","fp":"2026-02-25","a":"AR52","e":"AR52","om":"20219316","ac":"Instalacion sensores vib y temp AR52","t":"D","tp":"Emergente","r":1,"fe":"2026-02-25","m":"","c":0},{"s":"09","fp":"2026-02-25","a":"AR53","e":"AR53","om":"20219315","ac":"Instalacion sensores vib y temp AR53","t":"D","tp":"Emergente","r":1,"fe":"2026-02-25","m":"","c":0},{"s":"09","fp":"2026-02-26","a":"AR61","e":"MH2791","om":"31540272","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-26","m":"","c":0},{"s":"09","fp":"2026-02-26","a":"AR61","e":"MH2795","om":"31540274","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_ 30D","t":"D","tp":"Programada","r":1,"fe":"2026-02-26","m":"","c":0},{"s":"09","fp":"2026-02-26","a":"AR61","e":"MH2796","om":"31540275","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-02-26","m":"","c":0},{"s":"09","fp":"2026-02-26","a":"AR61","e":"MH2799","om":"31540277","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-26","m":"","c":0},{"s":"09","fp":"2026-02-26","a":"AR61","e":"MH2793","om":"11033752","ac":"MH2793 medicion de vibracion P-1","t":"D","tp":"Programada","r":1,"fe":"2026-02-26","m":"","c":0},{"s":"09","fp":"2026-02-26","a":"AR61","e":"MH2797","om":"11034666","ac":"Medir vibraciones y termografias MH2797","t":"D","tp":"Programada","r":1,"fe":"2026-02-26","m":"","c":0},{"s":"09","fp":"2026-02-26","a":"AR51","e":"MH2701","om":"20219443","ac":"Medir vib y temp descansos MH2701","t":"D","tp":"Emergente","r":1,"fe":"2026-02-26","m":"","c":1},{"s":"09","fp":"2026-02-26","a":"AR52","e":"MH2712","om":"20219444","ac":"Medir vib y temp descansos MH2712","t":"D","tp":"Emergente","r":0,"fe":"","m":"No se realiza","c":0},{"s":"08","fp":"2026-02-16","a":"AR84","e":"MH27302","om":"31540258","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-16","m":"","c":0},{"s":"08","fp":"2026-02-16","a":"AR84","e":"MH27303","om":"31540259","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-16","m":"","c":0},{"s":"08","fp":"2026-02-16","a":"AR84","e":"MH27304","om":"31540260","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-16","m":"","c":0},{"s":"08","fp":"2026-02-16","a":"AR84","e":"MH27305","om":"31540261","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-16","m":"","c":0},{"s":"08","fp":"2026-02-16","a":"AR61","e":"MH2792","om":"31540273","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-16","m":"","c":0},{"s":"08","fp":"2026-02-16","a":"AR61","e":"MH2798","om":"31540276","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-16","m":"","c":0},{"s":"08","fp":"2026-02-17","a":"AR55","e":"MH27402","om":"31533496","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio, debido a que cableado fue afectado por el cargador","c":1},{"s":"08","fp":"2026-02-17","a":"AR55","e":"MH27403","om":"31533497","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-17","m":"","c":1},{"s":"08","fp":"2026-02-17","a":"AR55","e":"MH27404","om":"31533498","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-17","m":"","c":1},{"s":"08","fp":"2026-02-17","a":"AR55","e":"MH27401","om":"31540262","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio, debido a que cableado fue afectado por el cargador","c":1},{"s":"08","fp":"2026-02-17","a":"AR52","e":"MH2402","om":"31559394","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.2° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-02-17","m":"","c":0},{"s":"08","fp":"2026-02-17","a":"AR53","e":"MH3223","om":"31533565","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR53 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-17","m":"","c":0},{"s":"08","fp":"2026-02-18","a":"AR52","e":"MH2708","om":"31540227","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-18","m":"","c":0},{"s":"08","fp":"2026-02-18","a":"AR52","e":"MH4005","om":"31533675","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-18","m":"","c":0},{"s":"08","fp":"2026-02-18","a":"AR82","e":"MH3290","om":"31533667","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-18","m":"","c":0},{"s":"08","fp":"2026-02-18","a":"AR82","e":"MH3293","om":"31533670","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-18","m":"","c":0},{"s":"08","fp":"2026-02-18","a":"AR82","e":"MH3294","om":"31533671","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-18","m":"","c":0},{"s":"08","fp":"2026-02-19","a":"SSEE","e":"MH8001","om":"31547824","ac":"TERMOGRAFÍA SEP TAP-OFF MH8001_6M","t":"D","tp":"Programada","r":1,"fe":"2026-02-19","m":"","c":0},{"s":"08","fp":"2026-02-19","a":"AR82","e":"MH27208","om":"31540248","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-19","m":"","c":0},{"s":"08","fp":"2026-02-19","a":"AR82","e":"MH27219","om":"31540255","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-19","m":"","c":0},{"s":"08","fp":"2026-02-19","a":"AR82","e":"MH3295","om":"31533672","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-19","m":"","c":0},{"s":"08","fp":"2026-02-19","a":"AR82","e":"MH3296","om":"31533673","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-19","m":"","c":0},{"s":"08","fp":"2026-02-19","a":"AR82","e":"MH3297","om":"31533674","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-19","m":"","c":0},{"s":"08","fp":"2026-02-20","a":"AR52","e":"MH2712","om":"31559463","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-20","m":"","c":0},{"s":"08","fp":"2026-02-20","a":"AR82","e":"MH4045","om":"31533678","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-20","m":"","c":0},{"s":"08","fp":"2026-02-20","a":"AR61","e":"MH2791","om":"20218614","ac":"Medir vib y temp descansos MH2791","t":"D","tp":"Emergente","r":1,"fe":"2026-02-20","m":"","c":0},{"s":"07","fp":"2026-02-09","a":"AR82","e":"MH27212","om":"31540250","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-09","m":"","c":0},{"s":"07","fp":"2026-02-09","a":"AR82","e":"MH27213","om":"31540251","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-09","m":"","c":0},{"s":"07","fp":"2026-02-09","a":"AR82","e":"MH27214","om":"31540252","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-09","m":"","c":0},{"s":"07","fp":"2026-02-09","a":"AR82","e":"MH27215","om":"31540253","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-09","m":"","c":0},{"s":"07","fp":"2026-02-09","a":"AR82","e":"MH27216","om":"31540254","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-09","m":"","c":0},{"s":"07","fp":"2026-02-09","a":"AR82","e":"MH27220","om":"31540256","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-09","m":"","c":0},{"s":"07","fp":"2026-02-10","a":"AR55","e":"MH3141","om":"31533527","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-10","m":"","c":0},{"s":"07","fp":"2026-02-10","a":"AR55","e":"MH3142","om":"31540281","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-10","m":"","c":0},{"s":"07","fp":"2026-02-11","a":"AR55","e":"MH27407","om":"31533501","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-11","m":"","c":1},{"s":"07","fp":"2026-02-11","a":"AR55","e":"MH27408","om":"31533502","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-11","m":"","c":1},{"s":"07","fp":"2026-02-11","a":"AR52","e":"MH2710","om":"31540231","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-11","m":"","c":0},{"s":"07","fp":"2026-02-11","a":"AR52","e":"MH2715","om":"31540242","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-11","m":"","c":0},{"s":"07","fp":"2026-02-11","a":"AR55","e":"MH27405","om":"31540266","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-11","m":"","c":1},{"s":"07","fp":"2026-02-11","a":"AR55","e":"MH27406","om":"31540267","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-11","m":"","c":1},{"s":"07","fp":"2026-02-12","a":"AR51","e":"MH4001","om":"31521188","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-12","m":"","c":0},{"s":"07","fp":"2026-02-12","a":"AR50","e":"MH4004","om":"31521189","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-12","m":"","c":0},{"s":"07","fp":"2026-02-12","a":"AR50","e":"MH3203","om":"31533533","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servio por atoro en losa (se realiza aviso A1 15715359)","c":0},{"s":"07","fp":"2026-02-12","a":"AR50","e":"MH2702","om":"31540224","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-12","m":"","c":1},{"s":"07","fp":"2026-02-12","a":"AR49","e":"MH2718","om":"31540245","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-12","m":"","c":1},{"s":"07","fp":"2026-02-12","a":"AR61","e":"MH2784","om":"31540270","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-12","m":"","c":0},{"s":"07","fp":"2026-02-12","a":"AR54","e":"MH27133","om":"20217637","ac":"Medir vib y term MH27133","t":"D","tp":"Programada","r":1,"fe":"2026-02-12","m":"","c":0},{"s":"07","fp":"2026-02-12","a":"AR82","e":"MH27208","om":"20217638","ac":"Medir vib y term MH27208 P1 motrices","t":"D","tp":"Programada","r":1,"fe":"2026-02-12","m":"","c":0},{"s":"06","fp":"2026-02-02","a":"AR52","e":"MH2704","om":"31533437","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-02","m":"","c":0},{"s":"06","fp":"2026-02-02","a":"AR52","e":"MH2706","om":"31540226","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-02","m":"","c":0},{"s":"06","fp":"2026-02-02","a":"AR52","e":"MH2709","om":"31540228","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-02","m":"","c":0},{"s":"06","fp":"2026-02-02","a":"AR49","e":"MH2718A","om":"31540243","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-02","m":"","c":0},{"s":"06","fp":"2026-02-02","a":"AR49","e":"MH2718B","om":"31540244","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-02","m":"","c":0},{"s":"06","fp":"2026-02-02","a":"AR52","e":"MH2402","om":"31533432","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.2° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-02-02","m":"","c":0},{"s":"06","fp":"2026-02-02","a":"AR82","e":"MH2421","om":"20216108","ac":"Medir vib y term 2421 monitoreo","t":"D","tp":"Emergente","r":1,"fe":"2026-02-02","m":"","c":0},{"s":"06","fp":"2026-02-03","a":"AR61","e":"MH27100","om":"31540229","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-03","m":"","c":0},{"s":"06","fp":"2026-02-03","a":"AR61","e":"MH27101","om":"31540230","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-03","m":"","c":0},{"s":"06","fp":"2026-02-03","a":"AR61","e":"MH2782","om":"31533507","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-03","m":"","c":0},{"s":"06","fp":"2026-02-03","a":"AR61","e":"MH2783","om":"31533508","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-03","m":"","c":0},{"s":"06","fp":"2026-02-03","a":"AR61","e":"MH3120","om":"31533524","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo se encuentra con carga, no es posible dar arranque","c":0},{"s":"06","fp":"2026-02-03","a":"AR52","e":"MH2501","om":"20216299","ac":"Descarga de datos sensores V&T 2501","t":"D","tp":"Emergente","r":1,"fe":"2026-02-03","m":"","c":0},{"s":"06","fp":"2026-02-04","a":"AR82","e":"MH3321","om":"31551305","ac":"ANALISIS.VIBR/TERMOG.MON.HARN.EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-04","m":"","c":0},{"s":"06","fp":"2026-02-04","a":"AR82","e":"MH3322","om":"31551306","ac":"ANALISIS.VIBR/TERMOG.MON.HARN.EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-04","m":"","c":0},{"s":"06","fp":"2026-02-04","a":"AR82","e":"MH3323","om":"31551307","ac":"ANALISIS.VIBR/TERMOG.MON.HARN.EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-04","m":"","c":0},{"s":"06","fp":"2026-02-04","a":"AR82","e":"MH3324","om":"31551308","ac":"ANALISIS.VIBR/TERMOG.MON.HARN.EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-04","m":"","c":0},{"s":"06","fp":"2026-02-04","a":"AR82","e":"MH3105","om":"31533523","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-04","m":"","c":0},{"s":"06","fp":"2026-02-04","a":"AR82","e":"MH2502","om":"31533435","ac":"MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-04","m":"","c":0},{"s":"06","fp":"2026-02-04","a":"AR52","e":"MH2501","om":"20216467","ac":"Medicion de vib y term MH2501","t":"D","tp":"Emergente","r":1,"fe":"2026-02-04","m":"","c":0},{"s":"06","fp":"2026-02-04","a":"AR82","e":"MH2421","om":"20216466","ac":"Medicion de vib y term MH2421","t":"D","tp":"Emergente","r":1,"fe":"2026-02-04","m":"","c":0},{"s":"06","fp":"2026-02-05","a":"AR53","e":"MH2716","om":"31533465","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-05","m":"","c":0},{"s":"06","fp":"2026-02-05","a":"AR53","e":"MH2717","om":"31533466","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-05","m":"","c":0},{"s":"06","fp":"2026-02-05","a":"AR55","e":"MH2741","om":"31533503","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-05","m":"","c":1},{"s":"06","fp":"2026-02-05","a":"AR52","e":"MH2501","om":"31533434","ac":"MON.ANALIS.VIBR/TERMOGRAF.HPGR EF_  28D","t":"D","tp":"Programada","r":1,"fe":"2026-02-05","m":"","c":0},{"s":"06","fp":"2026-02-05","a":"AR52","e":"MH2712","om":"20216596","ac":"","t":"D","tp":"Emergente","r":1,"fe":"2026-02-05","m":"","c":0},{"s":"06","fp":"2026-02-05","a":"AR82","e":"MH27208","om":"20216598","ac":"Medir vib y term MH27208 P1 motrices","t":"D","tp":"Emergente","r":1,"fe":"2026-02-05","m":"","c":0},{"s":"06","fp":"2026-02-06","a":"AR82","e":"MH3291","om":"31533668","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-06","m":"","c":0},{"s":"06","fp":"2026-02-06","a":"AR82","e":"MH3292","om":"31533669","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-02-06","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH3207","om":"31533544","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR52 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH3208","om":"31533546","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR52 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH3209","om":"31533548","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR52 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH3210","om":"31533550","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR52 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH2703","om":"31540225","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH2712","om":"31540233","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH2713","om":"31540237","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH2714","om":"31540240","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-26","a":"AR52","e":"MH2720","om":"31540249","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-26","m":"","c":0},{"s":"05","fp":"2026-01-27","a":"AR52","e":"AR52","om":"11031589","ac":"Instalacion de sensores de monitoreo en AR52","t":"D","tp":"Programada","r":1,"fe":"2026-01-27","m":"","c":0},{"s":"05","fp":"2026-01-27","a":"AR61","e":"MH3262","om":"31533590","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-27","m":"","c":0},{"s":"05","fp":"2026-01-27","a":"AR61","e":"MH3263","om":"31533597","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-27","m":"","c":0},{"s":"05","fp":"2026-01-27","a":"AR61","e":"MH3264","om":"31533604","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-27","m":"","c":0},{"s":"05","fp":"2026-01-27","a":"AR61","e":"MH3265","om":"31533611","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-27","m":"","c":0},{"s":"05","fp":"2026-01-27","a":"AR61","e":"MH3266","om":"31533618","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-27","m":"","c":0},{"s":"05","fp":"2026-01-27","a":"Linea Electrica","e":"MH8005A","om":"31547829","ac":"TERMOGRAFÍA LÍNEA TRANSMISIÓN MH8005A_3M","t":"D","tp":"Programada","r":1,"fe":"2026-01-27","m":"","c":0},{"s":"05","fp":"2026-01-28","a":"AR82","e":"AR82","om":"11031591","ac":"Instalacion de sensores de monitoreo en AR82","t":"D","tp":"Programada","r":1,"fe":"2026-01-27","m":"","c":0},{"s":"05","fp":"2026-01-28","a":"Linea Electrica","e":"MH8005B","om":"31337821","ac":"TERMOGRAF. LÍNEA DISTRIBUCIÓN MH8005B_6M","t":"D","tp":"Programada","r":1,"fe":"2026-01-28","m":"","c":0},{"s":"05","fp":"2026-01-28","a":"AR61","e":"MH27100B","om":"31526318","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-28","a":"AR61","e":"MH3121","om":"31533525","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo detenido F/S y con tolva llena. se realiza REPROG","c":0},{"s":"05","fp":"2026-01-28","a":"AR61","e":"MH3267","om":"31533625","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-28","m":"","c":0},{"s":"05","fp":"2026-01-28","a":"AR61","e":"MH3268","om":"31533632","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-28","m":"","c":0},{"s":"05","fp":"2026-01-28","a":"AR61","e":"MH3269","om":"31533639","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-28","m":"","c":0},{"s":"05","fp":"2026-01-28","a":"AR61","e":"MH3270","om":"31533646","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S motor desarmado. se realiza REPROG","c":0},{"s":"05","fp":"2026-01-28","a":"AR61","e":"MH3271","om":"31533653","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR61 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo F/S motor desarmado. se realiza REPROG","c":0},{"s":"05","fp":"2026-01-29","a":"AR61","e":"MH27100A","om":"31526317","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR82","e":"MH27203","om":"31533468","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR82","e":"MH3104","om":"31533522","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR82","e":"MH3287","om":"31533657","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR82","e":"MH3288","om":"31533660","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR82","e":"MH3289","om":"31533663","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR82","e":"MH3290","om":"31533666","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR52","e":"MH2711","om":"31540232","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR52","e":"MH4005","om":"20215643","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA","t":"D","tp":"Emergente","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"05","fp":"2026-01-29","a":"AR61","e":"MH27100","om":"20215642","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA","t":"D","tp":"Emergente","r":1,"fe":"2026-01-29","m":"","c":0},{"s":"04","fp":"2026-01-19","a":"AR52","e":"MH27204","om":"31540246","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-19","m":"","c":0},{"s":"04","fp":"2026-01-19","a":"AR52","e":"MH27205","om":"31540247","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-19","m":"","c":0},{"s":"04","fp":"2026-01-19","a":"AR52","e":"MH3102","om":"31540279","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-19","m":"","c":0},{"s":"04","fp":"2026-01-19","a":"AR82","e":"MH4041","om":"31507518","ac":"ANALIS.VIBR/TERMOGR.","t":"D","tp":"Emergente","r":1,"fe":"2026-01-19","m":"","c":0},{"s":"04","fp":"2026-01-19","a":"AR82","e":"MH2421","om":"20214205","ac":"ANALIS.VIBR/TERMOGR.","t":"D","tp":"Emergente","r":1,"fe":"2026-01-19","m":"","c":0},{"s":"04","fp":"2026-01-19","a":"AR55","e":"MH2741","om":"20214206","ac":"ANALIS.VIBR/TERMOGR.","t":"D","tp":"Emergente","r":1,"fe":"2026-01-19","m":"","c":1},{"s":"04","fp":"2026-01-19","a":"AR61","e":"MH27147","om":"20214219","ac":"ANALIS.VIBR/TERMOGR.","t":"D","tp":"Emergente","r":1,"fe":"2026-01-19","m":"","c":0},{"s":"04","fp":"2026-01-20","a":"AR61","e":"MH27148","om":"31533460","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-20","m":"","c":0},{"s":"04","fp":"2026-01-20","a":"AR61","e":"MH27149","om":"31533461","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-20","m":"","c":0},{"s":"04","fp":"2026-01-20","a":"AR61","e":"MH27150","om":"31533462","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-20","m":"","c":0},{"s":"04","fp":"2026-01-20","a":"AR61","e":"MH27151","om":"31533463","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-20","m":"","c":0},{"s":"04","fp":"2026-01-20","a":"AR61","e":"MH2781","om":"31533506","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-20","m":"","c":0},{"s":"04","fp":"2026-01-21","a":"AR51","e":"MH4001","om":"31521188","ac":"MON.ANALIS.VIBR/TERMOGR.C.POLVO EF_  28D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio","c":0},{"s":"04","fp":"2026-01-21","a":"AR51","e":"MH2701","om":"31533436","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-21","m":"","c":1},{"s":"04","fp":"2026-01-21","a":"AR50","e":"MH3201","om":"31533529","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-21","m":"","c":0},{"s":"04","fp":"2026-01-21","a":"AR50","e":"MH3202","om":"31533531","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-21","m":"","c":0},{"s":"04","fp":"2026-01-21","a":"AR50","e":"MH3203","om":"31533533","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":0,"fe":"","m":"Equipo fuera de servicio","c":0},{"s":"04","fp":"2026-01-21","a":"AR50","e":"MH3204","om":"31533535","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-21","m":"","c":0},{"s":"04","fp":"2026-01-21","a":"AR50","e":"MH3205","om":"31533537","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR50 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-21","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR54","e":"MH2724","om":"31533480","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR54","e":"MH2730","om":"31533493","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR82","e":"MH3296","om":"31517701","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR82","e":"MH3297","om":"31517702","ac":"TERMOG.MOT.MON.ALIM.VIBR.AR82 EF_56D","t":"D","tp":"Programada","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR54","e":"MH3001","om":"31540278","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR82","e":"MH27208","om":"20214677","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Emergente","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR82","e":"MH27209","om":"20214678","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Emergente","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR84","e":"MH27310","om":"20214679","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Emergente","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-22","a":"AR61","e":"MH27100","om":"20214676","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Emergente","r":1,"fe":"2026-01-22","m":"","c":0},{"s":"04","fp":"2026-01-23","a":"AR82","e":"MH2421","om":"20214770","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Emergente","r":1,"fe":"2026-01-23","m":"","c":0},{"s":"04","fp":"2026-01-23","a":"AR52","e":"MH2704","om":"20214771","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Emergente","r":1,"fe":"2026-01-23","m":"","c":0},{"s":"04","fp":"2026-01-23","a":"AR82","e":"MH27203","om":"20214772","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Emergente","r":1,"fe":"2026-01-23","m":"","c":0},{"s":"03","fp":"2026-01-12","a":"AR82","e":"MH2421","om":"31533433","ac":"MON.ANALIS.VIB/TERMOGR.CHANC.2° EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-01-12","m":"","c":0},{"s":"03","fp":"2026-01-12","a":"AR54","e":"MH2726","om":"31533483","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-12","m":"","c":0},{"s":"03","fp":"2026-01-12","a":"AR52","e":"MH2402","om":"20210367","ac":"Medicion vib y term contraeje MH2402","t":"D","tp":"Emergente","r":1,"fe":"2026-01-12","m":"","c":0},{"s":"03","fp":"2026-01-12","a":"AR82","e":"MH27203","om":"20213135","ac":"Medir vib y term 27203 P5 Post camb rod","t":"D","tp":"Emergente","r":1,"fe":"2026-01-12","m":"","c":0},{"s":"03","fp":"2026-01-12","a":"AR84","e":"MH27310","om":"20213136","ac":"Medir vib y term 27310 P2 COLA alz vib","t":"D","tp":"Emergente","r":1,"fe":"2026-01-12","m":"","c":0},{"s":"03","fp":"2026-01-12","a":"AR52","e":"MH2708","om":"20213133","ac":"Medir vib y term 2708 P5 COLA alz vib","t":"D","tp":"Emergente","r":1,"fe":"2026-01-12","m":"","c":0},{"s":"03","fp":"2026-01-12","a":"AR52","e":"MH2704","om":"20213153","ac":"REVISAR RODAMIENTO POLEA COLA","t":"D","tp":"Emergente","r":1,"fe":"2026-01-12","m":"","c":0},{"s":"03","fp":"2026-01-13","a":"AR82","e":"MH27206","om":"31533469","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-13","m":"","c":0},{"s":"03","fp":"2026-01-13","a":"AR82","e":"MH27207","om":"31533470","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-13","m":"","c":0},{"s":"03","fp":"2026-01-13","a":"AR82","e":"MH27209","om":"31533471","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-13","m":"","c":0},{"s":"03","fp":"2026-01-13","a":"AR82","e":"MH27210","om":"31533473","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-13","m":"","c":0},{"s":"03","fp":"2026-01-13","a":"AR82","e":"MH27211","om":"31533474","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-13","m":"","c":0},{"s":"03","fp":"2026-01-14","a":"AR52","e":"MH2705","om":"31533438","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-14","m":"","c":0},{"s":"03","fp":"2026-01-14","a":"AR49","e":"MH2718","om":"31533467","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-14","m":"","c":1},{"s":"03","fp":"2026-01-14","a":"AR52","e":"MH2720","om":"31533472","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-14","m":"","c":0},{"s":"03","fp":"2026-01-14","a":"AR52","e":"MH2721","om":"31533475","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-14","m":"","c":0},{"s":"03","fp":"2026-01-14","a":"AR52","e":"MH3103","om":"31533521","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-14","m":"","c":0},{"s":"03","fp":"2026-01-15","a":"AR61","e":"MH2792","om":"31526340","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-15","m":"","c":0},{"s":"03","fp":"2026-01-15","a":"AR61","e":"MH2793","om":"31526341","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-01-15","m":"","c":0},{"s":"03","fp":"2026-01-15","a":"AR61","e":"MH2790","om":"31533515","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-15","m":"","c":0},{"s":"03","fp":"2026-01-15","a":"AR61","e":"MH2791","om":"31533516","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-15","m":"","c":0},{"s":"03","fp":"2026-01-15","a":"AR61","e":"MH2794","om":"31533517","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-01-15","m":"","c":0},{"s":"03","fp":"2026-01-15","a":"AR61","e":"MH2780","om":"20213615","ac":"Medir V&T post cambio motor","t":"D","tp":"Emergente","r":1,"fe":"2026-01-15","m":"","c":0},{"s":"03","fp":"2026-01-15","a":"AR61","e":"MH2781","om":"20213616","ac":"Medir V&T post cambio motor","t":"D","tp":"Emergente","r":1,"fe":"2026-01-15","m":"","c":0},{"s":"03","fp":"2026-01-15","a":"AR55","e":"MH2741","om":"20213614","ac":"Medir por seg P6 2741","t":"D","tp":"Emergente","r":1,"fe":"2026-01-15","m":"","c":1},{"s":"02","fp":"2026-01-05","a":"AR50","e":"MH4004","om":"20212126","ac":"Medir vib y term MH4004 por alza de vib","t":"D","tp":"Emergente","r":1,"fe":"2026-01-05","m":"","c":0},{"s":"02","fp":"2026-01-05","a":"AR82","e":"MH27215","om":"20212124","ac":"Medir vib y term MH27215 post alineamto","t":"D","tp":"Emergente","r":1,"fe":"2026-01-05","m":"","c":0},{"s":"02","fp":"2026-01-05","a":"AR82","e":"MH27219","om":"20212125","ac":"Medicion de vib y term MH27219","t":"D","tp":"Emergente","r":1,"fe":"2026-01-05","m":"","c":0},{"s":"02","fp":"2026-01-05","a":"AR82","e":"MH27208","om":"20212123","ac":"Medicion de vib y term MH27208","t":"D","tp":"Emergente","r":1,"fe":"2026-01-05","m":"","c":0},{"s":"02","fp":"2026-01-05","a":"AR82","e":"MH2502","om":"20212122","ac":"Medicion de vib y term MH2502","t":"D","tp":"Emergente","r":1,"fe":"2026-01-05","m":"","c":0},{"s":"02","fp":"2026-01-05","a":"AR52","e":"MH2709","om":"20212183","ac":"Medir vib y term MH2709 Polea 1 alza tem","t":"D","tp":"Emergente","r":1,"fe":"2026-01-05","m":"","c":0},{"s":"02","fp":"2026-01-05","a":"AR82","e":"MH27203","om":"20212184","ac":"Medir vib y term MH27203 Polea 5 golpes","t":"D","tp":"Emergente","r":1,"fe":"2026-01-05","m":"","c":0},{"s":"02","fp":"2026-01-06","a":"AR61","e":"MH2795","om":"31533518","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_ 30D","t":"D","tp":"Programada","r":1,"fe":"2026-01-06","m":"","c":0},{"s":"02","fp":"2026-01-06","a":"AR61","e":"MH2796","om":"31533519","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-01-06","m":"","c":0},{"s":"02","fp":"2026-01-06","a":"AR61","e":"MH2798","om":"31526342","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-06","m":"","c":0},{"s":"02","fp":"2026-01-06","a":"AR61","e":"MH2799","om":"31526343","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-06","m":"","c":0},{"s":"02","fp":"2026-01-06","a":"AR61","e":"MH2797","om":"11029394","ac":"Realizar Medicion de vibración y termografia MH2797","t":"D","tp":"Programada","r":1,"fe":"2026-01-06","m":"","c":0},{"s":"02","fp":"2026-01-07","a":"AR54","e":"MH2727","om":"31533486","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-07","m":"","c":0},{"s":"02","fp":"2026-01-07","a":"AR54","e":"MH2728","om":"31533489","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-07","m":"","c":0},{"s":"02","fp":"2026-01-07","a":"AR54","e":"MH2729","om":"31533490","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-07","m":"","c":0},{"s":"02","fp":"2026-01-07","a":"AR54","e":"MH2730","om":"31533492","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-07","m":"","c":0},{"s":"02","fp":"2026-01-07","a":"AR82","e":"MH3321","om":"11029429","ac":"Realizar Medicion de termografias MH3321","t":"D","tp":"Programada","r":1,"fe":"2026-01-07","m":"","c":0},{"s":"02","fp":"2026-01-07","a":"AR82","e":"MH2718","om":"20212415","ac":"Instalacion de sensores","t":"D","tp":"Emergente","r":1,"fe":"2026-01-07","m":"","c":1},{"s":"02","fp":"2026-01-07","a":"AR52","e":"MH2402","om":"20212414","ac":"Instalacion de sensores","t":"D","tp":"Emergente","r":1,"fe":"2026-01-07","m":"","c":0},{"s":"02","fp":"2026-01-08","a":"AR61","e":"MH2780","om":"31533505","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-08","m":"","c":0},{"s":"02","fp":"2026-01-08","a":"AR61","e":"MH2785","om":"31533511","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-08","m":"","c":0},{"s":"02","fp":"2026-01-08","a":"AR61","e":"MH2786","om":"31533512","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-08","m":"","c":0},{"s":"02","fp":"2026-01-08","a":"AR61","e":"MH2787","om":"31533513","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_  30D","t":"D","tp":"Programada","r":1,"fe":"2026-01-08","m":"","c":0},{"s":"02","fp":"2026-01-08","a":"AR61","e":"MH2788","om":"31533514","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2026-01-08","m":"","c":0},{"s":"02","fp":"2026-01-09","a":"AR54","e":"MH2730","om":"20212710","ac":"Medir vib y term descansos P4 contrapeso","t":"D","tp":"Emergente","r":1,"fe":"2026-01-09","m":"","c":0},{"s":"02","fp":"2026-01-09","a":"AR52","e":"MH2708","om":"20212708","ac":"Medir vib y term descansos poleas MH2708","t":"D","tp":"Emergente","r":1,"fe":"2026-01-09","m":"","c":0},{"s":"01","fp":"2025-12-29","a":"AR52","e":"MH2703","om":"31526313","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-29","m":"","c":0},{"s":"01","fp":"2025-12-29","a":"AR52","e":"MH2710","om":"31526315","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-29","m":"","c":0},{"s":"01","fp":"2025-12-29","a":"AR52","e":"MH2711","om":"31526346","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-29","m":"","c":0},{"s":"01","fp":"2025-12-29","a":"AR52","e":"MH2712","om":"31526347","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-29","m":"","c":0},{"s":"01","fp":"2025-12-29","a":"AR52","e":"MH2713","om":"31526348","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-29","m":"","c":0},{"s":"01","fp":"2025-12-29","a":"AR52","e":"MH2714","om":"31526349","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-29","m":"","c":0},{"s":"01","fp":"2025-12-29","a":"AR52","e":"MH2715","om":"31526351","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-29","m":"","c":0},{"s":"01","fp":"2025-12-29","a":"AR52","e":"MH2402","om":"11028493","ac":"Medicion de vibración y termografia MH24","t":"D","tp":"Programada","r":1,"fe":"2025-12-29","m":"","c":0},{"s":"01","fp":"2025-12-30","a":"AR52","e":"MH2709","om":"31526314","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-30","m":"","c":0},{"s":"01","fp":"2025-12-30","a":"AR61","e":"MH27100","om":"31526316","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-30","m":"","c":0},{"s":"01","fp":"2025-12-30","a":"AR61","e":"MH27101","om":"31526319","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-30","m":"","c":0},{"s":"01","fp":"2025-12-30","a":"AR50","e":"MH2702","om":"31526344","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-30","m":"","c":1},{"s":"01","fp":"2025-12-30","a":"AR52","e":"MH2706","om":"31526345","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-30","m":"","c":0},{"s":"01","fp":"2025-12-30","a":"AR49","e":"MH2718","om":"31526352","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-30","m":"","c":1},{"s":"01","fp":"2025-12-30","a":"AR49","e":"MH2718B","om":"31529903","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-30","m":"","c":0},{"s":"01","fp":"2025-12-30","a":"AR49","e":"MH2718A","om":"31529904","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-30","m":"","c":0},{"s":"01","fp":"2025-12-31","a":"AR61","e":"MH2784","om":"31523085","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-31","m":"","c":0},{"s":"01","fp":"2025-12-31","a":"AR82","e":"MH27220","om":"31529906","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-31","m":"","c":0},{"s":"01","fp":"2025-12-31","a":"AR82","e":"MH27216","om":"31529907","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-31","m":"","c":0},{"s":"01","fp":"2025-12-31","a":"AR82","e":"MH27215","om":"31529908","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-31","m":"","c":0},{"s":"01","fp":"2025-12-31","a":"AR82","e":"MH27214","om":"31529909","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-31","m":"","c":0},{"s":"01","fp":"2025-12-31","a":"AR82","e":"MH27213","om":"31529910","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-31","m":"","c":0},{"s":"01","fp":"2025-12-31","a":"AR82","e":"MH27212","om":"31529911","ac":"ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D","t":"D","tp":"Programada","r":1,"fe":"2025-12-31","m":"","c":0},{"s":"01","fp":"2025-12-31","a":"AR82","e":"MH2421","om":"11028492","ac":"Medicion de vibración y termografia MH2421","t":"D","tp":"Programada","r":1,"fe":"2025-12-31","m":"","c":0}];

// ============================================================================
// ESTADO EN MEMORIA Y CRUCE EN VIVO CON TERRENO (OM, DYNAMOX, SAP)
// ============================================================================

let records = [];
let eqConfig = {};
let activosCriticosMap = {};
let historialInformesMap = {};
let dynamoxSensorsMap = {};
let controlSapMap = {};

let editingEquipo = null;
let currentTab = 'consolidado';
let firebaseSyncStarted = false;
let urlParamsApplied = false;
let chartTrendInst = null;
let chartParetoInst = null;
let chartAgingInst = null;

function getMhRecords() {
  return records.filter(isMhRecord);
}

function normalizeRecordsAreas(list) {
  return (list || []).filter(isMhRecord).map((r) => {
    const eq = String(r.e || '').trim().toUpperCase();
    return {
      ...r,
      e: eq,
      a: resolverAreaRealEquipo(eq, r.a || '', activosCriticosMap)
    };
  });
}

/**
 * Construye registros virtuales derivados en tiempo real desde:
 *   1. historial_informes (Informes OM emitidos en terreno)
 *   2. moncon_sensores_dynamox_v1 (Última descarga de sensores Dynamox activos)
 *   3. moncon_control_sap_v1 (Órdenes SAP en estado NOTI / CTEC para MH)
 * De esta forma el consolidado y los porcentajes por Área Real en ciclos.html
 * reflejan al instante toda actividad en terreno sin sobrescribir el historial base.
 */
function buildLiveFieldDerivedRecords() {
  const derived = [];
  const extraEquipments = [];

  // 1. Informes Técnicos OM emitidos en historial_informes
  Object.values(historialInformesMap || {}).forEach((rep) => {
    if (!rep || typeof rep !== 'object') return;
    const eq = String(rep.mh || '').trim().toUpperCase();
    if (!isValidMhCode(eq)) return;

    const fecha = String(rep.fechaInspeccion || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;

    const area = resolverAreaRealEquipo(eq, rep.area || '', activosCriticosMap);
    const sem = pmsWeekInfo(new Date(fecha + 'T00:00:00')).week;
    const totalPts = Number(rep.puntosTotales) || (Array.isArray(rep.lecturas) ? rep.lecturas.length : 0);
    const medidosPts = Number(rep.puntosMedidos) || 0;
    const esRealizado = totalPts === 0 ? true : medidosPts > 0;

    let motivoNoMed = '';
    if (!esRealizado && Array.isArray(rep.lecturas)) {
      const firstReason = rep.lecturas.find((l) => l && l.noMedido && l.motivoNoMedido);
      motivoNoMed = firstReason ? String(firstReason.motivoNoMedido).trim() : 'Equipo no medido en Informe OM';
    }

    const omCode = String(rep.numeroOrden || 'INFORME-OM').trim().toUpperCase();
    derived.push({
      s: sem,
      fp: fecha,
      a: area,
      e: eq,
      om: omCode,
      ac: `INFORME TÉCNICO OM ${omCode}`,
      t: 'D',
      tp: 'Programada',
      r: esRealizado ? 1 : 0,
      fe: esRealizado ? fecha : '',
      m: esRealizado ? '' : motivoNoMed,
      c: String(rep.criticidadGlobal || '').toUpperCase() === 'CRITICO' ? 1 : 0,
      origen: 'informes-om'
    });
  });

  // 2. Sensores Dynamox sincronizados en moncon_sensores_dynamox_v1
  const sensorsByMh = new Map();
  Object.values(dynamoxSensorsMap || {}).forEach((s) => {
    if (!s || typeof s !== 'object') return;
    const rawTag = String(s.tagEquipo || s.mh || '').trim().toUpperCase();
    const mhMatch = rawTag.match(/\b(MH\d{3,6}[A-Z]?)\b/);
    const eq = mhMatch ? mhMatch[1] : rawTag;
    if (!isValidMhCode(eq)) return;
    if (!sensorsByMh.has(eq)) sensorsByMh.set(eq, []);
    sensorsByMh.get(eq).push(s);
    extraEquipments.push({ mh: eq, area: s.area || '' });
  });

  sensorsByMh.forEach((sensors, eq) => {
    const area = resolverAreaRealEquipo(eq, (sensors[0] && sensors[0].area) || '', activosCriticosMap);
    const activeSensors = sensors.filter((s) => String(s.estadoConexion || '').toUpperCase() !== 'FUERA_DE_SERVICIO');
    let latestDate = '';
    let latestSensor = null;
    activeSensors.forEach((s) => {
      const dt = String(s.fechaUltimaDescarga || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(dt) && (!latestDate || dt >= latestDate)) {
        latestDate = dt;
        latestSensor = s;
      }
    });

    if (latestDate && latestSensor) {
      const sem = pmsWeekInfo(new Date(latestDate + 'T00:00:00')).week;
      const spot = latestSensor.puntoMedicion ? ` · ${latestSensor.puntoMedicion}` : '';
      derived.push({
        s: sem,
        fp: latestDate,
        a: area,
        e: eq,
        om: 'DYNAMOX',
        ac: `LECTURA DYNAMOX (${latestSensor.idSensor || 'SENSOR'}${spot})`,
        t: 'D',
        tp: 'Seguimiento',
        r: 1,
        fe: latestDate,
        m: '',
        c: 0,
        origen: 'dynamox'
      });
    }
  });

  // 3. Órdenes SAP notificadas / cerradas (NOTI / CTEC) en moncon_control_sap_v1
  Object.values(controlSapMap || {}).forEach((o) => {
    if (!o || typeof o !== 'object') return;
    const rawTag = String(o.tagEquipo || '').trim().toUpperCase();
    const mhMatch = rawTag.match(/\b(MH\d{3,6}[A-Z]?)\b/);
    const eq = mhMatch ? mhMatch[1] : rawTag;
    if (!isValidMhCode(eq)) return;

    const estadoSap = String(o.estadoSAP || '').trim().toUpperCase();
    const fecha = String(o.fechaProgramada || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;

    const area = resolverAreaRealEquipo(eq, o.area || '', activosCriticosMap);
    const semMatch = String(o.semanaPlanificada || '').match(/PMS(\d{2})/i);
    const sem = semMatch ? semMatch[1] : pmsWeekInfo(new Date(fecha + 'T00:00:00')).week;
    const omCode = String(o.numeroOrden || '').trim().toUpperCase();

    if (estadoSap === 'NOTI' || estadoSap === 'CTEC') {
      derived.push({
        s: sem,
        fp: fecha,
        a: area,
        e: eq,
        om: omCode || 'SAP',
        ac: String(o.descripcionTrabajo || `ORDEN SAP ${estadoSap}`).trim(),
        t: 'D',
        tp: String(o.tipoOrden || '').toUpperCase() === 'EMERGENTE' ? 'Emergente' : 'Programada',
        r: 1,
        fe: fecha,
        m: '',
        c: 0,
        origen: 'control-sap'
      });
    } else if (o.motivoDesviacion) {
      derived.push({
        s: sem,
        fp: fecha,
        a: area,
        e: eq,
        om: omCode || 'SAP',
        ac: String(o.descripcionTrabajo || 'ORDEN SAP PENDIENTE').trim(),
        t: 'D',
        tp: 'Programada',
        r: 0,
        fe: '',
        m: String(o.motivoDesviacion).trim(),
        c: 0,
        origen: 'control-sap'
      });
    }
  });

  return { derived, extraEquipments };
}

/**
 * Combina el historial persistido de ciclos con los eventos derivados en vivo
 * sin duplicar filas que ya hayan sido sincronizadas en moncon_ciclos_records_v3.
 */
function getCombinedRecordsForIndex() {
  const base = getMhRecords();
  const { derived, extraEquipments } = buildLiveFieldDerivedRecords();
  if (!derived.length) return { combinedRecords: base, extraEquipments };

  const seenKeys = new Set(
    base.map((r) => `${String(r.s || '').padStart(2, '0')}|${String(r.e || '').toUpperCase()}|${String(r.om || '').trim().toUpperCase()}|${r.r === 1 ? (r.fe || r.fp || '') : (r.fp || '')}`)
  );

  const combined = base.slice();
  derived.forEach((d) => {
    const k = `${String(d.s || '').padStart(2, '0')}|${d.e}|${String(d.om || '').trim().toUpperCase()}|${d.r === 1 ? d.fe : d.fp}`;
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      combined.push(d);
    }
  });

  return { combinedRecords: combined, extraEquipments };
}

function getLatestLiveSourceForMh(mh, item) {
  if (item && item.ultimoCiclo && item.ultimoCiclo.fuente) {
    return item.ultimoCiclo;
  }
  // Respaldo si vino en vivo desde historial_informes, Dynamox o Control SAP
  const reports = Object.values(historialInformesMap || {})
    .filter((r) => r && String(r.mh || '').trim().toUpperCase() === mh && r.fechaInspeccion)
    .sort((a, b) => String(b.fechaInspeccion || '').localeCompare(String(a.fechaInspeccion || '')));
  if (reports.length && (!item.effectiveLastDate || reports[0].fechaInspeccion >= item.effectiveLastDate)) {
    return {
      fuente: 'informes-om',
      om: reports[0].numeroOrden || '',
      fecha: reports[0].fechaInspeccion
    };
  }
  return null;
}

// ============================================================================
// INICIALIZACIÓN UI Y SUSCRIPCIÓN FIREBASE (DESPUÉS DE moncon-auth-ready)
// ============================================================================

function updateHeaderIdentity() {
  const identidad = CONFIG_PLANTA.identidad || {};
  const plantaBadge = document.getElementById('plantaBadge');
  if (plantaBadge && identidad.planta) {
    plantaBadge.textContent = identidad.planta;
  }
}

function applyInitialUrlFilters() {
  if (urlParamsApplied) return;
  try {
    const params = new URLSearchParams(location.search);
    const areaParam = params.get('area');
    const mhParam = params.get('mh') || params.get('equipo');
    const statusParam = params.get('estado') || params.get('status');

    if (areaParam) {
      const normArea = normalizarAreaPlanta(areaParam);
      const areaSel = document.getElementById('areaFilter');
      if (areaSel && normArea) {
        ensureSelectAreaOption(areaSel, normArea);
        areaSel.value = normArea;
      }
    }
    if (mhParam) {
      const searchEl = document.getElementById('searchInput');
      if (searchEl) searchEl.value = mhParam.trim().toUpperCase();
    }
    if (statusParam) {
      const statusSel = document.getElementById('statusFilter');
      if (statusSel && Array.from(statusSel.options).some((o) => o.value === statusParam)) {
        statusSel.value = statusParam;
      }
    }
    urlParamsApplied = true;
  } catch (e) {
    urlParamsApplied = true;
  }
}

function bindUiListeners() {
  updateHeaderIdentity();

  const refInput = document.getElementById('refDateInput');
  if (refInput) {
    refInput.value = todayISO();
    updatePmsBadge();
    refInput.addEventListener('change', () => {
      updatePmsBadge();
      renderAll();
    });
  }

  document.getElementById('searchInput')?.addEventListener('input', debounce(renderAll, 200));
  document.getElementById('areaFilter')?.addEventListener('change', renderAll);
  document.getElementById('statusFilter')?.addEventListener('change', renderAll);
  document.getElementById('criticoFilter')?.addEventListener('change', renderAll);
  document.getElementById('sortFilter')?.addEventListener('change', renderAll);
  document.getElementById('semanaFilter')?.addEventListener('change', renderHistorial);
  document.getElementById('realizadoFilter')?.addEventListener('change', renderHistorial);
  document.getElementById('proyeccionWeekSelect')?.addEventListener('change', () => renderProyeccionPms());
  document.getElementById('proyeccionIncludeOverdue')?.addEventListener('change', () => renderProyeccionPms());
  document.getElementById('proyeccionMaxInput')?.addEventListener('input', () => renderProyeccionPms());
  document.getElementById('excelFileInput')?.addEventListener('change', handleExcelUpload);

  const nmEq = document.getElementById('nmEquipo');
  if (nmEq) {
    nmEq.addEventListener('input', () => {
      const val = nmEq.value.trim().toUpperCase();
      if (!isValidMhCode(val)) return;
      const areaReal = resolverAreaRealEquipo(val, '', activosCriticosMap);
      const areaSel = document.getElementById('nmArea');
      if (areaSel && areaReal) {
        ensureSelectAreaOption(areaSel, areaReal);
        areaSel.value = areaReal;
      }
      const actInp = document.getElementById('nmActividad');
      const reglas = obtenerReglasArea(areaReal);
      if (actInp && reglas && reglas.actividadCicloDefault) {
        actInp.value = reglas.actividadCicloDefault;
      }
    });
  }

  // Cerrar modales con tecla Escape o clic en el fondo oscuro
  ['editModal', 'newMedModal', 'batchModal', 'waModal', 'eqDetailModal'].forEach((id) => {
    const modal = document.getElementById(id);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal(id);
      });
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ['editModal', 'newMedModal', 'batchModal', 'waModal', 'eqDetailModal'].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el.classList.contains('hidden')) closeModal(id);
      });
    }
  });
}

function setSyncBadgeState(state, detail = '') {
  const el = document.getElementById('syncStatusBadge');
  if (!el) return;
  if (state === 'ok') {
    el.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-600"></i><span>${escapeHtml(detail || 'Sincronizado en tiempo real con Firebase RTDB')}</span>`;
  } else if (state === 'error') {
    el.innerHTML = `<i class="fa-solid fa-triangle-exclamation text-rose-600"></i><span>${escapeHtml(detail || 'Error de conexión con Firebase')}</span>`;
  } else {
    el.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin text-sky-600"></i><span>Conectando con Firebase…</span>';
  }
}

let renderAllFrame = 0;
function scheduleRenderAll() {
  if (renderAllFrame) return;
  renderAllFrame = requestAnimationFrame(() => {
    renderAllFrame = 0;
    renderAll();
  });
}

function initFirebaseSync() {
  if (firebaseSyncStarted) return;
  firebaseSyncStarted = true;
  setSyncBadgeState('loading');

  onValue(ref(db, NODE_ACTIVOS), (snapshot) => {
    const raw = snapshot.val() || {};
    const clean = {};
    Object.entries(raw).forEach(([k, v]) => {
      const mh = String(k || '').trim().toUpperCase();
      if (isValidMhCode(mh) && v && typeof v === 'object') {
        clean[mh] = {
          ...v,
          area: resolverAreaRealEquipo(mh, v.area || '', { [mh]: v })
        };
      }
    });
    activosCriticosMap = clean;
    if (records.length) {
      records = normalizeRecordsAreas(records);
    }
    populateFilterDropdowns();
    applyInitialUrlFilters();
    scheduleRenderAll();
  }, (error) => {
    console.warn('Error leyendo activos_criticos en ciclos:', error);
  });

  onValue(ref(db, NODE_RECORDS), (snapshot) => {
    const data = snapshot.val();
    if (data) {
      const list = Array.isArray(data) ? data : Object.values(data);
      records = normalizeRecordsAreas(list);
    } else {
      records = normalizeRecordsAreas(SEED_RECORDS);
      if (canEdit()) {
        set(ref(db, NODE_RECORDS), records).catch(() => {});
      }
    }
    setSyncBadgeState('ok');
    populateFilterDropdowns();
    applyInitialUrlFilters();
    scheduleRenderAll();
  }, (error) => {
    console.error('Error sincronizando ciclos:', error);
    setSyncBadgeState('error', 'Error sincronizando ciclos');
    notifyUser('No se pudo leer el historial de ciclos desde Firebase: ' + error.message, 'error');
  });

  onValue(ref(db, NODE_CONFIG), (snapshot) => {
    const raw = snapshot.val() || {};
    // Solo configuración de equipos MH; las claves internas (p. ej. _ruf_rul) jamás se tocan.
    eqConfig = {};
    Object.keys(raw).forEach((eq) => {
      const mh = String(eq || '').trim().toUpperCase();
      if (isValidMhCode(mh) && raw[eq] && typeof raw[eq] === 'object') {
        eqConfig[mh] = raw[eq];
      }
    });
    populateFilterDropdowns();
    scheduleRenderAll();
  }, (error) => {
    console.error('Error sincronizando configuración de ciclos:', error);
  });

  // Escucha en vivo de Informes OM para reflejar mediciones de terreno al instante
  onValue(ref(db, NODE_HISTORIAL_OM), (snapshot) => {
    historialInformesMap = snapshot.val() || {};
    scheduleRenderAll();
  }, (error) => {
    console.warn('Lectura opcional de historial_informes no disponible:', error);
  });

  // Escucha en vivo de Sensores Dynamox para cruzar descargas recientes por MH
  onValue(ref(db, NODE_DYNAMOX), (snapshot) => {
    dynamoxSensorsMap = snapshot.val() || {};
    populateFilterDropdowns();
    scheduleRenderAll();
  }, (error) => {
    console.warn('Lectura opcional de sensores Dynamox no disponible:', error);
  });

  // Escucha en vivo de Control SAP para enriquecer trazabilidad de órdenes OM/PMS
  onValue(ref(db, NODE_CONTROL_SAP), (snapshot) => {
    controlSapMap = snapshot.val() || {};
    scheduleRenderAll();
  }, (error) => {
    console.warn('Lectura opcional de Control SAP no disponible:', error);
  });
}

// ============================================================================
// PERSISTENCIA NO DESTRUCTIVA EN FIREBASE RTDB
// ============================================================================

function saveRecords() {
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return Promise.resolve();
  }
  records = normalizeRecordsAreas(records);
  return set(ref(db, NODE_RECORDS), records)
    .catch((err) => notifyUser('Error guardando registros de ciclos: ' + err.message, 'error'));
}

function saveSingleEquipmentConfig(equipo, nextEqObj) {
  const mh = String(equipo || '').trim().toUpperCase();
  if (!isValidMhCode(mh)) return Promise.resolve();
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return Promise.resolve();
  }
  eqConfig[mh] = nextEqObj;
  // Escritura puntual en moncon_ciclos_config_v3/{MH}: preserva _ruf_rul y los demás equipos.
  return set(ref(db, `${NODE_CONFIG}/${mh}`), nextEqObj)
    .catch((err) => notifyUser('Error guardando configuración del equipo: ' + err.message, 'error'));
}

function saveConfigPatch(patchByMh) {
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return Promise.resolve();
  }
  const cleanPatch = {};
  Object.entries(patchByMh || {}).forEach(([eq, val]) => {
    const mh = String(eq || '').trim().toUpperCase();
    if (!isValidMhCode(mh)) return;
    if (val === null) {
      delete eqConfig[mh];
      cleanPatch[mh] = null;
    } else if (val && typeof val === 'object') {
      eqConfig[mh] = val;
      cleanPatch[mh] = val;
    }
  });
  if (Object.keys(cleanPatch).length === 0) return Promise.resolve();
  return update(ref(db, NODE_CONFIG), cleanPatch)
    .catch((err) => notifyUser('Error guardando configuración de ciclos: ' + err.message, 'error'));
}

async function resetToBaseHistory() {
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return;
  }
  const ok = await window.MonconUI.confirm({
    title: 'Restaurar historial base',
    message: 'Se restaurará el historial base en la nube (nodo v3) y se limpiarán las configuraciones personalizadas de equipos MH (conservando _ruf_rul).',
    confirmText: 'Restaurar',
    tone: 'danger',
    icon: 'fa-clock-rotate-left'
  });
  if (!ok) return;

  window.MonconAudit?.log('ciclos', 'restaurar', NODE_CONFIG, 'Historial base restaurado en la nube');
  records = normalizeRecordsAreas(SEED_RECORDS);

  // Elimina solo las claves MH; conserva intactas claves internas como _ruf_rul.
  const deletions = {};
  Object.keys(eqConfig).forEach((eq) => {
    if (isValidMhCode(eq)) deletions[eq] = null;
  });
  eqConfig = {};
  await saveRecords();
  await saveConfigPatch(deletions);
  notifyUser('Historial base restaurado correctamente.');
}

function isStoppageReason(text) {
  return esMotivoDetencion(text);
}

// ============================================================================
// CÁLCULO CONSOLIDADO Y RENDERIZADO DE INTERFAZ
// ============================================================================

function getConsolidatedState() {
  const refInput = document.getElementById('refDateInput');
  const refStr = (refInput && refInput.value) || todayISO();
  const { combinedRecords, extraEquipments } = getCombinedRecordsForIndex();
  return construirIndiceCiclosPorEquipo({
    recordsRaw: combinedRecords,
    configRaw: eqConfig,
    activosRaw: activosCriticosMap,
    extraEquipments,
    refDateStr: refStr
  });
}

function getConsolidatedEquipments() {
  return getConsolidatedState().list;
}

function filterByAreaCard(areaCode) {
  const areaSel = document.getElementById('areaFilter');
  if (!areaSel) return;
  if (areaSel.value === areaCode) {
    areaSel.value = 'ALL';
  } else {
    ensureSelectAreaOption(areaSel, areaCode);
    areaSel.value = areaCode;
  }
  switchTab('consolidado');
  renderAll();
}

function renderAreaComplianceCards(areasResumen, allEquipments) {
  const grid = document.getElementById('areaComplianceGrid');
  const globalPctEl = document.getElementById('globalCyclePctBadge');
  const globalBrkEl = document.getElementById('globalCycleBreakdownBadge');
  const selectedArea = (document.getElementById('areaFilter') && document.getElementById('areaFilter').value) || 'ALL';

  const totalGlobal = allEquipments.length;
  const medidosGlobal = allEquipments.filter((x) => x.estadoCicloActual === 'MEDIDO_EN_CICLO').length;
  const pendientesGlobal = allEquipments.filter((x) => x.estadoCicloActual === 'PENDIENTE_EN_CICLO').length;
  const noMedidosGlobal = allEquipments.filter((x) => x.estadoCicloActual === 'NO_MEDIDO').length;
  const pctGlobal = totalGlobal > 0 ? Math.round((medidosGlobal / totalGlobal) * 100) : 0;

  if (globalPctEl) {
    globalPctEl.textContent = `${pctGlobal}% cumplimiento global (${medidosGlobal}/${totalGlobal})`;
  }
  if (globalBrkEl) {
    globalBrkEl.textContent = `✓ ${medidosGlobal} Medidos · ⏳ ${pendientesGlobal} Pendientes · ⊘ ${noMedidosGlobal} No Medidos`;
  }
  if (!grid) return;

  if (!areasResumen.length) {
    grid.innerHTML = '<div class="col-span-full text-xs text-slate-400 py-4">Sin áreas con activos MH registrados.</div>';
    return;
  }

  grid.innerHTML = areasResumen.map((ar) => {
    const isSelected = selectedArea === ar.area;
    const pctMed = ar.total > 0 ? Math.round((ar.medidos / ar.total) * 100) : 0;
    const pctNoMed = ar.total > 0 ? Math.round((ar.noMedidos / ar.total) * 100) : 0;
    const pctPend = Math.max(0, 100 - pctMed - pctNoMed);
    const toneClass = pctMed >= 80
      ? 'text-emerald-700'
      : (pctMed >= 40 ? 'text-amber-700' : 'text-rose-700');
    const borderClass = isSelected
      ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-50/40'
      : 'border-slate-200 hover:border-blue-400 bg-white/80';
    const tecnicasTxt = (ar.reglas && Array.isArray(ar.reglas.tecnicasAplicables))
      ? ar.reglas.tecnicasAplicables.slice(0, 3).join(' · ')
      : 'Monitoreo estándar';

    return `
      <button type="button" onclick="filterByAreaCard(${jsArg(ar.area)})" class="text-left rounded-xl border ${borderClass} p-3 transition space-y-2 shadow-sm">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="text-xs font-extrabold mono text-slate-900 flex items-center gap-1.5">
              <span>${escapeHtml(ar.area)}</span>
              ${ar.enActivosCriticos > 0 ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-sky-50 text-sky-700 border border-sky-200" title="${ar.enActivosCriticos} equipo(s) sincronizados en activos_criticos">${ar.enActivosCriticos} RTDB</span>` : ''}
            </div>
            <p class="text-[10px] text-slate-500 truncate mt-0.5" title="${escapeHtml(ar.proceso)}">${escapeHtml(ar.proceso)}</p>
          </div>
          <span class="mp-tabular text-base font-extrabold mono ${toneClass}">${ar.pctCumplimiento}%</span>
        </div>

        <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden flex" title="Medidos: ${ar.medidos} · No Medidos: ${ar.noMedidos} · Pendientes: ${ar.pendientes}">
          <div class="h-full bg-emerald-500 transition-all" style="width:${pctMed}%"></div>
          <div class="h-full bg-slate-400 transition-all" style="width:${pctNoMed}%"></div>
          <div class="h-full bg-amber-500 transition-all" style="width:${pctPend}%"></div>
        </div>

        <div class="flex items-center justify-between text-[10px] font-bold mono">
          <span class="text-emerald-700" title="Medidos en ciclo actual">✓ ${ar.medidos}</span>
          <span class="text-amber-700" title="Pendientes en ciclo actual">⏳ ${ar.pendientes}</span>
          <span class="text-slate-500" title="No medidos (con motivo explícito o Stand By)">⊘ ${ar.noMedidos}</span>
          <span class="text-slate-400">Total ${ar.total}</span>
        </div>

        <div class="pt-1.5 border-t border-slate-200/70 flex items-center justify-between gap-1 text-[10px] text-slate-500">
          <span class="truncate" title="Reglas del área: ${escapeHtml(tecnicasTxt)}">${escapeHtml(tecnicasTxt)}</span>
          <span class="mono font-semibold shrink-0">${ar.reglas ? ar.reglas.cicloObjetivoDias : DEFAULT_CYCLE_FALLBACK}D</span>
        </div>
      </button>
    `;
  }).join('');
}

function renderAll() {
  const { list: allEquipments, areasResumen } = getConsolidatedState();
  const mhRecordsCount = getMhRecords().length;

  const total = allEquipments.length;
  const vencidos = allEquipments.filter((x) => x.status === 'VENCIDO').length;
  const proximos = allEquipments.filter((x) => x.status === 'PROXIMO').length;
  const seguimiento = allEquipments.filter((x) => x.isSeguimiento).length;
  const alDia = allEquipments.filter((x) => x.status === 'ALDIA').length;
  const fueraLinea = allEquipments.filter((x) => x.status === 'FUERA_DE_LINEA').length;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };

  setText('kpiTotal', total);
  setText('kpiRecordsSub', `${mhRecordsCount.toLocaleString('es-CL')} registros MH en nube`);
  setText('kpiVencidos', vencidos);
  setText('kpiProximos', proximos);
  setText('kpiSeguimiento', seguimiento);
  setText('kpiAlDia', alDia);
  setText('kpiFueraLinea', fueraLinea);
  setText('histCountBadge', mhRecordsCount);

  renderAreaComplianceCards(areasResumen, allEquipments);
  renderCiclosAnalytics(allEquipments);
  renderConsolidadoTable(allEquipments);
  if (currentTab === 'historial') renderHistorial();
  if (currentTab === 'proyeccion') renderProyeccionPms(allEquipments);
}

function ciclosUiScale() {
  return document.documentElement.classList.contains('tv-mode') ? 1.5 : 1;
}

function renderCiclosAnalytics(allEquipments) {
  const active = allEquipments.filter((e) => !e.isStandBy);
  const vencidos = active.filter((e) => e.status === 'VENCIDO');
  const cap = 40;
  const weeks = (vencidos.length / cap).toFixed(1);

  const elBacklog = document.getElementById('kpiBacklogWeeks');
  const elBacklogSub = document.getElementById('kpiBacklogSub');
  if (elBacklog) elBacklog.textContent = `${weeks} sem`;
  if (elBacklogSub) elBacklogSub.textContent = `${vencidos.length} vencidos activos ÷ ${cap} eq./sem`;

  const segList = active.filter((e) => e.cycleDays < 30 || e.findingCount > 0 || Boolean(e.findingId));
  const segOk = segList.filter((e) => e.status !== 'VENCIDO').length;
  const elSeg = document.getElementById('kpiSegCompliance');
  const elSegSub = document.getElementById('kpiSegSub');
  if (elSeg) elSeg.textContent = segList.length ? `${Math.round((segOk / segList.length) * 100)}%` : '—';
  if (elSegSub) elSegSub.textContent = segList.length ? `${segOk} de ${segList.length} equipos en seguimiento al día` : 'Sin equipos en seguimiento acortado';

  if (!window.Chart) return;
  const scale = ciclosUiScale();
  const dpr = Math.max(2, window.devicePixelRatio || 1);

  // 1. Tendencia Semanal (últimas 10 semanas con registros)
  const trendCanvas = document.getElementById('chartCiclosTrend');
  if (trendCanvas) {
    if (chartTrendInst) { chartTrendInst.destroy(); chartTrendInst = null; }
    const byWeek = new Map();
    records.forEach((r) => {
      if (!r || !isMhRecord(r)) return;
      const wk = String(r.s || '').trim();
      if (!wk) return;
      if (!byWeek.has(wk)) byWeek.set(wk, { ok: 0, fail: 0 });
      if (Number(r.r) === 1) byWeek.get(wk).ok += 1;
      else byWeek.get(wk).fail += 1;
    });
    const sortedWeeks = Array.from(byWeek.entries())
      .sort((a, b) => (Number(a[0]) || 0) - (Number(b[0]) || 0))
      .slice(-10);

    chartTrendInst = new window.Chart(trendCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: sortedWeeks.map(([w]) => `S${w}`),
        datasets: [
          { label: 'Realizados', data: sortedWeeks.map(([, v]) => v.ok), backgroundColor: '#10b981', borderRadius: 3 },
          { label: 'No Realiz.', data: sortedWeeks.map(([, v]) => v.fail), backgroundColor: '#e11d48', borderRadius: 3 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        devicePixelRatio: dpr,
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 10 * scale } } } },
        scales: {
          x: { stacked: true, ticks: { font: { size: 10 * scale } } },
          y: { stacked: true, beginAtZero: true, ticks: { font: { size: 10 * scale }, precision: 0 } }
        }
      }
    });
  }

  // 2. Pareto Motivos de No Realizado
  const paretoCanvas = document.getElementById('chartCiclosPareto');
  if (paretoCanvas) {
    if (chartParetoInst) { chartParetoInst.destroy(); chartParetoInst = null; }
    const reasons = new Map();
    records.forEach((r) => {
      if (!r || !isMhRecord(r) || Number(r.r) === 1) return;
      const rawM = String(r.m || '').trim();
      const label = rawM ? rawM.slice(0, 28) : 'Sin motivo registrado';
      reasons.set(label, (reasons.get(label) || 0) + 1);
    });
    const topReasons = Array.from(reasons.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);

    chartParetoInst = new window.Chart(paretoCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: topReasons.map(([m]) => m),
        datasets: [{ label: 'Ocurrencias', data: topReasons.map(([, c]) => c), backgroundColor: '#f59e0b', borderRadius: 4 }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        devicePixelRatio: dpr,
        plugins: { legend: { display: false } },
        scales: {
          x: { beginAtZero: true, ticks: { font: { size: 10 * scale }, precision: 0 } },
          y: { ticks: { font: { size: 10 * scale } } }
        }
      }
    });
  }

  // 3. Envejecimiento del Atraso (Aging)
  const agingCanvas = document.getElementById('chartCiclosAging');
  if (agingCanvas) {
    if (chartAgingInst) { chartAgingInst.destroy(); chartAgingInst = null; }
    const buckets = { '1-15d': 0, '16-30d': 0, '31-60d': 0, '> 60d': 0 };
    vencidos.forEach((e) => {
      const over = e.diasRestantes !== null ? Math.abs(Math.min(0, e.diasRestantes)) : 999;
      if (over <= 15) buckets['1-15d'] += 1;
      else if (over <= 30) buckets['16-30d'] += 1;
      else if (over <= 60) buckets['31-60d'] += 1;
      else buckets['> 60d'] += 1;
    });

    chartAgingInst = new window.Chart(agingCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: Object.keys(buckets),
        datasets: [{
          label: 'Equipos vencidos',
          data: Object.values(buckets),
          backgroundColor: ['#fbbf24', '#f97316', '#e11d48', '#881337'],
          borderRadius: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        devicePixelRatio: dpr,
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { font: { size: 10 * scale } } },
          y: { beginAtZero: true, ticks: { font: { size: 10 * scale }, precision: 0 } }
        }
      }
    });
  }
}

function formatSourceBadgeLabel(src) {
  if (!src || !src.fuente) return '';
  if (src.fuente === 'informes-om') return `Informe OM ${src.om || ''}`.trim();
  if (src.fuente === 'dynamox') return 'Lectura Dynamox';
  if (src.fuente === 'control-sap') return `Control SAP ${src.om || ''}`.trim();
  if (src.fuente === 'ciclos-manual') return 'Registro Manual Ciclos';
  return src.fuente;
}

function renderConsolidadoTable(allEquipments) {
  const q = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  const areaVal = document.getElementById('areaFilter')?.value || 'ALL';
  const statusVal = document.getElementById('statusFilter')?.value || 'ALL';
  const critVal = document.getElementById('criticoFilter')?.value || 'ALL';
  const sortVal = document.getElementById('sortFilter')?.value || 'URGENCIA';

  const filtered = allEquipments.filter((item) => {
    if (areaVal !== 'ALL' && item.area !== areaVal) return false;
    if (critVal === 'CRITICO' && !item.critico) return false;
    if (critVal === 'NORMAL' && item.critico) return false;

    if (statusVal === 'CICLO_PENDIENTE' && item.estadoCicloActual !== 'PENDIENTE_EN_CICLO') return false;
    else if (statusVal === 'CICLO_MEDIDO' && item.estadoCicloActual !== 'MEDIDO_EN_CICLO') return false;
    else if (statusVal === 'CICLO_NO_MEDIDO' && item.estadoCicloActual !== 'NO_MEDIDO') return false;
    else if (statusVal === 'PROX_Y_VENC' && !(item.status === 'PROXIMO' || item.status === 'VENCIDO')) return false;
    else if (statusVal === 'SEGUIMIENTO' && !item.isSeguimiento) return false;
    else if (
      statusVal !== 'ALL' &&
      !statusVal.startsWith('CICLO_') &&
      statusVal !== 'PROX_Y_VENC' &&
      statusVal !== 'SEGUIMIENTO' &&
      item.status !== statusVal
    ) return false;

    if (q) {
      const hay = `${item.equipo} ${item.area} ${item.lastEjecOm || ''} ${item.lastEjecAct} ${item.note} ${item.lastMotivo} ${item.motivoCiclo || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortVal === 'URGENCIA') {
      if (a.isStandBy !== b.isStandBy) return a.isStandBy ? 1 : -1;
      const scoreA = a.diasRestantes === null ? 9999 : a.diasRestantes;
      const scoreB = b.diasRestantes === null ? 9999 : b.diasRestantes;
      return scoreA - scoreB;
    }
    if (sortVal === 'RECIENTES') {
      return (b.effectiveLastDate || '').localeCompare(a.effectiveLastDate || '');
    }
    if (sortVal === 'AREA') {
      return a.area.localeCompare(b.area) || a.equipo.localeCompare(b.equipo);
    }
    return a.equipo.localeCompare(b.equipo);
  });

  const visibleEl = document.getElementById('visibleCount');
  if (visibleEl) visibleEl.textContent = String(filtered.length);

  const tbody = document.getElementById('consolidadoBody');
  if (!tbody) return;

  const editable = canEdit();

  tbody.innerHTML = filtered.map((item) => {
    let badge = '';
    let rowTint = 'hover:bg-slate-100';
    let restBadge = '<span class="text-slate-500">—</span>';

    if (item.status === 'FUERA_DE_LINEA') {
      badge = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-500 border border-slate-300"><i class="fa-solid fa-power-off text-[10px]"></i> Stand By / F/S</span>';
      rowTint = 'bg-slate-50 text-slate-500 opacity-75 hover:opacity-100';
      restBadge = '<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold mono text-[11px]">En pausa</span>';
    } else if (item.status === 'VENCIDO') {
      badge = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200"><i class="fa-solid fa-circle-exclamation"></i> Vencido</span>';
      rowTint = 'bg-rose-50 hover:bg-rose-100';
      restBadge = `<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-bold mono">${item.diasRestantes} d</span>`;
    } else if (item.status === 'PROXIMO') {
      badge = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200"><i class="fa-solid fa-clock"></i> Próximo</span>';
      rowTint = 'bg-amber-50 hover:bg-amber-100';
      restBadge = `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-700 font-bold mono">+${item.diasRestantes} d</span>`;
    } else if (item.status === 'ALDIA') {
      badge = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"><i class="fa-solid fa-check"></i> Al día</span>';
      restBadge = `<span class="text-emerald-700 font-semibold mono">+${item.diasRestantes} d</span>`;
    } else {
      badge = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">Sin ejec.</span>';
    }

    const critIcon = item.critico
      ? `<span title="Equipo Crítico" class="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${item.isStandBy ? 'bg-slate-100 text-slate-500 border border-slate-200' : 'bg-orange-100 text-orange-700 border border-orange-200'}">CRÍTICO</span>`
      : '';

    const rawEqCfg = eqConfig[item.equipo] || {};
    const hallazgoTag = rawEqCfg.findingId
      ? `<a href="./hallazgos.html?mh=${encodeURIComponent(item.equipo)}" class="block text-[10px] text-amber-700 hover:underline font-semibold mt-0.5" title="Seguimiento sincronizado desde Hallazgos (${escapeHtml(rawEqCfg.findingId)})"><i class="fa-solid fa-clipboard-check mr-1 text-[9px]"></i>Hallazgo activo</a>`
      : '';

    const segTag = item.isSeguimiento
      ? '<span class="block text-[10px] text-purple-700 font-semibold mt-0.5">Seguimiento</span>'
      : '';

    const cycleBadge = renderizarInsigniaCiclo(item);
    const liveSrc = getLatestLiveSourceForMh(item.equipo, item);
    const srcLabel = formatSourceBadgeLabel(liveSrc);
    const syncedSourceTag = srcLabel
      ? `<span class="block text-[10px] font-semibold text-sky-700 mt-0.5"><i class="fa-solid fa-bolt mr-1 text-[9px]"></i>${escapeHtml(srcLabel)}</span>`
      : '';

    const effectiveReason = item.motivoCiclo || item.note || item.lastMotivo;
    const noteText = item.estadoCicloActual === 'NO_MEDIDO' && item.motivoCiclo
      ? `<span class="text-amber-800 font-semibold"><i class="fa-solid fa-ban mr-1 text-[10px]"></i>No Medido: ${escapeHtml(item.motivoCiclo)}</span>`
      : (item.note
        ? `<span class="${item.isStandBy ? 'text-slate-500' : 'text-purple-700'} font-medium"><i class="fa-solid fa-pin mr-1 text-[10px]"></i>${escapeHtml(item.note)}</span>`
        : (item.lastMotivo ? `<span class="text-slate-500 italic">${escapeHtml(item.lastMotivo)}</span>` : '<span class="text-slate-500">—</span>'));

    const standByBtn = item.isStandBy
      ? `<button onclick="toggleStandBy(${jsArg(item.equipo)}, false)" title="Reactivar equipo (volver a en servicio)" class="px-2 py-1 rounded bg-sky-100 hover:bg-sky-200 text-sky-700 border border-sky-200 text-[11px] font-semibold">
           <i class="fa-solid fa-play"></i>
         </button>`
      : `<button onclick="toggleStandBy(${jsArg(item.equipo)}, true)" title="Dejar en Stand By / Fuera de Línea (Plomo)" class="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-500 border border-slate-200 text-[11px]">
           <i class="fa-solid fa-power-off"></i>
         </button>`;

    const omQuickLink = `<a href="./informes-om.html?mh=${encodeURIComponent(item.equipo)}" title="Abrir Informe Técnico OM para ${escapeHtml(item.equipo)}" class="inline-flex items-center justify-center px-2 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-semibold">
      <i class="fa-solid fa-file-shield"></i>
    </a>`;

    const cycleCellContent = editable
      ? `<input type="number" min="${CYCLE_MIN}" max="${CYCLE_MAX}" value="${item.cycleDays}" ${item.isStandBy ? 'disabled' : ''}
            onchange="quickUpdateCycle(${jsArg(item.equipo)}, this.value)"
            class="w-16 text-center mono font-bold text-xs py-1 px-1.5 rounded border ${item.isStandBy ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed' : (item.isSeguimiento ? 'bg-purple-50 border-purple-300 text-purple-700' : 'bg-white border-slate-200 text-slate-900')} focus:outline-none focus:border-blue-500"
            title="Modificar días de ciclo para este equipo" />`
      : `<span class="mono font-bold text-xs px-2 py-0.5 rounded ${item.isSeguimiento ? 'bg-purple-50 text-purple-700 border border-purple-200' : 'text-slate-800'}">${item.cycleDays}D</span>`;

    const actionsCell = editable
      ? `<td class="py-2.5 px-3 text-right whitespace-nowrap space-x-1" data-roles="administrador,analista">
          ${omQuickLink}
          ${standByBtn}
          <button onclick="markMeasuredToday(${jsArg(item.equipo)}, ${jsArg(item.area)})" title="Marcar medido en fecha de corte (reinicia ciclo y pone en servicio)" class="px-2 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
            <i class="fa-solid fa-check"></i>
          </button>
          <button onclick="openEditModal(${jsArg(item.equipo)})" title="Configurar seguimiento, estado y nota" class="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[11px]">
            <i class="fa-solid fa-pen"></i>
          </button>
        </td>`
      : '';

    return `
      <tr class="${rowTint} transition">
        <td class="py-2 px-2 whitespace-nowrap">
          <div class="flex flex-col items-start gap-1">
            ${cycleBadge}
            <div>${badge}</div>
          </div>
        </td>
        <td class="py-2 px-2 whitespace-nowrap font-semibold ${item.isStandBy ? 'text-slate-500' : 'text-slate-700'} mono" title="${escapeHtml(item.reglasArea ? item.reglasArea.proceso : item.area)}">
          ${escapeHtml(item.area)}
          ${item.enActivosCriticos ? '<span class="block text-[9px] text-sky-700 font-sans font-bold">activos_criticos</span>' : ''}
        </td>
        <td class="py-2 px-2 whitespace-nowrap">
          <button onclick="openEqDetail(${jsArg(item.equipo)})" class="font-bold ${item.isStandBy ? 'text-slate-500' : 'text-slate-900 hover:text-blue-600'} mono underline decoration-slate-300 underline-offset-2">
            ${escapeHtml(item.equipo)}
          </button>
          ${critIcon}
          ${hallazgoTag}
        </td>
        <td class="py-2 px-2 max-w-[165px] truncate text-slate-500" title="${escapeHtml(item.lastEjecAct)}">
          ${escapeHtml(item.lastEjecAct || '—')}
          ${syncedSourceTag}
        </td>
        <td class="py-2 px-2 whitespace-nowrap mono ${item.isStandBy ? 'text-slate-500' : 'text-slate-700'}">
          ${item.effectiveLastDate ? formatDateDisplay(item.effectiveLastDate) : '<span class="text-slate-500">Sin registro</span>'}
          ${item.lastEjecSem ? `<span class="text-[10px] text-slate-500 ml-1">(S${escapeHtml(item.lastEjecSem)})</span>` : ''}
        </td>
        <td class="py-2 px-2 text-center whitespace-nowrap mono text-slate-500">
          ${item.diasTranscurridos !== null ? `${item.diasTranscurridos} d` : '—'}
        </td>
        <td class="py-2 px-2 text-center whitespace-nowrap">
          <div class="inline-flex flex-col items-center">
            ${cycleCellContent}
            ${segTag}
          </div>
        </td>
        <td class="py-2 px-2 text-center whitespace-nowrap">${restBadge}</td>
        <td class="py-2 px-2 whitespace-nowrap mono text-slate-500">${item.isStandBy ? '—' : formatDateDisplay(item.nextDateStr)}</td>
        <td class="py-2 px-2 whitespace-nowrap">
          ${item.isStandBy || !item.projectedPms
            ? '<span class="text-slate-500">—</span>'
            : `<div class="text-[11px] font-bold ${item.status === 'VENCIDO' ? 'text-rose-700' : (item.status === 'PROXIMO' ? 'text-amber-700' : 'text-sky-700')}">${escapeHtml(item.projectedPms)}</div>
               <div class="text-[10px] text-slate-500 mono">${escapeHtml(formatDateDisplay(item.projectedDateStr))}</div>`}
        </td>
        <td class="py-2 px-2 max-w-[140px] truncate" title="${escapeHtml(effectiveReason)}">${noteText}</td>
        ${actionsCell}
      </tr>
    `;
  }).join('');
}

function renderHistorial() {
  const q = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  const areaVal = document.getElementById('areaFilter')?.value || 'ALL';
  const semVal = document.getElementById('semanaFilter')?.value || 'ALL';
  const realVal = document.getElementById('realizadoFilter')?.value || 'ALL';

  const { combinedRecords } = getCombinedRecordsForIndex();

  const filtered = combinedRecords.filter((r) => {
    if (!isMhRecord(r)) return false;
    if (areaVal !== 'ALL' && r.a !== areaVal) return false;
    if (semVal !== 'ALL' && r.s !== semVal) return false;
    if (realVal === 'TRUE' && r.r !== 1) return false;
    if (realVal === 'FALSE' && r.r !== 0) return false;
    if (q) {
      const hay = `${r.e} ${r.a} ${r.om} ${r.ac} ${r.m}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => (b.s || '').localeCompare(a.s || '') || (b.fp || '').localeCompare(a.fp || ''));

  const slice = filtered.slice(0, 300);
  const shownEl = document.getElementById('histShownCount');
  if (shownEl) shownEl.textContent = `${slice.length} de ${filtered.length}`;

  const tbody = document.getElementById('historialBody');
  if (!tbody) return;

  tbody.innerHTML = slice.map((r) => `
    <tr class="hover:bg-slate-100">
      <td class="py-2 px-3 font-bold text-blue-700 mono">S${escapeHtml(r.s)}</td>
      <td class="py-2 px-3 mono text-slate-500">${r.fp ? escapeHtml(formatDateDisplay(r.fp)) : '—'}</td>
      <td class="py-2 px-3 font-semibold text-slate-500 mono">${escapeHtml(r.a)}</td>
      <td class="py-2 px-3 font-bold text-slate-900 mono">${escapeHtml(r.e)}</td>
      <td class="py-2 px-3 mono text-slate-500">${escapeHtml(r.om)}</td>
      <td class="py-2 px-3 text-slate-500 max-w-[260px] truncate" title="${escapeHtml(r.ac)}">${escapeHtml(r.ac)}</td>
      <td class="py-2 px-3 text-center">
        ${r.r === 1
          ? '<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold text-[10px]">✓ Realizado</span>'
          : '<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-bold text-[10px]">✕ Pendiente</span>'}
      </td>
      <td class="py-2 px-3 mono text-slate-700">${r.fe ? escapeHtml(formatDateDisplay(r.fe)) : '—'}</td>
      <td class="py-2 px-3 text-slate-500 italic max-w-[240px] truncate" title="${escapeHtml(r.m)}">${escapeHtml(r.m || '—')}</td>
    </tr>
  `).join('');
}

// ============================================================================
// CARGA DE EXCEL SEMANAL (MERGE INTELIGENTE SIN REEMPLAZAR HISTORIAL)
// ============================================================================

function handleExcelUpload(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura. No puedes importar archivos Excel.', 'error');
    event.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = async function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      await ensureXLSX();
      const workbook = window.XLSX.read(data, { type: 'array', cellDates: true });

      const critSet = new Set();
      if (workbook.SheetNames.includes('Equipos Criticos')) {
        const critRows = window.XLSX.utils.sheet_to_json(workbook.Sheets['Equipos Criticos'], { header: 1 });
        critRows.forEach((r) => {
          const val = String(r[0] || '').trim().toUpperCase();
          if (isValidMhCode(val)) critSet.add(val);
        });
      }

      const targetSheets = workbook.SheetNames.filter((name) => /^\d{1,2}$/.test(name.trim()));
      const sheetsToParse = targetSheets.length > 0 ? targetSheets : workbook.SheetNames;

      // Merge estricto por semana + equipo + OM + actividad (regla AGENTS.md)
      const existingMap = new Map();
      getMhRecords().forEach((r) => {
        const key = `${String(r.s || '').padStart(2, '0')}_${r.e.trim().toUpperCase()}_${r.om}_${r.ac}`;
        existingMap.set(key, r);
      });

      let addedOrUpdated = 0;
      let skippedNonMh = 0;

      for (const sheetName of sheetsToParse) {
        if (['Consolidado', 'Apilar', 'Export SAP', 'Equipos Criticos', '16 prueba', '30 e'].includes(sheetName)) continue;

        const ws = workbook.Sheets[sheetName];
        const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

        let headerIdx = -1;
        const colIdx = {};

        for (let i = 0; i < Math.min(rows.length, 25); i++) {
          const rowStrs = rows[i].map((c) => String(c || '').trim());
          if (rowStrs.includes('Equipo') && rowStrs.includes('OM')) {
            headerIdx = i;
            rowStrs.forEach((h, idx) => { colIdx[h] = idx; });
            break;
          }
        }

        if (headerIdx === -1) continue;

        for (let i = headerIdx + 1; i < rows.length; i++) {
          const row = rows[i];
          const eq = String(row[colIdx['Equipo']] || '').trim().toUpperCase();
          if (!isValidMhCode(eq)) {
            if (eq) skippedNonMh++;
            continue;
          }

          const om = String(row[colIdx['OM']] || '').trim();
          const act = String(row[colIdx['Actividad']] || '').trim();
          const area = resolverAreaRealEquipo(eq, String(row[colIdx['Area']] || '').trim(), activosCriticosMap);
          const turno = String(row[colIdx['Turno']] || 'D').trim();
          const tipo = String(row[colIdx['Tipo']] || 'Programada').trim();
          const mot = String(row[colIdx['Motivo no realizado']] || '').trim();

          const realRaw = row[colIdx['Realizado']];
          const realizado = (realRaw === true || String(realRaw).trim().toLowerCase() === 'true' || String(realRaw).trim() === '1') ? 1 : 0;

          const fProgr = formatExcelDate(row[colIdx['Fecha Progr.']]);
          const fEjec = formatExcelDate(row[colIdx['Fecha Ejecución']]);
          const sem = sheetName.trim().padStart(2, '0');

          const rec = {
            s: sem,
            fp: fProgr,
            a: area,
            e: eq,
            om,
            ac: act,
            t: turno,
            tp: tipo,
            r: realizado,
            fe: fEjec,
            m: mot,
            c: critSet.has(eq) ? 1 : 0
          };

          const key = `${sem}_${eq}_${om}_${act}`;
          existingMap.set(key, rec);
          addedOrUpdated++;
        }
      }

      records = Array.from(existingMap.values());
      saveRecords();
      window.MonconAudit?.log('ciclos', 'importar_excel', file.name, `Merge ${addedOrUpdated} registros MH (${skippedNonMh} no-MH omitidos)`);

      const banner = document.getElementById('uploadBanner');
      const bannerText = document.getElementById('uploadBannerText');
      if (banner && bannerText) {
        banner.classList.remove('hidden');
        bannerText.textContent = `Excel "${file.name}" fusionado con el historial existente (${addedOrUpdated} registros MH agregados/actualizados${skippedNonMh ? `, ${skippedNonMh} excluidos por no ser MH` : ''}).`;
        setTimeout(() => banner.classList.add('hidden'), 8000);
      }
      notifyUser(`Excel "${file.name}" fusionado: ${addedOrUpdated} registros MH procesados.`);
    } catch (err) {
      notifyUser('Error al leer el archivo Excel: ' + err.message, 'error');
    }
    event.target.value = '';
  };
  reader.readAsArrayBuffer(file);
}

function formatExcelDate(val) {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return formatDateLocal(val);
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    const dt = new Date(1899, 11, 30);
    dt.setDate(dt.getDate() + Math.floor(val));
    return formatDateLocal(dt);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (m) {
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    let dd = a;
    let mm = b;
    if (a > 12) { dd = a; mm = b; }
    else if (b > 12) { dd = b; mm = a; }
    const yyyy = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }
  return '';
}

// ============================================================================
// ACCIONES OPERATIVAS Y EDICIÓN SINCRONIZADA DE EQUIPOS MH
// ============================================================================

function toggleStandBy(equipo, setStandBy) {
  const mh = String(equipo || '').trim().toUpperCase();
  if (!isValidMhCode(mh)) return;
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return;
  }
  const prev = (eqConfig[mh] && typeof eqConfig[mh] === 'object') ? eqConfig[mh] : {};
  const areaReal = resolverAreaRealEquipo(mh, prev.areaReal || '', activosCriticosMap);
  const next = {
    ...prev,
    areaReal,
    standby: Boolean(setStandBy)
  };
  if (setStandBy && !next.note) {
    next.note = 'Stand By / Fuera de línea';
  } else if (!setStandBy && next.note === 'Stand By / Fuera de línea') {
    next.note = '';
  }
  window.MonconAudit?.log('ciclos', setStandBy ? 'standby_on' : 'standby_off', mh, `Stand By: ${setStandBy ? 'Activo' : 'En servicio'}`);
  saveSingleEquipmentConfig(mh, next);
}

function quickUpdateCycle(equipo, newDaysVal) {
  const mh = String(equipo || '').trim().toUpperCase();
  if (!isValidMhCode(mh)) return;
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    renderAll();
    return;
  }
  const prev = (eqConfig[mh] && typeof eqConfig[mh] === 'object') ? eqConfig[mh] : {};
  const areaReal = resolverAreaRealEquipo(mh, prev.areaReal || '', activosCriticosMap);
  const defaultAreaDays = Number(obtenerReglasArea(areaReal).cicloObjetivoDias) || DEFAULT_CYCLE_FALLBACK;
  const days = Math.max(CYCLE_MIN, Math.min(CYCLE_MAX, parseInt(newDaysVal, 10) || defaultAreaDays));

  const next = {
    ...prev,
    areaReal,
    cycleDays: days
  };
  window.MonconAudit?.log('ciclos', 'ajustar_ciclo', mh, `Ciclo ajustado a ${days} días (${areaReal})`);
  saveSingleEquipmentConfig(mh, next);
}

async function markMeasuredToday(equipo, area) {
  const mh = String(equipo || '').trim().toUpperCase();
  if (!isValidMhCode(mh)) {
    notifyUser('Solo se pueden registrar equipos con código MH.', 'error');
    return;
  }
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return;
  }
  const refStr = document.getElementById('refDateInput')?.value || todayISO();
  const ok = await window.MonconUI.confirm({
    title: 'Registrar medición',
    message: `Se registrará una medición ejecutada el ${formatDateDisplay(refStr)} para ${mh}. Si estaba en Stand By se reactivará y su ciclo se reiniciará.`,
    confirmText: 'Registrar',
    icon: 'fa-clipboard-check'
  });
  if (!ok) return;

  const areaReal = resolverAreaRealEquipo(mh, area || '', activosCriticosMap);
  const reglas = obtenerReglasArea(areaReal);
  try {
    await sincronizarEventoCicloPorArea({
      mh,
      area: areaReal,
      fecha: refStr,
      realizado: true,
      om: 'MANUAL',
      actividad: reglas.actividadCicloDefault || 'MEDICIÓN MONCON (ACTUALIZACIÓN CICLO)',
      fuente: 'ciclos-manual',
      critico: eqConfig[mh] ? eqConfig[mh].critico : undefined,
      activosMap: activosCriticosMap
    });
    window.MonconAudit?.log('ciclos', 'medicion', mh, `Medición registrada para ${refStr} en ${areaReal}`);
    notifyUser(`Medición de ${mh} (${areaReal}) registrada y ciclo actualizado.`);
  } catch (err) {
    notifyUser('No se pudo sincronizar la medición: ' + err.message, 'error');
  }
}

function openEditModal(equipo) {
  const mh = String(equipo || '').trim().toUpperCase();
  editingEquipo = mh;
  const all = getConsolidatedEquipments();
  const item = all.find((x) => x.equipo === mh);
  if (!item) return;

  if (window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
    window.MonconUI.marcarEdicion(item.equipo);
  }

  document.getElementById('editModalSubtitle').textContent = `Equipo ${item.equipo} · Área ${item.area} · Última ejecución: ${item.effectiveLastDate ? formatDateDisplay(item.effectiveLastDate) : 'Sin registro'}`;
  document.getElementById('editCycleDays').value = item.cycleDays;
  document.getElementById('editLastDate').value = item.effectiveLastDate || '';
  document.getElementById('editCritico').checked = item.critico;
  document.getElementById('editStandBy').checked = item.isStandBy;
  document.getElementById('editNote').value = item.note || '';

  document.getElementById('editModal').classList.remove('hidden');
}

function setModalDays(d) {
  const el = document.getElementById('editCycleDays');
  if (el) el.value = d;
}

function saveEquipmentConfig() {
  if (!editingEquipo) return;
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return;
  }

  const prev = (eqConfig[editingEquipo] && typeof eqConfig[editingEquipo] === 'object') ? eqConfig[editingEquipo] : {};
  const areaReal = resolverAreaRealEquipo(editingEquipo, prev.areaReal || '', activosCriticosMap);
  const defaultAreaDays = Number(obtenerReglasArea(areaReal).cicloObjetivoDias) || DEFAULT_CYCLE_FALLBACK;

  const days = Math.max(CYCLE_MIN, Math.min(CYCLE_MAX, parseInt(document.getElementById('editCycleDays').value, 10) || defaultAreaDays));
  const lastDt = document.getElementById('editLastDate').value;
  const critico = document.getElementById('editCritico').checked;
  const standby = document.getElementById('editStandBy').checked;
  const note = document.getElementById('editNote').value.trim();

  // Preservar campos cruzados desde Hallazgos e Informes OM / Dynamox (findingId, ultimoCiclo, etc.)
  const next = {
    ...prev,
    areaReal,
    cycleDays: days,
    critico,
    standby,
    note
  };
  if (lastDt) {
    next.overrideLastDate = lastDt;
  } else {
    delete next.overrideLastDate;
  }

  window.MonconAudit?.log('ciclos', 'configurar_equipo', editingEquipo, `Ciclo ${days}D · Crítico:${critico ? 'SI' : 'NO'} · StandBy:${standby ? 'SI' : 'NO'}`);
  saveSingleEquipmentConfig(editingEquipo, next);
  closeModal('editModal');
  notifyUser(`Configuración de ${editingEquipo} guardada.`);
}

function openNewMedicionModal() {
  const refStr = document.getElementById('refDateInput')?.value || todayISO();
  document.getElementById('nmFecha').value = refStr;
  document.getElementById('nmEquipo').value = '';
  document.getElementById('nmArea').value = '';
  document.getElementById('nmEstadoResultado').value = 'MEDIDO';
  document.getElementById('nmMotivoNoMedido').value = '';
  document.getElementById('nmSemana').value = currentPmsWeek(new Date(refStr + 'T00:00:00'));
  document.getElementById('nmActividad').value = CONFIG_PLANTA.reglaAreaPorDefecto.actividadCicloDefault || 'MONCON VIB Y TERMOGRAFÍA';
  if (window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
    window.MonconUI.marcarEdicion('NUEVA MEDICIÓN CICLO');
  }
  document.getElementById('newMedModal').classList.remove('hidden');
}

async function saveNewMeasurement() {
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return;
  }
  const eq = document.getElementById('nmEquipo').value.trim().toUpperCase();
  const rawArea = document.getElementById('nmArea').value.trim();
  const area = resolverAreaRealEquipo(eq, rawArea, activosCriticosMap);
  const fecha = document.getElementById('nmFecha').value;
  const semOrOmRaw = document.getElementById('nmSemana').value.trim();
  const act = document.getElementById('nmActividad').value.trim() || obtenerReglasArea(area).actividadCicloDefault || 'MONCON VIB Y TERMG';
  const resultado = (document.getElementById('nmEstadoResultado') && document.getElementById('nmEstadoResultado').value) || 'MEDIDO';
  const motivoNoMed = (document.getElementById('nmMotivoNoMedido') && document.getElementById('nmMotivoNoMedido').value.trim()) || '';
  const esMedido = resultado !== 'NO_MEDIDO';

  if (!isValidMhCode(eq)) {
    notifyUser('El código de equipo debe tener el formato MH + números (ej. MH2702, MH27100A).', 'error');
    return;
  }
  if (!fecha) {
    notifyUser('Debes ingresar la fecha de ejecución.', 'error');
    return;
  }
  if (!esMedido && !motivoNoMed) {
    notifyUser('Debes ingresar el motivo explícito cuando el equipo queda marcado como No Medido.', 'error');
    return;
  }

  // Si el usuario ingresó un N° de OM largo (ej. 31725905), se guarda como OM; si puso 1-2 dígitos, es semana y OM='MANUAL'.
  const omValue = /^\d{5,}$/.test(semOrOmRaw) ? semOrOmRaw : 'MANUAL';

  try {
    await sincronizarEventoCicloPorArea({
      mh: eq,
      area,
      fecha,
      realizado: esMedido,
      motivo: esMedido ? '' : motivoNoMed,
      om: omValue,
      actividad: act,
      fuente: 'ciclos-manual',
      critico: eqConfig[eq] ? eqConfig[eq].critico : undefined,
      activosMap: activosCriticosMap
    });
    window.MonconAudit?.log('ciclos', esMedido ? 'medicion_manual' : 'no_medido_manual', eq, `${esMedido ? 'Medido' : 'No medido'} el ${fecha} (${area})`);
    closeModal('newMedModal');
    notifyUser(`${eq} actualizado como ${esMedido ? 'Medido en Ciclo' : 'No Medido'} (${area}).`);
  } catch (err) {
    notifyUser('Error registrando en ciclos: ' + err.message, 'error');
  }
}

function openBatchCycleModal() {
  if (window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
    window.MonconUI.marcarEdicion('AJUSTE MASIVO CICLOS');
  }
  document.getElementById('batchModal').classList.remove('hidden');
}

function applyBatchCycles() {
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return;
  }
  const raw = document.getElementById('batchEquipos').value.toUpperCase();
  const codes = Array.from(new Set(raw.split(/[\s,;]+/).map((s) => s.trim()).filter(isValidMhCode)));
  const days = Math.max(CYCLE_MIN, Math.min(CYCLE_MAX, parseInt(document.getElementById('batchDays').value, 10) || 14));
  const note = document.getElementById('batchNote').value.trim();

  if (codes.length === 0) {
    notifyUser('Ingresa al menos un código de equipo válido que comience con MH.', 'error');
    return;
  }

  const patch = {};
  codes.forEach((eq) => {
    const prev = (eqConfig[eq] && typeof eqConfig[eq] === 'object') ? eqConfig[eq] : {};
    const areaReal = resolverAreaRealEquipo(eq, prev.areaReal || '', activosCriticosMap);
    const next = {
      ...prev,
      areaReal,
      cycleDays: days
    };
    if (note) next.note = note;
    patch[eq] = next;
  });

  window.MonconAudit?.log('ciclos', 'ajuste_masivo', `${codes.length} equipos`, `Ciclo ${days}D: ${codes.slice(0, 8).join(', ')}`);
  saveConfigPatch(patch);
  closeModal('batchModal');
  notifyUser(`Ciclo de ${days}D aplicado a ${codes.length} equipo(s).`);
}

async function resetAllCyclesTo30() {
  if (!canEdit()) {
    notifyUser('Tu perfil es de solo lectura.', 'error');
    return;
  }
  const ok = await window.MonconUI.confirm({
    title: 'Restablecer ciclos objetivo',
    message: 'Todos los equipos volverán al ciclo objetivo estándar de su Área Real (30D en proceso planta / 90D en líneas eléctricas).',
    confirmText: 'Restablecer',
    tone: 'danger',
    icon: 'fa-rotate-left'
  });
  if (!ok) return;

  window.MonconAudit?.log('ciclos', 'restablecer', NODE_CONFIG, 'Todos los equipos restablecidos al ciclo estándar de su área');
  const patch = {};
  Object.keys(eqConfig).forEach((eq) => {
    if (!isValidMhCode(eq)) return;
    const prev = eqConfig[eq] || {};
    const areaReal = resolverAreaRealEquipo(eq, prev.areaReal || '', activosCriticosMap);
    const defaultDays = Number(obtenerReglasArea(areaReal).cicloObjetivoDias) || DEFAULT_CYCLE_FALLBACK;
    patch[eq] = {
      ...prev,
      areaReal,
      cycleDays: defaultDays
    };
  });
  await saveConfigPatch(patch);
  closeModal('batchModal');
  notifyUser('Ciclos restablecidos al objetivo estándar por área.');
}

function openEqDetail(equipo) {
  const mh = String(equipo || '').trim().toUpperCase();
  const { combinedRecords } = getCombinedRecordsForIndex();
  const eqRows = combinedRecords
    .filter((r) => isMhRecord(r) && r.e === mh)
    .sort((a, b) => (b.fe || b.fp || '').localeCompare(a.fe || a.fp || '') || (b.s || '').localeCompare(a.s || ''));

  const info = getConsolidatedEquipments().find((x) => x.equipo === mh);
  const projection = info && info.projectedPms
    ? `${info.projectedPms} (${formatDateDisplay(info.projectedDateStr)})`
    : 'sin proyección';
  const areaLabel = info ? info.area : resolverAreaRealEquipo(mh, '', activosCriticosMap);

  document.getElementById('eqDetailTitle').textContent = `Historial Completo · ${mh} (${areaLabel})`;
  document.getElementById('eqDetailSub').textContent = `${eqRows.length} intervenciones registradas · Próxima medición probable: ${projection}`;

  document.getElementById('eqDetailBody').innerHTML = eqRows.map((r) => `
    <tr>
      <td class="py-2 px-3 font-bold text-blue-700 mono">S${escapeHtml(r.s)}</td>
      <td class="py-2 px-3 mono text-slate-500">${r.fp ? escapeHtml(formatDateDisplay(r.fp)) : '—'}</td>
      <td class="py-2 px-3 mono text-slate-500">${escapeHtml(r.om)}</td>
      <td class="py-2 px-3 text-slate-700">${escapeHtml(r.ac)}</td>
      <td class="py-2 px-3">${r.r === 1 ? '<span class="text-emerald-700 font-bold">✓ Realizado</span>' : '<span class="text-rose-700 font-bold">✕ Pendiente</span>'}</td>
      <td class="py-2 px-3 mono text-slate-700">${r.fe ? escapeHtml(formatDateDisplay(r.fe)) : '—'}</td>
      <td class="py-2 px-3 text-slate-500 italic">${escapeHtml(r.m || '—')}</td>
    </tr>
  `).join('');

  document.getElementById('eqDetailModal').classList.remove('hidden');
}

// ============================================================================
// REPORTES: WHATSAPP, PDF CORPORATIVO (pdf-report.js) Y CSV
// ============================================================================

function openWhatsappModal() {
  const refStr = document.getElementById('refDateInput')?.value || todayISO();
  const { list: all, areasResumen } = getConsolidatedState();

  const medidosGlobal = all.filter((x) => x.estadoCicloActual === 'MEDIDO_EN_CICLO').length;
  const pctGlobal = all.length > 0 ? Math.round((medidosGlobal / all.length) * 100) : 0;

  const proximos = all.filter((x) => x.status === 'PROXIMO').sort((a, b) => a.diasRestantes - b.diasRestantes);
  const seguimientos = all.filter((x) => x.isSeguimiento).sort((a, b) => (a.diasRestantes ?? 999) - (b.diasRestantes ?? 999));
  const vencidosRec = all.filter((x) => x.status === 'VENCIDO' && x.diasRestantes >= -15).sort((a, b) => b.diasRestantes - a.diasRestantes);
  const standByList = all.filter((x) => x.isStandBy);

  const plantaNombre = (CONFIG_PLANTA.identidad && CONFIG_PLANTA.identidad.planta) || 'Mina Los Colorados';
  let msg = `*CONTROL DE CICLOS MONCON - ${plantaNombre.toUpperCase()}*\n`;
  msg += `📅 Fecha corte: ${formatDateDisplay(refStr)} | Cumplimiento Ciclo: *${pctGlobal}%* (${medidosGlobal}/${all.length})\n\n`;

  if (areasResumen.length > 0) {
    msg += `📊 *AVANCE CICLO VIGENTE POR ÁREA REAL:*\n`;
    areasResumen.forEach((ar) => {
      msg += `• *${ar.area}*: *${ar.pctCumplimiento}%* (✓${ar.medidos} | ⏳${ar.pendientes} | ⊘${ar.noMedidos})\n`;
    });
    msg += `\n`;
  }

  msg += `🟣 *EQUIPOS EN SEGUIMIENTO (CICLO PERSONALIZADO): ${seguimientos.length}*\n`;
  if (seguimientos.length === 0) {
    msg += `• Sin equipos con ciclo modificado.\n`;
  } else {
    seguimientos.forEach((e) => {
      msg += `• *${e.equipo}* (${e.area}) | Ciclo: ${e.cycleDays}D | Últ: ${e.effectiveLastDate ? formatDateDisplay(e.effectiveLastDate) : 'S/F'} | Restan: *${e.diasRestantes ?? '—'}d* | Proy: ${e.projectedPms || '—'} ${e.note ? `(${e.note})` : ''}\n`;
    });
  }

  msg += `\n🟡 *PRÓXIMOS A VENCER (≤ 7 DÍAS): ${proximos.length}*\n`;
  proximos.slice(0, 20).forEach((e) => {
    msg += `• *${e.equipo}* (${e.area})${e.critico ? ' 🔥' : ''} | Últ: ${formatDateDisplay(e.effectiveLastDate)} | Vence en *${e.diasRestantes}d* (${formatDateDisplay(e.nextDateStr)}) | Proy: ${e.projectedPms} (${formatDateDisplay(e.projectedDateStr)})\n`;
  });

  msg += `\n🔴 *VENCIDOS RECIENTES (1 A 15 DÍAS DE ATRASO): ${vencidosRec.length}*\n`;
  vencidosRec.slice(0, 20).forEach((e) => {
    msg += `• *${e.equipo}* (${e.area})${e.critico ? ' 🔥' : ''} | Últ: ${formatDateDisplay(e.effectiveLastDate)} | Atraso: *${Math.abs(e.diasRestantes)}d* | Reagendar: ${e.projectedPms} (${formatDateDisplay(e.projectedDateStr)})\n`;
  });

  if (standByList.length > 0) {
    msg += `\n⚪ *EN STAND BY / FUERA DE LÍNEA: ${standByList.length}* (${standByList.map((x) => x.equipo).join(', ')})\n`;
  }

  document.getElementById('waText').value = msg;
  document.getElementById('waModal').classList.remove('hidden');
}

async function copyWhatsappText() {
  const ta = document.getElementById('waText');
  if (!ta) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(ta.value);
    } else {
      ta.select();
      document.execCommand('copy');
    }
    notifyUser('Resumen copiado al portapapeles.');
  } catch (e) {
    ta.select();
    document.execCommand('copy');
    notifyUser('Resumen copiado al portapapeles.');
  }
}

async function exportPdfReport() {
  const body = document.getElementById('consolidadoBody');
  const table = body.closest('table');
  const headers = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.replace(/\s+/g, ' ').trim());
  const keep = headers.map((h, i) => (/acci/i.test(h) ? -1 : i)).filter((i) => i >= 0);
  const rows = Array.from(body.querySelectorAll('tr'))
    .map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.replace(/\s+/g, ' ').trim()))
    .filter((cells) => cells.length >= keep.length)
    .map((cells) => keep.map((i) => cells[i] || '—'));

  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  const stamp = `${dd}-${mm}-${yy}`;
  const kpi = (id) => (document.getElementById(id) ? document.getElementById(id).textContent.trim() : '—');
  const filter = document.getElementById('statusFilter');
  const areaFilter = document.getElementById('areaFilter');

  const { areasResumen } = getConsolidatedState();
  const areaRowsPdf = areasResumen.map((ar) => [
    ar.area,
    ar.proceso,
    String(ar.total),
    String(ar.medidos),
    String(ar.pendientes),
    String(ar.noMedidos),
    `${ar.pctCumplimiento}%`
  ]);

  const identidad = CONFIG_PLANTA.identidad || {};
  const pref = (CONFIG_PLANTA.operativo && CONFIG_PLANTA.operativo.prefijos && CONFIG_PLANTA.operativo.prefijos.cicloReporte) || 'CIC-';

  await generateCorporatePdf({
    title: 'Ciclos de Medición y Cumplimiento por Área',
    subtitle: `${identidad.organizacion || 'CPF Ingeniería Ltda'} · ${identidad.planta || 'Mina Los Colorados'} · Consolidado de equipos y avance del ciclo vigente`,
    reference: `${pref}${dd}${mm}${yy}`,
    status: { text: 'CONSOLIDADO', tone: 'info' },
    meta: [
      { label: 'Fecha de emisión', value: stamp },
      { label: 'Área seleccionada', value: areaFilter && areaFilter.value !== 'ALL' ? areaFilter.value : 'Todas las áreas' },
      { label: 'Filtro de estado', value: filter ? filter.selectedOptions[0].text : 'Todos' },
      { label: 'Equipos en tabla', value: String(rows.length) }
    ],
    kpis: [
      { label: 'Equipos', value: kpi('kpiTotal'), sub: kpi('kpiRecordsSub'), tone: 'navy' },
      { label: 'Vencidos', value: kpi('kpiVencidos'), tone: 'critical' },
      { label: 'Próximos', value: kpi('kpiProximos'), tone: 'warning' },
      { label: 'Al día', value: kpi('kpiAlDia'), tone: 'normal' }
    ],
    sections: [
      {
        heading: 'Avance del Ciclo Vigente por Área Real',
        table: {
          headers: ['Área Real', 'Proceso', 'Total MH', 'Medidos', 'Pendientes', 'No Medidos', '% Cumpl.'],
          rows: areaRowsPdf
        }
      },
      { heading: 'Consolidado por equipo', table: { headers: keep.map((i) => headers[i]), rows } }
    ],
    fileName: `Ciclos_${stamp}.pdf`
  });
}

function exportConsolidatedCSV() {
  const all = getConsolidatedEquipments();
  const headers = [
    'Estado_Ciclo_Actual', 'Estado_Consolidado', 'Area_Real', 'Equipo', 'Critico',
    'Ultima_Medicion', 'Dias_Transcurridos', 'Ciclo_Objetivo_Dias', 'Dias_Restantes',
    'Proxima_Fecha', 'Proyeccion_PMS', 'Fecha_Proyectada', 'Nota_Seguimiento', 'Ultimo_Motivo'
  ];
  const rows = all.map((e) => [
    e.metaEstadoCiclo ? e.metaEstadoCiclo.etiqueta : e.estadoCicloActual,
    e.status,
    e.area,
    e.equipo,
    e.critico ? 'SI' : 'NO',
    e.effectiveLastDate ? formatDateDisplay(e.effectiveLastDate) : '',
    e.diasTranscurridos !== null ? e.diasTranscurridos : '',
    e.cycleDays,
    e.diasRestantes !== null ? e.diasRestantes : '',
    e.isStandBy ? 'STAND BY' : (e.nextDateStr !== '—' ? formatDateDisplay(e.nextDateStr) : e.nextDateStr),
    e.projectedPms || '',
    e.projectedDateStr !== '—' ? formatDateDisplay(e.projectedDateStr) : '',
    `"${(e.note || '').replace(/"/g, '""')}"`,
    `"${(e.motivoCiclo || e.lastMotivo || '').replace(/"/g, '""')}"`
  ]);

  const csvContent = '\uFEFF' + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Consolidado_Ciclos_MONCON_${document.getElementById('refDateInput')?.value || todayISO()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// PESTAÑAS, SELECTORES Y CIERRE DE MODALES
// ============================================================================

function getProyeccionPmsItems(allEquipments) {
  const list = Array.isArray(allEquipments) ? allEquipments : getConsolidatedEquipments();
  const targetPms = document.getElementById('proyeccionWeekSelect')?.value || '';
  const includeOverdue = document.getElementById('proyeccionIncludeOverdue')?.checked !== false;
  const areaVal = document.getElementById('areaFilter')?.value || 'ALL';
  const q = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();

  const items = [];
  list.forEach((item) => {
    if (item.isStandBy) return;
    if (areaVal !== 'ALL' && item.area !== areaVal) return;
    if (q && !`${item.equipo} ${item.area} ${item.note || ''} ${item.lastEjecAct || ''}`.toLowerCase().includes(q)) return;

    const exactMatch = item.projectedPms === targetPms;
    const isShortCycle = item.cycleDays < 30;
    const isOverdue = item.status === 'VENCIDO';

    let motivo = null;
    let rank = 9;
    if (exactMatch && isShortCycle) {
      motivo = 'SEGUIMIENTO';
      rank = 1;
    } else if (exactMatch) {
      motivo = 'PROGRAMADO';
      rank = 2;
    } else if (includeOverdue && isOverdue) {
      motivo = 'ARRASTRE';
      rank = 3;
    }
    if (!motivo) return;
    items.push({ ...item, motivoProyeccion: motivo, proyRank: rank });
  });

  // Priorizar: 1° Seguimiento acortado, 2° Corresponde en PMS, 3° Arrastre (más vencidos y críticos primero)
  const maxCapRaw = Number(document.getElementById('proyeccionMaxInput')?.value);
  const maxCap = Number.isFinite(maxCapRaw) && maxCapRaw > 0 ? Math.floor(maxCapRaw) : 40;
  items.sort((a, b) =>
    a.proyRank - b.proyRank ||
    (b.isCritico ? 1 : 0) - (a.isCritico ? 1 : 0) ||
    (b.diasTranscurridos || 0) - (a.diasTranscurridos || 0) ||
    a.area.localeCompare(b.area) ||
    a.equipo.localeCompare(b.equipo)
  );
  items.forEach((it, idx) => {
    it.proyOrder = idx + 1;
    it.enCupo = idx < maxCap;
  });
  return { targetPms, maxCap, items };
}

function renderProyeccionPms(allEquipments) {
  const tbody = document.getElementById('proyeccionBody');
  const chipsEl = document.getElementById('proyeccionAreaChips');
  const summaryEl = document.getElementById('proyeccionSummary');
  if (!tbody) return;

  const { targetPms, maxCap, items } = getProyeccionPmsItems(allEquipments);
  const inQuota = items.filter((i) => i.enCupo);
  const backlog = items.length - inQuota.length;
  const cProg = inQuota.filter((i) => i.motivoProyeccion === 'PROGRAMADO').length;
  const cSeg = inQuota.filter((i) => i.motivoProyeccion === 'SEGUIMIENTO').length;
  const cArr = inQuota.filter((i) => i.motivoProyeccion === 'ARRASTRE').length;

  if (summaryEl) {
    summaryEl.textContent = `${inQuota.length} en programa ${targetPms} (máx. ${maxCap}: ${cSeg} seg. · ${cProg} ciclo · ${cArr} arrastre) · ${backlog} en backlog`;
  }

  if (chipsEl) {
    const byArea = new Map();
    inQuota.forEach((i) => byArea.set(i.area, (byArea.get(i.area) || 0) + 1));
    const areas = Array.from(byArea.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    chipsEl.innerHTML = areas.length
      ? areas.map(([a, cnt]) => `<span class="px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold mono">${escapeHtml(a)}: ${cnt}</span>`).join('')
      : '<span class="text-xs text-slate-400">Sin equipos proyectados para los filtros actuales.</span>';
  }

  if (!items.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="py-10 text-center text-slate-500">No hay equipos proyectados para <strong>${escapeHtml(targetPms)}</strong> con los filtros actuales.</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map((item) => {
    const cupoBadge = item.enCupo
      ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold mono">#${item.proyOrder} EN PROGRAMA</span>`
      : `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-semibold mono">#${item.proyOrder} BACKLOG</span>`;
    const rowCls = item.enCupo ? 'hover:bg-slate-50 transition' : 'bg-slate-50/60 text-slate-400 hover:bg-slate-100/60 transition';
    const motBadge = item.motivoProyeccion === 'SEGUIMIENTO'
      ? '<span class="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200 text-[10px] font-bold">Seguimiento Acortado</span>'
      : item.motivoProyeccion === 'PROGRAMADO'
        ? `<span class="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200 text-[10px] font-bold">Corresponde ${escapeHtml(targetPms)}</span>`
        : '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-bold">Arrastre Vencido</span>';

    return `
      <tr class="${rowCls}">
        <td class="py-2 px-2.5 whitespace-nowrap">${cupoBadge}</td>
        <td class="py-2 px-2.5 whitespace-nowrap">${motBadge}</td>
        <td class="py-2 px-2.5 whitespace-nowrap font-semibold text-slate-700 mono">${escapeHtml(item.area)}</td>
        <td class="py-2 px-2.5 whitespace-nowrap">
          <button onclick="openEqDetail(${jsArg(item.equipo)})" class="font-bold text-slate-900 hover:text-blue-600 mono underline decoration-slate-300 underline-offset-2">${escapeHtml(item.equipo)}</button>
        </td>
        <td class="py-2 px-2.5 whitespace-nowrap mono text-slate-600">${item.effectiveLastDate ? formatDateDisplay(item.effectiveLastDate) : 'Sin registro'}</td>
        <td class="py-2 px-2.5 text-center mono font-bold text-slate-700">${item.cycleDays} d</td>
        <td class="py-2 px-2.5 whitespace-nowrap mono text-slate-600">${item.projectedDateStr ? formatDateDisplay(item.projectedDateStr) : '—'}</td>
        <td class="py-2 px-2.5 whitespace-nowrap font-bold text-indigo-700 mono">${escapeHtml(item.projectedPms || '—')}</td>
        <td class="py-2 px-2.5 max-w-[220px] truncate text-slate-600" title="${escapeHtml(item.note || item.lastReason || '')}">${escapeHtml(item.note || item.lastReason || '—')}</td>
      </tr>
    `;
  }).join('');
}

function exportProyeccionPmsCsv() {
  const { targetPms, items } = getProyeccionPmsItems();
  if (!items.length) {
    toast('No hay equipos proyectados para exportar.', 'warning');
    return;
  }
  const headers = ['Ranking', 'Estado_Cupo', 'PMS_Objetivo', 'Motivo_Inclusion', 'Area', 'Equipo', 'Ultima_Medicion', 'Ciclo_Dias', 'Fecha_Proyectada', 'Proyeccion_PMS', 'Nota'];
  const csvRows = [headers.join(',')];
  items.forEach((i) => {
    const vals = [
      String(i.proyOrder),
      i.enCupo ? 'EN_PROGRAMA' : 'BACKLOG',
      targetPms,
      i.motivoProyeccion,
      i.area,
      i.equipo,
      i.effectiveLastDate ? formatDateDisplay(i.effectiveLastDate) : '',
      String(i.cycleDays),
      i.projectedDateStr ? formatDateDisplay(i.projectedDateStr) : '',
      i.projectedPms || '',
      (i.note || i.lastReason || '').replace(/"/g, '""')
    ];
    csvRows.push(vals.map((v) => `"${v}"`).join(','));
  });
  const blob = new Blob(['\uFEFF' + csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Proyeccion_${targetPms}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function switchTab(tab) {
  currentTab = tab;
  const vCons = document.getElementById('viewConsolidado');
  const vHist = document.getElementById('viewHistorial');
  const vProy = document.getElementById('viewProyeccion');
  const bCons = document.getElementById('tabConsolidadoBtn');
  const bHist = document.getElementById('tabHistorialBtn');
  const bProy = document.getElementById('tabProyeccionBtn');

  const activeCls = 'px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white transition flex items-center gap-2';
  const idleCls = 'px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 text-slate-500 hover:bg-slate-200 transition flex items-center gap-2';

  vCons?.classList.toggle('hidden', tab !== 'consolidado');
  vHist?.classList.toggle('hidden', tab !== 'historial');
  vProy?.classList.toggle('hidden', tab !== 'proyeccion');
  if (bCons) bCons.className = tab === 'consolidado' ? activeCls : idleCls;
  if (bHist) bHist.className = tab === 'historial' ? activeCls : idleCls;
  if (bProy) bProy.className = tab === 'proyeccion' ? activeCls : idleCls;

  if (tab === 'historial') renderHistorial();
  if (tab === 'proyeccion') renderProyeccionPms();
}

function setQuickStatus(status) {
  switchTab('consolidado');
  const sel = document.getElementById('statusFilter');
  if (sel) sel.value = status;
  renderAll();
}

function ensureSelectAreaOption(sel, areaCode) {
  if (!sel || !areaCode) return;
  if (!Array.from(sel.options).some((o) => o.value === areaCode)) {
    const opt = document.createElement('option');
    opt.value = areaCode;
    opt.textContent = areaCode;
    sel.appendChild(opt);
  }
}

function populateFilterDropdowns() {
  const { combinedRecords } = getCombinedRecordsForIndex();
  const catalogAreas = obtenerCatalogoAreas(activosCriticosMap, combinedRecords.map((r) => r.a));
  const areaCodes = catalogAreas.map((c) => c.codigo);

  const areaSel = document.getElementById('areaFilter');
  if (areaSel) {
    const currArea = areaSel.value;
    areaSel.innerHTML = '<option value="ALL">Todas las Áreas</option>' +
      catalogAreas.map((c) => `<option value="${escapeHtml(c.codigo)}">${escapeHtml(c.codigo)} · ${escapeHtml(c.proceso)}</option>`).join('');
    if (areaCodes.includes(currArea)) areaSel.value = currArea;
  }

  const nmAreaSel = document.getElementById('nmArea');
  if (nmAreaSel) {
    const prevNm = nmAreaSel.value;
    nmAreaSel.innerHTML = '<option value="">Auto según activo…</option>' +
      catalogAreas.map((c) => `<option value="${escapeHtml(c.codigo)}">${escapeHtml(c.codigo)} · ${escapeHtml(c.proceso)}</option>`).join('');
    if (areaCodes.includes(prevNm)) nmAreaSel.value = prevNm;
  }

  const sems = Array.from(new Set(combinedRecords.map((r) => r.s).filter(Boolean))).sort((a, b) => b.localeCompare(a));
  const semSel = document.getElementById('semanaFilter');
  if (semSel) {
    const currSem = semSel.value;
    semSel.innerHTML = '<option value="ALL">Todas las semanas</option>' +
      sems.map((s) => `<option value="${escapeHtml(s)}">Semana ${escapeHtml(s)}</option>`).join('');
    if (sems.includes(currSem)) semSel.value = currSem;
  }

  const eqSet = new Set(combinedRecords.map((r) => r.e.trim().toUpperCase()).filter(Boolean));
  Object.keys(activosCriticosMap || {}).forEach((mh) => { if (isValidMhCode(mh)) eqSet.add(mh); });
  Object.keys(CONFIG_PLANTA.areaPorEquipo || {}).forEach((mh) => { if (isValidMhCode(mh)) eqSet.add(mh); });
  Object.values(dynamoxSensorsMap || {}).forEach((s) => {
    const tag = String((s && s.tagEquipo) || '').trim().toUpperCase();
    if (isValidMhCode(tag)) eqSet.add(tag);
  });

  const eqs = Array.from(eqSet).sort();
  const dl = document.getElementById('equiposDatalist');
  if (dl) {
    dl.innerHTML = eqs.map((e) => `<option value="${escapeHtml(e)}">`).join('');
  }
}

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
  if (['editModal', 'newMedModal', 'batchModal'].includes(id) && window.MonconUI && typeof window.MonconUI.marcarEdicion === 'function') {
    window.MonconUI.marcarEdicion(null);
  }
}

// Exponer funciones al ámbito global window para eventos inline en ciclos.html
Object.assign(window, {
  exportPdfReport,
  openWhatsappModal,
  exportConsolidatedCSV,
  exportProyeccionPmsCsv,
  resetToBaseHistory,
  setQuickStatus,
  filterByAreaCard,
  switchTab,
  openNewMedicionModal,
  openBatchCycleModal,
  quickUpdateCycle,
  markMeasuredToday,
  toggleStandBy,
  openEditModal,
  setModalDays,
  saveEquipmentConfig,
  saveNewMeasurement,
  applyBatchCycles,
  resetAllCyclesTo30,
  openEqDetail,
  copyWhatsappText,
  closeModal
});

// Arranque seguro respetando el ciclo de vida del DOM y de moncon-auth-ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindUiListeners);
} else {
  bindUiListeners();
}

if (window.MonconAuth && window.MonconAuth.user) {
  initFirebaseSync();
} else {
  document.addEventListener('moncon-auth-ready', initFirebaseSync, { once: true });
}
