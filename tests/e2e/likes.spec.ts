// Этап 5, ADR-018: лайки треков вне каталога хранит расширение (store/likes.go апстрима) и отдаёт странице.

import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, seed, test, waitReady } from './fixtures';

/** Свой трек базы: такого id у Яндекса нет (isCustomId апстрима). */
const CUSTOM = '600000001000002';
const UID = '42';
const API = 'https://api.music.yandex.ru/';
const YANDEX_LIKE = { id: '1001', albumId: '1', timestamp: '2020-01-01T00:00:00+00:00' };

/** Ответы API: свой uid, «Мне нравится» с одним треком; запоминает, какие запросы дошли до «Яндекса». */
async function routeApi(context: BrowserContext): Promise<string[]> {
  const hits: string[] = [];
  await context.route(API + '**', (route) => {
    const path = route.request().url().slice(API.length).split('?')[0]!;
    hits.push(route.request().method() + ' ' + path);
    let result: unknown = {};
    if (path === 'account/status') result = { account: { uid: Number(UID) } };
    if (path === `users/${UID}/likes/tracks`)
      result = { library: { uid: Number(UID), revision: 5, tracks: [YANDEX_LIKE] } };
    return route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': new URL(route.request().headers()['origin'] ?? 'http://127.0.0.1').origin,
        'access-control-allow-credentials': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ result }),
    });
  });
  return hits;
}

/** POST, как у клиента: form-urlencoded, с cookie. */
function post(page: Page, path: string, form: Record<string, string> = {}) {
  return page.evaluate(
    async ([url, form]) => {
      const r = await fetch(url, { method: 'POST', credentials: 'include', body: new URLSearchParams(form) });
      return { status: r.status, body: (await r.json()) as unknown };
    },
    [API + path, form] as const,
  );
}

const stored = (sw: Worker) =>
  sw.evaluate(async () => (await chrome.storage.local.get('fkc:likes'))['fkc:likes'] as unknown);

const likedIds = (page: Page) =>
  page.evaluate(async (uid) => {
    const r = await fetch('https://api.music.yandex.ru/users/' + uid + '/likes/tracks', { credentials: 'include' });
    const d = (await r.json()) as { result: { library: { tracks: { id: unknown }[] } } };
    return d.result.library.tracks.map((t) => String(t.id));
  }, UID);

test('лайк своего трека: Яндексу не уходит, хранится в расширении и после перезагрузки есть в «Мне нравится»', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const hits = await routeApi(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const r = await post(page, `users/${UID}/likes/tracks/add-multiple`, { 'track-ids': CUSTOM });
  expect(r.status).toBe(200); // клиент не снимет лайк из-за ошибки
  expect(hits.filter((h) => h.includes('/likes/tracks/'))).toEqual([]);

  await expect
    .poll(() => stored(serviceWorker), { timeout: 10_000 })
    .toEqual({
      [UID]: [{ id: CUSTOM, albumId: '', timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}\+00:00$/) }],
    });

  // новая вкладка: лайки приходят до состояния (page-gate отпускает API уже с ними) — без ожидания
  const page2 = await context.newPage();
  await page2.goto(mockUrl);
  await waitReady(page2);
  expect(await page2.evaluate((uid) => window.__fkcLikes?.[uid]?.map((l) => l.id), UID)).toEqual([CUSTOM]);
  expect(await likedIds(page2)).toEqual([CUSTOM, YANDEX_LIKE.id]); // по времени лайка, новые сверху

  // снятие — так снимает клиент: users/{uid}/likes/tracks/{id}/remove
  expect((await post(page2, `users/${UID}/likes/tracks/${CUSTOM}/remove`)).status).toBe(200);
  await expect.poll(() => stored(serviceWorker), { timeout: 10_000 }).toEqual({});
  await expect.poll(() => likedIds(page), { timeout: 10_000 }).toEqual([YANDEX_LIKE.id]); // и в первой вкладке
  expect(hits.filter((h) => h.includes('/likes/tracks/'))).toEqual([]);
});

test('лайк обычного трека уходит Яндексу как есть и расширением не хранится', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const hits = await routeApi(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  await post(page, `users/${UID}/likes/tracks/add-multiple`, { 'track-ids': '1001:1' });
  expect(hits).toContain(`POST users/${UID}/likes/tracks/add-multiple`);
  await page.waitForTimeout(2500); // интервал __fkcTake
  expect(await stored(serviceWorker)).toBeUndefined();
});
