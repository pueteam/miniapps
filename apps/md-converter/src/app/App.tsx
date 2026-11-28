import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AppShell } from '../components/AppShell';
import { IconDownload, IconFile, IconLoading, IconSettings, IconStatus } from '../components/Icons';
import { SettingsModal } from '../components/SettingsModal';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { STORAGE_PREFIX } from '../lib/constants';
import {
  CONVERSION_MODES,
  DEFAULT_CONVERSION_MODE,
  getConversionModeDefinition,
  type ConversionMode,
} from '../lib/conversionModes';
import { downloadBlob } from '../lib/download';
import { isAcceptedFile, readTextFile } from '../lib/fileUtils';
import { getModeConfig } from '../lib/modeConfig';
import { registerSW } from './registerSW';
import { sampleCss, sampleMarkdown } from './sampleContent';
import { useConfigManager } from './useConfigManager';
import { useConversionHandler } from './useConversionHandler';

const modeGroups = [
  { label: 'Desde Markdown', modes: CONVERSION_MODES.filter(mode => mode.sourceKind === 'markdown') },
  { label: 'Hacia Markdown', modes: CONVERSION_MODES.filter(mode => mode.outputFormat === 'markdown') },
];

type MarkdownResult = { mode: ConversionMode; filename: string };
const sizeFormatter = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });

function formatFileSize(bytes: number): string {
  const kilobytes = bytes / 1024;
  return kilobytes >= 1024
    ? `${sizeFormatter.format(kilobytes / 1024)} MB`
    : `${sizeFormatter.format(bytes ? Math.max(0.1, kilobytes) : 0)} KB`;
}

function handleDragOver(e: DragEvent) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
}

export function App() {
  useEffect(() => {
    registerSW();
  }, []);

  const [title, setTitle] = useLocalStorage(
    `${STORAGE_PREFIX}title`,
    'Mi libro',
  );
  const [author, setAuthor] = useLocalStorage(
    `${STORAGE_PREFIX}author`,
    'Autor/a',
  );
  const [lang, setLang] = useLocalStorage(`${STORAGE_PREFIX}lang`, 'es-ES');
  const [toc, setToc] = useLocalStorage(`${STORAGE_PREFIX}toc`, true);
  const [tocDepth, setTocDepth] = useLocalStorage(
    `${STORAGE_PREFIX}tocDepth`,
    3,
  );
  const [splitLevel, setSplitLevel] = useLocalStorage(
    `${STORAGE_PREFIX}splitLevel`,
    1,
  );
  const [markdown, setMarkdown] = useLocalStorage(
    `${STORAGE_PREFIX}markdown`,
    sampleMarkdown,
  );
  const [css, setCss] = useLocalStorage(`${STORAGE_PREFIX}css`, sampleCss);
  const [conversionMode, setConversionMode] = useLocalStorage<ConversionMode>(
    `${STORAGE_PREFIX}conversionMode`,
    DEFAULT_CONVERSION_MODE,
  );
  const [markdownResult, setMarkdownResult] = useLocalStorage<MarkdownResult | null>(
    `${STORAGE_PREFIX}markdownResult`,
    null,
  );
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [referenceDoc, setReferenceDoc] = useState<File | null>(null);
  const [mathRendering, setMathRendering] = useState('');
  const [highlightStyle, setHighlightStyle] = useState('');
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [logs, setLogs] = useState('Sin mensajes todavía.');
  const [error, setError] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const fileReadRequest = useRef(0);

  useEffect(() => {
    const modeConfig = getModeConfig(conversionMode) ?? {};
    setTitle(modeConfig.title ?? 'Mi libro');
    setAuthor(modeConfig.author ?? 'Autor/a');
    setLang(modeConfig.lang ?? 'es-ES');
    setToc(modeConfig.toc ?? true);
    setTocDepth(modeConfig.tocDepth ?? 3);
    setSplitLevel(modeConfig.splitLevel ?? 1);
    setCss(
      modeConfig.css ??
        (conversionMode === 'markdown-to-epub' ? sampleCss : ''),
    );
    setSourceFile(null);
    setReferenceDoc(null);
    setMathRendering(modeConfig.mathRendering ?? '');
    setHighlightStyle(modeConfig.highlightStyle ?? '');
  }, [conversionMode]);

  const config = useConfigManager(conversionMode, coverFile, referenceDoc);

  const { isRunning, statusState, handleGenerate } = useConversionHandler({
    conversionMode,
    markdown,
    sourceFile,
    coverFile,
    referenceDoc,
    css,
    title,
    author,
    lang,
    toc,
    tocDepth,
    splitLevel,
    mathRendering,
    highlightStyle,
    setLogs,
    setError,
    onMarkdownResult: (text, filename) => {
      setMarkdown(text);
      setMarkdownResult({ mode: conversionMode, filename });
      setCopyStatus('');
    },
  });

  const sourceInputRef = useRef<HTMLInputElement>(null);
  const sourceZoneRef = useRef<HTMLButtonElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);

  const modeDefinition = useMemo(
    () => getConversionModeDefinition(conversionMode),
    [conversionMode],
  );

  const outputLabel = {
    markdown: 'Markdown',
    html: 'HTML',
    docx: 'Word',
    epub3: 'EPUB',
  }[modeDefinition.outputFormat];
  const fromMarkdown = modeDefinition.sourceKind === 'markdown';
  const result = modeDefinition.outputFormat === 'markdown' && markdownResult?.mode === conversionMode
    ? markdownResult
    : null;
  const wordCount = useMemo(() => markdown.match(/\S+/gu)?.length ?? 0, [markdown]);

  const statusDotClass = useMemo(() => {
    if (statusState === 'running') return 'running';
    if (statusState === 'success') return 'success';
    if (statusState === 'error') return 'error';
    return '';
  }, [statusState]);

  const statusLabel = {
    idle: 'En espera',
    running: `Generando ${outputLabel}…`,
    success: `${outputLabel} generado correctamente`,
    error: 'Error en la conversión',
  }[statusState];

  async function processIncomingFile(file: File): Promise<void> {
    if (isRunning) return;
    if (!isAcceptedFile(file.name, modeDefinition.importAccept)) {
      setError(
        'El archivo seleccionado no es compatible con la conversión activa.',
      );
      return;
    }

    if (fromMarkdown) {
      const request = ++fileReadRequest.current;
      try {
        const text = await readTextFile(file);
        if (request !== fileReadRequest.current) return;
        setMarkdown(text);
        setMarkdownResult(null);
        setCopyStatus('');
        setError('');
        setLogs(`Markdown importado desde ${file.name}.`);
      } catch {
        if (request === fileReadRequest.current) setError(`No se pudo leer ${file.name}.`);
      }
    } else {
      setSourceFile(file);
      setError('');
      setLogs(
        `Archivo cargado: ${file.name}. Listo para convertir a Markdown.`,
      );
    }
  }

  function handleSourceImport(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) void processIncomingFile(file);
  }

  function handleModeChange(mode: ConversionMode) {
    fileReadRequest.current++;
    setCopyStatus('');
    setError('');
    setLogs('Sin mensajes todavía.');
    setConversionMode(mode);
  }

  function removeSourceFile() {
    setSourceFile(null);
    setLogs('Archivo de origen quitado.');
    setError('');
    sourceZoneRef.current?.focus();
  }

  async function copyMarkdown() {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyStatus('Markdown copiado.');
    } catch {
      setCopyStatus('No se pudo copiar. Puedes seleccionar y copiar el texto desde el editor.');
    }
  }

  function handleDragEnter(e: DragEvent) {
    e.preventDefault();
    if (!isRunning) setIsDragging(true);
  }

  function handleDragLeave(e: DragEvent) {
    if (!(e.relatedTarget instanceof Node) || !(e.currentTarget as HTMLElement).contains(e.relatedTarget)) {
      setIsDragging(false);
    }
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files[0];
    if (!file) return;

    await processIncomingFile(file);
  }

  return (
    <AppShell>
      <section class="converter-page">
        <section class="grid">
          <article
            class={`panel panel--editor${isDragging ? ' is-dragging' : ''}`}
            onDragOver={handleDragOver}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <h2 class="visually-hidden">
              {fromMarkdown
                ? 'Contenido Markdown'
                : 'Archivo de origen'}
            </h2>
            <div class="panel-header panel-header--between">
              <div class="panel-actions">
                <label>
                  <span class="visually-hidden">Conversión</span>
                  <select
                    aria-label="Conversión"
                    value={conversionMode}
                    disabled={isRunning}
                    onChange={event => handleModeChange(event.currentTarget.value as ConversionMode)}
                  >
                    {modeGroups.map(({ label, modes }) => (
                      <optgroup key={label} label={label}>
                        {modes.map(mode => <option key={mode.value} value={mode.value}>{mode.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </label>
              </div>
              {modeDefinition.supportsConfig && (
                <button
                  ref={settingsButtonRef}
                  type="button"
                  class="btn-icon-only"
                  aria-label="Configuración"
                  title="Configuración"
                  onClick={config.openConfig}
                >
                  <IconSettings />
                </button>
              )}
            </div>
            <div class="panel-help-row">
              <p class="panel-help">
                {fromMarkdown
                  ? 'Pega aquí el contenido Markdown o importa un fichero .md.'
                  : 'Importa un fichero para convertirlo a Markdown y revisar el resultado.'}
              </p>
              <input
                ref={sourceInputRef}
                class="visually-hidden"
                type="file"
                tabIndex={-1}
                accept={modeDefinition.importAccept}
                disabled={isRunning}
                onChange={event => handleSourceImport(event.currentTarget)}
              />
              <button
                type="button"
                class="btn-import"
                disabled={isRunning}
                onClick={() => sourceInputRef.current?.click()}
              >
                <IconFile />
                {modeDefinition.importLabel}
              </button>
            </div>
            {!fromMarkdown && (
              <>
                <button
                  ref={sourceZoneRef}
                  type="button"
                  class={`source-drop-zone${sourceFile ? ' source-drop-zone--loaded' : ''}`}
                  aria-label={sourceFile ? 'Cambiar archivo de origen' : 'Seleccionar archivo de origen'}
                  aria-describedby="source-file-name source-file-hint"
                  disabled={isRunning}
                  onClick={() => sourceInputRef.current?.click()}
                >
                  <span class={`source-drop-zone__icon${sourceFile ? '' : ' source-drop-zone__icon--empty'}`}>
                    <IconFile />
                  </span>
                  <span id="source-file-name" class="source-drop-zone__name">{sourceFile?.name ?? 'Ningún archivo seleccionado'}</span>
                  <span id="source-file-hint" class="source-drop-zone__hint">
                    {sourceFile ? formatFileSize(sourceFile.size) : 'Pulsa o arrastra un archivo hasta aquí'}
                  </span>
                </button>
                {sourceFile && (
                  <div class="source-file-actions">
                    <button type="button" class="btn-import" disabled={isRunning} onClick={removeSourceFile}>Quitar archivo</button>
                  </div>
                )}
              </>
            )}
            {(fromMarkdown || result) && (
              <>
                {result && <h3 class="markdown-result-title">Resultado Markdown</h3>}
                <textarea
                  class="editor"
                  aria-label="Contenido Markdown"
                  value={markdown}
                  readOnly={Boolean(result && isRunning)}
                  onInput={event => {
                    setMarkdown(event.currentTarget.value);
                    setCopyStatus('');
                  }}
                  spellcheck={false}
                />
                <div class="markdown-tools">
                  <p>{wordCount} {wordCount === 1 ? 'palabra' : 'palabras'} · {markdown.length} {markdown.length === 1 ? 'carácter' : 'caracteres'}</p>
                  <div class="markdown-tools__actions">
                    <button type="button" class="btn-import" onClick={copyMarkdown}>{result ? 'Copiar Markdown' : 'Copiar'}</button>
                    {result && (
                      <button
                        type="button"
                        class="btn-import"
                        onClick={() => downloadBlob(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), result.filename)}
                      >
                        Descargar .md
                      </button>
                    )}
                    <button
                      type="button"
                      class="btn-import"
                      disabled={Boolean(result && isRunning)}
                      onClick={() => {
                        fileReadRequest.current++;
                        setMarkdown(sampleMarkdown);
                        setCopyStatus('');
                        if (fromMarkdown) setMarkdownResult(null);
                      }}
                    >
                      Restaurar ejemplo
                    </button>
                  </div>
                </div>
                {copyStatus && <p class="markdown-copy-status" role="status">{copyStatus}</p>}
              </>
            )}
          </article>

          <article class="panel panel--status">
            <div class="panel-header">
              <div class="panel-icon">
                <IconStatus />
              </div>
              <h2>Estado de la conversión</h2>
            </div>

            <div class="status-bar">
              <div class={`status-dot ${statusDotClass}`} />
              <span class="status-text">{statusLabel}</span>
            </div>

            {error && (
              <div class="error-banner" role="alert">
                <span class="error-banner-text">{error}</span>
              </div>
            )}

            <pre class="logs-block">{logs}</pre>

            <div class="footer-actions">
              <button
                type="button"
                class="btn-primary"
                disabled={isRunning}
                onClick={handleGenerate}
              >
                {isRunning ? <IconLoading /> : <IconDownload />}
                {isRunning
                  ? `Generando ${outputLabel}…`
                  : modeDefinition.downloadLabel}
              </button>
            </div>
          </article>
        </section>

        {modeDefinition.supportsConfig && config.isConfigOpen && (
          <SettingsModal
            config={config}
            modeDefinition={modeDefinition}
            restoreFocusRef={settingsButtonRef}
            onSave={() => config.saveConfig({
              setTitle, setAuthor, setLang, setToc, setTocDepth, setSplitLevel,
              setCss, setCoverFile, setReferenceDoc, setMathRendering, setHighlightStyle,
            })}
          />
        )}
      </section>
    </AppShell>
  );
}
