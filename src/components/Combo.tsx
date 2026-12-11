import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { norm } from '../data/db';

export type ComboOption = {
  value: string;
  /** Texto principal (p. ej., código) */
  label: string;
  /** Texto descriptivo */
  detail?: string;
  /** Texto adicional solo para búsqueda */
  search?: string;
  badges?: { text: string; tone?: 'muted' | 'warn' | 'info' | 'ok' }[];
  group?: string;
  muted?: boolean;
};

/**
 * Selector híbrido: se puede escribir para buscar o desplegar la lista completa.
 * Soporta teclado (↑ ↓ Enter Esc), grupos y distintivos.
 */
export function Combo({
  label,
  value,
  options,
  onChange,
  placeholder = 'Escriba o seleccione',
  display,
  empty = 'Sin coincidencias',
  footer,
  disabled,
  clearable,
  rank,
  id,
  compact,
}: {
  label?: React.ReactNode;
  value: string;
  options: ComboOption[];
  onChange: (v: string) => void;
  placeholder?: string;
  display?: (o: ComboOption) => string;
  empty?: string;
  footer?: React.ReactNode;
  disabled?: boolean;
  clearable?: boolean;
  /** Ordena resultados para una consulta (opcional) */
  rank?: (o: ComboOption, q: string) => number;
  id?: string;
  compact?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const autoId = useId();
  const listId = `${id || autoId}-list`;
  const selected = options.find(o => o.value === value);
  const shown = selected ? (display ? display(selected) : selected.detail ? `${selected.label} — ${selected.detail}` : selected.label) : '';

  const filtered = useMemo(() => {
    const nq = norm(q.trim());
    if (!nq) return options;
    const terms = nq.split(/\s+/);
    const hits = options.filter(o => {
      const hay = norm(`${o.label} ${o.detail || ''} ${o.search || ''}`);
      return terms.every(t => hay.includes(t));
    });
    const score = (o: ComboOption) => {
      if (rank) return rank(o, nq);
      const l = norm(o.label);
      return l === nq ? 0 : l.startsWith(nq) ? 1 : norm(o.detail || '').startsWith(nq) ? 2 : 3;
    };
    return hits.map((o, i) => ({ o, s: score(o), i })).sort((a, b) => a.s - b.s || a.i - b.i).map(x => x.o);
  }, [q, options, rank]);

  useEffect(() => setActive(0), [q, open]);
  useEffect(() => {
    if (!open) return;
    const idx = q ? active : Math.max(0, filtered.findIndex(o => o.value === value));
    if (!q) setActive(idx);
    list.current?.querySelector<HTMLElement>(`[data-index="${idx}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  function pick(o: ComboOption) {
    onChange(o.value);
    setQ('');
    setOpen(false);
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive(a => {
        const n = Math.min(filtered.length - 1, a + 1);
        list.current?.querySelector<HTMLElement>(`[data-index="${n}"]`)?.scrollIntoView({ block: 'nearest' });
        return n;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(a => {
        const n = Math.max(0, a - 1);
        list.current?.querySelector<HTMLElement>(`[data-index="${n}"]`)?.scrollIntoView({ block: 'nearest' });
        return n;
      });
    } else if (e.key === 'Enter') {
      if (open && filtered[active]) {
        e.preventDefault();
        pick(filtered[active]);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.stopPropagation();
        setOpen(false);
        setQ('');
      }
    } else if (e.key === 'Tab' && open && q && filtered.length === 1) {
      pick(filtered[0]);
    }
  }

  let lastGroup: string | undefined;
  return (
    <div ref={rootRef} className={`combo ${open ? 'open' : ''} ${compact ? 'compact' : ''} ${disabled ? 'disabled' : ''} ${clearable && value && !disabled ? 'has-value' : ''}`}>
      {label && (
        <label className="field-label" htmlFor={id || autoId}>
          {label}
        </label>
      )}
      <div className="combo-control" onMouseDown={e => {
        if (disabled) return;
        if (e.target === input.current) return;
        e.preventDefault();
        if (document.activeElement !== input.current) input.current?.focus();
        else setOpen(o => !o);
      }}>
        <Search size={16} className="combo-search" aria-hidden />
        <input
          ref={input}
          id={id || autoId}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          disabled={disabled}
          value={open ? q : shown}
          title={!open && shown ? shown : undefined}
          placeholder={open && shown ? shown : placeholder}
          autoComplete="off"
          spellCheck={false}
          onFocus={() => {
            clearTimeout(blurTimer.current);
            // En teléfono, la lista se abre bajo el campo: se desplaza para que no la cubran las barras inferiores.
            if (window.matchMedia('(max-width: 900px)').matches) setTimeout(() => rootRef.current?.scrollIntoView({ block: 'start', inline: 'nearest' }), 60);
            setQ('');
            setOpen(true);
          }}
          onClick={() => setOpen(true)}
          onChange={e => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onKeyDown={onKey}
          onBlur={() => {
            clearTimeout(blurTimer.current);
            blurTimer.current = setTimeout(() => {
              setOpen(false);
              setQ('');
            }, 120);
          }}
        />
        {clearable && value && !disabled ? (
          <button type="button" className="combo-clear" aria-label="Limpiar" onMouseDown={e => {
            // No abrir la lista al limpiar: al desplazarse se perdía el clic (el botón se movía).
            e.preventDefault();
            e.stopPropagation();
          }} onClick={e => {
            e.stopPropagation();
            onChange('');
          }}>
            <X size={15} />
          </button>
        ) : null}
        <ChevronDown size={17} className="combo-chevron" aria-hidden />
      </div>
      {open && (
        <div className="combo-pop" ref={list} id={listId} role="listbox" onMouseDown={e => e.preventDefault()}>
          {filtered.length ? (
            filtered.map((o, i) => {
              const header = o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              return (
                <React.Fragment key={o.value}>
                  {header && <div className="combo-group">{header}</div>}
                  <button
                    type="button"
                    data-index={i}
                    role="option"
                    aria-selected={o.value === value}
                    className={`combo-opt ${i === active ? 'active' : ''} ${o.value === value ? 'selected' : ''} ${o.muted ? 'muted' : ''}`}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(o)}
                  >
                    <span className="opt-label">{o.label}</span>
                    {o.detail && <span className="opt-detail">{o.detail}</span>}
                    {o.badges?.map(b => (
                      <span key={b.text} className={`badge badge-${b.tone || 'muted'}`}>
                        {b.text}
                      </span>
                    ))}
                  </button>
                </React.Fragment>
              );
            })
          ) : (
            <div className="combo-empty">{empty}</div>
          )}
          {footer && <div className="combo-footer">{footer}</div>}
        </div>
      )}
    </div>
  );
}
