// ============================================================================
// REPORTE PDF CORPORATIVO MONCON (formato único para todos los módulos)
// ----------------------------------------------------------------------------
// Requiere jsPDF cargado como script global (window.jspdf.jsPDF).
// Uso:
//   import { generateCorporatePdf } from './js/pdf-report.js?v=...';
//   await generateCorporatePdf({
//     title, subtitle, fileName,
//     meta:    [{ label, value }],            // datos del activo (2 columnas)
//     kpis:    [{ label, value, tone }],      // tarjetas resumen
//     sections: [
//       { heading, table: { headers, rows } },
//       { heading, image: { dataUrl, width, height } },
//       { heading, paragraphs: ['...'], tone: 'critical' | 'warning' | 'normal' }
//     ],
//     signatures: ['Elaborado por', 'Revisado por']
//   });
// ============================================================================

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 14;
const CONTENT_W = PAGE_W - MARGIN * 2;
const FOOTER_RESERVE = 22;

const COLORS = {
  navy: [11, 37, 69],
  blue: [29, 78, 216],
  text: [31, 41, 55],
  muted: [100, 116, 139],
  border: [226, 232, 240],
  zebra: [248, 250, 252],
  critical: [225, 29, 72],
  warning: [217, 119, 6],
  normal: [5, 150, 105]
};

const TONE_BG = {
  critical: [255, 241, 242],
  warning: [255, 251, 235],
  normal: [236, 253, 245]
};

const CHAR_MAP = {
  '→': '->', '←': '<-', '↑': '^', '↓': 'v', '▲': '^', '▼': 'v',
  '≤': '<=', '≥': '>=', '≈': '~', '–': '-', '—': '-',
  '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...', '•': '-',
  '✓': 'OK', '✔': 'OK', '✗': 'X', '━': '-', '▪': '-'
};

export function sanitizePdfText(value) {
  return String(value == null ? '' : value)
    .split('')
    .map((ch) => {
      if (CHAR_MAP[ch] !== undefined) return CHAR_MAP[ch];
      const code = ch.charCodeAt(0);
      if (code < 256) return ch;
      return '?';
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
    return await blobToDataUrl(await response.blob());
  } catch (err) {
    return null;
  }
}

function formatStamp(date) {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yy = String(date.getFullYear()).slice(-2);
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return { day: `${dd}-${mm}-${yy}`, time: `${hh}:${mi}` };
}

export async function generateCorporatePdf(options) {
  const JsPDF = getJsPdf();
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const now = formatStamp(new Date());
  const logoUrl = options.logoUrl || new URL('../assets/logo-cpf.png', import.meta.url).href;
  const logo = await loadLogo(logoUrl);

  let y = 0;

  const setColor = (rgb) => doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  const fill = (rgb) => doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  const draw = (rgb) => doc.setDrawColor(rgb[0], rgb[1], rgb[2]);

  function drawHeaderBand(subsequent) {
    fill(COLORS.navy);
    doc.rect(0, 0, PAGE_W, subsequent ? 16 : 38, 'F');
    if (logo) {
      fill([255, 255, 255]);
      doc.roundedRect(MARGIN, subsequent ? 3 : 6, 26, subsequent ? 10 : 14, 1.5, 1.5, 'F');
      doc.addImage(logo, 'PNG', MARGIN + 1, subsequent ? 4 : 7, 24, subsequent ? 8 : 12);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(subsequent ? 9 : 15);
    doc.setTextColor(255, 255, 255);
    const titleX = MARGIN + (logo ? 32 : 0);
    doc.text(sanitizePdfText(options.title), titleX, subsequent ? 10 : 16);
    if (!subsequent) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(191, 219, 254);
      doc.text(sanitizePdfText(options.subtitle || 'CPF Ingeniería Ltda · Mina Los Colorados'), titleX, 23);
      doc.text(sanitizePdfText(`Emitido ${now.day} ${now.time}`), titleX, 29);
    }
  }

  function newPage() {
    doc.addPage();
    drawHeaderBand(true);
    y = 24;
  }

  function ensure(height) {
    if (y + height > PAGE_H - FOOTER_RESERVE) newPage();
  }

  function sectionHeading(text) {
    ensure(14);
    y += 4;
    fill(COLORS.blue);
    doc.rect(MARGIN, y - 3.2, 1.2, 5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    setColor(COLORS.navy);
    doc.text(sanitizePdfText(text).toUpperCase(), MARGIN + 3, y);
    y += 4;
    draw(COLORS.border);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, y, PAGE_W - MARGIN, y);
    y += 4;
  }

  function drawMeta(items) {
    const colW = CONTENT_W / 2;
    const rowH = 9;
    items.forEach((item, i) => {
      const col = i % 2;
      if (col === 0) ensure(rowH);
      const x = MARGIN + col * colW;
      fill(COLORS.zebra);
      doc.rect(x, y - 4.5, colW - 2, rowH - 1, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      setColor(COLORS.muted);
      doc.text(sanitizePdfText(String(item.label).toUpperCase()), x + 2, y - 1.2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      setColor(COLORS.text);
      doc.text(sanitizePdfText(item.value || '—'), x + 2, y + 2.5);
      if (col === 1 || i === items.length - 1) y += rowH;
    });
    y += 3;
  }

  function drawKpis(items) {
    const count = Math.min(items.length, 4);
    if (!count) return;
    const gap = 3;
    const w = (CONTENT_W - gap * (count - 1)) / count;
    ensure(20);
    items.slice(0, count).forEach((kpi, i) => {
      const x = MARGIN + i * (w + gap);
      fill(COLORS.zebra);
      draw(COLORS.border);
      doc.roundedRect(x, y, w, 17, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      setColor(COLORS.muted);
      doc.text(sanitizePdfText(String(kpi.label).toUpperCase()), x + 2.5, y + 4.5);
      doc.setFontSize(11);
      const tone = COLORS[kpi.tone] || COLORS.navy;
      setColor(tone);
      doc.text(sanitizePdfText(kpi.value), x + 2.5, y + 12);
    });
    y += 21;
  }

  function drawTable(table) {
    const headers = table.headers.map(sanitizePdfText);
    const rows = table.rows.map((r) => r.map(sanitizePdfText));
    const colW = CONTENT_W / headers.length;
    const pad = 1.6;
    const lineH = 3.6;

    const drawHeaderRow = () => {
      ensure(8);
      fill(COLORS.navy);
      doc.rect(MARGIN, y, CONTENT_W, 6.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(255, 255, 255);
      headers.forEach((h, i) => doc.text(h, MARGIN + i * colW + pad, y + 4.3));
      y += 6.5;
    };

    drawHeaderRow();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);

    rows.forEach((row, index) => {
      const cells = row.map((cell) => doc.splitTextToSize(cell, colW - pad * 2));
      const lines = Math.max(1, ...cells.map((c) => c.length));
      const rowH = lines * lineH + 2.4;
      if (y + rowH > PAGE_H - FOOTER_RESERVE) {
        newPage();
        drawHeaderRow();
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
      }
      if (index % 2 === 1) {
        fill(COLORS.zebra);
        doc.rect(MARGIN, y, CONTENT_W, rowH, 'F');
      }
      setColor(COLORS.text);
      cells.forEach((c, i) => doc.text(c, MARGIN + i * colW + pad, y + 3.6));
      y += rowH;
      draw(COLORS.border);
      doc.setLineWidth(0.15);
      doc.line(MARGIN, y, PAGE_W - MARGIN, y);
    });
    y += 4;
  }

  function drawImage(image) {
    const width = CONTENT_W;
    const height = image.height ? (image.height / image.width) * width : width * 0.5;
    ensure(height + 4);
    doc.addImage(image.dataUrl, 'PNG', MARGIN, y, width, height);
    y += height + 4;
  }

  function drawParagraphs(paragraphs, tone) {
    const bg = TONE_BG[tone];
    const lines = paragraphs.flatMap((p) => doc.splitTextToSize(sanitizePdfText(p), CONTENT_W - 6));
    const blockH = lines.length * 4.2 + 5;
    ensure(Math.min(blockH, 60));
    if (bg) {
      fill(bg);
      doc.rect(MARGIN, y - 2.5, CONTENT_W, Math.min(blockH, PAGE_H - FOOTER_RESERVE - y - 2), 'F');
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    setColor(COLORS.text);
    lines.forEach((line) => {
      if (y > PAGE_H - FOOTER_RESERVE) newPage();
      doc.text(line, MARGIN + 3, y + 1.5);
      y += 4.2;
    });
    y += 3;
  }

  drawHeaderBand(false);
  y = 46;

  if (options.meta && options.meta.length) drawMeta(options.meta);
  if (options.kpis && options.kpis.length) drawKpis(options.kpis);

  (options.sections || []).forEach((section) => {
    if (section.heading) sectionHeading(section.heading);
    if (section.table) drawTable(section.table);
    if (section.image) drawImage(section.image);
    if (section.paragraphs) drawParagraphs(section.paragraphs, section.tone);
  });

  if (options.signatures && options.signatures.length) {
    ensure(34);
    y += 10;
    const colW = CONTENT_W / options.signatures.length;
    options.signatures.forEach((label, i) => {
      const x = MARGIN + i * colW;
      draw(COLORS.muted);
      doc.setLineWidth(0.25);
      doc.line(x + 4, y, x + colW - 8, y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      setColor(COLORS.muted);
      doc.text(sanitizePdfText(label), x + 4, y + 4.5);
    });
  }

  const total = doc.internal.getNumberOfPages();
  for (let page = 1; page <= total; page++) {
    doc.setPage(page);
    draw(COLORS.border);
    doc.setLineWidth(0.2);
    doc.line(MARGIN, PAGE_H - 14, PAGE_W - MARGIN, PAGE_H - 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    setColor(COLORS.muted);
    doc.text(sanitizePdfText('MONCON Suite · Mina Los Colorados · Documento generado el ' + now.day + ' ' + now.time), MARGIN, PAGE_H - 9);
    doc.text(`Página ${page} de ${total}`, PAGE_W - MARGIN, PAGE_H - 9, { align: 'right' });
  }

  doc.save(options.fileName || 'reporte-moncon.pdf');
}
