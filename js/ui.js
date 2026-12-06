// ============================================================================
// SISTEMA DE AVISOS MONCON (Corporate Light)
// ----------------------------------------------------------------------------
// - window.MonconUI.toast(mensaje, { type, title, duration })
//     type: 'success' | 'info' | 'warning' | 'error'
// - window.MonconUI.confirm({ title, message, confirmText, cancelText, tone })
//     Devuelve Promise<boolean>. tone: 'primary' | 'danger'.
// Reemplaza alert() y confirm() nativos y los showToast locales de cada módulo.
// ============================================================================

import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-06a';

const STYLE_ID = 'moncon-ui-style';
const TOAST_LIMIT = 4;
const THEME_KEY = 'moncon_theme';
const THEME_EVENT = 'moncon-theme-change';

const TONES = {
  success: {
    icon: 'fa-circle-check',
    accent: 'bg-emerald-500',
    tile: 'bg-emerald-50 text-emerald-600 border-emerald-200',
    title: 'Listo'
  },
  info: {
    icon: 'fa-circle-info',
    accent: 'bg-blue-600',
    tile: 'bg-blue-50 text-blue-700 border-blue-200',
    title: 'Información'
  },
  warning: {
    icon: 'fa-triangle-exclamation',
    accent: 'bg-amber-500',
    tile: 'bg-amber-50 text-amber-700 border-amber-200',
    title: 'Atención'
  },
  error: {
    icon: 'fa-circle-exclamation',
    accent: 'bg-rose-500',
    tile: 'bg-rose-50 text-rose-600 border-rose-200',
    title: 'Error'
  }
};

const DURATIONS = { success: 3600, info: 4200, warning: 6000, error: 7000 };

function injectStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    @keyframes ui-toast-in { from { opacity: 0; transform: translateX(16px) scale(0.98); } to { opacity: 1; transform: none; } }
    @keyframes ui-toast-out { to { opacity: 0; transform: translateX(16px) scale(0.98); } }
    @keyframes ui-fade-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes ui-fade-out { to { opacity: 0; } }
    @keyframes ui-pop-in { from { opacity: 0; transform: translateY(10px) scale(0.97); } to { opacity: 1; transform: none; } }
    @keyframes ui-pop-out { to { opacity: 0; transform: translateY(6px) scale(0.98); } }
    @keyframes ui-progress { from { transform: scaleX(1); } to { transform: scaleX(0); } }
    @keyframes ui-shake { 0%, 100% { transform: none; } 25% { transform: translateX(-4px); } 75% { transform: translateX(4px); } }
    .ui-toast-in { animation: ui-toast-in 0.28s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
    .ui-toast-out { animation: ui-toast-out 0.2s ease-in both; }
    .ui-fade-in { animation: ui-fade-in 0.18s ease-out both; }
    .ui-fade-out { animation: ui-fade-out 0.16s ease-in both; }
    .ui-pop-in { animation: ui-pop-in 0.24s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
    .ui-pop-out { animation: ui-pop-out 0.16s ease-in both; }
    .ui-progress { transform-origin: left center; animation: ui-progress linear both; }
    .ui-shake { animation: ui-shake 0.32s ease-in-out; }
    @media (prefers-reduced-motion: reduce) {
      .ui-toast-in, .ui-toast-out, .ui-fade-in, .ui-fade-out, .ui-pop-in, .ui-pop-out, .ui-shake { animation-duration: 1ms; }
      .ui-progress { animation: none; }
    }

    /* Restricción infalible para logos de cabecera */
    header img, .glass-header img, img[src*="logo-cpf"] { max-height: 44px !important; width: auto !important; object-fit: contain !important; }
    .moncon-topnav { display: flex !important; flex-wrap: wrap !important; align-items: center !important; justify-content: space-between !important; gap: 0.5rem 1rem !important; width: 100% !important; order: -1 !important; padding-bottom: 0.6rem !important; margin-bottom: 0.35rem !important; border-bottom: 1px solid rgba(255, 255, 255, 0.12) !important; }
    .moncon-nav-brand { display: flex !important; align-items: center !important; gap: 0.6rem !important; min-width: 0 !important; margin-right: auto !important; }
    .moncon-nav-brand img { max-height: 28px !important; height: 28px !important; width: auto !important; flex: 0 0 auto !important; object-fit: contain !important; padding: 0.15rem !important; border-radius: 0.375rem !important; background: #FFFFFF !important; }
    .moncon-nav-brand span { color: #F8FAFC !important; font-size: 0.8125rem !important; font-weight: 800 !important; letter-spacing: 0.04em !important; white-space: nowrap !important; }
    .moncon-nav-brand small { color: #94A3B8 !important; font-size: 0.6875rem !important; white-space: nowrap !important; }
    .moncon-nav-controls { display: flex !important; flex-wrap: wrap !important; align-items: center !important; gap: 0.5rem 0.75rem !important; }
    .moncon-nav-links { display: flex !important; flex-wrap: wrap !important; align-items: center !important; gap: 0.35rem !important; }
    .moncon-nav-link { display: inline-flex !important; align-items: center !important; gap: 0.4rem !important; padding: 0.3rem 0.65rem !important; border: 1px solid rgba(255, 255, 255, 0.15) !important; border-radius: 0.5rem !important; color: #F8FAFC !important; background: rgba(255, 255, 255, 0.08) !important; font-size: 0.72rem !important; font-weight: 600 !important; text-decoration: none !important; transition: all 0.15s ease !important; }
    .moncon-nav-link i { color: #7DD3FC !important; font-size: 0.75rem !important; }
    .moncon-nav-link:hover { color: #FFFFFF !important; background: rgba(255, 255, 255, 0.18) !important; border-color: rgba(255, 255, 255, 0.35) !important; }
    .moncon-nav-link.is-active { color: #FFFFFF !important; background: #0284C7 !important; border-color: #38BDF8 !important; font-weight: 700 !important; box-shadow: 0 0 14px rgba(2, 132, 199, 0.45) !important; }
    .moncon-nav-link.is-active i { color: #FFFFFF !important; }
    .moncon-nav-actions, #themeToggleSlot { display: flex !important; align-items: center !important; gap: 0.35rem !important; }
    #themeToggle { display: inline-flex !important; align-items: center !important; gap: 0.4rem !important; padding: 0.3rem 0.75rem !important; border-radius: 9999px !important; border: 1px solid rgba(255, 255, 255, 0.18) !important; background: rgba(255, 255, 255, 0.10) !important; color: #F8FAFC !important; font-size: 0.6875rem !important; font-weight: 600 !important; cursor: pointer !important; transition: all 0.15s ease !important; white-space: nowrap !important; }
    #themeToggle:hover { background: rgba(255, 255, 255, 0.20) !important; border-color: rgba(255, 255, 255, 0.35) !important; color: #FFFFFF !important; }
  `;
  document.head.appendChild(style);
}

function toastStack() {
  let stack = document.getElementById('monconToasts');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'monconToasts';
    stack.setAttribute('aria-live', 'polite');
    stack.className = 'fixed bottom-5 right-5 z-[10000] flex flex-col-reverse gap-2.5 w-[min(380px,calc(100vw-2.5rem))] pointer-events-none';
    document.body.appendChild(stack);
  }
  return stack;
}

function dismissToast(el) {
  if (!el || el.dataset.closing) return;
  el.dataset.closing = '1';
  el.classList.remove('ui-toast-in');
  el.classList.add('ui-toast-out');
  setTimeout(() => el.remove(), 200);
}

function toast(message, options = {}) {
  injectStyles();
  const type = TONES[options.type] ? options.type : 'info';
  const tone = TONES[type];
  const duration = Number(options.duration) || DURATIONS[type];
  const stack = toastStack();

  const live = stack.querySelectorAll('[data-ui-toast]:not([data-closing])');
  if (live.length >= TOAST_LIMIT) dismissToast(live[0]);

  const el = document.createElement('div');
  el.dataset.uiToast = '1';
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.className = 'pointer-events-auto relative overflow-hidden rounded-xl bg-white border border-slate-200 shadow-[0_18px_40px_-18px_rgba(15,23,42,0.35)] pl-4 pr-3 py-3 flex items-start gap-3 ui-toast-in';

  const bar = document.createElement('span');
  bar.className = `absolute left-0 top-0 bottom-0 w-1 ${tone.accent}`;

  const iconWrap = document.createElement('span');
  iconWrap.className = `mt-0.5 w-8 h-8 shrink-0 rounded-lg border flex items-center justify-center text-xs ${tone.tile}`;
  iconWrap.innerHTML = `<i class="fa-solid ${tone.icon}"></i>`;

  const body = document.createElement('div');
  body.className = 'min-w-0 flex-1';
  const title = document.createElement('p');
  title.className = 'text-[11px] font-extrabold uppercase tracking-wider text-slate-500';
  title.textContent = options.title || tone.title;
  const text = document.createElement('p');
  text.className = 'text-xs font-semibold text-slate-800 leading-relaxed whitespace-pre-line break-words mt-0.5';
  text.textContent = String(message == null ? '' : message);
  body.append(title, text);

  const close = document.createElement('button');
  close.type = 'button';
  close.setAttribute('aria-label', 'Cerrar aviso');
  close.className = 'shrink-0 -mt-0.5 w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition flex items-center justify-center';
  close.innerHTML = '<i class="fa-solid fa-xmark text-[10px]"></i>';
  close.addEventListener('click', () => dismissToast(el));

  const progress = document.createElement('span');
  progress.className = `absolute left-0 right-0 bottom-0 h-0.5 ${tone.accent} opacity-60 ui-progress`;
  progress.style.animationDuration = `${duration}ms`;

  el.append(bar, iconWrap, body, close, progress);
  el.addEventListener('mouseenter', () => { progress.style.animationPlayState = 'paused'; });
  el.addEventListener('mouseleave', () => { progress.style.animationPlayState = 'running'; });
  progress.addEventListener('animationend', () => dismissToast(el));

  stack.appendChild(el);
  return el;
}

let openDialog = null;

function confirmDialog(options = {}) {
  injectStyles();
  if (openDialog) openDialog.resolve(false);

  const danger = options.tone === 'danger';
  const accent = danger ? 'border-t-rose-500' : 'border-t-blue-600';
  const iconTile = danger
    ? 'bg-rose-50 text-rose-600 border-rose-200'
    : 'bg-blue-50 text-blue-700 border-blue-200';
  const icon = options.icon || (danger ? 'fa-trash-can' : 'fa-circle-question');
  const confirmClass = danger
    ? 'bg-rose-600 hover:bg-rose-500 shadow-rose-600/20'
    : 'bg-blue-600 hover:bg-blue-500 shadow-blue-600/20';

  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'fixed inset-0 z-[10001] bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 ui-fade-in';
    overlay.innerHTML = `
      <div role="dialog" aria-modal="true" aria-labelledby="uiDialogTitle" class="w-full max-w-md rounded-2xl bg-white border border-slate-200 border-t-4 ${accent} shadow-[0_30px_80px_-20px_rgba(2,6,23,0.55)] p-6 ui-pop-in">
        <div class="flex items-start gap-3.5">
          <div class="w-11 h-11 shrink-0 rounded-xl border flex items-center justify-center text-lg ${iconTile}">
            <i class="fa-solid ${icon}"></i>
          </div>
          <div class="min-w-0">
            <p class="text-[10px] font-bold uppercase tracking-[0.18em] ${danger ? 'text-rose-600' : 'text-blue-700'}">Confirmación</p>
            <h2 id="uiDialogTitle" class="text-base font-extrabold text-slate-900 leading-tight mt-0.5"></h2>
            <p class="text-xs text-slate-600 leading-relaxed mt-2 whitespace-pre-line" data-ui-message></p>
          </div>
        </div>
        <div class="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button type="button" data-ui-cancel class="px-4 py-2.5 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 transition">
            ${escapeText(options.cancelText || 'Cancelar')}
          </button>
          <button type="button" data-ui-confirm class="px-4 py-2.5 rounded-lg text-xs font-bold text-white shadow-lg transition ${confirmClass}">
            <i class="fa-solid ${danger ? 'fa-trash-can' : 'fa-check'} mr-1"></i>${escapeText(options.confirmText || 'Confirmar')}
          </button>
        </div>
      </div>
    `;

    overlay.querySelector('#uiDialogTitle').textContent = options.title || '¿Confirmar acción?';
    overlay.querySelector('[data-ui-message]').textContent = options.message || '';

    const dialogBox = overlay.firstElementChild;
    const cancelBtn = overlay.querySelector('[data-ui-cancel]');
    const confirmBtn = overlay.querySelector('[data-ui-confirm]');

    const finish = (result) => {
      if (!openDialog || openDialog.overlay !== overlay) return;
      openDialog = null;
      document.removeEventListener('keydown', onKey, true);
      dialogBox.classList.remove('ui-pop-in');
      dialogBox.classList.add('ui-pop-out');
      overlay.classList.remove('ui-fade-in');
      overlay.classList.add('ui-fade-out');
      setTimeout(() => overlay.remove(), 160);
      resolve(result);
    };

    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
      if (event.key === 'Enter' && document.activeElement === confirmBtn) { event.preventDefault(); finish(true); }
      if (event.key === 'Tab') {
        const focusables = [cancelBtn, confirmBtn];
        const idx = focusables.indexOf(document.activeElement);
        event.preventDefault();
        focusables[(idx + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length].focus();
      }
    };

    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) {
        dialogBox.classList.add('ui-shake');
        setTimeout(() => dialogBox.classList.remove('ui-shake'), 340);
      }
    });
    cancelBtn.addEventListener('click', () => finish(false));
    confirmBtn.addEventListener('click', () => finish(true));
    document.addEventListener('keydown', onKey, true);

    document.body.appendChild(overlay);
    openDialog = { overlay, resolve: finish };
    (danger ? cancelBtn : confirmBtn).focus();
  });
}

function escapeText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================================
// CABECERA Y NAVEGACIÓN ÚNICAS
// ----------------------------------------------------------------------------
// - La barra se genera desde CONFIG_PLANTA.navegacion y CONFIG_PLANTA.identidad.
// - Se inserta DENTRO del <header> ya existente, sin reemplazar los controles
//   de cada módulo: botones, IDs y data-roles de las páginas se conservan.
// - js/auth.js sigue aplicando data-roles cuando dispara moncon-auth-ready.
// ============================================================================

const NAV_ID = 'monconTopNav';

function pageFileName() {
  const path = (location.pathname || '').trim().replace(/\/+$/, '');
  const file = path.split('/').filter(Boolean).pop() || 'index.html';
  return file.toLowerCase();
}

function linkFileName(href) {
  try {
    const url = new URL(href, location.href);
    const file = url.pathname.split('/').filter(Boolean).pop() || 'index.html';
    return file.toLowerCase();
  } catch (e) {
    const clean = String(href || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
    const file = clean.split('/').filter(Boolean).pop() || 'index.html';
    return file.toLowerCase();
  }
}

function markActiveNav() {
  const current = pageFileName();
  const links = document.querySelectorAll(`#${NAV_ID} [data-nav]`);
  links.forEach((link) => {
    const target = linkFileName(link.getAttribute('href'));
    const active = target === current;
    link.classList.toggle('is-active', active);
    if (active) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

function buildNav() {
  const identidad = CONFIG_PLANTA.identidad;
  const nav = document.createElement('nav');
  nav.id = NAV_ID;
  nav.className = 'moncon-topnav';
  nav.setAttribute('aria-label', `${identidad.planta} · Navegación`);

  // Identidad corporativa uniforme con tamaño de logo protegido
  const brand = document.createElement('div');
  brand.className = 'moncon-nav-brand';
  const logo = document.createElement('img');
  logo.src = identidad.logo;
  logo.alt = identidad.organizacion;
  logo.style.cssText = 'max-height: 28px !important; height: 28px !important; width: auto !important; object-fit: contain !important; flex-shrink: 0 !important;';
  const name = document.createElement('span');
  name.textContent = identidad.planta;
  const sub = document.createElement('small');
  sub.textContent = identidad.subtitulo;
  brand.append(logo, name, sub);

  // Fila de controles alineados: enlaces de navegación + botón de tema juntos
  const controls = document.createElement('div');
  controls.className = 'moncon-nav-controls';

  const links = document.createElement('div');
  links.className = 'moncon-nav-links';
  CONFIG_PLANTA.navegacion.forEach((item) => {
    const link = document.createElement('a');
    link.href = item.href;
    link.dataset.nav = item.id;
    link.className = 'moncon-nav-link';
    link.innerHTML = `<i class="fa-solid ${item.icono}" aria-hidden="true"></i><span>${escapeText(item.etiqueta)}</span>`;
    if (Array.isArray(item.roles) && item.roles.length) {
      link.setAttribute('data-roles', item.roles.join(','));
    }
    links.appendChild(link);
  });

  const actions = document.createElement('div');
  actions.className = 'moncon-nav-actions';
  const slot = document.createElement('div');
  slot.id = 'themeToggleSlot';
  slot.className = 'flex items-center gap-1.5';
  actions.appendChild(slot);

  controls.append(links, actions);
  nav.append(brand, controls);
  return nav;
}

function renderShell() {
  if (document.getElementById(NAV_ID)) {
    markActiveNav();
    mountThemeToggle();
    return;
  }

  let header = document.querySelector('header.glass-header') || document.querySelector('header');
  if (!header) {
    header = document.createElement('header');
    header.className = 'glass-header sticky top-0 z-30 px-4 lg:px-8 py-3.5 mt-2';
    document.body.insertBefore(header, document.body.firstChild);
  }
  header.classList.add('moncon-header-unified');

  const inner = header.querySelector(':scope > div') || header;

  // Limpiar cualquier slot secundario de tema previo para evitar IDs duplicados
  inner.querySelectorAll('#themeToggleSlot').forEach((el) => el.remove());

  inner.insertBefore(buildNav(), inner.firstChild);
  mountThemeToggle();
  markActiveNav();

  // La sesión puede resolverse después: reevalúa permisos y enlace activo.
  document.addEventListener('moncon-auth-ready', () => {
    markActiveNav();
    updateThemeToggle();
  });
}

// ============================================================================
// TEMA DUAL (Terreno / Sala de Control)
// ----------------------------------------------------------------------------
// - data-theme se aplica en <html> y la elección se guarda en
//   localStorage.moncon_theme.
// - Este módulo se carga en todas las páginas, así que la preferencia se
//   restaura automáticamente al abrir cualquiera de ellas.
// - API pública: MonconUI.getTheme() / setTheme(tema) / toggleTheme().
// ============================================================================

function readTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
  return saved === 'dark' || saved === 'light' ? saved : 'light';
}

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function updateThemeToggle() {
  const btns = document.querySelectorAll('#themeToggle, [data-theme-toggle]');
  if (!btns.length) return;
  const dark = currentTheme() === 'dark';
  const label = dark ? 'Modo Terreno' : 'Modo Sala';
  const title = dark ? 'Alternar a Modo Terreno (Claro)' : 'Alternar a Modo Sala (Oscuro)';

  btns.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(dark));
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.innerHTML = dark
      ? '<i class="fa-solid fa-sun text-amber-300" aria-hidden="true"></i><span>Modo Terreno</span>'
      : '<i class="fa-solid fa-moon text-sky-200" aria-hidden="true"></i><span>Modo Sala</span>';
  });
}

function applyTheme(theme) {
  const value = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', value);
  updateThemeToggle();
  document.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { theme: value } }));
}

function setTheme(theme) {
  const value = theme === 'dark' ? 'dark' : 'light';
  try { localStorage.setItem(THEME_KEY, value); } catch (e) {}
  if (currentTheme() !== value) applyTheme(value);
  else updateThemeToggle();
  return value;
}

function toggleTheme() {
  return setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

function mountThemeToggle() {
  if (document.getElementById('themeToggle')) {
    updateThemeToggle();
    return;
  }
  const slot = document.getElementById('themeToggleSlot');
  if (!slot) return;

  const btn = document.createElement('button');
  btn.id = 'themeToggle';
  btn.type = 'button';
  btn.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-semibold text-blue-100 transition shadow-sm cursor-pointer select-none';
  btn.addEventListener('click', () => { toggleTheme(); });
  slot.appendChild(btn);
  updateThemeToggle();
}

// Arranque seguro: aplica tema temprano y monta la cabecera cuando el DOM esté listo
applyTheme(readTheme());

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    renderShell();
  });
} else {
  renderShell();
}

window.MonconUI = {
  toast,
  confirm: confirmDialog,
  getTheme: currentTheme,
  setTheme,
  toggleTheme,
  renderShell,
  markActiveNav,
  navegacion: CONFIG_PLANTA.navegacion
};
