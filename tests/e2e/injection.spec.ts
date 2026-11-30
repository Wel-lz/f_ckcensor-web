import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXT_DIR, expect, test } from './fixtures';

const version = (JSON.parse(readFileSync(join(EXT_DIR, 'manifest.json'), 'utf8')) as { version: string }).version;

test('SW расширения запускается', async ({ serviceWorker }) => {
  expect(serviceWorker.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/background\.js$/);
});

test('content scripts внедрились в MAIN и ISOLATED, цепочка до SW работает', async ({ context, mockUrl }) => {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(mockUrl);

  // MAIN: page-shim и renderer апстрима выполнились в контексте страницы
  await expect.poll(() => page.evaluate(() => window.__fkcWebStatus?.shim)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __fkCensorInjected?: boolean }).__fkCensorInjected)).toBe(
    true,
  );
  expect(await page.evaluate(() => typeof (window as unknown as { __fkcTake?: unknown }).__fkcTake)).toBe('function');

  // ISOLATED + SW: мост получил версию от SW и передал её в MAIN
  // (версия приходит отдельным ответом SW и может отстать от базы и состояния, которые мост шлёт сразу)
  await expect.poll(() => page.evaluate(() => window.__fkcWebStatus?.bridge)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__fkcWebStatus?.extVersion)).toBe(version);

  // Изоляция: API расширения в MAIN недоступен
  expect(
    await page.evaluate(() => typeof (globalThis as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime?.id),
  ).toBe('undefined');

  expect(errors).toEqual([]);
});

test('page-shim отвергает невалидные сообщения «от моста»', async ({ context, mockUrl }) => {
  const page = await context.newPage();
  await page.goto(mockUrl);
  await expect.poll(() => page.evaluate(() => window.__fkcWebStatus?.extVersion)).toBe(version);
  // Канал postMessage виден странице, так что формально валидную подделку отличить нельзя:
  // поэтому __fkcWebStatus — только диагностика, решения на нём не принимаются.
  // Здесь проверяем, что сообщение, не прошедшее схему, отбрасывается.
  await page.evaluate(() =>
    window.postMessage({ channel: 'fkc-web', v: 1, from: 'bridge', type: 'ready', extVersion: '<img src=x>' }, '*'),
  );
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.__fkcWebStatus?.extVersion)).toBe(version);
});

test('диагностика __fkcWebDiag видит запросы к API без query', async ({ context, mockUrl }) => {
  const page = await context.newPage();
  await page.goto(mockUrl);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __fkcWebDiag: () => string[] }).__fkcWebDiag()))
    .toEqual(expect.arrayContaining([expect.stringMatching(/fetch +GET +api\.music\.yandex\.ru\/account\/about$/)]));
});
