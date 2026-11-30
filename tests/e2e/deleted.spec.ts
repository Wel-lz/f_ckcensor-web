// Этап 4: обложки с GitHub при CSP (ADR-015) и подсказка на «не найдено» (ADR-016).

import type { BrowserContext, Page } from '@playwright/test';
import { DELETED_ARTIST, DELETED_TRACK, TINY_PNG, expect, seed, test, waitReady } from './fixtures';

const COVER = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/covers/2000000001.png';

async function routeCovers(context: BrowserContext): Promise<string[]> {
  const hits: string[] = [];
  await context.route(/^https:\/\/raw\.githubusercontent\.com\//, (route) => {
    hits.push(route.request().url());
    return route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'text/plain; charset=utf-8' },
      body: TINY_PNG,
    });
  });
  return hits;
}

/** Собирает нарушения CSP на странице (их Яндекс отправляет себе в report-uri). */
async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    (window as unknown as { __violations: string[] }).__violations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __violations: string[] }).__violations.push(e.violatedDirective + ' ' + e.blockedURI),
    );
  });
  return () => page.evaluate(() => (window as unknown as { __violations: string[] }).__violations);
}

for (const way of ['src', 'setAttribute', 'srcset'] as const) {
  test(`обложка с GitHub показывается через blob: (${way}) и не вызывает нарушения CSP`, async ({
    context,
    serviceWorker,
    mockUrl,
  }) => {
    const hits = await routeCovers(context);
    await seed(serviceWorker);
    const page = await context.newPage();
    await page.goto(mockUrl);
    await waitReady(page);
    const violations = await watchViolations(page);

    await page.evaluate(
      ([url, way]) => {
        const img = document.createElement('img');
        img.id = 'cover';
        if (way === 'src') img.src = url;
        else if (way === 'setAttribute') img.setAttribute('src', url);
        else img.srcset = url + ' 1x, ' + url + ' 2x';
        document.body.appendChild(img);
      },
      [COVER, way] as const,
    );

    await page.waitForFunction(() => {
      const img = document.getElementById('cover') as HTMLImageElement | null;
      return !!img && img.src.startsWith('blob:') && img.complete && img.naturalWidth === 1;
    });
    expect(await page.locator('#cover').getAttribute('data-fkc-src')).toBe(COVER);
    expect(hits).toEqual([COVER]);
    expect(await violations()).toEqual([]);
  });
}

test('обычные картинки не трогаются', async ({ context, serviceWorker, mockUrl }) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  const src = await page.evaluate(() => {
    const img = document.createElement('img');
    img.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    return img.src;
  });
  expect(src).toBe('data:image/gif;base64,R0lGODlhAQABAAAAACw=');
});

test('«не найдено» для удалённого трека из базы: плашка со ссылкой на исполнителя', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl + 'track/' + DELETED_TRACK);

  const banner = page.locator('#fkc-web-notfound');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('«Отсиди» — Овсянкин');
  await expect(banner.getByRole('link')).toHaveAttribute('href', '/artist/' + DELETED_ARTIST.id);

  // закрыли — не возвращается на этой странице
  await banner.getByRole('button', { name: 'Закрыть' }).click();
  await expect(banner).toHaveCount(0);
  await page.waitForTimeout(800);
  await expect(banner).toHaveCount(0);
});

test('«не найдено» для релиза не из базы и на паузе — без плашки', async ({ context, serviceWorker, mockUrl }) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl + 'track/999999');
  await page.waitForFunction(() => window.__fkcWebStatus?.tracks === 1);
  await page.waitForTimeout(800);
  await expect(page.locator('#fkc-web-notfound')).toHaveCount(0);

  await page.goto(mockUrl + 'album/7/track/' + DELETED_TRACK);
  await expect(page.locator('#fkc-web-notfound')).toBeVisible();
  await serviceWorker.evaluate(() => chrome.storage.local.set({ 'fkc:settings': { enabled: false } }));
  await expect(page.locator('#fkc-web-notfound')).toHaveCount(0);
});

test('контроль: слушатель нарушений CSP ловит картинку с GitHub в обход перехвата (CSS)', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await routeCovers(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  const violations = await watchViolations(page);
  await page.evaluate((url) => {
    const div = document.createElement('div');
    div.style.cssText = `width:10px;height:10px;background-image:url("${url}")`;
    document.body.appendChild(div);
  }, COVER);
  await expect.poll(violations).toEqual([expect.stringMatching(/^img-src https:\/\/raw\.githubusercontent\.com\//)]);
});
