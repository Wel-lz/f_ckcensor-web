// Этап 4: «Подменить трек» в меню «⋯» карточки трека (патч 008). Разметка снята владельцем 2026-11-30:
// у меню нет data-test-id, его открывает кнопка TRACK_HEADER_CONTEXT_MENU_BUTTON (aria-labelledby), рядом —
// ссылки на похожие треки. Трек — из пропа track компонента карточки (React fiber над кнопкой, на глубине
// ~11), иначе из адреса страницы /album/<id>/track/<id>. Карточка бывает и окном поверх /search?…

import type { BrowserContext, Page } from '@playwright/test';
import { TRACK_IN_BASE, expect, seed, test } from './fixtures';

const SIMILAR = '151686849';

/**
 * Строит карточку трека с открытым меню «⋯» (как в вебе) и ещё одно меню, открытое другой кнопкой.
 * fiberTrackId — имитация React: у кнопки цепочка fiber, где выше лежит компонент с пропом track.
 */
async function openCardMenu(page: Page, fiberTrackId?: string): Promise<void> {
  // renderer ставит MutationObserver, когда появится body (повтор раз в 200 мс от document_start);
  // в вебе меню открывают гораздо позже, а стенд строит его сразу — ждём запуска наблюдателя
  await page.waitForFunction(() => performance.now() > 700);
  await page.evaluate(
    ([similar, fiberTrackId]) => {
      const mk = (tag: string, attrs: Record<string, string>, text?: string): HTMLElement => {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        if (text) e.textContent = text;
        return e;
      };
      const modal = mk('div', { role: 'dialog', class: 'TrackModal_root__x' });
      const btn = mk('button', { id: 'r1', 'data-test-id': 'TRACK_HEADER_CONTEXT_MENU_BUTTON' }, '⋯');
      if (fiberTrackId) {
        let f: { memoizedProps: Record<string, unknown>; return: unknown } | null = {
          memoizedProps: { track: { id: fiberTrackId, title: 'Kimono' } },
          return: null,
        };
        for (let i = 0; i < 10; i++) f = { memoizedProps: { 'data-test-id': 'x' }, return: f };
        (btn as unknown as Record<string, unknown>)['__reactFiber$test'] = f;
      }
      modal.appendChild(btn);
      modal.appendChild(mk('a', { href: '/album/42210571/track/' + similar }, 'Похожий трек'));
      modal.appendChild(mk('button', { id: 'r2', 'data-test-id': 'SOMETHING_ELSE_BUTTON' }, '⋯'));
      document.body.appendChild(modal);

      const menu = (id: string, labelledby: string) => {
        const wrap = mk('div', { 'aria-labelledby': labelledby });
        const m = mk('div', { role: 'menu', id });
        for (const t of ['Моя волна по треку', 'Играть следующим', 'Добавить в конец очереди']) {
          const item = mk('div', { role: 'menuitem' });
          item.appendChild(mk('span', {}, t));
          m.appendChild(item);
        }
        wrap.appendChild(m);
        document.body.appendChild(wrap);
      };
      menu('card-menu', 'r1');
      menu('other-menu', 'r2');
    },
    [SIMILAR, fiberTrackId ?? ''] as const,
  );
}

/** Какие треки окно подмены запросило у API (tracks?track-ids=…). */
async function routeTracks(context: BrowserContext): Promise<string[]> {
  const asked: string[] = [];
  await context.route('https://api.music.yandex.ru/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/tracks') asked.push(url.searchParams.get('track-ids') ?? '');
    return route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': route.request().headers()['origin'] ?? '*',
        'access-control-allow-credentials': 'true',
        'access-control-allow-headers': '*',
        'content-type': 'application/json',
      },
      body: '{"result":[]}',
    });
  });
  return asked;
}

test('карточка на своей странице: «Подменить трек» в меню «⋯», трек — из адреса страницы', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const asked = await routeTracks(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl + 'album/7/track/' + TRACK_IN_BASE);
  await page.waitForFunction(() => window.__fkcWebStatus?.tracks === 1);
  await openCardMenu(page);

  const item = page.locator('#card-menu [data-fkc-menuitem]');
  await expect(item).toHaveText('Подменить трек');
  // встал третьим, как в списке треков
  expect(await page.locator('#card-menu [role="menuitem"]').allTextContents()).toEqual([
    'Моя волна по треку',
    'Играть следующим',
    'Подменить трек',
    'Добавить в конец очереди',
  ]);
  // меню, открытое другой кнопкой, не трогается
  await expect(page.locator('#other-menu [data-fkc-menuitem]')).toHaveCount(0);

  // окно подмены открывается для трека из адреса, а не для похожего трека из ссылки рядом
  await item.click();
  await expect(page.locator('.fkc-overlay')).toBeVisible();
  expect(asked).toEqual([TRACK_IN_BASE]);
});

test('карточка окном поверх другой страницы (поиск): трек — из пропа track карточки', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  const asked = await routeTracks(context);
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl + '?tab=Search_history'); // в адресе трека нет
  await page.waitForFunction(() => window.__fkcWebStatus?.tracks === 1);
  await openCardMenu(page, '35006175');

  const item = page.locator('#card-menu [data-fkc-menuitem]');
  await expect(item).toHaveText('Подменить трек');
  await item.click();
  await expect(page.locator('.fkc-overlay')).toBeVisible();
  expect(asked).toEqual(['35006175']);
});
