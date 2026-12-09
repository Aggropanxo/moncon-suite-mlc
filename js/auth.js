// ============================================================================
// AUTENTICACIÓN MONCON CON FIREBASE AUTH
// ----------------------------------------------------------------------------
// - Login con correo y clave gestionado por Firebase Authentication.
// - Auto-registro @ndtcpf.cl con solicitud pendiente en solicitudes/{uid}; el
//   administrador aprueba y asigna rol/áreas desde usuarios.html.
// - El rol se lee desde roles/{uid} y el perfil desde usuarios/{uid}.
// - Reglas de Firebase: admin/analista escriben; usuario solo lectura.
// - La interfaz se adapta con atributos data-roles="administrador,analista".
// ============================================================================

import { auth, db, ref, get, set } from './firebase-config.js';
import {
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  updateProfile,
  deleteUser,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const ROLE_LABELS = {
  administrador: 'Administrador',
  analista: 'Analista',
  usuario: 'Usuario'
};

const ROLE_PERMISSIONS = {
  administrador: ['*'],
  analista: [
    'hallazgo.write',
    'ciclo.write',
    'rul.write',
    'report.export',
    'audit.read'
  ],
  usuario: ['view']
};

let currentAuth = null;
let guardsObserver = null;
let guardsTimer = null;
let pendingLoginMessage = '';
let lastLoginError = '';
let signupFlow = false;

const SESSION_CACHE_KEY = 'moncon_session_cache_v1';
const OFFLINE_AUTH_KEY = 'moncon_offline_auth_v1';
let readyUid = null;
let readyRole = null;
let offlineRevalidateBound = false;

function saveSessionCache(user, profile, role) {
  const payload = JSON.stringify({
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || '',
    profile,
    role,
    savedAt: Date.now()
  });
  try { sessionStorage.setItem(SESSION_CACHE_KEY, payload); } catch (e) {}
  try { localStorage.setItem(OFFLINE_AUTH_KEY, payload); } catch (e) {}
}

function readSessionCache() {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY) || localStorage.getItem(OFFLINE_AUTH_KEY);
    if (!raw) return null;
    const cache = JSON.parse(raw);
    return cache && cache.uid && cache.profile && cache.role ? cache : null;
  } catch (e) {
    return null;
  }
}

function readOfflineAuthCache(uid) {
  try {
    const raw = localStorage.getItem(OFFLINE_AUTH_KEY);
    if (!raw) return null;
    const cache = JSON.parse(raw);
    if (!cache || !cache.uid || !cache.profile || !cache.role) return null;
    if (uid && cache.uid !== uid) return null;
    return cache;
  } catch (e) {
    return null;
  }
}

function clearSessionCache() {
  try { sessionStorage.removeItem(SESSION_CACHE_KEY); } catch (e) {}
  try { localStorage.removeItem(OFFLINE_AUTH_KEY); } catch (e) {}
}

function isLoginPage() {
  return /(?:^|\/)index\.html$/.test(window.location.pathname) || /\/$/.test(window.location.pathname);
}

function roleLabel(role) {
  return ROLE_LABELS[role] || 'Sin rol';
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loginErrorText(err) {
  const code = String(err && err.code || '');
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Correo o clave incorrectos.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'El acceso con correo y clave no está habilitado en Firebase. Contacta al administrador.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Demasiados intentos. Espera unos minutos y vuelve a intentar.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Sin conexión con Firebase. Revisa tu red e intenta nuevamente.';
  }
  if (code === 'auth/invalid-email') {
    return 'El correo ingresado no es válido.';
  }
  return 'No fue posible iniciar sesión. Intenta nuevamente.';
}

function gateShell(content) {
  return `
    <div class="relative min-h-screen w-full overflow-hidden bg-[#06152B]">
      <img src="./assets/login-industrial.jpg" alt="" aria-hidden="true"
        class="absolute inset-0 h-full w-full object-cover object-center opacity-40 blur-[2px] scale-105" />
      <div class="absolute inset-0 bg-gradient-to-r from-[#04101F]/97 via-[#06152B]/93 to-[#06152B]/45"></div>
      <div class="absolute inset-0 bg-[radial-gradient(circle_at_78%_18%,rgba(14,165,233,0.16),transparent_45%)]"></div>

      <div class="relative z-10 min-h-screen flex items-center justify-center px-4 py-8 sm:px-6 lg:px-10">
        <div class="w-full max-w-6xl grid lg:grid-cols-[1.15fr_0.85fr] items-center gap-10 lg:gap-16">
          <div class="hidden lg:block text-white">
            <div class="inline-flex items-center rounded-2xl bg-white px-5 py-3.5 shadow-2xl ring-1 ring-white/30">
              <img src="./assets/logo-cpf.png" alt="CPF Ingeniería Ltda" class="h-14 w-auto" />
            </div>

            <div class="mt-9 flex items-center gap-3">
              <span class="h-px w-10 bg-sky-400/70"></span>
              <p class="text-[11px] font-bold uppercase tracking-[0.24em] text-sky-300">Mina Los Colorados · Gestión de activos</p>
            </div>

            <h2 class="mt-4 max-w-[640px] text-4xl xl:text-[2.55rem] font-extrabold tracking-tight leading-[1.1]">
              Confiabilidad operacional,<br />con visión de punta a punta.
            </h2>

            <p class="mt-4 max-w-lg text-sm leading-relaxed text-slate-100">
              Suite integral de monitoreo de condiciones y confiabilidad de Mina Los Colorados.
              Conecta la captura en terreno (App móvil offline) con la Sala de Monitoreo, análisis predictivo,
              telemetría y control de gestión SAP para anticipar fallas y sostener la disponibilidad de planta.
            </p>

            <ul class="mt-6 max-w-lg space-y-3">
              <li class="flex gap-3">
                <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-sky-300">
                  <i class="fa-solid fa-mobile-screen-button"></i>
                </span>
                <div>
                  <p class="text-sm font-semibold text-white">App Terreno PWA Offline &amp; Hallazgos en Tiempo Real</p>
                  <p class="text-xs text-blue-50 mt-0.5">Reporte sin señal con fotos, videos cortos, placas, voz, GPS, ruta por área y alertas inmediatas en Sala.</p>
                </div>
              </li>
              <li class="flex gap-3">
                <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-sky-300">
                  <i class="fa-solid fa-wave-square"></i>
                </span>
                <div>
                  <p class="text-sm font-semibold text-white">Mediciones por TAG, RUF/RUL &amp; Espectros IA</p>
                  <p class="text-xs text-blue-50 mt-0.5">Historial de vibraciones, °C y CF+ por punto (L/A Der · L/B Izq), severidad ISO (A1/A2), tendencias y diagnóstico espectral IA.</p>
                </div>
              </li>
              <li class="flex gap-3">
                <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-sky-300">
                  <i class="fa-solid fa-gauge-high"></i>
                </span>
                <div>
                  <p class="text-sm font-semibold text-white">Ciclos PMS, Control SAP &amp; Informes OM</p>
                  <p class="text-xs text-blue-50 mt-0.5">Cumplimiento de ciclos por área, adherencia semanal PMS, cierres CTEC, respaldos PDF y hoja de vida 360°.</p>
                </div>
              </li>
              <li class="flex gap-3">
                <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-sky-300">
                  <i class="fa-solid fa-tower-broadcast"></i>
                </span>
                <div>
                  <p class="text-sm font-semibold text-white">Sensores Dynamox, Mapa de Planta &amp; Biblioteca</p>
                  <p class="text-xs text-blue-50 mt-0.5">Telemetría inalámbrica, mapa satelital multi-nivel de criticidad, bad actors, fallas evitadas y fichas técnicas.</p>
                </div>
              </li>
            </ul>

            <div class="mt-9 flex flex-wrap items-center gap-2 text-[10px] font-semibold text-blue-100/80">
              <span class="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 py-1">
                <i class="fa-solid fa-certificate text-sky-300"></i> ISO 20816-3
              </span>
              <span class="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 py-1">
                <i class="fa-solid fa-shield-halved text-sky-300"></i> Firebase Auth
              </span>
              <span class="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 py-1">
                <i class="fa-solid fa-fingerprint text-sky-300"></i> Trazabilidad por rol
              </span>
            </div>

            <p class="mt-10 text-[11px] text-blue-100/80">© 2026 CPF Ingeniería Ltda · Equipo de Monitoreo de Condiciones</p>
          <p class="mt-1 text-[11px] text-blue-100/85">Desarrollado por <strong class="font-semibold text-white">Francisco Leiva</strong></p>
          </div>

          <div class="w-full max-w-md mx-auto lg:ml-auto">
            <div class="lg:hidden text-center mb-6">
              <div class="inline-flex items-center rounded-2xl bg-white px-5 py-3.5 shadow-2xl">
                <img src="./assets/logo-cpf.png" alt="CPF Ingeniería Ltda" class="h-12 w-auto" />
              </div>
              <p class="mt-3 text-[11px] font-bold uppercase tracking-[0.18em] text-sky-300">Mina Los Colorados · CMP</p>
              <p class="mt-1 text-xs text-blue-100/75 max-w-xs mx-auto">Ciclos · Hallazgos · RUF/RUL · Reportes</p>
              <p class="mt-2 text-[11px] text-blue-100/85 max-w-xs mx-auto leading-relaxed">Monitoreo de condiciones, seguimiento y prognosis en una sola suite.</p>
            </div>
            ${content}
            <p class="mt-4 text-center text-[11px] text-blue-100/85">
              <span class="inline-block rounded-full bg-black/35 px-3 py-1 backdrop-blur-sm">CPF Ingeniería Ltda · Mina Los Colorados</span>
              <span class="mt-2 block text-[11px] text-blue-100/85">Desarrollado por <strong class="font-semibold text-white">Francisco Leiva</strong></span>
            </p>
          </div>
        </div>
      </div>
    </div>
  `;
}

function removeGate() {
  const gate = document.getElementById('authGate');
  if (gate) gate.remove();
}

function mountCheckingGate() {
  if (document.getElementById('authGate')) return;
  const gate = document.createElement('div');
  gate.id = 'authGate';
  gate.className = 'fixed inset-0 z-[9999] overflow-y-auto bg-[#071A33]';
  gate.innerHTML = gateShell(`
    <div class="rounded-2xl border border-slate-200 border-t-4 border-t-blue-600 bg-white p-8 shadow-2xl text-center space-y-4">
      <div class="flex justify-center">
        <div class="h-10 w-10 rounded-full border-4 border-blue-100 border-t-blue-600 animate-spin"></div>
      </div>
      <div>
        <p class="text-sm font-extrabold text-slate-900">Validando sesión</p>
        <p class="text-xs text-slate-500 mt-1">Conectando con Firebase Authentication…</p>
      </div>
    </div>
  `);
  document.body.appendChild(gate);
  document.documentElement.classList.add('auth-pending');
}

function mountLoginGate(errorMessage = '') {
  const existing = document.getElementById('authGate');
  if (existing) existing.remove();

  if (!errorMessage && lastLoginError) {
    errorMessage = lastLoginError;
  }

  if (!errorMessage) {
    try {
      const url = new URL(window.location.href);
      const urlError = url.searchParams.get('auth_error');
      if (urlError) {
        errorMessage = urlError;
        url.searchParams.delete('auth_error');
        window.history.replaceState({}, '', url);
      }
    } catch (e) {}
  }

  if (errorMessage) lastLoginError = errorMessage;

  const gate = document.createElement('div');
  gate.id = 'authGate';
  gate.className = 'fixed inset-0 z-[9999] overflow-y-auto bg-[#071A33]';
  gate.innerHTML = gateShell(`
    <div class="rounded-2xl border border-slate-200/80 border-t-4 border-t-blue-600 bg-white/90 backdrop-blur-xl p-6 sm:p-8 shadow-[0_30px_80px_-20px_rgba(2,6,23,0.65)] space-y-5">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3">
          <div class="w-11 h-11 shrink-0 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-700 text-lg">
            <i class="fa-solid fa-shield-halved"></i>
          </div>
          <div>
            <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-700">Acceso seguro</p>
            <h1 class="text-lg font-extrabold leading-tight text-slate-900">Suite de Monitoreo</h1>
          </div>
        </div>
        <span class="hidden sm:inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-slate-500">
          <i class="fa-solid fa-lock text-[9px] text-emerald-600"></i> Firebase
        </span>
      </div>

      <p class="text-xs leading-relaxed text-slate-500">
        Accede con tu cuenta corporativa. Tus permisos dependen de tu rol y se validan en cada consulta a la base de datos.
      </p>

      <form id="authForm" class="space-y-4" autocomplete="on" novalidate>
        <div>
          <label for="authEmail" class="block text-xs font-semibold text-slate-700 mb-1">Correo corporativo</label>
          <div class="relative">
            <i class="fa-regular fa-envelope absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
            <input id="authEmail" type="email" required autocomplete="username"
              class="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder="nombre@cpf.cl" />
          </div>
        </div>

        <div>
          <label for="authPassword" class="block text-xs font-semibold text-slate-700 mb-1">Clave</label>
          <div class="relative">
            <i class="fa-solid fa-key absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
            <input id="authPassword" type="password" required autocomplete="current-password"
              class="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-10 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder="••••••••" />
            <button type="button" id="authToggle" title="Mostrar u ocultar la clave"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 px-1">
              <i class="fa-regular fa-eye"></i>
            </button>
          </div>
        </div>

        <p id="authError" class="${errorMessage ? '' : 'hidden'} text-xs text-rose-600 font-semibold">${errorMessage || ''}</p>

        <button type="submit" id="authSubmit"
          class="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold transition shadow-lg shadow-blue-600/25 disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-2">
          <i class="fa-solid fa-arrow-right-to-bracket text-xs"></i>
          <span id="authSubmitLabel">Ingresar</span>
        </button>
      </form>

      <div class="text-center">
        <button type="button" id="authReset" class="text-[11px] font-semibold text-blue-700 hover:text-blue-800 hover:underline">
          ¿Primera vez o olvidaste tu clave? Crear / restablecer contraseña
        </button>
      </div>

      <p id="authInfo" class="hidden text-xs text-emerald-700 font-semibold text-center leading-relaxed"></p>

      <div class="border-t border-slate-200 pt-4 space-y-1.5 text-center">
        <p class="text-[10px] text-slate-500 leading-relaxed flex items-center justify-center gap-1.5">
          <i class="fa-solid fa-lock text-emerald-600"></i>
          Sesión protegida por Firebase Authentication
        </p>
        <p class="text-[11px] text-slate-500 leading-relaxed">
          ¿No tienes cuenta?
          <button type="button" id="authSignup" class="font-semibold text-blue-700 hover:underline">Crear cuenta</button>
        </p>
        <p class="text-[11px] text-slate-500 leading-relaxed">
          ¿No puedes entrar? Contacta al administrador de la suite.
        </p>
      </div>
    </div>
  `);
  document.body.appendChild(gate);
  document.documentElement.classList.add('auth-pending');

  const form = document.getElementById('authForm');
  const email = document.getElementById('authEmail');
  const input = document.getElementById('authPassword');
  const error = document.getElementById('authError');
  const info = document.getElementById('authInfo');
  const submit = document.getElementById('authSubmit');
  const submitLabel = document.getElementById('authSubmitLabel');
  const toggle = document.getElementById('authToggle');
  const resetBtn = document.getElementById('authReset');

  if (errorMessage) {
    error.textContent = errorMessage;
    error.classList.remove('hidden');
  }

  const showError = (msg) => {
    lastLoginError = msg;
    if (info) info.classList.add('hidden');
    error.textContent = msg;
    error.classList.remove('hidden');
  };

  const showInfo = (msg) => {
    lastLoginError = '';
    error.classList.add('hidden');
    if (info) {
      info.textContent = msg;
      info.classList.remove('hidden');
    }
  };

  toggle.addEventListener('click', () => {
    const visible = input.type === 'text';
    input.type = visible ? 'password' : 'text';
    toggle.innerHTML = visible ? '<i class="fa-regular fa-eye"></i>' : '<i class="fa-regular fa-eye-slash"></i>';
    input.focus();
  });

  if (resetBtn) {
    resetBtn.addEventListener('click', async () => {
      const emailValue = email.value.trim();
      if (!emailValue) {
        showError('Ingresa tu correo para enviarte el enlace de contraseña.');
        email.focus();
        return;
      }

      const original = resetBtn.textContent;
      resetBtn.disabled = true;
      resetBtn.textContent = 'Enviando enlace…';

      try {
        await sendPasswordResetEmail(auth, emailValue);
        showInfo(`Te enviamos un correo a ${emailValue} para crear o restablecer tu contraseña. Revisa tu bandeja de entrada y la carpeta de spam.`);
      } catch (err) {
        console.error('Error enviando enlace de contraseña:', err);
        const code = String(err && err.code || '');
        if (code === 'auth/user-not-found') {
          showInfo(`Si el correo ${emailValue} está registrado, recibirás un enlace para crear o restablecer tu contraseña.`);
        } else if (code === 'auth/invalid-email') {
          showError('El correo ingresado no es válido.');
        } else if (code === 'auth/too-many-requests') {
          showError('Demasiados intentos. Espera unos minutos e intenta nuevamente.');
        } else if (code === 'auth/network-request-failed') {
          showError('Sin conexión con Firebase. Revisa tu red e intenta nuevamente.');
        } else {
          showError('No fue posible enviar el enlace. Intenta nuevamente.');
        }
      } finally {
        resetBtn.disabled = false;
        resetBtn.textContent = original;
      }
    });
  }

  const signupBtn = document.getElementById('authSignup');
  if (signupBtn) {
    signupBtn.addEventListener('click', () => mountSignupGate());
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error.classList.add('hidden');
    if (info) info.classList.add('hidden');

    if (!email.value.trim() || !input.value) {
      showError('Ingresa tu correo y clave.');
      (email.value.trim() ? input : email).focus();
      return;
    }

    submit.disabled = true;
    submitLabel.textContent = 'Validando…';

    try {
      await signInWithEmailAndPassword(auth, email.value.trim(), input.value);
      submitLabel.textContent = 'Cargando perfil…';
    } catch (err) {
      console.error('Error de autenticación:', err);
      showError(loginErrorText(err));
      input.value = '';
      submit.disabled = false;
      submitLabel.textContent = 'Ingresar';
      input.focus();
    }
  });

  (email.value.trim() ? input : email).focus();
}

function mountSignupGate() {
  const existing = document.getElementById('authGate');
  if (existing) existing.remove();

  const gate = document.createElement('div');
  gate.id = 'authGate';
  gate.className = 'fixed inset-0 z-[9999] overflow-y-auto bg-[#071A33]';
  gate.innerHTML = gateShell(`
    <div class="rounded-2xl border border-slate-200/80 border-t-4 border-t-blue-600 bg-white/90 backdrop-blur-xl p-6 sm:p-8 shadow-[0_30px_80px_-20px_rgba(2,6,23,0.65)] space-y-5">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 shrink-0 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-700 text-lg">
          <i class="fa-solid fa-user-plus"></i>
        </div>
        <div>
          <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-700">Solicitud de acceso</p>
          <h1 class="text-lg font-extrabold leading-tight text-slate-900">Crear cuenta</h1>
        </div>
      </div>

      <p class="text-xs leading-relaxed text-slate-500">
        Usa tu correo corporativo <strong class="text-slate-700">@ndtcpf.cl</strong>. Un administrador
        revisará tu solicitud y asignará tu rol antes de habilitar el acceso.
      </p>

      <form id="signupForm" class="space-y-3.5" autocomplete="on" novalidate>
        <div>
          <label for="signupName" class="block text-xs font-semibold text-slate-700 mb-1">Nombre completo</label>
          <div class="relative">
            <i class="fa-regular fa-user absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
            <input id="signupName" type="text" required autocomplete="name"
              class="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder="Nombre y apellido" />
          </div>
        </div>

        <div>
          <label for="signupEmail" class="block text-xs font-semibold text-slate-700 mb-1">Correo corporativo</label>
          <div class="relative">
            <i class="fa-regular fa-envelope absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
            <input id="signupEmail" type="email" required autocomplete="username"
              class="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder="nombre@ndtcpf.cl" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="signupPassword" class="block text-xs font-semibold text-slate-700 mb-1">Contraseña</label>
            <div class="relative">
              <i class="fa-solid fa-key absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
              <input id="signupPassword" type="password" required minlength="6" autocomplete="new-password"
                class="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                placeholder="Mínimo 6" />
            </div>
          </div>
          <div>
            <label for="signupConfirm" class="block text-xs font-semibold text-slate-700 mb-1">Confirmar</label>
            <div class="relative">
              <i class="fa-solid fa-check absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
              <input id="signupConfirm" type="password" required minlength="6" autocomplete="new-password"
                class="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                placeholder="Repite la clave" />
            </div>
          </div>
        </div>

        <p id="signupError" class="hidden text-xs text-rose-600 font-semibold"></p>

        <button type="submit" id="signupSubmit"
          class="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold transition shadow-lg shadow-blue-600/25 disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-2">
          <i class="fa-solid fa-paper-plane text-xs"></i>
          <span id="signupSubmitLabel">Enviar solicitud</span>
        </button>
      </form>

      <p class="text-center text-[11px] text-slate-400">
        ¿Ya tienes cuenta?
        <button type="button" id="signupBack" class="font-semibold text-blue-700 hover:underline">Inicia sesión</button>
      </p>

      <p class="border-t border-slate-200 pt-3 text-[10px] text-slate-400 text-center leading-relaxed">
        Recibirás un correo para verificar tu dirección. La cuenta queda pendiente hasta la aprobación de un administrador.
      </p>
    </div>
  `);
  document.body.appendChild(gate);
  document.documentElement.classList.add('auth-pending');

  const form = document.getElementById('signupForm');
  const nameEl = document.getElementById('signupName');
  const emailEl = document.getElementById('signupEmail');
  const passEl = document.getElementById('signupPassword');
  const confirmEl = document.getElementById('signupConfirm');
  const errorEl = document.getElementById('signupError');
  const submit = document.getElementById('signupSubmit');
  const submitLabel = document.getElementById('signupSubmitLabel');
  const back = document.getElementById('signupBack');

  const showError = (msg) => {
    errorEl.textContent = msg;
    errorEl.classList.remove('hidden');
  };

  back.addEventListener('click', () => mountLoginGate());

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorEl.classList.add('hidden');

    const nombre = nameEl.value.trim();
    const email = emailEl.value.trim().toLowerCase();
    const password = passEl.value;
    const confirm = confirmEl.value;

    if (!nombre) {
      showError('Ingresa tu nombre completo.');
      nameEl.focus();
      return;
    }
    if (!/^[^@\s]+@ndtcpf\.cl$/i.test(email)) {
      showError('Debes usar un correo corporativo terminado en @ndtcpf.cl.');
      emailEl.focus();
      return;
    }
    if (password.length < 6) {
      showError('La contraseña debe tener al menos 6 caracteres.');
      passEl.focus();
      return;
    }
    if (password !== confirm) {
      showError('Las contraseñas no coinciden.');
      confirmEl.focus();
      return;
    }

    submit.disabled = true;
    submitLabel.textContent = 'Creando cuenta…';
    signupFlow = true;

    let credential;
    try {
      credential = await createUserWithEmailAndPassword(auth, email, password);
    } catch (err) {
      signupFlow = false;
      submit.disabled = false;
      submitLabel.textContent = 'Enviar solicitud';
      console.error('Error creando cuenta:', err);
      showError(signupErrorText(err));
      return;
    }

    try {
      await updateProfile(credential.user, { displayName: nombre });
      const request = {
        nombre,
        email,
        estado: 'pendiente',
        emailVerified: false,
        creadoEn: Date.now()
      };
      await set(ref(db, `solicitudes/${credential.user.uid}`), request);
      try {
        await sendEmailVerification(credential.user);
      } catch (mailErr) {
        console.warn('No se pudo enviar la verificación de correo:', mailErr);
      }
      signupFlow = false;
      mountPendingGate(credential.user, request);
    } catch (err) {
      signupFlow = false;
      console.error('Error registrando solicitud:', err);

      // Si no se pudo crear la solicitud, se intenta eliminar la cuenta recién
      // creada para que la persona pueda reintentar con el mismo correo.
      let removed = false;
      try {
        await deleteUser(credential.user);
        removed = true;
      } catch (cleanupErr) {
        console.warn('No se pudo eliminar la cuenta recién creada:', cleanupErr);
      }

      pendingLoginMessage = removed
        ? 'No se pudo registrar la solicitud. La cuenta no quedó creada; inténtalo nuevamente.'
        : 'La cuenta se creó, pero no se pudo registrar la solicitud. Contacta al administrador.';

      if (!removed) {
        try { await signOut(auth); } catch (e) {}
      }
      // Muestra el mensaje aunque el cierre de sesión no vuelva a disparar el listener.
      handleNoUser();
    }
  });

  nameEl.focus();
}

function signupErrorText(err) {
  const code = String(err && err.code || '');
  if (code === 'auth/email-already-in-use') {
    return 'Ese correo ya tiene una cuenta. Inicia sesión o usa “Restablecer contraseña”.';
  }
  if (code === 'auth/weak-password') {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (code === 'auth/invalid-email') {
    return 'El correo ingresado no es válido.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'El registro con correo no está habilitado. Contacta al administrador.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Demasiados intentos. Espera unos minutos e intenta nuevamente.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Sin conexión con Firebase. Revisa tu red e intenta nuevamente.';
  }
  return 'No fue posible crear la solicitud. Intenta nuevamente.';
}

function mountPendingGate(user, request) {
  const existing = document.getElementById('authGate');
  if (existing) existing.remove();

  const estado = request && request.estado ? request.estado : 'pendiente';
  const rejected = estado === 'rechazado';
  const approved = estado === 'aprobado';
  const verified = !!user.emailVerified;

  const title = rejected
    ? 'Solicitud rechazada'
    : (approved ? 'Solicitud aprobada' : 'Solicitud en revisión');

  const message = rejected
    ? 'Tu solicitud de acceso fue rechazada. Contacta al administrador para más información.'
    : (approved
      ? 'Tu solicitud fue aprobada. Pulsa “Actualizar estado” para cargar tu perfil y acceder.'
      : 'Tu cuenta fue creada. Un administrador debe aprobarla y asignarte un rol antes de habilitar el acceso.');

  const statusBadge = rejected
    ? '<span class="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">Rechazada</span>'
    : (approved
      ? '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">Aprobada</span>'
      : '<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold">Pendiente</span>');

  const verifyLine = rejected
    ? ''
    : (verified
      ? '<div class="flex items-center gap-1.5 text-emerald-700"><i class="fa-solid fa-circle-check text-[10px]"></i> Correo verificado</div>'
      : '<div class="flex items-center gap-1.5 text-amber-700"><i class="fa-solid fa-triangle-exclamation text-[10px]"></i> Correo pendiente de verificación</div>');

  const resendButton = (!rejected && !verified)
    ? '<button type="button" id="pendingResend" class="w-full py-2 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200 transition"><i class="fa-solid fa-envelope-circle-check mr-1"></i> Reenviar verificación</button>'
    : '';

  const gate = document.createElement('div');
  gate.id = 'authGate';
  gate.className = 'fixed inset-0 z-[9999] overflow-y-auto bg-[#071A33]';
  gate.innerHTML = gateShell(`
    <div class="rounded-2xl border border-slate-200/80 border-t-4 ${rejected ? 'border-t-rose-500' : (approved ? 'border-t-emerald-500' : 'border-t-blue-600')} bg-white p-6 sm:p-8 shadow-[0_30px_80px_-20px_rgba(2,6,23,0.65)] space-y-5 text-center">
      <div class="mx-auto w-12 h-12 rounded-full ${rejected ? 'bg-rose-50 text-rose-600 border-rose-200' : (approved ? 'bg-emerald-50 text-emerald-600 border-emerald-200' : 'bg-blue-50 text-blue-700 border-blue-200')} border flex items-center justify-center text-lg">
        <i class="fa-solid ${rejected ? 'fa-ban' : (approved ? 'fa-circle-check' : 'fa-hourglass-half')}"></i>
      </div>

      <div>
        <p class="text-[10px] font-bold uppercase tracking-[0.18em] ${rejected ? 'text-rose-600' : (approved ? 'text-emerald-700' : 'text-blue-700')}">Solicitud de acceso</p>
        <h1 class="text-lg font-extrabold leading-tight text-slate-900 mt-1">${title}</h1>
      </div>

      <p class="text-xs leading-relaxed text-slate-500">${message}</p>

      <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 text-left text-[11px] text-slate-600 space-y-1.5">
        <div class="flex items-center justify-between gap-3">
          <span class="text-slate-400">Nombre</span>
          <span class="font-semibold text-slate-700">${escapeHtml(request.nombre || '—')}</span>
        </div>
        <div class="flex items-center justify-between gap-3">
          <span class="text-slate-400">Correo</span>
          <span class="font-semibold text-slate-700">${escapeHtml(request.email || user.email || '—')}</span>
        </div>
        <div class="flex items-center justify-between gap-3">
          <span class="text-slate-400">Estado</span>
          ${statusBadge}
        </div>
        ${verifyLine}
      </div>

      <p id="pendingInfo" class="hidden text-[11px] font-semibold text-emerald-700 leading-relaxed"></p>

      <div class="space-y-2">
        ${rejected ? '' : '<button type="button" id="pendingRefresh" class="w-full py-2.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition shadow-lg shadow-blue-600/20 disabled:opacity-60"><i class="fa-solid fa-rotate mr-1"></i> Actualizar estado</button>'}
        ${resendButton}
        <button type="button" id="pendingLogout" class="w-full py-2 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-slate-500 border border-slate-200 transition"><i class="fa-solid fa-arrow-right-from-bracket mr-1"></i> Cerrar sesión</button>
      </div>

      <p class="border-t border-slate-200 pt-3 text-[11px] text-slate-500 leading-relaxed">
        Cuando el administrador apruebe tu solicitud, pulsa “Actualizar estado” o recarga la página.
      </p>
    </div>
  `);
  document.body.appendChild(gate);
  document.documentElement.classList.add('auth-pending');

  const info = document.getElementById('pendingInfo');
  const refresh = document.getElementById('pendingRefresh');
  const resend = document.getElementById('pendingResend');
  const logout = document.getElementById('pendingLogout');

  const showInfo = (msg) => {
    if (!info) return;
    info.textContent = msg;
    info.classList.remove('hidden');
  };

  logout.addEventListener('click', async () => {
    try { await signOut(auth); } catch (err) { console.error(err); }
  });

  if (resend) {
    resend.addEventListener('click', async () => {
      resend.disabled = true;
      try {
        await sendEmailVerification(user);
        showInfo('Correo de verificación reenviado. Revisa tu bandeja y la carpeta de spam.');
      } catch (err) {
        console.error('Error reenviando verificación:', err);
        showInfo('No se pudo reenviar el correo. Intenta nuevamente en unos minutos.');
      } finally {
        resend.disabled = false;
      }
    });
  }

  if (refresh) {
    refresh.addEventListener('click', async () => {
      refresh.disabled = true;
      const original = refresh.innerHTML;
      refresh.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Actualizando…';
      try {
        await user.reload();

        if (user.emailVerified && !request.emailVerified) {
          try {
            await set(ref(db, `solicitudes/${user.uid}/emailVerified`), true);
            request.emailVerified = true;
          } catch (err) {
            console.warn('No se pudo actualizar emailVerified:', err);
          }
        }

        const snap = await get(ref(db, `solicitudes/${user.uid}`));
        const latest = snap.val();

        if (!latest) {
          pendingLoginMessage = 'Tu solicitud ya no existe. Contacta al administrador.';
          await signOut(auth);
          return;
        }

        if (latest.estado === 'aprobado') {
          const [profileSnap, roleSnap] = await Promise.all([
            get(ref(db, `usuarios/${user.uid}`)),
            get(ref(db, `roles/${user.uid}`))
          ]);

          if (profileSnap.exists() && roleSnap.exists()) {
            await loadAccess(user);
            return;
          }

          showInfo('Tu solicitud está aprobada, pero el administrador aún debe completar tu perfil y rol. Vuelve a intentar en unos minutos.');
          refresh.disabled = false;
          refresh.innerHTML = original;
          return;
        }

        mountPendingGate(user, latest);
      } catch (err) {
        console.error('Error actualizando estado:', err);
        showInfo('No se pudo actualizar el estado. Intenta nuevamente.');
        refresh.disabled = false;
        refresh.innerHTML = original;
      }
    });
  }
}

function findTopbarAnchor() {
  return document.querySelector('a[href="./index.html"]');
}

function addAccessUi() {
  removeAccessUi();
  if (!currentAuth) return;

  const { user, profile, role } = currentAuth;
  const label = `${profile.nombre || user.email || 'Usuario'} · ${roleLabel(role)}`;

  const chip = document.createElement('span');
  chip.id = 'authUserChip';
  chip.className = 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[11px] font-semibold text-slate-600 shadow-sm';
  chip.title = user.email || '';
  chip.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-blue-500"></span>';
  const chipText = document.createElement('span');
  chipText.textContent = label;
  chip.appendChild(chipText);

  const btn = document.createElement('button');
  btn.id = 'authLogout';
  btn.type = 'button';
  btn.title = 'Cerrar sesión';
  btn.innerHTML = '<i class="fa-solid fa-right-from-bracket"></i><span>Salir</span>';
  btn.addEventListener('click', async () => {
    const ok = window.MonconUI
      ? await window.MonconUI.confirm({ title: 'Cerrar sesión', message: 'Se cerrará la sesión en este navegador.', confirmText: 'Cerrar sesión', tone: 'danger', icon: 'fa-right-from-bracket' })
      : confirm('¿Cerrar la sesión en este navegador?');
    if (!ok) return;
    try {
      await signOut(auth);
      window.location.replace('./index.html');
    } catch (err) {
      console.error('Error al cerrar sesión:', err);
    }
  });

  const slot = document.getElementById('authAccessSlot');
  if (slot) {
    btn.className = 'inline-flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-rose-600 transition';
    slot.appendChild(chip);
    slot.appendChild(btn);
    return;
  }

  const backLink = findTopbarAnchor();
  if (backLink && backLink.parentElement && !isLoginPage()) {
    btn.className = 'inline-flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-rose-600 transition';
    backLink.parentElement.appendChild(chip);
    backLink.parentElement.appendChild(btn);
    return;
  }

  const fixed = document.createElement('div');
  fixed.id = 'authFixedAccess';
  fixed.className = 'fixed bottom-4 right-4 z-[9998] flex items-center gap-2 rounded-xl bg-white/95 border border-slate-200 shadow-xl px-3 py-2 backdrop-blur';
  btn.className = 'inline-flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-rose-600 transition';
  fixed.appendChild(chip);
  fixed.appendChild(btn);
  document.body.appendChild(fixed);
}

function removeAccessUi() {
  document.getElementById('authUserChip')?.remove();
  document.getElementById('authLogout')?.remove();
  document.getElementById('authFixedAccess')?.remove();
}

function applyRoleGuards() {
  const role = currentAuth && currentAuth.role;
  const isAdmin = role === 'administrador';

  document.querySelectorAll('[data-roles]').forEach(el => {
    const roles = String(el.getAttribute('data-roles') || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    const allowed = isAdmin || (!!role && roles.includes(role));
    const isControl = el.matches('input, select, textarea');

    if (isControl) {
      el.disabled = !allowed;
      el.classList.toggle('opacity-50', !allowed);
      el.classList.toggle('cursor-not-allowed', !allowed);
    } else {
      el.classList.toggle('hidden', !allowed);
      el.style.display = allowed ? '' : 'none';
      el.setAttribute('aria-hidden', allowed ? 'false' : 'true');
    }
  });
}

function scheduleGuards() {
  if (guardsTimer) clearTimeout(guardsTimer);
  guardsTimer = setTimeout(applyRoleGuards, 120);
}

function hasRoleGuardNodes(mutations) {
  for (let i = 0; i < mutations.length; i++) {
    const added = mutations[i].addedNodes;
    for (let j = 0; j < added.length; j++) {
      const node = added[j];
      if (node.nodeType !== 1) continue;
      if ((node.hasAttribute && node.hasAttribute('data-roles')) || (node.querySelector && node.querySelector('[data-roles]'))) {
        return true;
      }
    }
  }
  return false;
}

function startGuardsObserver() {
  if (guardsObserver) return;
  guardsObserver = new MutationObserver((mutations) => {
    if (hasRoleGuardNodes(mutations)) scheduleGuards();
  });
  guardsObserver.observe(document.body, { childList: true, subtree: true });
}

function buildApi() {
  return {
    get user() { return (currentAuth && currentAuth.user) || null; },
    get profile() { return (currentAuth && currentAuth.profile) || null; },
    get role() { return (currentAuth && currentAuth.role) || null; },
    get label() { return roleLabel(currentAuth && currentAuth.role); },
    can(permission) {
      if (!currentAuth) return false;
      const perms = ROLE_PERMISSIONS[currentAuth.role] || [];
      return perms.includes('*') || perms.includes(permission);
    },
    applyGuards: applyRoleGuards,
    logout() {
      return signOut(auth);
    }
  };
}

async function loadAccess(user) {
  const [profileSnap, roleSnap] = await Promise.all([
    get(ref(db, `usuarios/${user.uid}`)),
    get(ref(db, `roles/${user.uid}`))
  ]);

  const profile = profileSnap.val();
  const role = (roleSnap.val() || {}).rol;

  if (!profile || !role) {
    const requestSnap = await get(ref(db, `solicitudes/${user.uid}`));
    const request = requestSnap.val();
    if (request) {
      // Mantiene sincronizado el estado de verificación aunque la persona haya
      // verificado el correo y recargado la página sin pulsar "Actualizar estado".
      if (user.emailVerified && !request.emailVerified) {
        request.emailVerified = true;
        try {
          await set(ref(db, `solicitudes/${user.uid}/emailVerified`), true);
        } catch (err) {
          console.warn('No se pudo sincronizar emailVerified:', err);
        }
      }
      clearSessionCache();
      mountPendingGate(user, request);
      return;
    }
    pendingLoginMessage = 'Tu cuenta no tiene perfil o rol asignado. Contacta al administrador.';
    await signOut(auth);
    return;
  }

  if (profile.activo !== true) {
    pendingLoginMessage = 'Tu cuenta no está activa. Contacta al administrador.';
    await signOut(auth);
    return;
  }

  activateSession(user, profile, role);
}

function activateSession(user, profile, role) {
  currentAuth = { user, profile, role };
  window.MonconAuth = buildApi();
  lastLoginError = '';
  pendingLoginMessage = '';

  saveSessionCache(user, profile, role);

  if (isLoginPage()) {
    try {
      const nextUrl = sessionStorage.getItem('moncon_auth_next');
      if (nextUrl && /^\.?\/?[a-zA-Z0-9_\-\/.?=&%]+$/.test(nextUrl) && !/(?:^|\/)index\.html(?:$|\?)/.test(nextUrl)) {
        sessionStorage.removeItem('moncon_auth_next');
        window.location.replace(nextUrl);
        return;
      }
    } catch (e) {}
  }

  removeGate();
  document.documentElement.classList.remove('auth-pending');
  addAccessUi();
  applyRoleGuards();
  startGuardsObserver();

  const changed = readyUid !== user.uid || readyRole !== role;
  readyUid = user.uid;
  readyRole = role;

  if (changed) {
    document.dispatchEvent(new CustomEvent('moncon-auth-ready', {
      detail: { role, profile, user: { uid: user.uid, email: user.email } }
    }));
  }
}

function handleNoUser() {
  currentAuth = null;
  readyUid = null;
  readyRole = null;
  clearSessionCache();
  window.MonconAuth = buildApi();

  const message = pendingLoginMessage;
  pendingLoginMessage = '';

  if (isLoginPage()) {
    mountLoginGate(message);
    return;
  }

  try {
    const ret = window.location.pathname + window.location.search;
    if (ret && !/(?:^|\/)index\.html(?:$|\?)/.test(ret)) {
      sessionStorage.setItem('moncon_auth_next', ret);
    }
  } catch (e) {}

  const suffix = message ? `?auth_error=${encodeURIComponent(message)}` : '';
  window.location.replace(`./index.html${suffix}`);
}

function initAuth() {
  try { localStorage.removeItem('moncon_auth_v2'); } catch (e) {}

  // Con sesión validada previamente en esta pestaña, la página abre de inmediato
  // y la verificación con Firebase se hace en segundo plano.
  const cached = readSessionCache();
  if (cached) {
    activateSession({ uid: cached.uid, email: cached.email, displayName: cached.displayName }, cached.profile, cached.role);
  } else {
    mountCheckingGate();
  }

  setPersistence(auth, browserLocalPersistence).catch(err => {
    console.warn('No se pudo fijar la persistencia de sesión:', err);
  });

  onAuthStateChanged(auth, async (user) => {
    if (signupFlow) return;

    if (!user) {
      handleNoUser();
      return;
    }

    if (!navigator.onLine) {
      const offlineCache = readOfflineAuthCache(user.uid);
      if (offlineCache && offlineCache.profile && offlineCache.profile.activo === true) {
        activateSession(user, offlineCache.profile, offlineCache.role);
        if (!offlineRevalidateBound) {
          offlineRevalidateBound = true;
          window.addEventListener('online', () => {
            offlineRevalidateBound = false;
            if (auth.currentUser) loadAccess(auth.currentUser).catch(() => {});
          }, { once: true });
        }
        return;
      }
    }

    try {
      await loadAccess(user);
    } catch (err) {
      console.error('Error cargando perfil/rol:', err);
      const denied = /permission/i.test(String(err && err.message || ''));
      if (!denied) {
        const offlineCache = readOfflineAuthCache(user.uid);
        if (offlineCache && offlineCache.profile && offlineCache.profile.activo === true) {
          activateSession(user, offlineCache.profile, offlineCache.role);
          return;
        }
      }
      pendingLoginMessage = denied
        ? 'No se pudo leer tu perfil por permisos de Firebase. Contacta al administrador.'
        : 'No fue posible cargar tu perfil. Intenta nuevamente.';
      try { await signOut(auth); } catch (e) {}
    }
  });
}

// Compatibilidad con código previo que pudiera importar estas funciones.
export async function login(email, password) {
  await signInWithEmailAndPassword(auth, email, password);
  return true;
}

export function logout() {
  return signOut(auth);
}

export function isAuthenticated() {
  return !!currentAuth;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAuth);
} else {
  initAuth();
}
