// История замен для popup: последние уникальные треки, новые сверху.

import type { TakeEvent } from '../shared/protocol';
import type { HistoryEvent } from '../shared/state';

export const HISTORY_MAX = 50;

/**
 * Добавляет порцию событий «замена играет» к истории. Один трек — одна строка: предзагрузка и запуск дают
 * по событию, а повторное прослушивание поднимает трек наверх. events — в порядке появления.
 */
export function mergeHistory(prev: readonly HistoryEvent[], events: readonly TakeEvent[], now: number): HistoryEvent[] {
  const fresh: HistoryEvent[] = [];
  const seen = new Set<string>();
  const before = new Map(prev.map((e) => [e.trackId, e]));
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e || seen.has(e.trackId)) continue;
    seen.add(e.trackId);
    // название могло не прийти (страница ещё не видела трек) — оставляем известное раньше
    const old = before.get(e.trackId);
    const title = e.title || old?.title || '';
    const artist = e.artist || old?.artist || '';
    fresh.push({ trackId: e.trackId, title, artist, local: e.url === 'local', at: now });
  }
  return [...fresh, ...prev.filter((e) => !seen.has(e.trackId))].slice(0, HISTORY_MAX);
}
