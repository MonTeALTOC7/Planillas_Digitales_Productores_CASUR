# Planillas Digitales Productores CASUR

Aplicación web instalable (PWA) para elaborar el **Informe diario de labores manuales realizadas** (formato CS-LAG-for-009, Marzo-2023, Versión N° 00) de la zona de productores. Funciona sin conexión; los datos se guardan en IndexedDB del navegador de cada dispositivo. No hay servidor, no se conecta a nómina y no calcula salarios ni costos.

Versión 0.2.0.

## Ejecutar

```sh
npm ci
npm run dev        # desarrollo
npm run build      # verificación de tipos + compilación en dist/
npm run preview    # sirve dist/ en http://localhost:4173/Planillas_Digitales_Productores_CASUR/
```

GitHub Actions (`.github/workflows/pages.yml`) compila y publica en GitHub Pages en cada envío a `feature/demo-v0.1.0`. Las rutas son relativas a la subruta del repositorio (`base` de Vite).

## Datos e inicialización

Al abrir la aplicación se ejecuta una inicialización automática, versionada e idempotente (`src/data/seed.ts`):

- 29 servicios SAP (clave Labor + SAP + UM), 51 haciendas y 262 suertes (213 activas, 49 inactivas) de la zona `5-Productores`.
- Responsable predeterminado Carlos Tijerino, código **6137** (se retira la configuración errónea 6737).
- Hacienda predeterminada 993 — Pansaco.
- Consecutivo: el último histórico es A179937; la primera planilla nueva es A179938.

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

## Consecutivo, PIN y eliminación

- El número se asigna al guardar, de forma serializada (protección contra doble clic): máximo entre el contador persistente y el mayor número usado o eliminado, más uno. Editar o exportar no lo cambia; duplicar crea un número nuevo al guardar. Los números nunca se reutilizan.
- La serie y el siguiente número se configuran en Configuración, con comprobación de choques.
- PIN inicial **2233**, modificable en Configuración. Se guarda solo como hash SHA-256 en el dispositivo. Se exige para eliminar planillas guardadas, reiniciar los datos, cambiar el PIN y restaurar reemplazando datos. Los borradores no lo requieren.
- **Anular** conserva la planilla marcada como anulada. **Eliminar** la retira del historial, pero queda un registro mínimo (número y fecha de eliminación).

## Documentos

PDF y Excel en carta horizontal (279,4 × 215,9 mm), una página, 28 renglones, 9 columnas, consecutivo en rojo y firmas ELABORÓ / REVISA / APRUEBA con el código del responsable. El Excel es editable. La vista previa, la impresión y la exportación funcionan sin conexión; *Compartir* usa el menú del sistema cuando existe y, si no, descarga el archivo.

## Respaldo

Configuración → Respaldo descarga un archivo JSON (sin PIN ni borrador). La restauración muestra un resumen antes de aplicar: *combinar* nunca sobrescribe; *reemplazar* pide PIN y nunca reduce el consecutivo.

## Pruebas

Requieren Playwright con Chromium y la compilación servida con `npm run preview`.

```sh
node tests/e2e.cjs http://localhost:4173/Planillas_Digitales_Productores_CASUR/ private/enlace-instancia.txt test-results
node tests/migracion.cjs <dist-v0.1.0> dist private/enlace-instancia.txt
node tests/screens.cjs http://localhost:4173/Planillas_Digitales_Productores_CASUR/ private/enlace-instancia.txt test-results/capturas
```

- `e2e.cjs`: 60 comprobaciones funcionales en escritorio, incluido el funcionamiento sin conexión. Genera un PDF y un Excel de ejemplo.
- `migracion.cjs`: crea datos con la versión 0.1.0 en el mismo origen y comprueba la actualización (18 comprobaciones).
- `screens.cjs`: capturas de control visual a 1440 px y 390 px.

Las pruebas leen los nombres desde `private/trabajadores.json`; no contienen datos personales.

## Limitaciones

- Los datos y el consecutivo son locales a cada dispositivo. Dos dispositivos pueden asignar el mismo número si no se coordinan las series.
- Borrar los datos del navegador elimina las planillas: conviene descargar respaldos periódicos.
- El PIN de 4 dígitos protege contra eliminaciones accidentales; no es un control de seguridad frente a alguien con acceso al dispositivo.
