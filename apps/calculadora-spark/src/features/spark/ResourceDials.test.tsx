// @vitest-environment jsdom
import '../../test/setup';
import { render, screen } from '@testing-library/preact';
import { expect, test } from 'vitest';
import { ResourceDials } from './ResourceDials';
import { defaults } from './resources';
import { dimension } from './sizing';

test('shows CPU and RAM utilization for a valid fit', () => {
  render(<ResourceDials result={dimension(defaults)} />);
  expect(screen.getByRole('img', { name: /Uso de CPU: 97 %/i })).toBeTruthy();
  expect(screen.getByRole('img', { name: /Uso de RAM: \d+ %/i })).toBeTruthy();
});

test('renders no dials when no executor fits', () => {
  const { container } = render(<ResourceDials result={dimension({ ...defaults, executorHeap: 100_000 })} />);
  expect(container.firstChild).toBeNull();
});

test('uses the selected static executor count instead of the physical ceiling', () => {
  render(<ResourceDials result={dimension({ ...defaults, instances: 5 })} />);
  expect(screen.getByRole('img', { name: /Uso de CPU: 34 %/i })).toBeTruthy();
  expect(screen.getByRole('img', { name: /Uso de RAM: 32 %/i })).toBeTruthy();
});
