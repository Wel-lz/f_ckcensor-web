// Этап 4: значки подменённых треков в разметке веба (BACKLOG B-002, патч 004-web-routes).

import { expect, seed, test, waitReady } from './fixtures';

const badgeOf = (id: string) => `[data-mock-track="${id}"] > [data-fkc-badge]`;

test('значок стоит у трека из базы и не стоит у остальных (адреса /album/<id>/track/<id>)', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  await expect(page.locator(badgeOf('1001'))).toHaveCount(1);
  await expect(page.locator(badgeOf('2002'))).toHaveCount(0);
  await expect(page.locator(badgeOf('1001') + ' svg')).toHaveAttribute('aria-label', /подменён/);
});

test('пауза убирает значки, включение возвращает — без перезагрузки', async ({ context, serviceWorker, mockUrl }) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  await expect(page.locator(badgeOf('1001'))).toHaveCount(1);

  await serviceWorker.evaluate(() => chrome.storage.local.set({ 'fkc:settings': { enabled: false } }));
  await expect(page.locator(badgeOf('1001'))).toHaveCount(0);

  await serviceWorker.evaluate(() => chrome.storage.local.set({ 'fkc:settings': { enabled: true } }));
  await expect(page.locator(badgeOf('1001'))).toHaveCount(1);
});

test('значок появляется у строки, добавленной позже (SPA-переход, подгрузка списка)', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  await page.evaluate(() => {
    const li = document.createElement('li');
    const div = document.createElement('div');
    div.className = 'Meta_titleContainer__gDuXr';
    div.dataset.mockTrack = 'late';
    const a = document.createElement('a');
    a.setAttribute('data-test-id', 'TRACK_TITLE');
    a.setAttribute('href', '/album/9/track/1001');
    a.textContent = 'Тот же трек в другом альбоме';
    div.appendChild(a);
    li.appendChild(div);
    document.getElementById('tracks')!.appendChild(li);
  });
  await expect(page.locator('[data-mock-track="late"] > [data-fkc-badge]')).toHaveCount(1);
});
