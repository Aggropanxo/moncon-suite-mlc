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
  version: '2026-12-09a',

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
    { id: 'terreno', href: './terreno.html', etiqueta: 'Terreno PWA', icono: 'fa-mobile-screen-button', roles: [] },
    { id: 'ruf-rul', href: './ruf-rul.html', etiqueta: 'RUF / RUL', icono: 'fa-chart-line', roles: [] },
    { id: 'dynamox', href: './sensores-dynamox.html', etiqueta: 'Sensores Dynamox', icono: 'fa-tower-broadcast', roles: [] },
    { id: 'control-sap', href: './control-sap.html', etiqueta: 'Control SAP', icono: 'fa-clipboard-list', roles: [] },
    { id: 'informes-om', href: './informes-om.html', etiqueta: 'Informes OM', icono: 'fa-file-shield', roles: [] },
    { id: 'mediciones-tag', href: './mediciones-tag.html', etiqueta: 'Mediciones TAG', icono: 'fa-wave-square', roles: [] },
    { id: 'analisis-aceite', href: './analisis-aceite.html', etiqueta: 'Análisis Aceite', icono: 'fa-oil-can', roles: [] },
    { id: 'centro-operaciones', href: './centro-operaciones.html', etiqueta: 'Centro 360° MH', icono: 'fa-satellite-dish', roles: [] },
    { id: 'espectros-ia', href: './espectros-ia.html', etiqueta: 'Espectros IA', icono: 'fa-brain', roles: [] },
    { id: 'mapa-planta', href: './mapa-planta.html', etiqueta: 'Mapa de Planta', icono: 'fa-map-location-dot', roles: [] },
    { id: 'biblioteca', href: './biblioteca.html', etiqueta: 'Biblioteca', icono: 'fa-book-open-reader', roles: [] },
    { id: 'usuarios', href: './usuarios.html', etiqueta: 'Usuarios', icono: 'fa-users-gear', roles: ['administrador'] }
  ],

  // ---------------------------------------------------------------------------
  // Catálogo Real de Áreas Operativas (sincronizado con activos_criticos y ciclos)
  // Nomenclatura canónica unificada: "AREA XX" para áreas de proceso planta y
  // códigos técnicos para sistemas eléctricos. Los alias históricos ("AR51",
  // "AR 51", "ÁREA 51", "Linea Electrica", etc.) se normalizan automáticamente
  // a su código real para garantizar cruce exacto en toda la suite.
  // ---------------------------------------------------------------------------
  areas: [
    { codigo: 'AREA 49', etiqueta: 'AREA 49', proceso: 'Transporte de Mineral y Correas 49', alias: ['AR49', 'AR 49', 'AR-49', 'AREA49', 'ÁREA 49', 'ÁREA49', '49', 'OM AR49'], subareas: [] },
    { codigo: 'AREA 50', etiqueta: 'AREA 50', proceso: 'Acopio, Alimentadores y Colectores de Polvo', alias: ['AR50', 'AR 50', 'AR-50', 'AREA50', 'ÁREA 50', 'ÁREA50', '50', 'OM AR50'], subareas: [] },
    { codigo: 'AREA 51', etiqueta: 'AREA 51', proceso: 'Chancado Primario y Transporte Primario', alias: ['AR51', 'AR 51', 'AR-51', 'AREA51', 'ÁREA 51', 'ÁREA51', '51', 'OM AR51'], subareas: [] },
    { codigo: 'AREA 52', etiqueta: 'AREA 52', proceso: 'Chancado Terciario (HPGR), Alimentadores y Correas', alias: ['AR52', 'AR 52', 'AR-52', 'AREA52', 'ÁREA 52', 'ÁREA52', '52', 'OM AR52'], subareas: [] },
    { codigo: 'AREA 53', etiqueta: 'AREA 53', proceso: 'Separación Magnética Primaria y Transporte', alias: ['AR53', 'AR 53', 'AR-53', 'AREA53', 'ÁREA 53', 'ÁREA53', '53', 'OM AR53'], subareas: [] },
    { codigo: 'AREA 54', etiqueta: 'AREA 54', proceso: 'Harneros de Clasificación y Correas', alias: ['AR54', 'AR 54', 'AR-54', 'AREA54', 'ÁREA 54', 'ÁREA54', '54', 'OM AR54'], subareas: [] },
    { codigo: 'AREA 55', etiqueta: 'AREA 55', proceso: 'Apilamiento, Rechazo y Correas de Descarga', alias: ['AR55', 'AR 55', 'AR-55', 'AREA55', 'ÁREA 55', 'ÁREA55', '55', 'OM AR55'], subareas: [] },
    { codigo: 'AREA 61', etiqueta: 'AREA 61', proceso: 'Planta de Beneficio, Tambores Magnéticos y Correas', alias: ['AR61', 'AR 61', 'AR-61', 'AREA61', 'ÁREA 61', 'ÁREA61', '61', 'OM AR61'], subareas: [] },
    { codigo: 'AREA 82', etiqueta: 'AREA 82', proceso: 'Chancado Secundario, Harneros Excitatrices y Tambores', alias: ['AR82', 'AR 82', 'AR-82', 'AREA82', 'ÁREA 82', 'ÁREA82', '82', 'OM AR82'], subareas: [] },
    { codigo: 'AREA 84', etiqueta: 'AREA 84', proceso: 'Carguío, Despacho de Concentrado y Correas', alias: ['AR84', 'AR 84', 'AR-84', 'AREA84', 'ÁREA 84', 'ÁREA84', '84', 'OM AR84'], subareas: [] },
    { codigo: 'LINEA ELECTRICA', etiqueta: 'LINEA ELECTRICA', proceso: 'Líneas Eléctricas de Media/Alta Tensión', alias: ['Linea Electrica', 'Línea Eléctrica', 'LINEA_ELECTRICA', 'LINEAELECTRICA'], subareas: [] },
    { codigo: 'LITR', etiqueta: 'LITR', proceso: 'Línea de Transmisión Eléctrica', alias: ['LINEA TRANSMISION', 'LÍNEA DE TRANSMISIÓN', 'LINEA DE TRANSMISION'], subareas: [] },
    { codigo: 'SSEE', etiqueta: 'SSEE', proceso: 'Subestaciones Eléctricas de Potencia', alias: ['SUBESTACION', 'SUBESTACIÓN', 'SUBESTACION ELECTRICA', 'SUBESTACIÓN ELÉCTRICA', 'S/E'], subareas: [] },
    { codigo: 'LIDB', etiqueta: 'LIDB', proceso: 'Línea de Distribución Eléctrica', alias: ['LINEA DISTRIBUCION', 'LÍNEA DE DISTRIBUCIÓN', 'LINEA DE DISTRIBUCION'], subareas: [] },
    { codigo: 'SEPT', etiqueta: 'SEPT', proceso: 'Subestación / Tap-Off Eléctrico', alias: ['SEP', 'SEP TAP-OFF', 'TAP-OFF'], subareas: [] }
  ],
  areaPorDefecto: 'PLANTA',

  // ---------------------------------------------------------------------------
  // Reglas operativas dinámicas por Área Real
  // Define qué técnicas, módulos, tipos de componentes, parámetros/umbrales y
  // plantillas base aplican cuando un activo MH pertenece a un área específica.
  // ---------------------------------------------------------------------------
  reglaAreaPorDefecto: {
    proceso: 'Operación General de Planta',
    cicloObjetivoDias: 30,
    requiereDynamox: true,
    modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
    tecnicasAplicables: ['Vibraciones', 'Termografía', 'Inspección Visual / Mecánica'],
    tiposComponentePermitidos: ['vibracion', 'termografia', 'ultrasonido', 'aceite', 'inspeccion'],
    tipoComponentePorDefecto: 'vibracion',
    actividadCicloDefault: 'MONCON VIB Y TERMOGRAFÍA',
    parametrosUmbral: {
      vibracion: { unidad: 'mm/s', alerta: 4.5, critico: 7.1 },
      termografia: { unidad: '°C', alerta: 70, critico: 85 },
      ultrasonido: { unidad: 'dB', alerta: 35, critico: 50 },
      aceite: { unidad: 'ppm', alerta: 80, critico: 120 },
      inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
    },
    componentesSugeridos: [
      { nombre: 'Motor Principal Lado Acople', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
      { nombre: 'Reductor / Descanso Motriz', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
      { nombre: 'Descanso / Caja Eléctrica (Térmico)', tipo: 'termografia', unidad: '°C', umbralAlerta: 70, umbralCritico: 85 }
    ]
  },
  reglasPorArea: {
    'AREA 49': {
      proceso: 'Transporte de Mineral y Correas 49',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 4.5, critico: 7.1 },
        termografia: { unidad: '°C', alerta: 70, critico: 85 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Motor Motriz Lado Acople', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Reductor Eje Entrada / Salida', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Descanso Polea Motriz / Cola', tipo: 'termografia', unidad: '°C', umbralAlerta: 70, umbralCritico: 85 }
      ]
    },
    'AREA 50': {
      proceso: 'Acopio, Alimentadores Vibratorios y Colectores de Polvo',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'ANALIS.VIBR/TERMOGR.MON.CORREA Y ALIM. EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 4.5, critico: 7.5 },
        termografia: { unidad: '°C', alerta: 70, critico: 85 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Motor / Ventilador Lado Acople', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.5 },
        { nombre: 'Reductor / Polea de Cola', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.5 },
        { nombre: 'Termografía Motor Alimentador', tipo: 'termografia', unidad: '°C', umbralAlerta: 70, umbralCritico: 85 }
      ]
    },
    'AREA 51': {
      proceso: 'Chancado Primario y Transporte Primario',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Ultrasonido / END', 'Lubricación / Fugas', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'ultrasonido', 'aceite', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'MON.ANALIS.VIB/TERMOGR.CHANC.1° Y CORREA EF_30D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 5.0, critico: 8.5 },
        termografia: { unidad: '°C', alerta: 75, critico: 90 },
        ultrasonido: { unidad: 'dB', alerta: 35, critico: 50 },
        aceite: { unidad: 'ppm', alerta: 90, critico: 120 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Motor Principal Lado Acople', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 5.0, umbralCritico: 8.5 },
        { nombre: 'Eje Piñón / Excéntrica Chancador', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 5.0, umbralCritico: 8.5 },
        { nombre: 'Sistema Lubricación / Descanso (T°)', tipo: 'termografia', unidad: '°C', umbralAlerta: 75, umbralCritico: 90 },
        { nombre: 'Unidad Hidráulica / Lubricación (Fe)', tipo: 'aceite', unidad: 'ppm', umbralAlerta: 90, umbralCritico: 120 }
      ]
    },
    'AREA 52': {
      proceso: 'Chancado Terciario (HPGR), Alimentadores y Correas',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Lubricación / Fugas', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'aceite', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'MON.ANALIS.VIBR/TERMOGRAF.HPGR Y CORREAS EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 4.5, critico: 7.5 },
        termografia: { unidad: '°C', alerta: 75, critico: 90 },
        aceite: { unidad: 'ppm', alerta: 80, critico: 120 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Descanso Rodillo Fijo / Móvil HPGR', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.5 },
        { nombre: 'Reductor Planetario Eje Alta', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.5 },
        { nombre: 'Temperatura Descansos / Reductor', tipo: 'termografia', unidad: '°C', umbralAlerta: 75, umbralCritico: 90 },
        { nombre: 'Aceite Reductor (Fe ppm)', tipo: 'aceite', unidad: 'ppm', umbralAlerta: 80, umbralCritico: 120 }
      ]
    },
    'AREA 53': {
      proceso: 'Separación Magnética Primaria y Transporte',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'MONCON VIB Y TERMG TAMBOR MAG EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 4.0, critico: 6.8 },
        termografia: { unidad: '°C', alerta: 68, critico: 82 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Motorreductor Tambor Magnético', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.0, umbralCritico: 6.8 },
        { nombre: 'Descanso Lado Motriz / Libre Tambor', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.0, umbralCritico: 6.8 },
        { nombre: 'Termografía Descansos y Motor', tipo: 'termografia', unidad: '°C', umbralAlerta: 68, umbralCritico: 82 }
      ]
    },
    'AREA 54': {
      proceso: 'Harneros de Clasificación y Correas',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Ultrasonido / END', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'ultrasonido', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'ANALIS.VIBR/TERMOGR.HARNEROS Y CORREAS EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 6.5, critico: 10.5 },
        termografia: { unidad: '°C', alerta: 75, critico: 90 },
        ultrasonido: { unidad: 'dB', alerta: 35, critico: 50 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Excitatriz / Eje Vibratorio Lado Motriz', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 6.5, umbralCritico: 10.5 },
        { nombre: 'Motor Accionamiento / Polea Motriz', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Termografía Rodamientos Excitatriz', tipo: 'termografia', unidad: '°C', umbralAlerta: 75, umbralCritico: 90 }
      ]
    },
    'AREA 55': {
      proceso: 'Apilamiento, Rechazo y Correas de Descarga',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 4.5, critico: 7.1 },
        termografia: { unidad: '°C', alerta: 70, critico: 85 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Motor Principal Correa Lado Acople', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Reductor Eje Alta / Baja', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Descansos Polea Motriz / Cola', tipo: 'termografia', unidad: '°C', umbralAlerta: 70, umbralCritico: 85 }
      ]
    },
    'AREA 61': {
      proceso: 'Planta de Beneficio, Tambores Magnéticos y Correas',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'ANALIS.VIBR/TERMOGR.PLANTA BENEFICIO EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 4.5, critico: 7.1 },
        termografia: { unidad: '°C', alerta: 70, critico: 85 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Motor / Reductor Accionamiento', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Descanso Tambor / Polea Motriz', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Termografía Descansos y Caja Bornera', tipo: 'termografia', unidad: '°C', umbralAlerta: 70, umbralCritico: 85 }
      ]
    },
    'AREA 82': {
      proceso: 'Chancado Secundario, Harneros Excitatrices y Tambores Magnéticos',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Ultrasonido / END', 'Lubricación / Fugas', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'ultrasonido', 'aceite', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'MONCON VIB, TERMG Y END CHANC.2° / HARNEROS EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 5.5, critico: 9.0 },
        termografia: { unidad: '°C', alerta: 75, critico: 90 },
        ultrasonido: { unidad: 'dB', alerta: 32, critico: 48 },
        aceite: { unidad: 'ppm', alerta: 85, critico: 120 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Motor / Eje Contraeje Chancador 2°', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 5.5, umbralCritico: 9.0 },
        { nombre: 'Base Lado Motriz Excitatriz (END / Ultrasonido)', tipo: 'ultrasonido', unidad: 'dB', umbralAlerta: 32, umbralCritico: 48 },
        { nombre: 'Termografía Descansos y Lubricación', tipo: 'termografia', unidad: '°C', umbralAlerta: 75, umbralCritico: 90 }
      ]
    },
    'AREA 84': {
      proceso: 'Carguío, Despacho de Concentrado y Correas',
      cicloObjetivoDias: 30,
      requiereDynamox: true,
      modulosAplicables: ['ciclos', 'informes-om', 'dynamox', 'hallazgos', 'ruf-rul', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Vibraciones', 'Termografía', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['vibracion', 'termografia', 'inspeccion'],
      tipoComponentePorDefecto: 'vibracion',
      actividadCicloDefault: 'ANALIS.VIBR/TERMOGR.DESPACHO EF_28D',
      parametrosUmbral: {
        vibracion: { unidad: 'mm/s', alerta: 4.5, critico: 7.1 },
        termografia: { unidad: '°C', alerta: 70, critico: 85 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Motor Principal Correa Despacho', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Reductor / Polea Motriz', tipo: 'vibracion', unidad: 'mm/s', umbralAlerta: 4.5, umbralCritico: 7.1 },
        { nombre: 'Termografía Descansos', tipo: 'termografia', unidad: '°C', umbralAlerta: 70, umbralCritico: 85 }
      ]
    },
    SSEE: {
      proceso: 'Subestaciones Eléctricas de Potencia',
      cicloObjetivoDias: 30,
      requiereDynamox: false,
      modulosAplicables: ['ciclos', 'informes-om', 'hallazgos', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Termografía', 'Ultrasonido / END', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['termografia', 'ultrasonido', 'inspeccion'],
      tipoComponentePorDefecto: 'termografia',
      actividadCicloDefault: 'TERMOGRAFÍA Y ULTRASONIDO PATIO SSEE EF_30D',
      parametrosUmbral: {
        termografia: { unidad: '°C', alerta: 60, critico: 80 },
        ultrasonido: { unidad: 'dB', alerta: 25, critico: 40 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Transformador / Bushings AT-MT', tipo: 'termografia', unidad: '°C', umbralAlerta: 60, umbralCritico: 80 },
        { nombre: 'Celdas y Seccionadores (Efecto Corona)', tipo: 'ultrasonido', unidad: 'dB', umbralAlerta: 25, umbralCritico: 40 },
        { nombre: 'Inspección Aisladores y Puesta a Tierra', tipo: 'inspeccion', unidad: 'nivel', umbralAlerta: 2, umbralCritico: 3 }
      ]
    },
    'LINEA ELECTRICA': {
      proceso: 'Líneas Eléctricas de Media y Alta Tensión',
      cicloObjetivoDias: 90,
      requiereDynamox: false,
      modulosAplicables: ['ciclos', 'informes-om', 'hallazgos', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Termografía', 'Ultrasonido / END', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['termografia', 'ultrasonido', 'inspeccion'],
      tipoComponentePorDefecto: 'termografia',
      actividadCicloDefault: 'TERMOGRAFÍA LÍNEA ELÉCTRICA EF_3M',
      parametrosUmbral: {
        termografia: { unidad: '°C', alerta: 55, critico: 75 },
        ultrasonido: { unidad: 'dB', alerta: 25, critico: 40 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Grapas y Empalmes de Línea', tipo: 'termografia', unidad: '°C', umbralAlerta: 55, umbralCritico: 75 },
        { nombre: 'Cadenas de Aisladores (Descarga Parcial)', tipo: 'ultrasonido', unidad: 'dB', umbralAlerta: 25, umbralCritico: 40 }
      ]
    },
    LITR: {
      proceso: 'Línea de Transmisión Eléctrica',
      cicloObjetivoDias: 90,
      requiereDynamox: false,
      modulosAplicables: ['ciclos', 'informes-om', 'hallazgos', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Termografía', 'Ultrasonido / END', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['termografia', 'ultrasonido', 'inspeccion'],
      tipoComponentePorDefecto: 'termografia',
      actividadCicloDefault: 'TERMOGRAFÍA LÍNEA TRANSMISIÓN EF_3M',
      parametrosUmbral: {
        termografia: { unidad: '°C', alerta: 55, critico: 75 },
        ultrasonido: { unidad: 'dB', alerta: 25, critico: 40 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Conectores y Puentes de Transmisión', tipo: 'termografia', unidad: '°C', umbralAlerta: 55, umbralCritico: 75 },
        { nombre: 'Aislación de Estructuras (Ultrasonido)', tipo: 'ultrasonido', unidad: 'dB', umbralAlerta: 25, umbralCritico: 40 }
      ]
    },
    LIDB: {
      proceso: 'Línea de Distribución Eléctrica',
      cicloObjetivoDias: 90,
      requiereDynamox: false,
      modulosAplicables: ['ciclos', 'informes-om', 'hallazgos', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Termografía', 'Ultrasonido / END', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['termografia', 'ultrasonido', 'inspeccion'],
      tipoComponentePorDefecto: 'termografia',
      actividadCicloDefault: 'TERMOGRAFÍA LÍNEA DISTRIBUCIÓN EF_3M',
      parametrosUmbral: {
        termografia: { unidad: '°C', alerta: 55, critico: 75 },
        ultrasonido: { unidad: 'dB', alerta: 25, critico: 40 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Crucetas y Reconectadores (Termografía)', tipo: 'termografia', unidad: '°C', umbralAlerta: 55, umbralCritico: 75 },
        { nombre: 'Aisladores de Media Tensión', tipo: 'ultrasonido', unidad: 'dB', umbralAlerta: 25, umbralCritico: 40 }
      ]
    },
    SEPT: {
      proceso: 'Subestación / Tap-Off Eléctrico',
      cicloObjetivoDias: 90,
      requiereDynamox: false,
      modulosAplicables: ['ciclos', 'informes-om', 'hallazgos', 'control-sap', 'mapa-planta'],
      tecnicasAplicables: ['Termografía', 'Ultrasonido / END', 'Inspección Visual / Mecánica'],
      tiposComponentePermitidos: ['termografia', 'ultrasonido', 'inspeccion'],
      tipoComponentePorDefecto: 'termografia',
      actividadCicloDefault: 'TERMOGRAFÍA SEP TAP-OFF EF_3M',
      parametrosUmbral: {
        termografia: { unidad: '°C', alerta: 60, critico: 80 },
        ultrasonido: { unidad: 'dB', alerta: 25, critico: 40 },
        inspeccion: { unidad: 'nivel', alerta: 2, critico: 3 }
      },
      componentesSugeridos: [
        { nombre: 'Seccionador y Conexionado Tap-Off', tipo: 'termografia', unidad: '°C', umbralAlerta: 60, umbralCritico: 80 },
        { nombre: 'Aisladores y Pararrayos', tipo: 'ultrasonido', unidad: 'dB', umbralAlerta: 25, umbralCritico: 40 }
      ]
    }
  },

  // Estados unificados del cruce con el Ciclo Actual (usados en Mapa, Dynamox, Informes OM y Ciclos)
  estadosCicloActual: {
    PENDIENTE_EN_CICLO: {
      clave: 'PENDIENTE_EN_CICLO',
      etiqueta: 'Pendiente en Ciclo',
      corta: 'Pendiente',
      css: 'mp-chip mp-chip--warn',
      icono: 'fa-clock',
      orden: 0
    },
    NO_MEDIDO: {
      clave: 'NO_MEDIDO',
      etiqueta: 'No Medido',
      corta: 'No Medido',
      css: 'mp-chip mp-chip--neutral',
      icono: 'fa-ban',
      orden: 1
    },
    MEDIDO_EN_CICLO: {
      clave: 'MEDIDO_EN_CICLO',
      etiqueta: 'Medido en Ciclo',
      corta: 'Medido',
      css: 'mp-chip mp-chip--ok',
      icono: 'fa-circle-check',
      orden: 2
    }
  },

  // Mapa equipo -> área real canónica. Si activos_criticos/{MH}.area existe en
  // Firebase, siempre prevalece sobre este respaldo estático.
  areaPorEquipo: {
    MH3121: 'AREA 61', MH3471: 'AREA 82', MH3479: 'AREA 82', MH2716: 'AREA 53', MH2717: 'AREA 53',
    MH27100A: 'AREA 61', MH27100B: 'AREA 61', MH3410: 'AREA 53', MH3403: 'AREA 53', MH2793: 'AREA 61',
    MH2709: 'AREA 52', MH3411: 'AREA 53', MH3412: 'AREA 53', MH3421: 'AREA 53', MH3422: 'AREA 53',
    MH3423: 'AREA 53', MH3020: 'AREA 84', MH3321: 'AREA 82', MH3322: 'AREA 82', MH3323: 'AREA 82',
    MH3324: 'AREA 82', MH3003: 'AREA 54', MH2713: 'AREA 52', MH2728: 'AREA 54', MH3280: 'AREA 61',
    MH2726: 'AREA 54', MH2724: 'AREA 54', MH27155: 'AREA 54', MH2421: 'AREA 82', MH27203: 'AREA 82',
    MH27206: 'AREA 82', MH27207: 'AREA 82', MH27210: 'AREA 82', MH27153: 'AREA 54', MH3443: 'AREA 61',
    MH3442: 'AREA 61', MH3444: 'AREA 61', MH3445: 'AREA 61', MH3446: 'AREA 61', MH3447: 'AREA 61',
    MH27306: 'AREA 84', MH3448: 'AREA 61', MH3449: 'AREA 61', MH3450: 'AREA 61', MH3451: 'AREA 61',
    MH27138: 'AREA 54', MH27136: 'AREA 54', MH27144: 'AREA 54', MH27143: 'AREA 54', MH2702: 'AREA 50',
    MH3472: 'AREA 82', MH3473: 'AREA 82', MH3474: 'AREA 82', MH3475: 'AREA 82', MH3476: 'AREA 82',
    MH3477: 'AREA 82', MH3478: 'AREA 82', MH3480: 'AREA 82', MH27100: 'AREA 61', MH27101: 'AREA 61',
    MH3120: 'AREA 61', MH3481: 'AREA 82', MH3482: 'AREA 82', MH3483: 'AREA 82', MH3484: 'AREA 82',
    MH3485: 'AREA 82', MH3486: 'AREA 82', MH27501: 'AREA 84', MH27502: 'AREA 84', MH27504: 'AREA 84',
    MH27505: 'AREA 84', MH3103: 'AREA 52', MH2401: 'AREA 51', MH2701: 'AREA 51', MH2730: 'AREA 54',
    MH2727: 'AREA 54', MH2501: 'AREA 52', MH2708: 'AREA 52', MH2710: 'AREA 52', MH2712: 'AREA 52',
    MH2714: 'AREA 52', MH27141: 'AREA 54', MH2729: 'AREA 54', MH2798: 'AREA 61', AR52: 'AREA 52',
    AR82: 'AREA 82', MH2720: 'AREA 52', MH2721: 'AREA 52', MH27401: 'AREA 55', MH27402: 'AREA 55',
    MH27403: 'AREA 55', MH27404: 'AREA 55', MH27405: 'AREA 55', MH27406: 'AREA 55', MH27407: 'AREA 55',
    MH27408: 'AREA 55', MH3141: 'AREA 55', MH3142: 'AREA 55', MH2741: 'AREA 55', MH3401: 'AREA 53',
    MH3402: 'AREA 53', MH3404: 'AREA 53', MH3405: 'AREA 53', MH3406: 'AREA 53', MH3407: 'AREA 53',
    MH3408: 'AREA 53', MH3409: 'AREA 53', MH3424: 'AREA 53', MH27133: 'AREA 54', MH27134: 'AREA 54',
    MH27135: 'AREA 54', MH2718A: 'AREA 49', MH2718: 'AREA 49', MH2718B: 'AREA 49', MH2703: 'AREA 52',
    MH2704: 'AREA 52', MH2705: 'AREA 52', MH2706: 'AREA 52', MH2711: 'AREA 52', MH27204: 'AREA 52',
    MH27205: 'AREA 52', MH3102: 'AREA 52', MH27208: 'AREA 82', MH27211: 'AREA 82', MH27213: 'AREA 82',
    MH27214: 'AREA 82', MH27215: 'AREA 82', MH27216: 'AREA 82', MH27219: 'AREA 82', MH27220: 'AREA 82',
    MH3105: 'AREA 82', MH27302: 'AREA 84', MH27303: 'AREA 84', MH27304: 'AREA 84', MH27305: 'AREA 84',
    MH2790: 'AREA 61', MH2791: 'AREA 61', MH27310: 'AREA 84', MH3130: 'AREA 84', MH27150: 'AREA 61',
    MH27151: 'AREA 61', MH2780: 'AREA 61', MH2781: 'AREA 61', MH2782: 'AREA 61', MH2783: 'AREA 61',
    MH2785: 'AREA 61', MH2786: 'AREA 61', MH2787: 'AREA 61', MH2788: 'AREA 61', MH2715: 'AREA 52',
    MH3104: 'AREA 82', MH4044: 'AREA 82', MH4045: 'AREA 82', MH2784: 'AREA 61', MH2792: 'AREA 61',
    MH2794: 'AREA 61', MH2795: 'AREA 61', MH2796: 'AREA 61', MH2797: 'AREA 61', MH2799: 'AREA 61',
    MH3101: 'AREA 51', MH3413: 'AREA 53', MH3414: 'AREA 53', MH3415: 'AREA 53', MH3416: 'AREA 53',
    MH3417: 'AREA 53', MH3418: 'AREA 53', MH3419: 'AREA 53', MH3420: 'AREA 53', MH3002: 'AREA 54',
    MH27209: 'AREA 82', MH27212: 'AREA 82', MH2402: 'AREA 52', MH2502: 'AREA 82', MH8005C: 'SSEE',
    MH8005D: 'SSEE', MH8100: 'SSEE', MH27503: 'AREA 54', MH81100: 'SSEE',
    MH8005B: 'LINEA ELECTRICA', MH4004: 'AREA 50', MH4043: 'AREA 82', MH8001: 'SSEE',
    MH8004B: 'LITR', MH2723: 'AREA 54', MH8005A: 'LINEA ELECTRICA', MH4041: 'AREA 82',
    MH3256: 'AREA 61', MH3257: 'AREA 61', MH3258: 'AREA 61', MH3259: 'AREA 61', MH3260: 'AREA 61',
    MH3261: 'AREA 61', MH3262: 'AREA 61', MH3263: 'AREA 61', MH3264: 'AREA 61', MH3265: 'AREA 61',
    MH3266: 'AREA 61', MH3267: 'AREA 61', MH3268: 'AREA 61', MH3269: 'AREA 61', MH3270: 'AREA 61',
    MH3271: 'AREA 61', MH3001: 'AREA 54', MH27137: 'AREA 54', MH27120: 'AREA 61', MH27148: 'AREA 61',
    MH27149: 'AREA 61', MH3212: 'AREA 53', MH3213: 'AREA 53', MH3216: 'AREA 53', MH3217: 'AREA 53',
    MH3218: 'AREA 53', MH3219: 'AREA 53', MH3220: 'AREA 53', MH3221: 'AREA 53', MH3222: 'AREA 53',
    MH3223: 'AREA 53', MH3252: 'AREA 61', MH3253: 'AREA 61', MH3254: 'AREA 61', MH3255: 'AREA 61',
    MH4042: 'AREA 82', MH3201: 'AREA 50', MH3202: 'AREA 50', MH3203: 'AREA 50', MH3204: 'AREA 50',
    MH3205: 'AREA 50', MH4001: 'AREA 51', MH4005: 'AREA 52', MH27142: 'AREA 54', MH4069: 'AREA 49',
    M22402: 'AREA 52', MH3287: 'AREA 82', MH3288: 'AREA 82', AR55: 'AREA 55', AR84: 'AREA 84',
    AR49: 'AREA 49', AR53: 'AREA 53', MH3290: 'AREA 82', MH3293: 'AREA 82', MH3294: 'AREA 82',
    MH3295: 'AREA 82', MH3296: 'AREA 82', MH3297: 'AREA 82', MH3291: 'AREA 82', MH3292: 'AREA 82',
    MH3207: 'AREA 52', MH3208: 'AREA 52', MH3209: 'AREA 52', MH3210: 'AREA 52', MH3289: 'AREA 82',
    MH27147: 'AREA 61'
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
      hallazgosMediaStorage: 'hallazgos_media',
      hallazgosLegacy: 'moncon_hallazgos_v3',
      hallazgosMeta: 'moncon_hallazgos_meta_v4',
      ciclosRecords: 'moncon_ciclos_records_v3',
      ciclosConfig: 'moncon_ciclos_config_v3',
      rufRul: 'moncon_ruf_rul_v1',
      sensoresDynamox: 'moncon_sensores_dynamox_v1',
      controlSap: 'moncon_control_sap_v1',
      medicionesTag: 'moncon_mediciones_tag_v1',
      analisisAceite: 'moncon_analisis_aceite_v1',
      activosCriticos: 'activos_criticos',
      historialInformes: 'historial_informes',
      configuracionIa: 'configuracion_ia',
      presencia: 'moncon_presencia_v1',
      auditoria: 'moncon_auditoria_v1',
      usuarios: 'usuarios',
      roles: 'roles',
      solicitudes: 'solicitudes'
    },
    rutasDerivadas: {
      rufRulFallback: 'moncon_ciclos_config_v3/_ruf_rul',
      geminiApiKey: 'configuracion_ia/gemini_api_key',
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
  // Configuración PWA Terreno (offline-first, multimedia, atajos y tips)
  // ---------------------------------------------------------------------------
  terreno: {
    modoStorage: 'spark_free', // 'spark_free' (Plan Spark gratis: fotos en RTDB + Cloudinary gratis para videos)
    cloudinary: {
      cloudName: '',     // Opcional (gratis en cloudinary.com): pega tu Cloud Name para subir videos
      uploadPreset: ''   // Opcional: pega tu Upload Preset (Unsigned)
    },
    maxAdjuntos: 5,
    maxFotoPx: 1280,
    fotoCalidad: 0.72,
    thumbPx: 320,
    maxVideoMB: 80,
    maxVideoRtdbMB: 2.2,
    maxVideoSeg: 10,
    atajosSintomas: [
      'Ruido anormal en rodamiento',
      'Vibración elevada perceptible',
      'Temperatura elevada / punto caliente',
      'Fuga de aceite o lubricante',
      'Soltura mecánica / pernos flojos',
      'Desalineamiento visible',
      'Daño o desgaste en correa / polín',
      'Fuga de material o polvo excesivo',
      'Corrosión / daño estructural'
    ],
    tipsCriticidad: {
      CRITICO: 'Hallazgo CRÍTICO: toma una foto panorámica + una de detalle, agrega video corto si hay ruido/vibración y avisa de inmediato a Sala de Monitoreo.',
      ALERTA: 'Hallazgo en ALERTA: registra componente afectado, síntoma observable y evidencia clara para planificar seguimiento en próximo ciclo.',
      NORMAL: 'Condición NORMAL / Observación preventiva: ideal para dejar trazabilidad de inspección en terreno.',
      DETENIDO: 'Equipo DETENIDO: indica si la detención es programada o por falla para actualizar seguimiento en sala.'
    },
    tipsTecnica: {
      'Termografía': 'Tip Termografía: incluye una foto de contexto del componente y menciona si hay referencia de temperatura o diferencia térmica.',
      'Vibraciones': 'Tip Vibraciones: indica el punto/lado (motor, acople, reductor, lado libre/carga) y si el ruido es continuo o intermitente.',
      'Ultrasonido': 'Tip Ultrasonido: señala si escuchas golpe seco, fricción continua o fuga de aire/presión.',
      'Inspección Visual': 'Tip Inspección Visual: toma una foto general para ubicar el equipo y otra cercana al daño o fuga.',
      'Análisis de Aceite': 'Tip Lubricación: describe color/aspecto del aceite, nivel en visor o presencia de agua/contaminación.'
    }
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
    prefijos: { hallazgo: 'H-', avisoSap: 'A1 ', pms: 'PMS', cicloReporte: 'CIC-', rul: 'RUL-', dynamox: 'DYN-', sap: 'SAP-', informeOm: 'INF-OM-', espectroIa: 'ESP-IA-', mapaPlanta: 'MAPA-' },
    mapaPlanta: {
      centro: [-28.29083, -70.81222],
      zoomInicial: 17,
      zoomMax: 20,
      niveles: [
        { id: 3, codigo: '+3', etiqueta: 'Nivel +3', descripcion: 'Altura superior / Torres', tipo: 'esquematico', grupo: 'altura' },
        { id: 2, codigo: '+2', etiqueta: 'Nivel +2', descripcion: 'Plataformas superiores', tipo: 'esquematico', grupo: 'altura' },
        { id: 1, codigo: '+1', etiqueta: 'Nivel +1', descripcion: 'Primer nivel elevado', tipo: 'esquematico', grupo: 'altura' },
        { id: 0, codigo: '0', etiqueta: '0 Suelo', descripcion: 'Nivel Suelo / Exterior (Satélite)', tipo: 'satelital', grupo: 'suelo' },
        { id: -1, codigo: '-1', etiqueta: 'Nivel -1', descripcion: 'Subterráneo / Túneles N1', tipo: 'esquematico', grupo: 'subterraneo' },
        { id: -2, codigo: '-2', etiqueta: 'Nivel -2', descripcion: 'Subterráneo profundo / Fosos', tipo: 'esquematico', grupo: 'subterraneo' }
      ],
      esquematicoBounds: [[0, 0], [1000, 1400]]
    },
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
    navegacion: { archivo: 'js/ui.js', api: 'window.MonconUI' },
    cruceAreasCiclos: { archivo: 'js/ciclos-sync.js', export: 'evaluarCicloPorArea' }
  }
};

// ============================================================================
// UTILIDADES CENTRALIZADAS DE ÁREAS REALES Y REGLAS POR ÁREA (PURAS, SIN DOM)
// ============================================================================

function limpiarClaveArea(texto) {
  return String(texto == null ? '' : texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

const MAPA_ALIAS_AREAS = (() => {
  const m = new Map();
  (CONFIG_PLANTA.areas || []).forEach((item) => {
    const cod = limpiarClaveArea(item.codigo);
    if (!cod) return;
    m.set(cod, item.codigo);
    m.set(cod.replace(/[^A-Z0-9]/g, ''), item.codigo);
    if (item.etiqueta) {
      const et = limpiarClaveArea(item.etiqueta);
      m.set(et, item.codigo);
      m.set(et.replace(/[^A-Z0-9]/g, ''), item.codigo);
    }
    (item.alias || []).forEach((al) => {
      const cleanAl = limpiarClaveArea(al);
      if (!cleanAl) return;
      m.set(cleanAl, item.codigo);
      m.set(cleanAl.replace(/[^A-Z0-9]/g, ''), item.codigo);
    });
  });
  return m;
})();

const VALORES_SIN_AREA = new Set(['', 'S/A', 'SA', 'SIN AREA', 'SIN_AREA', 'N/A', 'NA', 'NULL', 'UNDEFINED', '-']);

/**
 * Normaliza cualquier variante histórica o de terreno ("AR51", "AR 51",
 * "ÁREA 51", "AREA51", "Linea Electrica", etc.) al nombre real unificado
 * ("AREA 51", "LINEA ELECTRICA", etc.). Si recibe un área nueva registrada en
 * activos_criticos (ej. "AREA 70" o "PLANTA FILTRADO"), la conserva limpia.
 */
export function normalizarAreaPlanta(rawArea, mhCode = '') {
  const clean = limpiarClaveArea(rawArea);
  if (clean && !VALORES_SIN_AREA.has(clean)) {
    if (MAPA_ALIAS_AREAS.has(clean)) return MAPA_ALIAS_AREAS.get(clean);
    const compact = clean.replace(/[^A-Z0-9]/g, '');
    if (MAPA_ALIAS_AREAS.has(compact)) return MAPA_ALIAS_AREAS.get(compact);

    // Cualquier variante numérica ARxx / AREA xx / ÁREA-xx -> "AREA XX"
    const numMatch = clean.match(/^(?:OM\s+)?(?:AR|AREA)[\s\-_]*0*(\d{2,3}[A-Z]?)$/);
    if (numMatch) {
      const candidate = `AREA ${numMatch[1]}`;
      return MAPA_ALIAS_AREAS.get(candidate) || candidate;
    }

    // Si el texto contiene embebido un código ARxx o AREA xx (ej. "GRUPO AR51")
    const embMatch = clean.match(/\b(?:AR|AREA)[\s\-_]*0*(\d{2,3}[A-Z]?)\b/);
    if (embMatch) {
      const candidate = `AREA ${embMatch[1]}`;
      return MAPA_ALIAS_AREAS.get(candidate) || candidate;
    }

    return clean;
  }

  const mh = String(mhCode || '').trim().toUpperCase();
  if (mh && CONFIG_PLANTA.areaPorEquipo[mh]) {
    return normalizarAreaPlanta(CONFIG_PLANTA.areaPorEquipo[mh]);
  }
  return '';
}

/**
 * Resuelve el área real maestra de un equipo MH:
 *   1. activos_criticos/{MH}.area (fuente maestra de terreno si existe)
 *   2. fallbackArea proporcionada por el registro/formulario (si es específica)
 *   3. CONFIG_PLANTA.areaPorEquipo[MH]
 *   4. CONFIG_PLANTA.areaPorDefecto ('PLANTA')
 */
export function resolverAreaRealEquipo(mhCode, fallbackArea = '', activosCriticosMap = null) {
  const mh = String(mhCode || '').trim().toUpperCase();
  if (mh && activosCriticosMap && typeof activosCriticosMap === 'object') {
    const asset = activosCriticosMap[mh];
    const assetAreaRaw = asset && typeof asset === 'object' ? asset.area : '';
    const normAsset = normalizarAreaPlanta(assetAreaRaw);
    if (normAsset && normAsset !== CONFIG_PLANTA.areaPorDefecto) {
      return normAsset;
    }
  }

  const normFallback = normalizarAreaPlanta(fallbackArea);
  if (normFallback && normFallback !== CONFIG_PLANTA.areaPorDefecto) {
    return normFallback;
  }

  if (mh && CONFIG_PLANTA.areaPorEquipo[mh]) {
    return normalizarAreaPlanta(CONFIG_PLANTA.areaPorEquipo[mh]);
  }

  return normFallback || CONFIG_PLANTA.areaPorDefecto || 'PLANTA';
}

/**
 * Devuelve las reglas operativas dinámicas aplicables a un área real
 * (fusionadas con reglaAreaPorDefecto para cubrir cualquier área nueva).
 */
export function obtenerReglasArea(rawArea) {
  const area = normalizarAreaPlanta(rawArea) || CONFIG_PLANTA.areaPorDefecto;
  const base = CONFIG_PLANTA.reglaAreaPorDefecto;
  const especifica = (CONFIG_PLANTA.reglasPorArea && CONFIG_PLANTA.reglasPorArea[area]) || null;
  if (!especifica) {
    return {
      area,
      esCatalogoBase: false,
      ...base,
      parametrosUmbral: { ...base.parametrosUmbral },
      componentesSugeridos: base.componentesSugeridos.map((c) => ({ ...c }))
    };
  }
  return {
    area,
    esCatalogoBase: true,
    ...base,
    ...especifica,
    parametrosUmbral: {
      ...base.parametrosUmbral,
      ...(especifica.parametrosUmbral || {})
    },
    componentesSugeridos: Array.isArray(especifica.componentesSugeridos)
      ? especifica.componentesSugeridos.map((c) => ({ ...c }))
      : base.componentesSugeridos.map((c) => ({ ...c }))
  };
}

function compararCodigosArea(a, b) {
  const ma = String(a).match(/^AREA\s+(\d+)/);
  const mb = String(b).match(/^AREA\s+(\d+)/);
  if (ma && mb) {
    const diff = Number(ma[1]) - Number(mb[1]);
    if (diff !== 0) return diff;
  } else if (ma) {
    return -1;
  } else if (mb) {
    return 1;
  }
  return String(a).localeCompare(String(b), 'es');
}

/**
 * Construye el catálogo sincronizado y validado de áreas reales combinando
 * CONFIG_PLANTA.areas con todas las áreas reales presentes en activos_criticos
 * y en registros operativos adicionales.
 */
export function obtenerCatalogoAreas(activosCriticosMap = null, areasAdicionales = []) {
  const map = new Map();

  (CONFIG_PLANTA.areas || []).forEach((item) => {
    const codigo = normalizarAreaPlanta(item.codigo);
    if (!codigo) return;
    map.set(codigo, {
      codigo,
      etiqueta: item.etiqueta || codigo,
      proceso: item.proceso || obtenerReglasArea(codigo).proceso,
      enCatalogoPlanta: true,
      totalActivosCriticos: 0,
      reglas: obtenerReglasArea(codigo)
    });
  });

  if (activosCriticosMap && typeof activosCriticosMap === 'object') {
    const mhRegex = CONFIG_PLANTA.firebase.reglaMh.expresion;
    Object.entries(activosCriticosMap).forEach(([mhKey, val]) => {
      const mh = String(mhKey || '').trim().toUpperCase();
      if (!mhRegex.test(mh) || !val || typeof val !== 'object') return;
      const codigo = resolverAreaRealEquipo(mh, val.area, activosCriticosMap);
      if (!codigo) return;
      if (!map.has(codigo)) {
        const reglas = obtenerReglasArea(codigo);
        map.set(codigo, {
          codigo,
          etiqueta: codigo,
          proceso: reglas.proceso,
          enCatalogoPlanta: false,
          totalActivosCriticos: 0,
          reglas
        });
      }
      map.get(codigo).totalActivosCriticos += 1;
    });
  }

  (Array.isArray(areasAdicionales) ? areasAdicionales : []).forEach((raw) => {
    const codigo = normalizarAreaPlanta(raw);
    if (!codigo || codigo === 'ALL') return;
    if (!map.has(codigo)) {
      const reglas = obtenerReglasArea(codigo);
      map.set(codigo, {
        codigo,
        etiqueta: codigo,
        proceso: reglas.proceso,
        enCatalogoPlanta: false,
        totalActivosCriticos: 0,
        reglas
      });
    }
  });

  return Array.from(map.values()).sort((x, y) => compararCodigosArea(x.codigo, y.codigo));
}

// Exponer utilidades también dentro de CONFIG_PLANTA para acceso unificado
Object.assign(CONFIG_PLANTA, {
  normalizarAreaPlanta,
  resolverAreaRealEquipo,
  obtenerReglasArea,
  obtenerCatalogoAreas
});

if (typeof window !== 'undefined') {
  window.CONFIG_PLANTA = CONFIG_PLANTA;
}

export default CONFIG_PLANTA;
