import { jsPDF } from 'jspdf';
import ExcelJS from 'exceljs';
import { dateLabel, lineWorkerCode, MONTHS, reportFarms, type Report } from './db';
// Logotipo incrustado: PDF y Excel no dependen de la red (funcionan sin conexión).
import LOGO from './casur-doc.png?inline';

/**
 * Formato oficial CS-LAG-for-009 · Marzo-2023 · Versión N° 00.
 * Carta horizontal (279.4 × 215.9 mm), una sola página, 28 renglones y nueve columnas.
 */
const headers = ['N°', 'N° EMPLEADO', 'NOMBRE DEL EMPLEADO', 'HACIENDA', 'SUERTE', 'CÓDIGO\nLABOR', 'CÓDIGO DE\nACTIVIDAD', 'NOMBRE DE LA ACTIVIDAD', 'CANTIDAD'];
/** Proporciones de columnas tomadas del documento corregido A179937. */
const proportions = [2.12, 9.74, 27.52, 6.1, 5.08, 5.17, 7.54, 27.86, 8.89];
const ROWS = 28;

const dataRows = (r: Report) =>
  Array.from({ length: ROWS }, (_, i) => {
    const l = r.lines[i];
    return [String(i + 1), l ? lineWorkerCode(l) : '', l?.worker.name ?? '', l?.farm ?? '', l?.lot ?? '', l?.labor ?? '', l?.sap ?? '', l?.activity ?? '', l ? Number(l.quantity).toFixed(2) : ''];
  });

export const fileName = (r: Report, ext: string) => {
  const farms = reportFarms(r);
  return `Informe_${r.number || 'borrador'}_${farms.length === 1 ? farms[0] : 'Multihacienda'}_${dateLabel(r.date)}.${ext}`;
};
const datePrint = (s: string) => {
  const [y, m, d] = s.split('-');
  return `${d} / ${MONTHS[Number(m) - 1]} / ${y}`;
};

let logoCache: Promise<HTMLImageElement> | null = null;
function logo() {
  logoCache ??= (async () => {
    const img = new Image();
    img.src = LOGO;
    await img.decode();
    return img;
  })().catch(e => {
    logoCache = null;
    throw e;
  });
  return logoCache;
}
const logoBytes = () => Uint8Array.from(atob(LOGO.split(',')[1]), c => c.charCodeAt(0));

export async function pdf(r: Report, opts: { draft?: boolean } = {}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  doc.setProperties({ title: `Informe diario de labores manuales ${r.number}`, subject: 'CS-LAG-for-009', creator: 'Planillas Digitales Productores CASUR' });
  const x = 6.1,
    y = 6.2,
    w = 263.4;
  const total = proportions.reduce((a, b) => a + b, 0);
  const ws = proportions.map(n => (n * w) / total);

  // Encabezado en tres bloques
  doc.setDrawColor(0);
  doc.setLineWidth(0.28);
  doc.rect(x, y, w, 9.5);
  doc.line(x + 31, y, x + 31, y + 9.5);
  doc.line(x + w - 23.5, y, x + w - 23.5, y + 9.5);
  try {
    const img = await logo();
    const lh = 7.9,
      lw = lh * (img.naturalWidth / img.naturalHeight);
    doc.addImage(img, 'PNG', x + (31 - lw) / 2, y + (9.5 - lh) / 2, lw, lh, undefined, 'FAST');
  } catch {
    throw Error('No se pudo cargar el logotipo del documento.');
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('INFORME DIARIO DE LABORES MANUALES REALIZADAS', x + 31 + (w - 54.5) / 2, y + 6.1, { align: 'center' });
  doc.setFontSize(6.5);
  doc.text(['CS-LAG-for-009', 'Marzo-2023', 'Versión N° 00'], x + w - 11.75, y + 2.6, { align: 'center' });

  // Consecutivo y fecha
  doc.rect(x, y + 9.5, w, 10);
  doc.setFontSize(9.8);
  doc.setTextColor(230, 0, 0);
  doc.text(`N° ${r.number}`, x + 2, y + 16);
  doc.setTextColor(0);
  doc.text(`Fecha: ${datePrint(r.date)}`, x + 43, y + 16);

  // Encabezados de columnas
  let yy = y + 19.5,
    xx = x;
  doc.setFontSize(7.4);
  headers.forEach((c, i) => {
    doc.rect(xx, yy, ws[i], 6.6);
    const lines = c.split('\n');
    doc.text(lines, xx + ws[i] / 2, yy + (lines.length > 1 ? 2.45 : 4.1), { align: 'center', lineHeightFactor: 0.94 });
    xx += ws[i];
  });
  yy += 6.6;

  // 28 renglones
  const rowH = 5.42;
  dataRows(r).forEach((row, rowIndex) => {
    let pos = x;
    row.forEach((value, i) => {
      doc.rect(pos, yy, ws[i], rowH);
      const centered = [0, 1, 3, 4, 5, 6, 8].includes(i);
      doc.setFont('helvetica', i === 8 ? 'bold' : 'normal');
      let font = i === 0 ? 8 : i === 8 ? 10.5 : 9.5;
      const floor = i === 7 ? 8 : 8.5;
      doc.setFontSize(font);
      while (doc.getTextWidth(value) > ws[i] - 2 && font > floor) {
        font -= 0.25;
        doc.setFontSize(font);
      }
      let text = value;
      if (doc.getTextWidth(text) > ws[i] - 2) {
        if (!opts.draft) throw Error(`El texto del renglón ${rowIndex + 1} (${headers[i].replace('\n', ' ')}) no cabe en el formato; acorte la descripción.`);
        while (text.length > 1 && doc.getTextWidth(text + '…') > ws[i] - 2) text = text.slice(0, -1);
        text += '…';
      }
      doc.text(text, centered ? pos + ws[i] / 2 : pos + 1.1, yy + 3.85, { align: centered ? 'center' : 'left' });
      pos += ws[i];
    });
    yy += rowH;
  });

  // Firmas: ELABORÓ / REVISA / APRUEBA
  const parts = [w * 0.284, w * 0.348, w * 0.368],
    labels = ['ELABORÓ', 'REVISA', 'APRUEBA'],
    roles = ['Responsable de Finca / Fiscal', 'Supervisor de Zona', 'Jefe de Zona'];
  let bx = x;
  parts.forEach((width, i) => {
    doc.setLineWidth(0.28);
    doc.rect(bx, yy, width, 16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.text(labels[i], bx + 0.8, yy + 2.4);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.6);
    if (i === 0) doc.text(r.author, bx + width / 2, yy + 7, { align: 'center' });
    doc.setLineWidth(0.18);
    doc.line(bx + width / 2 - 19, yy + 8.6, bx + width / 2 + 19, yy + 8.6);
    doc.setFontSize(7);
    doc.text(roles[i], bx + width / 2, yy + 12, { align: 'center' });
    if (i === 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.text(`CÓDIGO: ${r.authorCode}`, bx + 0.8, yy + 15);
    }
    bx += width;
  });

  if (r.status === 'anulada') {
    doc.setTextColor(220, 0, 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(64);
    doc.setGState(new (doc as any).GState({ opacity: 0.18 }));
    doc.text('ANULADA', 139.7, 125, { align: 'center', angle: 18 });
    doc.setGState(new (doc as any).GState({ opacity: 1 }));
    doc.setTextColor(0);
  }
  return doc.output('blob');
}

export async function excel(r: Report) {
  const b = new ExcelJS.Workbook();
  b.creator = 'Planillas Digitales Productores CASUR';
  const s = b.addWorksheet(r.number || 'Informe', {
    pageSetup: { paperSize: 1 as ExcelJS.PaperSize, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, margins: { left: 0.24, right: 0.24, top: 0.24, bottom: 0.24, header: 0, footer: 0 } },
    views: [{ showGridLines: false }],
  });
  for (let i = 1; i <= 40; i++) s.getColumn(i).width = 2.75;
  const border = { style: 'thin' } as const;
  const widths = [1, 4, 11, 3, 2, 2, 3, 11, 3];
  const merged = (row: number, a: number, z: number, value: ExcelJS.CellValue, opts: { size?: number; bold?: boolean; align?: 'left' | 'center'; color?: string; box?: boolean; bottom?: boolean } = {}) => {
    if (a !== z) s.mergeCells(row, a, row, z);
    const cell = s.getCell(row, a);
    cell.value = value === '' ? null : value;
    cell.font = { name: 'Arial', size: opts.size ?? 9.5, bold: opts.bold ?? false, ...(opts.color ? { color: { argb: opts.color } } : {}) };
    cell.alignment = { vertical: 'middle', horizontal: opts.align ?? 'center', wrapText: true, shrinkToFit: false, indent: opts.align === 'left' ? 0 : undefined };
    cell.border = opts.box ? { top: border, bottom: border, left: border, right: border } : opts.bottom ? { bottom: border } : {};
    return cell;
  };
  s.getRow(1).height = 28;
  s.mergeCells(1, 1, 1, 5);
  s.getCell(1, 1).border = { top: border, bottom: border, left: border, right: border };
  try {
    const bytes = logoBytes();
    const id = b.addImage({ buffer: bytes as any, extension: 'png' });
    s.addImage(id, { tl: { col: 0.55, row: 0.1 }, ext: { width: 84, height: 33.5 } } as any);
  } catch {
    throw Error('No se pudo cargar el logotipo del documento.');
  }
  merged(1, 6, 36, 'INFORME DIARIO DE LABORES MANUALES REALIZADAS', { size: 11.5, bold: true, box: true });
  merged(1, 37, 40, 'CS-LAG-for-009\nMarzo-2023\nVersión N° 00', { size: 7, bold: true, box: true });
  s.getRow(2).height = 25;
  merged(2, 1, 6, `N° ${r.number}`, { size: 10, bold: true, align: 'left', color: 'FFFF0000' });
  merged(2, 7, 40, `Fecha: ${datePrint(r.date)}${r.status === 'anulada' ? '          — PLANILLA ANULADA —' : ''}`, { size: 10, bold: true, align: 'left' });
  for (let c = 1; c <= 40; c++) {
    const cell = s.getCell(2, c);
    cell.border = { top: border, bottom: border, ...(c === 1 ? { left: border } : {}), ...(c === 40 ? { right: border } : {}) };
  }
  s.getRow(3).height = 23;
  let col = 1;
  headers.forEach((h, i) => {
    merged(3, col, col + widths[i] - 1, h, { size: i === 0 ? 7 : i === 4 || i === 5 ? 6.3 : 7.4, bold: true, box: true });
    col += widths[i];
  });
  dataRows(r).forEach((row, i) => {
    const n = i + 4;
    s.getRow(n).height = 15.4;
    let c = 1;
    row.forEach((v, j) => {
      const value = j === 8 && v !== '' ? Number(r.lines[i].quantity) : v;
      const cell = merged(n, c, c + widths[j] - 1, value, { size: j === 0 ? 8 : j === 8 ? 10.5 : 9.5, bold: j === 8, align: j === 2 || j === 7 ? 'left' : 'center', box: true });
      if (j === 8 && v !== '') cell.numFmt = '0.00';
      else if ([1, 3, 4, 5, 6].includes(j)) cell.numFmt = '@';
      c += widths[j];
    });
  });
  const footer = 32,
    groups = [
      [1, 11],
      [12, 25],
      [26, 40],
    ];
  const roles = ['Responsable de Finca / Fiscal', 'Supervisor de Zona', 'Jefe de Zona'];
  const names = ['ELABORÓ', 'REVISA', 'APRUEBA'];
  s.getRow(footer).height = 11;
  s.getRow(footer + 1).height = 14;
  s.getRow(footer + 2).height = 4;
  s.getRow(footer + 3).height = 12;
  s.getRow(footer + 4).height = 10;
  groups.forEach(([a, z], i) => {
    merged(footer, a, z, names[i], { size: 7.5, bold: true, align: 'left' });
    merged(footer + 1, a, z, i === 0 ? r.author : '', { size: 9 });
    const lineStart = a + Math.floor((z - a) * 0.22),
      lineEnd = z - Math.floor((z - a) * 0.22);
    merged(footer + 2, a, lineStart - 1, '');
    merged(footer + 2, lineStart, lineEnd, '', { bottom: true });
    merged(footer + 2, lineEnd + 1, z, '');
    merged(footer + 3, a, z, roles[i], { size: 7.5 });
    merged(footer + 4, a, z, i === 0 ? `CÓDIGO: ${r.authorCode}` : '', { size: 8, bold: true, align: 'left' });
    for (let rr = footer; rr <= footer + 4; rr++)
      for (let cc = a; cc <= z; cc++) {
        const cell = s.getCell(rr, cc);
        const before = cell.border || {};
        cell.border = { ...before, ...(rr === footer ? { top: border } : {}), ...(rr === footer + 4 ? { bottom: border } : {}), ...(cc === a ? { left: border } : {}), ...(cc === z ? { right: border } : {}) };
      }
  });
  s.pageSetup.printArea = 'A1:AN36';
  return new Blob([await b.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function download(blob: Blob, name: string) {
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 30000);
}
