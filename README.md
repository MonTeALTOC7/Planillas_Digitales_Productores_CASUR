# Planillas Digitales Productores CASUR

Aplicación web instalable (PWA) para elaborar el **Informe diario de labores manuales realizadas** (formato CS-LAG-for-009, Marzo-2023, Versión N° 00) de la zona de productores. Funciona sin conexión; los datos se guardan en IndexedDB del navegador de cada dispositivo. Se publica únicamente en GitHub Pages. El código de un **catálogo central** (Supabase, proyecto independiente) está incluido pero **desactivado en esta versión**: la compilación publicada no contacta ningún servidor y numera de forma local. No se conecta a nómina y no calcula salarios ni costos.

Versión 0.3.1.

## Ejecutar

```sh
npm ci
npm run dev        # desarrollo
npm run build      # verificación de tipos + compilación en dist/
npm run preview    # sirve dist/ en http://localhost:4173/Planillas_Digitales_Productores_CASUR/
```

- `.github/workflows/pages.yml` compila y publica en GitHub Pages en cada envío a `feature/demo-v0.1.0` (publicación estable). Las rutas son relativas a la subruta del repositorio (`base` de Vite).
- `.github/workflows/ci.yml` compila y ejecuta todas las pruebas en cada PR (abierta o actualizada). **No publica nada.**

**Catálogo central desactivado por defecto.** Solo se compila si se define `VITE_CENTRAL_ENABLED=1` (lo usa la CI para probar ese código en `dist-central/`, que no se publica). Sin esa variable, la biblioteca de Supabase ni siquiera se incluye en la compilación y *Configuración → Catálogo central* muestra «Desactivado en esta versión». Variables adicionales cuando se active: `VITE_SUPABASE_URL` (`https://<id>.supabase.co`) y `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`). Sin ellas, la aplicación funciona como en 0.2.0. Nunca se usa una clave secreta ni `service_role` en el cliente; la aplicación rechaza esas claves.

## Datos e inicialización

Al abrir la aplicación se ejecuta una inicialización automática, versionada e idempotente (`src/data/seed.ts`):

- 29 servicios SAP (clave Labor + SAP + UM), 51 haciendas y 262 suertes (213 activas, 49 inactivas) de la zona `5-Productores`.
- Responsable predeterminado Carlos Tijerino, código **6137** (se retira la configuración errónea 6737).
- Hacienda predeterminada 993 — Pansaco.
- Remesa inicial **A180112** (página física 200 de 500). Si el mayor número usado es menor, el próximo es A180112; si no, continúa desde el siguiente libre. Nunca retrocede ni duplica.

Nunca borra la base de datos: agrega lo que falta, conserva lo que el usuario agregó y no modifica las planillas guardadas.

### Catálogo institucional de trabajadores (privado)

El repositorio y la página son públicos. Por eso **los nombres de los trabajadores no forman parte del código ni de la compilación publicada**. Se entregan con un *enlace de instancia*:

```
https://montealtoc7.github.io/Planillas_Digitales_Productores_CASUR/#instancia=…
```

- El catálogo va comprimido en el fragmento `#…` de la dirección, que el navegador no envía al servidor.
- Al abrir el enlace, la aplicación guarda el catálogo en el dispositivo, retira el fragmento de la barra de direcciones y no vuelve a necesitarlo. Se aplica una sola vez por versión.
- Corrige nombres por código completo, evita duplicados entre código completo y código corto, desactiva los trabajadores ficticios de la versión anterior y conserva los trabajadores agregados por el usuario.
- El código de planilla es el código completo sin `2-` ni ceros iniciales (2-000123 → 123) y se guarda como texto.

El enlace se genera a partir de `private/trabajadores.json`, que no se versiona (`.gitignore`):

```sh
node scripts/instance-link.mjs private/trabajadores.json > private/enlace-instancia.txt
```

Formato: `{ "version": "…", "workers": [["2-000123", "NOMBRE COMPLETO", "NOMBRE PLANILLA"], …] }`. Cambiar `version` hace que los dispositivos apliquen el catálogo nuevo. También se puede activar o copiar desde **Catálogos → Configuración**.

### Fuente de haciendas y suertes

`src/data/productores.json` contiene las relaciones de la zona `5-Productores` de `modules/produccion/data/cronologico.json`, generación `2026.11.22-aforo.1102` (aforo 12-Oct-2026, consolidación 22-Nov-2026), commit `21a90045cbdacbeeff044081f2f7fbdbff8cd1ef` de `Negocios_de_Cana_CASUR_APP`. Solo incluye código y nombre de hacienda, código de suerte y su estado; no incluye áreas, rendimientos ni información financiera. Las suertes inactivas se muestran marcadas y siguen siendo seleccionables.

## Remesas, consecutivos, PIN y eliminación

- **Remesa**: remesa física de **500 planillas entregadas por Agrícola**. A180112 corresponde a la página 200, A180113 a la 201 y A180412 a la 500: `página = página inicial + (número − número inicial)`. Disponibilidad inicial en la aplicación: **301 planillas** (A180112–A180412).
- **Modo de numeración explícito** (`numberingMode`): *local* o *central*, visible en Configuración. Un dispositivo en modo central nunca recurre al asignador local (sin sesión, sin conexión o antes de la primera sincronización, la planilla se guarda **pendiente**, sin número). Restaurar un respaldo no devuelve un dispositivo central a modo local.
- **Catálogos → Configuración → Control de remesa**: consecutivo y página inicial, total, último usado y su página, próximo número y página, restantes y porcentaje de uso, historial de remesas.
- La página es **solo de control interno**: se guarda en cada planilla nueva (`page`, `remesaId`) y se muestra en el editor y en el historial, pero nunca aparece en PDF, Excel ni PNG.
- No se asignan páginas a planillas históricas fuera de la remesa; para las que caen dentro del rango, la página se deriva al mostrarla sin modificar el registro.
- Anuladas y eliminadas conservan su número y su página; ningún número se reutiliza.
- **Remesa agotada**: tras A180412 la aplicación avisa y bloquea el guardado hasta registrar una nueva remesa (*Registrar nueva remesa…*), que valida que el inicio sea mayor que todo lo usado y que no se superponga con otra remesa. La anterior queda cerrada en el historial.
- El número se asigna al guardar, de forma serializada (protección contra doble clic). Editar o exportar no lo cambia; duplicar crea un número nuevo al guardar.
- PIN inicial **2233**, modificable en Configuración. Se guarda solo como hash SHA-256 en el dispositivo. Se exige para eliminar planillas guardadas, reiniciar los datos, cambiar el PIN y restaurar reemplazando datos. Los borradores no lo requieren.
- **Anular** conserva la planilla marcada como anulada. **Eliminar** la retira del historial, pero queda un registro mínimo (número y fecha de eliminación).

## Catálogo central y sincronización (desactivado en esta versión)

> Código conservado para una fase futura. No se ha creado ningún proyecto de Supabase ni aplicado migraciones remotas. La compilación publicada no lo incluye (ver `VITE_CENTRAL_ENABLED`).

### Arquitectura

```
 Dispositivo (PWA)                                   Supabase (proyecto propio de Planillas)
 ┌───────────────────────────────┐   HTTPS + JWT    ┌─────────────────────────────────────────┐
 │ IndexedDB (Dexie v4)          │ ───────────────▶ │ Auth: correo y contraseña (sin registro │
 │  · trabajadores (copia local) │                  │       público)                          │
 │  · planillas, eliminadas      │ ◀─────────────── │ public.miembros     (rol admin/digitador)│
 │  · pending (sin número)       │   catálogo,      │ public.trabajadores (RLS: miembros)     │
 │  · remesas, último número     │   remesas        │ public.remesas      (una activa)        │
 │ Sesión en localStorage        │                  │ public.consecutivos (único, idempotente)│
 └───────────────────────────────┘   RPC atómicas   │ asignar_consecutivo · marcar_consecutivo│
                                                    │ registrar_consecutivos_locales · remesa │
                                                    └─────────────────────────────────────────┘
```

- **Flujo**: el catálogo se carga una vez en el servidor → el usuario inicia sesión en PC o teléfono → se descargan los trabajadores → quedan en IndexedDB → la aplicación funciona sin conexión → al reconectar (evento `online`, al volver a la pestaña o con *Sincronizar ahora*) se sincroniza.
- **Seguridad**: RLS en todas las tablas; políticas con `(select auth.uid())` y pertenencia en `public.miembros` (nunca `user_metadata`); funciones `security definer` con `search_path` vacío; `anon` sin permisos; solo la clave publicable en el cliente. La interfaz no registra nombres en la consola.
- **Numeración central**: `asignar_consecutivo(uuid)` bloquea la remesa activa (`for update`), salta números ya registrados y devuelve número y página. Es idempotente por el `uuid` de la planilla: un reintento tras un corte de red devuelve el mismo número. Las anulaciones y eliminaciones se envían con `marcar_consecutivo` (cola local si no hay conexión).
- **Primera conexión de un dispositivo**: `registrar_consecutivos_locales` informa al servidor los números ya usados localmente (incluidos los eliminados) para que nunca se reasignen.
- **Sin conexión**: no se generan números oficiales provisionales. La planilla se guarda como **pendiente de número** (tabla `pending`), aparece en *Planillas guardadas → Pendientes* y no se puede exportar ni imprimir hasta recibir su número, que se asigna automáticamente al reconectar, en orden de guardado.
- **Catálogo**: el servidor es la referencia. Solo un administrador puede publicar cambios (los suyos se marcan y se envían al sincronizar). No se borra nada: se corrige por código y se desactivan los ficticios.
- **Historial**: en esta fase no se sincronizan las planillas; solo el registro de consecutivos (número, página, estado, dispositivo).

### Reserva de bloques de números para trabajo sin conexión (evaluada, **no adoptada**)

| Ventajas | Riesgos |
| --- | --- |
| Asignar números definitivos sin conexión. | Los números reservados y no usados quedan como huecos en el talonario físico (páginas sin planilla). |
| Menos dependencia de la red en campo. | Un dispositivo perdido o borrado se lleva su bloque: hay que anularlo manualmente. |
| | El orden de los números deja de coincidir con el orden de elaboración entre dispositivos. |
| | Complica el control de remesa (bloques que cruzan el final de una remesa). |

Se adoptó la planilla **pendiente de número**, que no deja huecos ni duplica. Si el trabajo sin conexión prolongado lo exige, la reserva de bloques puede añadirse más adelante con autorización.

### Puesta en marcha (una sola vez, por el responsable)

1. Crear un **proyecto nuevo** de Supabase para Planillas Digitales (no reutilizar el de CASUR Visitas).
2. *SQL Editor*: ejecutar `supabase/migrations/20261209000000_planillas_v030.sql`.
3. *Authentication → Sign In / Providers*: desactivar el registro público (*Allow new users to sign up*). *URL Configuration*: Site URL = `https://montealtoc7.github.io/Planillas_Digitales_Productores_CASUR/`.
4. *Authentication → Users*: crear los usuarios (correo y contraseña) y registrarlos como miembros:
   ```sql
   insert into public.miembros (user_id, rol, nombre)
   select id, 'admin', 'Responsable' from auth.users where email = 'correo@dominio';
   ```
5. Cargar el catálogo privado **una vez**: `node scripts/catalogo-sql.mjs private/trabajadores.json > private/catalogo-supabase.sql` y ejecutar ese archivo en el *SQL Editor* (no se versiona ni se publica). Alternativa: un administrador con sesión iniciada usa *Publicar catálogo de este dispositivo*.
6. Configurar la aplicación:
   - prueba piloto: *Catálogos → Configuración → Catálogo central → Configurar en este dispositivo* (URL y clave publicable);
   - definitivo: variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` en la compilación de `pages.yml` (requiere autorización para modificar la publicación estable).

Los proyectos gratuitos se pausan tras 7 días sin actividad; la aplicación sigue funcionando con la copia local y las planillas quedan pendientes de número hasta reactivarlo.

## Codificación de labores (V0.3.1)

La identidad de un servicio es **Labor + SAP + UM** (nunca el SAP solo; p. ej., ALR 19074 MJO/PAQ y CQM/CQP 17009). La captura inicial, la asignación colectiva y el editor de renglón comparten una sola lógica (`src/data/coding.ts`):

- Al elegir una **labor** con un único servicio vigente se completan, en una sola operación, SAP, nombre oficial y UM. Con varios servicios se listan **solo los de esa labor**, y se limpian servicio, descripción y UM anteriores. Con labor elegida, la lista ofrece «Limpiar labor y buscar en todos los servicios».
- Sin labor se puede buscar por SAP o nombre en todos los servicios vigentes; al elegir uno se completan labor, descripción y UM.
- El nombre de la actividad se completa desde el servicio y es editable; al cambiar de servicio se sustituye por el nombre oficial (la anterior se puede recuperar), y «Restaurar nombre oficial» no toca labor, SAP ni UM.
- Al cambiar la UM se limpia la cantidad y se enfoca el campo; con la misma UM se conserva. Nunca se convierten unidades.
- Guardar valida Labor + SAP + UM contra el catálogo vigente. Un renglón histórico (servicio inexistente o inactivo) se conserva, se puede consultar y exportar sin cambios, y solo exige una combinación vigente si se modifica su codificación.

## Documentos

PDF, Excel y PNG en carta horizontal (279,4 × 215,9 mm), una página, 28 renglones, 9 columnas, consecutivo en rojo y firmas ELABORÓ / REVISA / APRUEBA con el código del responsable. El Excel es editable. El **PNG** (2640 × 2040 px, 240 ppp con metadatos de resolución) se genera rasterizando el mismo PDF oficial con pdf.js, no es una captura de pantalla; tiene el mismo nombre de archivo que el PDF y no incluye información de remesa. La vista previa, la impresión y la exportación funcionan sin conexión; *Compartir* usa el menú del sistema cuando existe y, si no, descarga el archivo.

## Edición

- **Panel de captura ajustable** (escritorio): 350 px por omisión, entre 280 y 500 px. Se arrastra el divisor, o con teclado: ←/→ (Mayús: pasos grandes), Inicio/Fin, Intro para contraer, 0 o doble clic para restablecer. La preferencia se guarda en el dispositivo. En teléfono se conserva la navegación Captura / Planilla.
- **Orden de renglones**: asa de arrastre (ratón y toque), teclado (Espacio, flechas, Espacio) y *Mover a posición…*. Se puede deshacer. El orden se guarda y es idéntico en editor, vista previa, PDF, Excel, PNG e historial.
- **Cantidades**: al enfocar el campo se selecciona su contenido, de modo que lo escrito reemplaza el valor. El valor nunca se modifica automáticamente; se guarda con dos decimales.

## Respaldo

Configuración → Respaldo descarga un archivo JSON (formato 3; sin PIN ni borrador) con planillas, eliminadas, catálogos, remesas, control de consecutivos y las **planillas pendientes de número** (con su UUID). La restauración muestra un resumen antes de aplicar:

- *Combinar* nunca sobrescribe; agrega pendientes nuevas por UUID sin duplicar ni reintroducir las ya numeradas.
- *Reemplazar* pide PIN, nunca reduce el consecutivo, conserva el borrador en edición, las pendientes del dispositivo, los 13 trabajadores institucionales, el PIN y la configuración del dispositivo (modo de numeración, conciliación).
- *Restablecer datos* (PIN) borra planillas y catálogos propios, pero conserva el borrador, las pendientes, los trabajadores institucionales, las remesas y el consecutivo: nunca reutiliza números.

## Pruebas

Todas usan **trabajadores y usuarios sintéticos** (`tests/fixtures/sinteticos/`). Requieren Playwright con Chromium, la compilación servida con `npm run preview`, `psql` con las variables de libpq (`PGHOST`, `PGPORT`, `PGUSER`) y `pdftoppm`/`pdftotext` (poppler).

```sh
B=http://localhost:4173/Planillas_Digitales_Productores_CASUR/
L=tests/fixtures/sinteticos/enlace-instancia.txt
node scripts/instance-link.mjs tests/fixtures/sinteticos/trabajadores.json $B > $L
node tests/e2e.cjs $B $L test-results            # regresión funcional
node tests/v030.cjs $B $L test-results           # remesa, arrastre, cantidades, panel, desbordamiento, PNG
node tests/codificacion.cjs $B $L test-results   # codificación Labor + SAP + UM
node tests/integridad.cjs $B $L test-results     # respaldo, restauración, restablecer, concurrencia, modo de numeración
VITE_CENTRAL_ENABLED=1 npx vite build --outDir dist-central && npx vite preview --outDir dist-central --port 4174 &
node tests/central.cjs http://localhost:4174/Planillas_Digitales_Productores_CASUR/ test-results   # numeración central (código desactivado en producción)
node tests/migracion.cjs <dist-v0.1.0> dist $L   # 0.1.0 → actual
node tests/migracion-v030.cjs <dist-v0.2.0> dist $L test-results   # 0.2.0 → 0.3.0, respaldo y restauración
node tests/privacidad.cjs dist                   # sin datos personales ni secretos
bash tests/sql/run.sh                            # migración SQL, RLS y concurrencia
node tests/screens.cjs $B $L test-results/capturas
```

- `central.cjs` intercepta las llamadas a `https://pruebalocal01.supabase.co` y las ejecuta en PostgreSQL **sobre la migración real**, con el rol `authenticated`/`anon` y los *claims* del JWT: RLS, permisos y funciones se prueban de verdad. No sustituye una prueba contra un proyecto de Supabase real.
- La CI ejecuta cada suite aunque otra falle y publica un resumen que distingue suites **aprobadas, fallidas y no ejecutadas** (`tests/resumen.cjs`); ninguna etapa se ignora con `|| true`.
- `privacidad.cjs` busca además los nombres reales cuando `private/trabajadores.json` existe (solo en el equipo del responsable).

## Limitaciones

- En esta versión la numeración es **local a cada dispositivo**: dos dispositivos pueden asignar el mismo número. Debe usarse **un solo dispositivo para numerar** la remesa (o repartir rangos manualmente). El catálogo central que lo impediría está desactivado y no hay proyecto de Supabase creado.
- Las planillas no se sincronizan entre dispositivos en esta fase (solo el registro de consecutivos).
- Borrar los datos del navegador elimina las planillas: conviene descargar respaldos periódicos.
- El PIN de 4 dígitos protege contra eliminaciones accidentales; no es un control de seguridad frente a alguien con acceso al dispositivo.
