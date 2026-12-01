import { useId } from 'preact/hooks';
import { HelpTip, type HelpTopic } from './HelpTip';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedField<T extends string>({
  label,
  value,
  options,
  onChange,
  help,
  spanFull = false,
}: {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (next: T) => void;
  help?: HelpTopic;
  spanFull?: boolean;
}) {
  const labelId = useId();
  const groupId = useId();

  function handleKeyDown(event: KeyboardEvent) {
    const current = options.findIndex((item) => item.value === value);
    if (current < 0) return;
    let next = current;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % options.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + options.length) % options.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    else return;
    event.preventDefault();
    const target = options[next];
    onChange(target.value);
    document.getElementById(`${groupId}-${target.value}`)?.focus();
  }

  return <div class={`spark-field${spanFull ? ' spark-field-full' : ''}`}>
    <span class="spark-label-row">
      <span id={labelId} class="spark-label-text">{label}</span>
      {help && <HelpTip topic={help} label={label} />}
    </span>
    <div class="spark-control spark-segment-group" role="radiogroup" aria-labelledby={labelId}>
      {options.map((option) => {
        const checked = option.value === value;
        return <button
          key={option.value}
          id={`${groupId}-${option.value}`}
          type="button"
          role="radio"
          aria-checked={checked}
          tabIndex={checked ? 0 : -1}
          class="spark-segment-btn"
          onKeyDown={handleKeyDown}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>;
      })}
    </div>
  </div>;
}
