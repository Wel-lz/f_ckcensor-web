// Popup (этап 5, ADR-017): состояние (как цвет иконки), база, последние замены, пауза, «обновить базу».
// Только textContent и DOM API — никакого HTML из данных (IDEA.md 5.3).

import { ext } from '../shared/browser';
import { PAGE_ORIGIN, POPUP_HISTORY_SHOWN, UPSTREAM_URL } from '../shared/config';
import { iconPath } from '../shared/icon';
import { ago } from '../shared/time';
import type { SwReloadResponse } from '../shared/protocol';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATUS,
  KEYS,
  stateInfo,
  type HistoryEvent,
  type Settings,
  type Status,
  type StoredList,
} from '../shared/state';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const open = (url: string) => void ext.tabs.create({ url });

function trackRow(e: HistoryEvent, now: number): HTMLLIElement {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'track';
  btn.addEventListener('click', () => open(PAGE_ORIGIN + '/track/' + encodeURIComponent(e.trackId)));

  const name = e.title || 'Трек ' + e.trackId;
  btn.title = name + (e.artist ? ' — ' + e.artist : '') + '\nОткрыть на music.yandex.ru';

  const title = document.createElement('span');
  title.className = 'title';
  title.appendChild(marquee(name));
  if (e.local) {
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = 'свой файл';
    title.appendChild(tag);
  }
  const artist = marquee(e.artist || '—');
  artist.classList.add('artist');
  const when = document.createElement('span');
  when.className = 'when';
  when.textContent = ago(e.at, now, true);

  btn.append(title, when, artist);
  li.appendChild(btn);
  return li;
}

/** Строка, которая прокручивается, если не помещается (см. fitMarquees). */
function marquee(text: string): HTMLSpanElement {
  const box = document.createElement('span');
  box.className = 'marquee';
  const inner = document.createElement('span');
  inner.textContent = text;
  box.appendChild(inner);
  return box;
}

/** Включает прокрутку там, где текст длиннее строки. Меряется только на видимом списке. */
function fitMarquees(): void {
  for (const box of document.querySelectorAll<HTMLElement>('#history .marquee')) {
    const inner = box.firstElementChild as HTMLElement | null;
    const over = inner ? inner.scrollWidth - box.clientWidth : 0;
    box.classList.toggle('run', over > 2);
    // скорость ~30 px/с плюс паузы на концах (20% длительности с каждой стороны)
    box.style.setProperty('--shift', -(over + 8) + 'px');
    box.style.setProperty('--dur', (2 + over / 30).toFixed(1) + 's');
  }
}
$('recent').addEventListener('toggle', fitMarquees);

async function render(): Promise<void> {
  const r = await ext.storage.local.get([KEYS.list, KEYS.settings, KEYS.status, KEYS.history]);
  const list = (r[KEYS.list] as StoredList | undefined) ?? null;
  const settings: Settings = { ...DEFAULT_SETTINGS, ...(r[KEYS.settings] as Partial<Settings> | undefined) };
  const status: Status = { ...DEFAULT_STATUS, ...(r[KEYS.status] as Partial<Status> | undefined) };
  const history = Array.isArray(r[KEYS.history]) ? (r[KEYS.history] as HistoryEvent[]) : [];
  const now = Date.now();

  const info = stateInfo(settings, status, !!list);
  document.body.dataset.state = info.state;
  $<HTMLImageElement>('logo').src = '../' + iconPath(info.state, 32);
  $('state-title').textContent = info.title;
  $('state-hint').textContent = info.hint;
  $<HTMLInputElement>('enabled').checked = settings.enabled;

  $('count').textContent = list ? list.count.toLocaleString('ru-RU') : '—';
  $('updated').textContent = ago(status.listUpdatedAt, now);
  $('checked').textContent =
    ago(status.lastLoadAt, now) + (status.lastLoadOk === false ? ' — не удалась' : status.lastLoadOk ? ' — ок' : '');

  const ul = $('history');
  ul.replaceChildren(...history.slice(0, POPUP_HISTORY_SHOWN).map((e) => trackRow(e, now)));
  $('history-empty').hidden = history.length > 0;
  // строка с «очистить» стоит справа от заголовка (отрицательный отступ) — без истории убираем её целиком
  $('history-head').hidden = history.length === 0;
  $('clear').hidden = history.length === 0;
  $('history-count').textContent = history.length ? '· ' + Math.min(history.length, POPUP_HISTORY_SHOWN) : '';
  if ($<HTMLDetailsElement>('recent').open) fitMarquees();

  const err = $('error');
  err.hidden = !status.lastError;
  err.textContent = status.lastError ? 'Последняя загрузка базы не удалась: ' + status.lastError : '';
}

$('version').textContent = 'v' + ext.runtime.getManifest().version;

$<HTMLInputElement>('enabled').addEventListener('change', (e) => {
  const enabled = (e.target as HTMLInputElement).checked;
  void ext.storage.local.set({ [KEYS.settings]: { ...DEFAULT_SETTINGS, enabled } satisfies Settings });
});

// История — только для показа в popup; очистка не трогает ни базу, ни свои подмены
$('clear').addEventListener('click', () => void ext.storage.local.set({ [KEYS.history]: [] }));

$('upstream').addEventListener('click', () => open(UPSTREAM_URL));

$<HTMLButtonElement>('reload').addEventListener('click', async (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = 'Обновляю…';
  try {
    const res = (await ext.runtime.sendMessage({ type: 'reload' })) as SwReloadResponse | null;
    btn.textContent = res?.ok ? 'Обновлено' : 'Не удалось';
  } catch {
    btn.textContent = 'Не удалось';
  } finally {
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = 'Обновить базу';
    }, 1500);
  }
});

ext.storage.onChanged.addListener((_c, area) => {
  if (area === 'local') void render();
});
void render();
