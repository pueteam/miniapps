import { useEffect, useId, useRef } from 'preact/hooks';

export function HelpModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.dispatchEvent(new CustomEvent('spark-help-open', { detail: '__modal__' }));
    closeBtnRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  if (!open) return null;

  return <div
    class="spark-modal-backdrop"
    onPointerDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}
  >
    <div ref={dialogRef} class="spark-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header class="spark-modal__header">
        <div>
          <p class="spark-modal__eyebrow">Guía rápida</p>
          <h2 id={titleId}>Cómo usar la Calculadora Spark</h2>
        </div>
        <button
          ref={closeBtnRef}
          type="button"
          class="spark-modal__close"
          aria-label="Cerrar guía de ayuda"
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <div class="spark-modal__body">
        <section class="spark-modal__section">
          <h3>1. Flujo rápido en 3 pasos</h3>
          <ol class="spark-modal__steps">
            <li><strong>Describe tu clúster:</strong> elige gestor, workers y CPU/RAM disponibles por nodo.</li>
            <li><strong>Ajusta solo lo necesario:</strong> los campos <strong>Auto</strong> se calculan al vuelo. Usa el lápiz para un valor manual y ↺ para volver al cálculo automático.</li>
            <li><strong>Revisa y exporta:</strong> comprueba el encaje, los medidores y la memoria antes de copiar la configuración.</li>
          </ol>
        </section>
        <section class="spark-modal__section">
          <h3>2. Qué hace cada modo</h3>
          <dl class="spark-modal__modes">
            <div><dt>Dimensionar</dt><dd>Calcula executors, memoria y particiones de shuffle a partir del presupuesto del clúster o cola YARN.</dd></div>
            <div><dt>Auditar</dt><dd>Comprueba si una configuración o un comando <code>spark-submit</code> existente cabe físicamente.</dd></div>
            <div><dt>Métricas</dt><dd>Analiza métricas de streaming o etapas para detectar spill, GC alto o retraso en microlotes.</dd></div>
          </dl>
        </section>
        <section class="spark-modal__section">
          <h3>3. Cómo leer los resultados</h3>
          <ul class="spark-modal__list">
            <li><strong>Estado:</strong> en YARN, un cálculo puede quedar indeterminado hasta confirmar la estimación o completar las reglas.</li>
            <li><strong>Memoria:</strong> las barras separan coordinador, executors, remanente y componentes internos.</li>
            <li><strong>Compartir:</strong> los enlaces guardan parámetros, pero no volcados privados de colas YARN.</li>
          </ul>
        </section>
      </div>
      <footer class="spark-modal__footer">
        <button type="button" class="btn btn-primary" onClick={onClose}>Entendido</button>
      </footer>
    </div>
  </div>;
}
