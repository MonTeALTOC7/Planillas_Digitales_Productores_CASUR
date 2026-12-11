import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ClipboardList, Download, Files, Plus, RefreshCw, Users, WifiOff, Check, CloudOff, Cloud } from 'lucide-react';
import { db, today, uid, type Report } from './data/db';
import { historicAllowances, validateLineCoding } from './data/coding';
import { useData, type Data } from './data/store';
import { initialize } from './data/seed';
import { applyInstance, decodeInstance, takeInstanceFromLocation } from './data/institutional';
import { nextInfo, saveReport, type NextInfo } from './data/numbering';
import { downloadBlob, fileNameFor, makeExcel, makePdf, makePng, printPdf, sharePdf } from './data/outputs';
import { Editor, MAX_LINES, type OutputKind } from './views/Editor';
import { Saved, type SavedAction } from './views/Saved';
import { Catalogs } from './views/Catalogs';
import { Preview } from './views/Preview';
import { ConfirmProvider, Field, Modal, ToastProvider, useConfirm, useMedia, useToast } from './components/ui';
import { APP_VERSION } from './data/backup';
import { OfflineError, onPendingAssigned, cloudAssigner, cloudConfig, initCloud, useCloud } from './data/cloud';

type Tab = 'nueva' | 'guardadas' | 'catalogos';
const NAV: { id: Tab; label: string; short: string; icon: React.ReactNode }[] = [
  { id: 'nueva', label: 'Nueva planilla', short: 'Planilla', icon: <ClipboardList size={19} /> },
  { id: 'guardadas', label: 'Planillas guardadas', short: 'Guardadas', icon: <Files size={19} /> },
  { id: 'catalogos', label: 'Catálogos', short: 'Catálogos', icon: <BookOpen size={19} /> },
];
const newUuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => ((Math.random() * 16) | 0).toString(16)));
const snapshot = (r: Report) => JSON.stringify({ date: r.date, author: r.author, authorCode: r.authorCode, lines: r.lines.map(({ uid: _u, ...l }) => l) });

export default function Root() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <App />
      </ConfirmProvider>
    </ToastProvider>
  );
}

function App() {
  const toast = useToast();
  const confirm = useConfirm();
  const mobile = useMedia('(max-width: 900px)');
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState('');
  const data = useData();
  const [tab, setTab] = useState<Tab>('nueva');
  const [catTab, setCatTab] = useState<'workers' | 'settings' | undefined>();
  const [draft, setDraftState] = useState<Report>({ number: '', date: today(), lines: [], author: '', authorCode: '' });
  const [baseline, setBaseline] = useState('');
  const [next, setNext] = useState<NextInfo | null>(null);
  const nextNumber = next?.number || '';
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ report: Report; blob: Blob | null; provisional: boolean; source: 'draft' | 'saved'; error?: string } | null>(null);
  const [addResp, setAddResp] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [install, setInstall] = useState<any>(null);
  const [update, setUpdate] = useState<null | (() => void)>(null);
  const savingRef = useRef(false);
  const cloud = useCloud();

  const setDraft = useCallback((r: Report | ((r: Report) => Report)) => setDraftState(r as any), []);
  const dirty = !!draft.id || baseline ? snapshot(draft) !== baseline : draft.lines.length > 0;

  /* ---------- Enlace de instancia (#instancia=…) ---------- */
  const takeInstance = useCallback(async () => {
    const code = takeInstanceFromLocation();
    if (!code) return;
    try {
      const r = await applyInstance(await decodeInstance(code));
      toast(r.unchanged ? `Catálogo institucional vigente (${r.total} trabajadores).` : `Catálogo institucional activado: ${r.total} trabajadores${r.corrected.length ? ` · ${r.corrected.length} nombres corregidos` : ''}${r.merged ? ` · ${r.merged} duplicados fusionados` : ''}.`, { ttl: 6500 });
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
    }
  }, [toast]);

  /* ---------- Arranque ---------- */
  useEffect(() => {
    (async () => {
      try {
        await initialize();
        await takeInstance();
        void initCloud();
        navigator.storage?.persist?.().catch(() => undefined);
        const saved = (await db.settings.get('draft'))?.value;
        if (saved?.draft) {
          setDraftState(saved.draft);
          setBaseline(saved.baseline || '');
        } else await resetDraft();
        setBooted(true);
      } catch (e) {
        setBootError(String((e as Error)?.message || e));
      }
    })();
    const on = () => setOnline(true),
      off = () => setOnline(false);
    const bip = (e: Event) => (e.preventDefault(), setInstall(e));
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    window.addEventListener('beforeinstallprompt', bip);
    const onUpd = (e: Event) => setUpdate(() => (e as CustomEvent).detail);
    window.addEventListener('pwa-update', onUpd);
    // El enlace también se aplica si se pega con la aplicación ya abierta (solo cambia el fragmento).
    const onHash = () => void takeInstance();
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      window.removeEventListener('beforeinstallprompt', bip);
      window.removeEventListener('pwa-update', onUpd);
    };
  }, []);

  // Borrador persistente (sobrevive a recargas y actualizaciones)
  const persistRef = useRef<{ draft: Report; baseline: string } | null>(null);
  useEffect(() => {
    if (!booted) return;
    persistRef.current = { draft, baseline };
    const t = setTimeout(() => ((persistRef.current = null), db.settings.put({ key: 'draft', value: { draft, baseline } })), 300);
    return () => clearTimeout(t);
  }, [draft, baseline, booted]);
  // Al cerrar u ocultar la página se guarda de inmediato el borrador pendiente (sin esperar la pausa).
  useEffect(() => {
    const flush = () => persistRef.current && void db.settings.put({ key: 'draft', value: persistRef.current });
    const onVis = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVis);
    return () => (window.removeEventListener('pagehide', flush), document.removeEventListener('visibilitychange', onVis));
  }, []);
  /** Tras guardar, el borrador queda registrado de inmediato con su número (evita restaurar una copia anterior). */
  const persistNow = (r: Report) => ((persistRef.current = null), db.settings.put({ key: 'draft', value: { draft: r, baseline: snapshot(r) } }));
  useEffect(() => {
    nextInfo().then(setNext);
  }, [data.reports.length, data.settings.last, data.settings.seriesPrefix, data.settings.remesas, data.settings.remesaActiva, data.deleted.length]);
  // Planillas pendientes que recibieron número del servidor al reconectar
  useEffect(
    () =>
      onPendingAssigned(async nums => {
        toast(`Conexión recuperada: ${nums.length === 1 ? `la planilla pendiente recibió el número ${nums[0]}` : `${nums.length} planillas pendientes recibieron los números ${nums.join(', ')}`}.`, { ttl: 8000 });
        const uuid = draftRef.current.uuid;
        if (!uuid || draftRef.current.id) return;
        const done = await db.reports.filter(x => x.uuid === uuid).first();
        if (done && snapshot(draftRef.current) === baselineRef.current) {
          setDraftState(done);
          setBaseline(snapshot(done));
        } else if (done) setDraftState(d => ({ ...d, id: done.id, number: done.number, page: done.page, remesaId: done.remesaId, status: done.status, createdAt: done.createdAt }));
      }),
    [],
  );
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const baselineRef = useRef(baseline);
  baselineRef.current = baseline;
  // Si la planilla en edición fue eliminada o anulada desde otra vista
  useEffect(() => {
    if (!booted || !draft.id || !data.ready) return;
    const stored = data.reports.find(r => r.id === draft.id);
    if (!stored) {
      toast(`La planilla ${draft.number} fue eliminada. El editor queda como nueva planilla con los mismos renglones.`, { kind: 'warn' });
      setDraftState(d => ({ ...d, id: undefined, number: '', status: undefined, demo: undefined }));
      setBaseline('');
    } else if (stored.status !== draft.status) setDraftState(d => ({ ...d, status: stored.status, voidReason: stored.voidReason }));
  }, [data.reports]);

  async function defaultAuthor() {
    const code = (await db.settings.get('lastResponsible'))?.value || (await db.settings.get('defaultResponsible'))?.value;
    const r = (code && (await db.responsibles.get(code))) || (await db.responsibles.filter(x => x.active).first());
    return { author: r?.name || '', authorCode: r?.code || '' };
  }
  async function resetDraft() {
    setDraftState({ number: '', date: today(), lines: [], uuid: newUuid(), ...(await defaultAuthor()) });
    setBaseline('');
  }
  /** Modo central: el dispositivo ya se sincronizó con el servidor, que es quien asigna los números. */
  const centralMode = data.settings.numberingMode === 'central';
  async function newReport() {
    if (dirty && !(await confirm({ title: 'Iniciar una nueva planilla', body: <p>La planilla actual tiene cambios sin guardar. Si continúa, se descartarán.</p>, confirm: 'Descartar e iniciar', tone: 'danger' }))) return;
    await resetDraft();
    setTab('nueva');
  }

  /* ---------- Guardar ---------- */
  function validate(r: Report, historic: Set<string>[]): string | null {
    if (!r.author || !r.authorCode) return 'Seleccione el responsable que elaboró la planilla.';
    if (!r.lines.length) return 'Agregue al menos un registro.';
    if (r.lines.length > MAX_LINES) return `La planilla admite un máximo de ${MAX_LINES} registros.`;
    for (const [i, l] of r.lines.entries()) {
      const n = `Renglón ${i + 1}`;
      if (!l.worker?.code) return `${n}: falta el trabajador.`;
      if (!l.farm || !l.lot) return `${n}: falta hacienda o suerte.`;
      const f = data.farms.find(x => x.code === l.farm);
      if (f && !f.lots.includes(l.lot)) return `${n}: la suerte ${l.lot} no pertenece a la hacienda ${l.farm}.`;
      // Labor + SAP + UM debe existir y estar vigente; solo se conserva una combinación histórica ya guardada.
      const ci = validateLineCoding(data.services, l, historic[i]);
      if (ci) return `${n}: ${ci}.`;
      if (!l.activity.trim()) return `${n}: falta el nombre de la actividad.`;
      if (l.quantity === '' || !Number.isFinite(Number(l.quantity)) || Number(l.quantity) < 0) return `${n}: la cantidad no es válida.`;
    }
    return null;
  }
  async function save(silent = false): Promise<Report | null> {
    if (savingRef.current) return null;
    if (draft.status === 'anulada') return draft;
    // Combinaciones históricas del registro ya guardado (servicio inactivo/inexistente): se conservan sin modificar.
    const stored = draft.id ? await db.reports.get(draft.id) : undefined;
    const err = validate(draft, historicAllowances(stored?.lines || [], draft.lines));
    if (err) {
      toast(err, { kind: 'error' });
      return null;
    }
    if (draft.lines.some(l => Number(l.quantity) === 0) && !(await confirm({ title: 'Cantidades en cero', body: <p>Hay renglones con cantidad 0.00. ¿Desea guardar de todas formas?</p>, confirm: 'Guardar' }))) return null;
    savingRef.current = true;
    setSaving(true);
    try {
      let isNew = !draft.id;
      let report: Report = { ...draft, uuid: draft.uuid || newUuid(), lines: draft.lines.map(l => ({ ...l, activity: l.activity.trim() })) };
      if (isNew) {
        // Si una planilla pendiente ya recibió número en segundo plano, se actualiza esa planilla.
        const done = await db.reports.filter(x => x.uuid === report.uuid).first();
        if (done) (report = { ...report, id: done.id, number: done.number }), (isNew = false);
      }
      if (isNew && centralMode) {
        try {
          await db.pending.put({ ...report, number: undefined, id: undefined, uuid: report.uuid!, savedAt: Date.now() } as any);
          report = await saveReport(report, cloudAssigner);
        } catch (e) {
          if (!(e instanceof OfflineError)) {
            await db.pending.delete(report.uuid!);
            throw e;
          }
          await db.pending.put({ ...report, number: undefined, id: undefined, uuid: report.uuid!, savedAt: Date.now() } as any);
          toast(`Planilla guardada en este dispositivo SIN número oficial. ${e.message} Recibirá su consecutivo del servidor cuando sea posible; queda en Planillas guardadas → Pendientes.`, { kind: 'warn', ttl: 9000 });
          setDraftState({ ...report, number: '' });
          setBaseline(snapshot(report));
          await db.settings.put({ key: 'draft', value: { draft: { ...report, number: '' }, baseline: snapshot(report) } });
          return null;
        }
        setDraftState(report);
        setBaseline(snapshot(report));
        await persistNow(report);
        db.settings.put({ key: 'lastResponsible', value: report.authorCode });
        toast(`Planilla ${report.number} guardada${report.page ? ` · página ${report.page}` : ''}. Consecutivo asignado por el servidor.`);
        return report;
      }
      const saved = await saveReport(report);
      setDraftState(saved);
      setBaseline(snapshot(saved));
      await persistNow(saved);
      db.settings.put({ key: 'lastResponsible', value: saved.authorCode });
      if (!silent || isNew) toast(isNew ? `Planilla ${saved.number} guardada${saved.page ? ` · página ${saved.page}` : ''}. Consecutivo asignado.` : `Planilla ${saved.number} actualizada. El consecutivo no cambió.`);
      return saved;
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
      return null;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  /* ---------- Documentos ---------- */
  async function run(kind: Exclude<OutputKind, 'preview'>, r: Report) {
    try {
      if (kind === 'xlsx') {
        await downloadBlob(await makeExcel(r), await fileNameFor(r, 'xlsx'));
        return toast(`Excel de ${r.number} descargado.`);
      }
      const blob = await makePdf(r);
      if (kind === 'png') {
        await downloadBlob(await makePng(blob), await fileNameFor(r, 'png'));
        return toast(`PNG de ${r.number} descargado (carta horizontal, 240 ppp).`);
      }
      const name = await fileNameFor(r, 'pdf');
      if (kind === 'pdf') {
        await downloadBlob(blob, name);
        toast(`PDF de ${r.number} descargado.`);
      } else if (kind === 'print') await printPdf(blob);
      else if (kind === 'share') {
        const res = await sharePdf(blob, name, `Informe diario de labores ${r.number}`);
        if (res === 'shared') toast('PDF entregado a la aplicación elegida. Confirme el envío en esa aplicación.', { kind: 'info', ttl: 6000 });
        else if (res === 'cancelled') toast('Se cerró el menú de compartir sin enviar.', { kind: 'info' });
        else toast('Este dispositivo no permite compartir archivos. El PDF se descargó para adjuntarlo manualmente.', { kind: 'info', ttl: 6500 });
      }
    } catch (e) {
      toast((e as Error).message || 'No se pudo generar el documento.', { kind: 'error' });
    }
  }
  /** Para la planilla en edición: guarda primero para usar datos actualizados y el consecutivo definitivo. */
  async function draftOutput(kind: OutputKind) {
    if (kind === 'preview') {
      const provisional = !draft.number;
      const r = { ...draft, number: draft.number || (centralMode ? 'PENDIENTE' : nextNumber || '—') };
      setPreview({ report: r, blob: null, provisional, source: 'draft' });
      try {
        const blob = await makePdf(r, true);
        setPreview(p => p && { ...p, blob });
      } catch (e) {
        setPreview(p => p && { ...p, error: (e as Error).message });
      }
      return;
    }
    let r: Report | null = draft;
    if (draft.status !== 'anulada' && (!draft.id || dirty)) r = await save(true);
    if (!r) return;
    await run(kind, r);
    if (preview?.source === 'draft') {
      const blob = await makePdf(r, true).catch(() => null);
      setPreview({ report: r, blob, provisional: false, source: 'draft' });
    }
  }
  async function savedAction(a: SavedAction, r: Report) {
    if (a === 'open' || a === 'preview') {
      setPreview({ report: r, blob: null, provisional: false, source: 'saved' });
      try {
        const blob = await makePdf(r, true);
        setPreview(p => p && { ...p, blob });
      } catch (e) {
        setPreview(p => p && { ...p, error: (e as Error).message });
      }
    } else if (a === 'edit' || a === 'duplicate') {
      if (dirty && !(draft.id && draft.id === r.id) && !(await confirm({ title: 'Cambios sin guardar', body: <p>La planilla en edición tiene cambios sin guardar. Si continúa, se descartarán.</p>, confirm: 'Descartar y continuar', tone: 'danger' }))) return;
      if (a === 'edit') {
        const fresh = (await db.reports.get(r.id!))!;
        setDraftState({ ...fresh, lines: fresh.lines.map(l => ({ ...l, uid: l.uid || uid() })) });
        setBaseline(snapshot(fresh));
        toast(`Editando ${r.number}. Al guardar se conserva el consecutivo.`, { kind: 'info' });
      } else {
        setDraftState({ number: '', date: today(), uuid: newUuid(), author: r.author, authorCode: r.authorCode, lines: structuredClone(r.lines).map(l => ({ ...l, uid: uid() })) });
        setBaseline('');
        toast(`Copia de ${r.number} lista. Recibirá un nuevo consecutivo al guardarla.`, { kind: 'info' });
      }
      setTab('nueva');
    } else await run(a, r);
  }

  const headerStatus = (
    <div className="app-status">
      {!online && (
        <span className="status-pill offline">
          <WifiOff size={14} /> Sin conexión · todo funciona
        </span>
      )}
      {data.pending.length > 0 && (
        <button className="status-pill cloud pend" onClick={() => setTab('guardadas')} title="Planillas guardadas sin conexión, en espera de número oficial">
          <CloudOff size={14} /> {data.pending.length} pendiente{data.pending.length > 1 ? 's' : ''} de número
        </button>
      )}
      {centralMode && cloud.status === 'signed-in' && !!cloud.role && online && !data.pending.length && (
        <span className="status-pill cloud" title={`Catálogo central sincronizado · ${cloud.email}`}>
          <Cloud size={14} /> {cloud.syncing ? 'Sincronizando…' : 'Central'}
        </span>
      )}
      {install && (
        <button
          className="install-btn"
          onClick={async () => {
            await install.prompt();
            setInstall(null);
          }}
        >
          <Download size={16} /> Instalar
        </button>
      )}
    </div>
  );

  if (bootError)
    return (
      <div className="boot">
        <img src={`${import.meta.env.BASE_URL}casur.png`} alt="CASUR" />
        <p>No se pudo abrir la base de datos local: {bootError}</p>
      </div>
    );
  if (!booted || !data.ready)
    return (
      <div className="boot">
        <img src={`${import.meta.env.BASE_URL}casur.png`} alt="CASUR" />
        <div className="boot-bar">
          <span />
        </div>
        <p>Preparando catálogos…</p>
      </div>
    );

  const noWorkers = !data.workers.some(w => w.active);
  return (
    <>
      <header className="appbar">
        <div className="appbar-in">
          <div className="brand">
            <span className="brand-logo">
              <img src={`${import.meta.env.BASE_URL}casur.png`} alt="CASUR" />
            </span>
            <span className="brand-text">
              <strong>Planillas Digitales</strong>
              <span>Productores · Labores manuales</span>
            </span>
          </div>
          {!mobile && (
            <nav className="topnav" aria-label="Principal">
              {NAV.map(n => (
                <button key={n.id} className={tab === n.id ? 'on' : ''} aria-current={tab === n.id ? 'page' : undefined} onClick={() => (setTab(n.id), setCatTab(undefined))}>
                  {n.icon}
                  <span>{n.label}</span>
                  {n.id === 'guardadas' && data.reports.length > 0 && <em>{data.reports.length}</em>}
                </button>
              ))}
            </nav>
          )}
          {headerStatus}
        </div>
      </header>
      {update && (
        <div className="update-bar">
          <RefreshCw size={16} /> Hay una nueva versión disponible. Sus datos se conservan.
          <button onClick={() => update()}>Actualizar ahora</button>
        </div>
      )}
      <main className={`main tab-${tab}`}>
        {noWorkers && tab === 'nueva' && (
          <div className="banner banner-info">
            <Users size={18} />
            <span>
              <b>Catálogo de trabajadores pendiente en este dispositivo.</b>{' '}
              {cloudConfig()
                ? 'Inicie sesión una vez en Catálogos → Configuración → Catálogo central: los trabajadores se descargan y quedan disponibles sin conexión.'
                : 'Abra una vez su enlace privado de instancia o actívelo en Catálogos → Configuración.'}{' '}
              Los catálogos de haciendas, suertes, servicios y responsables ya están cargados.
            </span>
            <button onClick={() => (setTab('catalogos'), setCatTab('settings'))}>{cloudConfig() ? 'Iniciar sesión' : 'Activar'}</button>
          </div>
        )}
        {tab === 'nueva' && (
          <Editor
            data={data}
            draft={draft}
            setDraft={setDraft}
            dirty={dirty}
            nextNumber={nextNumber}
            next={next}
            central={centralMode}
            pendingSaved={!draft.number && !!baseline}
            saving={saving}
            onSave={() => save()}
            onOutput={draftOutput}
            onNew={newReport}
            onAddResponsible={() => setAddResp(true)}
          />
        )}
        {tab === 'guardadas' && (
          <Saved
            data={data}
            onAction={savedAction}
            onOpenPending={async p => {
              if (dirty && !(await confirm({ title: 'Cambios sin guardar', body: <p>La planilla en edición tiene cambios sin guardar. Si continúa, se descartarán.</p>, confirm: 'Descartar y continuar', tone: 'danger' }))) return;
              const { savedAt: _s, lastError: _e, ...r } = p;
              const d = { ...r, number: '' } as Report;
              setDraftState(d);
              setBaseline(snapshot(d));
              setTab('nueva');
            }}
          />
        )}
        {tab === 'catalogos' && <Catalogs key={catTab || 'x'} data={data} initialTab={catTab} />}
        <footer className="app-foot">
          Planillas Digitales Productores CASUR · v{APP_VERSION} · Datos guardados localmente en este dispositivo
        </footer>
      </main>
      {mobile && (
        <nav className="bottomnav" aria-label="Principal">
          {NAV.map(n => (
            <button key={n.id} className={tab === n.id ? 'on' : ''} aria-current={tab === n.id ? 'page' : undefined} onClick={() => (setTab(n.id), setCatTab(undefined))}>
              {n.icon}
              <span>{n.short}</span>
            </button>
          ))}
        </nav>
      )}
      {preview && (
        <Preview
          report={preview.report}
          blob={preview.blob}
          provisional={preview.provisional}
          error={preview.error}
          onClose={() => setPreview(null)}
          onAction={k => (preview.source === 'draft' ? draftOutput(k) : run(k, preview.report))}
        />
      )}
      {addResp && <AddResponsible data={data} onClose={() => setAddResp(false)} onAdded={r => setDraft(d => ({ ...d, author: r.name, authorCode: r.code }))} />}
    </>
  );
}

function AddResponsible({ data, onClose, onAdded }: { data: Data; onClose: () => void; onAdded: (r: { name: string; code: string }) => void }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const toast = useToast();
  async function save() {
    if (!name.trim() || !/^\d+$/.test(code.trim())) return toast('Escriba el nombre y un código numérico.', { kind: 'error' });
    if (data.responsibles.some(r => r.code === code.trim())) return toast('Ya existe un responsable con ese código.', { kind: 'error' });
    await db.responsibles.put({ code: code.trim(), name: name.trim(), active: true });
    await db.settings.put({ key: 'lastResponsible', value: code.trim() });
    onAdded({ name: name.trim(), code: code.trim() });
    toast(`${name.trim()} agregado y seleccionado.`);
    onClose();
  }
  return (
    <Modal
      size="sm"
      title="Agregar responsable"
      icon={<Plus size={18} />}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancelar</button>
          <button className="primary" onClick={save}>
            <Check size={16} /> Guardar y seleccionar
          </button>
        </>
      }
    >
      <form className="form-grid" onSubmit={e => (e.preventDefault(), save())}>
        <Field label="Nombre" className="span-2">
          <input value={name} onChange={e => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Código">
          <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} inputMode="numeric" />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
