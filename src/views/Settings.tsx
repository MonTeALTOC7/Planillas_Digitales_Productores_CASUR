import React, { useEffect, useState } from 'react';
import { Plus, Check, Copy, DatabaseBackup, Download, Hash, KeyRound, Link2, RotateCcw, ShieldCheck, TriangleAlert, Upload, Info, HardDrive, Users } from 'lucide-react';
import { db } from '../data/db';
import type { Data } from '../data/store';
import { Combo } from '../components/Combo';
import { Field, Modal, useConfirm, useToast } from '../components/ui';
import { getRemesas, nextInfo, registerRemesa, remesaEnd, type NextInfo, type Remesa } from '../data/numbering';
import { changePin, verifyPin } from '../data/pin';
import { APP_VERSION, createBackup, mergeBackup, parseBackup, replaceWithBackup, resetAll, reviewBackup, type Backup, type Review } from '../data/backup';
import { applyInstance, buildInstanceLink, decodeInstance } from '../data/institutional';
import { downloadBlob } from '../data/outputs';
import { PRODUCER_CATALOG, initialize } from '../data/seed';
import { PinInput } from './Saved';
import { CloudCard } from './CloudCard';
import { cloudConfig, getCloudState, registerRemoteRemesa } from '../data/cloud';

export function SettingsPanel({ data }: { data: Data }) {
  const toast = useToast();
  const [info, setInfo] = useState<NextInfo | null>(null);
  const [remesas, setRemesas] = useState<Remesa[]>([]);
  const [newRemesa, setNewRemesa] = useState(false);
  useEffect(() => {
    nextInfo().then(setInfo);
    getRemesas().then(setRemesas);
  }, [data.reports.length, data.deleted.length, data.settings.last, data.settings.seriesPrefix, data.settings.remesas, data.settings.remesaActiva]);

  const [pinCur, setPinCur] = useState('');
  const [pinNew, setPinNew] = useState('');
  const [pinNew2, setPinNew2] = useState('');
  const [pinErr, setPinErr] = useState('');

  const [restore, setRestore] = useState<{ backup: Backup; review: Review; file: string } | null>(null);
  const [danger, setDanger] = useState<null | 'reset' | 'replace'>(null);
  const [instCode, setInstCode] = useState('');
  const [storage, setStorage] = useState<{ persisted: boolean; usage?: number } | null>(null);
  useEffect(() => {
    (async () => setStorage({ persisted: (await navigator.storage?.persisted?.()) ?? false, usage: (await navigator.storage?.estimate?.())?.usage }))();
  }, []);

  const resp = data.responsibles.filter(r => r.active);
  const institutional = data.workers.filter(w => w.source === 'institutional');

  return (
    <div className="settings-grid">
      <section className="card set-card">
        <h3>
          <Check size={18} /> Valores predeterminados
        </h3>
        <p className="muted">Se aplican al iniciar una nueva planilla.</p>
        <Combo
          label="Responsable predeterminado"
          value={data.settings.defaultResponsible || ''}
          options={resp.map(r => ({ value: r.code, label: r.name, detail: r.code }))}
          display={o => `${o.label} — ${o.detail}`}
          onChange={v => db.settings.bulkPut([{ key: 'defaultResponsible', value: v }, { key: 'lastResponsible', value: v }]).then(() => toast('Responsable predeterminado actualizado.'))}
        />
        <Combo
          label="Hacienda predeterminada"
          value={data.settings.defaultFarm || ''}
          options={data.farms.filter(f => f.active !== false).map(f => ({ value: f.code, label: f.code, detail: f.name }))}
          display={o => `${o.label} — ${o.detail}`}
          onChange={v => {
            db.settings.put({ key: 'defaultFarm', value: v }).then(() => toast('Hacienda predeterminada actualizada.'));
            try {
              const c = JSON.parse(localStorage.getItem('casur.capture.v2') || '{}');
              localStorage.setItem('casur.capture.v2', JSON.stringify({ ...c, farm: v, lot: '' }));
            } catch {}
          }}
        />
      </section>

      <section className="card set-card remesa-card">
        <h3>
          <Hash size={18} /> Control de remesa y consecutivos
        </h3>
        <p className="muted">
          Remesa física de <b>500 planillas</b> entregadas por <b>Agrícola</b>. La página física es solo de control interno: no aparece en PDF, Excel ni PNG. Las planillas anuladas y eliminadas conservan su número y su página; ningún número se reutiliza.
        </p>
        <p className="mode-line" data-testid="modo-numeracion">
          {data.settings.numberingMode === 'central' ? (
            <>
              <span className="chip chip-warn">Numeración central</span> El servidor asigna el consecutivo. Este dispositivo nunca numera localmente; sin conexión las planillas quedan pendientes de número.
            </>
          ) : (
            <>
              <span className="chip chip-ok">Numeración local</span> Este dispositivo asigna el consecutivo al guardar. Use un solo dispositivo por remesa para evitar números repetidos.
            </>
          )}
        </p>
        {info && <RemesaStats info={info} />}
        {info?.exhausted && (
          <div className="warn-box danger">
            <TriangleAlert size={16} />
            <span>Remesa agotada. No se pueden guardar planillas nuevas hasta registrar una nueva remesa.</span>
          </div>
        )}
        <div className="btn-row">
          <button onClick={() => setNewRemesa(true)}>
            <Plus size={16} /> Registrar nueva remesa…
          </button>
        </div>
        {remesas.length > 0 && (
          <details className="remesa-history">
            <summary>Historial de remesas ({remesas.length})</summary>
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>Remesa</th>
                  <th>Rango</th>
                  <th className="num">Páginas</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {[...remesas].reverse().map(r => (
                  <tr key={r.id}>
                    <td className="mono strong">{r.id}</td>
                    <td className="mono">
                      {r.prefix}
                      {r.startNumber}–{r.prefix}
                      {remesaEnd(r)}
                    </td>
                    <td className="num">
                      {r.startPage}–{r.totalPages}
                    </td>
                    <td>{r.id === info?.remesa.id ? <span className="chip chip-ok">Activa</span> : <span className="chip chip-muted">Cerrada{r.closedAt ? ` ${new Date(r.closedAt).toLocaleDateString('es-NI')}` : ''}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>

      <CloudCard data={data} />

      <section className="card set-card">
        <h3>
          <Users size={18} /> Catálogo institucional de trabajadores
        </h3>
        {institutional.length ? (
          <p>
            <span className="chip chip-ok">Activo</span> {institutional.filter(w => w.active).length} trabajadores · {data.settings.cloudCatalog ? <>origen: <b>catálogo central</b></> : <>versión <b>{data.settings.institutionalVersion}</b></>}. Guardado de forma permanente en este dispositivo.
          </p>
        ) : (
          <p>
            <span className="chip chip-warn">Pendiente</span> Abra su enlace de instancia una vez en este dispositivo, o pegue aquí el enlace o el código.
          </p>
        )}
        <Field label="Enlace o código de instancia">
          <textarea rows={2} value={instCode} onChange={e => setInstCode(e.target.value)} placeholder="https://…#instancia=…" />
        </Field>
        <div className="btn-row">
          <button
            disabled={!instCode.trim()}
            onClick={async () => {
              try {
                const r = await applyInstance(await decodeInstance(instCode));
                setInstCode('');
                toast(r.unchanged ? 'El catálogo ya estaba activo y actualizado.' : `Catálogo activado: ${r.total} trabajadores${r.corrected.length ? `, ${r.corrected.length} nombres corregidos` : ''}${r.demoDisabled ? `, ${r.demoDisabled} ficticios desactivados` : ''}.`);
              } catch (e) {
                toast((e as Error).message, { kind: 'error' });
              }
            }}
          >
            <Link2 size={16} /> Activar catálogo
          </button>
          {data.workers.some(w => w.active && w.source !== 'demo') && (
            <button
              className="ghost"
              onClick={async () => {
                const ws = data.workers.filter(w => w.active && w.source !== 'demo');
                const link = await buildInstanceLink(ws, data.settings.institutionalVersion || `local-${new Date().toISOString().slice(0, 10)}`);
                try {
                  await navigator.clipboard.writeText(link);
                  toast('Enlace privado copiado. Ábralo una vez en otro dispositivo para cargar los trabajadores. No lo publique.', { ttl: 7000 });
                } catch {
                  prompt('Copie el enlace privado de instancia:', link);
                }
              }}
            >
              <Copy size={16} /> Copiar enlace para otro dispositivo
            </button>
          )}
        </div>
        <p className="muted small">Los nombres de trabajadores no se publican en el código de la página: viajan solo en el enlace privado (fragmento #, que no se envía al servidor) y quedan guardados en este navegador.</p>
      </section>

      <section className="card set-card">
        <h3>
          <KeyRound size={18} /> PIN administrativo
        </h3>
        <p className="muted">Se solicita solo para eliminar planillas guardadas, restaurar con reemplazo, restablecer datos y cambiar el PIN.</p>
        <form
          className="grid-3"
          onSubmit={async e => {
            e.preventDefault();
            setPinErr('');
            if (pinNew !== pinNew2) return setPinErr('La confirmación no coincide.');
            try {
              await changePin(pinCur, pinNew);
              setPinCur('');
              setPinNew('');
              setPinNew2('');
              toast('PIN administrativo actualizado.');
            } catch (err) {
              setPinErr((err as Error).message);
            }
          }}
        >
          <Field label="PIN actual">
            <input type="password" inputMode="numeric" maxLength={8} value={pinCur} onChange={e => setPinCur(e.target.value.replace(/\D/g, ''))} autoComplete="off" />
          </Field>
          <Field label="Nuevo PIN">
            <input type="password" inputMode="numeric" maxLength={8} value={pinNew} onChange={e => setPinNew(e.target.value.replace(/\D/g, ''))} autoComplete="off" />
          </Field>
          <Field label="Confirmar">
            <input type="password" inputMode="numeric" maxLength={8} value={pinNew2} onChange={e => setPinNew2(e.target.value.replace(/\D/g, ''))} autoComplete="off" />
          </Field>
          {pinErr && <span className="err span-3">{pinErr}</span>}
          <button type="submit" disabled={pinCur.length < 4 || pinNew.length < 4}>
            <ShieldCheck size={16} /> Cambiar PIN
          </button>
        </form>
      </section>

      <section className="card set-card">
        <h3>
          <DatabaseBackup size={18} /> Respaldo y restauración
        </h3>
        <p className="muted">El respaldo incluye trabajadores, responsables, haciendas y suertes, servicios, planillas, consecutivos, registros de anulación y eliminación y la configuración (excepto el PIN).</p>
        <div className="btn-row">
          <button
            className="primary"
            onClick={async () => {
              const b = await createBackup();
              await downloadBlob(new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' }), `respaldo_planillas_casur_${new Date().toISOString().slice(0, 10)}.json`);
              await db.settings.put({ key: 'lastBackup', value: Date.now() });
              toast(`Respaldo descargado: ${b.reports.length} planillas, ${b.workers.length} trabajadores.`);
            }}
          >
            <Download size={16} /> Descargar respaldo
          </button>
          <label className="button">
            <Upload size={16} /> Restaurar respaldo…
            <input
              hidden
              type="file"
              accept=".json,application/json"
              onChange={async e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  const backup = parseBackup(await file.text());
                  setRestore({ backup, review: await reviewBackup(backup), file: file.name });
                } catch (err) {
                  toast((err as Error).message, { kind: 'error' });
                }
              }}
            />
          </label>
        </div>
        {data.settings.lastBackup && <p className="muted small">Último respaldo: {new Date(data.settings.lastBackup).toLocaleString('es-NI', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
      </section>

      <section className="card set-card">
        <h3>
          <Info size={18} /> Versión y datos
        </h3>
        <dl className="kv">
          <dt>Aplicación</dt>
          <dd>Planillas Digitales Productores CASUR · v{APP_VERSION}</dd>
          <dt>Catálogo de haciendas</dt>
          <dd>
            {PRODUCER_CATALOG.version} · aforo {PRODUCER_CATALOG.aforo} · consolidación {PRODUCER_CATALOG.consolidation} · zona {PRODUCER_CATALOG.zone}
          </dd>
          <dt>Contenido</dt>
          <dd>
            {data.farms.length} haciendas · {data.farms.reduce((a, f) => a + f.lots.length, 0)} suertes · {data.services.length} servicios · {data.workers.filter(w => w.active).length} trabajadores activos
          </dd>
          <dt>Almacenamiento</dt>
          <dd>
            <HardDrive size={14} /> {storage?.persisted ? 'Persistente (el navegador no lo borrará automáticamente)' : 'Estándar'}
            {storage?.usage ? ` · ${(storage.usage / 1024 / 1024).toFixed(1)} MB` : ''}
          </dd>
        </dl>
      </section>

      <section className="card set-card danger-zone">
        <h3>
          <TriangleAlert size={18} /> Restablecer todos los datos
        </h3>
        <p className="muted">Borra las planillas guardadas y los catálogos editables de este dispositivo y vuelve a cargar los catálogos base. Se conservan: los consecutivos utilizados (no se reutilizan), las remesas, el catálogo institucional de trabajadores, el borrador en edición, las planillas pendientes de número y el PIN. Descargue antes un respaldo.</p>
        <button className="danger-ghost" onClick={() => setDanger('reset')}>
          <RotateCcw size={16} /> Restablecer datos…
        </button>
      </section>

      {newRemesa && info && <NewRemesaDialog info={info} onClose={() => setNewRemesa(false)} />}

      {restore && (
        <Modal
          title="Revisar respaldo antes de restaurar"
          subtitle={`${restore.file} · versión ${restore.backup.version}${restore.backup.exportedAt ? ` · ${new Date(restore.backup.exportedAt).toLocaleString('es-NI')}` : ''}`}
          icon={<Upload size={18} />}
          size="md"
          onClose={() => setRestore(null)}
          footer={
            <>
              <button onClick={() => setRestore(null)}>Cancelar</button>
              <button className="danger-ghost" onClick={() => setDanger('replace')}>
                Reemplazar todo (PIN)
              </button>
              <button
                className="primary"
                onClick={async () => {
                  const n = await mergeBackup(restore.backup);
                  setRestore(null);
                  toast(`Respaldo combinado: ${n} registros nuevos. No se sobrescribió información existente.`);
                }}
              >
                <Check size={16} /> Combinar sin sobrescribir
              </button>
            </>
          }
        >
          <table className="data-table compact">
            <thead>
              <tr>
                <th>Contenido</th>
                <th className="num">En respaldo</th>
                <th className="num">Nuevos</th>
                <th className="num">Iguales</th>
                <th className="num">Diferentes</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(restore.review.counts).map(([k, c]) => (
                <tr key={k}>
                  <td className="strong">{k}</td>
                  <td className="num">{c.incoming}</td>
                  <td className="num">{c.new}</td>
                  <td className="num muted">{c.existing}</td>
                  <td className={`num ${c.conflicts ? 'warn-text' : 'muted'}`}>{c.conflicts}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(restore.review.reportConflicts.length > 0 || restore.review.deletedCollisions.length > 0) && (
            <div className="warn-box column">
              {restore.review.reportConflicts.length > 0 && (
                <span>
                  <TriangleAlert size={14} /> Planillas con el mismo número pero contenido distinto: {restore.review.reportConflicts.join(', ')}. Al combinar se conserva la versión de este dispositivo.
                </span>
              )}
              {restore.review.deletedCollisions.length > 0 && (
                <span>
                  <TriangleAlert size={14} /> Planillas eliminadas en este dispositivo: {restore.review.deletedCollisions.join(', ')}. No se restaurarán al combinar.
                </span>
              )}
            </div>
          )}
          <p className="muted">«Combinar» solo agrega lo que no existe. «Reemplazar todo» sustituye los datos de este dispositivo por los del respaldo y requiere PIN.</p>
        </Modal>
      )}

      {danger && (
        <PinConfirm
          title={danger === 'reset' ? 'Restablecer todos los datos' : 'Reemplazar datos con el respaldo'}
          body={
            danger === 'reset'
              ? 'Se borrarán las planillas guardadas y los catálogos editables de este dispositivo. Los consecutivos usados quedan registrados y no se reutilizarán; se conservan los trabajadores institucionales, el borrador y las pendientes. Esta acción no se puede deshacer.'
              : 'Los datos actuales de este dispositivo serán sustituidos por los del respaldo. El consecutivo de este dispositivo no retrocederá.'
          }
          confirm={danger === 'reset' ? 'Restablecer' : 'Reemplazar'}
          onClose={() => setDanger(null)}
          onConfirm={async () => {
            if (danger === 'reset') {
              await resetAll();
              await initialize();
              localStorage.removeItem('casur.capture.v2');
              toast('Datos restablecidos. Se cargaron nuevamente los catálogos base.');
            } else if (restore) {
              await replaceWithBackup(restore.backup);
              await initialize();
              setRestore(null);
              toast('Respaldo restaurado (reemplazo completo).');
            }
            setDanger(null);
          }}
        />
      )}
    </div>
  );
}

export function RemesaStats({ info }: { info: NextInfo }) {
  const r = info.remesa;
  const pct = Math.min(100, info.usedPct);
  return (
    <div className="remesa-stats">
      <dl className="kv remesa-kv">
        <dt>Consecutivo inicial de la remesa</dt>
        <dd className="mono">
          {r.prefix}
          {r.startNumber}
        </dd>
        <dt>Página inicial</dt>
        <dd>{r.startPage}</dd>
        <dt>Planillas de la remesa (talonario)</dt>
        <dd>{r.totalPages}</dd>
        <dt>Disponibilidad inicial en la aplicación</dt>
        <dd data-testid="remesa-disponibilidad">
          {remesaEnd(r) - r.startNumber + 1} planillas ({r.prefix}
          {r.startNumber}–{r.prefix}
          {remesaEnd(r)}, páginas {r.startPage}–{r.totalPages})
        </dd>
        <dt>Último consecutivo utilizado</dt>
        <dd className="mono" data-testid="remesa-ultimo">
          {info.lastUsed ? info.lastUsed.number : '— (ninguno en esta remesa)'}
        </dd>
        <dt>Página del último consecutivo</dt>
        <dd data-testid="remesa-ultima-pagina">{info.lastUsed ? `${info.lastUsed.page} de ${r.totalPages}` : `— (páginas 1–${r.startPage - 1} usadas antes)`}</dd>
        <dt>Próximo consecutivo</dt>
        <dd className="mono strong" data-testid="remesa-proximo">
          {info.number || 'Remesa agotada'}
        </dd>
        <dt>Próxima página</dt>
        <dd className="strong" data-testid="remesa-proxima-pagina">
          {info.page ? `${info.page} de ${r.totalPages}` : '—'}
        </dd>
        <dt>Planillas restantes</dt>
        <dd data-testid="remesa-restantes">{info.remaining}</dd>
        <dt>Utilización del talonario</dt>
        <dd data-testid="remesa-uso">{pct.toLocaleString('es-NI', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %</dd>
      </dl>
      <div className="meter remesa-meter" role="meter" aria-label="Utilización de la remesa" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <span style={{ width: `${pct}%` }} className={pct >= 95 ? 'danger' : pct >= 85 ? 'warn' : ''} />
      </div>
    </div>
  );
}

function NewRemesaDialog({ info, onClose }: { info: NextInfo; onClose: () => void }) {
  const toast = useToast();
  const [prefix, setPrefix] = useState(info.remesa.prefix);
  const [start, setStart] = useState(String(Math.max(info.highest + 1, info.remesa.startNumber)));
  const [page, setPage] = useState('1');
  const [total, setTotal] = useState('500');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const s = Number(start), pg = Number(page), t = Number(total);
  const end = s && pg && t ? s + (t - pg) : 0;
  return (
    <Modal
      size="sm"
      title="Registrar nueva remesa"
      subtitle="La remesa actual quedará cerrada y conservada en el historial."
      icon={<Hash size={18} />}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancelar</button>
          <button
            className="primary"
            onClick={async () => {
              try {
                if ((await db.settings.get('numberingMode'))?.value === 'central') {
                  // Modo central: la remesa se registra en el servidor (solo administradores) y se sincroniza.
                  if (getCloudState().role !== 'admin') throw Error('La numeración es central: solo un administrador con sesión iniciada puede registrar la nueva remesa.');
                  await registerRemoteRemesa({ prefix, startNumber: s, startPage: pg, totalPages: t, note });
                  toast(`Remesa ${prefix}${s} registrada en el servidor. Próximo consecutivo: ${prefix}${s} (página ${pg}).`);
                  return onClose();
                }
                const r = await registerRemesa({ prefix, startNumber: s, startPage: pg, totalPages: t, note });
                toast(`Remesa ${r.id} registrada. Próximo consecutivo: ${r.prefix}${r.startNumber} (página ${r.startPage}).`);
                onClose();
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            <Check size={16} /> Registrar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Serie">
          <input value={prefix} onChange={e => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} maxLength={3} className="mono" />
        </Field>
        <Field label="Consecutivo inicial">
          <input value={start} onChange={e => setStart(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className="mono" />
        </Field>
        <Field label="Página inicial">
          <input value={page} onChange={e => setPage(e.target.value.replace(/\D/g, ''))} inputMode="numeric" />
        </Field>
        <Field label="Total de páginas">
          <input value={total} onChange={e => setTotal(e.target.value.replace(/\D/g, ''))} inputMode="numeric" />
        </Field>
        <Field label="Observación" className="span-2">
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={120} />
        </Field>
      </div>
      {end > 0 && (
        <p className="muted">
          Rango: <b className="mono">
            {prefix}
            {s}
          </b>{' '}
          (página {pg}) a{' '}
          <b className="mono">
            {prefix}
            {end}
          </b>{' '}
          (página {t}) · {end - s + 1} planillas disponibles.
        </p>
      )}
      <p className="muted small">El mayor consecutivo usado en este dispositivo es {info.highest ? `${info.remesa.prefix}${info.highest}` : 'ninguno'}. El consecutivo inicial debe ser mayor y no superponerse con otra remesa.</p>
      {err && <span className="err">{err}</span>}
    </Modal>
  );
}

function PinConfirm({ title, body, confirm, onClose, onConfirm }: { title: string; body: string; confirm: string; onClose: () => void; onConfirm: () => Promise<void> }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const go = async () => {
    if (!(await verifyPin(pin))) {
      setErr('PIN incorrecto. No se realizó ningún cambio.');
      setPin('');
      return;
    }
    await onConfirm();
  };
  return (
    <Modal
      size="sm"
      tone="danger"
      icon={<TriangleAlert size={20} />}
      title={title}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancelar</button>
          <button className="danger" disabled={pin.length < 4} onClick={go}>
            {confirm}
          </button>
        </>
      }
    >
      <div className="warn-box">
        <TriangleAlert size={18} />
        <span>{body}</span>
      </div>
      <form onSubmit={e => (e.preventDefault(), pin.length >= 4 && go())}>
        <PinInput value={pin} onChange={v => (setPin(v), setErr(''))} error={err} />
      </form>
    </Modal>
  );
}
