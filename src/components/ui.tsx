import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, CircleCheck, CircleAlert, Info, TriangleAlert } from 'lucide-react';

/* ---------- Avisos (toasts) ---------- */
type Toast = { id: number; text: string; kind: 'ok' | 'error' | 'info' | 'warn'; action?: { label: string; run: () => void }; ttl: number };
type ToastApi = (text: string, opts?: { kind?: Toast['kind']; action?: Toast['action']; ttl?: number }) => void;
const ToastCtx = createContext<ToastApi>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback<ToastApi>((text, opts = {}) => {
    const t: Toast = { id: Date.now() + Math.random(), text, kind: opts.kind || 'ok', action: opts.action, ttl: opts.ttl ?? (opts.action ? 7000 : 4200) };
    setItems(x => [...x.slice(-2), t]);
    setTimeout(() => setItems(x => x.filter(y => y.id !== t.id)), t.ttl);
  }, []);
  const Icon = { ok: CircleCheck, error: CircleAlert, info: Info, warn: TriangleAlert };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map(t => {
          const I = Icon[t.kind];
          return (
            <div key={t.id} className={`toast toast-${t.kind}`}>
              <I size={18} />
              <span>{t.text}</span>
              {t.action && (
                <button
                  className="toast-action"
                  onClick={() => {
                    t.action!.run();
                    setItems(x => x.filter(y => y.id !== t.id));
                  }}
                >
                  {t.action.label}
                </button>
              )}
              <button className="icon-btn ghost sm" aria-label="Cerrar aviso" onClick={() => setItems(x => x.filter(y => y.id !== t.id))}>
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- Diálogo modal ---------- */
export function Modal({
  title,
  subtitle,
  icon,
  onClose,
  children,
  footer,
  size = 'md',
  tone,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'full';
  tone?: 'danger';
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    const first = ref.current?.querySelector<HTMLElement>('[autofocus], input:not([role=combobox]), select, textarea, button.primary');
    setTimeout(() => first?.focus(), 30);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (!document.querySelectorAll('.modal').length || document.querySelectorAll('.modal').length <= 1) document.body.classList.remove('modal-open');
      prev?.focus?.();
    };
  }, []);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`modal modal-${size} ${tone ? `modal-${tone}` : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="modal-head">
          {icon && <div className="modal-icon">{icon}</div>}
          <div className="modal-title">
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-btn ghost" aria-label="Cerrar" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ---------- Confirmación ---------- */
type ConfirmOpts = { title: string; body?: React.ReactNode; confirm?: string; tone?: 'danger' };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const ask = useCallback((o: ConfirmOpts) => new Promise<boolean>(resolve => setState({ ...o, resolve })), []);
  const close = (v: boolean) => {
    state?.resolve(v);
    setState(null);
  };
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      {state && (
        <Modal
          size="sm"
          title={state.title}
          tone={state.tone}
          icon={state.tone === 'danger' ? <TriangleAlert size={20} /> : <Info size={20} />}
          onClose={() => close(false)}
          footer={
            <>
              <button onClick={() => close(false)}>Cancelar</button>
              <button className={state.tone === 'danger' ? 'danger' : 'primary'} onClick={() => close(true)}>
                {state.confirm || 'Confirmar'}
              </button>
            </>
          }
        >
          {state.body}
        </Modal>
      )}
    </ConfirmCtx.Provider>
  );
}

/* ---------- Menú contextual ---------- */
export type MenuItem = { label: string; icon?: React.ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean } | 'sep';
export function Menu({ trigger, items, label = 'Más acciones' }: { trigger: React.ReactNode; items: MenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight?: number }>({ top: -9999, left: 0 });
  const place = () => {
    if (!btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const vh = window.innerHeight;
    const h = menuRef.current?.scrollHeight ?? items.length * 40 + 16;
    const left = Math.max(8, Math.min(r.right - 232, window.innerWidth - 240));
    if (r.bottom + 4 + h <= vh - 8) setPos({ top: r.bottom + 4, left });
    else if (r.top - 4 - h >= 8) setPos({ top: r.top - 4 - h, left });
    else {
      // No cabe ni arriba ni abajo: se ajusta a la pantalla con desplazamiento interno.
      const maxHeight = vh - 16;
      setPos({ top: Math.max(8, Math.min(r.bottom + 4, vh - 8 - Math.min(h, maxHeight))), left, maxHeight });
    }
  };
  useLayoutEffect(() => {
    if (open) place();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    // Al desplazar la página el menú sigue a su botón; solo se cierra si el botón sale de la pantalla.
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      const r = btn.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight) return setOpen(false);
      place();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  return (
    <>
      <button
        ref={btn}
        className="icon-btn ghost"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={e => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div className="menu-layer" onMouseDown={() => setOpen(false)}>
            <div ref={menuRef} className="menu" role="menu" style={{ top: pos.top, left: pos.left, maxHeight: pos.maxHeight, overflowY: pos.maxHeight ? 'auto' : undefined }} onMouseDown={e => e.stopPropagation()}>
              {items.map((it, i) =>
                it === 'sep' ? (
                  <div key={i} className="menu-sep" />
                ) : (
                  <button
                    key={i}
                    role="menuitem"
                    disabled={it.disabled}
                    className={it.danger ? 'menu-danger' : ''}
                    onClick={() => {
                      setOpen(false);
                      it.onClick();
                    }}
                  >
                    {it.icon}
                    <span>{it.label}</span>
                  </button>
                ),
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function Field({ label, hint, children, className = '' }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function useMedia(query: string) {
  const [m, setM] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [query]);
  return m;
}

/**
 * Selecciona todo el contenido al recibir el foco para reemplazar el valor escribiendo directamente.
 * Funciona con ratón (evita que el clic deshaga la selección) y con pantallas táctiles.
 */
export const selectOnFocus = {
  onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
    const t = e.currentTarget;
    t.dataset.fresh = '1';
    t.select();
    setTimeout(() => document.activeElement === t && t.select(), 0);
  },
  onMouseUp: (e: React.MouseEvent<HTMLInputElement>) => {
    if (e.currentTarget.dataset.fresh) {
      e.preventDefault();
      delete e.currentTarget.dataset.fresh;
    }
  },
  onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
    delete e.currentTarget.dataset.fresh;
  },
};
