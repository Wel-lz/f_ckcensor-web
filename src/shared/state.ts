// Состояние расширения в chrome.storage.local: ключи и форматы.
// Пишет только SW (кроме settings и очистки history — это делает popup), читают SW, bridge и popup.

import type { Meta, Replacement } from '../sw/list';
import type { ExtState } from './icon';

export const KEYS = {
  /** Разобранная база: StoredList. */
  list: 'fkc:list',
  /** Настройки пользователя: Settings. */
  settings: 'fkc:settings',
  /** Статус загрузки и доступности: Status. */
  status: 'fkc:status',
  /** SHA и ETag последнего коммита базы (обход кэша raw.githubusercontent). */
  listHead: 'fkc:listHead',
  /** Последние замены (для popup): HistoryEvent[]. */
  history: 'fkc:history',
  /** Лайки треков вне каталога (ADR-018): LikesMap — uid аккаунта Яндекса → лайки. */
  likes: 'fkc:likes',
  /** До ADR-018 операции копились здесь необработанными: LikeOp[]. SW переносит их в likes и удаляет ключ. */
  likeOpsLegacy: 'fkc:likeOpsPending',
} as const;

export interface StoredList {
  replacements: Record<string, Replacement>;
  meta: Meta;
  /** Хэш исходного текста базы: одинаковую базу второй раз не сохраняем. */
  hash: string;
  sha: string | null;
  count: number;
}

export interface Settings {
  enabled: boolean;
}

export const DEFAULT_SETTINGS: Settings = { enabled: true };

export interface Status {
  /** Хранилище файлов замен отвечает (GitHub бывает заблокирован). */
  reachable: boolean;
  /** Когда закончилась последняя попытка загрузки базы (мс). */
  lastLoadAt: number;
  /** Удалась ли последняя попытка; null — ещё не было. */
  lastLoadOk: boolean | null;
  lastError: string | null;
  /** Когда база последний раз реально изменилась (мс). */
  listUpdatedAt: number;
}

export const DEFAULT_STATUS: Status = {
  reachable: true,
  lastLoadAt: 0,
  lastLoadOk: null,
  lastError: null,
  listUpdatedAt: 0,
};

export interface HistoryEvent {
  trackId: string;
  title: string;
  artist: string;
  /** true — свой файл пользователя. */
  local: boolean;
  at: number;
}

/** Подмена работает: включена пользователем и хранилище отвечает (как isActive в апстриме). */
export const isActive = (s: Settings, st: Status): boolean => s.enabled && st.reachable;

export interface StateInfo {
  state: ExtState;
  /** Коротко — заголовок в popup и подсказка у иконки. */
  title: string;
  /** Что это значит для пользователя. */
  hint: string;
}

/** Состояние для иконки и popup (ADR-017). hasList — база уже загружена. */
export function stateInfo(s: Settings, st: Status, hasList: boolean): StateInfo {
  if (!s.enabled) {
    return { state: 'off', title: 'На паузе', hint: 'Играют оригиналы Яндекса. Включите, чтобы вернуть замены.' };
  }
  if (!hasList) {
    return { state: 'warn', title: 'База не загружена', hint: 'Пока базы нет, играют оригиналы Яндекса.' };
  }
  if (!st.reachable) {
    return {
      state: 'warn',
      title: 'GitHub недоступен',
      hint: 'Файлы замен не скачиваются — играют оригиналы. Проверка повторяется раз в минуту.',
    };
  }
  return { state: 'on', title: 'Подмена работает', hint: 'Треки из базы играют без цензуры.' };
}
