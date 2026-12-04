# MONCON Suite — Mina Los Colorados

Suite web estática para el monitoreo de condiciones (CMP) de la planta de Mina Los Colorados.
Funciona como un sitio de archivos HTML/JS sin build step, sincronizado en tiempo real con
Firebase Realtime Database.

## Módulos

| Archivo | Módulo | Descripción |
| --- | --- | --- |
| `index.html` | Portal | Accesos a los módulos y KPIs resumidos en vivo. |
| `ciclos.html` | Control de Ciclos | Consolidado SAP, última ejecución por TAG, vencimientos, ciclos personalizados, **proyección PMS de la próxima medición**, historial y carga de Excel. |
| `hallazgos.html` | Bitácora de Hallazgos | Registro de anomalías (terreno, plataformas, SAP, externo), memoria de seguimiento, sincronización con Control de Ciclos, histórico, ranking por área/equipo, informe WhatsApp y exportación en 3 hojas. |
| `js/firebase-config.js` | Configuración | Inicializa Firebase y exporta `db`, `ref`, `onValue`, `set`, `update`, `remove`. |
| `js/auth.js` | Login | Login compartido para todo el equipo, sesión de 12 horas y botón de salida. |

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

## Login de acceso

El portal pide una **clave única compartida** antes de mostrar el contenido. No hay usuarios
individuales: todos usan la misma clave.

- Clave por defecto: `Moncon2027`
- La clave no se guarda en texto plano; se compara contra su hash SHA-256 en `js/auth.js`.
- La sesión dura **12 horas** en el navegador (se guarda en `localStorage`).
- El botón **Salir** aparece en la barra superior de los módulos (y abajo a la derecha en el portal) y cierra la sesión.
- Si alguien abre `ciclos.html` o `hallazgos.html` sin sesión, se le redirige al portal para
  que ingrese la clave. Así no se puede saltar el login con una URL directa.
- El login muestra el logo de CPF sobre un fondo de planta industrial, con una tarjeta blanca
  centrada en escritorio y una versión apilada para móvil.

### Cambiar la clave

1. Genera el hash SHA-256 de la nueva clave desde la consola del navegador (HTTPS o localhost):

```js
crypto.subtle.digest('SHA-256', new TextEncoder().encode('NUEVA_CLAVE'))
  .then(b => console.log([...new Uint8Array(b)]
    .map(x => x.toString(16).padStart(2, '0')).join('')));
```

2. Reemplaza `PASSWORD_SHA256` en `js/auth.js` por el hash obtenido.
3. Recarga el portal y prueba la nueva clave.

> El login es una **barrera de acceso visual**, no protección real de la base de datos. Como el
> sitio es estático, cualquier persona que conozca la URL de Firebase podría leer los nodos si
> las reglas siguen abiertas. Para restringir realmente el acceso, usa Firebase Authentication
> y reglas que exijan `auth != null` (ver sección de seguridad).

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

Para cargar los datos de ejemplo de hallazgos de forma explícita usa `hallazgos.html?demo=1`.
Sin ese parámetro la app no siembra datos de demostración.

## Firebase

Proyecto: `dashboard-vulnerabilidades-mlc`

Nodos usados por la app:

| Nodo | Contenido |
| --- | --- |
| `moncon_hallazgos_v3` | Arreglo de hallazgos. |
| `moncon_ciclos_records_v3` | Registros históricos de ciclos/OM. |
| `moncon_ciclos_config_v3` | Configuración por equipo (`cycleDays`, `critico`, `standby`, `note`, `overrideLastDate`). |

La configuración de Firebase vive en `js/firebase-config.js`.

### Modelo de datos

**Hallazgo** (`moncon_hallazgos_v3`):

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

## Seguridad (importante)

La app tiene un **login compartido** (`js/auth.js`), pero las reglas de Firebase siguen
permitiendo lectura y escritura públicas en los nodos. El login oculta la interfaz, pero **no
protege los datos**: cualquiera con la URL de Firebase puede leer o modificar los nodos.

Para una protección real se necesita **Firebase Authentication** y reglas que exijan sesión.
Pasos sugeridos:

1. En Firebase Console → Authentication → Sign-in method, habilitar **Email/Password**.
2. Crear un usuario compartido (por ejemplo `moncon@cpf.cl`) con una clave fuerte.
3. Integrar Firebase Auth en el sitio (o mantener el login compartido actual y, además, iniciar
   sesión con ese usuario para que las reglas lo acepten).
4. Aplicar reglas de Realtime Database que exijan autenticación, por ejemplo:

```json
{
  "rules": {
    "moncon_hallazgos_v3": {
      ".read": "auth != null",
      ".write": "auth != null"
    },
    "moncon_ciclos_records_v3": {
      ".read": "auth != null",
      ".write": "auth != null"
    },
    "moncon_ciclos_config_v3": {
      ".read": "auth != null",
      ".write": "auth != null"
    }
  }
}
```

5. Restringir la API key en Google Cloud Console (HTTP referrers) como capa adicional.
6. Migrar las fotos a Firebase Storage en lugar de guardar base64 dentro del nodo de hallazgos.

Las reglas y la autenticación se configuran en la consola de Firebase; este repositorio no las
despliega automáticamente.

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
