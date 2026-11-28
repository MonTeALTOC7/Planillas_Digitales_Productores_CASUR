# Planillas Digitales Productores CASUR

Demostración independiente para captura de labores. Los datos se conservan en IndexedDB del navegador; no hay backend ni telemetría. El repositorio no incluye planillas ni catálogos institucionales. Para la demostración, importe los catálogos y el informe desde archivos locales autorizados.

## Ejecución

```sh
npm ci
npm run dev
npm run build
```

El catálogo CSV de trabajadores tiene columnas `codigo;nombre`; el de haciendas usa `codigo;nombre;suerte`; y el de servicios usa `labor;descripcion;SAP;nombre;UM`. Los códigos se tratan como texto. La importación del informe admite la hoja `Informe A179937` del documento original.

## Estado del trabajo

Esta rama es una demostración en desarrollo, no un sistema institucional ni una versión aceptada. La numeración es local a cada navegador. Eliminar los datos del navegador elimina los datos locales salvo que se haya descargado un respaldo.

Pendientes de validación antes de uso: pruebas completas de concurrencia entre pestañas, instalación y operación sin conexión en dispositivos reales, comparación de exportaciones con el formato oficial, importación de catálogos con formatos adicionales, búsqueda híbrida en todos los selectores y pruebas de impresión y distribución en diferentes navegadores. No usar para nómina o pagos.

## Carga inicial y formato de impresión

El archivo de carga inicial autorizado se selecciona una sola vez desde la pantalla principal; se procesa en el navegador y no se incorpora a los archivos publicados. La carga repetida conserva informes existentes y no reduce el consecutivo. La cobertura de haciendas depende del archivo local; no representa un maestro completo.

PDF y Excel se preparan para una página tamaño carta horizontal. La numeración y los datos siguen siendo locales al navegador. Revise el documento antes de imprimir y conserve respaldos locales.
