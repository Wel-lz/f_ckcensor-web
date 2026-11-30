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

test('«не найдено» для удалённого трека из базы: карточка в блоке страницы со ссылкой на исполнителя', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl + 'track/' + DELETED_TRACK);

  const card = page.locator('#fkc-web-notfound');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Трек удалён из Яндекс Музыки');
  await expect(card).toContainText('«Отсиди» · Овсянкин');
  const link = card.getByRole('link', { name: 'Открыть: Овсянкин' });
  await expect(link).toHaveAttribute('href', '/artist/' + DELETED_ARTIST.id);

  // карточка — первой в блоке «Ничего не нашлось» (по центру вместе с ним), а не поверх страницы
  expect(
    await page.evaluate(() => {
      const c = document.getElementById('fkc-web-notfound')!;
      return { first: c.parentElement?.firstElementChild === c, nextText: c.nextElementSibling?.textContent };
    }),
  ).toEqual({ first: true, nextText: 'Ничего не нашлось' });

  // перерисовка страницы не плодит копии
  await page.evaluate(() => document.body.appendChild(document.createElement('span')));
  await page.waitForTimeout(800);
  await expect(card).toHaveCount(1);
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

test('блок альбомов исполнителя без своих альбомов (404) читается через clone() и дозапрашивает альбомы базы', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const ARTIST = '777';
  const ALBUM = '2000000001';
  const albumPosts: string[] = [];
  await context.route('https://api.music.yandex.ru/**', async (route) => {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': req.headers()['origin'] ?? '*',
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': '*',
      'content-type': 'application/json',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    if (url.pathname === `/artists/${ARTIST}/blocks/artist-albums`)
      return route.fulfill({ status: 404, headers: cors });
    if (url.pathname === '/albums' && req.method() === 'POST') {
      albumPosts.push(url.searchParams.get('album-ids') ?? '');
      return route.fulfill({
        status: 200,
        headers: cors,
        body: JSON.stringify({
          result: [{ id: Number(ALBUM), title: 'Смирись и расслабься!', artists: [{ id: 453589, name: 'В. С.' }] }],
        }),
      });
    }
    return route.fulfill({ status: 200, headers: cors, body: '{"result":{}}' });
  });
  await seed(serviceWorker, {
    meta: {
      albums: { [ALBUM]: { title: 'Смирись и расслабься!', artists: [{ id: 453589, name: 'В. С.' }] } },
      insertions: { [ARTIST]: { tracks: [], albums: [{ releaseId: ALBUM }] } },
    },
  });
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const res = await page.evaluate(async (url) => {
    const r = await fetch(url, { credentials: 'include', headers: { 'x-yandex-music-without-invocation-info': '1' } });
    const copy = r.clone(); // так читает ответы веб-клиент
    const body = (await copy.json()) as { items?: { data?: { album?: { id?: unknown } } }[] };
    return { status: r.status, cloneUrl: copy.url, ids: (body.items ?? []).map((i) => String(i.data?.album?.id)) };
  }, `https://api.music.yandex.ru/artists/${ARTIST}/blocks/artist-albums`);

  expect(res.status).toBe(200);
  expect(res.cloneUrl).toBe(`https://api.music.yandex.ru/artists/${ARTIST}/blocks/artist-albums`);
  expect(albumPosts).toEqual([ALBUM]);
  expect(res.ids).toEqual([ALBUM]);
});

for (const way of ['metadata', 'artwork'] as const) {
  test(`обложка медиа-виджета (mediaSession, ${way}) идёт через blob: и не вызывает нарушения CSP`, async ({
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

    // как приложение: новые метаданные при смене трека или замена artwork у текущих
    await page.evaluate(
      ([url, way]) => {
        const art = [
          { src: url, sizes: '200x200', type: 'image/png' },
          { src: url, sizes: '400x400', type: 'image/png' },
        ];
        if (way === 'metadata') navigator.mediaSession.metadata = new MediaMetadata({ title: 'Песня', artwork: art });
        else {
          navigator.mediaSession.metadata = new MediaMetadata({ title: 'Песня' });
          navigator.mediaSession.metadata.artwork = art;
        }
      },
      [COVER, way] as const,
    );

    await expect
      .poll(() => page.evaluate(() => navigator.mediaSession.metadata?.artwork.map((a) => a.src.slice(0, 5))))
      .toEqual(['blob:', 'blob:']);
    expect(await page.evaluate(() => navigator.mediaSession.metadata?.artwork.map((a) => a.sizes))).toEqual([
      '200x200',
      '400x400',
    ]);
    expect(hits).toEqual([COVER]);
    // повтор с той же обложкой — blob: сразу, без новой загрузки
    expect(
      await page.evaluate((url) => {
        navigator.mediaSession.metadata = new MediaMetadata({ title: 'Ещё', artwork: [{ src: url }] });
        return navigator.mediaSession.metadata.artwork[0]?.src.slice(0, 5);
      }, COVER),
    ).toBe('blob:');
    expect(hits).toEqual([COVER]);
    expect(await violations()).toEqual([]);
  });
}
