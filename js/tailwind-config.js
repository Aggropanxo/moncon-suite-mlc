// Configuración del CDN de Tailwind. Debe cargarse justo después de
// https://cdn.tailwindcss.com y antes del <body>. Las páginas con
// <html data-tw-profile="ruf-rul"> usan la tipografía técnica de RUF/RUL.
(function () {
  if (document.documentElement.getAttribute('data-tw-profile') === 'ruf-rul') {
    tailwind.config = {
      theme: {
        extend: {
          fontFamily: {
            sans: ['Inter', 'sans-serif'],
            mono: ['JetBrains Mono', 'monospace']
          }
        }
      }
    };
    return;
  }

  tailwind.config = {
    darkMode: 'class',
    theme: {
      extend: {
        colors: {
          slate: { 850: '#151e32', 900: '#0f172a', 950: '#090d16' },
          amber: { 450: '#f59e0b' }
        }
      }
    }
  };
})();
