// ============================================================================
// CONFIGURACIÓN CENTRALIZADA DE LA PLANTA
// ----------------------------------------------------------------------------
// Única fuente de verdad para identidad, áreas, técnicas, criticidad y rutas
// de Firebase. Para llevar la suite a otra planta, se edita SOLO este archivo.
//
// Uso (módulo ES):
//   import { CONFIG_PLANTA } from './js/config-planta.js';
//
// También queda expuesto como window.CONFIG_PLANTA para scripts inline que
// aún no pueden usar imports. Este módulo NO inicializa Firebase ni toca el DOM.
//
// Nota: las áreas y técnicas se derivan de los datos existentes en el sistema;
// las subáreas no están modeladas hoy y se dejan como arreglos vacíos listos
// para completar por planta. No se duplican aquí los catálogos que ya viven en
// js/biblioteca-contenido.js (MACHINES, KNOWLEDGE, ARTICLES, GLOSSARY).
// ============================================================================

export const CONFIG_PLANTA = {
  version: '2026-12-06a',

  // ---------------------------------------------------------------------------
  // Identidad del sitio
  // ---------------------------------------------------------------------------
  identidad: {
    planta: 'Mina Los Colorados',
    faena: 'Mina Los Colorados',
    organizacion: 'CPF Ingeniería Ltda',
    unidad: 'CMP',
    logo: './assets/logo-cpf.png',
    subtitulo: 'Monitoreo de condiciones y confiabilidad de activos',
    lema: 'Suite predictiva CMP',
    equipo: 'Equipo de Monitoreo de Condiciones Planta',
    desarrollador: 'Francisco Leiva',
    dominioCorreo: '@ndtcpf.cl'
  },

  // ---------------------------------------------------------------------------
  // Navegación común (una sola barra para las 6 vistas)
  // "roles" vacío = visible para todos; js/ui.js conserva data-roles para que
  // auth.js aplique los permisos reales. No crear menús en los HTML.
  // ---------------------------------------------------------------------------
  navegacion: [
    { id: 'portal', href: './index.html', etiqueta: 'Portal', icono: 'fa-gauge-high', roles: [] },
    { id: 'ciclos', href: './ciclos.html', etiqueta: 'Ciclos', icono: 'fa-gauge-dial', roles: [] },
    { id: 'hallazgos', href: './hallazgos.html', etiqueta: 'Hallazgos', icono: 'fa-clipboard-check', roles: [] },
    { id: 'ruf-rul', href: './ruf-rul.html', etiqueta: 'RUF / RUL', icono: 'fa-chart-line', roles: [] },
    { id: 'biblioteca', href: './biblioteca.html', etiqueta: 'Biblioteca', icono: 'fa-book-open-reader', roles: [] },
    { id: 'usuarios', href: './usuarios.html', etiqueta: 'Usuarios', icono: 'fa-users-gear', roles: ['administrador'] }
  ],

  // ---------------------------------------------------------------------------
  // Áreas y subáreas operativas
  // Códigos observados en EQ_AREA_MAP (hallazgos) y en los registros de ciclos.
  // Las variantes de texto se conservan como alias para no perder datos.
  // ---------------------------------------------------------------------------
  areas: [
    { codigo: 'AR49', etiqueta: 'AR49', alias: [], subareas: [] },
    { codigo: 'AR50', etiqueta: 'AR50', alias: [], subareas: [] },
    { codigo: 'AR51', etiqueta: 'AR51', alias: [], subareas: [] },
    { codigo: 'AR52', etiqueta: 'AR52', alias: [], subareas: [] },
    { codigo: 'AR53', etiqueta: 'AR53', alias: [], subareas: [] },
    { codigo: 'AR54', etiqueta: 'AR54', alias: [], subareas: [] },
    { codigo: 'AR55', etiqueta: 'AR55', alias: [], subareas: [] },
    { codigo: 'AR61', etiqueta: 'AR61', alias: [], subareas: [] },
    { codigo: 'AR82', etiqueta: 'AR82', alias: [], subareas: [] },
    { codigo: 'AR84', etiqueta: 'AR84', alias: [], subareas: [] },
    { codigo: 'LINEA ELECTRICA', etiqueta: 'Línea Eléctrica', alias: ['Linea Electrica'], subareas: [] },
    { codigo: 'LITR', etiqueta: 'Línea de Transmisión', alias: [], subareas: [] },
    { codigo: 'SSEE', etiqueta: 'Subestación Eléctrica', alias: [], subareas: [] },
    { codigo: 'LIDB', etiqueta: 'LIDB', alias: [], subareas: [] },
    { codigo: 'SEPT', etiqueta: 'SEPT', alias: [], subareas: [] }
  ],
  areaPorDefecto: 'PLANTA',
  // Mapa equipo -> área, tomado de hallazgos.html (EQ_AREA_MAP). Se conserva
  // íntegro para no cambiar el autocompletado actual del formulario.
  areaPorEquipo: {
    MH3121: 'AR61', MH3471: 'AR82', MH3479: 'AR82', MH2716: 'AR53', MH2717: 'AR53',
    MH27100A: 'AR61', MH27100B: 'AR61', MH3410: 'AR53', MH3403: 'AR53', MH2793: 'AR61',
    MH2709: 'AR52', MH3411: 'AR53', MH3412: 'AR53', MH3421: 'AR53', MH3422: 'AR53',
    MH3423: 'AR53', MH3020: 'AR84', MH3321: 'AR82', MH3322: 'AR82', MH3323: 'AR82',
    MH3324: 'AR82', MH3003: 'AR54', MH2713: 'AR52', MH2728: 'AR54', MH3280: 'AR61',
    MH2726: 'AR54', MH2724: 'AR54', MH27155: 'AR54', MH2421: 'AR82', MH27203: 'AR82',
    MH27206: 'AR82', MH27207: 'AR82', MH27210: 'AR82', MH27153: 'AR54', MH3443: 'AR61',
    MH3442: 'AR61', MH3444: 'AR61', MH3445: 'AR61', MH3446: 'AR61', MH3447: 'AR61',
    MH27306: 'AR84', MH3448: 'AR61', MH3449: 'AR61', MH3450: 'AR61', MH3451: 'AR61',
    MH27138: 'AR54', MH27136: 'AR54', MH27144: 'AR54', MH27143: 'AR54', MH2702: 'AR50',
    MH3472: 'AR82', MH3473: 'AR82', MH3474: 'AR82', MH3475: 'AR82', MH3476: 'AR82',
    MH3477: 'AR82', MH3478: 'AR82', MH3480: 'AR82', MH27100: 'AR61', MH27101: 'AR61',
    MH3120: 'AR61', MH3481: 'AR82', MH3482: 'AR82', MH3483: 'AR82', MH3484: 'AR82',
    MH3485: 'AR82', MH3486: 'AR82', MH27501: 'AR84', MH27502: 'AR84', MH27504: 'AR84',
    MH27505: 'AR84', MH3103: 'AR52', MH2401: 'AR51', MH2701: 'AR51', MH2730: 'AR54',
    MH2727: 'AR54', MH2501: 'AR52', MH2708: 'AR52', MH2710: 'AR52', MH2712: 'AR52',
    MH2714: 'AR52', MH27141: 'AR54', MH2729: 'AR54', MH2798: 'AR61', AR52: 'AR52',
    AR82: 'AR82', MH2720: 'AR52', MH2721: 'AR52', MH27401: 'AR55', MH27402: 'AR55',
    MH27403: 'AR55', MH27404: 'AR55', MH27405: 'AR55', MH27406: 'AR55', MH27407: 'AR55',
    MH27408: 'AR55', MH3141: 'AR55', MH3142: 'AR55', MH2741: 'AR55', MH3401: 'AR53',
    MH3402: 'AR53', MH3404: 'AR53', MH3405: 'AR53', MH3406: 'AR53', MH3407: 'AR53',
    MH3408: 'AR53', MH3409: 'AR53', MH3424: 'AR53', MH27133: 'AR54', MH27134: 'AR54',
    MH27135: 'AR54', MH2718A: 'AR49', MH2718: 'AR49', MH2718B: 'AR49', MH2703: 'AR52',
    MH2704: 'AR52', MH2705: 'AR52', MH2706: 'AR52', MH2711: 'AR52', MH27204: 'AR52',
    MH27205: 'AR52', MH3102: 'AR52', MH27208: 'AR82', MH27211: 'AR82', MH27213: 'AR82',
    MH27214: 'AR82', MH27215: 'AR82', MH27216: 'AR82', MH27219: 'AR82', MH27220: 'AR82',
    MH3105: 'AR82', MH27302: 'AR84', MH27303: 'AR84', MH27304: 'AR84', MH27305: 'AR84',
    MH2790: 'AR61', MH2791: 'AR61', MH27310: 'AR84', MH3130: 'AR84', MH27150: 'AR61',
    MH27151: 'AR61', MH2780: 'AR61', MH2781: 'AR61', MH2782: 'AR61', MH2783: 'AR61',
    MH2785: 'AR61', MH2786: 'AR61', MH2787: 'AR61', MH2788: 'AR61', MH2715: 'AR52',
    MH3104: 'AR82', MH4044: 'AR82', MH4045: 'AR82', MH2784: 'AR61', MH2792: 'AR61',
    MH2794: 'AR61', MH2795: 'AR61', MH2796: 'AR61', MH2797: 'AR61', MH2799: 'AR61',
    MH3101: 'AR51', MH3413: 'AR53', MH3414: 'AR53', MH3415: 'AR53', MH3416: 'AR53',
    MH3417: 'AR53', MH3418: 'AR53', MH3419: 'AR53', MH3420: 'AR53', MH3002: 'AR54',
    MH27209: 'AR82', MH27212: 'AR82', MH2402: 'AR52', MH2502: 'AR82', MH8005C: 'SSEE',
    MH8005D: 'SSEE', MH8100: 'SSEE', MH27503: 'AR54', MH81100: 'SSEE',
    MH8005B: 'LINEA ELECTRICA', MH4004: 'AR50', MH4043: 'AR82', MH8001: 'SSEE',
    MH8004B: 'LITR', MH2723: 'AR54', MH8005A: 'LINEA ELECTRICA', MH4041: 'AR82',
    MH3256: 'AR61', MH3257: 'AR61', MH3258: 'AR61', MH3259: 'AR61', MH3260: 'AR61',
    MH3261: 'AR61', MH3262: 'AR61', MH3263: 'AR61', MH3264: 'AR61', MH3265: 'AR61',
    MH3266: 'AR61', MH3267: 'AR61', MH3268: 'AR61', MH3269: 'AR61', MH3270: 'AR61',
    MH3271: 'AR61', MH3001: 'AR54', MH27137: 'AR54', MH27120: 'AR61', MH27148: 'AR61',
    MH27149: 'AR61', MH3212: 'AR53', MH3213: 'AR53', MH3216: 'AR53', MH3217: 'AR53',
    MH3218: 'AR53', MH3219: 'AR53', MH3220: 'AR53', MH3221: 'AR53', MH3222: 'AR53',
    MH3223: 'AR53', MH3252: 'AR61', MH3253: 'AR61', MH3254: 'AR61', MH3255: 'AR61',
    MH4042: 'AR82', MH3201: 'AR50', MH3202: 'AR50', MH3203: 'AR50', MH3204: 'AR50',
    MH3205: 'AR50', MH4001: 'AR51', MH4005: 'AR52', MH27142: 'AR54', MH4069: 'AR49',
    M22402: 'AR52', MH3287: 'AR82', MH3288: 'AR82', AR55: 'AR55', AR84: 'AR84',
    AR49: 'AR49', AR53: 'AR53', MH3290: 'AR82', MH3293: 'AR82', MH3294: 'AR82',
    MH3295: 'AR82', MH3296: 'AR82', MH3297: 'AR82', MH3291: 'AR82', MH3292: 'AR82',
    MH3207: 'AR52', MH3208: 'AR52', MH3209: 'AR52', MH3210: 'AR52', MH3289: 'AR82',
    MH27147: 'AR61'
  },

  // ---------------------------------------------------------------------------
  // Técnicas de Monitoreo de Condición y equipos de medición asociados
  // Las técnicas son las que ya usan los formularios de hallazgos. Los
  // instrumentos son el catálogo base sugerido: ajustar instrumentos, marcas y
  // rangos según la planta destino.
  // ---------------------------------------------------------------------------
  tecnicas: [
    {
      clave: 'Vibraciones',
      etiqueta: 'Vibraciones',
      instrumentos: ['Acelerómetro / sensor de vibración', 'Colector de datos', 'Analizador de espectro (FFT)'],
      unidades: ['mm/s RMS', 'gE', 'Hz'],
      referencia: 'ISO 20816-3'
    },
    {
      clave: 'Termografía',
      etiqueta: 'Termografía',
      instrumentos: ['Cámara termográfica', 'Termómetro infrarrojo'],
      unidades: ['°C', 'ΔT'],
      referencia: 'Inspección térmica de apoyos y cajas'
    },
    {
      clave: 'Ultrasonido / END',
      etiqueta: 'Ultrasonido / END',
      instrumentos: ['Detector de ultrasonido', 'Tintas penetrantes', 'Equipo de END'],
      unidades: ['dB', 'Indicación visual'],
      referencia: 'Ensayos no destructivos'
    },
    {
      clave: 'Inspección Visual / Mecánica',
      etiqueta: 'Inspección Visual / Mecánica',
      instrumentos: ['Inspección visual', 'Herramienta manual', 'Registro fotográfico'],
      unidades: ['—'],
      referencia: 'Checklist de terreno'
    },
    {
      clave: 'Lubricación / Fugas',
      etiqueta: 'Lubricación / Fugas',
      instrumentos: ['Kit de muestreo de aceite', 'Analizador de partículas', 'Detector de fugas'],
      unidades: ['ppm', 'ISO 4406', 'PQ', '°C'],
      referencia: 'Análisis de aceite y ferrografía'
    }
  ],
  tecnicaPorDefecto: 'Inspección Visual / Mecánica',
  tecnicasPalabrasClave: {
    Termografía: ['temperatura', 'grados', '°c', 'termog', 'alza térmica'],
    Vibraciones: ['vibracion', 'envolvente', 'ge', 'espectro', 'armonicos', 'rms'],
    'Ultrasonido / END': ['ultrasond', 'ultrasonid', 'tintas', 'fisura', 'end'],
    'Lubricación / Fugas': ['fuga', 'aceite', 'lubric']
  },

  // ---------------------------------------------------------------------------
  // Diccionario de criticidad / semáforo
  // "prioridad": 3 = máxima atención, 0 = sin atención. "orden": 0 = primero
  // al ordenar listas (coherente con el sevOrder histórico de hallazgos).
  // "css" son las clases del semáforo definidas en css/theme.css.
  // ---------------------------------------------------------------------------
  criticidad: {
    NORMAL: {
      etiqueta: 'NORMAL',
      prioridad: 1,
      orden: 2,
      css: 'status-ok',
      icono: '🟢',
      descripcion: 'Dentro de ventana normal, sin acción inmediata.'
    },
    ALERTA: {
      etiqueta: 'ALERTA',
      prioridad: 2,
      orden: 1,
      css: 'status-warn',
      icono: '🟡',
      descripcion: 'Requiere seguimiento y planificación.'
    },
    CRITICO: {
      etiqueta: 'CRÍTICO',
      prioridad: 3,
      orden: 0,
      css: 'status-crit',
      icono: '🔴',
      descripcion: 'Prioridad de intervención inmediata.'
    },
    DETENIDO: {
      etiqueta: 'DETENIDO',
      prioridad: 0,
      orden: 3,
      css: 'status-info',
      icono: '⚪',
      descripcion: 'Fuera de línea, en reserva o sin ejecución; no genera urgencia.'
    }
  },
  // Correspondencia con los valores históricos guardados en Firebase.
  aliasCriticidad: {
    CRITICA: 'CRITICO',
    ALTA: 'ALERTA',
    MEDIA: 'ALERTA',
    VENCIDO: 'CRITICO',
    PROXIMO: 'ALERTA',
    ALDIA: 'NORMAL',
    SIN_MEDICION: 'NORMAL',
    FUERA_DE_LINEA: 'DETENIDO',
    STAND_BY: 'DETENIDO',
    RESUELTO: 'NORMAL',
    ACTIVO: 'ALERTA'
  },
  // Servicios de criticidad específicos de cada módulo (no reemplazan al diccionario).
  criticidadModulos: {
    hallazgos: {
      CRITICA: { etiqueta: '🔴 Crítica / Emergencia', prioridad: 3, orden: 0, css: 'status-crit', diasSeguimiento: 3 },
      ALTA: { etiqueta: '🟠 Alta (Alarma)', prioridad: 2, orden: 1, css: 'status-warn', diasSeguimiento: 7 },
      MEDIA: { etiqueta: '🟡 Media (Observación)', prioridad: 1, orden: 2, css: 'status-info', diasSeguimiento: 15 }
    },
    ciclos: {
      VENCIDO: { etiqueta: '🔴 Vencidos (< 0 días)', prioridad: 3, orden: 0, css: 'status-crit' },
      PROXIMO: { etiqueta: '🟡 Próximos (0 a 7 días)', prioridad: 2, orden: 1, css: 'status-warn' },
      PROX_Y_VENC: { etiqueta: '⚠️ Próximos + Vencidos (≤ 7d)', prioridad: 2, orden: 1, css: 'status-warn' },
      SEGUIMIENTO: { etiqueta: '🟣 En Seguimiento (Ciclo ≠ 30D)', prioridad: 1, orden: 2, css: 'status-info' },
      ALDIA: { etiqueta: '🟢 Al día (> 7 días)', prioridad: 1, orden: 3, css: 'status-ok' },
      SIN_MEDICION: { etiqueta: '🔵 Sin ejecución registrada', prioridad: 0, orden: 4, css: 'status-info' },
      FUERA_DE_LINEA: { etiqueta: '⚪ Stand By / F/S (Plomo)', prioridad: 0, orden: 5, css: 'status-info' }
    },
    rufRul: {
      A: { etiqueta: 'ZONA A • BUENO', prioridad: 1, orden: 3, css: 'status-ok' },
      B: { etiqueta: 'ZONA B • ACEPTABLE', prioridad: 1, orden: 2, css: 'status-ok' },
      C: { etiqueta: 'ZONA C • ALERTA / RESTRINGIDA', prioridad: 2, orden: 1, css: 'status-warn' },
      D: { etiqueta: 'ZONA D • PELIGRO INMINENTE', prioridad: 3, orden: 0, css: 'status-crit' }
    }
  },

  // ---------------------------------------------------------------------------
  // Rutas / colecciones de Firebase Realtime Database
  // Nunca escribir estos nombres a mano en los módulos: usar CONFIG_PLANTA.firebase.
  // ---------------------------------------------------------------------------
  firebase: {
    colecciones: {
      hallazgos: 'moncon_hallazgos_v4',
      hallazgosLegacy: 'moncon_hallazgos_v3',
      hallazgosMeta: 'moncon_hallazgos_meta_v4',
      ciclosRecords: 'moncon_ciclos_records_v3',
      ciclosConfig: 'moncon_ciclos_config_v3',
      rufRul: 'moncon_ruf_rul_v1',
      auditoria: 'moncon_auditoria_v1',
      usuarios: 'usuarios',
      roles: 'roles',
      solicitudes: 'solicitudes'
    },
    rutasDerivadas: {
      rufRulFallback: 'moncon_ciclos_config_v3/_ruf_rul',
      configuracionEquipo: (equipo) => `moncon_ciclos_config_v3/${equipo}`,
      perfilUsuario: (uid) => `usuarios/${uid}`,
      rolUsuario: (uid) => `roles/${uid}`,
      solicitudUsuario: (uid) => `solicitudes/${uid}`
    },
    clavesInternas: {
      rufRul: '_ruf_rul'
    },
    roles: ['administrador', 'analista', 'usuario'],
    reglaMh: {
      patron: '^MH\\d{3,6}[A-Z]?$',
      expresion: /^MH\d{3,6}[A-Z]?$/,
      descripcion: 'MH + 3 a 6 dígitos + letra opcional'
    },
    saneamientoId: /[.#$\[\]\/]/g
  },

  // ---------------------------------------------------------------------------
  // Constantes operativas compartidas
  // ---------------------------------------------------------------------------
  operativo: {
    cicloEstandarDias: 30,
    umbralProximoDias: 7,
    presetsCicloDias: [7, 14, 15, 21, 30],
    rangoCicloDias: { min: 1, max: 365 },
    frecuenciasHallazgoDias: { CRITICA: 3, ALTA: 7, MEDIA: 15 },
    origenHallazgo: ['TERRENO', 'PLATAFORMA', 'SAP', 'EXTERNO'],
    periodosAnalisis: ['ALL', '12', '6', '3'],
    prefijos: { hallazgo: 'H-', avisoSap: 'A1 ', pms: 'PMS', cicloReporte: 'CIC-', rul: 'RUL-' },
    formatoFechaNegocio: 'dd-mm-aa',
    horasPorAnio: 8760,
    umbralColapsoVelocidad: 25.0,
    limitesIso: {
      group1: { rigid: { ab: 2.3, bc: 4.5, cd: 7.1 }, flexible: { ab: 3.5, bc: 7.1, cd: 11.0 } },
      group2: { rigid: { ab: 1.4, bc: 2.8, cd: 4.5 }, flexible: { ab: 2.3, bc: 4.5, cd: 7.1 } }
    },
    metricasAceite: {
      fe_ppm: { etiqueta: 'Fe', nombre: 'Hierro', unidad: 'ppm', umbral: 120 },
      al_ppm: { etiqueta: 'Al', nombre: 'Aluminio', unidad: 'ppm', umbral: 25 },
      si_ppm: { etiqueta: 'Si', nombre: 'Silicio', unidad: 'ppm', umbral: 25 },
      cu_ppm: { etiqueta: 'Cu', nombre: 'Cobre', unidad: 'ppm', umbral: 50 },
      cr_ppm: { etiqueta: 'Cr', nombre: 'Cromo', unidad: 'ppm', umbral: 20 },
      pb_ppm: { etiqueta: 'Pb', nombre: 'Plomo', unidad: 'ppm', umbral: 40 },
      iso6_code: { etiqueta: 'ISO 6µm', nombre: 'ISO 4406 >6µm', unidad: 'código', umbral: 19 },
      iso14_code: { etiqueta: 'ISO 14µm', nombre: 'ISO 4406 >14µm', unidad: 'código', umbral: 16 },
      pq_index: { etiqueta: 'PQ', nombre: 'Índice PQ', unidad: 'índice', umbral: 85 }
    },
    palabrasStandBy: ['f/s', 'fuera de servicio', 'fuera de linea', 'fuera de línea', 'detenido', 'detenida', 'reserva', 'stand by', 'standby', 'desarmado', 'desenergizado']
  },

  // Catálogos que ya tienen dueño: se referencian, no se copian.
  fuentes: {
    maquinas: { archivo: 'js/biblioteca-contenido.js', export: 'MACHINES' },
    conocimiento: { archivo: 'js/biblioteca-contenido.js', export: 'KNOWLEDGE' },
    tema: { archivo: 'css/theme.css', selector: ':root / [data-theme]' },
    pdf: { archivo: 'js/pdf-report.js', export: 'generateCorporatePdf' },
    navegacion: { archivo: 'js/ui.js', api: 'window.MonconUI' }
  }
};

if (typeof window !== 'undefined') {
  window.CONFIG_PLANTA = CONFIG_PLANTA;
}

export default CONFIG_PLANTA;
