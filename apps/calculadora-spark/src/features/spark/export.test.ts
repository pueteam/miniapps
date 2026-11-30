import { expect, test } from 'vitest';
import { renderExports } from './export';
import { defaults } from './resources';
import { dimension } from './sizing';

test('exports consistent static settings and Kubernetes client launch placeholders', () => {
  const input = { ...defaults, mode: 'client', placement: 'external', instances: 2 } as const;
  const output = renderExports(input, dimension(input));
  expect(output?.defaults).toContain('spark.dynamicAllocation.enabled=false');
  expect(output?.defaults).toContain('spark.executor.instances=2');
  expect(output?.submit).toContain('--deploy-mode client');
  expect(output?.submit).toContain('spark.executor.instances=2');
  expect(output?.submit).toContain('API_SERVER');
  expect(output?.submit).toContain('spark.kubernetes.container.image');
  expect(output?.submit).toContain('spark.driver.host');
  expect(output?.submit).toContain('spark.driver.port');
  expect(output?.submit).toContain('Ejecuta spark-submit desde el entorno del driver');
});

test('does not render settings from an invalid calculation', () => {
  const input = { ...defaults, workers: 0 };
  expect(renderExports(input, dimension(input))).toBeUndefined();
});

test('client mode ignores a blank cluster-only driver cores field', () => {
  const input = { ...defaults, mode: 'client', placement: 'external', driverCores: '' } as const;
  const output = renderExports(input, dimension(input));
  expect(output?.defaults).toContain('spark.driver.memory=');
  expect(output?.defaults).not.toContain('spark.driver.cores');
});
