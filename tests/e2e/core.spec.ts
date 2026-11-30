// Этап 3: подмена звука на mock-стенде (IDEA.md 10.3) — перехват getFileInfo, blob-мост
// при строгой CSP, пауза без перезагрузки, reachable, опрос __fkcTake.

import type { BrowserContext, Page } from '@playwright/test';
import {
  FAKE_MP3,
  RAW,
  TRACK_IN_BASE,
  TRACK_NOT_IN_BASE,
  expect,
  seed,
  test,
  waitReady,
  type DownloadInfo,
  type MockWindow,
} from './fixtures';

async function routeGithub(context: BrowserContext, status = 200): Promise<string[]> {
  const hits: string[] = [];
  await context.route(/^https:\/\/raw\.githubusercontent\.com\//, (route) => {
    hits.push(route.request().url());
    return route.fulfill({
      status,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' },
      body: status === 200 ? FAKE_MP3 : 'nope',
    });
  });
  await context.route('https://api.music.yandex.ru/**', (route) =>
    route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': new URL(route.request().headers()['origin'] ?? 'http://127.0.0.1').origin,
        'access-control-allow-credentials': 'true',
        'content-type': 'application/json',
      },
      body: '{"result":{}}',
    }),
  );
  return hits;
}

/** getFileInfo через ресурс приложения + проверка, что адрес реально играбелен из страницы. */
function fileInfo(page: Page, trackId: string) {
  return page.evaluate(async (trackId) => {
    const w = window as unknown as MockWindow;
    const res = await new w.__mockApp.Resource().getFileInfo({ trackId, quality: 'nq' });
    const di: DownloadInfo = res.downloadInfo;
    let bytes = -1;
    if (di.urls[0]!.startsWith('blob:')) bytes = (await (await fetch(di.urls[0]!)).arrayBuffer()).byteLength;
    return { transport: di.transport, codec: di.codec, hasKey: 'key' in di, url: di.urls[0]!, bytes };
  }, trackId);
}

test('трек из базы играет заменой через blob: при CSP, закрывающей GitHub', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const hits = await routeGithub(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const r = await fileInfo(page, TRACK_IN_BASE);
  expect(r.transport).toBe('raw');
  expect(r.hasKey).toBe(false);
  expect(r.codec).toBe('mp3');
  expect(r.url).toMatch(/^blob:http:\/\/127\.0\.0\.1:\d+\//);
  expect(r.bytes).toBe(FAKE_MP3.length);
  expect(hits).toEqual([RAW + TRACK_IN_BASE]);

  // повтор берёт blob: из кэша — без второго скачивания
  const again = await fileInfo(page, TRACK_IN_BASE);
  expect(again.url).toBe(r.url);
  expect(hits).toHaveLength(1);
});

test('трек не из базы — оригинал Яндекса без изменений', async ({ context, serviceWorker, mockUrl }) => {
  await routeGithub(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const r = await fileInfo(page, TRACK_NOT_IN_BASE);
  expect(r).toMatchObject({ transport: 'encraw', hasKey: true, url: expect.stringContaining('strm.example.invalid') });
});

test('пауза из popup действует сразу, без перезагрузки страницы', async ({ context, serviceWorker, mockUrl }) => {
  await routeGithub(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  expect((await fileInfo(page, TRACK_IN_BASE)).transport).toBe('raw');

  await serviceWorker.evaluate(() => chrome.storage.local.set({ 'fkc:settings': { enabled: false } }));
  await page.waitForFunction(() => window.__fkcWebStatus?.enabled === false);
  expect((await fileInfo(page, TRACK_IN_BASE)).transport).toBe('encraw');

  await serviceWorker.evaluate(() => chrome.storage.local.set({ 'fkc:settings': { enabled: true } }));
  await page.waitForFunction(() => window.__fkcWebStatus?.active === true);
  expect((await fileInfo(page, TRACK_IN_BASE)).transport).toBe('raw');
});

test('пакетная предзагрузка (getFileInfoBatch) тоже получает blob:', async ({ context, serviceWorker, mockUrl }) => {
  await routeGithub(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const list = await page.evaluate(async (ids) => {
    const w = window as unknown as MockWindow;
    const res = await new w.__mockApp.Resource().getFileInfoBatch({ trackIds: ids });
    return res.downloadInfos.map((d) => ({ id: d.trackId, transport: d.transport, url: d.urls[0]! }));
  }, [TRACK_IN_BASE, TRACK_NOT_IN_BASE].join(','));
  expect(list).toEqual([
    { id: TRACK_IN_BASE, transport: 'raw', url: expect.stringMatching(/^blob:/) },
    { id: TRACK_NOT_IN_BASE, transport: 'encraw', url: expect.stringContaining('strm.example.invalid') },
  ]);
});

test('GitHub недоступен: играет оригинал, reachable=false, подмена приостановлена', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await routeGithub(context, 404);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const r = await fileInfo(page, TRACK_IN_BASE);
  expect(r.transport).toBe('encraw'); // не тишина, а оригинал
  await page.waitForFunction(() => window.__fkcWebStatus?.active === false);
  const st = await serviceWorker.evaluate(async () => (await chrome.storage.local.get('fkc:status'))['fkc:status']);
  expect(st).toMatchObject({ reachable: false });
});

test('fetch к GitHub из страницы (тексты, обложки) идёт через мост, несмотря на CSP', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await routeGithub(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const n = await page.evaluate(async (url) => (await (await fetch(url)).arrayBuffer()).byteLength, RAW + 'any');
  expect(n).toBe(FAKE_MP3.length);
});

test('__fkcTake опрашивается: замена попадает в историю SW с адресом GitHub, а не blob:', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await routeGithub(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  await fileInfo(page, TRACK_IN_BASE);

  await expect
    .poll(
      () =>
        serviceWorker.evaluate(
          async () =>
            (await chrome.storage.local.get('fkc:history'))['fkc:history'] as { trackId: string }[] | undefined,
        ),
      { timeout: 10_000 },
    )
    .toEqual([expect.objectContaining({ trackId: TRACK_IN_BASE, local: false })]);
});

test('в истории — название и исполнители, каким трек пришёл от Яндекса, если в базе их нет (патч 010)', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await routeGithub(context);
  // маршрут, добавленный позже, проверяется раньше: этот ответ — только для tracks
  await context.route('https://api.music.yandex.ru/tracks**', (route) =>
    route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': new URL(route.request().headers()['origin'] ?? 'http://127.0.0.1').origin,
        'access-control-allow-credentials': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify([
        {
          id: Number(TRACK_IN_BASE),
          title: 'Песня',
          durationMs: 180000,
          albums: [{ id: 7, title: 'Альбом' }],
          artists: [
            { id: 1, name: 'Первый' },
            { id: 2, name: 'Второй' },
          ],
        },
      ]),
    }),
  );
  await seed(serviceWorker); // в метаданных базы у TRACK_IN_BASE названия нет
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  // приложение получило трек (список, альбом…) и прочитало ответ — renderer его запомнил
  await page.evaluate(async (id) => {
    const r = await fetch('https://api.music.yandex.ru/tracks?track-ids=' + id, {
      credentials: 'include',
      headers: { 'x-yandex-music-without-invocation-info': '1' },
    });
    await r.clone().json();
  }, TRACK_IN_BASE);
  await fileInfo(page, TRACK_IN_BASE);

  await expect
    .poll(
      () =>
        serviceWorker.evaluate(
          async () => (await chrome.storage.local.get('fkc:history'))['fkc:history'] as unknown[] | undefined,
        ),
      { timeout: 10_000 },
    )
    .toEqual([expect.objectContaining({ trackId: TRACK_IN_BASE, title: 'Песня', artist: 'Первый, Второй' })]);
});
