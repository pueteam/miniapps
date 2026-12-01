// @vitest-environment jsdom
import '../../test/setup';
import { useState } from 'preact/hooks';
import { fireEvent, render, screen } from '@testing-library/preact';
import { expect, test } from 'vitest';
import { AutoField } from './AutoField';
import { defaults } from './resources';
import type { DimensionInput, Issue } from './types';

function Harness({ initial = defaults, issues = [] }: { initial?: DimensionInput; issues?: Issue[] }) {
  const [input, setInput] = useState(initial);
  return <AutoField
    input={input}
    onChange={setInput}
    issues={issues}
    field="executorHeap"
    label="Heap por executor"
    unit="MiB"
    autoDisplay="11.703 MiB"
  />;
}

test('edits an automatic value and restores Auto mode', () => {
  render(<Harness />);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByText('11.703 MiB')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Editar Heap por executor manualmente/i }));
  const input = screen.getByLabelText('Heap por executor') as HTMLInputElement;
  expect(input.value).toBe('');
  fireEvent.input(input, { target: { value: '8192' } });
  expect(input.value).toBe('8192');

  fireEvent.click(screen.getByRole('button', { name: /Restaurar valor automático en Heap por executor/i }));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByText('11.703 MiB')).toBeTruthy();
});

test('returns to Auto mode after an empty manual field loses focus', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: /Editar Heap por executor manualmente/i }));
  fireEvent.blur(screen.getByLabelText('Heap por executor'));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByText('Auto')).toBeTruthy();
});

test('starts manual when a shared value or validation error exists', () => {
  const { unmount } = render(<Harness initial={{ ...defaults, executorHeap: '4096' }} />);
  expect((screen.getByLabelText('Heap por executor') as HTMLInputElement).value).toBe('4096');
  unmount();

  render(<Harness issues={[{
    code: 'invalid-input',
    severity: 'error',
    field: 'executorHeap',
    message: 'Valor inválido.',
  }]} />);
  expect(screen.getByLabelText('Heap por executor').getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByText('Valor inválido.')).toBeTruthy();
});
