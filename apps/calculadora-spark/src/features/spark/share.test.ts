import { expect, test } from 'vitest';
import { defaults } from './resources';
import { makeSizingUrl, readSizingUrl } from './share';

test('restores allowed settings without sharing accepted assumptions or inherited URL data', () => {
  const base = new URL('https://example.test/miniapps/calculadora-spark/?secret=abc#hidden');
  const url = makeSizingUrl(base, { ...defaults, manager: 'yarn', workerGiB: 16, acceptedEstimate: true, essConfirmed: true });
  expect(url.pathname).toBe('/miniapps/calculadora-spark/');
  expect(url.search).not.toMatch(/acceptedEstimate|essConfirmed|secret/);
  expect(url.hash).toBe('');
  expect(readSizingUrl(url).fields).toMatchObject({ manager: 'yarn', workerGiB: '16' });
  expect(readSizingUrl(url).fields.acceptedEstimate).toBeUndefined();
});

test('passes recognized invalid numerics through to validation and discards unknown keys', () => {
  const url = new URL('https://example.test/miniapps/calculadora-spark/?v=1&workers=0&constructor=bad');
  expect(readSizingUrl(url).fields).toEqual({ workers: '0' });
});
