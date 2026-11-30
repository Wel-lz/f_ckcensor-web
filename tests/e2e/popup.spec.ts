// Этап 5: popup и иконка по состоянию (ADR-017).

import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, seed, test } from './fixtures';

const HISTORY = [
  { trackId: '27737513', title: 'Роди мне 1000 детей!', artist: 'Порнофильмы', local: false, at: 0 },
  { trackId: '35006175', title: 'Kimono', artist: 'DOPECLVB, JEEMBO', local: true, at: 0 },
];

async function openPopup(context: BrowserContext, sw: Worker): Promise<Page> {
  const id = new URL(sw.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/popup/popup.html`);
  return page;
}

const title = (sw: Worker) => sw.evaluate(() => chrome.action.getTitle({}));

test('работает: зелёное состояние, цифры базы и последние замены', async ({ context, serviceWorker }) => {
  await seed(serviceWorker);
  await serviceWorker.evaluate(
    (h) => chrome.storage.local.set({ 'fkc:history': h.map((e, i) => ({ ...e, at: Date.now() - i * 3 * 60_000 })) }),
    HISTORY,
  );
  const page = await openPopup(context, serviceWorker);

  await expect(page.locator('body')).toHaveAttribute('data-state', 'on');
  await expect(page.locator('#state-title')).toHaveText('Подмена работает');
  await expect(page.locator('#logo')).toHaveAttribute('src', '../icons/on-32.png');
  await expect(page.locator('#count')).toHaveText('1');
  // история свёрнута по умолчанию
  await expect(page.locator('#recent')).not.toHaveAttribute('open', '');
  await expect(page.locator('#history-count')).toHaveText('· 2');
  await expect(page.locator('#history .track').first()).toBeHidden();
  await page.locator('#recent summary').click();
  await expect(page.locator('#history .track')).toHaveCount(2);
  await expect(page.locator('#history .track').first()).toBeVisible();
  await expect(page.locator('#history .track').first()).toContainText('Роди мне 1000 детей!');
  await expect(page.locator('#history .track').nth(1)).toContainText('свой файл');
  await expect(page.locator('#history .track').nth(1)).toContainText('3 мин');
  await expect.poll(() => title(serviceWorker)).toBe('F_ckCensor Web — подмена работает');
});

test('пауза из popup: серое состояние, иконка и подсказка у иконки меняются', async ({ context, serviceWorker }) => {
  await seed(serviceWorker);
  const page = await openPopup(context, serviceWorker);
  await expect(page.locator('body')).toHaveAttribute('data-state', 'on');

  await page.locator('.switch').click();
  await expect(page.locator('body')).toHaveAttribute('data-state', 'off');
  await expect(page.locator('#state-title')).toHaveText('На паузе');
  expect(await serviceWorker.evaluate(() => chrome.storage.local.get('fkc:settings'))).toEqual({
    'fkc:settings': { enabled: false },
  });
  await expect.poll(() => title(serviceWorker)).toBe('F_ckCensor Web — на паузе');
});

test('GitHub недоступен: янтарное состояние; история пуста — подсказка, очистка скрыта', async ({
  context,
  serviceWorker,
}) => {
  await seed(serviceWorker, { reachable: false });
  const page = await openPopup(context, serviceWorker);
  await expect(page.locator('body')).toHaveAttribute('data-state', 'warn');
  await expect(page.locator('#state-title')).toHaveText('GitHub недоступен');
  await page.locator('#recent summary').click();
  await expect(page.locator('#history-empty')).toBeVisible();
  await expect(page.locator('#clear')).toBeHidden();
  await expect(page.locator('#history-head')).toBeHidden();
  // подсказка не наезжает на заголовок: она ниже него
  const [head, empty] = await Promise.all([
    page.locator('#recent summary').boundingBox(),
    page.locator('#history-empty').boundingBox(),
  ]);
  expect(empty!.y).toBeGreaterThanOrEqual(head!.y + head!.height - 1);
  await expect.poll(() => title(serviceWorker)).toBe('F_ckCensor Web — github недоступен');
});

test('«очистить» стирает только историю', async ({ context, serviceWorker }) => {
  await seed(serviceWorker);
  await serviceWorker.evaluate((h) => chrome.storage.local.set({ 'fkc:history': h }), HISTORY);
  const page = await openPopup(context, serviceWorker);
  await page.locator('#recent summary').click();
  await expect(page.locator('#history .track')).toHaveCount(2);
  await page.locator('#clear').click();
  await expect(page.locator('#history .track')).toHaveCount(0);
  const left = await serviceWorker.evaluate(() => chrome.storage.local.get(['fkc:history', 'fkc:list']));
  expect(left['fkc:history']).toEqual([]);
  expect(left['fkc:list']).toBeTruthy();
});

test('длинное название прокручивается бегущей строкой, короткое — нет', async ({ context, serviceWorker }) => {
  await seed(serviceWorker);
  await serviceWorker.evaluate(() =>
    chrome.storage.local.set({
      'fkc:history': [
        {
          trackId: '1',
          title: 'Очень длинное название трека, которое точно не поместится в строку popup',
          artist: 'А',
          local: false,
          at: Date.now(),
        },
        { trackId: '2', title: 'Коротко', artist: 'Б', local: false, at: Date.now() },
      ],
    }),
  );
  const page = await openPopup(context, serviceWorker);
  await page.locator('#recent summary').click();
  const titles = page.locator('#history .title .marquee');
  await expect(titles.nth(0)).toHaveClass(/\brun\b/);
  await expect(titles.nth(1)).not.toHaveClass(/\brun\b/);
  // полное название — в подсказке строки
  await expect(page.locator('#history .track').first()).toHaveAttribute('title', /Очень длинное название трека/);
});
