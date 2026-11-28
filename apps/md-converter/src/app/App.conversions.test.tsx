import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import type { WorkerJobResult } from '../lib/types';

const mocks = vi.hoisted(() => ({
  runAnydocInWorker: vi.fn(),
  runPandocInWorker: vi.fn(),
  downloadBlob: vi.fn()
}));

vi.mock('./registerSW', () => ({
  registerSW: vi.fn(),
  getInstallState: () => ({ canInstall: false, isInstalled: false }),
  subscribeInstallState: () => () => {},
  triggerInstall: vi.fn()
}));

vi.mock('../lib/workerClient', () => ({
  runPandocInWorker: mocks.runPandocInWorker
}));

vi.mock('../lib/anydocClient', () => ({
  runAnydocInWorker: mocks.runAnydocInWorker
}));

vi.mock('../lib/download', async () => {
  const actual = await vi.importActual<typeof import('../lib/download')>('../lib/download');
  return {
    ...actual,
    downloadBlob: mocks.downloadBlob
  };
});

import { App } from './App';

beforeEach(() => {
  localStorage.clear();
  mocks.runAnydocInWorker.mockReset();
  mocks.runPandocInWorker.mockReset();
  mocks.downloadBlob.mockReset();
});

test('rejects incompatible files for the active conversion mode', async () => {
  const user = userEvent.setup({ applyAccept: false });
  const { container } = render(<App />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), 'docx-to-markdown');
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;

  await user.upload(input, new File(['plain text'], 'notes.txt', { type: 'text/plain' }));

  expect(screen.getByRole('alert')).not.toBeNull();
  expect(screen.getByText('El archivo seleccionado no es compatible con la conversión activa.')).not.toBeNull();
});

test('shows a mode-specific running status and downloads html output', async () => {
  const user = userEvent.setup();
  let resolveJob: (value: WorkerJobResult) => void = () => {};
  mocks.runPandocInWorker.mockImplementation(() => new Promise<WorkerJobResult>((resolve) => {
    resolveJob = resolve;
  }));

  render(<App />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), 'markdown-to-html');
  await user.click(screen.getByRole('button', { name: 'Convertir y descargar HTML' }));

  expect(screen.getAllByText('Generando HTML…').length).toBeGreaterThan(0);

  resolveJob({
    outputBytes: new TextEncoder().encode('<h1>Hola</h1>'),
    outputFilename: 'mi-libro.html',
    mimeType: 'text/html',
    logs: 'html ok'
  });

  await waitFor(() => {
    expect(mocks.downloadBlob).toHaveBeenCalledTimes(1);
  });

  const [blob, filename] = mocks.downloadBlob.mock.calls[0];
  expect(filename).toBe('mi-libro.html');
  expect(blob).toBeInstanceOf(Blob);
  expect((blob as Blob).type).toBe('text/html');
  expect(mocks.runPandocInWorker).toHaveBeenCalledWith(expect.objectContaining({ conversionMode: 'markdown-to-html' }));
});

test('passes saved html configuration to the worker', async () => {
  const user = userEvent.setup();
  mocks.runPandocInWorker.mockResolvedValue({
    outputBytes: new TextEncoder().encode('<h1>Hola</h1>'),
    outputFilename: 'mi-libro.html',
    mimeType: 'text/html',
    logs: 'html ok'
  });

  render(<App />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), 'markdown-to-html');
  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  await user.selectOptions(screen.getByLabelText('Math rendering'), 'mathjax');
  await user.selectOptions(screen.getByLabelText('Highlight style'), 'zenburn');
  await user.click(screen.getByRole('button', { name: 'Estilos' }));
  const dialog = screen.getByRole('dialog', { name: 'Configuración HTML' });
  const cssEditor = within(dialog).getByRole('textbox');
  await user.clear(cssEditor);
  fireEvent.input(cssEditor, { target: { value: 'body { color: red; }' } });
  await user.click(screen.getByRole('button', { name: 'Guardar' }));
  await user.click(screen.getByRole('button', { name: 'Convertir y descargar HTML' }));

  await waitFor(() => {
    expect(mocks.runPandocInWorker).toHaveBeenCalledTimes(1);
  });

  expect(mocks.runPandocInWorker).toHaveBeenCalledWith(expect.objectContaining({
    conversionMode: 'markdown-to-html',
    css: 'body { color: red; }',
    mathRendering: 'mathjax',
    highlightStyle: 'zenburn'
  }));
});

test('passes uploaded docx reference document to the worker', async () => {
  const user = userEvent.setup();
  mocks.runPandocInWorker.mockResolvedValue({
    outputBytes: new Uint8Array([1, 2, 3]),
    outputFilename: 'mi-libro.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    logs: 'docx ok'
  });

  render(<App />);

  const referenceFile = new File([new Uint8Array([4, 5, 6])], 'reference.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
  Object.defineProperty(referenceFile, 'arrayBuffer', {
    value: () => Promise.resolve(new Uint8Array([4, 5, 6]).buffer)
  });

  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), 'markdown-to-docx');
  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  await user.upload(screen.getByLabelText('Reference DOCX'), referenceFile);
  await user.click(screen.getByRole('button', { name: 'Guardar' }));
  await user.click(screen.getByRole('button', { name: 'Convertir y descargar Word' }));

  await waitFor(() => {
    expect(mocks.runPandocInWorker).toHaveBeenCalledTimes(1);
  });

  expect(mocks.runPandocInWorker).toHaveBeenCalledWith(expect.objectContaining({
    conversionMode: 'markdown-to-docx',
    referenceDoc: {
      name: 'reference.docx',
      bytes: new Uint8Array([4, 5, 6])
    }
  }));
});

function createSourceFile(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const file = new File([bytes], name);
  Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
  return file;
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

test('converts an imported DOCX into Markdown and copies and downloads the edited draft', async () => {
  const user = userEvent.setup();
  const converted = '# Conversión desde Word';
  mocks.runAnydocInWorker.mockResolvedValue({
    outputBytes: new TextEncoder().encode(converted),
    outputFilename: 'borrador-final.md',
    mimeType: 'text/markdown',
    logs: 'AnyDoc ok'
  });

  const { container } = render(<App />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), 'docx-to-markdown');
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await user.upload(input, createSourceFile('Borrador final.docx', new Uint8Array([1, 2, 3])));
  await user.click(screen.getByRole('button', { name: 'Convertir y descargar Markdown' }));

  const editor = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Contenido Markdown' });
  expect(editor.value).toBe(converted);
  expect(mocks.downloadBlob).toHaveBeenCalledTimes(1);
  const [convertedBlob, convertedFilename] = mocks.downloadBlob.mock.calls[0];
  expect(convertedFilename).toBe('borrador-final.md');
  expect(await readBlobText(convertedBlob)).toBe(converted);

  const edited = '# Título editado';
  fireEvent.input(editor, { target: { value: edited } });
  await waitFor(() => {
    expect(localStorage.getItem('miniapps:md-converter:markdown')).toBe(JSON.stringify(edited));
  });

  await user.click(screen.getByRole('button', { name: 'Copiar Markdown' }));
  expect(await navigator.clipboard.readText()).toBe(edited);
  await user.click(screen.getByRole('button', { name: 'Descargar .md' }));
  expect(mocks.downloadBlob).toHaveBeenCalledTimes(2);
  const [editedBlob, editedFilename] = mocks.downloadBlob.mock.calls[1];
  expect(editedFilename).toBe('borrador-final.md');
  expect((editedBlob as Blob).type).toMatch(/^text\/markdown(?:;|$)/);
  expect(await readBlobText(editedBlob)).toBe(edited);
});

test('converts an imported HTML file into the active Markdown draft and downloads it', async () => {
  const user = userEvent.setup();
  const converted = '# Conversión desde HTML';
  mocks.runPandocInWorker.mockResolvedValue({
    outputBytes: new TextEncoder().encode(converted),
    outputFilename: 'pagina.md',
    mimeType: 'text/markdown',
    logs: 'Pandoc ok'
  });

  const { container } = render(<App />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), 'html-to-markdown');
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await user.upload(input, createSourceFile('Página.html', new TextEncoder().encode('<h1>Conversión desde HTML</h1>')));
  await user.click(screen.getByRole('button', { name: 'Convertir y descargar Markdown' }));

  const editor = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Contenido Markdown' });
  expect(editor.value).toBe(converted);
  await waitFor(() => {
    expect(localStorage.getItem('miniapps:md-converter:markdown')).toBe(JSON.stringify(converted));
  });
  expect(mocks.downloadBlob).toHaveBeenCalledTimes(1);
  const [blob, filename] = mocks.downloadBlob.mock.calls[0];
  expect(filename).toBe('pagina.md');
  expect(await readBlobText(blob)).toBe(converted);

  expect(screen.getByText('Markdown generado correctamente')).not.toBeNull();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), 'markdown-to-epub');
  expect(screen.getByText('En espera')).not.toBeNull();
});
