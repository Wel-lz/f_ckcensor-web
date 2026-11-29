// Popup: пауза (аналог паузы в трее апстрима), статус базы и хранилища, «обновить базу».
// Только textContent — никакого HTML из данных (IDEA.md 5.3).

import { ext } from '../shared/browser';
import type { SwReloadResponse } from '../shared/protocol';
import { DEFAULT_SETTINGS, DEFAULT_STATUS, KEYS, type Settings, type Status, type StoredList } from '../shared/state';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const fmtTime = (ms: number) =>
  ms ? new Date(ms).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : 'ещё не было';

async function render(): Promise<void> {
  const r = await ext.storage.local.get([KEYS.list, KEYS.settings, KEYS.status]);
  const list = (r[KEYS.list] as StoredList | undefined) ?? null;
  const settings: Settings = { ...DEFAULT_SETTINGS, ...(r[KEYS.settings] as Partial<Settings> | undefined) };
  const status: Status = { ...DEFAULT_STATUS, ...(r[KEYS.status] as Partial<Status> | undefined) };

  $<HTMLInputElement>('enabled').checked = settings.enabled;
  $('count').textContent = list ? String(list.count) : 'не загружена';
  $('reachable').textContent = status.reachable ? 'доступно' : 'недоступно';
  $('updated').textContent = fmtTime(status.listUpdatedAt);
  $('checked').textContent =
    fmtTime(status.lastLoadAt) + (status.lastLoadOk === false ? ' (ошибка)' : status.lastLoadOk ? ' (ок)' : '');

  const state = $('state');
  if (!settings.enabled) {
    state.textContent = 'На паузе: играют оригиналы Яндекса';
    state.className = 'state warn';
  } else if (!list) {
    state.textContent = 'База ещё не загружена';
    state.className = 'state warn';
  } else if (!status.reachable) {
    state.textContent = 'GitHub недоступен: играют оригиналы';
    state.className = 'state warn';
  } else {
    state.textContent = 'Подмена работает';
    state.className = 'state ok';
  }

  const err = $('error');
  err.hidden = !status.lastError;
  err.textContent = status.lastError ? 'Последняя ошибка загрузки: ' + status.lastError : '';
}

$('version').textContent = 'v' + ext.runtime.getManifest().version;

$<HTMLInputElement>('enabled').addEventListener('change', (e) => {
  const enabled = (e.target as HTMLInputElement).checked;
  void ext.storage.local.set({ [KEYS.settings]: { ...DEFAULT_SETTINGS, enabled } satisfies Settings });
});

$<HTMLButtonElement>('reload').addEventListener('click', async (e) => {
  const btn = e.target as HTMLButtonElement;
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
