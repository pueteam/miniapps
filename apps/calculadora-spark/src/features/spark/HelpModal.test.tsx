// @vitest-environment jsdom
import '../../test/setup';
import { useState } from 'preact/hooks';
import { fireEvent, render, screen } from '@testing-library/preact';
import { expect, test } from 'vitest';
import { HelpModal } from './HelpModal';
import { HELP_TOPICS, HelpTip } from './HelpTip';

function Harness() {
  const [open, setOpen] = useState(false);
  return <div>
    <HelpTip topic="budget" label="Origen del presupuesto" />
    <button type="button" onClick={() => setOpen(true)}>? Cómo usar</button>
    <HelpModal open={open} onClose={() => setOpen(false)} />
  </div>;
}

test('closes HelpTip, opens the dialog, handles Escape, and restores trigger focus', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Ayuda sobre Origen del presupuesto' }));
  expect(screen.getByText(HELP_TOPICS.budget)).toBeTruthy();

  const trigger = screen.getByRole('button', { name: '? Cómo usar' });
  trigger.focus();
  fireEvent.click(trigger);

  expect(screen.queryByText(HELP_TOPICS.budget)).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Cómo usar la Calculadora Spark' }).getAttribute('aria-modal')).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cerrar guía de ayuda' }));

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

test('traps focus and closes from the backdrop or confirmation button', () => {
  render(<Harness />);
  const trigger = screen.getByRole('button', { name: '? Cómo usar' });
  fireEvent.click(trigger);
  const close = screen.getByRole('button', { name: 'Cerrar guía de ayuda' });
  const confirm = screen.getByRole('button', { name: 'Entendido' });

  close.focus();
  fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(confirm);
  fireEvent.keyDown(document, { key: 'Tab' });
  expect(document.activeElement).toBe(close);

  const backdrop = screen.getByRole('dialog').parentElement!;
  fireEvent.pointerDown(backdrop);
  expect(screen.queryByRole('dialog')).toBeNull();

  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Entendido' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
