const launchOptions: Record<string, string> = {
  '--master': 'spark.master', '--deploy-mode': 'spark.submit.deployMode',
  '--executor-cores': 'spark.executor.cores', '--executor-memory': 'spark.executor.memory',
  '--num-executors': 'spark.executor.instances', '--driver-cores': 'spark.driver.cores',
  '--driver-memory': 'spark.driver.memory', '--queue': 'spark.yarn.queue',
};

const otherOptions = new Set([
  '--class', '--name', '--jars', '--packages', '--exclude-packages', '--repositories',
  '--py-files', '--files', '--archives', '--driver-java-options', '--driver-library-path',
  '--driver-class-path', '--principal', '--keytab', '--proxy-user',
]);

export function readSubmit(text: string): { entries: Record<string, string>; external: boolean; error?: string } {
  const entries: Record<string, string> = Object.create(null);
  const fail = (error: string) => ({ entries: {}, external: false, error });
  const flags: Record<string, string> = Object.create(null);
  let external = false;
  // This recognises literal shell words only. The input is never evaluated.
  const words: string[] = [];
  let quote = '';
  let word = '';
  let started = false;
  const source = text.replace(/\\\r?\n/g, '').trim();
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === quote) { quote = ''; continue; }
    if (quote !== "'" && char === '\\') {
      if (++i === source.length) return fail('El comando termina con un escape incompleto.');
      word += source[i];
      started = true;
    } else if ((char === '$' || char === '`') && quote !== "'") {
      return fail('Sustituye las variables y expansiones por sus valores efectivos.');
    } else if (!quote && (char === '"' || char === "'")) {
      quote = char;
      started = true;
    } else if (!quote && char === '#' && !started) {
      while (i + 1 < source.length && source[i + 1] !== '\n') i += 1;
    } else if (!quote && /[;&|<>()]/.test(char)) {
      return fail('Pega un único comando spark-submit con argumentos literales.');
    } else if (!quote && /\s/.test(char)) {
      if (started) words.push(word);
      word = '';
      started = false;
      if (/[\r\n]/.test(char) && words.length) return fail('Usa una sola línea o una barra invertida al final de cada línea.');
    } else {
      word += char;
      started = true;
    }
  }
  if (quote) return fail('Hay una comilla sin cerrar en el comando.');
  if (started) words.push(word);
  if (!/(^|[\\/])spark-submit(?:\.cmd)?$/.test(words[0] ?? '')) return fail('El texto debe empezar por spark-submit.');
  let application = false;
  for (let i = 1; i < words.length; i += 1) {
    if (!words[i].startsWith('-')) { application = true; break; }
    const [flag, inline] = words[i].split(/=(.*)/s, 2);
    if (flag === '--verbose' || flag === '-v') continue;
    if (flag === '--load-spark-defaults') { external = true; continue; }
    if (!Object.hasOwn(launchOptions, flag) && !otherOptions.has(flag) &&
        !['--properties-file', '--conf', '-c'].includes(flag)) {
      return fail('El comando contiene una opción de lanzamiento no admitida por el auditor.');
    }
    const value = inline ?? words[++i];
    if (!value || (inline === undefined && value.startsWith('--'))) return fail('Falta el valor de una opción de lanzamiento.');
    if (flag === '--properties-file') external = true;
    else if (flag === '--conf' || flag === '-c') {
      const separator = value.indexOf('=');
      const key = value.slice(0, separator);
      if (separator < 1 || !/^spark\.[\w.-]+$/.test(key)) return fail('Escribe las opciones --conf como clave Spark=valor.');
      entries[key] = value.slice(separator + 1);
    } else if (Object.hasOwn(launchOptions, flag)) flags[launchOptions[flag]] = value;
  }
  if (!application) return fail('Falta el archivo principal de la aplicación.');
  return { entries: Object.assign(entries, flags), external };
}
