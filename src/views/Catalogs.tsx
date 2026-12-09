import React, { useMemo, useState } from 'react';
import { Building2, Download, Layers, Pencil, Plus, Search, Settings, Upload, UserRound, Users, Wrench, X, Check, TriangleAlert } from 'lucide-react';
import { getCloudState, syncAll } from '../data/cloud';
import { db, norm, shortCodeOf, type Farm, type Responsible, type Service, type Worker } from '../data/db';
import { isLotInactive, sortedLots, type Data } from '../data/store';
import { Combo } from '../components/Combo';
import { Field, Modal, Switch, useMedia, useToast } from '../components/ui';
import { applyImport, planImport, toCSV, CSV_COLUMNS, type CatalogKind, type ImportPlan } from '../data/csv';
import { downloadBlob } from '../data/outputs';
import { SettingsPanel } from './Settings';

type Tab = CatalogKind | 'settings';
const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'workers', label: 'Trabajadores', icon: <Users size={17} /> },
  { id: 'responsibles', label: 'Responsables', icon: <UserRound size={17} /> },
  { id: 'farms', label: 'Haciendas', icon: <Building2 size={17} /> },
  { id: 'lots', label: 'Suertes', icon: <Layers size={17} /> },
  { id: 'services', label: 'Labores y servicios', icon: <Wrench size={17} /> },
  { id: 'settings', label: 'Configuración', icon: <Settings size={17} /> },
];

/** Sugiere el nombre para planilla: primer nombre + primer apellido. */
export function suggestShortName(full: string) {
  const t = full.trim().toUpperCase().split(/\s+/).filter(x => !['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y'].includes(x));
  if (t.length <= 2) return t.join(' ');
  return `${t[0]} ${t.length >= 4 ? t[t.length - 2] : t[t.length - 1]}`;
}

export function Catalogs({ data, initialTab }: { data: Data; initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab || 'workers');
  const [q, setQ] = useState('');
  const [inactive, setInactive] = useState(false);
  const [lotFarm, setLotFarm] = useState('993');
  const [edit, setEdit] = useState<{ kind: CatalogKind; item?: any } | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const toast = useToast();
  const mobile = useMedia('(max-width: 900px)');

  const counts: Record<Tab, string> = {
    workers: `${data.workers.filter(w => w.active).length}`,
    responsibles: `${data.responsibles.filter(r => r.active).length}`,
    farms: `${data.farms.length}`,
    lots: `${data.farms.reduce((a, f) => a + f.lots.length, 0)}`,
    services: `${data.services.length}`,
    settings: '',
  };
  const match = (...xs: (string | undefined)[]) => !q.trim() || norm(q.trim()).split(/\s+/).every(t => norm(xs.join(' ')).includes(t));

  async function exportCsv(kind: CatalogKind) {
    await downloadBlob(new Blob([toCSV(kind, data)], { type: 'text/csv;charset=utf-8' }), `catalogo_${kind}_${new Date().toISOString().slice(0, 10)}.csv`);
    toast('Catálogo exportado en CSV.');
  }
  async function importCsv(kind: CatalogKind, file: File) {
    try {
      setPlan(await planImport(kind, await file.text()));
    } catch (e) {
      toast(`No se pudo leer el archivo: ${(e as Error).message}`, { kind: 'error' });
    }
  }
  const toggle = async (kind: CatalogKind, item: any, v: boolean) => {
    if (kind === 'workers') {
      await db.workers.update(item.code, { active: v, ...(getCloudState().role === 'admin' ? { cloudDirty: true } : {}) });
      if (getCloudState().role === 'admin') void syncAll();
    }
    if (kind === 'responsibles') {
      if (!v && data.settings.defaultResponsible === item.code) return toast('No se puede desactivar el responsable predeterminado. Cambie primero el predeterminado en Configuración.', { kind: 'error' });
      await db.responsibles.update(item.code, { active: v });
    }
    if (kind === 'farms') {
      if (!v && data.settings.defaultFarm === item.code) return toast('No se puede desactivar la hacienda predeterminada.', { kind: 'error' });
      await db.farms.update(item.code, { active: v });
    }
    if (kind === 'services') await db.services.update([item.labor, item.sap, item.unit], { active: v });
    toast(v ? 'Registro activado.' : 'Registro desactivado. Las planillas anteriores no cambian.', { kind: 'info' });
  };

  const kind = tab as CatalogKind;
  const toolbar =
    tab !== 'settings' ? (
      <div className="cat-toolbar">
        <div className="search-box grow">
          <Search size={16} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar…" aria-label="Buscar en el catálogo" />
          {q && (
            <button className="icon-btn ghost sm" aria-label="Limpiar" onClick={() => setQ('')}>
              <X size={15} />
            </button>
          )}
        </div>
        {tab === 'lots' && (
          <div className="lot-farm">
            <Combo compact value={lotFarm} onChange={v => v && setLotFarm(v)} options={data.farms.map(f => ({ value: f.code, label: f.code, detail: f.name }))} display={o => `${o.label} — ${o.detail}`} />
          </div>
        )}
        {tab !== 'lots' && (
          <label className="inline-switch">
            <Switch checked={inactive} onChange={setInactive} label="Mostrar inactivos" />
            <span>Mostrar inactivos</span>
          </label>
        )}
        <div className="cat-buttons">
          <label className="button ghost" title={`Columnas: ${CSV_COLUMNS[kind].join(';')}`}>
            <Upload size={16} /> <span className="hide-sm">Importar</span>
            <input
              hidden
              type="file"
              accept=".csv,.txt,text/csv"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) importCsv(kind, f);
                e.target.value = '';
              }}
            />
          </label>
          <button className="ghost" onClick={() => exportCsv(kind)}>
            <Download size={16} /> <span className="hide-sm">Exportar</span>
          </button>
          <button className="primary" onClick={() => setEdit({ kind, item: tab === 'lots' ? { farm: lotFarm } : undefined })}>
            <Plus size={16} /> Agregar
          </button>
        </div>
      </div>
    ) : null;

  let body: React.ReactNode = null;
  if (tab === 'workers') {
    const rows = data.workers.filter(w => (inactive || w.active) && match(w.code, w.shortCode, w.name, w.fullName));
    body = (
      <table className="data-table">
        <thead>
          <tr>
            <th className="num">Código planilla</th>
            <th className="hide-sm">Código completo</th>
            <th>Nombre para planilla</th>
            <th className="hide-md">Nombre completo</th>
            <th>Activo</th>
            <th className="c-act" />
          </tr>
        </thead>
        <tbody>
          {rows.map(w => (
            <tr key={w.code} className={w.active ? '' : 'inactive'}>
              <td className="num mono strong">{w.shortCode}</td>
              <td className="mono hide-sm">{w.code}</td>
              <td className="strong">
                {w.name}
                {w.source === 'demo' && <span className="badge badge-warn">Ficticio</span>}
                <div className="show-md muted">
                  <span className="show-sm-inline mono">{w.code} · </span>
                  {w.fullName}
                </div>
              </td>
              <td className="hide-md">{w.fullName}</td>
              <td>
                <Switch checked={w.active} onChange={v => toggle('workers', w, v)} label={`Activo ${w.name}`} />
              </td>
              <td className="c-act">
                <button className="icon-btn ghost" aria-label={`Editar ${w.name}`} onClick={() => setEdit({ kind: 'workers', item: w })}>
                  <Pencil size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
    if (!rows.length) body = <EmptyCat text={data.workers.length ? 'Ningún trabajador coincide.' : 'Aún no hay trabajadores. Active el catálogo institucional en Configuración o agregue trabajadores.'} />;
  }
  if (tab === 'responsibles') {
    const rows = data.responsibles.filter(r => (inactive || r.active) && match(r.code, r.name));
    body = (
      <table className="data-table">
        <thead>
          <tr>
            <th>Nombre</th>
            <th className="num">Código</th>
            <th>Predeterminado</th>
            <th>Activo</th>
            <th className="c-act" />
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.code} className={r.active ? '' : 'inactive'}>
              <td className="strong">{r.name}</td>
              <td className="num mono">{r.code}</td>
              <td>
                {data.settings.defaultResponsible === r.code ? (
                  <span className="chip chip-ok">Predeterminado</span>
                ) : (
                  <button className="link-btn sm" disabled={!r.active} onClick={() => db.settings.put({ key: 'defaultResponsible', value: r.code }).then(() => toast(`${r.name} es ahora el responsable predeterminado.`))}>
                    Usar como predeterminado
                  </button>
                )}
              </td>
              <td>
                <Switch checked={r.active} onChange={v => toggle('responsibles', r, v)} label={`Activo ${r.name}`} />
              </td>
              <td className="c-act">
                <button className="icon-btn ghost" aria-label={`Editar ${r.name}`} onClick={() => setEdit({ kind: 'responsibles', item: r })}>
                  <Pencil size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (tab === 'farms') {
    const rows = data.farms.filter(f => (inactive || f.active !== false) && match(f.code, f.name));
    body = (
      <table className="data-table">
        <thead>
          <tr>
            <th className="num">Código</th>
            <th>Hacienda</th>
            <th className="num">Suertes activas</th>
            <th className="num">Inactivas</th>
            <th>Activa</th>
            <th className="c-act" />
          </tr>
        </thead>
        <tbody>
          {rows.map(f => (
            <tr key={f.code} className={f.active === false ? 'inactive' : ''}>
              <td className="num mono strong">{f.code}</td>
              <td className="strong">
                {f.name} {data.settings.defaultFarm === f.code && <span className="chip chip-ok">Predeterminada</span>}
              </td>
              <td className="num">{f.lots.length - (f.inactiveLots?.length || 0)}</td>
              <td className="num muted">{f.inactiveLots?.length || 0}</td>
              <td>
                <Switch checked={f.active !== false} onChange={v => toggle('farms', f, v)} label={`Activa ${f.name}`} />
              </td>
              <td className="c-act">
                <button className="link-btn sm" onClick={() => (setLotFarm(f.code), setTab('lots'), setQ(''))}>
                  Suertes
                </button>
                <button className="icon-btn ghost" aria-label={`Editar ${f.name}`} onClick={() => setEdit({ kind: 'farms', item: f })}>
                  <Pencil size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (tab === 'lots') {
    const f = data.farms.find(x => x.code === lotFarm);
    const lots = sortedLots(f).filter(l => match(l));
    body = f ? (
      <>
        <div className="lot-summary">
          <b>
            {f.code} — {f.name}
          </b>
          <span>
            {f.lots.length} suertes · {f.lots.length - (f.inactiveLots?.length || 0)} activas · {f.inactiveLots?.length || 0} inactivas
          </span>
        </div>
        <div className="lot-grid">
          {lots.map(l => {
            const off = isLotInactive(f, l);
            return (
              <div key={l} className={`lot-chip ${off ? 'off' : ''}`}>
                <b className="mono">{l}</b>
                <span>{off ? 'Inactiva' : 'Activa'}</span>
                <Switch
                  checked={!off}
                  label={`Suerte ${l} activa`}
                  onChange={async v => {
                    const set = new Set(f.inactiveLots || []);
                    v ? set.delete(l) : set.add(l);
                    await db.farms.update(f.code, { inactiveLots: [...set] });
                  }}
                />
              </div>
            );
          })}
        </div>
      </>
    ) : null;
  }
  if (tab === 'services') {
    const rows = data.services.filter(s => (inactive || s.active !== false) && match(s.labor, s.laborName, s.sap, s.name, s.unit)).sort((a, b) => a.labor.localeCompare(b.labor) || a.sap.localeCompare(b.sap) || a.unit.localeCompare(b.unit));
    body = (
      <table className="data-table">
        <thead>
          <tr>
            <th>Labor</th>
            <th className="hide-md">Descripción labor</th>
            <th className="num">Servicio SAP</th>
            <th>Nombre servicio</th>
            <th>UM</th>
            <th>Activo</th>
            <th className="c-act" />
          </tr>
        </thead>
        <tbody>
          {rows.map(s => (
            <tr key={`${s.labor}|${s.sap}|${s.unit}`} className={s.active === false ? 'inactive' : ''}>
              <td>
                <span className="badge badge-info">{s.labor}</span>
              </td>
              <td className="hide-md">{s.laborName}</td>
              <td className="num mono strong">{s.sap}</td>
              <td>
                {s.name}
                <div className="show-md muted">{s.laborName}</div>
              </td>
              <td>
                <span className="badge badge-muted">{s.unit}</span>
              </td>
              <td>
                <Switch checked={s.active !== false} onChange={v => toggle('services', s, v)} label={`Activo ${s.labor} ${s.sap} ${s.unit}`} />
              </td>
              <td className="c-act">
                <button className="icon-btn ghost" aria-label={`Editar ${s.labor} ${s.sap} ${s.unit}`} onClick={() => setEdit({ kind: 'services', item: s })}>
                  <Pencil size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (tab === 'settings') body = <SettingsPanel data={data} />;

  return (
    <div className="catalogs">
      <div className="page-head">
        <div>
          <h1>Catálogos</h1>
          <p>Datos de trabajo guardados en este dispositivo. Disponibles sin conexión.</p>
        </div>
      </div>
      <div className="cat-layout">
        <nav className={mobile ? 'cat-tabs-h' : 'cat-tabs'} aria-label="Catálogos">
          {TABS.map(t => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => (setTab(t.id), setQ(''))} aria-current={tab === t.id}>
              {t.icon}
              <span>{t.label}</span>
              {counts[t.id] && <em>{counts[t.id]}</em>}
            </button>
          ))}
        </nav>
        <section className={`card cat-panel ${tab === 'settings' ? 'plain' : ''}`}>
          {tab !== 'settings' && (
            <div className="card-head">
              <div>
                <h2>{TABS.find(t => t.id === tab)!.label}</h2>
                <p>{describe(tab, data)}</p>
              </div>
            </div>
          )}
          {toolbar}
          <div className={tab === 'settings' ? '' : 'table-wrap'}>{body}</div>
        </section>
      </div>
      {edit && <EditDialog data={data} kind={edit.kind} item={edit.item} onClose={() => setEdit(null)} />}
      {plan && (
        <Modal
          title="Revisar importación"
          subtitle={`Catálogo: ${TABS.find(t => t.id === plan.kind)!.label}`}
          icon={<Upload size={18} />}
          onClose={() => setPlan(null)}
          footer={
            <>
              <button onClick={() => setPlan(null)}>Cancelar</button>
              <button
                className="primary"
                disabled={!plan.rows.length}
                onClick={async () => {
                  await applyImport(plan);
                  toast(`Importación completada: ${plan.added} nuevos, ${plan.updated} actualizados.`);
                  setPlan(null);
                }}
              >
                <Check size={16} /> Importar {plan.rows.length} filas
              </button>
            </>
          }
        >
          <div className="stat-row">
            <div>
              <b>{plan.added}</b>
              <span>nuevos</span>
            </div>
            <div>
              <b>{plan.updated}</b>
              <span>actualizan existentes</span>
            </div>
            <div>
              <b>{plan.warnings.length}</b>
              <span>advertencias</span>
            </div>
          </div>
          {plan.warnings.length > 0 && (
            <div className="warn-box column">
              {plan.warnings.slice(0, 12).map(w => (
                <span key={w}>
                  <TriangleAlert size={14} /> {w}
                </span>
              ))}
            </div>
          )}
          <p className="muted">La importación agrega o actualiza registros; no elimina información existente ni modifica planillas guardadas.</p>
        </Modal>
      )}
    </div>
  );
}

function describe(tab: Tab, d: Data) {
  if (tab === 'workers') return `${d.workers.filter(w => w.active).length} activos · código de planilla derivado del código completo`;
  if (tab === 'responsibles') return 'Personas que elaboran la planilla (ELABORÓ).';
  if (tab === 'farms') return `${d.farms.length} haciendas · zona 5-Productores · generación ${d.settings.producerCatalogVersion || ''}`;
  if (tab === 'lots') {
    const all = d.farms.reduce((a, f) => a + f.lots.length, 0);
    const off = d.farms.reduce((a, f) => a + (f.inactiveLots?.length || 0), 0);
    return `${all} suertes · ${all - off} activas · ${off} inactivas`;
  }
  if (tab === 'services') return `${d.services.length} registros · identificados por Labor + Servicio SAP + UM`;
  return '';
}

function EmptyCat({ text }: { text: string }) {
  return <div className="empty compact">{text}</div>;
}

/* ---------- Agregar / editar ---------- */
function EditDialog({ data, kind, item, onClose }: { data: Data; kind: CatalogKind; item?: any; onClose: () => void }) {
  const toast = useToast();
  const editing = !!item && kind !== 'lots';
  const [f, setF] = useState<Record<string, string>>((): Record<string, string> => {
    if (kind === 'workers') return { code: item?.code || '2-', fullName: item?.fullName || '', name: item?.name || '' };
    if (kind === 'responsibles') return { code: item?.code || '', name: item?.name || '' };
    if (kind === 'farms') return { code: item?.code || '', name: item?.name || '' };
    if (kind === 'lots') return { farm: item?.farm || '993', lot: '', inactive: '' };
    return { labor: item?.labor || '', laborName: item?.laborName || '', sap: item?.sap || '', name: item?.name || '', unit: item?.unit || '' };
  });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const [nameTouched, setNameTouched] = useState(editing);

  async function save() {
    const v = Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.trim()]));
    const required = kind === 'lots' ? ['farm', 'lot'] : Object.keys(v).filter(k => k !== 'inactive');
    if (required.some(k => !v[k] || v[k] === '2-')) return toast('Complete todos los campos.', { kind: 'error' });
    try {
      if (kind === 'workers') {
        const sc = shortCodeOf(v.code);
        const clash = data.workers.find(w => w.code !== (item?.code ?? v.code) && (w.code === v.code || w.shortCode === sc));
        if (clash) throw Error(`El código ${clash.code} (${clash.shortCode}) ya pertenece a ${clash.name}.`);
        await db.transaction('rw', db.workers, async () => {
          if (item && item.code !== v.code) await db.workers.delete(item.code);
          await db.workers.put({ code: v.code, shortCode: sc, fullName: v.fullName.toUpperCase(), name: v.name.toUpperCase(), active: item?.active ?? true, source: item?.source === 'institutional' ? 'institutional' : item?.source || 'user', updatedAt: Date.now(), ...(getCloudState().role === 'admin' ? { cloudDirty: true } : {}) } as Worker);
          if (getCloudState().role === 'admin') void syncAll();
        });
      } else if (kind === 'responsibles') {
        if (!/^\d+$/.test(v.code)) throw Error('El código del responsable debe ser numérico.');
        if (!item && (await db.responsibles.get(v.code))) throw Error('Ya existe un responsable con ese código.');
        await db.transaction('rw', db.responsibles, db.settings, async () => {
          if (item && item.code !== v.code) {
            await db.responsibles.delete(item.code);
            for (const key of ['defaultResponsible', 'lastResponsible']) if ((await db.settings.get(key))?.value === item.code) await db.settings.put({ key, value: v.code });
          }
          await db.responsibles.put({ code: v.code, name: v.name, active: item?.active ?? true } as Responsible);
        });
      } else if (kind === 'farms') {
        if (!item && (await db.farms.get(v.code))) throw Error('Ya existe una hacienda con ese código.');
        const old = await db.farms.get(v.code);
        await db.farms.put({ ...(old || { lots: [], inactiveLots: [], active: true }), code: v.code, name: v.name } as Farm);
      } else if (kind === 'lots') {
        const farm = await db.farms.get(v.farm);
        if (!farm) throw Error('Hacienda no encontrada.');
        if (farm.lots.includes(v.lot)) throw Error(`La suerte ${v.lot} ya existe en ${farm.name}.`);
        await db.farms.update(farm.code, { lots: [...farm.lots, v.lot], inactiveLots: f.inactive ? [...(farm.inactiveLots || []), v.lot] : farm.inactiveLots });
      } else {
        const key: [string, string, string] = [v.labor.toUpperCase(), v.sap, v.unit.toUpperCase()];
        if (!item && (await db.services.get(key))) throw Error('Ya existe esa combinación de Labor + Servicio SAP + UM.');
        await db.services.put({ labor: key[0], laborName: v.laborName, sap: key[1], name: v.name, unit: key[2], active: item?.active ?? true } as Service);
      }
      toast(editing ? 'Cambios guardados.' : 'Registro agregado.');
      onClose();
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
    }
  }

  const titles = { workers: 'trabajador', responsibles: 'responsable', farms: 'hacienda', lots: 'suerte', services: 'servicio SAP' };
  return (
    <Modal
      title={`${editing ? 'Editar' : 'Agregar'} ${titles[kind]}`}
      icon={editing ? <Pencil size={18} /> : <Plus size={18} />}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button onClick={onClose}>Cancelar</button>
          <button className="primary" onClick={save}>
            <Check size={16} /> Guardar
          </button>
        </>
      }
    >
      <form
        className="form-grid"
        onSubmit={e => {
          e.preventDefault();
          save();
        }}
      >
        {kind === 'workers' && (
          <>
            <Field label="Código completo" hint={`Código para planilla: ${shortCodeOf(f.code) || '—'}`}>
              <input value={f.code} onChange={set('code')} placeholder="2-000000" className="mono" />
            </Field>
            <Field label="Nombre completo" className="span-2">
              <input
                value={f.fullName}
                onChange={e => setF({ ...f, fullName: e.target.value.toUpperCase(), name: nameTouched ? f.name : suggestShortName(e.target.value) })}
                placeholder="NOMBRES Y APELLIDOS"
              />
            </Field>
            <Field label="Nombre para planilla" className="span-2" hint="Nombre corto que aparece en el formato oficial.">
              <input value={f.name} onChange={e => (setNameTouched(true), setF({ ...f, name: e.target.value.toUpperCase() }))} />
            </Field>
          </>
        )}
        {kind === 'responsibles' && (
          <>
            <Field label="Nombre" className="span-2">
              <input value={f.name} onChange={set('name')} />
            </Field>
            <Field label="Código">
              <input value={f.code} onChange={set('code')} inputMode="numeric" className="mono" />
            </Field>
          </>
        )}
        {kind === 'farms' && (
          <>
            <Field label="Código">
              <input value={f.code} onChange={set('code')} disabled={editing} className="mono" />
            </Field>
            <Field label="Nombre" className="span-2">
              <input value={f.name} onChange={set('name')} />
            </Field>
          </>
        )}
        {kind === 'lots' && (
          <>
            <div className="span-2">
              <Combo label="Hacienda" value={f.farm} onChange={farm => setF({ ...f, farm })} options={data.farms.map(x => ({ value: x.code, label: x.code, detail: x.name }))} display={o => `${o.label} — ${o.detail}`} />
            </div>
            <Field label="Código de suerte" hint="Se conservan ceros iniciales y letras (p. ej., 02A).">
              <input value={f.lot} onChange={e => setF({ ...f, lot: e.target.value.toUpperCase() })} className="mono" />
            </Field>
            <label className="inline-switch">
              <Switch checked={!f.inactive} onChange={v => setF({ ...f, inactive: v ? '' : '1' })} label="Activa" />
              <span>Activa</span>
            </label>
          </>
        )}
        {kind === 'services' && (
          <>
            <Field label="Código labor">
              <input value={f.labor} onChange={e => setF({ ...f, labor: e.target.value.toUpperCase() })} disabled={editing} className="mono" />
            </Field>
            <Field label="Servicio SAP">
              <input value={f.sap} onChange={set('sap')} disabled={editing} className="mono" />
            </Field>
            <Field label="Descripción labor" className="span-2">
              <input value={f.laborName} onChange={set('laborName')} />
            </Field>
            <Field label="Nombre servicio" className="span-2">
              <input value={f.name} onChange={set('name')} />
            </Field>
            <Field label="Unidad de medida" hint={editing ? 'Labor, SAP y UM forman la identidad del servicio.' : undefined}>
              <input value={f.unit} onChange={e => setF({ ...f, unit: e.target.value.toUpperCase() })} disabled={editing} className="mono" />
            </Field>
          </>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
