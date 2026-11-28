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
