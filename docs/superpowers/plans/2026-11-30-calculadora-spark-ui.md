# Plan de implementación · Usabilidad y accesibilidad de la Calculadora Spark

**Objetivo.** Aplicar los diez ajustes de la revisión visual y comprobarlos sin alterar el cálculo.

**Arquitectura.** Los componentes presentan los estados que entrega el motor y mantienen el estado de interacción existente. El CSS de la miniapp adapta los estilos comunes y concentra los tokens visuales.

**Tecnologías.** Preact, TypeScript, CSS, Vitest y Chromium.

**Spec.** [Usabilidad y accesibilidad](../specs/2026-11-30-calculadora-spark-ui-design.md).

**Estado del plan.** Documenta el trabajo ya realizado en `8a4d875`, hijo de `5e21e9d`. Las casillas sirven para reproducir y validar el cambio desde la implementación inicial.

## Restricciones y foco de revisión

- Mantener los contratos del motor, la generación de configuraciones y los enlaces compartidos. Aplicar los estilos y tokens únicamente en la miniapp, sin dependencias nuevas.
- Comprobar que al volver a un enlace YARN se solicita otra vez la aceptación y que un error de campo sigue impidiendo la copia incluso si ya había una exportación válida.
- Verificar el cambio de modo en escritorio y móvil, el cierre de la guía de auditoría al introducir datos y el foco con Tab. Comprobar también las casillas de ESS y de defaults con etiquetas largas.

Las rutas de la tabla son relativas a `apps/calculadora-spark/src/`.

| Tarea | Requisitos | Archivos |
| --- | --- | --- |
| 1. Casillas y bloqueo de exportación | UI-01, UI-02, UI-07 | `features/spark/SizingResult.tsx`, `features/spark/SparkCalculator.tsx`, `features/spark/SparkCalculator.test.tsx`, `styles/index.css` |
| 2. Navegación, auditoría y teclado | UI-04, UI-05, UI-06, UI-10 | `features/spark/SparkCalculator.tsx`, `features/spark/AuditPanel.tsx`, `features/spark/SparkCalculator.test.tsx`, `components/AppShell.tsx`, `styles/index.css` |
| 3. Tablas, rejilla y barras | UI-03, UI-08, UI-09 | `features/spark/MemoryBars.tsx`, `styles/index.css` |

### 1. Casillas y bloqueo de exportación

- [ ] En `SparkCalculator.test.tsx` comprobar que un campo inválido suprime la configuración anterior y muestra un motivo. Abrir un enlace YARN sin aceptación efectiva, verificar `aria-describedby` en el botón y comprobar que la confirmación visible habilita la copia. Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run SparkCalculator` sobre la base para observar el fallo.
- [ ] Pasar `invalidLink` a `SizingResult` y obtener el mensaje a partir del bloqueo real. Colocar la casilla YARN en la sección de exportación y mantener el control disponible para revocar la aceptación. Aplicar a `.spark-check input[type="checkbox"]` tamaño de 1,15 rem, ancho fijo dentro del flex y alineación al inicio. Alinear al borde inferior el selector y el botón.
- [ ] Repetir la prueba y confirmar en Chromium a 1280, 570 y 375 px que la etiqueta larga comienza junto a la casilla. Comprobar que los límites conocidos, los datos ausentes y los enlaces inválidos producen mensajes diferenciados.

### 2. Navegación, auditoría y teclado

- [ ] Verificar que el test del modo Auditar encuentra la guía con el formulario vacío y que desaparece al pegar texto. Medir en Chromium la posición del conmutador antes y después de cambiar de modo.
- [ ] Agrupar el conmutador y «Copiar enlace» en la misma zona de acciones. Mostrar la guía únicamente mientras `hasAudit` sea falso. Cambiar el título del encabezado a `h1` y conservar su estilo local. Añadir el contorno de 2 px para `:focus-visible`, retirar animaciones de controles si se pide movimiento reducido y centralizar los colores de estado.
- [ ] Repetir el test de componente. En Chromium comprobar el título de nivel 1, la posición del selector de modo en las tres anchuras y el foco de teclado con movimiento reducido activado. Confirmar que un valor efectivo añadido manualmente también sustituye la guía.

### 3. Tablas, rejilla y barras

- [ ] Abrir las tablas y forzar una etiqueta del formulario a ocupar dos líneas. Comprobar el comportamiento de las tablas justo por encima y por debajo de 640 px y la altura de los controles de una misma fila de dos columnas.
- [ ] Evitar saltos de línea en las tres primeras columnas en escritorio y habilitar el salto de palabras largas en móvil. Alinear etiquetas, controles y ayudas mediante las filas compartidas de la rejilla. Pasar las categorías de memoria de `MemoryBars` al CSS mediante `data-segment`. Usar los mismos tokens en la pista y la leyenda y omitir coordinadores con consumo cero.
- [ ] En Chromium verificar el ajuste de la tabla, la alineación de los campos, la línea de referencia de 2 px y la ausencia del coordinador ficticio. Mantener la prueba del desglose que exige mostrar un remanente real de 0 MiB.

## Cierre

- [ ] Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run`, `pnpm --filter @miniapps/calculadora-spark typecheck`, `pnpm --filter @miniapps/calculadora-spark build` y `pnpm validate:miniapps`. Confirmar que todos terminan con código cero.
- [ ] Abrir la miniapp desde el lanzador de Pages. Comprobar ambos modos, la copia y la restauración del enlace. Revisar que el diff contiene únicamente los siete archivos de interfaz y pruebas. Guardar los cambios como un commit de interfaz.

La ejecución de `8a4d875` registró 39 pruebas correctas. El cierre corrigió también el mensaje de exportación cuando falta confirmar ESS. La verificación final registró 43 pruebas correctas, TypeScript y build en verde. En Chromium se comprobó el layout a 1280, 570 y 375 px, el corte de tabla a 640 y 641 px, la confirmación de ESS por teclado y el clic en la etiqueta de los valores por defecto. Los commits se conservan en la rama aislada `feat/calculadora-spark`, pendientes de incorporar a `main`.
