// ============================================================================
// SISTEMA DE AVISOS MONCON (Corporate Light)
// ----------------------------------------------------------------------------
// - window.MonconUI.toast(mensaje, { type, title, duration })
//     type: 'success' | 'info' | 'warning' | 'error'
// - window.MonconUI.confirm({ title, message, confirmText, cancelText, tone })
//     Devuelve Promise<boolean>. tone: 'primary' | 'danger'.
// Reemplaza alert() y confirm() nativos y los showToast locales de cada módulo.
// ============================================================================

import { CONFIG_PLANTA } from './config-planta.js?v=2026-12-09l';
import { auth, db, ref, onValue, set, update, remove, onDisconnect } from './firebase-config.js';
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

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

    /* Avisos (toast) y confirmación en Modo Sala de Control: siguen los tokens del tema.
       Solo aplican con data-theme="dark"; el Modo Terreno conserva su estilo original. */
    html[data-theme="dark"] [data-ui-toast] { background-color: var(--mp-surface); border-color: var(--mp-border); box-shadow: 0 18px 40px -18px rgba(0, 0, 0, 0.65); }
    html[data-theme="dark"] [data-ui-toast] p { color: var(--mp-text); }
    html[data-theme="dark"] [data-ui-toast] p.uppercase { color: var(--mp-text-muted); }
    html[data-theme="dark"] [data-ui-toast] > button { color: var(--mp-text-muted); }
    html[data-theme="dark"] [data-ui-toast] > button:hover { color: var(--mp-text); background-color: var(--mp-surface-2); }
    html[data-theme="dark"] [data-ui-toast-tone="success"] .bg-emerald-500 { background-color: var(--status-ok); }
    html[data-theme="dark"] [data-ui-toast-tone="info"] .bg-blue-600 { background-color: var(--status-info); }
    html[data-theme="dark"] [data-ui-toast-tone="warning"] .bg-amber-500 { background-color: var(--status-warn); }
    html[data-theme="dark"] [data-ui-toast-tone="error"] .bg-rose-500 { background-color: var(--status-crit); }
    html[data-theme="dark"] [data-ui-toast-tone="success"] .bg-emerald-50 { background-color: var(--status-ok-bg); border-color: var(--status-ok-border); }
    html[data-theme="dark"] [data-ui-toast-tone="success"] .text-emerald-600 { color: var(--status-ok); }
    html[data-theme="dark"] [data-ui-toast-tone="info"] .bg-blue-50 { background-color: var(--status-info-bg); border-color: var(--status-info-border); }
    html[data-theme="dark"] [data-ui-toast-tone="info"] .text-blue-700 { color: var(--status-info); }
    html[data-theme="dark"] [data-ui-toast-tone="warning"] .bg-amber-50 { background-color: var(--status-warn-bg); border-color: var(--status-warn-border); }
    html[data-theme="dark"] [data-ui-toast-tone="warning"] .text-amber-700 { color: var(--status-warn); }
    html[data-theme="dark"] [data-ui-toast-tone="error"] .bg-rose-50 { background-color: var(--status-crit-bg); border-color: var(--status-crit-border); }
    html[data-theme="dark"] [data-ui-toast-tone="error"] .text-rose-600 { color: var(--status-crit); }
    html[data-theme="dark"] [data-ui-dialog] { background-color: var(--mp-surface); border-color: var(--mp-border); box-shadow: 0 30px 80px -20px rgba(0, 0, 0, 0.85); }
    html[data-theme="dark"] [data-ui-dialog] h2 { color: var(--mp-text); }
    html[data-theme="dark"] [data-ui-dialog] [data-ui-message] { color: var(--mp-text-muted); }
    html[data-theme="dark"] [data-ui-dialog] [data-ui-cancel] { background-color: var(--mp-surface); border-color: var(--mp-border); color: var(--mp-text-muted); }
    html[data-theme="dark"] [data-ui-dialog] [data-ui-cancel]:hover { background-color: var(--mp-surface-2); color: var(--mp-text); }
    html[data-theme="dark"] [data-ui-dialog] .border-t-blue-600 { border-top-color: var(--status-info); }
    html[data-theme="dark"] [data-ui-dialog] .border-t-rose-500 { border-top-color: var(--status-crit); }
    html[data-theme="dark"] [data-ui-dialog] .text-blue-700 { color: var(--status-info); }
    html[data-theme="dark"] [data-ui-dialog] .text-rose-600 { color: var(--status-crit); }
    html[data-theme="dark"] [data-ui-dialog] .bg-blue-50 { background-color: var(--status-info-bg); border-color: var(--status-info-border); }
    html[data-theme="dark"] [data-ui-dialog] .bg-rose-50 { background-color: var(--status-crit-bg); border-color: var(--status-crit-border); }
    html[data-theme="dark"] [data-ui-dialog] [data-ui-confirm].bg-blue-600,
    html[data-theme="dark"] [data-ui-dialog] [data-ui-confirm].bg-blue-600:hover { background-color: var(--status-info); color: #FFFFFF; }
    html[data-theme="dark"] [data-ui-dialog] [data-ui-confirm].bg-rose-600,
    html[data-theme="dark"] [data-ui-dialog] [data-ui-confirm].bg-rose-600:hover { background-color: var(--status-crit); color: #FFFFFF; }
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
  el.dataset.uiToastTone = type;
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
    overlay.dataset.uiDialog = '1';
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
  const presenceSlot = document.createElement('div');
  presenceSlot.id = 'monconPresenceSlot';
  presenceSlot.className = 'moncon-presence-slot';
  const slot = document.createElement('div');
  slot.id = 'themeToggleSlot';
  slot.className = 'flex items-center gap-1.5';
  actions.append(presenceSlot, slot);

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

  // Eliminar cualquier logo corporativo duplicado heredado en el banner interno del módulo
  inner.querySelectorAll('img[src*="logo-cpf"]').forEach((img) => {
    if (img.closest(`#${NAV_ID}`)) return;
    const box = img.parentElement;
    if (box && box !== inner && box.children.length === 1) box.remove();
    else img.remove();
  });

  // Limpiar cualquier slot secundario de tema previo para evitar IDs duplicados
  inner.querySelectorAll('#themeToggleSlot').forEach((el) => el.remove());

  inner.insertBefore(buildNav(), inner.firstChild);
  mountThemeToggle();
  markActiveNav();
  renderPresenceUI();

  // La sesión puede resolverse después: reevalúa permisos, enlace activo y presencia.
  document.addEventListener('moncon-auth-ready', () => {
    markActiveNav();
    updateThemeToggle();
    tryStartPresence();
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

// ============================================================================
// PRESENCIA MULTIUSUARIO EN TIEMPO REAL (estilo OneDrive / Google Docs)
// ----------------------------------------------------------------------------
// - Registra la sesión activa en Firebase RTDB (moncon_presencia_v1/{uid}/{tab})
//   usando onDisconnect().remove() + latido cada 25s + expiración a los 60s.
// - Muestra avatares compactos en vivo en la barra superior con tooltip:
//   "Nombre (Rol) — Viendo: [Nombre del Módulo]".
// - Muestra un banner ámbar debajo de la cabecera cuando otro usuario distinto
//   está trabajando simultáneamente en el mismo módulo.
// - Expone MonconUI.marcarEdicion(idRegistro) para advertir colisiones de
//   edición individual entre usuarios.
// ============================================================================

const PRESENCE_NODE = (CONFIG_PLANTA.firebase && CONFIG_PLANTA.firebase.colecciones && CONFIG_PLANTA.firebase.colecciones.presencia) || 'moncon_presencia_v1';
const HEARTBEAT_MS = 25000;
const INACTIVE_MS = 60000;
const SWEEP_MS = 15000;
const TAB_STORAGE_KEY = 'moncon_presence_tab_v1';

const AVATAR_PALETTE = [
  '#0284C7', '#059669', '#7C3AED', '#DB2777',
  '#EA580C', '#0D9488', '#4F46E5', '#B45309'
];

const ROLE_NAMES = {
  administrador: 'Administrador',
  analista: 'Analista',
  usuario: 'Usuario'
};

const MODULE_FRIENDLY_NAMES = {
  'index.html': 'Portal Principal',
  'ciclos.html': 'Control de Ciclos',
  'hallazgos.html': 'Hallazgos y Seguimiento',
  'ruf-rul.html': 'RUF / RUL Predictivo',
  'sensores-dynamox.html': 'Sensores Dynamox',
  'control-sap.html': 'Control Gestión SAP',
  'informes-om.html': 'Informes OM',
  'espectros-ia.html': 'Diagnóstico Espectral IA',
  'mapa-planta.html': 'Mapa de Planta',
  'biblioteca.html': 'Biblioteca Técnica',
  'usuarios.html': 'Usuarios y Roles'
};

let presenceFirebaseUser = null;
let presenceActiveUid = null;
let presenceSessionRef = null;
let presenceUnsubTree = null;
let presenceUnsubConn = null;
let heartbeatTimer = null;
let sweepTimer = null;
let rawPresenceTree = {};
let currentEditingRecord = null;
const remoteClockTracker = new Map();
const notifiedEditCollisions = new Set();

function getTabId() {
  try {
    let id = sessionStorage.getItem(TAB_STORAGE_KEY);
    if (!id) {
      id = 't' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
      sessionStorage.setItem(TAB_STORAGE_KEY, id);
    }
    return id;
  } catch (e) {
    return 't_default';
  }
}

const CURRENT_TAB_ID = getTabId();

function resolveCurrentModuleInfo() {
  const archivo = pageFileName();
  if (MODULE_FRIENDLY_NAMES[archivo]) {
    return { archivo, nombre: MODULE_FRIENDLY_NAMES[archivo] };
  }
  const navMatch = (CONFIG_PLANTA.navegacion || []).find((item) => linkFileName(item.href) === archivo);
  if (navMatch && navMatch.etiqueta) {
    return { archivo, nombre: navMatch.etiqueta };
  }
  const h1 = document.querySelector('header h1, main h1');
  if (h1 && h1.textContent.trim()) {
    return { archivo, nombre: h1.textContent.trim() };
  }
  const docTitle = (document.title || '').split('|')[0].trim();
  return { archivo, nombre: docTitle || archivo };
}

function formatRoleName(role) {
  const key = String(role || '').toLowerCase();
  return ROLE_NAMES[key] || (role ? String(role) : 'Usuario');
}

function getInitials(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'US';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function colorForUid(uid) {
  const str = String(uid || '');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function buildPresencePayload() {
  const session = window.MonconAuth;
  const uid = presenceFirebaseUser ? presenceFirebaseUser.uid : '';
  if (!uid || !session || !session.user || session.user.uid !== uid) return null;

  const profile = session.profile || {};
  const emailFallback = (presenceFirebaseUser.email || '').split('@')[0];
  const nombre = String(profile.nombre || presenceFirebaseUser.displayName || emailFallback || 'Usuario').trim();
  const rol = String(session.role || 'usuario').toLowerCase();
  const mod = resolveCurrentModuleInfo();

  return {
    uid,
    nombre,
    rol,
    moduloActual: mod.nombre,
    moduloArchivo: mod.archivo,
    editandoRegistro: currentEditingRecord || null,
    timestamp: Date.now()
  };
}

async function publishPresence() {
  if (!presenceSessionRef) return;
  const payload = buildPresencePayload();
  if (!payload) return;
  try {
    await set(presenceSessionRef, payload);
  } catch (err) {
    // Silencioso si las reglas de presencia aún no se han publicado en consola
    console.warn('Presencia no sincronizada:', err && err.message ? err.message : err);
  }
}

function cleanupPresence() {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = null; }
  if (typeof presenceUnsubTree === 'function') { presenceUnsubTree(); presenceUnsubTree = null; }
  if (typeof presenceUnsubConn === 'function') { presenceUnsubConn(); presenceUnsubConn = null; }
  document.removeEventListener('visibilitychange', onPresenceVisibilityChange);

  if (presenceSessionRef) {
    try { remove(presenceSessionRef); } catch (e) {}
    presenceSessionRef = null;
  }
  presenceActiveUid = null;
  rawPresenceTree = {};
  remoteClockTracker.clear();
  notifiedEditCollisions.clear();
  renderPresenceUI();
}

function tryStartPresence() {
  if (!presenceFirebaseUser) return;
  const session = window.MonconAuth;
  if (!session || !session.user || session.user.uid !== presenceFirebaseUser.uid) return;

  if (presenceActiveUid === presenceFirebaseUser.uid && presenceSessionRef) {
    publishPresence();
    return;
  }

  cleanupPresence();
  presenceActiveUid = presenceFirebaseUser.uid;
  presenceSessionRef = ref(db, `${PRESENCE_NODE}/${presenceActiveUid}/${CURRENT_TAB_ID}`);

  // Configurar onDisconnect en cada reconexión al socket de Firebase RTDB
  const connectedRef = ref(db, '.info/connected');
  presenceUnsubConn = onValue(connectedRef, (snap) => {
    if (snap.val() === true && presenceSessionRef) {
      try {
        onDisconnect(presenceSessionRef).remove().catch(() => {});
      } catch (e) {}
      publishPresence();
    }
  });

  // Escuchar árbol global de presencia en tiempo real
  const rootPresenceRef = ref(db, PRESENCE_NODE);
  presenceUnsubTree = onValue(rootPresenceRef, (snap) => {
    rawPresenceTree = snap.val() || {};
    syncRemoteClockTracker(rawPresenceTree);
    renderPresenceUI();
    checkIncomingEditCollisions();
  }, (err) => {
    console.warn('Lectura de presencia no disponible:', err && err.message ? err.message : err);
  });

  // Latido cada 25 segundos + barrido de inactivos (> 60s), pausado si la pestaña está oculta
  heartbeatTimer = setInterval(() => {
    if (document.visibilityState === 'hidden') return;
    publishPresence();
  }, HEARTBEAT_MS);

  sweepTimer = setInterval(() => {
    if (document.visibilityState === 'hidden') return;
    renderPresenceUI();
  }, SWEEP_MS);

  document.addEventListener('visibilitychange', onPresenceVisibilityChange);
}

function onPresenceVisibilityChange() {
  if (document.visibilityState === 'visible') {
    publishPresence();
    renderPresenceUI();
  }
}

function syncRemoteClockTracker(tree) {
  const now = Date.now();
  const seenKeys = new Set();

  Object.entries(tree || {}).forEach(([uid, tabs]) => {
    if (!tabs || typeof tabs !== 'object') return;
    Object.entries(tabs).forEach(([tabId, entry]) => {
      if (!entry || typeof entry !== 'object') return;
      const trackKey = `${uid}/${tabId}`;
      seenKeys.add(trackKey);
      const remoteTs = Number(entry.timestamp || 0);
      const prev = remoteClockTracker.get(trackKey);

      if (!prev) {
        // Primera lectura: tolera pequeños desfases de reloj entre PCs de faena
        const diff = now - remoteTs;
        let lastLocalActivity = now;
        if (diff > INACTIVE_MS) {
          lastLocalActivity = now - diff;
        } else if (diff > 0) {
          lastLocalActivity = now - diff;
        }
        remoteClockTracker.set(trackKey, { remoteTs, lastLocalActivity });
      } else if (remoteTs !== prev.remoteTs) {
        // El timestamp remoto cambió -> latido vivo confirmado ahora mismo
        remoteClockTracker.set(trackKey, { remoteTs, lastLocalActivity: now });
      }
    });
  });

  for (const key of Array.from(remoteClockTracker.keys())) {
    if (!seenKeys.has(key)) remoteClockTracker.delete(key);
  }
}

function getActiveSessions() {
  const now = Date.now();
  const list = [];

  Object.entries(rawPresenceTree || {}).forEach(([uid, tabs]) => {
    if (!tabs || typeof tabs !== 'object') return;
    Object.entries(tabs).forEach(([tabId, entry]) => {
      if (!entry || typeof entry !== 'object') return;
      const isSelfTab = uid === presenceActiveUid && tabId === CURRENT_TAB_ID;
      const tracker = remoteClockTracker.get(`${uid}/${tabId}`);
      const age = tracker ? (now - tracker.lastLocalActivity) : (now - Number(entry.timestamp || 0));

      if (!isSelfTab && age > INACTIVE_MS) return;

      list.push({
        uid: String(entry.uid || uid),
        tabId,
        nombre: String(entry.nombre || 'Usuario').trim(),
        rol: String(entry.rol || 'usuario').toLowerCase(),
        moduloActual: String(entry.moduloActual || 'Suite MONCON').trim(),
        moduloArchivo: String(entry.moduloArchivo || '').toLowerCase(),
        editandoRegistro: entry.editandoRegistro ? String(entry.editandoRegistro).trim() : null,
        timestamp: Number(entry.timestamp || now)
      });
    });
  });

  return list;
}

function aggregateUsersForHeader(activeSessions) {
  const currentMod = resolveCurrentModuleInfo().archivo;
  const byUid = new Map();

  activeSessions.forEach((s) => {
    const existing = byUid.get(s.uid);
    if (!existing) {
      byUid.set(s.uid, { ...s });
      return;
    }
    const sInSame = s.moduloArchivo === currentMod;
    const exInSame = existing.moduloArchivo === currentMod;
    if ((sInSame && !exInSame) || (s.editandoRegistro && !existing.editandoRegistro) || s.timestamp > existing.timestamp) {
      byUid.set(s.uid, {
        ...s,
        editandoRegistro: s.editandoRegistro || existing.editandoRegistro
      });
    }
  });

  const users = Array.from(byUid.values());
  users.sort((a, b) => {
    const aSelf = a.uid === presenceActiveUid ? 1 : 0;
    const bSelf = b.uid === presenceActiveUid ? 1 : 0;
    if (aSelf !== bSelf) return aSelf - bSelf;
    const aSame = a.moduloArchivo === currentMod ? 0 : 1;
    const bSame = b.moduloArchivo === currentMod ? 0 : 1;
    if (aSame !== bSame) return aSame - bSame;
    return a.nombre.localeCompare(b.nombre);
  });

  return users;
}

function setHtmlIfChanged(el, html) {
  if (el.dataset.presenceSig === html) return;
  el.dataset.presenceSig = html;
  el.innerHTML = html;
}

function renderPresenceAvatars(activeSessions) {
  const slot = document.getElementById('monconPresenceSlot');
  if (!slot) return;

  const users = aggregateUsersForHeader(activeSessions);
  if (!users.length) {
    setHtmlIfChanged(slot, '');
    return;
  }

  const currentMod = resolveCurrentModuleInfo().archivo;
  const visible = users.slice(0, 5);
  const overflow = users.length - visible.length;

  const avatarsHtml = visible.map((u) => {
    const isSelf = u.uid === presenceActiveUid;
    const isSameMod = !isSelf && u.moduloArchivo === currentMod;
    const roleLabel = formatRoleName(u.rol);
    const editInfo = u.editandoRegistro ? ` · Editando: ${u.editandoRegistro}` : '';
    const selfTag = isSelf ? ' (Tú)' : '';
    const tooltip = `${u.nombre}${selfTag} (${roleLabel}) — Viendo: ${u.moduloActual}${editInfo}`;
    const bg = colorForUid(u.uid);
    const classes = [
      'moncon-presence-avatar',
      isSelf ? 'is-self' : '',
      isSameMod ? 'is-same-module' : ''
    ].filter(Boolean).join(' ');
    const dotClass = u.editandoRegistro ? 'moncon-presence-dot is-editing' : 'moncon-presence-dot';

    return `
      <span class="${classes}" style="background:${bg} !important;" title="${escapeText(tooltip)}" data-tooltip="${escapeText(tooltip)}" aria-label="${escapeText(tooltip)}">
        ${escapeText(getInitials(u.nombre))}
        <span class="${dotClass}"></span>
      </span>
    `;
  }).join('');

  const overflowHtml = overflow > 0
    ? `<span class="moncon-presence-avatar" style="background:#334155 !important;" title="${overflow} usuario(s) adicional(es) conectado(s)">+${overflow}</span>`
    : '';

  const pillHtml = `
    <div class="moncon-presence-pill" role="group" aria-label="Usuarios conectados en tiempo real">
      <div class="moncon-presence-list">${avatarsHtml}${overflowHtml}</div>
      <span class="moncon-presence-count">${users.length} en línea</span>
    </div>
  `;
  setHtmlIfChanged(slot, pillHtml);
}

function formatNamesList(names) {
  if (names.length <= 1) return names[0] || '';
  if (names.length === 2) return `${names[0]} y ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

function renderConcurrencyBanner(activeSessions) {
  const currentMod = resolveCurrentModuleInfo().archivo;
  const peersMap = new Map();

  activeSessions.forEach((s) => {
    if (!presenceActiveUid || s.uid === presenceActiveUid) return;
    if (s.moduloArchivo !== currentMod) return;
    const prev = peersMap.get(s.uid);
    if (!prev || (s.editandoRegistro && !prev.editandoRegistro)) {
      peersMap.set(s.uid, s);
    }
  });

  const peers = Array.from(peersMap.values());
  const existingWrap = document.getElementById('monconConcurrencyWrap');

  if (!peers.length) {
    if (existingWrap) existingWrap.remove();
    return;
  }

  let wrap = existingWrap;
  if (!wrap) {
    const header = document.querySelector('header.glass-header') || document.querySelector('header');
    if (!header) return;
    wrap = document.createElement('div');
    wrap.id = 'monconConcurrencyWrap';
    wrap.className = 'moncon-concurrency-wrap ui-fade-in';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');
    header.insertAdjacentElement('afterend', wrap);
  }

  const names = formatNamesList(peers.map((p) => p.nombre));
  const verb = peers.length === 1 ? 'está' : 'están';
  const editingPeers = peers.filter((p) => p.editandoRegistro);

  const editingChips = editingPeers.map((p) => `
    <span class="moncon-concurrency-chip">
      <i class="fa-solid fa-pen-to-square" aria-hidden="true"></i>
      <span>${escapeText(p.nombre)}: ${escapeText(p.editandoRegistro)}</span>
    </span>
  `).join('');

  const bannerHtml = `
    <div class="moncon-concurrency-banner">
      <div>
        ⚠️ <strong>${escapeText(names)}</strong> también ${verb} trabajando en este módulo ahora mismo. Coordina antes de guardar o importar datos masivos para evitar sobrescribir cambios.
      </div>
      ${editingChips ? `<div class="flex flex-wrap items-center gap-1.5">${editingChips}</div>` : ''}
    </div>
  `;
  setHtmlIfChanged(wrap, bannerHtml);
}

function renderPresenceUI() {
  const active = getActiveSessions();
  renderPresenceAvatars(active);
  renderConcurrencyBanner(active);
}

function checkIncomingEditCollisions() {
  if (!currentEditingRecord || !presenceActiveUid) return;
  const target = currentEditingRecord.toUpperCase();
  const active = getActiveSessions();

  active.forEach((s) => {
    if (s.uid === presenceActiveUid || !s.editandoRegistro) return;
    if (s.editandoRegistro.toUpperCase() !== target) return;
    const collisionKey = `${s.uid}::${target}`;
    if (notifiedEditCollisions.has(collisionKey)) return;
    notifiedEditCollisions.add(collisionKey);
    toast(
      `⚠️ ${s.nombre} (${formatRoleName(s.rol)}) también abrió la edición de "${currentEditingRecord}". Coordina antes de guardar.`,
      { type: 'warning', title: 'Edición simultánea en curso', duration: 6500 }
    );
  });
}

function marcarEdicion(idRegistro = null) {
  const clean = idRegistro == null ? '' : String(idRegistro).trim();
  if (!clean) {
    currentEditingRecord = null;
    notifiedEditCollisions.clear();
    if (presenceSessionRef && presenceActiveUid) {
      update(presenceSessionRef, { editandoRegistro: null, timestamp: Date.now() }).catch(() => {});
    }
    return { activo: false, enConflicto: false, usuarios: [] };
  }

  const targetUpper = clean.toUpperCase();
  const conflicts = getActiveSessions().filter(
    (s) => s.uid !== presenceActiveUid && s.editandoRegistro && s.editandoRegistro.toUpperCase() === targetUpper
  );

  if (conflicts.length > 0) {
    const uniqueByUid = Array.from(new Map(conflicts.map((c) => [c.uid, c])).values());
    const who = formatNamesList(uniqueByUid.map((c) => `${c.nombre} (${formatRoleName(c.rol)})`));
    const verb = uniqueByUid.length === 1 ? 'está' : 'están';
    uniqueByUid.forEach((c) => notifiedEditCollisions.add(`${c.uid}::${targetUpper}`));
    toast(
      `⚠️ ${who} ya ${verb} editando "${clean}" en este momento. Coordina antes de guardar para evitar sobrescribir sus cambios.`,
      { type: 'warning', title: 'Registro en edición por otro usuario', duration: 7000 }
    );
  }

  currentEditingRecord = clean;
  if (presenceSessionRef && presenceActiveUid) {
    update(presenceSessionRef, { editandoRegistro: clean, timestamp: Date.now() }).catch(() => {});
  }

  return { activo: true, enConflicto: conflicts.length > 0, usuarios: conflicts };
}

function limpiarEdicion() {
  return marcarEdicion(null);
}

onAuthStateChanged(auth, (user) => {
  presenceFirebaseUser = user || null;
  if (!user) {
    cleanupPresence();
    return;
  }
  tryStartPresence();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && presenceSessionRef) {
    publishPresence();
  }
});

const handlePageUnload = () => {
  if (presenceSessionRef) {
    try { remove(presenceSessionRef); } catch (e) {}
  }
};
window.addEventListener('pagehide', handlePageUnload);
window.addEventListener('beforeunload', handlePageUnload);

// Arranque seguro: aplica tema temprano y monta la cabecera cuando el DOM esté listo
applyTheme(readTheme());

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    renderShell();
    tryStartPresence();
  });
} else {
  renderShell();
  tryStartPresence();
}

window.MonconUI = {
  toast,
  confirm: confirmDialog,
  getTheme: currentTheme,
  setTheme,
  toggleTheme,
  renderShell,
  markActiveNav,
  marcarEdicion,
  limpiarEdicion,
  obtenerConectados: () => aggregateUsersForHeader(getActiveSessions()),
  navegacion: CONFIG_PLANTA.navegacion
};

// ============================================================================
// Paginación progresiva automática para tablas extensas (rendimiento DOM)
// Oculta filas excedentes (> 60) con botón "Mostrar 50 más" sin romper filtros
// ============================================================================
(function initAutoTablePagination() {
  const PAGE_SIZE = 50;
  const THRESHOLD = 60;
  const tableLimits = new WeakMap();
  let scanTimer = null;

  function applyPaginationToTable(table) {
    if (!table || table.dataset.noAutoPaginate === 'true') return;
    const tbody = table.tBodies && table.tBodies[0];
    if (!tbody) return;
    const rows = Array.from(tbody.rows || []);
    const total = rows.length;

    let bar = table.nextElementSibling && table.nextElementSibling.classList && table.nextElementSibling.classList.contains('moncon-table-pager')
      ? table.nextElementSibling
      : null;

    if (total <= THRESHOLD) {
      rows.forEach((tr) => {
        if (tr.dataset.monconPagedHidden === '1') {
          tr.style.display = '';
          delete tr.dataset.monconPagedHidden;
        }
      });
      if (bar) bar.remove();
      return;
    }

    const limit = tableLimits.get(table) || PAGE_SIZE;
    rows.forEach((tr, idx) => {
      if (idx < limit) {
        if (tr.dataset.monconPagedHidden === '1') {
          tr.style.display = '';
          delete tr.dataset.monconPagedHidden;
        }
      } else {
        tr.style.display = 'none';
        tr.dataset.monconPagedHidden = '1';
      }
    });

    if (limit >= total) {
      if (bar) bar.remove();
      return;
    }

    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'moncon-table-pager flex items-center justify-center gap-2 py-2.5 text-xs';
      table.insertAdjacentElement('afterend', bar);
    }

    const shown = Math.min(limit, total);
    const pagerSig = `${shown}/${total}`;
    if (bar.dataset.pagerSig === pagerSig) return;
    bar.dataset.pagerSig = pagerSig;
    bar.innerHTML = `
      <span class="text-slate-400">Mostrando ${shown} de ${total}</span>
      <button type="button" data-pager-more class="px-3 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 text-blue-300 border border-blue-500/40 font-semibold">Mostrar ${PAGE_SIZE} más</button>
      <button type="button" data-pager-all class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700">Ver todas</button>
    `;
    bar.querySelector('[data-pager-more]').onclick = () => {
      tableLimits.set(table, limit + PAGE_SIZE);
      applyPaginationToTable(table);
    };
    bar.querySelector('[data-pager-all]').onclick = () => {
      tableLimits.set(table, total + 10000);
      applyPaginationToTable(table);
    };
  }

  function scanTables() {
    document.querySelectorAll('table').forEach(applyPaginationToTable);
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(scanTables, 180);
  }

  const TABLE_TAGS = /^(TABLE|THEAD|TBODY|TR)$/;

  function hasTableNode(nodes) {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.nodeType !== 1) continue;
      if (TABLE_TAGS.test(node.tagName) || node.querySelector('table, tr')) return true;
    }
    return false;
  }

  function onTableMutations(mutations) {
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.target.nodeType === 1 && TABLE_TAGS.test(m.target.tagName)) return scheduleScan();
      if (hasTableNode(m.addedNodes) || hasTableNode(m.removedNodes)) return scheduleScan();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      scanTables();
      const obs = new MutationObserver(onTableMutations);
      obs.observe(document.body, { childList: true, subtree: true });
    });
  } else {
    scanTables();
    const obs = new MutationObserver(onTableMutations);
    obs.observe(document.body, { childList: true, subtree: true });
  }
})();

// ============================================================================
// Preconnect a Firebase/CDNs + Prefetch inteligente al pasar el puntero
// Hace que el cambio entre módulos de la suite se sienta casi instantáneo
// ============================================================================
(function initModernNavPerformance() {
  const preconnectHosts = [
    'https://www.gstatic.com',
    'https://dashboard-vulnerabilidades-mlc-default-rtdb.firebaseio.com',
    'https://cdnjs.cloudflare.com'
  ];
  preconnectHosts.forEach((origin) => {
    if (document.querySelector(`link[rel="preconnect"][href="${origin}"]`)) return;
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = origin;
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
  });

  // Respetar modo ahorro de datos en móviles
  if (navigator.connection && navigator.connection.saveData) return;

  const prefetched = new Set();
  function prefetchLink(el) {
    const a = el && el.closest ? el.closest('a[href]') : null;
    if (!a) return;
    const rawHref = a.getAttribute('href') || '';
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
    let url;
    try {
      url = new URL(a.href, window.location.href);
    } catch (e) {
      return;
    }
    if (url.origin !== window.location.origin) return;
    if (url.pathname === window.location.pathname) return;
    if (!/\.html$/i.test(url.pathname) && !url.pathname.endsWith('/')) return;
    const key = url.pathname;
    if (prefetched.has(key)) return;
    prefetched.add(key);

    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.href = url.href;
    link.as = 'document';
    document.head.appendChild(link);
  }

  document.addEventListener('pointerenter', (e) => prefetchLink(e.target), true);
  document.addEventListener('touchstart', (e) => prefetchLink(e.target), { passive: true, capture: true });
})();
