import React, { useEffect, useState } from 'react';
import { Check, Copy, DatabaseBackup, Download, Hash, KeyRound, Link2, RotateCcw, ShieldCheck, TriangleAlert, Upload, Info, HardDrive, Users } from 'lucide-react';
import { db } from '../data/db';
import type { Data } from '../data/store';
import { Combo } from '../components/Combo';
import { Field, Modal, useConfirm, useToast } from '../components/ui';
import { configureSeries, peekNext, BASE_LAST } from '../data/numbering';
import { changePin, verifyPin } from '../data/pin';
import { APP_VERSION, createBackup, mergeBackup, parseBackup, replaceWithBackup, resetAll, reviewBackup, type Backup, type Review } from '../data/backup';
import { applyInstance, buildInstanceLink, decodeInstance } from '../data/institutional';
import { downloadBlob } from '../data/outputs';
import { PRODUCER_CATALOG, initialize } from '../data/seed';
import { PinInput } from './Saved';

export function SettingsPanel({ data }: { data: Data }) {
  const toast = useToast();
  const [next, setNext] = useState('');
  const [series, setSeries] = useState('A');
  const [num, setNum] = useState('');
  useEffect(() => {
    peekNext().then(n => {
      setNext(n);
      const m = n.match(/^([A-Z]+)(\d+)$/);
      if (m) (setSeries(m[1]), setNum(m[2]));
    });
  }, [data.reports.length, data.settings.last, data.settings.seriesPrefix]);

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

      <section className="card set-card">
        <h3>
          <Hash size={18} /> Consecutivo
        </h3>
        <p className="muted">
          Próxima planilla: <b className="doc-number sm">{next}</b>. Informe histórico inicial: A{BASE_LAST}. La numeración es local a este dispositivo y nunca reutiliza números anulados o eliminados.
        </p>
        <div className="grid-2 narrow">
          <Field label="Serie">
            <input value={series} onChange={e => setSeries(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} maxLength={3} className="mono" />
          </Field>
          <Field label="Próximo número">
            <input value={num} onChange={e => setNum(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className="mono" />
          </Field>
        </div>
        <button
          onClick={async () => {
            try {
              await configureSeries(series, Number(num));
              toast(`Numeración configurada. Próxima planilla: ${series}${num}.`);
              setNext(await peekNext());
            } catch (e) {
              toast((e as Error).message, { kind: 'error' });
            }
          }}
        >
          <Check size={16} /> Aplicar numeración
        </button>
      </section>

      <section className="card set-card">
        <h3>
          <Users size={18} /> Catálogo institucional de trabajadores
        </h3>
        {institutional.length ? (
          <p>
            <span className="chip chip-ok">Activo</span> {institutional.filter(w => w.active).length} trabajadores · versión <b>{data.settings.institutionalVersion}</b>. Guardado de forma permanente en este dispositivo.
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
        <p className="muted">Borra catálogos y planillas de este dispositivo y vuelve a cargar los catálogos base. Los consecutivos utilizados se conservan para no reutilizarlos. Descargue antes un respaldo.</p>
        <button className="danger-ghost" onClick={() => setDanger('reset')}>
          <RotateCcw size={16} /> Restablecer datos…
        </button>
      </section>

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
              ? 'Se borrarán catálogos y planillas de este dispositivo. Los consecutivos usados quedan registrados y no se reutilizarán. Esta acción no se puede deshacer.'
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
