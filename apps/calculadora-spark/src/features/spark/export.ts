import type { SizingResult } from './sizing';
import type { DimensionInput } from './types';
import { DEFAULT_SPARK_VERSION } from './resources';

export interface Exports {
  submit: string;
  defaults: string;
  operator?: string;
}

function operatorManifest(input: DimensionInput, properties: SizingResult['properties']): string | undefined {
  if (input.manager !== 'kubernetes' || input.mode !== 'cluster') return undefined;
  const config = new Map(properties.map(({ key, value }) => [key, value]));
  const take = (key: string, fallback = '') => {
    const value = config.get(key) ?? fallback;
    config.delete(key);
    return value;
  };
  const jvm = input.language === 'jvm';
  const yaml = [
    '# Sustituye la imagen, el archivo y la cuenta de servicio por valores de tu despliegue.',
    'apiVersion: sparkoperator.k8s.io/v1beta2',
    'kind: SparkApplication',
    'metadata:', '  name: spark-job',
    'spec:', `  type: ${jvm ? 'Java' : 'Python'}`, '  mode: cluster',
    '  image: "<IMAGEN_SPARK>"',
    `  sparkVersion: ${JSON.stringify(input.version ?? DEFAULT_SPARK_VERSION)}`,
    `  mainApplicationFile: "local:///opt/spark/jobs/${jvm ? 'job.jar' : 'job.py'}"`,
    ...(jvm ? ['  mainClass: "<CLASE_PRINCIPAL>"'] : []),
    '  restartPolicy:', '    type: Never',
  ];
  const dynamic = take('spark.dynamicAllocation.enabled') === 'true';
  if (dynamic) {
    yaml.push('  dynamicAllocation:', '    enabled: true',
      `    minExecutors: ${take('spark.dynamicAllocation.minExecutors')}`,
      `    initialExecutors: ${take('spark.dynamicAllocation.initialExecutors')}`,
      `    maxExecutors: ${take('spark.dynamicAllocation.maxExecutors')}`);
  } else {
    config.set('spark.dynamicAllocation.enabled', 'false');
  }
  for (const role of ['driver', 'executor']) {
    yaml.push(`  ${role}:`,
      `    cores: ${take(`spark.${role}.cores`)}`,
      `    memory: ${JSON.stringify(take(`spark.${role}.memory`))}`,
      `    memoryOverhead: ${JSON.stringify(take(`spark.${role}.memoryOverhead`))}`);
    const coreRequest = take(`spark.kubernetes.${role}.request.cores`);
    if (coreRequest) yaml.push(`    coreRequest: ${JSON.stringify(coreRequest)}`);
    if (role === 'driver') yaml.push('    serviceAccount: "<CUENTA_DE_SERVICIO>"');
    if (role === 'executor' && !dynamic) yaml.push(`    instances: ${take('spark.executor.instances')}`);
  }
  if (config.size) {
    yaml.push('  sparkConf:');
    for (const [key, value] of config) yaml.push(`    ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  }
  return yaml.join('\n');
}

export function renderExports(input: DimensionInput, result: SizingResult): Exports | undefined {
  if (!result.exportable) return undefined;
  const properties = result.properties.map(({ key, value }) => `${key}=${value}`);
  const kubernetes = input.manager === 'kubernetes';
  const master = kubernetes ? "'k8s://https://<API_SERVER>'" : 'yarn';
  const args = [`--master ${master}`, `--deploy-mode ${input.mode}`];
  const queueProperty = kubernetes ? undefined : result.properties.find(({ key }) => key === 'spark.yarn.queue');
  if (queueProperty) args.push(`--queue '${queueProperty.value}'`);
  if (kubernetes) args.push("--conf 'spark.kubernetes.container.image=<IMAGEN>'");
  if (kubernetes && input.mode === 'client') {
    args.push("--conf 'spark.driver.host=<HOST_ACCESIBLE_DEL_DRIVER>'", "--conf 'spark.driver.port=<PUERTO_DEL_DRIVER>'");
  }
  args.push(...result.properties
    .filter(({ key }) => !(queueProperty && key === 'spark.yarn.queue'))
    .map(({ key, value }) => `--conf '${key}=${value}'`));
  if (input.language === 'jvm') args.push("--class '<CLASE_PRINCIPAL>'");
  args.push(input.language === 'jvm' ? "'<RUTA_AL_JOB.jar>'" : "'<RUTA_AL_JOB.py>'");
  const command = ['spark-submit', ...args.map((arg) => '  ' + arg)].join(' ' + String.fromCharCode(92, 10));
  return {
    submit: kubernetes && input.mode === 'client'
      ? '# Ejecuta spark-submit desde el entorno del driver. Comprueba que los executors pueden llegar a su host y puerto y que el driver tiene permisos en Kubernetes.\n' + command
      : command,
    defaults: properties.join('\n'),
    operator: operatorManifest(input, result.properties),
  };
}
