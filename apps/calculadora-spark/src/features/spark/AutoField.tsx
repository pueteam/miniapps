import { useEffect, useRef, useState } from 'preact/hooks';
import { HelpTip, type HelpTopic } from './HelpTip';
import type { DimensionInput, Issue, Numeric } from './types';

type NumericField = {
  [K in keyof DimensionInput]-?: NonNullable<DimensionInput[K]> extends Numeric ? K : never;
}[keyof DimensionInput];

export interface AutoFieldProps {
  input: DimensionInput;
  onChange: (next: DimensionInput) => void;
  issues: Issue[];
  field: NumericField;
  label: string;
  autoDisplay: string;
  autoBadge?: 'Auto' | 'Opcional';
  unit?: string;
  hint?: string;
  help?: HelpTopic;
  inputMode?: 'decimal' | 'text';
}

export function AutoField({
  input,
  onChange,
  issues,
  field,
  label,
  autoDisplay,
  autoBadge = 'Auto',
  unit,
  hint,
  help,
  inputMode,
}: AutoFieldProps) {
  const raw = String(input[field] ?? '');
  const hasManualValue = raw.trim() !== '';
  const error = issues.find((item) => item.field === field && item.severity === 'error');
  const [editing, setEditing] = useState(hasManualValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const unlockBtnRef = useRef<HTMLButtonElement>(null);
  const isUnlocked = editing || hasManualValue || Boolean(error);
  const id = `spark-${field}`;
  const effectiveInputMode = inputMode ?? (
    field === 'executorRequest' || field === 'driverRequest' ? 'text' : 'decimal'
  );

  useEffect(() => {
    if (editing && !hasManualValue) inputRef.current?.focus();
  }, [editing, hasManualValue]);

  function unlock() {
    setEditing(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function resetToAuto() {
    setEditing(false);
    if (hasManualValue) onChange({ ...input, [field]: '' });
    requestAnimationFrame(() => unlockBtnRef.current?.focus());
  }

  function handleBlur() {
    if (String(input[field] ?? '').trim() === '') setEditing(false);
  }

  return <div class="spark-field">
    <span class="spark-label-row">
      <label for={id}>{label}</label>
      {help && <HelpTip topic={help} label={label} />}
    </span>
    <div class={`spark-control spark-auto-control ${isUnlocked ? 'is-manual' : 'is-auto'}`}>
      {isUnlocked ? <>
        <input
          ref={inputRef}
          id={id}
          inputMode={effectiveInputMode}
          value={raw}
          placeholder={autoDisplay}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error || hint ? `${id}-hint` : undefined}
          onInput={(event) => onChange({ ...input, [field]: event.currentTarget.value })}
          onBlur={handleBlur}
        />
        {unit && <span class="spark-unit" aria-hidden="true">{unit}</span>}
        <button
          type="button"
          class="spark-field-action"
          aria-label={`Restaurar valor automático en ${label}`}
          title="Volver a propuesta automática"
          onMouseDown={(event) => event.preventDefault()}
          onClick={resetToAuto}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
      </> : <>
        <output id={id} class="spark-auto-value" aria-live="polite">
          <span class="spark-auto-badge">{autoBadge}</span>
          <span class="spark-auto-text">{autoDisplay}</span>
        </output>
        <button
          ref={unlockBtnRef}
          type="button"
          class="spark-field-action"
          aria-label={`Editar ${label} manualmente (actual: ${autoDisplay})`}
          title="Editar manualmente"
          onClick={unlock}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
        </button>
      </>}
    </div>
    {(error || hint) && <small id={`${id}-hint`} class={error ? 'spark-field-error' : ''}>
      {error?.message ?? hint}
    </small>}
  </div>;
}
