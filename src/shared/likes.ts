// Лайки треков, которых нет в Яндекс Музыке (этап 5, ADR-018) — порт upstream internal/store/likes.go.
//
// Яндекс такие лайки не хранит (свой трек отклоняет), поэтому их хранит расширение и отдаёт странице
// как window.__fkcLikes: uid аккаунта → лайки, новые сверху. Renderer подмешивает их в «Мне нравится».
// Модуль общий: SW применяет операции к хранилищу, page-shim — к своим ещё не подтверждённым операциям.

/** Лайк — как запись в списке «Мне нравится» у Яндекса. */
export interface Like {
  id: string;
  albumId: string;
  /** Время лайка в формате Яндекса (2026-11-08T00:24:21+00:00): по нему трек встаёт на место. */
  timestamp: string;
}

/** Лайк или снятие лайка из страницы. */
export interface LikeOp {
  op: 'add' | 'remove';
  uid: string;
  id: string;
  albumId: string;
  timestamp: string;
}

/** uid аккаунта Яндекса → лайки, новые сверху. */
export type LikesMap = Record<string, Like[]>;

/** Сколько лайков вне каталога хранить на аккаунт (своих треков в базе на порядки меньше). */
export const LIKES_PER_UID_MAX = 5000;
/** Сколько аккаунтов хранить (на одном компьютере их обычно один-два). */
export const LIKES_UIDS_MAX = 20;

const ID_RE = /^[\w:.-]{1,64}$/;

/** Строка или число → строка id (в апстриме бывают и те, и другие). */
export const idStr = (x: unknown): string | null =>
  typeof x === 'number' && Number.isFinite(x) ? String(x) : typeof x === 'string' && ID_RE.test(x) ? x : null;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Время в формате Яндекса: без миллисекунд, с +00:00. */
export const likeTime = (ms: number): string => new Date(ms).toISOString().slice(0, 19) + '+00:00';

/** Нормализованная операция или null (данные пришли со страницы). */
export function toLikeOp(x: unknown): LikeOp | null {
  if (!isRecord(x) || (x.op !== 'add' && x.op !== 'remove')) return null;
  const uid = idStr(x.uid);
  const id = idStr(x.id);
  if (!uid || !id) return null;
  return {
    op: x.op,
    uid,
    id,
    albumId: idStr(x.albumId) ?? '',
    timestamp: typeof x.timestamp === 'string' ? x.timestamp.slice(0, 64) : '',
  };
}

/** Нормализованный список лайков (хранилище, сообщение моста); мусор отбрасывается поштучно. */
export function parseLikes(x: unknown): LikesMap {
  const out: LikesMap = {};
  if (!isRecord(x)) return out;
  for (const [uid, list] of Object.entries(x).slice(0, LIKES_UIDS_MAX)) {
    if (!idStr(uid) || !Array.isArray(list)) continue;
    const likes: Like[] = [];
    for (const l of list.slice(0, LIKES_PER_UID_MAX)) {
      const id = isRecord(l) ? idStr(l.id) : null;
      if (!id || !isRecord(l)) continue;
      likes.push({
        id,
        albumId: idStr(l.albumId) ?? '',
        timestamp: typeof l.timestamp === 'string' ? l.timestamp.slice(0, 64) : '',
      });
    }
    if (likes.length) out[uid] = likes;
  }
  return out;
}

/**
 * Применяет лайки и снятия (Likes.Apply апстрима): повторный лайк — перенос наверх, а не дубль; снятие
 * несуществующего — не изменение; пустой аккаунт удаляется. Исходный объект не меняется.
 */
export function applyLikeOps(
  prev: LikesMap,
  ops: readonly LikeOp[],
  now: number,
): { likes: LikesMap; changed: boolean } {
  const likes: LikesMap = { ...prev };
  let changed = false;
  for (const op of ops) {
    if (!op.uid || !op.id) continue;
    const list = likes[op.uid] ?? [];
    const kept = list.filter((x) => x.id !== op.id);
    if (op.op === 'add') {
      kept.push({ id: op.id, albumId: op.albumId, timestamp: op.timestamp || likeTime(now) });
      // строки одного формата сравниваются как время; стабильная сортировка, новые сверху
      kept.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
      changed = true;
    } else if (kept.length !== list.length) {
      changed = true;
    } else {
      continue;
    }
    likes[op.uid] = kept.slice(0, LIKES_PER_UID_MAX);
  }
  if (!changed) return { likes: prev, changed };
  // аккаунт без лайков не храним
  return { likes: Object.fromEntries(Object.entries(likes).filter(([, l]) => l.length)), changed };
}

/** Видна ли операция в списке: лайк — на месте с тем же временем, снятие — трека нет. */
export function isLikeOpApplied(likes: LikesMap, op: LikeOp): boolean {
  const hit = (likes[op.uid] ?? []).find((x) => x.id === op.id);
  return op.op === 'add' ? !!hit && (!op.timestamp || hit.timestamp === op.timestamp) : !hit;
}
