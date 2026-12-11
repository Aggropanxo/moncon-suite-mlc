# AGENTS.md — MONCON Suite (Mina Los Colorados)

## Qué es

- Sitio estático multipágina (HTML + ES modules). **No hay** `package.json`, build, lint ni tests: no ejecutes `npm`.
- Páginas: `index.html` (portal/login), `ciclos.html`, `hallazgos.html`, `ruf-rul.html`, `sensores-dynamox.html`, `biblioteca.html`, `control-sap.html`, `informes-om.html`, `espectros-ia.html`, `mapa-planta.html`, `usuarios.html`. La lógica compartida vive en `js/` (incluyendo `js/ciclos.js` y `js/ciclos-sync.js` para Control de Ciclos y cruce por área real, `js/control-sap.js` para Control Gestión SAP, `js/informes-om.js` para Informes Técnicos por Equipo — Respaldo OM / MH SAP conectado a `activos_criticos` y `historial_informes`, `js/espectros-ia.js` para Diagnóstico Espectral IA con Gemini 2.5 Flash Vision conectado a `configuracion_ia/gemini_api_key` y `activos_criticos`, y `js/mapa-planta.js` para el Mapa Interactivo Multi-Nivel y Estadísticas de Criticidad con Leaflet.js + Chart.js).
- `hallazgos.html` y `js/ciclos.js` contienen lógica extensa (150–330 KB). Usa `grep`/`Select-String` para ubicar código; no los leas completos.
- Firebase (Auth + Realtime Database) y Tailwind/Chart.js/Lucide se cargan por CDN. Tailwind no está compilado.

## Arquitectura Centralizada Obligatoria

- **Ningún agente debe duplicar** listas de áreas, subáreas, estados de criticidad, estilos ni componentes de navegación. Antes de escribir una lista nueva, revisa si ya vive en uno de los archivos centrales; si existe, impórtala o referénciala.
- Para llevar la suite a otra planta se edita **solo** `js/config-planta.js`: los módulos no deben repetir el nombre de la faena, áreas, semáforo ni rutas de Firebase escritas a mano.

Responsabilidad de cada archivo central (una sola fuente de verdad):

- `js/config-planta.js`: catálogos y constantes de planta — identidad, áreas/subáreas, técnicas e instrumentos de medición, diccionario de criticidad (`NORMAL`, `ALERTA`, `CRITICO`, `DETENIDO`) y rutas/colecciones de Firebase. Exporta `CONFIG_PLANTA` y lo expone como `window.CONFIG_PLANTA` para scripts inline. No inicializa Firebase ni manipula el DOM.
- `css/theme.css`: variables de diseño Híbrido Dual (Modo Sala oscuro / Modo Terreno claro) y semáforo visual (`--status-info`, `--status-ok`, `--status-warn`, `--status-crit`). Único lugar para colores, bordes, tipografía y utilidades `mp-*`.
- `js/ui.js`: navegación común, cabecera, perfil de usuario y selector de tema (`#themeToggleSlot`, `localStorage.moncon_theme`). Único lugar para `MonconUI.toast/confirm` y la API de tema (`getTheme`/`setTheme`/`toggleTheme`).
- `js/pdf-report.js`: motor único de exportación PDF (`generateCorporatePdf`). Siempre fondo blanco y texto oscuro, aunque la app esté en Modo Sala; no crear generadores PDF por módulo.

Reglas de uso:

- Los catálogos que ya tienen dueño en `js/biblioteca-contenido.js` (`MACHINES`, `KNOWLEDGE`, `ARTICLES`, `GLOSSARY`) se referencian desde `CONFIG_PLANTA.fuentes`; no se copian.
- Los módulos con scripts inline importan `CONFIG_PLANTA` desde `./js/config-planta.js` (o usan `window.CONFIG_PLANTA`) en lugar de declarar constantes propias.
- Alta de área, técnica, criticidad o ruta Firebase: primero en `CONFIG_PLANTA` y luego subir la versión del módulo en todas las páginas que lo cargan (ver Cache-busting).

## Reglas de UI y Arquitectura

- Todo el sistema visual depende de `css/theme.css` (Industrial Precision UI).
- Prohibido crear estilos en línea (`style="..."`) o archivos CSS dispersos por módulo.
- Prohibido modificar o renombrar `id`, atributos `data-*`, rutas de navegación o lógica en `/js` y `sw.js` al hacer ajustes visuales.
- Mantener compatibilidad PWA (`manifest.webmanifest` / `sw.js`) y vista limpia de impresión (`@media print`) para reportes en `informes-om.html`.

## Ejecutar y verificar

- Los módulos ES fallan con `file://`; sirve por HTTP:
  `python -m http.server 8765 --bind 127.0.0.1` → <http://127.0.0.1:8765/index.html>
- Verificación mínima tras editar JS: `node --check` (copia el archivo a `.mjs`; los imports remotos no se ejecutan).
- El login real necesita una cuenta con `usuarios/{uid}` y `roles/{uid}` y las reglas publicadas.
- `hallazgos.html?demo=1` siembra datos de ejemplo; sin ese parámetro no hay demo.

## Cache-busting (se olvida siempre)

- Cada `<script src="./js/...">` y los imports entre módulos llevan `?v=YYYY-MM-DDx` (excepto `firebase-config.js`, que no se versiona). Al cambiar un módulo, sube su versión en **todas** las páginas que lo cargan y en los imports que lo referencian.
- Cadena de la biblioteca: `biblioteca.html` → `biblioteca-tecnica.js` → `biblioteca-contenido.js`.
- `auth.js`, `ui.js` y `tv.js` se cargan en todas las páginas; `audit.js` se carga en `ciclos.html`, `hallazgos.html`, `control-sap.html`, `informes-om.html`, `espectros-ia.html` y `mapa-planta.html`.
- Si no subes la versión, el navegador sirve el JS viejo y el cambio "no aparece".

## Firebase y autenticación

- Inicializa solo desde `js/firebase-config.js` (exporta `db`, `auth` y reexporta `ref/onValue/set/update/remove/get/push/query/limitToLast`). No crees otra app.
- Carga `js/auth.js` como módulo en toda página. El cuerpo queda oculto con `html.auth-pending` hasta validar la sesión.
- No cargues datos en `DOMContentLoaded`: espera `document.addEventListener('moncon-auth-ready', ...)`.
- `data-roles="administrador,analista"` solo oculta UI; la barrera real es `firebase-rules.json`, que se publica **a mano** en Firebase Console.
- Nodos `roles/{uid}` y `usuarios/{uid}` en minúscula, con `activo: true`; el rol también en minúsculas (`administrador`, `analista`, `usuario`).
- Auto-registro solo con correo `@ndtcpf.cl`; el admin aprueba en `usuarios.html`. Plan Spark: sin Cloud Functions, no se crean cuentas desde el formulario admin.
- El rol `usuario` es de solo lectura en las reglas.

## Regla MH

- Solo equipos `MH` + 3–6 dígitos + letra opcional (`/^MH\d{3,6}[A-Z]?$/`). Se filtra al leer, guardar e importar. No la relajes sin actualizar reglas y todos los módulos.

## Hallazgos y ciclos

- Hallazgos por registro en `moncon_hallazgos_v4/{id}`; guarda solo altas/cambios/bajas. No reescribas el nodo completo.
- Sanea IDs con `String(id).replace(/[.#$\[\]\/]/g, '-')` antes de escribir en Firebase.
- Migración v3→v4: una sola vez, marcada en `moncon_hallazgos_meta_v4`; `moncon_hallazgos_v3` es respaldo de solo lectura.
- `syncEquipoToCiclos(equipo)` escribe `moncon_ciclos_config_v3/{equipo}` (`cycleDays`, `note`, `findingId`, `findingSince`, `findingCount`) y vuelve a `cycleDays: 30` cuando no quedan hallazgos activos.
- `ciclos.html` debe conservar las claves no-MH de `moncon_ciclos_config_v3`, en especial `_ruf_rul`.
- La carga de Excel de ciclos es **MERGE** por `semana + equipo + OM + actividad`; nunca reemplaces el historial.
- Auditoría: `window.MonconAudit.log(modulo, accion, entidad, detalle)`. Es solo anexar y requiere `audit.js` cargado.

## Fechas y proyección

- Fechas de negocio en `dd-mm-aa` y hora local: no uses `toISOString()` para formatearlas.
- La proyección PMS usa semanas calendario: semana 1 = 1–7 de enero, formato `PMSss-aaaa`. No uses números ISO de semana.

## UI, TV y gráficos

- Usa `window.MonconUI.toast/confirm` en vez de `alert/confirm`; requiere `ui.js` cargado.
- Modo TV: `js/tv.js` más un script inline temprano que lee `?tv=1|0` y `localStorage.moncon_tv`; la clase `tv-mode` se aplica en `<html>`.
- En Chart.js usa `devicePixelRatio: Math.max(2, devicePixelRatio)` y escala fuentes/líneas con `uiScale()` (1.6 en TV) para que se vean nítidos en pantalla grande.
- El modo TV es global; no lo implementes solo en una página.

## Biblioteca técnica

- Contenido en `js/biblioteca-contenido.js` (`KNOWLEDGE`, `MACHINES`, `ARTICLES`, `GLOSSARY`); UI en `js/biblioteca-tecnica.js`.
- `norm()` convierte `-`, `_` y `/` en espacios: alias y claves con guiones deben seguir encontrando su ficha.
- El simulador solo usa fichas con `orbit.components`; no asumas que toda ficha nueva tiene órbita.

## Convenciones de edición

- Archivos en UTF-8 con acentos. En PowerShell lee/escribe con `-Encoding UTF8` o `[System.IO.File]::WriteAllText(..., UTF8Encoding($false))`; `Set-Content` sin encoding corrompe tildes y ñ.
- Hay BOM mixto (algunos HTML sin BOM, `auth.js`/`ui.js` con BOM). Haz ediciones puntuales; no reescribas HTML completos solo por estilo.
- Existe `.git`, pero `git` no está en PATH en este entorno. Verifica con `git --version` antes de prometer commits; si falta, los cambios quedan solo en disco.
