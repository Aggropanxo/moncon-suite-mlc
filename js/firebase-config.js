import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, onValue, set, update, remove } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

const firebaseConfig = {
  apiKey: "TU_API_KEY",
  authDomain: "TU_PROYECTO.firebaseapp.com",
  databaseURL: "https://TU_PROYECTO-default-rtdb.firebaseio.com",
  projectId: "TU_PROYECTO",
  storageBucket: "TU_PROYECTO.appspot.com",
  messagingSenderId: "TU_SENDER_ID",
  appId: "TU_APP_ID"
};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
export { ref, onValue, set, update, remove };
```[cite: 11]

---

### 2. Portal Selector Central (`index.html`)

```html
<!DOCTYPE html>
<html lang="es" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Suite Operativa MONCON | Mina Los Colorados</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css" />
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=JetBrains+Mono:wght@500;700&display=swap');
    :root {
      --bg-main: #090d16;
      --card-bg: rgba(15, 23, 42, 0.78);
      --border-color: rgba(148, 163, 184, 0.14);
    }
    body {
      font-family: 'Inter', sans-serif;
      background-color: var(--bg-main);
      color: #e2e8f0;
      background-image:
        radial-gradient(at 15% 15%, rgba(245, 158, 11, 0.08) 0px, transparent 45%),
        radial-gradient(at 85% 85%, rgba(14, 165, 233, 0.08) 0px, transparent 45%);
    }
    .mono { font-family: 'JetBrains Mono', monospace; }
    .glass-card {
      background: var(--card-bg);
      backdrop-filter: blur(14px);
      border: 1px solid var(--border-color);
    }
  </style>
</head>
<body class="min-h-screen flex flex-col justify-between p-4 sm:p-8">

  <header class="max-w-5xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
    <div class="flex items-center gap-3.5">
      <div class="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-slate-950 font-black text-2xl shadow-lg shadow-amber-500/20">
        <i class="fa-solid fa-wave-square"></i>
      </div>
      <div>
        <div class="flex items-center gap-2 flex-wrap">
          <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight text-white">MONCON PLANTA · SUITE PREDICTIVA</h1>
          <span class="px-2.5 py-0.5 text-[11px] font-bold uppercase rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/30">Mina Los Colorados</span>
        </div>
        <p class="text-xs text-slate-400 mt-0.5">CPF Ingeniería Ltda · Monitoreo de Condiciones (CMP)</p>
      </div>
    </div>

    <div id="syncBadge" class="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900 border border-slate-800 text-xs text-slate-400">
      <span class="w-2 h-2 rounded-full bg-amber-400 animate-pulse" id="syncDot"></span>
      <span id="syncText">Conectando a Firebase...</span>
    </div>
  </header>

  <main class="max-w-5xl w-full mx-auto my-auto py-8 space-y-6">
    <div class="text-center max-w-xl mx-auto space-y-1.5">
      <h2 class="text-lg font-bold text-white">Selecciona la microapp de trabajo</h2>
      <p class="text-xs text-slate-400">La información de ciclos y hallazgos está sincronizada en tiempo real para todo el equipo en terreno y sala de control.</p>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
      
      <!-- Módulo Control de Ciclos -->
      <a href="./ciclos.html" class="glass-card rounded-2xl p-6 hover:border-amber-500/70 hover:-translate-y-1 transition-all duration-200 flex flex-col justify-between group shadow-xl">
        <div class="space-y-4">
          <div class="flex items-center justify-between">
            <div class="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 text-xl group-hover:bg-amber-500 group-hover:text-slate-950 transition">
              <i class="fa-solid fa-gauge-high"></i>
            </div>
            <span class="text-xs font-semibold text-amber-400 flex items-center gap-1">
              Abrir módulo <i class="fa-solid fa-arrow-right group-hover:translate-x-1 transition"></i>
            </span>
          </div>
          <div>
            <h3 class="text-lg font-extrabold text-white">Control de Ciclos y Frecuencias</h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              Consolidado SAP, detección de última ejecución por TAG, semáforos de vencimiento (30D) y seguimiento personalizado (7D, 14D).
            </p>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3 mt-6 pt-4 border-t border-slate-800/80">
          <div class="bg-slate-900/80 rounded-xl p-3 border border-slate-800">
            <span class="block text-[10px] uppercase text-slate-400 font-semibold">Estado SAP</span>
            <span class="text-sm font-extrabold text-amber-400 mono">Sincronizado</span>
          </div>
          <div class="bg-slate-900/80 rounded-xl p-3 border border-slate-800">
            <span class="block text-[10px] uppercase text-slate-400 font-semibold">Equipos Activos</span>
            <span class="text-sm font-extrabold text-purple-400 mono">264 TAGs</span>
          </div>
        </div>
      </a>

      <!-- Módulo Bitácora de Hallazgos -->
      <a href="./hallazgos.html" class="glass-card rounded-2xl p-6 hover:border-sky-500/70 hover:-translate-y-1 transition-all duration-200 flex flex-col justify-between group shadow-xl">
        <div class="space-y-4">
          <div class="flex items-center justify-between">
            <div class="w-12 h-12 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 text-xl group-hover:bg-sky-500 group-hover:text-slate-950 transition">
              <i class="fa-solid fa-clipboard-check"></i>
            </div>
            <span class="text-xs font-semibold text-sky-400 flex items-center gap-1">
              Abrir módulo <i class="fa-solid fa-arrow-right group-hover:translate-x-1 transition"></i>
            </span>
          </div>
          <div>
            <h3 class="text-lg font-extrabold text-white">Bitácora de Hallazgos y Terreno</h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              Registro con fotos, analizador inteligente de WhatsApp, botón de resolución de problemas, minuta OCR y ranking de reincidencia.
            </p>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3 mt-6 pt-4 border-t border-slate-800/80">
          <div class="bg-slate-900/80 rounded-xl p-3 border border-slate-800">
            <span class="block text-[10px] uppercase text-slate-400 font-semibold">Condiciones Activas</span>
            <span id="statHallazgosActivos" class="text-lg font-extrabold text-sky-400 mono">0</span>
          </div>
          <div class="bg-slate-900/80 rounded-xl p-3 border border-slate-800">
            <span class="block text-[10px] uppercase text-slate-400 font-semibold">Severidad Crítica</span>
            <span id="statHallazgosCrit" class="text-lg font-extrabold text-rose-400 mono">0</span>
          </div>
        </div>
      </a>

    </div>
  </main>

  <footer class="max-w-5xl w-full mx-auto text-center text-[11px] text-slate-500 border-t border-slate-800/60 pt-4">
    Equipo de Monitoreo de Condiciones Planta · CPF Ingeniería Ltda · Mina Los Colorados
  </footer>

  <script type="module">
    import { db, ref, onValue } from './js/firebase-config.js';

    const dot = document.getElementById('syncDot');
    const txt = document.getElementById('syncText');

    onValue(ref(db, 'moncon_hallazgos'), (snap) => {
      dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
      txt.textContent = 'Sincronizado en vivo · Firebase';
      txt.className = 'text-emerald-400 font-medium';

      const val = snap.val();
      const list = val ? Object.values(val) : [];
      const activos = list.filter(x => x.estado === 'ACTIVO');
      const criticos = activos.filter(x => x.severidad === 'CRITICA');

      document.getElementById('statHallazgosActivos').textContent = activos.length;
      document.getElementById('statHallazgosCrit').textContent = criticos.length;
    }, (err) => {
      dot.className = 'w-2 h-2 rounded-full bg-rose-500';
      txt.textContent = 'Sin conexión Firebase';
    });
  </script>
</body>
</html>