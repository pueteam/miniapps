import { expect, test } from '@playwright/test';

test('la zona de origen se activa con teclado y permite quitar el archivo', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Conversión').selectOption('html-to-markdown');
  const zone = page.getByRole('button', { name: 'Seleccionar archivo de origen' });
  await zone.focus();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Space');
  await (await chooser).setFiles({
    name: 'origen.html', mimeType: 'text/html', buffer: Buffer.from('<h1>Hola</h1>'),
  });
  await expect(page.getByText('origen.html', { exact: true })).toBeVisible();
  await expect(page.getByText(/\d.*KB/)).toBeVisible();
  await page.getByRole('button', { name: 'Quitar archivo' }).click();
  await expect(zone).toBeFocused();
  await expect(page.getByText('Ningún archivo seleccionado')).toBeVisible();
});

test('convierte HTML con Pandoc y permite descargar el borrador editado tras recargar', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Comprueba el motor real una vez en Chromium');
  await page.goto('/');
  await page.getByLabel('Conversión').selectOption('html-to-markdown');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'prueba.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<!doctype html><html><body><h1>Conversión local</h1></body></html>'),
  });
  const automatic = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Convertir y descargar Markdown' }).click();
  expect((await automatic).suggestedFilename()).toBe('prueba.md');
  const editor = page.getByLabel('Contenido Markdown', { exact: true });
  await expect(editor).toHaveValue(/Conversión local/);
  await editor.fill('# Texto editado');
  await page.reload();
  await expect(editor).toHaveValue('# Texto editado');
  const manual = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar .md', exact: true }).click();
  const download = await manual;
  expect(download.suggestedFilename()).toBe('prueba.md');
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk);
  expect(Buffer.concat(chunks).toString('utf8')).toBe('# Texto editado');
});

test('desktop layout presents a polished token-based workspace', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Desktop-only layout assertion');
  await page.goto('/');

  const hero = page.locator('.hero-compact');
  await expect(hero).toBeVisible();
  await expect(page.getByRole('heading', { name: /convierte markdown/i })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Contenido Markdown', level: 2 })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Estado de la conversión', level: 2 })).toBeVisible();
  const modes = page.getByLabel('Conversión');
  await expect(modes.locator('optgroup[label="Desde Markdown"] option')).toHaveCount(3);
  await expect(modes.locator('optgroup[label="Hacia Markdown"] option')).toHaveCount(9);

  const editorPanel = page.locator('.panel--editor');
  const statusPanel = page.locator('.panel--status');
  await expect(editorPanel).toBeVisible();
  await expect(statusPanel).toBeVisible();

  await expect(editorPanel).toHaveCSS('border-radius', '24px');
  await expect(statusPanel).toHaveCSS('border-radius', '24px');
  await expect(page.locator('.editor')).toHaveCSS('background-color', 'rgb(247, 247, 245)');

  const editorBox = await editorPanel.boundingBox();
  const statusBox = await statusPanel.boundingBox();
  expect(editorBox?.width ?? 0).toBeGreaterThan(statusBox?.width ?? 0);
  expect(editorBox?.x ?? 0).toBeLessThan(statusBox?.x ?? 0);

  await expect(page.getByRole('button', { name: /convertir y descargar/i })).toHaveCSS('border-radius', '999px');
});

test('mobile keeps actions reachable and opens settings as a bottom sheet', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-chrome', 'Mobile-only layout assertion');
  await page.goto('/');

  const editorPanel = page.locator('.panel--editor');
  const statusPanel = page.locator('.panel--status');
  const editorBox = await editorPanel.boundingBox();
  const statusBox = await statusPanel.boundingBox();
  expect(editorBox?.x).toBe(statusBox?.x);
  expect(editorBox?.width).toBe(statusBox?.width);

  await page.getByRole('button', { name: 'Configuración' }).click();
  const dialog = page.getByRole('dialog', { name: /configuración/i });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS('border-bottom-left-radius', '0px');
  await expect(dialog).toHaveCSS('border-bottom-right-radius', '0px');
});

test('los controles conservan foco visible, tamaño táctil y movimiento reducido', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const settings = page.getByRole('button', { name: 'Configuración' });
  const importButton = page.getByRole('button', { name: 'Importar .md', exact: true });
  await expect(settings).toHaveCSS('min-height', '44px');
  await expect(importButton).toHaveCSS('min-height', '44px');
  await page.getByLabel('Conversión').focus();
  await page.keyboard.press('Tab');
  await expect(settings).toBeFocused();
  await expect(settings).toHaveCSS('outline-style', 'solid');
  await expect(importButton).toHaveCSS('transition-duration', '0s');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
