# Plan de implementación de la Calculadora Spark

> **Para agentes de implementación.** Ejecutar tarea a tarea con `superpowers:subagent-driven-development` o `superpowers:executing-plans`. Las casillas registran el avance.

**Objetivo.** Entregar una calculadora batch de Spark que explique el encaje de recursos y permita copiar una configuración inicial. Incorporar después Dynamic Allocation y auditoría de configuraciones existentes.

**Arquitectura.** Un motor TypeScript sin dependencias de la interfaz recibe solicitudes efectivas de CPU y memoria. Dimensionar y Auditar comparten la normalización por gestor y el cálculo de encaje. La vista Preact usa esos resultados para presentar y exportar la configuración.

**Tecnologías.** pnpm, Preact, TypeScript, Vite, Vitest y Testing Library. Despliegue estático con el build del monorepo.

**Spec.** [Calculadora Spark](../specs/2026-11-30-calculadora-spark-design.md). Leerla junto con este plan.

## Restricciones comunes

- Spark OSS 3.5 con defaults de referencia de 3.5.7. YARN y Kubernetes, JVM y PySpark, workers homogéneos y número fijo de nodos, modos `client` y `cluster`.
- Una ruta, en español, en `apps/calculadora-spark`. PWA y router deshabilitados. Cálculo local y estado en memoria. El despliegue usa la subruta de GitHub Pages.
- Usar millicores y MiB enteros internamente. Mantener los cores configurados en Spark separados de los CPU requests efectivos. Las reservas y los límites desconocidos se hacen visibles.
- Conservar los tres estados de encaje y bloquear la exportación para entradas inválidas, **No encaja** e **Indeterminado**. Las estimaciones aceptadas se identifican como tales. Una alerta de rendimiento por sí sola permite exportar.
- La primera entrega cubre asignación estática y el enlace compartible. La segunda añade Dynamic Allocation en Dimensionar y auditoría de `spark-defaults.conf`. El parser de comandos, los manifiestos de Spark Operator y el autoscaling de nodos quedan fuera de estas entregas.
- Trabajar en una rama de implementación y hacer commits por tarea con los archivos afectados. Los comandos del plan se ejecutan desde la raíz. Si Git es de solo lectura, registrar el punto de commit pendiente y conservar los cambios verificados.

## Riesgos que deben cubrir las pruebas

| Entrada o situación | Prueba asignada |
| --- | --- |
| Una URL contiene un parámetro desconocido y un campo conocido inválido | T5 ignora el primero, señala el segundo e impide copiar la configuración. |
| YARN rechaza una solicitud porque supera el máximo de la cola después de redondear | T2 comprueba que el límite bloquea incluso tras aceptar una estimación. |
| El presupuesto del worker del driver ya excluye su pod | T3 comprueba que se descuenta una sola vez. |
| La API del portapapeles falla o falta | T4 comprueba que se muestra feedback y el usuario conserva acceso al texto de una salida válida. |
| Un fichero auditado contiene HTML, secretos o valores de procedencia incompleta | T7 comprueba que el texto no se interpreta ni se propaga y que los hallazgos demostrables siguen visibles. |

## Mapa de archivos

Rutas relativas a `apps/calculadora-spark/`, salvo las del registro generado y el lockfile del monorepo. Las pruebas viven junto al código probado.

| Archivo | Responsabilidad | Tarea |
| --- | --- | --- |
| `app.config.json`, `package.json`, `vite.config.ts`, `vitest.config.ts`, `src/test/setup.ts` | Scaffold, metadatos y entorno de prueba de la miniapp. | T1 |
| `src/features/spark/types.ts`, `capacity.ts` | Contratos comunes y encaje puro sobre solicitudes efectivas. | T1 |
| `src/features/spark/resources.ts` | Entradas de dimensionamiento, validación, unidades, defaults y solicitudes de cada gestor. | T2 |
| `src/features/spark/sizing.ts`, `shuffle.ts` | Propuesta de heap, encaje final, procedencia de propiedades y recomendaciones de shuffle. | T3 |
| `src/features/spark/export.ts`, `SparkCalculator.tsx`, `ClusterForm.tsx`, `SizingFields.tsx`, `SizingResult.tsx`, `MemoryBars.tsx` | Exportación, formulario, resultados y barras. `src/app/App.tsx` compone la pantalla dentro del shell generado y `src/styles/index.css` conserva los estilos compartidos. | T4 |
| `src/features/spark/share.ts` | Codec versionado de los campos permitidos en enlaces. | T5 |
| `src/features/spark/allocation.ts` | Política estática y dinámica, límites, número inicial efectivo y mecanismo de shuffle. | T6 |
| `src/features/spark/audit.ts`, `AuditPanel.tsx` | Lectura de propiedades y sus orígenes, hallazgos auditables y vista para pegar el texto. | T7 |

`spark/` identifica `src/features/spark/` dentro de la miniapp. Mantener `ClusterForm` compartido entre modos desde T7. Las versiones de las dependencias de prueba se toman de `apps/planning-board/package.json` y se conserva `pnpm-lock.yaml`. Añadir `test:run` y `typecheck` a la miniapp con las convenciones de ese paquete.

## Entrega 1 · Dimensionamiento estático

### T1. Scaffold y encaje físico puro

**Archivos.** Scaffold generado, `pnpm-lock.yaml`, registro generado de `home`, `spark/types.ts`, `spark/capacity.ts`, `spark/capacity.test.ts`, `vitest.config.ts` y `src/test/setup.ts`.

**Interfaces.** `Resources { cpuMillis: number; memoryMiB: number }`. `Placement` admite `shared` con solicitud del coordinador, `dedicated` con solicitud y presupuesto propio, `accounted` con presupuesto restante del worker, y `external`. `FitInput { workers: number; worker: Resources; executor: Resources; placement: Placement }`. `evaluateClusterFit(input: FitInput): PhysicalFit` devuelve `capacity`, `coordinatorFits`, `limitingResources` y `nodeGroups`. Cada grupo tiene `kind`, `count`, `budget`, `executorCapacity`, `coordinator` y `remaining`. El contrato recibe enteros validados en millicores y MiB.

- [ ] Generar la base con `pnpm new:miniapp calculadora-spark --title "Calculadora Spark" --desc "Estima executors, memoria y particiones para Apache Spark" --no-pwa`. Configurar Vitest con `jsdom` siguiendo `apps/planning-board/vitest.config.ts`. Actualizar lockfile con `pnpm install`.
- [ ] Añadir pruebas RED en `capacity.test.ts`. `zero_after_coordinator` espera capacidad `0` y limitantes CPU y memoria para R2.1. `shared_then_dedicated` espera `9`, `10` y `coordinatorFits=false` con 20.000 MiB usando R2.2 y R2.6. Comprobar 4 y 5 executors por grupo en el caso compartido.
- [ ] Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run capacity` y confirmar RED por el comportamiento que falta.
- [ ] Implementar `evaluateClusterFit`. Aplicar los mínimos de los cocientes enteros por nodo, multiplicar por el número de workers de cada grupo y sumar. Si falla el encaje del coordinador, devolver capacidad cero con el motivo. La capacidad nunca se eleva artificialmente a uno. Un dedicado genera un grupo propio con cero executors.
- [ ] Repetir la prueba y ejecutar `pnpm validate:miniapps`. Esperar pruebas en verde y registro válido. Commit `feat: scaffold spark calculator and model cluster fit`.

### T2. Validación y solicitudes efectivas

**Archivos.** `spark/resources.ts`, `spark/resources.test.ts` y `spark/types.ts`.

**Interfaces.** `DimensionInput` guarda los campos del formulario con valores opcionales durante la edición. `normalizeSizingInput(input: DimensionInput): NormalizedResult` entrega `{ ok: true; value: NormalizedSizingInput }` o `{ ok: false; issues: Issue[] }`. `Issue` lleva `code`, `severity`, `message` y `field?`. `effectiveRequest(resources: NormalizedSizingInput, role: 'executor' | 'driver' | 'am', heapMiB: number): RequestResult` devuelve solicitud efectiva, desglose de memoria, reglas desconocidas y errores bloqueantes. `resolvePlacement(resources: NormalizedSizingInput): PlacementResult` devuelve la ubicación efectiva o las incidencias que impiden resolverla.

- [ ] Añadir pruebas RED en `resources.test.ts`. `allocatable_unchanged` espera 16.000 millicores y 65.536 MiB. `rounds_am` espera 896 MiB solicitados y 1.024 MiB efectivos en YARN client. `rejects_queue_max_after_rounding` usa solicitud de 1.500 MiB, incremento de 1.024 MiB y máximo de cola de 1.800 MiB, y espera bloqueo. `uses_pod_request` espera 2.000 millicores efectivos para 4 cores Spark y request de 2. Probar cero workers, infinitos, fracciones en vcores YARN y reservas que superen el presupuesto.
- [ ] Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run resources` y confirmar RED.
- [ ] Implementar los tres contratos. Convertir GiB a MiB y CPU Kubernetes a millicores con validación de precisión. Preservar los recursos ya asignables y restar únicamente las reservas declaradas. Aplicar precedencia de overhead explícito y contabilizar off-heap y PySpark en el executor. Para YARN, aplicar mínimos, incrementos y máximos conocidos a CPU y memoria. Una solicitud que supera un máximo se rechaza. Para Kubernetes, usar requests efectivos de driver y executor. Separar la solicitud del AM YARN client de los recursos del driver externo. Distinguir ausencia de un dato de un cero explícito.
- [ ] Repetir `test:run resources` y `pnpm --filter @miniapps/calculadora-spark typecheck`. Commit `feat: normalize spark scheduler resource requests`.

### T3. Dimensionamiento y shuffle

**Archivos.** `spark/sizing.ts`, `spark/shuffle.ts`, `spark/sizing.test.ts`, `spark/shuffle.test.ts` y `spark/types.ts`.

**Interfaces.** `dimension(input: DimensionInput): SizingResult` consume T1 y T2. `SizingResult` expone `status: 'fits' | 'no-fit' | 'indeterminate'`, `estimated`, `exportable`, `issues`, `properties` y, si se conocen, `fit` y el desglose de memoria. Cada `SparkProperty` contiene `key`, `value`, `source: 'spark-official' | 'cluster-bound' | 'heuristic' | 'manual'` y `rationale`. `recommendShuffle(shuffleMiB: number | undefined, targetMiB: number, taskSlots: number): ShuffleAdvice | undefined` entrega `partitions`, `slots` y `warn`.

- [ ] Añadir pruebas RED para R2.4, R2.5, R2.7, R3.1 y R3.3. `adjusts_auto_heap_only` espera `2688`, capacidad `1` y explicación con heap automático. Al fijar `3712` espera `no-fit`. `accepts_only_unknown_yarn_limits` verifica `indeterminate → fits` con aceptación expresa y mantiene el bloqueo si se excede el máximo conocido. `already_accounted_driver` usa un worker con 8 CPU y 8 GiB, presupuesto del worker del driver de 6 CPU y 3 GiB, y executor de 4 CPU y 3 GiB, y espera capacidad `1`. `uses_initial_shuffle_partitions` espera `512`, aviso con `16` slots y ausencia de aviso con `32`. Verificar que también se omite la recomendación cuando falta el volumen.
- [ ] Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run sizing shuffle` y confirmar RED.
- [ ] Implementar `dimension` y `recommendShuffle`. Seleccionar el mayor heap que cumple el presupuesto, con una búsqueda acotada sobre MiB enteros aplicando los mismos cálculos de overhead y scheduler usados al evaluar. Probar la sugerencia inicial y, si da cero, buscar un heap menor viable hasta el mínimo automático de 512 MiB. Mantener cores, overhead explícito y reservas. Evaluar el valor manual sin corregirlo. Usar `ceil(shuffleMiB / targetMiB)` con mínimo 1 y avisar si supera 20 veces los slots. Exportar la estimación inicial de `spark.sql.shuffle.partitions` solo cuando exista. Identificar el efecto de AQE en la justificación.
- [ ] Repetir `test:run sizing shuffle` y ejecutar toda la suite. Commit `feat: recommend spark executor sizing and shuffle partitions`.

### T4. Pantalla, barras y exportaciones estáticas

**Archivos.** `spark/export.ts`, `spark/export.test.ts`, `spark/SparkCalculator.tsx`, `spark/ClusterForm.tsx`, `spark/SizingFields.tsx`, `spark/SizingResult.tsx`, `spark/MemoryBars.tsx`, `spark/SparkCalculator.test.tsx`, `src/app/App.tsx` y `src/styles/index.css`.

**Interfaces.** `renderExports(input: DimensionInput, result: SizingResult): Exports | undefined`, con `Exports { submit: string; defaults: string }`. `ClusterForm` recibe `input` y `onChange(input)`. `SizingFields` usa el mismo contrato para los campos exclusivos de Dimensionar. `SizingResult` y `MemoryBars` reciben el resultado calculado. `SparkCalculator` es dueño del estado del formulario y recompone la salida en cada edición.

- [ ] Añadir pruebas RED. `renders_static_and_disables_da` comprueba los dos formatos, `spark.dynamicAllocation.enabled=false`, recuento elegido y los marcadores de Kubernetes client para API server, imagen y conectividad del driver. `invalid_input_clears_copy` cambia workers a `0` y espera error asociado al campo, copia deshabilitada y ninguna salida anterior reutilizable. `shows_node_and_executor_memory` verifica R3.4 con valores accesibles `5120`, `3072`, `0`, `2688` y `384` MiB. `clipboard_rejection_keeps_text` comprueba feedback de error y texto seleccionable. Usar consultas por rol o nombre accesible.
- [ ] Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run SparkCalculator export` y confirmar RED.
- [ ] Implementar el formulario y sus estados, barras con leyenda textual, procedencia, alertas y exportaciones desde las mismas propiedades calculadas. Tratar los ejemplos como plantillas con marcadores, incluido el artefacto y la clase principal cuando el job JVM lo requiera. Mantener la salida accesible por teclado y representar las barras al techo calculado. Tratar el ajuste de la topología dedicada como una condición que el usuario aplica en el clúster. Aplicar estilos y tokens del shell generado.
- [ ] Repetir `test:run SparkCalculator export` y ejecutar `pnpm --filter @miniapps/calculadora-spark build`. Commit `feat: add spark calculator interface and static exports`.

### T5. Enlaces y cierre de la primera entrega

**Archivos.** `spark/share.ts`, `spark/share.test.ts`, `spark/SparkCalculator.tsx` y `spark/SparkCalculator.test.tsx`.

**Interfaces.** `makeSizingUrl(base: URL, input: DimensionInput): URL` y `readSizingUrl(url: URL): SharedSizingFields`. `SharedSizingFields` es el subconjunto permitido de `DimensionInput`, con `acceptedEstimate` fuera del contrato. Los campos reconocidos pasan por la misma validación del formulario.

- [ ] Añadir pruebas RED. `roundtrip_share_resets_acceptance` restaura YARN y el presupuesto del caso R3.5 en otra sesión y comprueba que la copia de configuración vuelve a estar bloqueada hasta aceptar. `ignores_unknown_keeps_invalid_known` usa `workers=0` más un parámetro desconocido y exige error en workers sin incorporar el desconocido. Probar que conserva el pathname de Pages y no incluye texto libre, confirmaciones ni credenciales.
- [ ] Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run share SparkCalculator` y confirmar RED.
- [ ] Implementar los dos contratos con `URLSearchParams`, versión inicial `1` y lista explícita de campos. Construir el enlace desde el origen y el pathname, descartando la query y el fragmento originales antes de añadir los campos permitidos. Una versión desconocida no se interpreta y muestra aviso. Conectar **Copiar enlace** a una acción expresa. Al abrir un enlace, recalcular la salida sin replicar resultados ni aceptaciones.
- [ ] Ejecutar los comandos del cierre y probar R3.2 desde el lanzador en la vista previa. Confirmar 200 para la subruta y sus assets, y ausencia de errores de carga. Commit `feat: share spark sizing inputs on GitHub Pages`.

## Entrega 2 · Dynamic Allocation y auditoría

### T6. Generación de configuraciones dinámicas

**Archivos.** `spark/allocation.ts`, `spark/allocation.test.ts`, `spark/types.ts`, `spark/sizing.ts`, `spark/SizingFields.tsx`, `spark/export.ts`, `spark/share.ts` y `spark/{export,share,SparkCalculator}.test.*`.

**Interfaces.** `AllocationInput` discrimina `static` y `dynamic`. La variante dinámica admite `min`, `initial`, `max` opcionales durante la edición, `shuffle: 'tracking' | 'ess'` y verificación de ESS solo en memoria. `resolveGeneratedAllocation(input: AllocationInput, capacity: number, manager: Manager): AllocationResult` devuelve límites efectivos, `issues`, `properties` y `executorCeiling` para shuffle. `resolveInitialExecutors(min: number, initial: number, instances?: number): number` queda disponible para T7. `Manager` se define como `'yarn' | 'kubernetes'`.

- [ ] Añadir pruebas RED. `exports_dynamic_tracking` verifica E2.3 en ambos formatos. `excess_max_blocks_generation` espera error y exportación ausente para `13 > 12`. `ess_requires_confirmation` verifica bloqueo antes de confirmar y tracking desactivado en la salida ESS de YARN. Verificar defaults 0, 1, capacidad y que `max=0` bloquea. En un enlace dinámico se recupera la política sin dar ESS por confirmado.
- [ ] Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run allocation export share SparkCalculator` y confirmar RED.
- [ ] Implementar las interfaces y conectar el selector de asignación. Exigir `0 ≤ min ≤ initial ≤ max ≤ capacidad`, con `max ≥ 1`. Emitir los tres campos dinámicos y un mecanismo de shuffle explícito. Omitir `spark.executor.instances` y `--num-executors` en modo dinámico y explicar la posible herencia de `spark.executor.instances`. Usar `max` para la advertencia de shuffle. Actualizar el enlace de forma compatible con los enlaces estáticos de versión 1.
- [ ] Repetir `test:run allocation export share SparkCalculator` y ejecutar la suite completa. Commit `feat: generate Spark dynamic allocation settings`.

### T7. Auditar configuraciones y cerrar la segunda entrega

**Archivos.** `spark/audit.ts`, `spark/audit.test.ts`, `spark/AuditPanel.tsx`, `spark/SparkCalculator.tsx` y `spark/SparkCalculator.test.tsx`.

**Interfaces.** `parseSparkDefaults(text: string): ParsedDefaults` devuelve propiedades soportadas con su línea e incidencias sin reproducir valores desconocidos. `auditSparkDefaults(input: AuditInput): AuditResult` recibe `text`, presupuesto compartido, valores efectivos confirmados, aceptación de defaults OSS y estado de ESS. Devuelve `fitStatus`, `capacity` si se conoce, `effectiveInitial` cuando proceda, hallazgos y procedencia por propiedad (`file`, `manual`, `spark-default` o `unknown`). No devuelve una configuración reescrita.

- [ ] Añadir pruebas RED. `max_over_capacity_warns` espera advertencia para `20 > 12` sin declarar inviable el job. `instances_exceed_configured_max` espera número inicial `11` y error con máximo `10`. `unresolved_property_is_indeterminate` exige indicar qué dato falta y conservar una contradicción demostrable en otro campo. `ess_unknown_is_indeterminate` cubre ESS activo sin confirmación y tracking desactivado. `treats_audit_input_as_text` usa una propiedad desconocida con un valor HTML y un secreto, y comprueba que solo existen en el texto de entrada, no en el DOM interpretado, los hallazgos, la URL ni las exportaciones.
- [ ] Ejecutar `pnpm --filter @miniapps/calculadora-spark test:run audit SparkCalculator` y confirmar RED.
- [ ] Implementar ambos contratos y reutilizar el cálculo de solicitudes y encaje de T1–T2 y el número inicial efectivo de T6. Aceptar líneas comentadas y entradas de propiedades soportadas, usando la última definición cuando se repita una clave. Mostrar procedencia y límites demostrables aun cuando el encaje físico siga indeterminado. No inventar valores ausentes salvo defaults asumidos expresamente. Distinguir los mecanismos de shuffle fuera de alcance. Integrar el modo Auditar con el mismo formulario de presupuesto y mantener el texto pegado exclusivamente en memoria.
- [ ] Repetir `test:run audit SparkCalculator`, ejecutar los comandos del cierre y probar ambos modos en la subruta de Pages. Commit `feat: audit Spark defaults and effective executor allocation`.

## Cierre y trazabilidad

Ejecutar al cerrar T5 y T7. Guardar en el cambio los resultados observados y las decisiones que afecten al cálculo.

```powershell
pnpm install --frozen-lockfile
pnpm --filter @miniapps/calculadora-spark test:run
pnpm --filter @miniapps/calculadora-spark typecheck
pnpm test:scripts
pnpm validate:miniapps
pnpm build:pages
pnpm preview:pages
```

La instalación, las pruebas, TypeScript, la validación y el build deben terminar con código 0. En la vista previa abrir `http://localhost:4173/miniapps/` y navegar a `/miniapps/calculadora-spark/`. Confirmar carga de JS y CSS, enlaces con query y copia. Detener el servidor al terminar. El despliegue usa el workflow existente. Para declarar compatibilidad operativa, adjuntar un caso observado de Spark OSS 3.5 en YARN y otro en Kubernetes, con solicitudes efectivas y asignaciones contrastadas frente al resultado. Mientras se consigue esa evidencia, registrar la verificación como local con casos reproducibles.

| Escenarios de la spec | Tareas que aportan la comprobación |
| --- | --- |
| R1.1, R1.2 | T2, T4 |
| R2.1, R2.2, R2.6 | T1, T4 |
| R2.3, R2.4 | T2, T3 |
| R2.5, R2.7 | T3 |
| R3.1, R3.3 | T3 |
| R3.2, R3.4, R3.5 | T4, T5 |
| E2.1, E2.2 | T7 |
| E2.3, E2.4 | T6, T7 |
