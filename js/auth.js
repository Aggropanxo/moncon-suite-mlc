// ============================================================================
// LOGIN COMPARTIDO MONCON
// ----------------------------------------------------------------------------
// Una sola clave para todo el equipo. La clave NO se guarda en texto plano:
// se compara contra su hash SHA-256.
//
// Para cambiar la clave:
//   1. Genera el hash SHA-256 de la nueva clave.
//   2. Reemplaza el valor de PASSWORD_SHA256.
//
// Puedes generar el hash desde la consola del navegador (HTTPS o localhost):
//   crypto.subtle.digest('SHA-256', new TextEncoder().encode('NUEVA_CLAVE'))
//     .then(b => console.log([...new Uint8Array(b)]
//       .map(x => x.toString(16).padStart(2, '0')).join('')));
//
// IMPORTANTE: al ser un sitio estático, este login es una barrera de acceso
// visual. Para protección real de los datos usa Firebase Authentication y
// reglas de Realtime Database (ver README.md).
// ============================================================================

const AUTH_KEY = 'moncon_auth_v2';
const SESSION_MS = 12 * 60 * 60 * 1000; // 12 horas

// SHA-256 de la clave por defecto "Moncon2027"
const PASSWORD_SHA256 = 'e5590ac10aa3d1762f99b73cacfa9e100abc751c8352733b823752007d983e5e';

function isLoginPage() {
  return /(?:^|\/)index\.html$/.test(window.location.pathname) || /\/$/.test(window.location.pathname);
}

async function sha256Hex(text) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Este navegador requiere HTTPS o localhost para validar la clave.');
  }
  const data = new TextEncoder().encode(text);
  const digest = await window.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isAuthenticated() {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return false;
    const expiresAt = Number(raw);
    if (!expiresAt || Date.now() > expiresAt) {
      localStorage.removeItem(AUTH_KEY);
      return false;
    }
    return true;
  } catch (e) {
    return false;
  }
}

export async function login(password) {
  const hash = await sha256Hex(String(password || ''));
  if (hash !== PASSWORD_SHA256) return false;
  try {
    localStorage.setItem(AUTH_KEY, String(Date.now() + SESSION_MS));
  } catch (e) {
    // Si el navegador bloquea localStorage, la sesión no persiste.
  }
  return true;
}

export function logout() {
  try {
    localStorage.removeItem(AUTH_KEY);
  } catch (e) {}
  window.location.replace('./index.html');
}

function addLogoutButton() {
  if (document.getElementById('authLogout')) return;
  const btn = document.createElement('button');
  btn.id = 'authLogout';
  btn.type = 'button';
  btn.title = 'Cerrar sesión';
  btn.innerHTML = '<i class="fa-solid fa-right-from-bracket"></i><span>Salir</span>';
  btn.addEventListener('click', () => {
    if (confirm('¿Cerrar la sesión en este navegador?')) logout();
  });

  // En los módulos, integrar el botón en la barra superior para no tapar contenido.
  const backLink = document.querySelector('a[href="./index.html"]');
  if (backLink && backLink.parentElement && !isLoginPage()) {
    btn.className = 'inline-flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-rose-600 transition';
    backLink.parentElement.appendChild(btn);
    return;
  }

  btn.className = 'fixed bottom-4 right-4 z-[9998] px-3 py-2 rounded-lg bg-white/95 border border-slate-200 text-slate-500 hover:text-rose-600 hover:border-rose-300 text-xs font-semibold shadow-xl flex items-center gap-2 transition';
  document.body.appendChild(btn);
}

function gateMarkup() {
  return `
    <div class="relative min-h-screen w-full">
      <img src="./assets/login-industrial.jpg" alt="" aria-hidden="true"
        class="absolute inset-0 h-full w-full object-cover" />
      <div class="absolute inset-0 bg-[#071A33]/65 lg:bg-gradient-to-r lg:from-[#071A33]/92 lg:via-[#0B2545]/65 lg:to-[#0B2545]/10"></div>

      <div class="relative z-10 min-h-screen flex items-center justify-center px-4 py-8 sm:px-6 lg:px-10">
        <div class="w-full max-w-6xl grid lg:grid-cols-2 items-center gap-10 lg:gap-16">

          <!-- Presentación de marca -->
          <div class="hidden lg:block text-white">
            <div class="inline-flex items-center rounded-2xl bg-white px-5 py-4 shadow-2xl ring-1 ring-white/40">
              <img src="./assets/logo-cpf.png" alt="CPF Ingeniería Ltda" class="h-16 w-auto" />
            </div>
            <p class="mt-8 text-[11px] font-bold uppercase tracking-[0.22em] text-blue-300">Mina Los Colorados · CMP</p>
            <h2 class="mt-3 text-4xl xl:text-[2.75rem] font-extrabold tracking-tight leading-[1.1]">
              Monitoreo de condiciones,<br />en tiempo real.
            </h2>
            <p class="mt-4 max-w-md text-sm leading-relaxed text-blue-100/80">
              Suite operativa para el control de ciclos, la bitácora de hallazgos y el seguimiento predictivo de los activos de planta.
            </p>
            <div class="mt-8 flex flex-wrap gap-2.5 text-xs font-semibold text-blue-50">
              <span class="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 backdrop-blur-sm"><i class="fa-solid fa-wave-square text-sky-300"></i> Ciclos y frecuencias</span>
              <span class="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 backdrop-blur-sm"><i class="fa-solid fa-clipboard-check text-sky-300"></i> Hallazgos</span>
              <span class="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 backdrop-blur-sm"><i class="fa-solid fa-database text-sky-300"></i> Firebase v3</span>
            </div>
            <p class="mt-10 text-[11px] text-blue-200/60">© 2026 CPF Ingeniería Ltda · Equipo de Monitoreo de Condiciones</p>
          </div>

          <!-- Acceso -->
          <div class="w-full max-w-md mx-auto lg:ml-auto">
            <div class="lg:hidden flex justify-center mb-5">
              <div class="inline-flex items-center rounded-2xl bg-white px-5 py-3.5 shadow-2xl">
                <img src="./assets/logo-cpf.png" alt="CPF Ingeniería Ltda" class="h-12 w-auto" />
              </div>
            </div>

            <div class="rounded-2xl border border-slate-200 border-t-4 border-t-blue-600 bg-white p-6 sm:p-8 shadow-2xl space-y-5">
              <div class="flex items-center gap-3">
                <div class="w-11 h-11 shrink-0 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-700 text-lg">
                  <i class="fa-solid fa-lock"></i>
                </div>
                <div>
                  <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-700">Portal interno</p>
                  <h1 class="text-lg font-extrabold leading-tight text-slate-900">Acceso restringido</h1>
                </div>
              </div>

              <p class="text-xs leading-relaxed text-slate-500">Ingresa la clave compartida del equipo para entrar al portal MONCON.</p>

              <form id="authForm" class="space-y-4" autocomplete="off" novalidate>
                <div>
                  <label for="authPassword" class="block text-xs font-semibold text-slate-700 mb-1">Clave de acceso</label>
                  <div class="relative">
                    <input id="authPassword" type="password" required
                      class="w-full bg-white border border-slate-300 rounded-lg px-3 py-2.5 pr-10 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      placeholder="••••••••" />
                    <button type="button" id="authToggle" title="Mostrar u ocultar la clave"
                      class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 px-1">
                      <i class="fa-regular fa-eye"></i>
                    </button>
                  </div>
                </div>

                <p id="authError" class="hidden text-xs text-rose-600 font-semibold"></p>

                <button type="submit" id="authSubmit"
                  class="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold transition shadow-lg shadow-blue-600/20 disabled:opacity-60 disabled:cursor-wait">
                  Entrar
                </button>
              </form>

              <p class="border-t border-slate-200 pt-4 text-[10px] text-slate-400 text-center leading-relaxed">
                Acceso exclusivo para el equipo de Monitoreo de Condiciones.<br />
                Sesión válida por 12 horas en este navegador.
              </p>
            </div>

            <p class="mt-4 text-center lg:text-right text-[10px] text-blue-100/70">CPF Ingeniería Ltda · Mina Los Colorados</p>
          </div>
        </div>
      </div>
    </div>
  `;
}

function mountLoginGate() {
  if (document.getElementById('authGate')) return;

  const gate = document.createElement('div');
  gate.id = 'authGate';
  gate.className = 'fixed inset-0 z-[9999] overflow-y-auto bg-[#071A33]';
  gate.innerHTML = gateMarkup();
  document.body.appendChild(gate);

  document.documentElement.classList.remove('auth-pending');

  const form = document.getElementById('authForm');
  const input = document.getElementById('authPassword');
  const error = document.getElementById('authError');
  const submit = document.getElementById('authSubmit');
  const toggle = document.getElementById('authToggle');

  const showError = (msg) => {
    error.textContent = msg;
    error.classList.remove('hidden');
  };

  toggle.addEventListener('click', () => {
    const visible = input.type === 'text';
    input.type = visible ? 'password' : 'text';
    toggle.innerHTML = visible ? '<i class="fa-regular fa-eye"></i>' : '<i class="fa-regular fa-eye-slash"></i>';
    input.focus();
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error.classList.add('hidden');

    if (!input.value) {
      showError('Ingresa la clave de acceso.');
      input.focus();
      return;
    }

    submit.disabled = true;
    submit.textContent = 'Validando…';

    try {
      const ok = await login(input.value);
      if (!ok) {
        showError('Clave incorrecta. Intenta nuevamente.');
        input.value = '';
        input.focus();
        return;
      }
      gate.remove();
      document.documentElement.classList.remove('auth-pending');
      addLogoutButton();
    } catch (err) {
      showError(err.message || 'No fue posible validar la clave.');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Entrar';
    }
  });

  input.focus();
}

function initAuth() {
  if (isAuthenticated()) {
    document.documentElement.classList.remove('auth-pending');
    addLogoutButton();
    return;
  }

  if (isLoginPage()) {
    mountLoginGate();
    return;
  }

  // En páginas internas sin sesión, el guard del <head> ya redirige.
  // Este fallback cubre navegaciones directas.
  window.location.replace('./index.html');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAuth);
} else {
  initAuth();
}
