import { Splitter, usePanelPref } from '../components/Splitter';
import { DragHandle, SortableArea, SortableItem } from '../components/Sortable';
import { remesaOf, type NextInfo, type Remesa } from '../data/numbering';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ArrowUpDown, Ban, Check, ClipboardList, Copy, Ellipsis, Eraser, Eye, FileDown, FileImage, FileSpreadsheet, FilePlus2, Pencil, Plus, Printer, RotateCcw,
  Save, Search, Share2, Trash2, TriangleAlert, Undo2, UserRound, Users, X,
} from 'lucide-react';
import { dateLabel, lineWorkerCode, norm, sameLine, serviceKey, uid, type Line, type Report, type Service, type Worker } from '../data/db';
import { farmOptions, laborOptions, lotOptions, responsibleOptions, serviceOptions, isLotInactive, type Data } from '../data/store';
import { Combo } from '../components/Combo';
import { officialName, applyLabor, applyService, findActiveService, isActive, isHistoric, normalizeCapture, recoverDisplaced, restoreOfficial, validateLineCoding, type Coding } from '../data/coding';
import { Field, Menu, Modal, selectOnFocus, useConfirm, useMedia, useToast } from '../components/ui';
import { db } from '../data/db';

export const MAX_LINES = 28;
type Capture = { farm: string; lot: string; labor: string; service: string; activity: string; quantity: string; displaced?: string; qtyUnit?: string };
const capCoding = (c: Capture): Coding => {
  const [, sap = '', unit = ''] = c.service.split('|');
  return { labor: c.labor, sap, unit, activity: c.activity, quantity: c.quantity, displaced: c.displaced, qtyUnit: c.qtyUnit };
};
const fromCoding = (c: Capture, k: Coding): Capture => ({ ...c, labor: k.labor, service: k.sap ? serviceKey(k) : '', activity: k.activity, quantity: k.quantity, displaced: k.displaced, qtyUnit: k.qtyUnit });
const CAPTURE_KEY = 'casur.capture.v2';

export type OutputKind = 'preview' | 'pdf' | 'png' | 'xlsx' | 'print' | 'share';
type Props = {
  data: Data;
  draft: Report;
  setDraft: (r: Report | ((r: Report) => Report)) => void;
  dirty: boolean;
  nextNumber: string;
  next?: NextInfo | null;
  /** Modo central: el servidor asigna el consecutivo al guardar. */
  central?: boolean;
  /** Guardada sin conexión, en espera de número oficial. */
  pendingSaved?: boolean;
  saving: boolean;
  onSave: () => Promise<Report | null>;
  onOutput: (k: OutputKind) => void;
  onNew: () => void;
  onAddResponsible: () => void;
};

export const cleanQty = (v: string) => v.replace(',', '.').replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');

export function Editor(p: Props) {
  const { data, draft, setDraft } = p;
  const toast = useToast();
  const confirm = useConfirm();
  const mobile = useMedia('(max-width: 900px)');
  const [pane, setPane] = useState<'captura' | 'planilla'>('captura');
  const [panel, setPanel] = usePanelPref();
  const readOnly = draft.status === 'anulada';

  /* ---- Captura ---- */
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [cap, setCap] = useState<Capture>(() => {
    try {
      return { farm: '', lot: '', labor: '', service: '', activity: '', quantity: '', ...JSON.parse(localStorage.getItem(CAPTURE_KEY) || '{}') };
    } catch {
      return { farm: '', lot: '', labor: '', service: '', activity: '', quantity: '' };
    }
  });
  useEffect(() => localStorage.setItem(CAPTURE_KEY, JSON.stringify(cap)), [cap]);
  // Valores predeterminados al estar listos los catálogos
  useEffect(() => {
    if (!data.ready) return;
    setCap(c => {
      const farm = data.farms.find(f => f.code === c.farm) ? c.farm : data.settings.defaultFarm || '993';
      const f = data.farms.find(x => x.code === farm);
      const lot = f?.lots.includes(c.lot) ? c.lot : '';
      // Preferencias antiguas: nunca deben producir combinaciones incompatibles ni servicios inactivos.
      const n = normalizeCapture(data.services, c.labor, c.service);
      return { ...c, farm, lot, labor: n.labor, service: n.service, activity: n.service ? c.activity : '', quantity: n.cleared ? '' : c.quantity };
    });
  }, [data.ready, data.farms.length, data.services.length]);

  const activeWorkers = data.workers.filter(w => w.active);
  const shownWorkers = activeWorkers.filter(w => norm(`${w.code} ${w.shortCode} ${w.name} ${w.fullName}`).includes(norm(query.trim())));
  const farm = data.farms.find(f => f.code === cap.farm);
  const service = data.services.find(s => serviceKey(s) === cap.service);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    draft.lines.forEach(l => m.set(l.worker.code, (m.get(l.worker.code) || 0) + 1));
    return m;
  }, [draft.lines]);
  const fo = useMemo(() => farmOptions(data.farms), [data.farms]);
  const lo = useMemo(() => lotOptions(farm), [farm]);
  const lab = useMemo(() => laborOptions(data.services), [data.services]);
  const so = useMemo(() => serviceOptions(data.services, cap.labor), [data.services, cap.labor]);
  const ro = useMemo(() => responsibleOptions(data.responsibles, draft.authorCode), [data.responsibles, draft.authorCode]);

  function chooseFarm(code: string) {
    setCap(c => {
      const f = data.farms.find(x => x.code === code);
      return { ...c, farm: code, lot: f?.lots.includes(c.lot) ? c.lot : '' };
    });
  }
  const qtyRef = useRef<HTMLInputElement>(null);
  /** Aplica un cambio de codificación (labor/servicio) en una sola operación; si la UM cambió, pide la cantidad. */
  function recode(next: Coding) {
    const prev = capCoding(cap);
    setCap(c => fromCoding(c, next));
    if (next.sap && !next.quantity && next.unit !== prev.unit) setTimeout(() => qtyRef.current?.focus(), 30);
  }
  const chooseLabor = (code: string) => recode(applyLabor(data.services, capCoding(cap), code));
  const chooseService = (key: string) => recode(applyService(data.services, capCoding(cap), data.services.find(x => serviceKey(x) === key && isActive(x))));

  function add() {
    if (readOnly) return;
    const problems: string[] = [];
    if (!selected.length) problems.push('seleccione al menos un trabajador');
    if (!farm) problems.push('elija la hacienda');
    if (!cap.lot) problems.push('elija la suerte');
    if (!service || !findActiveService(data.services, service)) problems.push('elija un servicio SAP vigente (labor + SAP + UM)');
    if (!cap.activity.trim()) problems.push('escriba el nombre de la actividad');
    if (cap.quantity === '' || !Number.isFinite(Number(cap.quantity)) || Number(cap.quantity) < 0) problems.push('digite una cantidad válida');
    if (problems.length) {
      toast(`Para agregar: ${problems.join(', ')}.`, { kind: 'error' });
      return;
    }
    const free = MAX_LINES - draft.lines.length;
    if (selected.length > free) {
      toast(free ? `Solo quedan ${free} renglones disponibles de ${MAX_LINES}. Reduzca la selección o cree otra planilla.` : `La planilla ya tiene ${MAX_LINES} renglones. Cree otra planilla.`, { kind: 'error' });
      return;
    }
    const chosen = selected.map(code => data.workers.find(w => w.code === code)).filter(Boolean) as Worker[];
    const lines: Line[] = chosen.map(w => ({
      uid: uid(),
      worker: { code: w.code, shortCode: w.shortCode, name: w.name, fullName: w.fullName },
      farm: cap.farm,
      lot: cap.lot,
      labor: service!.labor,
      sap: service!.sap,
      unit: service!.unit,
      activity: cap.activity.trim(),
      quantity: Number(cap.quantity).toFixed(Math.max(2, (cap.quantity.split('.')[1] || '').length)),
    }));
    const dupes = lines.filter(l => draft.lines.some(x => sameLine(x, l))).length;
    setDraft(r => ({ ...r, lines: [...r.lines, ...lines] }));
    setSelected([]);
    toast(`${lines.length} ${lines.length === 1 ? 'registro agregado' : 'registros agregados'}${dupes ? ` · ${dupes} idéntico${dupes > 1 ? 's' : ''} a renglones existentes` : ''}.`, {
      kind: dupes ? 'warn' : 'ok',
      action: mobile ? { label: 'Ver planilla', run: () => setPane('planilla') } : undefined,
    });
  }

  /* ---- Renglones ---- */
  const [rowSel, setRowSel] = useState<string[]>([]);
  const [history, setHistory] = useState<Line[][]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  // El aviso «Deshacer» debe usar el historial más reciente.
  const undoRef = useRef<() => void>(() => undefined);
  const keyed = useMemo(() => draft.lines.map(l => (l.uid ? l : { ...l, uid: uid() })), [draft.lines]);
  useEffect(() => {
    if (draft.lines.some(l => !l.uid)) setDraft(r => ({ ...r, lines: r.lines.map(l => (l.uid ? l : { ...l, uid: uid() })) }));
  }, [draft.lines]);
  useEffect(() => setRowSel(s => s.filter(u => draft.lines.some(l => l.uid === u))), [draft.lines]);
  useEffect(() => {
    setHistory([]);
    setRowSel([]);
  }, [draft.id, draft.number]);

  const dupIdx = useMemo(() => new Set(keyed.map((l, i) => (keyed.some((x, j) => j < i && sameLine(x, l)) ? i : -1)).filter(i => i >= 0)), [keyed]);

  const commit = (lines: Line[], undoable = false) => {
    if (undoable) setHistory(h => [...h.slice(-19), draft.lines]);
    setDraft(r => ({ ...r, lines }));
  };
  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory(h => h.slice(0, -1));
    setDraft(r => ({ ...r, lines: prev }));
    toast('Se restableció el cambio anterior.', { kind: 'info' });
  };
  undoRef.current = undo;
  const updateLine = (i: number, patch: Partial<Line>) => commit(draft.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  /** Mueve un renglón a otra posición (arrastre, teclado, subir/bajar o «Mover a…»). Se puede deshacer. */
  const moveTo = (from: number, to: number, announce = true) => {
    if (from === to || from < 0 || to < 0 || from >= draft.lines.length || to >= draft.lines.length) return;
    const lines = [...draft.lines];
    const [row] = lines.splice(from, 1);
    lines.splice(to, 0, row);
    commit(lines, true);
    if (announce) toast(`Renglón ${from + 1} movido a la posición ${to + 1}.`, { kind: 'info', ttl: 3500, action: { label: 'Deshacer', run: () => undoRef.current() } });
  };
  const move = (i: number, d: number) => moveTo(i, i + d, false);
  const [moving, setMoving] = useState<number | null>(null);
  const duplicate = (i: number) => {
    if (draft.lines.length >= MAX_LINES) return toast(`Máximo ${MAX_LINES} renglones por planilla.`, { kind: 'error' });
    const lines = [...draft.lines];
    lines.splice(i + 1, 0, { ...structuredClone(lines[i]), uid: uid() });
    commit(lines, true);
    toast(`Renglón ${i + 1} duplicado como renglón ${i + 2}. Edítelo según necesite.`, { kind: 'info' });
  };
  const removeRows = (uids: string[], label: string) => {
    commit(draft.lines.filter(l => !uids.includes(l.uid!)), true);
    toast(label, { kind: 'info', action: { label: 'Deshacer', run: () => undoRef.current() } });
  };

  async function clearAll() {
    if (!draft.lines.length) return;
    if (!(await confirm({ title: 'Eliminar todos los renglones', body: <p>Se quitarán los {draft.lines.length} renglones de esta planilla en edición. Los trabajadores permanecen en el catálogo y las demás planillas no se modifican. Podrá deshacer la acción mientras siga editando.</p>, confirm: 'Eliminar renglones', tone: 'danger' })))
      return;
    commit([], true);
    toast('Se eliminaron todos los renglones.', { kind: 'info', action: { label: 'Deshacer', run: () => undoRef.current() } });
  }

  const allSel = rowSel.length > 0 && rowSel.length === keyed.length;
  const total = draft.lines.length;
  const numberShown = draft.number || (p.central ? (p.pendingSaved ? 'Pendiente' : 'Por asignar') : p.nextNumber || '—');
  const exhausted = !draft.number && !p.central && !!p.next?.exhausted;
  // Página física de control interno (nunca se imprime en los documentos).
  const pageInfo = draft.number
    ? draft.page
      ? { page: draft.page, total: (data.settings.remesas as Remesa[] | undefined)?.find(x => x.id === draft.remesaId)?.totalPages }
      : (() => {
          const m = remesaOf((data.settings.remesas as Remesa[]) || [], draft.number);
          return m ? { page: m.page, total: m.remesa.totalPages } : null;
        })()
    : p.next?.page && !p.central
      ? { page: p.next.page, total: p.next.remesa.totalPages }
      : null;

  /* ---- Encabezado de la planilla ---- */
  const header = (
    <section className="card sheet-header">
      <div className="hdr-number">
        <span className="eyebrow">Consecutivo</span>
        <strong className="doc-number">{numberShown}</strong>
        {exhausted ? (
          <span className="chip chip-danger" title="Registre una nueva remesa en Catálogos → Configuración">Remesa agotada</span>
        ) : (
          <span className={`chip ${draft.number ? (readOnly ? 'chip-danger' : 'chip-ok') : p.pendingSaved ? 'chip-warn' : 'chip-muted'}`}>{draft.number ? (readOnly ? 'Anulada' : p.dirty ? 'Cambios sin guardar' : 'Guardada') : p.pendingSaved ? (p.dirty ? 'Pendiente · cambios sin guardar' : 'Guardada sin número · pendiente') : p.central ? 'Lo asigna el servidor al guardar' : 'Se asigna al guardar'}</span>
        )}
        {pageInfo && (
          <span className="hdr-page" title="Página física de la remesa. Control interno: no aparece en PDF, Excel ni PNG.">
            Página {pageInfo.page}
            {pageInfo.total ? ` de ${pageInfo.total}` : ''}
          </span>
        )}
      </div>
      <Field label="Fecha" className="hdr-date" hint={dateLabel(draft.date)}>
        <input type="date" value={draft.date} disabled={readOnly} onChange={e => e.target.value && setDraft(r => ({ ...r, date: e.target.value }))} />
      </Field>
      <div className="hdr-resp">
        <Combo
          label="Responsable (elaboró)"
          value={draft.authorCode}
          options={ro}
          disabled={readOnly}
          display={o => `${o.label} — ${o.detail}`}
          onChange={code => {
            const r = data.responsibles.find(x => x.code === code);
            if (!r) return;
            setDraft(d => ({ ...d, author: r.name, authorCode: r.code }));
            db.settings.put({ key: 'lastResponsible', value: r.code });
          }}
          footer={
            <button type="button" className="link-btn" onClick={p.onAddResponsible}>
              <Plus size={15} /> Agregar responsable
            </button>
          }
        />
      </div>
      {!mobile && (
        <button className="hdr-new ghost" onClick={p.onNew} title="Iniciar una nueva planilla">
          <FilePlus2 size={17} /> Nueva
        </button>
      )}
      <div className="hdr-count">
        <span className="eyebrow">Registros</span>
        <strong>
          {total}
          <small> / {MAX_LINES}</small>
        </strong>
        <div className="meter" aria-hidden>
          <span style={{ width: `${(total / MAX_LINES) * 100}%` }} className={total >= MAX_LINES ? 'full' : ''} />
        </div>
      </div>
    </section>
  );

  /* ---- Panel de captura ---- */
  const capture = (
    <section className="card capture">
      <h2 className="sr-only">Captura de labores</h2>
      <div className="capture-body">
        <div className="step step-workers">
          <div className="step-head">
            <span className="step-n">1</span>
            <h3>Trabajadores</h3>
            <span className={`sel-count ${selected.length ? 'on' : ''}`}>
              {selected.length} de {activeWorkers.length} seleccionados
            </span>
          </div>
          <div className="search-box">
            <Search size={16} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar por nombre, apellido o código" aria-label="Buscar trabajadores" />
            {query && (
              <button className="icon-btn ghost sm" aria-label="Limpiar búsqueda" onClick={() => setQuery('')}>
                <X size={15} />
              </button>
            )}
          </div>
          <div className="sel-actions">
            <button className="link-btn" onClick={() => setSelected(s => [...new Set([...s, ...shownWorkers.map(w => w.code)])])} disabled={!shownWorkers.length}>
              <Check size={15} /> Seleccionar todos{query ? ' (filtrados)' : ''}
            </button>
            <button className="link-btn" onClick={() => setSelected([])} disabled={!selected.length}>
              <X size={15} /> Deseleccionar todos
            </button>
          </div>
          <div className="worker-list" role="listbox" aria-multiselectable="true" aria-label="Trabajadores disponibles">
            {shownWorkers.map(w => {
              const on = selected.includes(w.code);
              const n = counts.get(w.code) || 0;
              return (
                <button
                  key={w.code}
                  title={`${w.fullName} · ${w.code}`}
                  role="option"
                  aria-selected={on}
                  className={`worker ${on ? 'on' : ''}`}
                  onClick={() => setSelected(s => (on ? s.filter(x => x !== w.code) : [...s, w.code]))}
                >
                  <span className="check">{on && <Check size={14} strokeWidth={3} />}</span>
                  <span className="w-main">
                    <span className="w-name">{w.name}</span>
                    <span className="w-meta">
                      <b>{w.shortCode}</b> · {w.code}
                      <span className="w-full"> · {w.fullName}</span>
                    </span>
                  </span>
                  {n > 0 && <span className="w-count" title={`${n} registro(s) en esta planilla`}>{n}</span>}
                </button>
              );
            })}
            {!activeWorkers.length && (
              <div className="empty-mini">
                <Users size={20} />
                <span>No hay trabajadores activos. Active el catálogo institucional en Catálogos → Configuración.</span>
              </div>
            )}
            {activeWorkers.length > 0 && !shownWorkers.length && <div className="empty-mini">Ningún trabajador coincide con «{query}».</div>}
          </div>
        </div>

        <div className="step">
          <div className="step-head">
            <span className="step-n">2</span>
            <h3>Ubicación</h3>
          </div>
          <div className="grid-2">
            <Combo label="Hacienda" value={cap.farm} options={fo} onChange={chooseFarm} display={o => `${o.label} — ${o.detail}`} placeholder="Código o nombre" />
            <Combo
              label="Suerte"
              value={cap.lot}
              options={lo}
              onChange={v => setCap(c => ({ ...c, lot: v }))}
              display={o => `${o.label}${isLotInactive(farm, o.value) ? ' · inactiva' : ''}`}
              placeholder={farm ? `${farm.lots.length} suertes` : 'Elija hacienda'}
              disabled={!farm}
              rank={(o, q) => (norm(o.label) === q ? 0 : norm(o.label).startsWith(q) ? 1 : 2)}
            />
          </div>
        </div>

        <div className="step">
          <div className="step-head">
            <span className="step-n">3</span>
            <h3>Labor y servicio</h3>
          </div>
          <div className="grid-2 labor-grid">
            <Combo label="Labor" value={cap.labor} options={lab} onChange={chooseLabor} display={o => `${o.label} — ${o.detail}`} placeholder="Código o descripción" clearable />
            <Combo
              label="Servicio SAP"
              value={cap.service}
              options={so}
              onChange={chooseService}
              display={o => `${o.label} — ${o.detail}`}
              placeholder={cap.labor ? 'Servicios de la labor' : 'Código SAP o nombre'}
              clearable
              empty={cap.labor ? 'Esta labor no tiene servicios vigentes' : 'Sin coincidencias'}
              footer={
                cap.labor ? (
                  <button type="button" className="link-btn sm" onClick={() => chooseLabor('')}>
                    Limpiar labor y buscar en todos los servicios
                  </button>
                ) : undefined
              }
            />
          </div>
          {service && (
            <div className="svc-summary">
              <span className="badge badge-info">{service.labor}</span>
              <span>{service.laborName}</span>
              <span className="sep">·</span>
              <span className="mono">{service.sap}</span>
              <span className="badge badge-muted">{service.unit}</span>
            </div>
          )}
          <div className="act-qty">
          <Field
            className="act-field"
            label="Nombre de la actividad"
            hint={<ActivityHint services={data.services} c={capCoding(cap)} onChange={k => setCap(c => fromCoding(c, k))} />}
          >
            <input value={cap.activity} onChange={e => setCap(c => ({ ...c, activity: e.target.value }))} placeholder="Ej.: Limpieza conductores" maxLength={45} />
          </Field>
            <Field label="Cantidad" className="qty-field">
              <div className="qty-input">
                <input ref={qtyRef} {...selectOnFocus} inputMode="decimal" value={cap.quantity} onChange={e => setCap(c => ({ ...c, quantity: cleanQty(e.target.value), qtyUnit: undefined }))} placeholder="0.00" aria-label="Cantidad" onKeyDown={e => e.key === 'Enter' && add()} />
                <span className="unit">{service?.unit || 'UM'}</span>
              </div>
            </Field>
          </div>
        </div>
      </div>
      <div className="capture-foot">
        <button className="primary lg block" onClick={add} disabled={readOnly}>
          <Plus size={19} />
          {selected.length > 1 ? `Agregar ${selected.length} registros` : selected.length === 1 ? 'Agregar 1 registro' : 'Agregar registros'}
        </button>
      </div>
    </section>
  );

  /* ---- Tabla / tarjetas ---- */
  const toolbar = (
    <div className="sheet-toolbar">
      {!mobile && (
        <label className="chk" title="Seleccionar todos los renglones">
          <input type="checkbox" checked={allSel} disabled={!keyed.length || readOnly} onChange={e => setRowSel(e.target.checked ? keyed.map(l => l.uid!) : [])} />
        </label>
      )}
      <div className="toolbar-title">
        <h2>Detalle de la planilla</h2>
        <span className="muted">{rowSel.length ? `${rowSel.length} seleccionados` : `${total} de ${MAX_LINES} registros · ${new Set(draft.lines.map(l => l.worker.code)).size} trabajadores`}</span>
      </div>
      <div className="toolbar-actions">
        {rowSel.length > 0 && (
          <button className="danger-ghost" onClick={() => removeRows(rowSel, `${rowSel.length} renglones eliminados.`)}>
            <Trash2 size={16} /> Eliminar ({rowSel.length})
          </button>
        )}
        <button className="ghost" onClick={undo} disabled={!history.length} title="Deshacer">
          <Undo2 size={16} /> <span className="hide-sm">Deshacer</span>
        </button>
        <button className="ghost" onClick={clearAll} disabled={!total || readOnly} title="Eliminar todos los renglones">
          <Eraser size={16} /> <span className="hide-sm">Vaciar</span>
        </button>
      </div>
    </div>
  );

  const farmName = (code: string) => data.farms.find(f => f.code === code)?.name || '';
  const rowMenu = (i: number) => [
    { label: 'Editar', icon: <Pencil size={16} />, onClick: () => setEditing(i) },
    { label: 'Duplicar', icon: <Copy size={16} />, onClick: () => duplicate(i), disabled: total >= MAX_LINES },
    { label: 'Mover hacia arriba', icon: <ArrowUp size={16} />, onClick: () => move(i, -1), disabled: i === 0 },
    { label: 'Mover hacia abajo', icon: <ArrowDown size={16} />, onClick: () => move(i, 1), disabled: i === total - 1 },
    { label: 'Mover a posición…', icon: <ArrowUpDown size={16} />, onClick: () => setMoving(i), disabled: total < 2 },
    'sep' as const,
    { label: 'Eliminar', icon: <Trash2 size={16} />, danger: true, onClick: () => removeRows([keyed[i].uid!], `Renglón ${i + 1} eliminado.`) },
  ];

  const table = (
    <div className="table-wrap">
      <table className="sheet-table">
        <thead>
          <tr>
            <th className="c-chk" />
            <th className="c-n">N°</th>
            <th>Trabajador</th>
            <th className="c-loc">Hac. · Suerte</th>
            <th className="c-svc">Labor · SAP</th>
            <th>Nombre de la actividad</th>
            <th className="c-qty">Cantidad</th>
            <th className="c-act">Acciones</th>
          </tr>
        </thead>
        <tbody>
          <SortableArea ids={keyed.map(l => l.uid!)} onMove={moveTo} disabled={readOnly}>
          {keyed.map((l, i) => {
            const on = rowSel.includes(l.uid!);
            const f = data.farms.find(x => x.code === l.farm);
            return (
              <SortableItem as="tr" id={l.uid!} key={l.uid} disabled={readOnly} className={`${on ? 'on' : ''} ${dupIdx.has(i) ? 'dup' : ''}`}>
                {h => (
                <>
                <td className="c-chk">
                  <input type="checkbox" aria-label={`Seleccionar renglón ${i + 1}`} checked={on} disabled={readOnly} onChange={e => setRowSel(s => (e.target.checked ? [...s, l.uid!] : s.filter(x => x !== l.uid)))} />
                </td>
                <td className="c-n">
                  <span className="n-cell">
                    {!readOnly && <DragHandle h={h} label={`Arrastrar renglón ${i + 1}`} />}
                    <span>{i + 1}</span>
                  </span>
                </td>
                <td>
                  <div className="t-worker">
                    <strong>{l.worker.name}</strong>
                    <span>
                      {lineWorkerCode(l)}
                      {dupIdx.has(i) && (
                        <em className="dup-flag" title="Renglón idéntico a otro de la planilla">
                          <TriangleAlert size={12} /> Duplicado
                        </em>
                      )}
                    </span>
                  </div>
                </td>
                <td className="c-loc" title={`${l.farm} — ${farmName(l.farm)} · suerte ${l.lot}${isLotInactive(f, l.lot) ? ' (inactiva)' : ''}`}>
                  <span className="loc">
                    {l.farm}
                    <i>·</i>
                    {l.lot}
                    {isLotInactive(f, l.lot) && <em className="dot-warn" />}
                  </span>
                </td>
                <td className="c-svc">
                  <span className="svc">
                    <b>{l.labor}</b> {l.sap}
                  </span>
                </td>
                <td>
                  <input className="cell-input" aria-label={`Actividad ${i + 1}`} value={l.activity} disabled={readOnly} maxLength={45} onChange={e => updateLine(i, { activity: e.target.value })} />
                </td>
                <td className="c-qty">
                  <div className="cell-qty">
                    <input aria-label={`Cantidad ${i + 1}`} inputMode="decimal" value={l.quantity} disabled={readOnly} onChange={e => updateLine(i, { quantity: cleanQty(e.target.value) })} onFocus={selectOnFocus.onFocus} onMouseUp={selectOnFocus.onMouseUp} onBlur={e => (selectOnFocus.onBlur(e), e.target.value !== '' && Number.isFinite(Number(e.target.value)) && updateLine(i, { quantity: Number(e.target.value).toFixed(Math.max(2, (e.target.value.split('.')[1] || '').length)) }))} />
                    <small>{l.unit}</small>
                  </div>
                </td>
                <td className="c-act">
                  {!readOnly && (
                    <div className="row-actions">
                      <button className="icon-btn ghost" title="Editar" aria-label={`Editar renglón ${i + 1}`} onClick={() => setEditing(i)}>
                        <Pencil size={16} />
                      </button>
                      <button className="icon-btn ghost rx-wide" title="Duplicar" aria-label={`Duplicar renglón ${i + 1}`} onClick={() => duplicate(i)} disabled={total >= MAX_LINES}>
                        <Copy size={16} />
                      </button>
                      <button className="icon-btn ghost danger-icon rx-wide" title="Eliminar" aria-label={`Eliminar renglón ${i + 1}`} onClick={() => removeRows([l.uid!], `Renglón ${i + 1} eliminado.`)}>
                        <Trash2 size={16} />
                      </button>
                      <Menu
                        trigger={<Ellipsis size={17} />}
                        label={`Más acciones del renglón ${i + 1}`}
                        items={[
                          { label: 'Subir', icon: <ArrowUp size={16} />, onClick: () => move(i, -1), disabled: i === 0 },
                          { label: 'Bajar', icon: <ArrowDown size={16} />, onClick: () => move(i, 1), disabled: i === total - 1 },
                          { label: 'Mover a posición…', icon: <ArrowUpDown size={16} />, onClick: () => setMoving(i), disabled: total < 2 },
                          'sep',
                          { label: 'Duplicar', icon: <Copy size={16} />, onClick: () => duplicate(i), disabled: total >= MAX_LINES },
                          { label: 'Eliminar', icon: <Trash2 size={16} />, onClick: () => removeRows([l.uid!], `Renglón ${i + 1} eliminado.`), danger: true },
                        ]}
                      />
                    </div>
                  )}
                </td>
                </>
                )}
              </SortableItem>
            );
          })}
          </SortableArea>
        </tbody>
      </table>
    </div>
  );

  const cards = (
    <div className="line-cards">
      <SortableArea ids={keyed.map(l => l.uid!)} onMove={moveTo} disabled={readOnly}>
      {keyed.map((l, i) => {
        const on = rowSel.includes(l.uid!);
        return (
          <SortableItem as="div" id={l.uid!} key={l.uid} disabled={readOnly} className={`line-card ${readOnly ? 'ro' : ''} ${on ? 'on' : ''} ${dupIdx.has(i) ? 'dup' : ''}`}>
            {h => (
            <>
            {!readOnly && <DragHandle h={h} label={`Arrastrar renglón ${i + 1}`} />}
            <button className="lc-n" aria-label={`Seleccionar renglón ${i + 1}`} aria-pressed={on} disabled={readOnly} onClick={() => setRowSel(s => (on ? s.filter(x => x !== l.uid) : [...s, l.uid!]))}>
              {on ? <Check size={16} strokeWidth={3} /> : i + 1}
            </button>
            <button className="lc-main" onClick={() => !readOnly && setEditing(i)}>
              <span className="lc-name">{l.worker.name}</span>
              <span className="lc-meta">
                {lineWorkerCode(l)} · Hac. {l.farm} · Suerte {l.lot}
              </span>
              <span className="lc-meta">
                <b>{l.labor}</b> {l.sap} · {l.activity}
              </span>
              {dupIdx.has(i) && (
                <span className="dup-flag">
                  <TriangleAlert size={12} /> Renglón duplicado
                </span>
              )}
            </button>
            <div className="lc-qty">
              <input aria-label={`Cantidad ${i + 1}`} inputMode="decimal" value={l.quantity} disabled={readOnly} onChange={e => updateLine(i, { quantity: cleanQty(e.target.value) })} onFocus={selectOnFocus.onFocus} onMouseUp={selectOnFocus.onMouseUp} onBlur={e => (selectOnFocus.onBlur(e), e.target.value !== '' && Number.isFinite(Number(e.target.value)) && updateLine(i, { quantity: Number(e.target.value).toFixed(Math.max(2, (e.target.value.split('.')[1] || '').length)) }))} />
              <small>{l.unit}</small>
            </div>
            {!readOnly && <Menu trigger={<Ellipsis size={18} />} items={rowMenu(i)} label={`Acciones del renglón ${i + 1}`} />}
            </>
            )}
          </SortableItem>
        );
      })}
      </SortableArea>
    </div>
  );

  const empty = (
    <div className="empty">
      <div className="empty-icon">
        <ClipboardList size={26} />
      </div>
      <strong>La planilla no tiene registros</strong>
      <span>{mobile ? 'Vaya a «Captura», seleccione trabajadores y agregue la labor.' : 'Seleccione trabajadores en el panel de captura y agregue la labor.'}</span>
      {mobile && (
        <button className="primary" onClick={() => setPane('captura')}>
          <Plus size={16} /> Ir a captura
        </button>
      )}
    </div>
  );

  const actions = (
    <div className={mobile ? 'mobile-actions' : 'sheet-actions'}>
      <button className="primary" onClick={p.onSave} disabled={p.saving || readOnly || !total}>
        <Save size={17} /> {p.saving ? 'Guardando…' : 'Guardar'}
      </button>
      <button onClick={() => p.onOutput('preview')} disabled={!total}>
        <Eye size={17} /> Vista previa
      </button>
      <button onClick={() => p.onOutput('pdf')} disabled={!total}>
        <FileDown size={17} /> {mobile ? 'PDF' : 'Descargar PDF'}
      </button>
      {!mobile && (
        <>
          <button onClick={() => p.onOutput('png')} disabled={!total}>
            <FileImage size={17} /> PNG
          </button>
          <button onClick={() => p.onOutput('xlsx')} disabled={!total}>
            <FileSpreadsheet size={17} /> Excel
          </button>
          <button onClick={() => p.onOutput('print')} disabled={!total}>
            <Printer size={17} /> Imprimir
          </button>
          <button onClick={() => p.onOutput('share')} disabled={!total}>
            <Share2 size={17} /> Compartir
          </button>
        </>
      )}
      {mobile && (
        <Menu
          trigger={<Ellipsis size={20} />}
          items={[
            { label: 'Descargar PNG', icon: <FileImage size={16} />, onClick: () => p.onOutput('png'), disabled: !total },
            { label: 'Exportar Excel', icon: <FileSpreadsheet size={16} />, onClick: () => p.onOutput('xlsx'), disabled: !total },
            { label: 'Imprimir', icon: <Printer size={16} />, onClick: () => p.onOutput('print'), disabled: !total },
            { label: 'Compartir PDF', icon: <Share2 size={16} />, onClick: () => p.onOutput('share'), disabled: !total },
            'sep',
            { label: 'Nueva planilla', icon: <FilePlus2 size={16} />, onClick: p.onNew },
          ]}
        />
      )}
    </div>
  );

  return (
    <div className="editor">
      {readOnly && (
        <div className="banner banner-danger">
          <Ban size={18} /> Planilla anulada{draft.voidReason ? `: ${draft.voidReason}` : ''}. Se conserva solo para consulta y no puede modificarse.
        </div>
      )}
      {mobile && header}
      {mobile && (
        <div className="segmented" role="tablist">
          <button role="tab" aria-selected={pane === 'captura'} className={pane === 'captura' ? 'on' : ''} onClick={() => setPane('captura')}>
            <UserRound size={16} /> Captura {selected.length > 0 && <span className="pill">{selected.length}</span>}
          </button>
          <button role="tab" aria-selected={pane === 'planilla'} className={pane === 'planilla' ? 'on' : ''} onClick={() => setPane('planilla')}>
            <ClipboardList size={16} /> Planilla <span className="pill">{total}</span>
          </button>
        </div>
      )}
      <div
        className={`workspace ${readOnly ? 'read-only' : ''} ${!mobile && !readOnly ? 'split' : ''} ${!mobile && panel.collapsed ? 'cap-collapsed' : ''}`}
        style={!mobile && !readOnly ? ({ '--cap-w': `${panel.width}px` } as React.CSSProperties) : undefined}
      >
        {(!mobile || pane === 'captura') && !readOnly && !(!mobile && panel.collapsed) && capture}
        {!mobile && !readOnly && <Splitter pref={panel} setPref={setPanel} />}
        {(!mobile || pane === 'planilla' || readOnly) && (
          <div className="sheet-col">
            {!mobile && header}
            <section className="card sheet">
              {toolbar}
              {total ? (mobile ? cards : table) : empty}
              {!mobile && actions}
            </section>
          </div>
        )}
      </div>
      {mobile && (pane === 'planilla' || readOnly) && actions}
      {moving !== null && draft.lines[moving] && (
        <MoveDialog
          index={moving}
          total={total}
          name={draft.lines[moving].worker.name}
          onClose={() => setMoving(null)}
          onMove={to => {
            moveTo(moving, to);
            setMoving(null);
          }}
        />
      )}
      {editing !== null && draft.lines[editing] && (
        <LineEditor
          data={data}
          line={draft.lines[editing]}
          index={editing}
          onClose={() => setEditing(null)}
          onSave={l => {
            updateLine(editing, l);
            setEditing(null);
          }}
          onDelete={() => {
            removeRows([keyed[editing].uid!], `Renglón ${editing + 1} eliminado.`);
            setEditing(null);
          }}
          onDuplicate={() => {
            duplicate(editing);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/* ---------- Nombre de la actividad: ayudas compartidas (captura y editor) ---------- */
function ActivityHint({ services, c, onChange }: { services: Service[]; c: Coding; onChange: (c: Coding) => void }) {
  const off = c.sap ? officialName(services, c) : undefined;
  const custom = off !== undefined && c.activity !== off;
  return (
    <span className={custom || c.displaced ? 'custom-hint' : undefined}>
      {custom ? (
        <>
          Descripción personalizada · oficial: «{off}»{' '}
          <button type="button" className="link-btn sm" onClick={() => onChange(restoreOfficial(services, c))}>
            <RotateCcw size={13} /> Restaurar nombre oficial
          </button>
        </>
      ) : (
        'Se completa con el nombre del servicio y puede editarse libremente.'
      )}
      {c.displaced && c.displaced !== c.activity && (
        <>
          {' '}
          <button type="button" className="link-btn sm" onClick={() => onChange(recoverDisplaced(c))}>
            <Undo2 size={13} /> Recuperar «{c.displaced.length > 24 ? c.displaced.slice(0, 23) + '…' : c.displaced}»
          </button>
        </>
      )}
    </span>
  );
}

/* ---------- Editor individual de renglón ---------- */
function LineEditor({ data, line, index, onClose, onSave, onDelete, onDuplicate }: { data: Data; line: Line; index: number; onClose: () => void; onSave: (l: Line) => void; onDelete: () => void; onDuplicate: () => void }) {
  const [l, setL] = useState<Line>(structuredClone(line));
  const [displaced, setDisplaced] = useState<string | undefined>();
  const [qtyUnit, setQtyUnit] = useState<string | undefined>();
  const farm = data.farms.find(f => f.code === l.farm);
  const toast = useToast();
  const qtyRef = useRef<HTMLInputElement>(null);
  const workerOpts = useMemo(() => {
    const o = data.workers.filter(w => w.active).map(w => ({ value: w.code, label: w.name, detail: w.shortCode, search: `${w.code} ${w.fullName}` }));
    if (!o.some(x => x.value === l.worker.code)) o.unshift({ value: l.worker.code, label: l.worker.name, detail: lineWorkerCode(l), search: '' });
    return o;
  }, [data.workers]);
  const coding: Coding = { labor: l.labor, sap: l.sap, unit: l.unit, activity: l.activity, quantity: l.quantity, displaced, qtyUnit };
  const original = serviceKey(line);
  const historic = !!line.sap && isHistoric(data.services, line);
  /** Misma lógica que la captura inicial: labor, SAP, descripción y UM cambian en una sola operación. */
  const recode = (next: Coding) => {
    setL(x => ({ ...x, labor: next.labor, sap: next.sap, unit: next.unit, activity: next.activity, quantity: next.quantity }));
    setDisplaced(next.displaced);
    setQtyUnit(next.qtyUnit);
    if (next.sap && !next.quantity && next.unit !== l.unit) setTimeout(() => qtyRef.current?.focus(), 30);
  };
  const svcOpts = useMemo(() => {
    const o = serviceOptions(data.services, l.labor);
    // Servicio histórico del renglón original (inexistente o inactivo): se muestra, no se ofrece para nuevas capturas.
    if (historic && l.sap && serviceKey(l) === original && !o.some(x => x.value === original)) o.unshift({ value: original, label: l.sap, detail: l.activity, muted: true, badges: [{ text: l.unit, tone: 'muted' }, { text: 'Histórico', tone: 'warn' }] });
    return o;
  }, [data.services, l.labor, l.sap, l.unit]);
  const laborOpts = useMemo(() => {
    const o = laborOptions(data.services);
    if (l.labor && !o.some(x => x.value === l.labor)) o.unshift({ value: l.labor, label: l.labor, detail: 'Histórica', muted: true });
    return o;
  }, [data.services, l.labor]);
  function save() {
    if (!l.farm || !l.lot || !l.activity.trim() || l.quantity === '') return toast('Complete todos los campos del renglón.', { kind: 'error' });
    if (!Number.isFinite(Number(l.quantity)) || Number(l.quantity) < 0) return toast('La cantidad no es válida.', { kind: 'error' });
    // La codificación debe ser vigente; solo se conserva la histórica original si no se modificó.
    const issue = validateLineCoding(data.services, l, new Set([original]));
    if (issue) return toast(`Codificación inválida: ${issue}. Seleccione un servicio vigente.`, { kind: 'error' });
    onSave({ ...l, activity: l.activity.trim(), quantity: Number(l.quantity).toFixed(Math.max(2, (l.quantity.split('.')[1] || '').length)) });
  }
  return (
    <Modal
      title={`Editar renglón ${index + 1}`}
      subtitle="Los cambios se aplican a esta planilla en edición."
      icon={<Pencil size={18} />}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button className="danger-ghost" onClick={onDelete}>
            <Trash2 size={16} /> Eliminar
          </button>
          <button className="ghost" onClick={onDuplicate}>
            <Copy size={16} /> Duplicar
          </button>
          <span className="grow" />
          <button onClick={onClose}>Cancelar</button>
          <button className="primary" onClick={save}>
            <Check size={16} /> Aplicar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="span-2">
          <Combo
            label="Trabajador"
            value={l.worker.code}
            options={workerOpts}
            display={o => `${o.label} — ${o.detail}`}
            onChange={code => {
              const w = data.workers.find(x => x.code === code);
              if (w) setL({ ...l, worker: { code: w.code, shortCode: w.shortCode, name: w.name, fullName: w.fullName } });
            }}
          />
        </div>
        <Combo label="Hacienda" value={l.farm} options={farmOptions(data.farms)} display={o => `${o.label} — ${o.detail}`} onChange={code => setL({ ...l, farm: code, lot: data.farms.find(f => f.code === code)?.lots.includes(l.lot) ? l.lot : '' })} />
        <Combo label="Suerte" value={l.lot} options={lotOptions(farm)} display={o => `${o.label}${isLotInactive(farm, o.value) ? ' · inactiva' : ''}`} onChange={lot => setL({ ...l, lot })} disabled={!farm} />
        <Combo label="Labor" value={l.labor} options={laborOpts} display={o => `${o.label} — ${o.detail}`} placeholder="Código o descripción" clearable onChange={code => recode(applyLabor(data.services, coding, code))} />
        <Combo
          label="Servicio SAP"
          value={l.sap ? serviceKey(l) : ''}
          options={svcOpts}
          display={o => `${o.label} — ${o.detail}`}
          placeholder={l.labor ? 'Servicios de la labor' : 'Código SAP o nombre'}
          clearable
          empty={l.labor ? 'Esta labor no tiene servicios vigentes' : 'Sin coincidencias'}
          onChange={key => recode(applyService(data.services, coding, data.services.find(x => serviceKey(x) === key && isActive(x))))}
          footer={
            l.labor ? (
              <button type="button" className="link-btn sm" onClick={() => recode(applyLabor(data.services, coding, ''))}>
                Limpiar labor y buscar en todos los servicios
              </button>
            ) : undefined
          }
        />
        {historic && serviceKey(l) === original && (
          <p className="span-2 muted hist-note">
            <TriangleAlert size={14} /> Codificación histórica (el servicio ya no está vigente). Se conserva tal cual; para cambiarla, elija un servicio vigente.
          </p>
        )}
        <Field label="Nombre de la actividad" className="span-2" hint={<ActivityHint services={data.services} c={coding} onChange={recode} />}>
          <input value={l.activity} maxLength={45} onChange={e => setL({ ...l, activity: e.target.value })} />
        </Field>
        <Field label={`Cantidad · ${l.unit || 'UM'}`}>
          <input ref={qtyRef} {...selectOnFocus} className="qty-big" inputMode="decimal" aria-label="Cantidad del renglón" value={l.quantity} onChange={e => (setQtyUnit(undefined), setL({ ...l, quantity: cleanQty(e.target.value) }))} />
        </Field>
      </div>
    </Modal>
  );
}

/** «Mover a posición…»: alternativa directa al arrastre. */
function MoveDialog({ index, total, name, onClose, onMove }: { index: number; total: number; name: string; onClose: () => void; onMove: (to: number) => void }) {
  const [v, setV] = useState(String(index + 1));
  const n = Number(v);
  const valid = Number.isInteger(n) && n >= 1 && n <= total;
  return (
    <Modal
      size="sm"
      title={`Mover renglón ${index + 1}`}
      subtitle={name}
      icon={<ArrowUpDown size={18} />}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={!valid || n === index + 1} onClick={() => onMove(n - 1)}>
            <Check size={16} /> Mover
          </button>
        </>
      }
    >
      <form onSubmit={e => (e.preventDefault(), valid && n !== index + 1 && onMove(n - 1))}>
        <Field label={`Nueva posición (1 a ${total})`} hint="Los demás renglones se desplazan y se vuelven a numerar.">
          <input {...selectOnFocus} autoFocus inputMode="numeric" value={v} onChange={e => setV(e.target.value.replace(/\D/g, ''))} aria-label="Nueva posición" />
        </Field>
      </form>
    </Modal>
  );
}
