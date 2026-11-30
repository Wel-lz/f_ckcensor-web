// Этап 5: значок подмены в карточке трека (патч 009). Разметка по снимку владельца 2026-11-30: TRACK_PAGE →
// ENTITY_HEADER → ENTITY_NAME («Трек» и родная метка 18+ EXPLICIT_MARK_ICON) → ENTITY_TITLE; кнопка «⋯»
// TRACK_HEADER_CONTEXT_MENU_BUTTON, над ней в React — компонент с пропом track.

import type { Page } from '@playwright/test';
import { TRACK_IN_BASE, TRACK_NOT_IN_BASE, expect, seed, test, waitReady } from './fixtures';

/** Карточка трека поверх страницы (как окно над поиском): id только в React-пропе track. */
async function addCard(page: Page, trackId: string, explicit: boolean): Promise<void> {
  // renderer ставит наблюдатель DOM, когда появится body (повтор раз в 200 мс от document_start)
  await page.waitForFunction(() => performance.now() > 700);
  await page.evaluate(
    ([trackId, explicit]) => {
      const mk = (tag: string, attrs: Record<string, string>, text?: string): HTMLElement => {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        if (text) e.textContent = text;
        return e;
      };
      const card = mk('div', { 'data-test-id': 'TRACK_PAGE', id: 'card' });
      const header = mk('div', { 'data-test-id': 'ENTITY_HEADER' });
      const name = mk('div', { 'data-test-id': 'ENTITY_NAME', id: 'name' });
      name.appendChild(mk('span', {}, 'Трек'));
      if (explicit) {
        const wrap = mk('span', { id: 'mark-wrap', class: 'native-mark' });
        wrap.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
        wrap.firstElementChild?.setAttribute('data-test-id', 'EXPLICIT_MARK_ICON');
        name.appendChild(wrap);
      }
      header.append(name, mk('h1', { 'data-test-id': 'ENTITY_TITLE' }, 'Kimono'));
      const btn = mk('button', { 'data-test-id': 'TRACK_HEADER_CONTEXT_MENU_BUTTON' }, '⋯');
      let f: { memoizedProps: Record<string, unknown>; return: unknown } | null = {
        memoizedProps: { track: { id: trackId, title: 'Kimono' } },
        return: null,
      };
      for (let i = 0; i < 10; i++) f = { memoizedProps: {}, return: f };
      (btn as unknown as Record<string, unknown>)['__reactFiber$test'] = f;
      card.append(header, btn);
      document.body.appendChild(card);
    },
    [trackId, explicit] as const,
  );
}

const badge = '#name [data-fkc-card]';

test('трек из базы: значок в строке «Трек» сразу после метки 18+; на паузе исчезает', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl + '?tab=Search_history');
  await waitReady(page);
  await addCard(page, TRACK_IN_BASE, true);

  await expect(page.locator(badge)).toHaveCount(1);
  expect(
    await page.evaluate(() => document.getElementById('mark-wrap')?.nextElementSibling?.hasAttribute('data-fkc-card')),
  ).toBe(true);
  await expect(page.locator(badge + ' svg')).toHaveAttribute('aria-label', 'Трек был подменён F_ckCensor');
  // класс обёртки — как у родной метки
  await expect(page.locator(badge)).toHaveClass('native-mark');

  await serviceWorker.evaluate(() => chrome.storage.local.set({ 'fkc:settings': { enabled: false } }));
  await expect(page.locator(badge)).toHaveCount(0);
});

test('без метки 18+ значок встаёт в конец строки «Трек»; трек не из базы — без значка', async ({
  context,
  serviceWorker,
  mockUrl,
}) => {
  await seed(serviceWorker);
  const page = await context.newPage();
  await page.goto(mockUrl);
  await waitReady(page);

  await addCard(page, TRACK_IN_BASE, false);
  await expect(page.locator(badge)).toHaveCount(1);
  expect(
    await page.evaluate(() => document.getElementById('name')?.lastElementChild?.hasAttribute('data-fkc-card')),
  ).toBe(true);

  await page.evaluate(() => document.getElementById('card')?.remove());
  await addCard(page, TRACK_NOT_IN_BASE, true);
  await page.waitForTimeout(800);
  await expect(page.locator(badge)).toHaveCount(0);
});
