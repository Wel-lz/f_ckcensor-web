// Этап 4: «Подменить трек» в меню «⋯» карточки трека (патч 008). Разметка снята владельцем 2026-11-30:
// у меню нет data-test-id, его открывает кнопка TRACK_HEADER_CONTEXT_MENU_BUTTON (aria-labelledby), рядом —
// ссылки на похожие треки. Трек берётся из адреса страницы /album/<id>/track/<id>.

import type { Page } from '@playwright/test';
import { TRACK_IN_BASE, expect, seed, test } from './fixtures';

/** Строит карточку трека с открытым меню «⋯» (как в вебе) и ещё одно меню, открытое другой кнопкой. */
async function openCardMenu(page: Page): Promise<void> {
  await page.evaluate(() => {
    const mk = (tag: string, attrs: Record<string, string>, text?: string): HTMLElement => {
      const e = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      if (text) e.textContent = text;
      return e;
    };
    const modal = mk('div', { role: 'dialog', class: 'TrackModal_root__x' });
    modal.appendChild(mk('button', { id: 'r1', 'data-test-id': 'TRACK_HEADER_CONTEXT_MENU_BUTTON' }, '⋯'));
    modal.appendChild(mk('a', { href: '/album/42210571/track/151686849' }, 'Похожий трек'));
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
  });
}

test('в меню «⋯» карточки трека появляется «Подменить трек» для трека из адреса страницы', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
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
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl + 'album/7/track/' + TRACK_IN_BASE);
  await page.waitForFunction(() => window.__fkcWebStatus?.tracks === 1);
  // renderer ставит MutationObserver, когда появится body (повтор раз в 200 мс от document_start);
  // в вебе меню открывают гораздо позже, а стенд строит его сразу — ждём запуска наблюдателя
  await page.waitForFunction(() => performance.now() > 700);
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
