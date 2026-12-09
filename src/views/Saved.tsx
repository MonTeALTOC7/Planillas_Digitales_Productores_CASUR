import React, { useMemo, useState } from 'react';
import { Ban, Copy, Ellipsis, Eye, FileDown, FileImage, FileSpreadsheet, FolderOpen, History, Pencil, Printer, Search, Share2, Trash2, X, KeyRound, TriangleAlert, Files, CloudUpload, Hourglass } from 'lucide-react';
import { db, dateLabel, norm, reportFarms, type PendingReport, type Report } from '../data/db';
import { assignPending, isCentral, useCloud } from '../data/cloud';
import type { Data } from '../data/store';
import { Combo } from '../components/Combo';
import { Field, Menu, Modal, useConfirm, useMedia, useToast } from '../components/ui';
import { verifyPin } from '../data/pin';
import { deleteReports, voidReport } from '../data/reports';
import { remesaOf, type Remesa } from '../data/numbering';

type Status = 'todas' | 'vigente' | 'anulada' | 'prueba';
export type SavedAction = 'open' | 'edit' | 'duplicate' | 'preview' | 'pdf' | 'png' | 'xlsx' | 'print' | 'share';

const statusOf = (r: Report): Exclude<Status, 'todas'> => (r.status === 'anulada' ? 'anulada' : r.demo ? 'prueba' : 'vigente');
const STATUS_LABEL = { vigente: 'Vigente', anulada: 'Anulada', prueba: 'Prueba' };

export function Saved({ data, onAction, onOpenPending }: { data: Data; onAction: (a: SavedAction, r: Report) => void; onOpenPending?: (p: PendingReport) => void }) {
  const toast = useToast();
  const mobile = useMedia('(max-width: 900px)');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Status>('todas');
  const [farm, setFarm] = useState('');
  const [resp, setResp] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sel, setSel] = useState<number[]>([]);
  const [deleting, setDeleting] = useState<Report[] | null>(null);
  const [voiding, setVoiding] = useState<Report | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  // Página física (control interno): la guardada en el registro o la derivada de la remesa.
  const remesas = (data.settings.remesas as Remesa[]) || [];
  const pageOf = (r: { number: string; page?: number }) => r.page ?? remesaOf(remesas, r.number)?.page ?? null;

  const farmName = (c: string) => data.farms.find(f => f.code === c)?.name || c;
  const farmText = (r: Report) => {
    const fs = reportFarms(r);
    return fs.length > 1 ? 'Multihacienda' : fs[0] ? `${fs[0]} — ${farmName(fs[0])}` : '—';
  };
  const list = useMemo(
    () =>
      [...data.reports]
        .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, undefined, { numeric: true }))
        .filter(r => {
          if (status !== 'todas' && statusOf(r) !== status) return false;
          if (farm && !reportFarms(r).includes(farm)) return false;
          if (resp && r.authorCode !== resp) return false;
          if (from && r.date < from) return false;
          if (to && r.date > to) return false;
          if (q.trim()) {
            const hay = norm(`${r.number} ${r.date} ${dateLabel(r.date)} ${r.author} ${r.authorCode} ${reportFarms(r).map(f => `${f} ${farmName(f)}`).join(' ')}`);
            return norm(q.trim()).split(/\s+/).every(t => hay.includes(t));
          }
          return true;
        }),
    [data.reports, q, status, farm, resp, from, to],
  );
  const counts = useMemo(() => {
    const c = { todas: data.reports.length, vigente: 0, anulada: 0, prueba: 0 };
    data.reports.forEach(r => c[statusOf(r)]++);
    return c;
  }, [data.reports]);
  const farmsUsed = useMemo(() => [...new Set(data.reports.flatMap(reportFarms))].sort(), [data.reports]);
  const respUsed = useMemo(() => {
    const m = new Map<string, string>();
    data.reports.forEach(r => m.set(r.authorCode, r.author));
    return [...m.entries()];
  }, [data.reports]);
  const filtersOn = !!(q || status !== 'todas' || farm || resp || from || to);

  const menu = (r: Report) => [
    { label: 'Abrir', icon: <FolderOpen size={16} />, onClick: () => onAction('open', r) },
    { label: 'Editar', icon: <Pencil size={16} />, onClick: () => onAction('edit', r), disabled: r.status === 'anulada' },
    { label: 'Duplicar', icon: <Copy size={16} />, onClick: () => onAction('duplicate', r) },
    'sep' as const,
    { label: 'Vista previa', icon: <Eye size={16} />, onClick: () => onAction('preview', r) },
    { label: 'Descargar PDF', icon: <FileDown size={16} />, onClick: () => onAction('pdf', r) },
    { label: 'Descargar PNG', icon: <FileImage size={16} />, onClick: () => onAction('png', r) },
    { label: 'Exportar Excel', icon: <FileSpreadsheet size={16} />, onClick: () => onAction('xlsx', r) },
    { label: 'Imprimir', icon: <Printer size={16} />, onClick: () => onAction('print', r) },
    { label: 'Compartir', icon: <Share2 size={16} />, onClick: () => onAction('share', r) },
    'sep' as const,
    { label: 'Anular', icon: <Ban size={16} />, onClick: () => setVoiding(r), disabled: r.status === 'anulada' },
    { label: 'Eliminar', icon: <Trash2 size={16} />, danger: true, onClick: () => setDeleting([r]) },
  ];

  const chip = (r: Report) => {
    const s = statusOf(r);
    return <span className={`chip chip-${s === 'vigente' ? 'ok' : s === 'anulada' ? 'danger' : 'warn'}`}>{STATUS_LABEL[s]}</span>;
  };
  const workersOf = (r: Report) => new Set(r.lines.map(l => l.worker.code)).size;

  return (
    <div className="saved-view">
      <div className="page-head">
        <div>
          <h1>Planillas guardadas</h1>
          <p>
            {data.reports.length} planillas en este dispositivo · {data.deleted.length} consecutivos eliminados registrados
          </p>
        </div>
      </div>

      {data.pending.length > 0 && <PendingList items={data.pending} onOpen={onOpenPending} />}

      <section className="card filters">
        <div className="search-box grow">
          <Search size={16} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar consecutivo, fecha, hacienda o responsable" aria-label="Buscar planillas" />
          {q && (
            <button className="icon-btn ghost sm" aria-label="Limpiar" onClick={() => setQ('')}>
              <X size={15} />
            </button>
          )}
        </div>
        <div className="status-tabs" role="tablist">
          {(['todas', 'vigente', 'anulada', 'prueba'] as Status[]).map(s => (
            <button key={s} role="tab" aria-selected={status === s} className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>
              {s === 'todas' ? 'Todas' : s === 'vigente' ? 'Vigentes' : s === 'anulada' ? 'Anuladas' : 'Pruebas'} <span>{counts[s]}</span>
            </button>
          ))}
        </div>
        <div className="filter-row">
          <Combo compact label="Hacienda" value={farm} onChange={setFarm} clearable placeholder="Todas" options={farmsUsed.map(f => ({ value: f, label: f, detail: farmName(f) }))} display={o => `${o.label} — ${o.detail}`} />
          <Combo compact label="Responsable" value={resp} onChange={setResp} clearable placeholder="Todos" options={respUsed.map(([c, n]) => ({ value: c, label: n, detail: c }))} display={o => `${o.label} — ${o.detail}`} />
          <Field label="Desde">
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} />
          </Field>
          <Field label="Hasta">
            <input type="date" value={to} onChange={e => setTo(e.target.value)} />
          </Field>
          {filtersOn && (
            <button
              className="link-btn clear-filters"
              onClick={() => {
                setQ('');
                setStatus('todas');
                setFarm('');
                setResp('');
                setFrom('');
                setTo('');
              }}
            >
              <X size={15} /> Limpiar filtros
            </button>
          )}
        </div>
      </section>

      {sel.length > 0 && (
        <div className="bulk-bar">
          <span>
            <b>{sel.length}</b> planillas seleccionadas
          </span>
          <button className="ghost" onClick={() => setSel([])}>
            Cancelar
          </button>
          <button className="danger" onClick={() => setDeleting(data.reports.filter(r => sel.includes(r.id!)))}>
            <Trash2 size={16} /> Eliminar seleccionadas
          </button>
        </div>
      )}

      <section className="card list-card">
        {!list.length ? (
          <div className="empty">
            <div className="empty-icon">
              <Files size={26} />
            </div>
            <strong>{data.reports.length ? 'Ninguna planilla coincide con los filtros' : 'Aún no hay planillas guardadas'}</strong>
            <span>{data.reports.length ? 'Ajuste o limpie los filtros.' : 'Las planillas que guarde aparecerán aquí.'}</span>
          </div>
        ) : mobile ? (
          <div className="saved-cards">
            {list.map(r => (
              <div key={r.id} className={`saved-card ${sel.includes(r.id!) ? 'on' : ''} ${r.status === 'anulada' ? 'void' : ''}`}>
                <label className="chk">
                  <input type="checkbox" aria-label={`Seleccionar ${r.number}`} checked={sel.includes(r.id!)} onChange={e => setSel(s => (e.target.checked ? [...s, r.id!] : s.filter(x => x !== r.id)))} />
                </label>
                <button className="sc-main" onClick={() => onAction('open', r)}>
                  <span className="sc-top">
                    <b className="doc-number sm">{r.number}</b>
                    {chip(r)}
                  </span>
                  <span className="sc-meta">
                    {dateLabel(r.date)} · {r.author}
                    {pageOf(r) !== null && <span className="page-tag"> · pág. {pageOf(r)}</span>}
                  </span>
                  <span className="sc-meta">
                    {farmText(r)} · {workersOf(r)} trab. · {r.lines.length} reg.
                  </span>
                </button>
                <Menu trigger={<Ellipsis size={20} />} items={menu(r)} label={`Acciones de ${r.number}`} />
              </div>
            ))}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="c-chk">
                    <input type="checkbox" aria-label="Seleccionar todas" checked={sel.length > 0 && sel.length === list.length} onChange={e => setSel(e.target.checked ? list.map(r => r.id!) : [])} />
                  </th>
                  <th>Consecutivo</th>
                  <th className="num" title="Página física de la remesa (control interno)">Pág.</th>
                  <th>Fecha</th>
                  <th>Responsable</th>
                  <th>Hacienda</th>
                  <th className="num">Trabajadores</th>
                  <th className="num">Registros</th>
                  <th>Estado</th>
                  <th className="c-act" />
                </tr>
              </thead>
              <tbody>
                {list.map(r => (
                  <tr key={r.id} className={`${sel.includes(r.id!) ? 'on' : ''} ${r.status === 'anulada' ? 'void' : ''} clickable`} onClick={e => (e.target as HTMLElement).closest('button,input,label') ? null : onAction('open', r)}>
                    <td className="c-chk">
                      <input type="checkbox" aria-label={`Seleccionar ${r.number}`} checked={sel.includes(r.id!)} onChange={e => setSel(s => (e.target.checked ? [...s, r.id!] : s.filter(x => x !== r.id)))} />
                    </td>
                    <td>
                      <b className="doc-number sm">{r.number}</b>
                    </td>
                    <td className="num page-tag">{pageOf(r) ?? '—'}</td>
                    <td>{dateLabel(r.date)}</td>
                    <td>
                      {r.author} <span className="muted">· {r.authorCode}</span>
                    </td>
                    <td>{farmText(r)}</td>
                    <td className="num">{workersOf(r)}</td>
                    <td className="num">{r.lines.length}</td>
                    <td>{chip(r)}</td>
                    <td className="c-act">
                      <div className="row-actions">
                        <button className="icon-btn ghost" title="Vista previa" aria-label={`Vista previa ${r.number}`} onClick={() => onAction('preview', r)}>
                          <Eye size={17} />
                        </button>
                        <button className="icon-btn ghost" title="Descargar PDF" aria-label={`Descargar PDF ${r.number}`} onClick={() => onAction('pdf', r)}>
                          <FileDown size={17} />
                        </button>
                        <Menu trigger={<Ellipsis size={18} />} items={menu(r)} label={`Acciones de ${r.number}`} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {data.deleted.length > 0 && (
        <section className="card deleted-log">
          <button className="deleted-toggle" onClick={() => setShowDeleted(!showDeleted)} aria-expanded={showDeleted}>
            <History size={17} /> Consecutivos eliminados ({data.deleted.length}) <span className="muted">— no se reutilizan</span>
          </button>
          {showDeleted && (
            <div className="deleted-list">
              {[...data.deleted]
                .sort((a, b) => b.deletedAt - a.deletedAt)
                .map(d => (
                  <div key={d.number}>
                    <b>{d.number}</b>
                    <span>
                      {dateLabel(d.date)}
                      {pageOf(d) !== null && <span className="page-tag"> · pág. {pageOf(d)}</span>}
                    </span>
                    <span>
                      {d.author} · {d.lines} reg.
                    </span>
                    <span className="muted">Eliminada {new Date(d.deletedAt).toLocaleString('es-NI', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {deleting && (
        <DeleteDialog
          reports={deleting}
          onClose={() => setDeleting(null)}
          onDone={n => {
            setDeleting(null);
            setSel([]);
            toast(n === 1 ? 'Planilla eliminada. Su consecutivo queda registrado y no se reutilizará.' : `${n} planillas eliminadas. Sus consecutivos no se reutilizarán.`);
          }}
        />
      )}
      {voiding && (
        <VoidDialog
          report={voiding}
          onClose={() => setVoiding(null)}
          onDone={() => {
            toast(`Planilla ${voiding.number} anulada. Se conserva en el historial.`);
            setVoiding(null);
          }}
        />
      )}
    </div>
  );
}

export function PinInput({ value, onChange, error, label = 'PIN administrativo' }: { value: string; onChange: (v: string) => void; error?: string; label?: string }) {
  return (
    <Field label={label} hint={error ? <span className="err">{error}</span> : undefined}>
      <div className={`pin-input ${error ? 'bad' : ''}`}>
        <KeyRound size={18} />
        <input type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={value} onChange={e => onChange(e.target.value.replace(/\D/g, ''))} placeholder="••••" autoFocus aria-label={label} />
      </div>
    </Field>
  );
}

function DeleteDialog({ reports, onClose, onDone }: { reports: Report[]; onClose: () => void; onDone: (n: number) => void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    if (!(await verifyPin(pin))) {
      setErr('PIN incorrecto. No se eliminó ninguna planilla.');
      setPin('');
      setBusy(false);
      return;
    }
    const removed = await deleteReports(reports.map(r => r.id!));
    onDone(removed.length);
  }
  const one = reports.length === 1 ? reports[0] : null;
  return (
    <Modal
      size="sm"
      tone="danger"
      icon={<Trash2 size={20} />}
      title={one ? `Eliminar planilla ${one.number}` : `Eliminar ${reports.length} planillas`}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancelar</button>
          <button className="danger" onClick={go} disabled={pin.length < 4 || busy}>
            <Trash2 size={16} /> Eliminar definitivamente
          </button>
        </>
      }
    >
      <div className="del-summary">
        {reports.slice(0, 6).map(r => (
          <div key={r.id} className="del-row">
            <b className="doc-number sm">{r.number}</b>
            <span>{dateLabel(r.date)}</span>
            <span>{r.author}</span>
            <span>{r.lines.length} registros</span>
          </div>
        ))}
        {reports.length > 6 && <div className="muted">y {reports.length - 6} más…</div>}
      </div>
      <div className="warn-box">
        <TriangleAlert size={18} />
        <span>La planilla se retirará del historial operativo. Se conserva un registro mínimo del consecutivo y la fecha de eliminación; el número no se reutilizará. Si solo necesita invalidarla, use «Anular».</span>
      </div>
      <form
        onSubmit={e => {
          e.preventDefault();
          if (pin.length >= 4) go();
        }}
      >
        <PinInput value={pin} onChange={v => (setPin(v), setErr(''))} error={err} />
      </form>
    </Modal>
  );
}

function VoidDialog({ report, onClose, onDone }: { report: Report; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      size="sm"
      icon={<Ban size={20} />}
      title={`Anular planilla ${report.number}`}
      subtitle={`${dateLabel(report.date)} · ${report.author} · ${report.lines.length} registros`}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancelar</button>
          <button
            className="danger"
            onClick={async () => {
              await voidReport(report.id!, reason);
              onDone();
            }}
          >
            <Ban size={16} /> Anular planilla
          </button>
        </>
      }
    >
      <p>La planilla se conserva en el historial identificada como anulada. Su consecutivo no se libera y el PDF mostrará la marca «ANULADA».</p>
      <Field label="Motivo (opcional)">
        <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Ej.: digitada con fecha incorrecta" autoFocus maxLength={120} />
      </Field>
    </Modal>
  );
}


/** Planillas guardadas sin conexión en modo central: aún sin número oficial. No se exportan hasta recibirlo. */
function PendingList({ items, onOpen }: { items: PendingReport[]; onOpen?: (p: PendingReport) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const cloud = useCloud();
  const [busy, setBusy] = useState(false);
  async function assign() {
    if (!isCentral()) return toast(cloud.status === 'signed-in' ? 'Su usuario no está autorizado para asignar números.' : 'Inicie sesión en Catálogos → Configuración → Catálogo central para asignar los números.', { kind: 'warn' });
    if (!navigator.onLine) return toast('Sin conexión. Los números se asignarán automáticamente al reconectar.', { kind: 'warn' });
    setBusy(true);
    try {
      const r = await assignPending();
      if (r.failed) toast(`${r.assigned.length ? `Asignados: ${r.assigned.join(', ')}. ` : ''}No se pudo continuar: ${r.failed}`, { kind: 'error', ttl: 8000 });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card pending-card" data-testid="pendientes">
      <div className="pending-head">
        <Hourglass size={18} />
        <div>
          <h2>Pendientes de número ({items.length})</h2>
          <p>Guardadas sin conexión con el servidor. Reciben su consecutivo oficial, en orden de guardado, al reconectar. No se pueden exportar ni imprimir mientras tanto.</p>
        </div>
        <button className="primary" disabled={busy} onClick={assign}>
          <CloudUpload size={16} /> {busy ? 'Asignando…' : 'Asignar números'}
        </button>
      </div>
      <ul className="pending-list">
        {items.map(p => (
          <li key={p.uuid}>
            <span className="chip chip-warn">Pendiente</span>
            <span>
              <b>{dateLabel(p.date)}</b> · {p.author} · {p.lines.length} renglones
              <small> · guardada {new Date(p.savedAt).toLocaleString('es-NI', { dateStyle: 'short', timeStyle: 'short' })}</small>
              {p.lastError && <small className="pending-err"> · {p.lastError}</small>}
            </span>
            <span className="pending-actions">
              {onOpen && (
                <button onClick={() => onOpen(p)}>
                  <Pencil size={15} /> Abrir
                </button>
              )}
              <button
                className="danger-ghost"
                onClick={async () => {
                  if (await confirm({ title: 'Descartar planilla pendiente', body: <p>La planilla del {dateLabel(p.date)} aún no tiene número oficial, por lo que no se consume ningún consecutivo. Se eliminará de este dispositivo.</p>, confirm: 'Descartar', tone: 'danger' })) {
                    await db.pending.delete(p.uuid);
                    toast('Planilla pendiente descartada.', { kind: 'info' });
                  }
                }}
              >
                <Trash2 size={15} /> Descartar
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
