import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileDown, FileImage, FileSpreadsheet, Maximize2, Printer, Share2, X, ZoomIn, ZoomOut, LoaderCircle, TriangleAlert } from 'lucide-react';
import { dateLabel, type Report } from '../data/db';
import { openPdf, renderPage } from '../data/outputs';
import type { OutputKind } from './Editor';

/**
 * Visor integrado: muestra exactamente el PDF que se descarga o imprime (renderizado con pdf.js).
 */
export function Preview({ report, blob, provisional, error, onClose, onAction }: { report: Report; blob: Blob | null; provisional: boolean; error?: string; onClose: () => void; onAction: (k: Exclude<OutputKind, 'preview'>) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [doc, setDoc] = useState<Awaited<ReturnType<typeof openPdf>> | null>(null);
  const [busy, setBusy] = useState(true);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('modal-open');
    };
  }, []);
  useEffect(() => {
    let alive = true;
    setBusy(true);
    if (!blob) return;
    openPdf(blob).then(d => alive && setDoc(d));
    return () => {
      alive = false;
    };
  }, [blob]);
  useEffect(() => {
    const ro = new ResizeObserver(() => setWidth(stage.current?.clientWidth || 0));
    if (stage.current) ro.observe(stage.current);
    return () => ro.disconnect();
  }, []);
  const fitWidth = Math.max(280, width - 32);
  const cssWidth = zoom === 'fit' ? fitWidth : Math.round(1056 * zoom);
  useEffect(() => {
    if (!doc || !canvas.current || !width) return;
    let alive = true;
    const t = setTimeout(() => {
      renderPage(doc, canvas.current!, cssWidth).then(() => alive && setBusy(false));
    }, 40);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [doc, cssWidth, width]);

  const pct = Math.round((cssWidth / 1056) * 100);
  const step = (d: number) => setZoom(z => Math.min(3, Math.max(0.3, Math.round(((z === 'fit' ? fitWidth / 1056 : z) + d) * 10) / 10)));

  return createPortal(
    <div className="viewer" role="dialog" aria-modal="true" aria-label={`Vista previa ${report.number}`}>
      <div className="viewer-bar">
        <div className="viewer-title">
          <strong>{report.number || 'Borrador'}</strong>
          <span>
            {dateLabel(report.date)} · {report.lines.length} registros · Carta horizontal
          </span>
        </div>
        <div className="viewer-zoom">
          <button className="icon-btn" aria-label="Reducir" onClick={() => step(-0.1)}>
            <ZoomOut size={18} />
          </button>
          <button className="zoom-val" onClick={() => setZoom('fit')} title="Ajustar al ancho">
            {pct}%
          </button>
          <button className="icon-btn" aria-label="Ampliar" onClick={() => step(0.1)}>
            <ZoomIn size={18} />
          </button>
          <button className="icon-btn hide-sm" aria-label="Ajustar al ancho" onClick={() => setZoom('fit')}>
            <Maximize2 size={17} />
          </button>
        </div>
        <div className="viewer-actions">
          <button className="primary" onClick={() => onAction('pdf')}>
            <FileDown size={17} /> <span>Descargar PDF</span>
          </button>
          <button onClick={() => onAction('print')}>
            <Printer size={17} /> <span>Imprimir</span>
          </button>
          <button onClick={() => onAction('png')}>
            <FileImage size={17} /> <span>PNG</span>
          </button>
          <button onClick={() => onAction('xlsx')}>
            <FileSpreadsheet size={17} /> <span>Excel</span>
          </button>
          <button onClick={() => onAction('share')}>
            <Share2 size={17} /> <span>Compartir</span>
          </button>
          <button className="icon-btn viewer-close" aria-label="Cerrar vista previa" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
      </div>
      {provisional && (
        <div className="viewer-note">
          <TriangleAlert size={16} /> Planilla sin guardar: el número {report.number} es provisional. Al descargar, imprimir, exportar o compartir se guarda primero y se asigna el consecutivo definitivo.
        </div>
      )}
      <div className="viewer-stage" ref={stage}>
        {error ? (
          <div className="viewer-error">
            <TriangleAlert size={22} />
            <span>{error}</span>
          </div>
        ) : (
          <div className="paper" style={{ width: cssWidth }}>
            <canvas ref={canvas} aria-label="Documento PDF" />
            {busy && (
              <div className="paper-loading">
                <LoaderCircle className="spin" size={26} /> Generando documento…
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
