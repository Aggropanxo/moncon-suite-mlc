# MONCON Suite — Mina Los Colorados

Suite web estática para el monitoreo de condiciones (CMP) de la planta de Mina Los Colorados.
Funciona como un sitio de archivos HTML/JS sin build step, sincronizado en tiempo real con
Firebase Realtime Database.

## Módulos

| Archivo | Módulo | Descripción |
| --- | --- | --- |
| `index.html` | Portal | Accesos a los módulos y KPIs resumidos en vivo. |
| `ciclos.html` | Control de Ciclos | Consolidado SAP, última ejecución por TAG, vencimientos, ciclos personalizados, **proyección PMS de la próxima medición**, historial y carga de Excel. |
| `hallazgos.html` | Bitácora de Hallazgos | Registro de anomalías (terreno, plataformas, SAP, externo), memoria de seguimiento, sincronización con Control de Ciclos, histórico, ranking por área/equipo, informe WhatsApp y exportación en 5 hojas. |
| `ruf-rul.html` | RUF & RUL Predictivo | Consola ISO 20816-3 para clasificar severidad vibratoria, analizar tendencia de aceite, estimar RUL dual y generar diagnóstico de causa raíz y reporte ejecutivo. |
| `biblioteca.html` | Biblioteca Técnica | Biblioteca de apoyo: conceptos por nivel, glosario, guía por máquina, buscador de fallas, simulador de espectros y catálogo interactivo. |
| `usuarios.html` | Usuarios y Roles | Administración de perfiles (administrador, analista, usuario), áreas, estado de la cuenta y aprobación de solicitudes de acceso. Solo accesible para administradores. |
| `js/firebase-config.js` | Configuración | Inicializa Firebase y exporta `db`, `auth`, `ref`, `onValue`, `set`, `update`, `remove`, `get`. |
| `js/biblioteca-contenido.js` | Contenido de la biblioteca | Artículos por nivel, glosario, guía por máquina, fichas de fallas con señales, tips, análisis, recomendaciones y órbita. |
| `js/biblioteca-tecnica.js` | Biblioteca de apoyo | Renderiza conceptos con selector de nivel, glosario, guía por máquina y buscador técnico. |
| `js/tv.js` | Modo TV | Escala textos y gráficos para pantallas de sala, mantiene la pantalla encendida y guarda la preferencia en el navegador. |
| `js/ui.js` | Avisos del sistema | Notificaciones (`MonconUI.toast`) y diálogo de confirmación (`MonconUI.confirm`) con el skin Corporate Light. Reemplaza `alert`, `confirm` y los avisos locales. |
| `js/auth.js` | Autenticación | Login y auto-registro con Firebase Auth (correo y clave), cuenta pendiente de aprobación, carga de perfil/rol y control de acceso por `data-roles`. |

## Biblioteca técnica y simulador de fallas

`biblioteca.html` es un módulo estático de consulta y entrenamiento. No escribe en Firebase ni
requiere nodos nuevos.

- **Conceptos:** artículos de consulta con bloques marcados como *Básico*, *Intermedio* o *Avanzado*.
  Un selector ajusta la profundidad: quien recién empieza lee lo básico y el analista activa los
  niveles superiores.
- **Glosario:** 36 términos de vibraciones y monitoreo explicados en lenguaje simple, con búsqueda.
- **Máquinas:** guía por tipo de equipo (ventiladores, bombas, motores, reductores, correas y poleas,
  chancadores, HPGR, molinos, turbinas y compresores) con fallas típicas, puntos de medición,
  frecuencias de referencia y consejos.
- **Buscador técnico:** fichas de fallas con qué es, máquinas donde se detecta, señales en el
  espectro, tips, análisis, recomendaciones y órbita.
- **Guía rápida:** fundamentos, frecuencias características, etapas de falla de rodamientos,
  termografía aplicada y prácticas MONCON.
- **Unidades:** el simulador muestra espectros y formas de onda en **velocidad (mm/s)**,
  **aceleración (g)** o **desplazamiento (µm)**. Las tres salen del mismo espectro de velocidad:
  aceleración = 2π·f·v y desplazamiento = v/(2π·f). Para la conversión se usa una referencia
  didáctica de 10 mm/s por unidad relativa.
- **Frecuencia:** el eje, los KPI y la tabla de picos aparecen en **CPM** por defecto (Hz × 60);
  el botón **Hz** cambia la visualización.
- **Forma de onda:** muestra la señal en el tiempo sumando las componentes del espectro, con
  ventana de dos vueltas del eje.
- **Simulador:** calcula 1X, BPFO, BPFI, BSF, FTF, GMF y 2×LF con la geometría del rodamiento;
  genera un espectro comparativo sano vs falla y una envolvente para fallas de rodamiento.
- **Fallas típicas y atípicas:** cada ficha incluye firma típica, variante atípica y acción
  recomendada. El catálogo permite filtrar por categoría, buscar por síntoma y enviar el caso al
  simulador con un clic.
- **Alcance:** modelo didáctico. Las amplitudes son relativas y no reemplazan una medición real,
  el análisis de fase ni un diagnóstico firmado por un especialista.
- **Fórmulas:** BPFO/BPFI/BSF/FTF usan N, Bd, Pd y ángulo de contacto; GMF = dientes × 1X;
  2×LF = 2 × frecuencia de red. La envolvente se muestra solo para fallas de rodamiento.
- **Acceso:** disponible para todos los perfiles autenticados; no modifica datos de la suite.

## Tema visual (Corporate Light)

La plataforma usa el tema **Corporate Light**, pensado para uso corporativo, informes y pantallas de oficina:

- Fondo claro (`#F4F6F8`), tarjetas blancas y bordes finos (`#E2E8F0`).
- Cabecera navy (`#0B2545`) con texto blanco.
- Acento azul corporativo (`#1D4ED8`) para la marca, botones principales, pestañas activas y focos.
- Colores de estado reservados solo para semáforos: verde (al día/resuelto), ámbar (próximo/alerta) y rojo (vencido/crítico).

El tema se aplica con utilidades de Tailwind y estilos base en el bloque `<style>` de cada página. No requiere build step. Para ajustar la paleta, edita esos estilos y las clases de color de `index.html`, `ciclos.html`, `hallazgos.html` y `js/auth.js`.

## Marca y recursos gráficos

| Archivo | Uso |
| --- | --- |
| `assets/logo-cpf.png` | Logo oficial de CPF Ingeniería Ltda. Se muestra en el login, en las cabeceras de los módulos y como favicon. |
| `assets/login-industrial.jpg` | Fotografía de planta industrial nocturna usada como fondo del login. |

El logo tiene fondo transparente y colores azul marino/rojo. Sobre las cabeceras navy se muestra dentro de una tarjeta blanca redondeada para conservar contraste y legibilidad. Para reemplazarlo, sobrescribe `assets/logo-cpf.png` manteniendo el mismo nombre y una relación de aspecto cercana a 3:2.

La foto de fondo es de Pexels (ID 29590119) y se usa bajo su licencia gratuita. Para cambiar el fondo, reemplaza `assets/login-industrial.jpg`; el login aplica un degradado navy encima para mantener el texto y el formulario legibles.

## Autenticación y roles

La suite usa **Firebase Authentication** con correo y clave. Ya no existe la clave compartida
`Moncon2027` ni la validación por hash en el navegador.

- Cada persona tiene su propia cuenta: por auto-registro con aprobación del administrador o, para
  la primera cuenta administradora, creada en Firebase Console → Authentication → Users.
- Al iniciar sesión, `js/auth.js` carga `usuarios/{uid}` y `roles/{uid}`.
- Si la cuenta no tiene perfil/rol, la solicitud está pendiente o la cuenta está inactiva, se
  bloquea el acceso al portal y se muestra el estado de la solicitud.
- El botón **Salir** cierra la sesión de Firebase.
- Si se abre un módulo sin sesión, se redirige al portal.
- La interfaz oculta acciones según el rol con atributos `data-roles`; las reglas de Firebase son
  la barrera real.

### Perfiles

| Perfil | Alcance |
| --- | --- |
| **Administrador** | Control total: usuarios/roles, configuración de ciclos, hallazgos, RUL, exportaciones, eliminación y auditoría. |
| **Analista** | Gestión técnica: crear/editar/cerrar hallazgos, seguimientos, ciclos, análisis RUL y reportes. No gestiona usuarios ni elimina registros. |
| **Usuario** | Perfil de terreno: lectura de tableros, historial y análisis. En esta fase las acciones de escritura están restringidas a administrador/analista. |

La evolución prevista es migrar hallazgos a registros por ID para que el perfil Usuario pueda crear
y hacer seguimiento solo de sus propios hallazgos, sin sobrescribir el resto de la bitácora.

### Crear la primera cuenta administradora

1. Firebase Console → Authentication → **Sign-in method** → habilitar **Email/Password**.
2. Authentication → **Users** → **Add user**: crear el correo del administrador y su clave.
3. Copiar el **UID** del usuario.
4. Realtime Database → **Data**: crear `roles/{uid}` = `{ "rol": "administrador" }`.
5. Crear `usuarios/{uid}` = `{ "nombre": "Nombre", "email": "correo@cpf.cl", "activo": true, "areas": [] }`.
6. Publicar las reglas de `firebase-rules.json`.
7. Entrar al portal con esa cuenta.
8. Desde **Usuarios y Roles**, registrar los demás UIDs, roles, áreas y estado.

> Las cuentas se crean en Firebase Authentication; el módulo **Usuarios y Roles** asigna el perfil,
> el rol, las áreas y el estado. El módulo no crea la cuenta de Authentication: solo administra su
> perfil y permisos.

### Contraseñas y primer acceso

- **Auto-registro (recomendado):** la persona crea su cuenta desde el login con su correo
  `@ndtcpf.cl` y su propia contraseña. El administrador solo aprueba y asigna el rol.
- **Creación manual:** el primer administrador (y casos especiales) se crea en Firebase
  Authentication; luego se registra su UID en **Usuarios y Roles**.
- El administrador **no puede ver ni definir** la contraseña final. Puede enviar enlaces de
  restablecimiento con **Restablecer clave**, cambiar el rol, desactivar la cuenta o eliminar el
  perfil. Firebase nunca expone las contraseñas y no se deben almacenar en Realtime Database.
- La creación de cuentas **desde un formulario del administrador** requiere una Cloud Function con
  el Admin SDK (plan Blaze). Con el auto-registro no es necesaria para el flujo normal.

### Auto-registro y aprobación

Para evitar crear cada cuenta en Firebase Console:

1. La persona entra al login y pulsa **“Crear cuenta”**.
2. Se registra con un correo **@ndtcpf.cl** y una contraseña propia.
3. La cuenta queda **pendiente** en el nodo `solicitudes/{uid}` y recibe un correo de verificación.
4. El administrador entra a **Usuarios y Roles → Solicitudes Pendientes**.
5. Pulsa **Aprobar**, elige el rol, las áreas y guarda.
6. La app crea `usuarios/{uid}` y `roles/{uid}` y marca la solicitud como aprobada.
7. La persona pulsa **Actualizar estado** en su pantalla de espera y entra al portal.

Mientras la solicitud esté pendiente o rechazada, la cuenta **no puede leer ni escribir** los nodos
de la suite: las reglas exigen un perfil activo (`usuarios/{uid}/activo = true`).

El administrador también puede **Rechazar** una solicitud. Para volver a habilitarla, puede aprobar
manualmente el UID desde el formulario de usuarios o ajustar la solicitud en Firebase Console.

> El dominio permitido está en dos lugares: el formulario de registro (`js/auth.js`) y la regla de
> `solicitudes` en `firebase-rules.json`. Si cambia el dominio corporativo, actualiza ambos.
> La regla de `solicitudes` solo permite al usuario crear su solicitud con estado `pendiente` y
> `emailVerified: false`; no puede escribir `rol` ni `activo`.
> Todos los perfiles deben tener `activo: true`; las reglas de datos exigen ese campo.

### Diagnóstico de acceso

- **El login indica que no hay perfil o rol:** revisa que existan `roles/{uid}` y `usuarios/{uid}`,
  con el rol en minúsculas (`administrador`, `analista`, `usuario`) y `activo: true`.
- **Nodo `Roles` con mayúscula:** Firebase distingue mayúsculas. El nodo correcto es `roles`
  (minúscula). Crea `roles/{uid}` con `{ "rol": "administrador" }`, crea `usuarios/{uid}` con el
  perfil y luego elimina el nodo antiguo `Roles`.
- **Una solicitud pendiente no aparece en Usuarios y Roles:** confirma que publicaste las reglas de
  `firebase-rules.json`; el administrador necesita leer `solicitudes` y el usuario necesita crear
  la suya.
- **La cuenta se creó pero no quedó la solicitud:** vuelve a intentar el registro. La app elimina
  la cuenta recién creada cuando no puede guardar la solicitud, para liberar el correo.
- **Orden de activación:** primero crea el perfil/rol del administrador y publica las reglas;
  después habilita el auto-registro para el resto del equipo.

### Creación manual en Firebase Console

1. Authentication → **Add user** con el correo y una contraseña temporal.
2. Copiar el UID.
3. Registrar el UID, nombre, correo y rol en **Usuarios y Roles**.
4. Enviar **Restablecer clave** para que la persona cree su contraseña definitiva.

## Regla principal: solo equipos MH

Todo el flujo de datos está restringido a equipos cuyo código empieza con **`MH`**:

- Al **leer** desde Firebase se descartan los registros que no sean MH.
- Al **guardar** se filtran antes de escribir en la nube.
- Al **importar Excel/JSON** se omiten las filas cuyo equipo no cumpla el formato MH.
- En `ciclos.html` la configuración por equipo también se filtra por código MH.
- En el portal (`index.html`) los KPIs solo cuentan registros MH.

Formato aceptado: `MH` + entre 3 y 6 dígitos + una letra opcional (ej. `MH2702`, `MH27100A`).

> Si un archivo Excel contiene equipos de otra familia, esos registros **no** se cargan y se
> informan como excluidos en el mensaje de resultado.

## Bitácora de Hallazgos y Seguimiento (`hallazgos.html`)

El módulo de Hallazgos pasa de ser un simple registro de anomalías a una **bitácora completa de
condiciones** con memoria de seguimiento, sincronización automática con el Control de Ciclos y
análisis por área y equipo.

### Flujo general

1. **Origen**: cada hallazgo se registra con un campo `origen` que clasifica la fuente:
   `TERRENO` (inspección en planta), `PLATAFORMA` (plataforma de análisis), `SAP` (aviso SAP/OM) u
   `EXTERNO` (reporte externo). Los filtros incluyen el origen y el reporte de WhatsApp lo resume.
2. **Frecuencia sugerida**: al elegir la severidad, el formulario propone la frecuencia de
   seguimiento (`CRITICA` 3 días, `ALTA` 7 días, `MEDIA` 15 días). Se puede ajustar por hallazgo y
   también **configurar por pantalla** en el enlace **“Configurar”** del formulario: los valores se
   guardan en el navegador (`localStorage`, clave `moncon_hallazgos_freq_v1`) y se aplican a nuevos
   hallazgos e importaciones sin frecuencia. La sincronización con Ciclos usa la frecuencia más
   urgente entre los hallazgos activos del equipo.
3. **Ayuda / memoria de seguimiento**: el hallazgo guarda un arreglo `seguimientos[]` con cada
   control (`fecha`, `nota`, `proximo`, `auto`). El último seguimiento se muestra en la tarjeta y
   en la sección de memoria del historial resuelto.
4. **Sincronización con Control de Ciclos**: con el checkbox **“Crear / actualizar seguimiento
   automático en Control de Ciclos”** (activado por defecto), al guardar, registrar seguimiento,
   resolver, reabrir, reprogramar o eliminar se ejecuta `syncEquipoToCiclos(equipo)`, que escribe en
   `moncon_ciclos_config_v3/{equipo}`:

   - `cycleDays`: la frecuencia más urgente entre los hallazgos activos del equipo (mínimo entre
     las frecuencias, rango 1–365).
   - `note`: la nota del hallazgo prioritario (severidad más crítica) o el último seguimiento
     registrado (con prefijo `[N hallazgos]` si hay más de uno).
   - `findingId`, `findingSince`, `findingCount`: referencia del hallazgo activo y conteo.

   Cuando el último hallazgo activo del equipo se resuelve o se elimina, la configuración vuelve a
   `cycleDays: 30` y limpia la nota (`findingId`, `findingSince` y `findingCount` se eliminan).

5. **Cierre y histórico**: al marcar **“Problema Resuelto”** el hallazgo pasa a estado `RESUELTO` con
   `fechaResuelto` y `notaCierre` y queda disponible para el análisis. Se puede reabrir o eliminar.
6. **Análisis por área y equipo**: el tab **Ranking** ahora incluye tarjetas compactas del
   **“Resumen de Fallas por Área”** con totales, activos, resueltos, críticos y tasa de resolución.
   Al hacer clic en una tarjeta se abre el **detalle del área**: KPIs, tendencia mensual, desglose
   por origen, componentes recurrentes, tabla de equipos del área (con acceso a su historial) y lista
   de hallazgos del periodo. El **desglose por origen** también aparece por equipo en el ranking.
7. **Tendencia y técnica**: el mismo tab incluye:
   - **Tendencia Mensual** (detectados vs. resueltos) con totales y balance del periodo.
   - **Fallas por Técnica** (vibraciones, termografía, END, etc.) con total, activos y críticos.
   - La tendencia particular de cada área se muestra dentro del **detalle del área**.
8. **Filtro de periodo**: el selector **Periodo** del tab de análisis permite ver
   `Todo el histórico`, `Últimos 12`, `6` o `3` meses. Aplica al resumen por área, ranking, tendencia,
   técnicas, informe WhatsApp y exportación Excel. La preferencia se guarda en el navegador
   (`localStorage`, clave `moncon_hallazgos_period_v1`).

### Tarjetas de hallazgos activos

- Cada condición activa se muestra en una **tarjeta compacta** con foto miniatura, equipo, severidad,
  componente, descripción resumida (2 líneas) y badges de fecha, aviso SAP, ciclos y seguimiento.
- Al hacer clic en la tarjeta se abre el **detalle del hallazgo** con evidencia ampliable, metadatos,
  descripción completa, plan de acción, memoria de seguimiento y acciones: editar, registrar
  seguimiento, reprogramar, resolver/reabrir e ir al historial del equipo.

### Informes y exportación

- Informe de incidencias para WhatsApp (`Informe de Hallazgos Activos`).
- **Informe de Reincidencia** (`openAnalysisWhatsappReport`) con totales, tasa de resolución,
  críticos activos, **desglose por origen**, resumen por área, top de equipos, **tendencia del
  periodo seleccionado**, **fallas por técnica** y una sección de **prioridad inmediata** con los
  hallazgos críticos activos ordenados por próximo control.
- Exportación Excel **“Exportar Análisis (5 hojas)”** con:
  - `Bitacora_Hallazgos`: tabla completa con origen, frecuencia, seguimientos y último control.
  - `Resumen_Area`: fallos por área, tasa de resolución, críticos activos, desglose por origen,
    equipos con más fallas y componentes recurrentes.
  - `Resumen_Equipo`: top de equipos por total, tasa de resolución, críticos activos, desglose por
    origen, componente principal y último hallazgo registrado.
  - `Tendencia_Mensual`: detectados, resueltos, activos, críticos y balance por mes del periodo.
  - `Resumen_Tecnica`: totales, activos, resueltos, críticos y equipos afectados por especialidad.

La plantilla `.xlsx` incluye la columna `Origen` y el importador acepta la columna `Origen` para
que las plataformas alimenten la misma bitácora. Si una fila importada no trae `Frecuencia_Dias`, se
usa la frecuencia sugerida según su severidad (crítica 3D, alta 7D, media 15D).

## RUF & RUL Predictivo (`ruf-rul.html`)

Consola de confiabilidad con el **tema Corporate Light** de la suite:

- **Clasificación ISO 20816-3**: zonas A/B/C/D según grupo de máquina y tipo de fundación.
- **Doble regresión**: tendencia exponencial y lineal de vibración y del parámetro de aceite
  (Fe ppm, índice PQ o ISO 4406 >14 µm), con R² y ecuación mostrada.
- **RUL dual**: horas restantes hasta el umbral de colapso vibratorio y hasta la alarma de aceite.
- **Tribología + vibración**: correlación causa-efecto y estado del lubricante.
- **Asistente RUF**: checklist de síntomas FFT/tribología que entrega causa raíz probable, modo de
  fallo y plan de acción.
- **Reporte ejecutivo**: texto formateado para WhatsApp con activo, aviso SAP, zona ISO, evolución,
  tasas, RUL y recomendación.
- **Análisis en la Nube**: guardar, listar, cargar y eliminar análisis compartidos desde Firebase.

### Entrada de datos y persistencia

- Tabla manual de lecturas (`horas`, `mm/s RMS`, aceite, temperatura) o pegado desde Excel/CSV.
- El importador acepta coma, punto y coma o tabulación, y **decimales con coma** (formato Chile).
- Borrador automático en el navegador (`localStorage`, clave `moncon_ruf_rul_v1`).
- Guardado explícito en Firebase con el botón **Guardar en Nube**: crea o actualiza el análisis
  seleccionado. La tarjeta **Análisis en la Nube** permite cargar y eliminar registros.
- El módulo queda protegido por el login compartido y se accede desde el portal.

### Nodos Firebase y compatibilidad

1. **Nodo dedicado** `moncon_ruf_rul_v1` (recomendado). Ya está incluido en `firebase-rules.json`:
   lectura para usuarios autenticados y escritura para administrador/analista.
2. **Modo compatibilidad** `moncon_ciclos_config_v3/_ruf_rul`: si el nodo dedicado no está disponible,
   el módulo guarda automáticamente en este hijo del nodo de ciclos. `ciclos.html` preserva las
   claves que no son de equipos MH al guardar la configuración, por lo que `_ruf_rul` no se borra.
3. El estado de la conexión se muestra en pantalla (`Firebase: conectado`, `compatibilidad` o
   `sin permisos`) y el borrador local sigue disponible siempre.

### Revisión de código aplicada

- Versión de Lucide fijada (no `@latest`) y registro explícito del plugin de anotaciones de Chart.js.
- Corrección del parser CSV para decimales con coma.
- Toasts construidos con `textContent` (sin inyección de HTML).
- El gráfico ya no se reconstruye al escribir TAG/descripción/SAP; solo con cambios numéricos.
- RUL distingue entre umbral realmente superado, valor inminente y tendencia estable.
- Copiado de reporte con `navigator.clipboard` y fallback a `execCommand`.
- Autoguardado local y guardado/carga/eliminación en Firebase.
- `ciclos.html` ahora usa `update` por equipo y conserva claves internas al resetear.

> Limitaciones: el diagnóstico RUF es una ayuda heurística; no reemplaza el informe de laboratorio
> ni la inspección física. Los umbrales ISO deben validarse según la máquina y su fundación. Si no
> se habilita el nodo dedicado, los análisis quedan en el nodo de compatibilidad de ciclos.

## Actualización de Excel: siempre es MERGE

En `ciclos.html`, cada carga de Excel **fusiona** el archivo con el historial existente; nunca
reemplaza el historial completo.

- La clave de merge es `semana + equipo + OM + actividad`.
- Si la fila ya existe, se **actualiza**; si no existe, se **agrega**.
- Los registros que no son MH se excluyen del merge y del guardado.
- El historial anterior que no viene en el archivo se conserva.

La hoja `Equipos Criticos` (si existe) se usa para marcar el flag crítico. Las hojas con nombre
numérico (`01`, `02`, …) se interpretan como semanas; si no hay ninguna, se procesan todas las
hojas de datos.

`hallazgos.html` también importa Excel/JSON en modo merge:

- Excel: evita duplicados por `equipo + fecha de detección + descripción`.
- JSON: acepta un arreglo o `{ "findings": [...] }` y evita duplicados por `id`.

## Puesta en marcha local

No requiere instalación ni compilación. Por restricciones de CORS de los módulos ES, sirve la
carpeta con un servidor HTTP simple:

```bash
python -m http.server 8765 --bind 127.0.0.1
```

Luego abre <http://127.0.0.1:8765/index.html>.

Para entrar necesitas una cuenta de **Firebase Authentication** con perfil y rol asignados
(ver *Autenticación y roles*). El antiguo password compartido ya no se usa.

Para cargar los datos de ejemplo de hallazgos de forma explícita usa `hallazgos.html?demo=1`.
Sin ese parámetro la app no siembra datos de demostración.

## Firebase

Proyecto: `dashboard-vulnerabilidades-mlc`

Nodos usados por la app:

| Nodo | Contenido |
| --- | --- |
| `moncon_hallazgos_v4` | Hallazgos por registro (clave = id). Escritura por registro, sin sobrescribir la bitácora completa. |
| `moncon_hallazgos_meta_v4` | Marca de migración desde v3 (copia única). |
| `moncon_hallazgos_v3` | Respaldo legado, solo lectura. |
| `moncon_auditoria_v1` | Registro de auditoría: solo anexar (no se editan ni borran entradas). |
| `moncon_ciclos_records_v3` | Registros históricos de ciclos/OM. |
| `moncon_ciclos_config_v3` | Configuración por equipo (`cycleDays`, `critico`, `standby`, `note`, `overrideLastDate`). También puede contener `_ruf_rul` como respaldo de análisis RUF/RUL si el nodo dedicado no está habilitado. |
| `moncon_ruf_rul_v1` | Análisis RUF/RUL guardados (nodo dedicado; opcional si se usa el modo compatibilidad). |
| `usuarios` | Perfil de cada UID: nombre, email, áreas, estado y fechas de auditoría. |
| `roles` | Rol de cada UID (`administrador`, `analista`, `usuario`). Solo el administrador puede escribirlo. |
| `solicitudes` | Auto-registros pendientes de aprobación: nombre, email, estado y verificación de correo. |

La configuración de Firebase vive en `js/firebase-config.js`.

### Modelo de datos

**Hallazgo** (`moncon_hallazgos_v4`, clave = id):

```json
{
  "id": "H-...",
  "area": "AR52",
  "equipo": "MH2709",
  "componente": "Polea Motriz P1",
  "tecnica": "Termografía",
  "origen": "TERRENO",
  "syncCiclos": true,
  "severidad": "ALTA",
  "aviso": "A1 15984200",
  "fechaDeteccion": "2026-12-03",
  "freqDias": 7,
  "proximoSeg": "2026-12-10",
  "descripcion": "Temperatura 68 °C en descanso lado libre",
  "accion": "Verificar lubricación",
  "foto": "data:image/jpeg;base64,...",
  "estado": "ACTIVO",
  "fechaResuelto": "",
  "notaCierre": "",
  "seguimientos": [
    {
      "fecha": "2026-12-03",
      "nota": "Control de temperatura en 66 °C, lubricación OK.",
      "proximo": "2026-12-10",
      "auto": false
    }
  ]
}
```

Campos nuevos o relevantes:

- `origen`: `TERRENO`, `PLATAFORMA`, `SAP` o `EXTERNO`.
- `syncCiclos`: permite desactivar la sincronización automática con Control de Ciclos.
- `seguimientos`: memoria de observaciones; cada control registra fecha, nota, próximo control y
  si fue automático. La última nota se propaga a la `note` de la configuración de ciclos.

**Registro de ciclo** (`moncon_ciclos_records_v3`):

```json
{
  "s": "49",
  "fp": "2026-11-30",
  "a": "AR61",
  "e": "MH3121",
  "om": "31697541",
  "ac": "ANALIS.VIBR/TERMOGR.MON.CORREA EF_28D",
  "t": "D",
  "tp": "Programada",
  "r": 0,
  "fe": "",
  "m": "Equipo detenido por necesidad operacional",
  "c": 0
}
```

- `r`: `1` ejecutado, `0` pendiente.
- `fe`: fecha de ejecución; `fp`: fecha programada.
- `c`: `1` equipo crítico.
- `m`: motivo de no ejecución.

**Configuración por equipo** (`moncon_ciclos_config_v3`):

```json
{
  "MH2702": {
    "cycleDays": 14,
    "critico": true,
    "standby": false,
    "note": "Seguimiento vulnerabilidad"
  }
}
```

La bitácora de hallazgos puede alimentar esta configuración cuando el hallazgo está activo:

- `cycleDays`: frecuencia más urgente entre hallazgos activos del equipo.
- `note`: última observación del hallazgo prioritario o del último seguimiento registrado.
- `findingId` / `findingSince` / `findingCount`: referencia del hallazgo que originó el seguimiento.
- Al dejar de haber hallazgos activos para el equipo, la configuración vuelve a `cycleDays: 30` y
  limpia la nota.

**Análisis RUF/RUL** (`moncon_ruf_rul_v1` o `moncon_ciclos_config_v3/_ruf_rul`):

```json
{
  "RUL-1796438073624": {
    "id": "RUL-1796438073624",
    "tag": "MH2702",
    "desc": "Molino SAG / Caja Reductora Principal #2",
    "sap": "10489210",
    "priority": "A2 - Urgente",
    "isoGroup": "group1",
    "isoSupport": "rigid",
    "oilMetric": "fe_ppm",
    "velThreshold": "25.0",
    "oilThreshold": "120",
    "measurements": [
      { "hours": 0, "vel": 3.8, "oil": 24, "temp": 52 }
    ],
    "checks": {
      "sensorOk": true,
      "loadStable": true,
      "radial1x": false,
      "axial2x": true,
      "looseness": false,
      "bearingTemp": true
    },
    "createdAt": 1796438073624,
    "updatedAt": 1796438073624
  }
}
```

## Cálculo de estado de ciclos

Para cada equipo MH:

1. Se toma la última fecha de ejecución (`fe`) o el override manual de configuración.
2. Se calculan los días transcurridos contra la fecha de corte (`refDateInput`, por defecto hoy).
3. `diasRestantes = cycleDays - diasTranscurridos`.
4. Estado: `VENCIDO` (< 0), `PROXIMO` (≤ 7), `ALDIA` (> 7), `FUERA_DE_LINEA` (stand by) o
   `SIN_MEDICION` (sin registros ejecutados).
5. El estado Stand By automático se decide solo con el registro más reciente del equipo.
6. **Proyección PMS**: se calcula la próxima ocurrencia del ciclo desde la fecha de corte
   (`última medición + n × ciclo`) y se muestra como `PMSsemana-año` (ej. `PMS02-2027`). Si el
   equipo está vencido, la proyección avanza en múltiplos del ciclo hasta la primera fecha futura.
   La numeración PMS usa **semanas calendario: la semana 1 va del 1 al 7 de enero y reinicia cada
   año**; la fecha de corte también alimenta el badge `Consolidado PMSxx-año`. Las fechas de la
   interfaz, reportes y CSV se muestran como `dd-mm-aa`.

Las fechas se formatean en horario local (no se usa `toISOString()` para fechas de negocio),
evitando corrimientos de día por zona horaria.

## Biblioteca de apoyo (conceptos, glosario, máquinas y buscador)

La biblioteca está pensada como material de consulta para analistas y para personas que recién
empiezan en vibraciones. El contenido vive en `js/biblioteca-contenido.js` y la interfaz en
`js/biblioteca-tecnica.js`.

- **Conceptos:** 14 artículos organizados por sección (fundamentos, medición, análisis, criterios,
  fallas, balanceo y alineación, complementarias). Cada artículo tiene bloques marcados como
  *Básico*, *Intermedio* o *Avanzado*. El selector de nivel muestra u oculta bloques sin cambiar de
  artículo, y el buscador interno filtra por título, resumen o contenido.
- **Glosario:** 36 términos (amplitud, aliasing, BPFO/BPFI, CPM, envolvente, oil whirl, RUL, etc.) con
  definición simple y búsqueda. Cada término enlaza al buscador técnico.
- **Máquinas:** 13 tipos de equipo (ventiladores, bombas, motores, reductores, correas y poleas,
  chancadores, HPGR, molinos, turbinas y compresores, zarandas, espesadores, ciclones y celdas de
  flotación) con fallas típicas, dónde medir, frecuencias de referencia y consejos. Las fallas se
  enlazan a su ficha del buscador.
- **Buscador técnico:** 60 fichas de fallas con qué es, máquinas donde se detecta, señales en el
  espectro, tips de detección, cómo analizarla, recomendaciones y la órbita con las máquinas donde
  aplica. Cubre mecánica, dinámica, lubricación, rodamientos, engranajes, transmisión, eléctrica,
  proceso, estructural, instrumentación, térmica, reciprocante y transporte. Desde la ficha se abre
  el simulador con esa falla.
- **Órbita en el simulador:** la tarjeta *Órbita del eje* muestra la trayectoria del centro del eje
  para la falla seleccionada, con su forma y las máquinas donde se aplica.
- **Alcance:** el contenido es orientativo y no reemplaza la norma aplicable ni el criterio del
  fabricante. Las órbitas son modelos ilustrativos de la forma típica de cada falla.

## Modo TV (sala de monitoreo)

Todas las páginas de la suite tienen un **modo TV** para pantallas grandes:

- **Activar:** botón flotante **Modo TV** (abajo a la izquierda). Al activarlo, la página entra
  en **pantalla completa** y ajusta textos y gráficos para la TV. Para desactivarlo, usa el botón
  **Salir del modo TV**, la tecla `Esc` o `?tv=0`.
- **Pantalla completa:** si el navegador bloquea la solicitud automática (por ejemplo al abrir con
  `?tv=1`, porque la pantalla completa exige un clic del usuario), aparece el botón
  **Pantalla completa** junto al botón de modo TV. Al salir de pantalla completa con `Esc`, el modo
  TV también se desactiva para no quedar en un estado intermedio.
- **Qué cambia:** textos y espacios escalados (raíz de 19 px y tamaños en píxeles aumentados),
  gráficos más altos y con letra mayor, y densidad de píxeles de 2x en todos los gráficos Chart.js
  para que no se vean pixelados.
- **Pantalla siempre encendida:** mientras el modo está activo se pide *Wake Lock* al navegador,
  para que la TV no entre en suspensión. Requiere un origen seguro (HTTPS o localhost) y su
  disponibilidad depende del navegador.
- **Dónde se guarda:** en el navegador de la TV (`localStorage`, clave `moncon_tv`). Basta
  activarlo una vez en cada equipo de sala.
- **Archivo:** `js/tv.js`. La clase `tv-mode` se aplica en `<html>` antes de pintar la página.

## Auditoría y migración de hallazgos (Spark)

- **Por registro:** cada hallazgo se guarda en `moncon_hallazgos_v4/{id}`. Al guardar, la app solo
  escribe los registros creados, modificados o eliminados. Dos personas pueden editar hallazgos
  distintos sin pisarse.
- **Migración única:** la primera vez que un administrador o analista abre Hallazgos con el nodo v4
  vacío, copia `moncon_hallazgos_v3` a v4 y registra la marca en `moncon_hallazgos_meta_v4`. No se
  repite, aunque después se eliminen todos los registros. El nodo v3 queda de solo lectura.
- **Auditoría automática:** cada alta, cambio de estado, edición o eliminación de hallazgo, la
  migración y las acciones de Ciclos (medición registrada, historial restaurado, ciclos restablecidos)
  generan una entrada en `moncon_auditoria_v1` con fecha, usuario, rol, módulo, acción, entidad y
  detalle. Lotes de más de 25 cambios se resumen en una sola entrada.
- **Visor:** Usuarios y Roles → *Registro de auditoría* muestra las últimas 100 entradas (solo
  administrador).
- **Inmutabilidad:** las reglas solo permiten crear entradas con el uid del propio usuario. Nadie
  puede editarlas ni borrarlas desde la app.
- **Validación de equipos:** `moncon_hallazgos_v4` solo acepta registros con código MH válido.
- **Límite:** Firebase Console sigue pudiendo editar cualquier nodo, porque ignora las reglas. Para
  auditar también esas acciones se requiere Cloud Functions (plan Blaze).
## Seguridad

La suite usa **Firebase Authentication** y reglas por rol. El archivo `firebase-rules.json` contiene
la versión recomendada para publicar en Realtime Database:

- Solo usuarios autenticados leen los nodos MONCON.
- Solo **administrador** y **analista** escriben hallazgos, ciclos y análisis RUL.
- `usuarios` y `roles` solo los escribe un administrador; cada usuario puede leer su propio perfil y rol.
- El login visual anterior y la clave compartida fueron retirados.

> **Orden de activación:** primero crea la cuenta administradora y su perfil/rol en Firebase
> Console, y recién después publica las reglas. Si publicas antes, nadie podrá entrar.

Pendientes recomendados:

1. Los nodos `activos_criticos`, `historial_informes`, `alertas_terreno`, `triage_hallazgos` y
   `control_informes_espectrales` quedaron restringidos: lectura para usuarios activos y escritura
   solo para administrador y analista. Ningún módulo actual los usa; si un módulo nuevo los necesita,
   debe autenticarse igual que el resto de la suite.
2. Migrar las fotos de hallazgos de base64 a **Firebase Storage**, con reglas de tamaño y tipo.
3. Agregar **App Check** (reCAPTCHA v3) para reducir llamadas fuera de la app.
4. Incorporar reglas `.validate` por campo (formato MH, estados, largos máximos).
5. Implementar auditoría append-only y respaldos periódicos.
6. Restringir la API key por dominios como capa adicional (no protege la base por sí sola).

La evolución para permisos finos por usuario requiere migrar los hallazgos de un arreglo único a
registros por ID, para que las reglas puedan validar propietario, área y estado por registro.

## Respaldo y despliegue

- **Respaldo**: en Firebase Console → Realtime Database → menú ⋮ → *Export JSON* para cada nodo.
- **Despliegue**: publica los archivos estáticos en Firebase Hosting, GitHub Pages, un bucket
  estático o cualquier servidor web. No hay paso de compilación.
- Antes de reemplazar datos en producción, exporta los nodos y prueba la carga de Excel en un
  entorno de prueba.

## Notas de operación

- La fecha de corte es editable en pantalla y por defecto es el día actual.
- El botón de WhatsApp genera un resumen de seguimientos, próximos a vencer, vencidos recientes
  y equipos en stand by.
- El reporte de **Reincidencia** para WhatsApp se genera desde el resumen por área y el ranking de
  equipos con más hallazgos.
- El CSV consolidado se exporta con BOM UTF-8 para abrir correctamente en Excel.
- Las fotos se comprimen en el navegador (máx. ~800 px y ~150 KB) antes de guardarse.
