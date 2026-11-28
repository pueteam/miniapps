import { render, screen, waitFor, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { vi, test, expect } from 'vitest';

vi.mock('./registerSW', () => ({
  registerSW: vi.fn(),
  getInstallState: () => ({ canInstall: false, isInstalled: false }),
  subscribeInstallState: () => () => {},
  triggerInstall: vi.fn()
}));

import { App } from './App';
import * as workerClient from '../lib/workerClient';

test('shows a visible settings action and removes standalone metadata and css panels from the main screen', () => {
  render(<App />);

  expect(screen.getByRole('button', { name: 'Configuración' })).not.toBeNull();
  expect(screen.queryByRole('heading', { name: 'Metadatos del libro' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'CSS del EPUB' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Contenido Markdown' })).not.toBeNull();
  expect(screen.getByRole('heading', { name: 'Estado de la conversión' })).not.toBeNull();
});

test('opens a settings dialog with libro and estilos sections plus save and cancel actions', async () => {
  const user = userEvent.setup();

  render(<App />);

  await user.click(screen.getByRole('button', { name: 'Configuración' }));

  expect(screen.getByRole('dialog', { name: 'Configuración EPUB' })).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Libro' })).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Estilos' })).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Guardar' })).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Cancelar' })).not.toBeNull();
  expect(screen.getByRole('textbox', { name: 'Título' })).not.toBeNull();
});

test('saves confirmed book settings and restores them when reopening the dialog', async () => {
  const user = userEvent.setup();

  render(<App />);

  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  const titleInput = screen.getByRole('textbox', { name: 'Título' });
  await user.clear(titleInput);
  await user.type(titleInput, 'Libro guardado');
  await user.click(screen.getByRole('button', { name: 'Guardar' }));

  await waitFor(() => {
    expect(localStorage.getItem('miniapps:md-converter:title')).toBe(JSON.stringify('Libro guardado'));
  });

  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  expect((screen.getByRole('textbox', { name: 'Título' }) as HTMLInputElement).value).toBe('Libro guardado');
});

test('shows cover upload in libro and css editor in estilos inside the settings dialog', async () => {
  const user = userEvent.setup();

  render(<App />);

  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  expect(screen.getByLabelText('Portada')).not.toBeNull();

  await user.click(screen.getByRole('button', { name: 'Estilos' }));
  const dialog = screen.getByRole('dialog', { name: 'Configuración EPUB' });
  expect(within(dialog).getByRole('button', { name: 'Importar .css' })).not.toBeNull();
  expect(within(dialog).getByRole('textbox')).not.toBeNull();
});

test('imports css into the dialog draft and persists it only after saving', async () => {
  const user = userEvent.setup();

  render(<App />);

  const persistedCssBefore = localStorage.getItem('miniapps:md-converter:css');

  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  await user.click(screen.getByRole('button', { name: 'Estilos' }));

  const dialog = screen.getByRole('dialog', { name: 'Configuración EPUB' });
  const cssInput = dialog.querySelector('input[type="file"]') as HTMLInputElement;
  const cssFile = new File(['body { color: red; }'], 'theme.css', { type: 'text/css' });

  await user.upload(cssInput, cssFile);

  await waitFor(() => {
    expect((within(dialog).getByRole('textbox') as HTMLTextAreaElement).value).toContain('color: red');
  });
  expect(localStorage.getItem('miniapps:md-converter:css')).toBe(persistedCssBefore);

  await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));

  await waitFor(() => {
    expect(localStorage.getItem('miniapps:md-converter:css')).toBe(JSON.stringify('body { color: red; }'));
  });
});

test('pressing escape closes the dialog and discards unsaved settings changes', async () => {
  const user = userEvent.setup();

  render(<App />);

  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  const titleInput = screen.getByRole('textbox', { name: 'Título' });
  await user.clear(titleInput);
  await user.type(titleInput, 'Cambio descartado');

  await user.keyboard('{Escape}');

  expect(screen.queryByRole('dialog', { name: 'Configuración EPUB' })).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  expect((screen.getByRole('textbox', { name: 'Título' }) as HTMLInputElement).value).toBe('Mi libro');
});

test('closes settings only when the backdrop itself is clicked', async () => {
  const user = userEvent.setup();
  const { container } = render(<App />);

  await user.click(screen.getByRole('button', { name: 'Configuración' }));
  const dialog = screen.getByRole('dialog', { name: 'Configuración EPUB' });
  await user.click(within(dialog).getByRole('heading'));
  expect(screen.getByRole('dialog', { name: 'Configuración EPUB' })).toBe(dialog);

  await user.click(container.querySelector('.modal-backdrop')!);
  expect(screen.queryByRole('dialog', { name: 'Configuración EPUB' })).toBeNull();
});

test('moves focus into settings and restores it after saving', async () => {
  const user = userEvent.setup();
  render(<App />);

  const settingsButton = screen.getByRole('button', { name: 'Configuración' });
  await user.click(settingsButton);
  const dialog = screen.getByRole('dialog', { name: 'Configuración EPUB' });
  expect(dialog.contains(document.activeElement)).toBe(true);

  await user.click(within(dialog).getByRole('button', { name: 'Guardar' }));
  expect(document.activeElement).toBe(settingsButton);
});

test.each(['Cancelar', 'Escape', 'backdrop'])(
  'discards an unsaved cover when closing settings with %s',
  async (dismissal) => {
    const user = userEvent.setup();
    const runPandoc = vi.spyOn(workerClient, 'runPandocInWorker')
      .mockRejectedValue(new Error('Pandoc worker test stub'));
    const { container } = render(<App />);

    try {
      const settingsButton = screen.getByRole('button', { name: 'Configuración' });
      await user.click(settingsButton);
      const cover = new File(['cover'], 'portada.png', { type: 'image/png' });
      Object.defineProperty(cover, 'arrayBuffer', { value: async () => new ArrayBuffer(5) });
      await user.upload(screen.getByLabelText('Portada'), cover);

      if (dismissal === 'Escape') {
        await user.keyboard('{Escape}');
      } else if (dismissal === 'backdrop') {
        await user.click(container.querySelector('.modal-backdrop')!);
      } else {
        await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      }

      expect(screen.queryByRole('dialog', { name: 'Configuración EPUB' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Convertir y descargar EPUB' }));

      await waitFor(() => {
        expect(runPandoc).toHaveBeenCalledWith(expect.objectContaining({ cover: null }));
      });
    } finally {
      runPandoc.mockRestore();
    }
  },
);

test.each([
  {
    mode: 'markdown-to-epub', field: 'Portada', removeLabel: 'Quitar portada',
    filename: 'portada.png', mimeType: 'image/png',
  },
  {
    mode: 'markdown-to-docx', field: 'Reference DOCX', removeLabel: 'Quitar Reference DOCX',
    filename: 'referencia.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
])('shows the confirmed attachment and only removes it after saving ($field)', async ({ mode, field, removeLabel, filename, mimeType }) => {
  const user = userEvent.setup();
  render(<App />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), mode);
  const settingsButton = screen.getByRole('button', { name: 'Configuración' });
  await user.click(settingsButton);
  await user.upload(screen.getByLabelText(field), new File(['attachment'], filename, { type: mimeType }));
  expect(screen.getByText(filename)).not.toBeNull();
  await user.click(screen.getByRole('button', { name: 'Guardar' }));

  await user.click(settingsButton);
  expect(screen.getByText(filename)).not.toBeNull();
  await user.click(screen.getByRole('button', { name: removeLabel }));
  expect(screen.queryByText(filename)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Cancelar' }));

  await user.click(settingsButton);
  expect(screen.getByText(filename)).not.toBeNull();
  await user.click(screen.getByRole('button', { name: removeLabel }));
  await user.click(screen.getByRole('button', { name: 'Guardar' }));

  await user.click(settingsButton);
  expect(screen.queryByText(filename)).toBeNull();
});

test('shows a conversion selector with markdown to epub as the default mode and persists the selected mode', async () => {
  const user = userEvent.setup();

  render(<App />);

  const modeSelect = screen.getByRole('combobox', { name: 'Conversión' }) as HTMLSelectElement;
  expect(modeSelect.value).toBe('markdown-to-epub');

  await user.selectOptions(modeSelect, 'docx-to-markdown');

  expect(localStorage.getItem('miniapps:md-converter:conversionMode')).toBe(JSON.stringify('docx-to-markdown'));
});

test('switching to word to markdown hides epub settings and updates the import and download actions', async () => {
  const user = userEvent.setup();

  render(<App />);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Conversión' }), 'docx-to-markdown');

  expect(screen.queryByRole('button', { name: 'Configuración' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Importar .docx' })).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Convertir y descargar Markdown' })).not.toBeNull();
});
