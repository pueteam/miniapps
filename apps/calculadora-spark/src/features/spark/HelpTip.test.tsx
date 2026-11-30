// @vitest-environment jsdom
import '../../test/setup';
import { fireEvent, render, screen } from '@testing-library/preact';
import { expect, test } from 'vitest';
import { HELP_TOPICS, HelpTip } from './HelpTip';

test('opens on click, links aria-controls, and restores focus on Escape', () => {
  render(<HelpTip topic="budget" label="Origen del presupuesto" />);
  const trigger = screen.getByRole('button', { name: 'Ayuda sobre Origen del presupuesto' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const region = screen.getByRole('region', { name: 'Ayuda sobre Origen del presupuesto' });
  expect(trigger.getAttribute('aria-controls')).toBe(region.id);
  expect(region.textContent).toBe(HELP_TOPICS.budget);

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('region')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

test('closes on outside pointerdown and allows only one open popover at a time', () => {
  render(
    <div>
      <HelpTip topic="budget" label="Origen del presupuesto" />
      <HelpTip topic="placement" label="Ubicación del driver" />
      <button type="button">Exterior</button>
    </div>,
  );

  const first = screen.getByRole('button', { name: 'Ayuda sobre Origen del presupuesto' });
  const second = screen.getByRole('button', { name: 'Ayuda sobre Ubicación del driver' });

  fireEvent.click(first);
  expect(screen.getByText(HELP_TOPICS.budget)).toBeTruthy();

  fireEvent.click(second);
  expect(screen.queryByText(HELP_TOPICS.budget)).toBeNull();
  expect(screen.getByText(HELP_TOPICS.placement)).toBeTruthy();

  fireEvent.pointerDown(screen.getByRole('button', { name: 'Exterior' }));
  expect(screen.queryByText(HELP_TOPICS.placement)).toBeNull();
});
