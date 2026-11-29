// Состояние расширения в chrome.storage.local: ключи и форматы.
// Пишет только SW (кроме settings — их меняет popup), читают SW, bridge и popup.

import type { Meta, Replacement } from '../sw/list';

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
  /** Лайки треков вне каталога, ещё не обработанные (этап 5): LikeOp[]. */
  likeOps: 'fkc:likeOpsPending',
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

export interface LikeOp {
  op: 'add' | 'remove';
  uid: string;
  id: string;
  albumId: string;
  timestamp: string;
}

/** Подмена работает: включена пользователем и хранилище отвечает (как isActive в апстриме). */
export const isActive = (s: Settings, st: Status): boolean => s.enabled && st.reachable;
