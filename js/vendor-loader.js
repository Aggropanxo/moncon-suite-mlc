// ============================================================================
// Cargador bajo demanda de librerías pesadas (SheetJS XLSX y Tesseract OCR).
// SheetJS 0.20.3 no se publica en npm/jsDelivr; su SRI está fijado localmente.
// Uso: await ensureXLSX();  /  await ensureTesseract();
// ============================================================================

const VENDORS = {
  xlsx: {
    global: 'XLSX',
    url: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
    integrity: 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT'
  },
  tesseract: {
    global: 'Tesseract',
    url: 'https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/4.1.1/tesseract.min.js',
    integrity: 'sha384-llrj4SUC221pVa/E3xKZwmp2zd8q9ReUcs9N37u6A5pQhjiymLsQRg+1AysLVKOZ'
  }
};

const pendingLoads = new Map();

export function loadVendor(name) {
  const cfg = VENDORS[name];
  if (window[cfg.global]) return Promise.resolve(window[cfg.global]);
  if (pendingLoads.has(name)) return pendingLoads.get(name);

  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = cfg.url;
    if (cfg.integrity) {
      script.integrity = cfg.integrity;
      script.crossOrigin = 'anonymous';
    }
    script.onload = () => resolve(window[cfg.global]);
    script.onerror = () => {
      pendingLoads.delete(name);
      script.remove();
      reject(new Error(`No se pudo cargar la librería ${cfg.global}. Revisa la conexión a Internet.`));
    };
    document.head.appendChild(script);
  });

  pendingLoads.set(name, promise);
  return promise;
}

export const ensureXLSX = () => loadVendor('xlsx');
export const ensureTesseract = () => loadVendor('tesseract');
