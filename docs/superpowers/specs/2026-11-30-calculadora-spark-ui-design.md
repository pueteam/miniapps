# Calculadora Spark · Usabilidad y accesibilidad

**Fecha** · 30 de noviembre de 2026

**Alcance** · Diez ajustes de interfaz de la revisión visual. Complementa la [spec de la Calculadora Spark](2026-11-30-calculadora-spark-design.md), en particular R3 y el modo Auditar de la segunda entrega. La compatibilidad operativa con clústeres reales se rige por la spec principal.

## Objetivo

Permitir que el usuario identifique qué impide copiar una configuración y pueda resolverlo desde el mismo bloque. Mantener legibles los controles, las propiedades y los desgloses de memoria al alternar entre Dimensionar y Auditar, también con teclado y en pantallas estrechas.

## Requisitos y criterios de aceptación

| ID | Requisito observable | Criterio de aceptación |
| --- | --- | --- |
| UI-01 | Las casillas de Dimensionar y Auditar conservan el tamaño de un checkbox y quedan junto a su etiqueta. | Con una etiqueta de varias líneas, el control queda alineado con la primera línea. Pulsar la etiqueta o usar Espacio alterna el estado una vez. Incluye estimaciones YARN, defaults de Spark y confirmación de ESS. |
| UI-02 | La exportación bloqueada explica el motivo junto a «Copiar configuración». | Se distingue un campo inválido, un despliegue que no encaja, datos de encaje insuficientes, una estimación YARN por confirmar y un enlace con opciones inválidas. El botón referencia el mensaje para tecnologías de asistencia. En YARN, la casilla queda en el bloque de exportación. Al confirmar se habilita la copia si el resultado es válido. Si aparece un bloqueo nuevo, la salida anterior deja de mostrarse. |
| UI-03 | Las claves de Spark se leen completas en escritorio. | En ambas tablas, las claves, los valores y la procedencia se mantienen en una línea por celda por encima de 640 px. La justificación puede envolver y el desbordamiento se confina a la tabla. A 640 px o menos se permite envolver cadenas largas dentro de la celda. |
| UI-04 | El conmutador de modo mantiene su posición al aparecer o desaparecer «Copiar enlace». | A anchura constante, pulsar «Auditar» o «Dimensionar» no desplaza el conmutador respecto a la barra. El estado seleccionado se comunica a las tecnologías de asistencia. |
| UI-05 | El foco de teclado es visible y se respeta la preferencia de movimiento reducido. | Tab muestra un contorno visible en botones, campos, controles desplegables y configuración seleccionable. Con movimiento reducido se suprimen las transiciones de controles y el desplazamiento decorativo de los botones. Los colores de alertas, estados y segmentos proceden de tokens de la miniapp. |
| UI-06 | Auditar explica qué acción inicia el diagnóstico. | Con la vista vacía se indica que basta pegar `spark-defaults.conf` o confirmar un valor. La guía da paso al diagnóstico en cuanto se introduce una de esas entradas y vuelve cuando se vacían ambas. |
| UI-07 | La acción de copia se alinea con el selector de formato. | Cuando caben en una fila, el borde inferior del botón coincide con el del selector. Si la fila se parte, ambos siguen siendo accesibles. |
| UI-08 | El desglose de memoria distingue la referencia de Storage y elimina información redundante. | La pista mide 0,95 rem y la referencia usa una línea punteada de 2 px cuando corresponde. Un worker sin coordinador omite «Coordinador: 0 MiB». El remanente de 0 MiB sigue apareciendo donde describe un presupuesto agotado. |
| UI-09 | Los campos de una fila en dos columnas se alinean por el control. | Una etiqueta larga o un texto de ayuda en solo una columna mantiene a la misma altura los controles de esa fila. En la presentación de una columna se conserva el orden etiqueta, control y ayuda. |
| UI-10 | La página tiene una jerarquía de títulos correcta. | El título «Calculadora Spark» es el único `h1` y mantiene el estilo del encabezado. Los paneles principales usan `h2`. |

## Límites del cambio

Las validaciones, el encaje, las asignaciones, la auditoría, las propiedades exportadas y la serialización de enlaces siguen el contrato de la spec principal. Los ajustes de CSS se aplican dentro de la miniapp. La comprobación visual se hace en Chromium a 1280, 570 y 375 px, además de probar por teclado los controles interactivos.
