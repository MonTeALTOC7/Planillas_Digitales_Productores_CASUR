import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen, RotateCcw } from 'lucide-react';

export const CAPTURE_MIN = 280;
export const CAPTURE_MAX = 500;
export const CAPTURE_DEFAULT = 350;
const KEY = 'casur.capture.panel.v1';

type PanelPref = { width: number; collapsed: boolean };
const clamp = (w: number) => Math.min(CAPTURE_MAX, Math.max(CAPTURE_MIN, Math.round(w)));

function readPref(): PanelPref {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { width: Number.isFinite(p.width) ? clamp(p.width) : CAPTURE_DEFAULT, collapsed: !!p.collapsed };
  } catch {
    return { width: CAPTURE_DEFAULT, collapsed: false };
  }
}

/** Preferencia del panel de captura (ancho y contraído), guardada en este dispositivo. */
export function usePanelPref() {
  const [pref, setPref] = useState<PanelPref>(readPref);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(pref));
    } catch {}
  }, [pref]);
  return [pref, setPref] as const;
}

/**
 * Separador vertical ajustable entre el panel de captura y la planilla.
 * Ratón y táctil: arrastrar. Teclado: ← → (Mayús = pasos largos), Inicio/Fin, Entrar para contraer,
 * doble clic o tecla «0» para restablecer el ancho predeterminado.
 */
export function Splitter({ pref, setPref }: { pref: PanelPref; setPref: React.Dispatch<React.SetStateAction<PanelPref>> }) {
  const drag = useRef<{ x: number; w: number; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const setWidth = useCallback((w: number) => setPref(p => ({ ...p, width: clamp(w), collapsed: false })), [setPref]);
  const reset = () => setPref({ width: CAPTURE_DEFAULT, collapsed: false });
  const toggle = () => setPref(p => ({ ...p, collapsed: !p.collapsed }));

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button') || pref.collapsed) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: pref.width, id: e.pointerId };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setWidth(d.w + (e.clientX - d.x));
  };
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
  };
  useEffect(() => {
    document.body.classList.toggle('resizing', dragging);
    return () => document.body.classList.remove('resizing');
  }, [dragging]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return; // teclas sobre los botones internos
    const step = e.shiftKey ? 48 : 16;
    const map: Record<string, () => void> = {
      ArrowLeft: () => setWidth(pref.width - step),
      ArrowRight: () => setWidth(pref.width + step),
      Home: () => setWidth(CAPTURE_MIN),
      End: () => setWidth(CAPTURE_MAX),
      Enter: toggle,
      ' ': toggle,
      '0': reset,
    };
    const fn = map[e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  };

  return (
    <div
      className={`splitter ${dragging ? 'dragging' : ''} ${pref.collapsed ? 'collapsed' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Ancho del panel de captura"
      aria-valuemin={CAPTURE_MIN}
      aria-valuemax={CAPTURE_MAX}
      aria-valuenow={pref.collapsed ? 0 : pref.width}
      aria-valuetext={pref.collapsed ? 'Panel de captura contraído' : `${pref.width} píxeles`}
      aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter 0"
      tabIndex={0}
      title={pref.collapsed ? 'Mostrar panel de captura' : 'Arrastre para ajustar · doble clic para restablecer'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onClick={e => pref.collapsed && !(e.target as HTMLElement).closest('button') && toggle()}
      onDoubleClick={e => !(e.target as HTMLElement).closest('button') && (pref.collapsed ? toggle() : reset())}
      onKeyDown={onKeyDown}
    >
      <div className="splitter-tools">
        <button type="button" className="splitter-btn" aria-label={pref.collapsed ? 'Mostrar panel de captura' : 'Contraer panel de captura'} title={pref.collapsed ? 'Mostrar panel de captura' : 'Contraer panel de captura'} onClick={toggle}>
          {pref.collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
        {!pref.collapsed && pref.width !== CAPTURE_DEFAULT && (
          <button type="button" className="splitter-btn" aria-label="Restablecer ancho predeterminado" title="Restablecer ancho predeterminado" onClick={reset}>
            <RotateCcw size={13} />
          </button>
        )}
      </div>
      <span className="splitter-grip" aria-hidden />
      {pref.collapsed && (
        <span className="splitter-label" aria-hidden>
          Captura
        </span>
      )}
    </div>
  );
}
