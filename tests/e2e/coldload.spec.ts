// Этап 4: холодная загрузка (ADR-014). Страница обращается к API сразу при старте — раньше, чем мост
// успевает прислать базу из chrome.storage.local. Подмена всё равно должна сработать (page-gate).
// Первый тест на стенде проходит и без page-gate (сеть отвечает позже, чем приходит база), второй — нет:
// renderer решает про блок альбомов в момент вызова fetch.

import type { BrowserContext, Route } from '@playwright/test';
import { START_GATE_MS } from '../../src/shared/config';
import { expect, seed, test } from './fixtures';

const TRACK = '5005';
const ARTIST = '777';
const ALBUM = '2000000001';

interface ColdResult {
  status: number;
  body?: unknown;
  error?: string;
}

function cors(route: Route): Record<string, string> {
  return {
    'access-control-allow-origin': route.request().headers()['origin'] ?? '*',
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': '*',
    'content-type': 'application/json',
  };
}

/** API Яндекса: трек с зацензуренным названием, у исполнителя нет своих альбомов (404). */
async function routeApi(context: BrowserContext): Promise<void> {
  await context.route('https://api.music.yandex.ru/**', (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(route) });
    const path = new URL(req.url()).pathname;
    if (path === `/tracks/${TRACK}`) {
      return route.fulfill({
        status: 200,
        headers: cors(route),
        body: JSON.stringify([{ id: Number(TRACK), title: 'Ф***', artists: [], albums: [] }]),
      });
    }
    if (path === `/artists/${ARTIST}/blocks/artist-albums`) return route.fulfill({ status: 404, headers: cors(route) });
    if (path === '/albums' && req.method() === 'POST') {
      return route.fulfill({
        status: 200,
        headers: cors(route),
        body: JSON.stringify({ result: [{ id: Number(ALBUM), title: 'Альбом из базы', artists: [] }] }),
      });
    }
    return route.fulfill({ status: 200, headers: cors(route), body: '{"result":{}}' });
  });
}

test.beforeEach(async ({ context, serviceWorker }) => {
  await routeApi(context);
  await seed(serviceWorker, {
    meta: {
      tracks: { [TRACK]: { title: 'Фикс' } },
      albums: { [ALBUM]: { title: 'Альбом из базы', artists: [] } },
      insertions: { [ARTIST]: { tracks: [], albums: [{ releaseId: ALBUM }] } },
    },
  });
});

test('ответ API, прочитанный до прихода базы, всё равно исправлен (название трека)', async ({ context, mockUrl }) => {
  const page = await context.newPage();
  await page.goto(mockUrl + '?cold=' + encodeURIComponent(`tracks/${TRACK}`));
  const res = await page.evaluate(() => (window as unknown as { __coldResult: Promise<ColdResult> }).__coldResult);
  expect(res.status).toBe(200);
  expect((res.body as { title: string }[])[0]?.title).toBe('Фикс');
});

test('запрос, отправленный до прихода базы, всё равно перехвачен (блок альбомов исполнителя без своих альбомов)', async ({
  context,
  mockUrl,
}) => {
  const page = await context.newPage();
  await page.goto(mockUrl + '?cold=' + encodeURIComponent(`artists/${ARTIST}/blocks/artist-albums`));
  const res = await page.evaluate(() => (window as unknown as { __coldResult: Promise<ColdResult> }).__coldResult);
  expect(res.status).toBe(200);
  const items = (res.body as { items?: { data?: { album?: { id?: unknown } } }[] }).items ?? [];
  expect(items.map((i) => String(i.data?.album?.id))).toEqual([ALBUM]);
});

test('без базы ранний запрос не ждёт таймаута: мост присылает состояние, и запрос сразу уходит', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await serviceWorker.evaluate(() => chrome.storage.local.clear());
  const page = await context.newPage();
  await page.goto(mockUrl + '?cold=' + encodeURIComponent(`tracks/${TRACK}`));
  const res = await page.evaluate(
    () => (window as unknown as { __coldResult: Promise<ColdResult & { t: number }> }).__coldResult,
  );
  expect((res.body as { title: string }[])[0]?.title).toBe('Ф***');
  expect(res.t).toBeLessThan(START_GATE_MS);
});
