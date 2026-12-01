import { HelpTip, type HelpTopic } from './HelpTip';
import type { DimensionInput, Issue, Numeric } from './types';

type NumericField = {
  [K in keyof DimensionInput]-?: NonNullable<DimensionInput[K]> extends Numeric ? K : never;
}[keyof DimensionInput];

export interface StepperPreset {
  value: number;
  label?: string;
}

export function StepperField({
  input,
  onChange,
  issues,
  field,
  label,
  unit,
  step = 1,
  min = 1,
  max = 1_000_000,
  presets,
  hint,
  help,
}: {
  input: DimensionInput;
  onChange: (next: DimensionInput) => void;
  issues: Issue[];
  field: NumericField;
  label: string;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  presets?: readonly StepperPreset[];
  hint?: string;
  help?: HelpTopic;
}) {
  const raw = String(input[field] ?? '');
  const parsed = Number(raw.trim().replace(',', '.'));
  const hasNumber = raw.trim() !== '' && Number.isFinite(parsed);
  const error = issues.find((item) => item.field === field && item.severity === 'error');
  const id = `spark-${field}`;

  function adjust(delta: number) {
    const base = hasNumber ? parsed : min;
    const next = Math.min(max, Math.max(min, Math.round((base + delta) * 1000) / 1000));
    onChange({ ...input, [field]: String(next) });
  }

  return <div class="spark-field">
    <span class="spark-label-row">
      <label for={id}>{label}</label>
      {help && <HelpTip topic={help} label={label} />}
    </span>
    <div class="spark-control spark-stepper-wrap">
      <div class={`spark-stepper${error ? ' is-invalid' : ''}`}>
        <button
          type="button"
          class="spark-stepper-btn"
          aria-label={`Reducir ${label}`}
          disabled={hasNumber && parsed <= min}
          onClick={() => adjust(-step)}
        >
          −
        </button>
        <input
          id={id}
          inputMode="decimal"
          value={raw}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error || hint ? `${id}-hint` : undefined}
          onInput={(event) => onChange({ ...input, [field]: event.currentTarget.value })}
        />
        {unit && <span class="spark-unit" aria-hidden="true">{unit}</span>}
        <button
          type="button"
          class="spark-stepper-btn"
          aria-label={`Aumentar ${label}`}
          disabled={hasNumber && parsed >= max}
          onClick={() => adjust(step)}
        >
          +
        </button>
      </div>
      {presets && presets.length > 0 && <div class="spark-presets" role="group" aria-label={`Valores rápidos para ${label}`}>
        {presets.map((preset) => {
          const active = hasNumber && Math.abs(parsed - preset.value) < 1e-6;
          return <button
            key={preset.value}
            type="button"
            class="spark-preset-btn"
            aria-pressed={active}
            onClick={() => onChange({ ...input, [field]: String(preset.value) })}
          >
            {preset.label ?? preset.value}
          </button>;
        })}
      </div>}
    </div>
    {(error || hint) && <small id={`${id}-hint`} class={error ? 'spark-field-error' : ''}>
      {error?.message ?? hint}
    </small>}
  </div>;
}
