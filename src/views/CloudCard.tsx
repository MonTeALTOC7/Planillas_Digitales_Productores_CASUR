import React, { useState } from 'react';
import { Cloud, CloudOff, LogIn, LogOut, RefreshCw, Upload, Settings2 } from 'lucide-react';
import type { Data } from '../data/store';
import { Field, useConfirm, useToast } from '../components/ui';
import { CENTRAL_ENABLED, clearDeviceConfig, cloudConfig, getCloudState, publishLocalCatalog, retryReconcile, type Conflict, saveDeviceConfig, signIn, signOut, syncAll, useCloud } from '../data/cloud';

/** Catálogo central privado: inicio de sesión, sincronización y estado. Nunca muestra nombres de trabajadores. */
export function CloudCard({ data }: { data: Data }) {
  const cloud = useCloud();
  const toast = useToast();
  const confirm = useConfirm();
  const cfg = cloudConfig();
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCfg, setShowCfg] = useState(false);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const cat = data.settings.cloudCatalog as { at: number; count: number } | undefined;
  const queue = ((data.settings.cloudQueue as unknown[]) || []).length;
  const conflicts = (data.settings.cloudConflicts as Conflict[] | undefined) || [];

  if (!CENTRAL_ENABLED)
    return (
      <section className="card set-card cloud-card" data-testid="catalogo-central">
        <h3>
          <CloudOff size={18} /> Catálogo central y sincronización
        </h3>
        <p>
          <span className="chip chip-muted">Desactivado en esta versión</span>
        </p>
        <p className="muted">
          La aplicación trabaja de forma local: los trabajadores, las planillas y el consecutivo se guardan en este dispositivo y funcionan sin conexión. El catálogo central se activará en una fase posterior; el código está preparado, pero esta compilación no se conecta a ningún servidor.
        </p>
      </section>
    );

  async function doLogin() {
    if (!email.trim() || !pass) return toast('Escriba el correo y la contraseña.', { kind: 'error' });
    setBusy(true);
    try {
      await signIn(email, pass);
      setPass('');
      toast('Sesión iniciada. Catálogo central sincronizado en este dispositivo.');
    } catch (e) {
      toast((e as Error).message, { kind: 'error', ttl: 7000 });
    } finally {
      setBusy(false);
    }
  }

  const when = (t?: number) => (t ? new Date(t).toLocaleString('es-NI', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca');

  return (
    <section className="card set-card cloud-card" data-testid="catalogo-central">
      <h3>{cfg ? <Cloud size={18} /> : <CloudOff size={18} />} Catálogo central y sincronización</h3>
      {!cfg ? (
        <>
          <p className="muted">
            El catálogo central privado no está configurado en esta compilación. La aplicación funciona con el catálogo local y el enlace de instancia de la versión 0.2.0. Para activarlo se requiere el proyecto de Supabase de Planillas Digitales (consulte el README).
          </p>
          <details open={showCfg} onToggle={e => setShowCfg((e.target as HTMLDetailsElement).open)}>
            <summary>Configurar en este dispositivo (prueba piloto)</summary>
            <p className="muted">Solo la URL del proyecto y la clave publicable (sb_publishable_…). Nunca escriba aquí una clave secreta ni service_role.</p>
            <div className="cloud-form">
              <Field label="URL del proyecto">
                <input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://xxxxxxxx.supabase.co" autoComplete="off" spellCheck={false} />
              </Field>
              <Field label="Clave publicable">
                <input value={key} onChange={e => setKey(e.target.value)} placeholder="sb_publishable_…" autoComplete="off" spellCheck={false} />
              </Field>
              <button
                onClick={async () => {
                  if (!(await confirm({ title: 'Activar numeración central', body: <p>Desde ahora el número de planilla lo asignará el servidor y este dispositivo no volverá a numerar localmente. Sin conexión, las planillas quedarán pendientes de número.</p>, confirm: 'Activar' }))) return;
                  try {
                    saveDeviceConfig(url, key);
                  } catch (e) {
                    toast((e as Error).message, { kind: 'error', ttl: 7000 });
                  }
                }}
              >
                <Settings2 size={16} /> Guardar
              </button>
            </div>
          </details>
        </>
      ) : cloud.status === 'signed-in' && cloud.role ? (
        <>
          <p className="cloud-state">
            <span className="chip chip-ok">Conectado</span>
            <span>
              {cloud.email} · {cloud.role === 'admin' ? 'administrador' : 'digitador'}
            </span>
          </p>
          <p className="muted">
            Catálogo central: <b data-testid="central-count">{cat?.count ?? '—'}</b> trabajadores · última sincronización {when(cloud.lastSync || data.settings.cloudLastSync)}. Los números de planilla los asigna el servidor; sin conexión, las planillas nuevas quedan pendientes de número.
            {queue > 0 && ` ${queue} cambios de estado pendientes de enviar.`}
          </p>
          {cloud.lastError && <p className="err">{cloud.lastError}</p>}
          {conflicts.length > 0 && (
            <div className="warn-box danger column" data-testid="conflictos">
              <b>Conflictos de consecutivos ({conflicts.length}): no se asignan números oficiales hasta resolverlos.</b>
              <ul className="conflict-list">
                {conflicts.slice(0, 20).map(c => (
                  <li key={c.numero}>
                    <span className="mono">{c.numero}</span> — {c.motivo}
                  </li>
                ))}
              </ul>
              <span>Las planillas de este dispositivo no se modificaron. Un administrador debe revisar el registro en el servidor y luego reintentar la conciliación.</span>
              {cloud.role === 'admin' && (
                <button
                  onClick={async () => {
                    const left = await retryReconcile();
                    toast(left.length ? `Persisten ${left.length} conflicto(s).` : 'Conciliación completa: sin conflictos.', { kind: left.length ? 'error' : 'ok' });
                  }}
                >
                  <RefreshCw size={16} /> Reintentar conciliación
                </button>
              )}
            </div>
          )}
          <div className="cloud-actions">
            <button disabled={cloud.syncing || !navigator.onLine} onClick={() => syncAll().then(() => (getErr() ? toast(getErr()!, { kind: 'error' }) : toast('Sincronización completa.')))}>
              <RefreshCw size={16} className={cloud.syncing ? 'spin' : ''} /> {cloud.syncing ? 'Sincronizando…' : 'Sincronizar ahora'}
            </button>
            {cloud.role === 'admin' && (
              <button
                onClick={async () => {
                  if (!(await confirm({ title: 'Publicar catálogo local', body: <p>Se enviarán al catálogo central los trabajadores activos de este dispositivo (los ficticios de ejemplo se excluyen). Los registros existentes con el mismo código se actualizan; ninguno se elimina.</p>, confirm: 'Publicar' }))) return;
                  try {
                    const n = await publishLocalCatalog();
                    toast(`${n} trabajadores publicados en el catálogo central.`);
                  } catch (e) {
                    toast((e as Error).message, { kind: 'error' });
                  }
                }}
              >
                <Upload size={16} /> Publicar catálogo de este dispositivo
              </button>
            )}
            <button className="ghost" onClick={() => signOut().then(() => toast('Sesión cerrada. La copia local del catálogo se conserva para trabajar sin conexión.', { kind: 'info' }))}>
              <LogOut size={16} /> Cerrar sesión
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="cloud-state">
            {cloud.status === 'signed-in' ? <span className="chip chip-danger">Sin autorización</span> : <span className="chip chip-warn">Sin sesión</span>}
            <span className="muted">{cloud.status === 'loading' ? 'Comprobando sesión…' : cloud.status === 'signed-in' ? `${cloud.email} no es miembro autorizado.` : 'Inicie sesión una vez en cada dispositivo: el catálogo se descarga y queda disponible sin conexión.'}</span>
          </p>
          {cat && <p className="muted">Copia local del catálogo central: {cat.count} trabajadores (sincronizada {when(cat.at)}).</p>}
          <form
            className="cloud-form"
            onSubmit={e => {
              e.preventDefault();
              void doLogin();
            }}
          >
            <Field label="Correo">
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" />
            </Field>
            <Field label="Contraseña">
              <input type="password" value={pass} onChange={e => setPass(e.target.value)} autoComplete="current-password" />
            </Field>
            <button className="primary" type="submit" disabled={busy}>
              <LogIn size={16} /> {busy ? 'Ingresando…' : 'Iniciar sesión'}
            </button>
          </form>
          {cloud.status === 'signed-in' && (
            <div className="cloud-actions">
              <button className="ghost" onClick={() => void signOut()}>
                <LogOut size={16} /> Cerrar sesión
              </button>
            </div>
          )}
        </>
      )}
      {cfg?.source === 'dispositivo' && (
        <p className="muted small">
          Configuración guardada en este dispositivo ({cfg.url}).{' '}
          <button className="link-btn" onClick={() => clearDeviceConfig()}>
            Quitar configuración
          </button>
        </p>
      )}
    </section>
  );
}

const getErr = () => getCloudState().lastError;
