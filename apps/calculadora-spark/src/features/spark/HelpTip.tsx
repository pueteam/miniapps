import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';

export const HELP_TOPICS = {
  deployMode: 'En «Cluster» el driver corre dentro del clúster y consume recursos de un worker. En «Client» corre fuera (gateway/notebook); en YARN igualmente se reserva un ApplicationMaster.',
  allocation: '«Estática» reserva un número fijo de executors todo el job. «Dinámica» escala entre mínimo y máximo según carga, pero exige conservar los ficheros de shuffle.',
  executorCores: 'Entre 4 y 5 cores por executor suele equilibrar paralelismo en almacenamiento y pausas de GC. En automático proponemos 4 para PySpark y 5 para JVM.',
  targetMiB: 'Tamaño medio deseado por partición de shuffle. 128–256 MiB suele evitar tanto exceso de tareas pequeñas como spill a disco.',
  budget: '«Disponible» usa los recursos exactos libres para el job. «Total asignable» calcula un techo teórico al que conviene descontar otros pods/jobs. «VM bruta» estima una reserva de SO orientativa.',
  placement: '«Comparte un worker» descuenta driver o AM de uno de los nodos evaluados. «Nodo dedicado» evalúa un nodo aparte. «Ya descontado» usa el remanente de ese worker sin restarlo dos veces.',
  maxWorkers: 'Define el rango de autoscaling de nodos. El arranque debe caber en el mínimo de workers; Dynamic Allocation escala executors pero no aprovisiona nodos por sí sola.',
  yarnQueue: 'En CapacityScheduler, un usuario alcanza hasta min(Máximo de cola, Efectiva × User Limit Factor). Con preemption activa, los executors por encima de la capacidad efectiva pueden ser desalojados.',
  executorRequest: 'Kubernetes coloca el pod usando el CPU request (admite millicores, ej. 2000m), mientras Spark planifica tareas concurrentes según spark.executor.cores.',
  overhead: 'Memoria fuera del heap JVM (buffers nativos, SO, procesos Python). Si indicas un valor en MiB prevalece sobre el factor; en Kubernetes con PySpark es 0,40 y en YARN Spark 2.4 es fijo (0,10).',
  offHeap: 'Reserva de memoria fuera del heap JVM para ejecución vectorizada o caché. Es obligatoria en Apache Gluten/Velox y se suma al tamaño total del contenedor.',
  preservation: 'Dynamic Allocation necesita conservar los ficheros de shuffle al liberar executors: usa Shuffle Tracking (nativo en K8s y Spark 3.4+) o External Shuffle Service (ESS) en YARN (única opción en Spark 2.4).',
  shuffle: 'Calcula ceil(shuffle / objetivo). En Spark 3+, AQE puede fusionar particiones (con parallelismFirst=true prioriza paralelismo); en Spark 2.4 el número queda fijo.',
} as const;

export type HelpTopic = keyof typeof HELP_TOPICS;

const OPEN_EVENT = 'spark-help-open';

export function HelpTip({ topic, label }: { topic: HelpTopic; label: string }) {
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<{ shift: number; side: 'bottom' | 'top' }>({ shift: 0, side: 'bottom' });
  const id = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    }
    function onPointerDown(event: Event) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onOtherOpen(event: Event) {
      if ((event as CustomEvent<string>).detail !== id) setOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener(OPEN_EVENT, onOtherOpen);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener(OPEN_EVENT, onOtherOpen);
    };
  }, [open, id]);

  useLayoutEffect(() => {
    if (!open || !popRef.current) return;
    const rect = popRef.current.getBoundingClientRect();
    const margin = 12;
    let shift = 0;
    if (rect.right > window.innerWidth - margin) {
      shift = window.innerWidth - margin - rect.right;
    } else if (rect.left < margin) {
      shift = margin - rect.left;
    }
    const side = rect.bottom > window.innerHeight - margin && rect.top > rect.height + margin ? 'top' : 'bottom';
    setLayout((prev) => (prev.shift === shift && prev.side === side ? prev : { shift, side }));
  }, [open]);

  function toggle() {
    setLayout({ shift: 0, side: 'bottom' });
    setOpen((current) => {
      const next = !current;
      if (next) window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: id }));
      return next;
    });
  }

  return (
    <span class="spark-help" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        class="spark-help-btn"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Ayuda sobre ${label}`}
        onClick={toggle}
      >
        ?
      </button>
      {open && (
        <span
          id={id}
          ref={popRef}
          role="region"
          aria-label={`Ayuda sobre ${label}`}
          class="spark-help-pop"
          data-side={layout.side}
          style={layout.shift ? { transform: `translateX(${layout.shift}px)` } : undefined}
        >
          {HELP_TOPICS[topic]}
        </span>
      )}
    </span>
  );
}
