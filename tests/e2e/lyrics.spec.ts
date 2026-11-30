// Этап 4: текст песни из базы (патч 006). Клиент спрашивает tracks/<id>/lyrics?format=TEXT|LRC, получает
// downloadUrl и скачивает текст по нему. CSP веба (и mock) пускает в connect-src blob:, но не data:.

import type { Page } from '@playwright/test';
import { TRACK_IN_BASE, expect, seed, test, waitReady } from './fixtures';

const LRC_URL = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/lyrics/1001.lrc?v=1';
const LRC = ['[ar: Исполнитель]', '[00:01.00]Первая строка без звёздочек', '[00:05.50]Вторая строка', ''].join('\n');

interface LyricsResult {
  status: number;
  downloadUrl: string;
  major: string;
  text: string | null;
  error: string | null;
  violations: string[];
}

/** Делает то же, что клиент: запрос к API (ответ читается через clone()), затем скачивание по downloadUrl. */
function askLyrics(page: Page, format: 'TEXT' | 'LRC'): Promise<LyricsResult> {
  return page.evaluate(
    async ([id, format]) => {
      const violations: string[] = [];
      document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective));
      const r = await fetch(`https://api.music.yandex.ru/tracks/${id}/lyrics?format=${format}&timeStamp=1&sign=x`, {
        credentials: 'include',
        headers: { 'x-yandex-music-without-invocation-info': '1' },
      });
      const body = (await r.clone().json()) as { downloadUrl: string; major?: { name?: string } };
      let text: string | null = null;
      let error: string | null = null;
      try {
        text = await (await fetch(body.downloadUrl)).text();
      } catch (e) {
        error = String(e);
      }
      await new Promise((ok) => setTimeout(ok, 100)); // событие о нарушении CSP приходит асинхронно
      return {
        status: r.status,
        downloadUrl: body.downloadUrl,
        major: body.major?.name ?? '',
        text,
        error,
        violations,
      };
    },
    [TRACK_IN_BASE, format] as const,
  );
}

test.beforeEach(async ({ context, serviceWorker }) => {
  await context.route(LRC_URL, (route) =>
    route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'text/plain; charset=utf-8' },
      body: LRC,
    }),
  );
  await seed(serviceWorker, {
    meta: { tracks: { [TRACK_IN_BASE]: { __fckCensor: { lyrics: LRC_URL.slice('https://'.length) } } } },
  });
});

test('текст из базы скачивается по blob: без нарушений CSP (TEXT — без отметок времени)', async ({
  context,
  mockUrl,
}) => {
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const res = await askLyrics(page, 'TEXT');
  expect(res.status).toBe(200);
  expect(res.downloadUrl).toMatch(/^blob:/);
  expect(res.major).toBe('F_ckCensor');
  expect(res.error).toBeNull();
  expect(res.text).toBe('Первая строка без звёздочек\nВторая строка');
  expect(res.violations).toEqual([]);
});

test('синхронный текст (LRC) отдаётся как есть; повторный запрос — тот же адрес', async ({ context, mockUrl }) => {
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  const first = await askLyrics(page, 'LRC');
  expect(first.text).toBe(LRC);
  expect(first.violations).toEqual([]);
  const second = await askLyrics(page, 'LRC');
  expect(second.downloadUrl).toBe(first.downloadUrl);
  expect(second.text).toBe(LRC);
});

test('контроль: адрес data: под CSP страницы скачать нельзя (поэтому патч 006)', async ({ context, mockUrl }) => {
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);
  const res = await page.evaluate(async () => {
    try {
      await fetch('data:text/plain;charset=utf-8,x');
      return 'ok';
    } catch {
      return 'blocked';
    }
  });
  expect(res).toBe('blocked');
});
