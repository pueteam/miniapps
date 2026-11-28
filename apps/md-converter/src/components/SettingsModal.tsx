import type { RefObject } from 'preact';
import { useId, useLayoutEffect, useRef } from 'preact/hooks';
import type { useConfigManager } from '../app/useConfigManager';
import type { ConversionModeDefinition } from '../lib/conversionModes';
import { readTextFile } from '../lib/fileUtils';
import type { ConfigDraft } from '../lib/types';
import { IconClose, IconFile, IconMetadata } from './Icons';

type SettingsModalProps = {
  config: ReturnType<typeof useConfigManager>;
  modeDefinition: ConversionModeDefinition;
  restoreFocusRef: RefObject<HTMLButtonElement>;
  onSave: () => void;
};

function clampLevel(value: string, fallback: number): number {
  return Math.min(6, Math.max(1, Number(value || fallback)));
}

type AttachmentFieldProps = {
  label: string;
  accept: string;
  file: File | null;
  removeLabel: string;
  onChange: (file: File | null) => void;
};

function AttachmentField({ label, accept, file, removeLabel, onChange }: AttachmentFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const fileNameId = useId();

  function removeAttachment() {
    onChange(null);
    const input = inputRef.current;
    if (input) {
      input.value = '';
      input.focus();
    }
  }

  return (
    <>
      <label>
        <span>{label}</span>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          aria-describedby={file ? fileNameId : undefined}
          onChange={(event) => {
            const selectedFile = event.currentTarget.files?.[0];
            if (selectedFile) onChange(selectedFile);
          }}
        />
      </label>
      {file && (
        <div class="settings-modal__attachment">
          <span id={fileNameId}>{file.name}</span>
          <button type="button" class="btn-secondary" aria-label={removeLabel} onClick={removeAttachment}>
            Quitar
          </button>
        </div>
      )}
    </>
  );
}

export function SettingsModal({ config, modeDefinition, restoreFocusRef, onSave }: SettingsModalProps) {
  const {
    configDraft, configSection, setConfigSection, setConfigDraft, coverDraft, setCoverDraft, closeConfig,
  } = config;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const firstButtonRef = useRef<HTMLButtonElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const cssInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const opener = restoreFocusRef.current;
    firstButtonRef.current?.focus();
    return () => opener?.focus();
  }, [restoreFocusRef]);

  if (!configDraft) return null;

  const { outputFormat } = modeDefinition;
  const isEpub = outputFormat === 'epub3';
  const isDocx = outputFormat === 'docx';
  const isBookSection = configSection === 'book';
  const configTitle = `Configuración ${isEpub ? 'EPUB' : isDocx ? 'DOCX' : 'HTML'}`;
  const primarySection = isEpub ? 'book' : 'document';

  function updateDraft<K extends keyof ConfigDraft>(key: K, value: ConfigDraft[K]) {
    setConfigDraft((draft) => draft && { ...draft, [key]: value });
  }

  async function importCss(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    const dialog = dialogRef.current;
    input.value = '';
    const css = await readTextFile(file);
    if (dialog?.isConnected) updateDraft('css', css);
  }

  function wrapTabFocus(event: KeyboardEvent) {
    if (event.key !== 'Tab') return;
    const firstButton = firstButtonRef.current;
    const saveButton = saveButtonRef.current;
    if (event.shiftKey && document.activeElement === firstButton) {
      event.preventDefault();
      saveButton?.focus();
    } else if (!event.shiftKey && document.activeElement === saveButton) {
      event.preventDefault();
      firstButton?.focus();
    }
  }

  return (
    <div
      class="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) closeConfig();
      }}
    >
      <dialog
        ref={dialogRef}
        class="settings-modal"
        open
        aria-modal="true"
        aria-label={configTitle}
        onKeyDown={wrapTabFocus}
      >
        <div class="settings-modal__header">
          <div class="panel-header__left">
            <div class="panel-icon">
              <IconMetadata />
            </div>
            <h2>{configTitle}</h2>
          </div>

          <div class="panel-actions">
            <button
              ref={firstButtonRef}
              type="button"
              class={`btn-secondary ${configSection === primarySection ? 'is-active' : ''}`}
              aria-pressed={configSection === primarySection}
              onClick={() => setConfigSection(primarySection)}
            >
              {isEpub ? 'Libro' : 'Documento'}
            </button>
            {(isEpub || outputFormat === 'html') && (
              <button
                type="button"
                class={`btn-secondary ${configSection === 'styles' ? 'is-active' : ''}`}
                aria-pressed={configSection === 'styles'}
                onClick={() => setConfigSection('styles')}
              >
                Estilos
              </button>
            )}
            <button type="button" class="btn-icon-only" aria-label="Cerrar" onClick={closeConfig}>
              <IconClose />
            </button>
          </div>
        </div>

        <div class="settings-modal__body">
          {configSection === 'styles' ? (
            <>
              <div class="panel-actions settings-modal__import">
                <input
                  ref={cssInputRef}
                  class="visually-hidden"
                  type="file"
                  accept=".css,text/css,text/plain"
                  tabIndex={-1}
                  onChange={(event) => void importCss(event.currentTarget)}
                />
                <button type="button" class="btn-secondary" onClick={() => cssInputRef.current?.click()}>
                  <IconFile />
                  Importar .css
                </button>
              </div>
              <textarea
                aria-label="CSS"
                class="editor editor--css"
                value={configDraft.css}
                onInput={(event) => updateDraft('css', event.currentTarget.value)}
                spellcheck={false}
              />
            </>
          ) : (
            <>
              {isBookSection && (
                <>
                  <label>
                    <span>Título</span>
                    <input
                      type="text"
                      value={configDraft.title}
                      onInput={(event) => updateDraft('title', event.currentTarget.value)}
                    />
                  </label>
                  <label>
                    <span>Autor / Autora</span>
                    <input
                      type="text"
                      value={configDraft.author}
                      onInput={(event) => updateDraft('author', event.currentTarget.value)}
                    />
                  </label>
                  <div class="row">
                    <label>
                      <span>Idioma (BCP 47)</span>
                      <input
                        type="text"
                        value={configDraft.lang}
                        onInput={(event) => updateDraft('lang', event.currentTarget.value)}
                      />
                    </label>
                    <label>
                      <span>Split level</span>
                      <input
                        type="number"
                        min="1"
                        max="6"
                        value={configDraft.splitLevel}
                        onInput={(event) => updateDraft('splitLevel', clampLevel(event.currentTarget.value, 1))}
                      />
                    </label>
                  </div>
                  <div class="divider" />
                  <div class="field-group-title">Tabla de contenidos</div>
                </>
              )}

              {isDocx && (
                <AttachmentField
                  label="Reference DOCX"
                  accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  file={configDraft.referenceDoc}
                  removeLabel="Quitar Reference DOCX"
                  onChange={(file) => updateDraft('referenceDoc', file)}
                />
              )}

              <label>
                <span>Profundidad del TOC</span>
                <input
                  type="number"
                  min="1"
                  max="6"
                  value={configDraft.tocDepth}
                  onInput={(event) => updateDraft('tocDepth', clampLevel(event.currentTarget.value, 3))}
                />
              </label>
              <label class="checkbox">
                <input
                  type="checkbox"
                  checked={configDraft.toc}
                  onChange={(event) => updateDraft('toc', event.currentTarget.checked)}
                />
                <span>Incluir tabla de contenidos</span>
              </label>

              {isBookSection && (
                <>
                  <div class="divider" />
                  <div class="field-group-title">Archivos</div>
                  <AttachmentField
                    label="Portada"
                    accept="image/*"
                    file={coverDraft}
                    removeLabel="Quitar portada"
                    onChange={setCoverDraft}
                  />
                </>
              )}

              <label>
                <span>Highlight style</span>
                <select value={configDraft.highlightStyle} onInput={(event) => updateDraft('highlightStyle', event.currentTarget.value)}>
                  <option value="">Default</option>
                  <option value="pygments">Pygments</option>
                  <option value="zenburn">Zenburn</option>
                  <option value="tango">Tango</option>
                </select>
              </label>

              {outputFormat === 'html' && (
                <label>
                  <span>Math rendering</span>
                  <select value={configDraft.mathRendering} onInput={(event) => updateDraft('mathRendering', event.currentTarget.value)}>
                    <option value="">None</option>
                    <option value="mathjax">MathJax</option>
                    <option value="katex">KaTeX</option>
                  </select>
                </label>
              )}
            </>
          )}
        </div>

        <div class="footer-actions settings-modal__footer">
          <button type="button" class="btn-secondary" onClick={closeConfig}>Cancelar</button>
          <button ref={saveButtonRef} type="button" class="btn-primary" onClick={onSave}>Guardar</button>
        </div>
      </dialog>
    </div>
  );
}
