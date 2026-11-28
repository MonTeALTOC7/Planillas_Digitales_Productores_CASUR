# Planillas Digitales Productores CASUR

Demostración independiente de captura de labores agrícolas. Los registros se guardan en IndexedDB del navegador. No hay backend ni conexión a nómina. La numeración es demostrativa y local a cada navegador.

## Ejecutar

```sh
npm ci
npm run dev
npm run build
```

La aplicación se publica en GitHub Pages mediante la rama de desarrollo y GitHub Actions. Vite configura la subruta del repositorio para recursos y service worker.

## Datos

La primera visita carga once trabajadores ficticios claramente identificados, el catálogo de servicios y la cobertura de haciendas disponible para la demostración. El informe inicial utiliza personal ficticio. El botón «Cargar datos locales» permite importar el archivo autorizado en el dispositivo. La carga conserva informes guardados, no reduce el consecutivo y no transmite el archivo a un servidor.

La cobertura actual contiene únicamente las suertes verificadas de Pansaco. No representa el maestro completo de productores. Mantenga un respaldo: borrar los datos del navegador puede eliminar los registros locales.

## Documento

El PDF y el Excel se generan para una página carta horizontal. No se calculan salarios ni costos. La aplicación es una demostración, no una autorización de uso institucional.

## Catálogo de productores

La copia estática contiene las relaciones de la zona `5-Productores` de `modules/produccion/data/cronologico.json`, generación `2026.11.22-aforo.1102`, consultada en el commit `21a90045cbdacbeeff044081f2f7fbdbff8cd1ef` de `Negocios_de_Cana_CASUR_APP`. Incluye 51 haciendas y 262 suertes. Solo se conservan código y nombre de hacienda, código de suerte y estado derivado de la clasificación y presencia en la fuente; no incluye áreas, rendimientos ni información financiera. Las suertes fuera de Molienda o Semilla, o ausentes en la fuente, se identifican como inactivas.

El filtro de zona deja fuera Los Arcos (5), San Lucas (20) y El Salitre (10), clasificados en `1-Sur`; Pansaco (993), AIDOSA (908) y Jesús María (759) están en `5-Productores`. Las planillas y los catálogos locales existentes se conservan durante la actualización.
