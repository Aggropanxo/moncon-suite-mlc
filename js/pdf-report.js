// ============================================================================
// REPORTE PDF CORPORATIVO MONCON (formato único para todos los módulos)
// ----------------------------------------------------------------------------
// Requiere jsPDF cargado como script global (window.jspdf.jsPDF).
// Uso:
//   import { generateCorporatePdf } from './js/pdf-report.js?v=...';
//   const saved = await generateCorporatePdf({
//     title, subtitle, fileName, reference, status: { text, tone },
//     meta:     [{ label, value }],
//     kpis:     [{ label, value, sub, tone }],        // hasta 4 tarjetas
//     sections: [
//       { heading, note, table: { headers, rows, highlight: { [rowIndex]: tone } } },
//       { heading, image: { dataUrl, width, height, caption } },
//       { heading, paragraphs: ['...'], tone: 'critical' | 'warning' | 'normal' | 'info' }
//     ],
//     background: true | false,   // foto de planta sutil en la portada (por defecto true)
//     preview: true | false       // vista previa antes de descargar (por defecto true)
//   });
// ============================================================================

const PAGE_W = 210;
const PAGE_H = 297;
const M = 16;
const CW = PAGE_W - M * 2;
const COVER_H = 50;
const BODY_TOP = 26;
const BODY_LIMIT = PAGE_H - 26;
const BACKGROUND_URL = '../assets/login-industrial.jpg';

// Paleta 100% fija: el PDF nunca lee getComputedStyle() ni variables CSS del
// tema activo (Modo Sala / Modo Terreno). Fondo #FFFFFF, texto oscuro
// #0F172A / #334155, siempre.
const PDF_HEX = {
  navy: '#0B2545',
  navyLight: '#163866',
  accent: '#2563EB',
  sky: '#7DD3FC',
  ink: '#0F172A',
  text: '#334155',
  muted: '#64748B',
  line: '#E2E8F0',
  soft: '#F8FAFC',
  white: '#FFFFFF',
  critical: '#E11D48',
  warning: '#D97706',
  normal: '#059669',
  info: '#2563EB',
  neutral: '#64748B'
};

function hexToRgb(hex) {
  const value = String(hex).replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16)
  ];
}

// jsPDF recibe tripletas RGB; se derivan de los hexadecimales fijos de arriba.
const C = Object.fromEntries(
  Object.entries(PDF_HEX).map(([key, hex]) => [key, hexToRgb(hex)])
);

const TINT = {
  critical: [255, 241, 244],
  warning: [255, 247, 230],
  normal: [236, 253, 245],
  info: [239, 246, 255],
  neutral: [241, 245, 249]
};

const CHAR_MAP = {
  '→': '->', '←': '<-', '↑': '^', '↓': 'v', '▲': '^', '▼': 'v',
  '≤': '<=', '≥': '>=', '≈': '~', '—': '-', '“': '"', '”': '"',
  '‘': "'", '’': "'", '…': '...', '–': '-', '—': '-', '•': '-', '✓': 'OK', '✔': 'OK',
  '✗': 'X', '━': '-', '▪': '-'
};

export function sanitizePdfText(value) {
  return String(value == null ? '' : value)
    .split('')
    .map((ch) => {
      if (CHAR_MAP[ch] !== undefined) return CHAR_MAP[ch];
      return ch.charCodeAt(0) < 256 ? ch : '?';
    })
    .join('')
    .replace(/[\u0300-\u036f]/g, '');
}

function getJsPdf() {
  const lib = window.jspdf && window.jspdf.jsPDF;
  if (!lib) throw new Error('jsPDF no está cargado. Revisa la conexión a Internet.');
  return lib;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function loadLogo(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const dataUrl = await blobToDataUrl(await response.blob());
    const size = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve({ w: el.naturalWidth, h: el.naturalHeight });
      el.onerror = reject;
      el.src = dataUrl;
    });
    return { dataUrl, ...size };
  } catch (err) {
    return null;
  }
}

// Foto de planta recortada al formato de portada y comprimida, para que el PDF pese poco.
async function loadCoverBackground(url) {
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const W = 1400;
    const H = Math.round((W * COVER_H) / PAGE_W);
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    // Degradado horneado en la imagen: sin franjas vectoriales que se vean en la impresión.
    const shade = ctx.createLinearGradient(0, 0, 0, H);
    shade.addColorStop(0, 'rgba(11, 37, 69, 0.45)');
    shade.addColorStop(0.55, 'rgba(11, 37, 69, 0.8)');
    shade.addColorStop(1, 'rgba(11, 37, 69, 0.96)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch (err) {
    return null;
  }
}

function stampOf(date) {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yy = String(date.getFullYear()).slice(-2);
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return { day: `${dd}-${mm}-${yy}`, time: `${hh}:${mi}` };
}

export async function generateCorporatePdf(options) {
  const JsPDF = getJsPdf();
  const doc = new JsPDF({ unit: 'mm', format: 'a4', compress: true });
  const now = stampOf(new Date());
  const reference = options.reference || `MON-${now.day.replace(/-/g, '')}`;
  const logoUrl = options.logoUrl || new URL('../assets/logo-cpf.png', import.meta.url).href;
  const bgUrl = new URL(BACKGROUND_URL, import.meta.url).href;
  const [logo, background] = await Promise.all([
    loadLogo(logoUrl),
    options.background === false ? Promise.resolve(null) : loadCoverBackground(bgUrl)
  ]);

  let y = 0;
  let sectionNo = 0;

  const fill = (c) => doc.setFillColor(c[0], c[1], c[2]);
  const draw = (c) => doc.setDrawColor(c[0], c[1], c[2]);
  const ink = (c) => doc.setTextColor(c[0], c[1], c[2]);
  const txt = (str, x, yy, opts) => doc.text(sanitizePdfText(str), x, yy, opts);
  const font = (style, size) => { doc.setFont('helvetica', style); doc.setFontSize(size); };
  const toneColor = (tone) => (tone === 'navy' || !C[tone] ? C.info : C[tone]);
  const tint = (tone) => TINT[tone] || TINT.info;

  // Reduce el tamaño de fuente hasta que el texto quepa en una línea.
  function fitSize(str, maxW, size, min, style) {
    let s = size;
    font(style, s);
    while (s > min && doc.getTextWidth(sanitizePdfText(str)) > maxW) {
      s -= 0.5;
      font(style, s);
    }
    return s;
  }

  // Si ni con el mínimo cabe, corta con puntos suspensivos (nunca deja texto cortado a medias).
  function fitLine(str, maxW, size, min, style) {
    const s = fitSize(str, maxW, size, min, style);
    let out = sanitizePdfText(str);
    if (doc.getTextWidth(out) <= maxW) return { text: out, size: s };
    while (out.length > 1 && doc.getTextWidth(out + '...') > maxW) out = out.slice(0, -1);
    return { text: out.trimEnd() + '...', size: s };
  }

  function caps(str, x, yy, color = C.muted, size = 6.6, align) {
    font('bold', size);
    ink(color);
    doc.setCharSpace(0.22);
    txt(String(str).toUpperCase(), x, yy, align ? { align } : undefined);
    doc.setCharSpace(0);
  }

  function pill(text, x, yy, tone, align) {
    font('bold', 7);
    const w = doc.getTextWidth(sanitizePdfText(text)) + 7;
    const px = align === 'right' ? x - w : x;
    fill(toneColor(tone));
    doc.roundedRect(px, yy, w, 5.8, 2.9, 2.9, 'F');
    ink(C.white);
    txt(text, px + 3.5, yy + 3.9);
    return w;
  }

  function coverHeader() {
    fill(C.navy);
    doc.rect(0, 0, PAGE_W, COVER_H, 'F');

    if (background) {
      doc.addImage(background, 'JPEG', 0, 0, PAGE_W, COVER_H);
    }

    fill(C.accent);
    doc.rect(0, COVER_H, PAGE_W * 0.62, 1, 'F');
    fill(C.sky);
    doc.rect(PAGE_W * 0.62, COVER_H, PAGE_W * 0.38, 1, 'F');

    if (logo) {
      const boxW = 26;
      const boxH = 10;
      const scale = Math.min(boxW / logo.w, boxH / logo.h);
      const lw = logo.w * scale;
      const lh = logo.h * scale;
      fill(C.white);
      doc.roundedRect(M, 5, 30, 14, 2, 2, 'F');
      doc.addImage(logo.dataUrl, 'PNG', M + (30 - lw) / 2, 5 + (14 - lh) / 2, lw, lh);
    }

    const rightX = PAGE_W - M;
    caps('Reporte técnico', rightX, 10, C.sky, 6.4, 'right');
    font('bold', 9);
    ink(C.white);
    txt(reference, rightX, 15, { align: 'right' });
    font('normal', 7);
    ink([186, 230, 253]);
    txt(`Emitido ${now.day} · ${now.time}`, rightX, 19.5, { align: 'right' });

    const titleSize = fitSize(options.title || 'Reporte', CW, 18, 13, 'bold');
    font('bold', titleSize);
    ink(C.white);
    txt(options.title || 'Reporte', M, 30);

    const sub = fitLine(options.subtitle || 'CPF Ingeniería Ltda · Mina Los Colorados', CW, 8.5, 7, 'normal');
    font('normal', sub.size);
    ink(C.sky);
    txt(sub.text, M, 37);
    const subEnd = 37;

    if (options.status) pill(options.status.text, M, subEnd + 3, options.status.tone || 'info');
  }

  function runningHeader() {
    fill(C.navy);
    doc.rect(0, 0, PAGE_W, 13, 'F');
    fill(C.accent);
    doc.rect(0, 13, PAGE_W, 0.8, 'F');
    const left = fitLine(options.title || 'Reporte', CW * 0.6, 8.5, 7, 'bold');
    font('bold', left.size);
    ink(C.white);
    txt(left.text, M, 8.3);
    font('normal', 7.2);
    ink(C.sky);
    txt(`${reference} · ${now.day}`, PAGE_W - M, 8.3, { align: 'right' });
  }

  function newPage() {
    doc.addPage();
    fill(C.white);
    doc.rect(0, 0, PAGE_W, PAGE_H, 'F');
    runningHeader();
    y = BODY_TOP;
  }

  function ensure(height) {
    if (y + height > BODY_LIMIT) newPage();
  }

  function sectionHeading(title) {
    sectionNo += 1;
    ensure(18);
    y += 5;
    font('bold', 8.5);
    ink(C.accent);
    txt(String(sectionNo).padStart(2, '0'), M, y);
    font('bold', 10.5);
    ink(C.navy);
    txt(title.toUpperCase(), M + 9, y);
    draw(C.line);
    doc.setLineWidth(0.3);
    doc.line(M, y + 2.6, PAGE_W - M, y + 2.6);
    fill(C.accent);
    doc.rect(M, y + 2.1, 22, 0.9, 'F');
    y += 9;
  }

  function drawMeta(items) {
    const gap = 2.5;
    const h = 18;
    const rows = [];
    let current = [];
    items.forEach((item) => {
      if (item.wide) {
        if (current.length) rows.push(current);
        rows.push([item]);
        current = [];
        return;
      }
      current.push(item);
      if (current.length === 3) {
        rows.push(current);
        current = [];
      }
    });
    if (current.length) rows.push(current);
    rows.forEach((row) => {
      ensure(h + gap);
      const w = (CW - gap * (row.length - 1)) / row.length;
      row.forEach((item, col) => {
        const x = M + col * (w + gap);
        fill(C.soft);
        doc.roundedRect(x, y, w, h, 1.6, 1.6, 'F');
        fill(C.accent);
        doc.rect(x, y + 2, 0.9, h - 4, 'F');
        caps(item.label, x + 4, y + 6.4);
        const value = fitLine(item.value || '—', w - 7, 11, 8, 'bold');
        font('bold', value.size);
        ink(C.ink);
        txt(value.text, x + 4, y + 13);
      });
      y += h + gap;
    });
    y += 2;
  }
  function drawKpis(items) {
    const list = items.slice(0, 4);
    if (!list.length) return;
    const gap = 3;
    const w = (CW - gap * (list.length - 1)) / list.length;

    // Altura según las líneas reales: evita espacio vacío cuando el valor cabe en una línea.
    const prepared = list.map((kpi) => {
      font('bold', 12.5);
      const valueLines = doc.splitTextToSize(sanitizePdfText(kpi.value), w - 8).slice(0, 2);
      font('normal', 6.8);
      const subLines = kpi.sub ? doc.splitTextToSize(sanitizePdfText(kpi.sub), w - 8).slice(0, 2) : [];
      return { kpi, valueLines, subLines };
    });

    const maxValueLines = Math.max(1, ...prepared.map((p) => p.valueLines.length));
    const maxSubLines = Math.max(0, ...prepared.map((p) => p.subLines.length));
    const valueY = 15;
    const valueStep = 4.6;
    const subGap = maxSubLines ? 5 : 0;
    const subStep = 3;
    const h = valueY + (maxValueLines - 1) * valueStep + subGap + (maxSubLines ? (maxSubLines - 1) * subStep : 0) + 4.5;

    ensure(h + 4);
    prepared.forEach(({ kpi, valueLines, subLines }, i) => {
      const x = M + i * (w + gap);
      const tone = kpi.tone || 'info';
      const color = toneColor(tone);
      fill(tint(tone));
      draw(color);
      doc.setLineWidth(0.2);
      doc.roundedRect(x, y, w, h, 2, 2, 'FD');
      fill(color);
      doc.roundedRect(x, y, w, 1.6, 0.8, 0.8, 'F');
      caps(kpi.label, x + 4, y + 7.2, color);
      font('bold', 12.5);
      ink(color);
      valueLines.forEach((line, k) => txt(line, x + 4, y + valueY + k * valueStep));
      if (subLines.length) {
        font('normal', 6.8);
        ink(C.text);
        const subY = y + valueY + (valueLines.length - 1) * valueStep + subGap;
        subLines.forEach((line, k) => txt(line, x + 4, subY + k * subStep));
      }
    });
    y += h + 4;
  }
  function drawTable(table, note) {
    const headers = table.headers.map((h) => sanitizePdfText(h));
    const rows = table.rows.map((r) => r.map((c) => sanitizePdfText(c)));
    const widths = table.widths
      ? table.widths.map((f) => (f / table.widths.reduce((a, b) => a + b, 0)) * CW)
      : headers.map(() => CW / headers.length);
    const xs = widths.reduce((acc, w, i) => { acc.push(i === 0 ? M : acc[i - 1] + widths[i - 1]); return acc; }, []);
    const pad = 2.4;

    const headerRow = () => {
      ensure(9);
      font('bold', 6.6);
      headers.forEach((h, i) => {
        ink(C.muted);
        doc.setCharSpace(0.15);
        const align = i === 0 ? 'left' : 'center';
        const tx = align === 'center' ? xs[i] + widths[i] / 2 : xs[i] + pad;
        const wrapped = doc.splitTextToSize(h.toUpperCase(), widths[i] - pad * 2);
        wrapped.slice(0, 2).forEach((line, k) => txt(line, tx, y + 4.2 + k * 3, { align }));
        doc.setCharSpace(0);
      });
      y += 5.6 + (headers.some((h, i) => doc.splitTextToSize(h.toUpperCase(), widths[i] - pad * 2).length > 1) ? 3 : 0);
      draw(C.navy);
      doc.setLineWidth(0.4);
      doc.line(M, y, PAGE_W - M, y);
      y += 1.2;
    };

    if (note) {
      font('normal', 7.4);
      ink(C.muted);
      const lines = doc.splitTextToSize(sanitizePdfText(note), CW);
      ensure(lines.length * 3.6 + 2);
      lines.forEach((l) => { txt(l, M, y + 2.5); y += 3.6; });
      y += 2;
    }

    headerRow();
    rows.forEach((row, index) => {
      const cells = row.map((cell, i) => doc.splitTextToSize(cell, widths[i] - pad * 2));
      const lines = Math.max(1, ...cells.map((c) => c.length));
      const rowH = lines * 3.7 + 3.4;
      if (y + rowH > BODY_LIMIT) {
        newPage();
        headerRow();
      }
      const tone = table.highlight && table.highlight[index];
      if (tone) {
        fill(tint(tone));
        doc.rect(M, y, CW, rowH, 'F');
      }
      font('normal', 7.8);
      cells.forEach((c, i) => {
        ink(i === 0 ? C.ink : C.text);
        font(i === 0 ? 'bold' : 'normal', 7.8);
        const lineY = y + 4;
        if (i === 0) c.forEach((l, k) => txt(l, xs[i] + pad, lineY + k * 3.7));
        else c.forEach((l, k) => txt(l, xs[i] + widths[i] / 2, lineY + k * 3.7, { align: 'center' }));
      });
      y += rowH;
      draw(C.line);
      doc.setLineWidth(0.15);
      doc.line(M, y, PAGE_W - M, y);
    });
    y += 5;
  }

  function drawImage(image) {
    const innerW = CW - 6;
    const h = image.height && image.width ? (image.height / image.width) * innerW : innerW * 0.5;
    const captionH = image.caption ? 6 : 0;
    ensure(h + 8 + captionH);
    draw(C.line);
    fill(C.white);
    doc.setLineWidth(0.25);
    doc.roundedRect(M, y, CW, h + 6, 2, 2, 'FD');
    doc.addImage(image.dataUrl, 'PNG', M + 3, y + 3, innerW, h);
    y += h + 9;
    if (image.caption) {
      font('normal', 7);
      ink(C.muted);
      txt(image.caption, M, y - 2);
      y += captionH - 2;
    }
  }

  function drawBlock(paragraphs, tone) {
    const bar = toneColor(tone || 'info');
    const bg = tint(tone || 'info');
    const items = paragraphs.map((p) => (typeof p === 'string' ? { text: p, bold: false } : p));
    const lines = [];
    items.forEach((item, idx) => {
      font(item.bold ? 'bold' : 'normal', 8.6);
      doc.splitTextToSize(sanitizePdfText(item.text), CW - 14).forEach((l) => lines.push({ text: l, bold: item.bold }));
      if (idx < items.length - 1) lines.push({ text: '', bold: false });
    });
    const blockH = lines.length * 4.3 + 8;
    if (y + blockH > BODY_LIMIT) newPage();
    fill(bg);
    doc.roundedRect(M, y, CW, blockH, 2, 2, 'F');
    fill(bar);
    doc.roundedRect(M, y, 1.4, blockH, 0.7, 0.7, 'F');
    let ty = y + 5.4;
    lines.forEach((line) => {
      font(line.bold ? 'bold' : 'normal', 8.6);
      ink(line.bold ? C.ink : C.text);
      txt(line.text, M + 6, ty);
      ty += 4.3;
    });
    y += blockH + 5;
  }
  const coverBottom = COVER_H + 1.2;
  doc.setPage(1);
  fill(C.white);
  doc.rect(0, 0, PAGE_W, PAGE_H, 'F');
  coverHeader();
  y = coverBottom + 8;

  if (options.meta && options.meta.length) drawMeta(options.meta);
  if (options.kpis && options.kpis.length) drawKpis(options.kpis);

  // Altura mínima que necesita una sección para que su título no quede solo al final de una hoja.
  function minSectionHeight(section) {
    if (section.image) {
      const innerW = CW - 6;
      const h = section.image.height && section.image.width ? (section.image.height / section.image.width) * innerW : innerW * 0.5;
      return h + 9 + (section.image.caption ? 6 : 0);
    }
    if (section.table) return 22 + (section.note ? 8 : 0);
    if (section.paragraphs) return Math.min(12 + section.paragraphs.length * 4.3 * 2, 40);
    return 0;
  }

  (options.sections || []).forEach((section) => {
    if (section.heading) {
      if (y + 18 + minSectionHeight(section) > BODY_LIMIT) newPage();
      sectionHeading(section.heading);
    }
    if (section.table) drawTable(section.table, section.note);
    if (section.image) drawImage(section.image);
    if (section.paragraphs) drawBlock(section.paragraphs, section.tone);
  });

  const total = doc.internal.getNumberOfPages();
  for (let page = 1; page <= total; page++) {
    doc.setPage(page);
    draw(C.line);
    doc.setLineWidth(0.2);
    doc.line(M, PAGE_H - 16, PAGE_W - M, PAGE_H - 16);
    font('normal', 6.8);
    ink(C.muted);
    txt('MONCON Suite · CPF Ingeniería Ltda · Mina Los Colorados', M, PAGE_H - 11);
    txt('Documento de uso interno · Confidencial', M, PAGE_H - 7.5);
    font('bold', 7.4);
    ink(C.navy);
    txt(`Página ${page} de ${total}`, PAGE_W - M, PAGE_H - 9.5, { align: 'right' });
    fill(C.accent);
    doc.rect(PAGE_W - M - 6, PAGE_H - 16.6, 6, 0.9, 'F');
  }

  const fileName = options.fileName || 'reporte-moncon.pdf';
  if (options.preview === false) {
    doc.save(fileName);
    return true;
  }
  return openPreview(doc, fileName);
}

function escapeAttr(value) {
  return sanitizePdfText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function openPreview(doc, fileName) {
  return new Promise((resolve) => {
    const url = doc.output('bloburl');
    const pages = doc.internal.getNumberOfPages();
    const overlay = document.createElement('div');
    overlay.id = 'moncon-pdf-preview';
    overlay.className = 'fixed inset-0 z-[10002] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6';
    overlay.style.colorScheme = 'light';
    overlay.innerHTML = `
      <div role="dialog" aria-modal="true" aria-label="Vista previa del PDF" class="w-full max-w-5xl h-full max-h-[92vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden text-slate-900" style="color: #0F172A !important; background-color: #FFFFFF !important;">
        <div class="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 bg-slate-50" style="background-color: #F8FAFC !important; border-color: #E2E8F0 !important;">
          <div class="min-w-0">
            <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-700" style="color: #1D4ED8 !important;">Vista previa del reporte</p>
            <h2 class="text-sm font-extrabold text-slate-900 truncate" style="color: #0F172A !important;">${escapeAttr(fileName)}</h2>
          </div>
          <div class="flex items-center gap-3 shrink-0">
            <span class="text-[11px] font-mono text-slate-500" style="color: #64748B !important;">${pages} ${pages === 1 ? 'página' : 'páginas'}</span>
            <button type="button" data-pdf-close class="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-200 transition" aria-label="Cerrar vista previa" style="color: #64748B !important;"><i class="fa-solid fa-xmark"></i></button>
          </div>
        </div>
        <div class="flex-1 min-h-0 bg-slate-200" style="background-color: #E2E8F0 !important;">
          <iframe title="Vista previa PDF" src="${url}" class="w-full h-full border-0"></iframe>
        </div>
        <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 py-3.5 border-t border-slate-200 bg-white" style="background-color: #FFFFFF !important; border-color: #E2E8F0 !important;">
          <button type="button" data-pdf-close class="px-4 py-2.5 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 transition" style="color: #475569 !important; background-color: #FFFFFF !important; border-color: #CBD5E1 !important;">Cancelar</button>
          <button type="button" data-pdf-print class="px-4 py-2.5 rounded-lg text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 transition" style="color: #0F172A !important; background-color: #F1F5F9 !important; border-color: #CBD5E1 !important;"><i class="fa-solid fa-print mr-1"></i>Imprimir</button>
          <button type="button" data-pdf-save class="px-4 py-2.5 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 shadow-lg shadow-blue-600/20 transition" style="color: #FFFFFF !important; background-color: #2563EB !important;"><i class="fa-solid fa-file-arrow-down mr-1"></i>Descargar PDF</button>
        </div>
      </div>`;

    const finish = (saved) => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      URL.revokeObjectURL(url);
      resolve(saved);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    };

    overlay.addEventListener('click', (event) => {
      if (event.target === overlay || event.target.closest('[data-pdf-close]')) finish(false);
      if (event.target.closest('[data-pdf-print]')) {
        const frame = overlay.querySelector('iframe');
        try {
          if (frame && frame.contentWindow) {
            frame.contentWindow.focus();
            frame.contentWindow.print();
            return;
          }
        } catch (_) {}
        window.open(url, '_blank', 'noopener');
      }
      if (event.target.closest('[data-pdf-save]')) {
        doc.save(fileName);
        finish(true);
      }
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
  });
}
