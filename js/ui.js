// ============================================================================
// SISTEMA DE AVISOS MONCON (Corporate Light)
// ----------------------------------------------------------------------------
// - window.MonconUI.toast(mensaje, { type, title, duration })
//     type: 'success' | 'info' | 'warning' | 'error'
// - window.MonconUI.confirm({ title, message, confirmText, cancelText, tone })
//     Devuelve Promise<boolean>. tone: 'primary' | 'danger'.
// Reemplaza alert() y confirm() nativos y los showToast locales de cada módulo.
// ============================================================================

const STYLE_ID = 'moncon-ui-style';
const TOAST_LIMIT = 4;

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

window.MonconUI = {
  toast,
  confirm: confirmDialog
};
