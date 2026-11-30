// Этап 6: плейлист со звёздочкой («Собрать без цензуры», ADR-019). Код — апстрима; здесь проверяем веб-часть:
// кнопка в шапке «Мне нравится» по адресу /playlists/lk.… (снято владельцем 2026-11-30), до нажатия «Собрать»
// аккаунт не меняется, файл замены скачивается через мост (CSP), загрузка уходит на хост Яндекса, порядок треков
// как в источнике, «Открыть плейлист» ведёт по веб-адресу /playlists/<uuid> (патч 012).

import type { BrowserContext, Page } from '@playwright/test';
import { FAKE_MP3, RAW, TRACK_IN_BASE, TRACK_NOT_IN_BASE, expect, seed, test, waitReady } from './fixtures';

const UID = '42';
const API = 'https://api.music.yandex.ru/';
const UPLOAD = 'https://upload.mock.yandex.net/upload-target';
const KIND = 1005;
const PL_UUID = 'pl-uuid-1';
const UGC_ID = '777';

interface Seen {
  api: string[];
  github: { url: string; cookie: boolean }[];
  upload: Buffer[];
  ugcChange: unknown[];
  diffs: unknown[];
  /** id треков плейлиста (*) на стороне «Яндекса» сейчас. */
  playlist: () => string[];
}

interface Diff {
  op: 'insert' | 'delete';
  at?: number;
  from?: number;
  to?: number;
  tracks: { id: string }[];
}

const cors = (origin: string | undefined) => ({
  'access-control-allow-origin': new URL(origin ?? 'http://127.0.0.1').origin,
  'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET, POST',
});

/** Через сколько «Яндекс» обрабатывает загруженный файл (мс). */
const PROCESSING_MS = 1500;

/**
 * «Яндекс»: свой uid, «Мне нравится» — обычный трек и трек базы, пустой список плейлистов. Загрузка — как
 * наблюдал владелец (smoke 6.5): обработанную Яндекс сам кладёт в начало плейлиста, а вставка ещё не
 * обработанной пропадает.
 */
async function routeAll(context: BrowserContext): Promise<Seen> {
  const plTracks: { id: number }[] = [];
  const seen: Seen = {
    api: [],
    github: [],
    upload: [],
    ugcChange: [],
    diffs: [],
    playlist: () => (tick(), plTracks.map((t) => String(t.id))),
  };
  let processedAt = 0;
  let processed = false;
  const tick = () => {
    if (processedAt && !processed && Date.now() >= processedAt) {
      processed = true;
      plTracks.unshift({ id: Number(UGC_ID) });
    }
  };
  await context.route(/^https:\/\/raw\.githubusercontent\.com\//, (route) => {
    seen.github.push({ url: route.request().url(), cookie: 'cookie' in route.request().headers() });
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*', 'content-type': 'audio/mpeg' },
      body: FAKE_MP3,
    });
  });
  await context.route(UPLOAD, (route) => {
    const h = cors(route.request().headers()['origin']);
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    seen.upload.push(route.request().postDataBuffer() ?? Buffer.alloc(0));
    processedAt = Date.now() + PROCESSING_MS;
    return route.fulfill({ status: 200, headers: h, body: 'ok' });
  });
  await context.route(API + '**', (route) => {
    const req = route.request();
    const h = cors(req.headers()['origin']);
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const path = req.url().slice(API.length).split('?')[0]!;
    seen.api.push(req.method() + ' ' + path);
    let result: unknown = {};
    if (path === 'account/status') result = { account: { uid: Number(UID) } };
    else if (path === `users/${UID}/playlists/3`) {
      result = {
        kind: 3,
        revision: 9,
        tracks: [
          { id: Number(TRACK_NOT_IN_BASE), albumId: 2, track: { id: TRACK_NOT_IN_BASE, title: 'Обычный' } },
          {
            id: Number(TRACK_IN_BASE),
            albumId: 1,
            track: { id: TRACK_IN_BASE, title: 'Без цензуры', artists: [{ name: 'Исполнитель' }], albums: [{ id: 1 }] },
          },
        ],
      };
    } else if (path === `users/${UID}/playlists/list`) result = [];
    else if (path === `users/${UID}/playlists/create`) {
      result = { kind: KIND, title: 'Мне нравится (*)', playlistUuid: PL_UUID, revision: 1, tracks: [] };
    } else if (path === 'loader/upload-url') result = { 'post-target': UPLOAD, 'ugc-track-id': UGC_ID };
    else if (path === `ugc/tracks/${UGC_ID}/change`) seen.ugcChange.push(req.postDataJSON());
    else if (path === `users/${UID}/playlists/${KIND}`) {
      tick();
      result = { kind: KIND, revision: 1, tracks: plTracks };
    } else if (path === `users/${UID}/playlists/${KIND}/change-relative`) {
      const diff = JSON.parse(new URLSearchParams(req.postData() ?? '').get('diff') ?? '[]') as Diff[];
      seen.diffs.push(diff);
      tick();
      for (const d of diff) {
        if (d.op === 'delete') plTracks.splice(d.from!, d.to! - d.from!);
        else {
          const ok = d.tracks.filter((t) => processed || t.id !== UGC_ID); // необработанная пропадает
          plTracks.splice(d.at!, 0, ...ok.map((t) => ({ id: Number(t.id) })));
        }
      }
      result = { kind: KIND, revision: 2, tracks: plTracks };
    }
    return route.fulfill({
      status: 200,
      headers: { ...h, 'content-type': 'application/json' },
      body: JSON.stringify({ result }),
    });
  });
  return seen;
}

/** Страница «Мне нравится», как в вебе: адрес /playlists/lk.…, в шапке кнопка «⋯»; роутер Next.js. */
async function openLikesPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    history.pushState(null, '', '/playlists/lk.0a1b2c3d-test');
    (window as unknown as { next: unknown }).next = {
      router: { push: (url: string) => history.pushState(null, '', url) },
    };
    const controls = document.createElement('div');
    controls.id = 'header-controls';
    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    btn.setAttribute('data-test-id', 'PLAYLIST_HEADER_CONTEXT_MENU_BUTTON');
    btn.setAttribute('aria-label', 'Ещё');
    btn.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
    wrap.appendChild(btn);
    controls.appendChild(wrap);
    document.body.appendChild(controls);
  });
}

const mutating = (seen: Seen) =>
  seen.api.filter((x) => x.startsWith('POST') || x.includes('/playlists/') || x.startsWith('GET loader'));

test('«Собрать без цензуры» в «Мне нравится»: только по клику, замена — своей загрузкой, порядок как в лайках', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const seen = await routeAll(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  await page.waitForFunction(() => performance.now() > 700); // наблюдатель renderer уже стоит
  await openLikesPage(page);

  // звёздочка рядом с «⋯» — копия соседней кнопки, без её data-test-id
  const star = page.locator('#header-controls [data-fkc-ugc-btn] button');
  await expect(star).toHaveAttribute('aria-label', 'Собрать без цензуры');
  await expect(star).not.toHaveAttribute('data-test-id', /./);

  await star.click();
  await expect(page.locator('.fkc-overlay')).toContainText('Мне нравится (*)');
  expect(mutating(seen)).toEqual([]); // диалог открыт — в аккаунте ничего не изменилось
  expect(seen.github).toEqual([]);

  await page.getByRole('button', { name: 'Собрать', exact: true }).click();
  await expect(page.locator('.fkc-overlay')).toContainText('Готово: 2 треков, без цензуры — 1 (загружено сейчас 1)', {
    timeout: 15_000,
  });

  // файл замены — с GitHub через мост, без cookie; на хост загрузки Яндекса ушли именно его байты
  expect(seen.github).toEqual([{ url: RAW + TRACK_IN_BASE, cookie: false }]);
  expect(seen.upload).toHaveLength(1);
  expect(seen.upload[0]!.includes(FAKE_MP3)).toBe(true);
  expect(seen.ugcChange).toEqual([{ title: 'Без цензуры', artist: 'Исполнитель' }]);
  expect(seen.api).toContain(`POST users/${UID}/playlists/create`);
  // заменённый трек — своей загрузкой, обычный — как есть, порядок — как в «Мне нравится». Загрузку дождались
  // (патч 015), иначе её вставка пропала бы, а сама она позже встала бы в начало
  expect(seen.playlist()).toEqual([TRACK_NOT_IN_BASE, UGC_ID]);
  await page.waitForTimeout(PROCESSING_MS);
  expect(seen.playlist()).toEqual([TRACK_NOT_IN_BASE, UGC_ID]);

  await page.getByRole('button', { name: 'Открыть плейлист' }).click();
  await expect.poll(() => page.evaluate(() => location.pathname)).toBe('/playlists/' + PL_UUID);
});

test('звёздочки нет вне «Мне нравится» и альбома', async ({ context, serviceWorker, mockUrl }) => {
  await routeAll(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  await page.waitForFunction(() => performance.now() > 700);
  await openLikesPage(page);
  await expect(page.locator('[data-fkc-ugc-btn]')).toHaveCount(1);

  // чужой плейлист (не lk.…): кнопка убирается при следующем изменении страницы
  await page.evaluate(() => {
    history.pushState(null, '', '/playlists/0a1b2c3d-other');
    document.body.appendChild(document.createElement('div'));
  });
  await expect(page.locator('[data-fkc-ugc-btn]')).toHaveCount(0);
});

test('подмена не работает (GitHub недоступен) — «Собрать» отказывает и аккаунт не трогает (патч 013)', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const seen = await routeAll(context);
  await seed(serviceWorker, { reachable: false });
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page, false);
  await page.waitForFunction(() => performance.now() > 700);
  await openLikesPage(page);

  await page.locator('[data-fkc-ugc-btn] button').click();
  await page.getByRole('button', { name: 'Собрать', exact: true }).click();
  await expect(page.locator('.fkc-overlay')).toContainText('Не получилось: подмена сейчас не работает');
  expect(mutating(seen)).toEqual([]);
  expect(seen.github).toEqual([]);
  expect(seen.upload).toEqual([]);
});

test('на паузе звёздочки нет; после включения появляется без перезагрузки (патч 014)', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await routeAll(context);
  await seed(serviceWorker, { enabled: false });
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page, false);
  await page.waitForFunction(() => performance.now() > 700);
  await openLikesPage(page);
  await page.waitForTimeout(1000);
  await expect(page.locator('[data-fkc-ugc-btn]')).toHaveCount(0);

  await serviceWorker.evaluate(() => chrome.storage.local.set({ 'fkc:settings': { enabled: true } }));
  await expect(page.locator('#header-controls [data-fkc-ugc-btn]')).toHaveCount(1);
});
