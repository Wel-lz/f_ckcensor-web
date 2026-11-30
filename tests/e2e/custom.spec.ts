// Свои треки базы (id от 600000000000000): карточка трека в вебе — tracks/{id}/full-info (патч 011).

import type { BrowserContext, Page } from '@playwright/test';
import { RAW, expect, seed, test, waitReady } from './fixtures';

const CUSTOM = '600000001000006';
const ALBUM = '2000000001';
const ARTIST = { id: 453589, name: 'Валентин Стрыкало' };
const API = 'https://api.music.yandex.ru/';

async function routeApi(context: BrowserContext): Promise<string[]> {
  const hits: string[] = [];
  await context.route(API + '**', (route) => {
    hits.push(route.request().url().slice(API.length).split('?')[0]!);
    return route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': new URL(route.request().headers()['origin'] ?? 'http://127.0.0.1').origin,
        'access-control-allow-credentials': 'true',
        'content-type': 'application/json',
      },
      body: '{"result":{}}',
    });
  });
  return hits;
}

function getJson(page: Page, path: string, raw: boolean) {
  return page.evaluate(
    async ([url, raw]) => {
      const r = await fetch(url, {
        credentials: 'include',
        headers: raw ? { 'x-yandex-music-without-invocation-info': '1' } : {},
      });
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    },
    [API + path, raw] as const,
  );
}

async function open(context: BrowserContext, serviceWorker: Parameters<typeof seed>[0], mockUrl: string) {
  await seed(serviceWorker, {
    replacements: { [CUSTOM]: { url: RAW + CUSTOM } },
    meta: {
      tracks: { [CUSTOM]: { title: 'Отель Кооператор', artists: [ARTIST], durationMs: 200000 } },
      trackAlbums: { [CUSTOM]: Number(ALBUM) },
      albums: { [ALBUM]: { title: 'Смирись и расслабься!', artists: [ARTIST] } },
    },
  });
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page, true, 2);
  return page;
}

test('карточка своего трека: full-info отвечает renderer по данным базы, Яндекс не спрашивается (патч 011)', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const hits = await routeApi(context);
  const page = await open(context, serviceWorker, mockUrl);

  // так запрашивает веб: id:альбом, без обёртки invocationInfo
  const r = await getJson(page, `tracks/${CUSTOM}:${ALBUM}/full-info`, true);
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({
    track: {
      id: CUSTOM,
      title: 'Отель Кооператор',
      durationMs: 200000,
      artists: [ARTIST],
      albums: [{ id: Number(ALBUM), title: 'Смирись и расслабься!' }],
    },
    similarTracks: [],
    otherVersions: {},
    aliases: [],
    artists: [{ id: String(ARTIST.id), name: ARTIST.name, counts: { tracks: 0 } }],
  });

  // с обёрткой — как остальные ответы апстрима
  const wrapped = await getJson(page, `tracks/${CUSTOM}/full-info`, false);
  expect(wrapped.body).toMatchObject({ invocationInfo: {}, result: { track: { id: CUSTOM } } });

  // прочие tracks/{id}/… своего трека — по-прежнему «не найдено»
  expect((await getJson(page, `tracks/${CUSTOM}/similar`, true)).status).toBe(404);
  expect(hits.filter((h) => h.startsWith('tracks/'))).toEqual([]);
});
