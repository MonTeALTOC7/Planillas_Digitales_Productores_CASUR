import type { Report } from './db';

/** Los exportadores (jsPDF, ExcelJS) se cargan bajo demanda para que la aplicación abra rápido. */
const docs = () => import('./documents');

export async function makePdf(r: Report, draft = false) {
  return (await docs()).pdf(r, { draft });
}
export async function makeExcel(r: Report) {
  return (await docs()).excel(r);
}
export async function fileNameFor(r: Report, ext: string) {
  return (await docs()).fileName(r, ext);
}
export async function downloadBlob(blob: Blob, name: string) {
  (await docs()).download(blob, name);
}

/* ---------- pdf.js ---------- */
let pdfjs: Promise<typeof import('pdfjs-dist')> | null = null;
async function lib() {
  pdfjs ??= (async () => {
    const m = await import('pdfjs-dist');
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    m.GlobalWorkerOptions.workerSrc = worker;
    return m;
  })();
  return pdfjs;
}

export async function openPdf(blob: Blob) {
  const m = await lib();
  return m.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) } as any).promise;
}

export async function renderPage(doc: Awaited<ReturnType<typeof openPdf>>, canvas: HTMLCanvasElement, cssWidth: number) {
  const page = await doc.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const scale = (cssWidth / base.width) * ratio;
  const vp = page.getViewport({ scale });
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${(cssWidth * base.height) / base.width}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas } as any).promise;
}

/**
 * Impresión del mismo PDF en cualquier dispositivo: la página se rasteriza a ~240 ppp y se
 * imprime en carta horizontal sin márgenes. Funciona también en Android, donde los PDF en
 * iframes no se pueden imprimir.
 */
/** Rasteriza la página del PDF oficial a la resolución indicada (carta horizontal a 240 ppp = 2640 × 2040 px). */
export async function rasterizePdf(blob: Blob, dpi = 240) {
  const doc = await openPdf(blob);
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: dpi / 72 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas } as any).promise;
    return { canvas, base };
  } finally {
    void doc.loadingTask.destroy();
  }
}

/**
 * PNG del documento oficial: se genera a partir del mismo PDF (no es una captura de la interfaz).
 * Incluye la resolución (pHYs) para que se imprima en tamaño carta.
 */
export async function makePng(pdfBlob: Blob, dpi = 240): Promise<Blob> {
  const { canvas } = await rasterizePdf(pdfBlob, dpi);
  const png = await new Promise<Blob>((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(Error('No se pudo generar la imagen PNG.'))), 'image/png'));
  canvas.width = canvas.height = 0; // libera la memoria del lienzo
  return withDpi(png, dpi);
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
/** Inserta el bloque pHYs (píxeles por metro) después de IHDR. */
async function withDpi(png: Blob, dpi: number) {
  const src = new Uint8Array(await png.arrayBuffer());
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const v = new DataView(chunk.buffer);
  v.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
  v.setUint32(8, ppm);
  v.setUint32(12, ppm);
  chunk[16] = 1; // unidad: metro
  v.setUint32(17, crc32(chunk.subarray(4, 17)));
  const at = 8 + 25; // firma + IHDR
  return new Blob([src.subarray(0, at), chunk, src.subarray(at)], { type: 'image/png' });
}

export async function printPdf(blob: Blob) {
  const { canvas, base } = await rasterizePdf(blob, 240);
  const url = canvas.toDataURL('image/png');
  const root = document.createElement('div');
  root.id = 'print-root';
  const img = new Image();
  img.src = url;
  img.alt = '';
  img.style.aspectRatio = `${base.width} / ${base.height}`;
  root.appendChild(img);
  document.body.appendChild(root);
  await img.decode();
  document.body.classList.add('printing');
  const cleanup = () => {
    document.body.classList.remove('printing');
    root.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(() => document.body.classList.contains('printing') && !matchMedia('print').matches && cleanup(), 60000);
}

export type ShareResult = 'shared' | 'cancelled' | 'downloaded';
/** Comparte el PDF con Web Share API. Si no se permite compartir archivos, lo descarga. */
export async function sharePdf(blob: Blob, name: string, title: string): Promise<ShareResult> {
  const file = new File([blob], name, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, text: title });
      return 'shared';
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return 'cancelled';
      throw e;
    }
  }
  await downloadBlob(blob, name);
  return 'downloaded';
}
