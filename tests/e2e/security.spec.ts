// Тесты безопасности (IDEA.md 10.5, ADR-008) на mock-стенде.

import { FAKE_MP3, RAW, TRACK_IN_BASE, expect, seed, test, waitReady, type MockWindow } from './fixtures';

const FAKE_YA_COOKIE = 'FAKE-YANDEX-SESSION-7f3a';
const FAKE_GH_COOKIE = 'FAKE-GITHUB-COOKIE-91bc';
const API_HOST = 'api.music.yandex.ru';

test('контроль стенда: CSP mock-страницы действительно не пускает GitHub напрямую', async ({ context, mockUrl }) => {
  const page = await context.newPage();
  await page.goto(mockUrl);
  const blocked = await page.evaluate(
    (url) =>
      new Promise<string>((resolve) => {
        document.addEventListener('securitypolicyviolation', (e) => resolve(e.violatedDirective), { once: true });
        const xhr = new XMLHttpRequest(); // XHR не проходит через нашу обёртку fetch
        xhr.open('GET', url);
        xhr.send();
        setTimeout(() => resolve('no-violation'), 3000);
      }),
    RAW + 'x',
  );
  expect(blocked).toBe('connect-src');
});

test('сессия Яндекса не уходит никуда, кроме api.music.yandex.ru', async ({ context, serviceWorker, mockUrl }) => {
  await context.addCookies([
    { name: 'Session_id', value: FAKE_YA_COOKIE, domain: '.yandex.ru', path: '/', secure: true, sameSite: 'None' },
    {
      name: 'gh',
      value: FAKE_GH_COOKIE,
      domain: 'raw.githubusercontent.com',
      path: '/',
      secure: true,
      sameSite: 'None',
    },
  ]);

  const seen: { url: string; headers: Record<string, string> }[] = [];
  await context.route(/^https:\/\//, async (route) => {
    const req = route.request();
    seen.push({ url: req.url(), headers: await req.allHeaders() });
    const host = new URL(req.url()).hostname;
    if (host === 'raw.githubusercontent.com') {
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: FAKE_MP3 });
    }
    if (host === API_HOST) {
      return route.fulfill({
        status: 200,
        headers: {
          'access-control-allow-origin': req.headers()['origin'] ?? '*',
          'access-control-allow-credentials': 'true',
          'access-control-allow-headers': '*',
          'content-type': 'application/json',
        },
        body: '{"result":{}}',
      });
    }
    return route.abort('blockedbyclient');
  });

  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  // запрос приложения к API уже ушёл из mock-app.js; запускаем замену и fetch к GitHub
  await page.evaluate(async (url) => {
    const w = window as unknown as MockWindow;
    await new w.__mockApp.Resource().getFileInfo({ trackId: '1001' });
    await (await fetch(url)).arrayBuffer();
  }, RAW + 'lyrics/1.lrc');

  const toApi = seen.filter((s) => new URL(s.url).hostname === API_HOST);
  const elsewhere = seen.filter((s) => new URL(s.url).hostname !== API_HOST);
  // стенд реально отправил сессию в API — значит, тест способен заметить её где-то ещё
  expect(toApi.some((s) => (s.headers['cookie'] ?? '').includes(FAKE_YA_COOKIE))).toBe(true);
  expect(toApi.some((s) => s.headers['x-yandex-music-client'] === 'FAKE-CLIENT/1.0')).toBe(true);
  expect(elsewhere.map((s) => s.url)).toEqual(expect.arrayContaining([RAW + TRACK_IN_BASE, RAW + 'lyrics/1.lrc']));

  for (const s of elsewhere) {
    const names = Object.keys(s.headers).map((h) => h.toLowerCase());
    expect(
      names.filter((h) => h.startsWith('x-yandex-music-')),
      s.url,
    ).toEqual([]);
    expect(JSON.stringify(s.headers), s.url).not.toContain(FAKE_YA_COOKIE);
    // мост качает с credentials: 'omit' — даже свои cookie GitHub не уходят
    expect(JSON.stringify(s.headers), s.url).not.toContain(FAKE_GH_COOKIE);
    // и без реферера страницы
    expect(s.headers['referer'], s.url).toBeUndefined();
  }
});

test('мост не скачивает ничего, кроме raw.githubusercontent.com', async ({ context, serviceWorker, mockUrl }) => {
  const requested: string[] = [];
  await context.route(/^https:\/\//, (route) => {
    requested.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  // страница пытается использовать мост как прокси на чужой хост
  await page.evaluate(() => {
    for (const url of [
      'https://evil.example/x',
      'https://raw.githubusercontent.com.evil.example/x',
      'http://raw.githubusercontent.com/x',
    ]) {
      window.postMessage({ channel: 'fkc-web', v: 1, from: 'page', type: 'fetch', id: 7, url, kind: 'data' }, '*');
    }
  });
  await page.waitForTimeout(500);
  expect(requested.filter((u) => !u.startsWith('https://api.music.yandex.ru/'))).toEqual([]);
});

test('запросы страницы к очередям жалоб (*.supabase.co) отклоняются до сети (ADR-008, патч 007)', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const hits: string[] = [];
  await context.route(/supabase\.co/, (route) => {
    hits.push(route.request().url());
    return route.fulfill({ status: 201, body: '' });
  });
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  const res = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.blockedURI));
    const out: string[] = [];
    for (const url of [
      'https://pzomqvgckpgkshxhpite.supabase.co/rest/v1/reported_tracks',
      'https://mrqlfhiqjinueibsxnof.supabase.co/rest/v1/reports',
    ]) {
      try {
        await fetch(url, { method: 'POST', body: '{"track_id":1}' });
        out.push('sent');
      } catch (e) {
        out.push(String(e));
      }
    }
    await new Promise((ok) => setTimeout(ok, 100));
    return { out, violations };
  });
  // отклонил page-shim, а не CSP стенда: нарушения CSP нет, сообщение наше
  expect(res.out).toEqual([expect.stringContaining('ADR-008'), expect.stringContaining('ADR-008')]);
  expect(res.violations).toEqual([]);
  expect(hits).toEqual([]);
});
