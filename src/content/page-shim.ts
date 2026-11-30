// Content script в MAIN world, выполняется ДО renderer-части апстрима (порядок в manifest.json).
//
// • Данные из моста → глобальные переменные контракта апстрима (IDEA.md 3.3):
//   __fkCensorReplacements, __fkCensorMeta, __fkCensorEnabled, __fkCensorActive, затем __fkcBadgesRefresh().
// • window.__fkcResolveMedia(url) → blob: (патч 003, ADR-006): CSP страницы не пускает GitHub в media-src.
// • Обёртка window.fetch для https://raw.githubusercontent.com/ (тексты, обложки): запрос идёт через мост.
//   Ставится раньше renderer, поэтому его собственная обёртка fetch вызывает нашу как «оригинальную».
// • window.__fkcStarted — промис «мост прислал состояние» (или вышло START_GATE_MS): по нему page-gate
//   придерживает ранние запросы страницы к API (ADR-014, холодная загрузка).
// • Раз в TAKE_INTERVAL_MS забирает события у renderer (__fkcTake) и передаёт мосту (takeFromRenderers).
// • Лайки треков вне каталога из моста → __fkcLikes, поверх — свои неподтверждённые операции (ADR-018).

import { BLOCKED_HOST_SUFFIXES, LIKE_ACK_MS, MEDIA_CACHE_MAX, START_GATE_MS, TAKE_INTERVAL_MS } from '../shared/config';
import { applyLikeOps, isLikeOpApplied, toLikeOp, type LikeOp, type LikesMap } from '../shared/likes';
import type { Meta } from '../sw/list';
import { installCovers } from './covers';
import { installDiag } from './diag';
import { installNotFoundBanner } from './notfound';
import {
  CHANNEL,
  LIMITS,
  PROTOCOL_VERSION,
  isAllowedFetchUrl,
  isRecord,
  parseBridgeMessage,
  type FetchKind,
  type PageMessage,
  type TakeEvent,
} from '../shared/protocol';

/** Статус порта, виден странице: только безопасные для показа поля, без данных пользователя. */
interface WebStatus {
  shim: true;
  bridge: boolean;
  extVersion: string | null;
  tracks: number;
  enabled: boolean;
  active: boolean;
}

interface UpstreamWindow {
  __fkCensorReplacements?: unknown;
  __fkCensorMeta?: unknown;
  __fkCensorEnabled?: boolean;
  __fkCensorActive?: boolean;
  __fkcBadgesRefresh?: () => void;
  __fkcTake?: () => unknown;
  __fkcLikes?: LikesMap;
  __fkcLikeOps?: unknown;
  __fkcResolveMedia?: (url: string) => Promise<string>;
  __fkcStarted?: Promise<void>;
}

declare global {
  interface Window extends UpstreamWindow {
    __fkcWebStatus?: Readonly<WebStatus>;
  }
}

const TAG = '[F_ckCensor Web]';
const REQUEST_TIMEOUT_MS = 70_000;

let status: WebStatus = { shim: true, bridge: false, extVersion: null, tracks: 0, enabled: false, active: false };
function setStatus(p: Partial<WebStatus>): void {
  status = { ...status, ...p, shim: true };
  window.__fkcWebStatus = Object.freeze({ ...status });
}
setStatus({});

// Старт (ADR-014): первое сообщение «state» приходит после базы (мост шлёт их по порядку). Не дождались —
// не держим страницу дольше START_GATE_MS: расширение могло быть выключено или перезагружено.
let markStarted: () => void = () => undefined;
window.__fkcStarted = new Promise<void>((ok) => {
  markStarted = ok;
  window.setTimeout(ok, START_GATE_MS);
});

type Distribute<T> = T extends unknown ? Omit<T, 'channel' | 'v' | 'from'> : never;
function post(msg: Distribute<PageMessage>): void {
  window.postMessage({ channel: CHANNEL, v: PROTOCOL_VERSION, from: 'page', ...msg }, location.origin);
}

const refreshBadges = () => {
  try {
    window.__fkcBadgesRefresh?.();
  } catch {
    /* renderer ещё не готов */
  }
};

// ---------- лайки треков вне каталога (ADR-018) ----------

/** Отправленные в расширение, но ещё не замеченные в списке из хранилища операции. */
let sentLikeOps: { op: LikeOp; at: number }[] = [];

const pageLikeOps = (): LikeOp[] =>
  (Array.isArray(window.__fkcLikeOps) ? (window.__fkcLikeOps as unknown[]) : [])
    .map(toLikeOp)
    .filter((x) => x !== null);

/**
 * Список из хранилища → window.__fkcLikes (likesScript апстрима): поверх — свои операции, которых в нём ещё
 * нет: отправленные, но не подтверждённые, и те, что renderer ещё не отдал через __fkcTake.
 */
function setLikes(likes: LikesMap): void {
  const now = Date.now();
  sentLikeOps = sentLikeOps.filter((s) => now - s.at < LIKE_ACK_MS && !isLikeOpApplied(likes, s.op));
  window.__fkcLikes = applyLikeOps(likes, [...sentLikeOps.map((s) => s.op), ...pageLikeOps()], now).likes;
}

// ---------- запросы через мост ----------

interface Fetched {
  status: number;
  contentType: string;
  body: ArrayBuffer;
}

let nextId = 1;
const pending = new Map<number, { resolve: (f: Fetched) => void; reject: (e: Error) => void; timer: number }>();

function bridgeFetch(url: string, kind: FetchKind): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error('мост не ответил'));
    }, REQUEST_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    post({ type: 'fetch', id, url, kind });
  });
}

// ---------- сообщения моста ----------

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = parseBridgeMessage(event.data);
  if (!msg) return;
  switch (msg.type) {
    case 'ready':
      setStatus({ bridge: true, extVersion: msg.extVersion });
      break;
    case 'data':
      window.__fkCensorReplacements = msg.data.replacements;
      window.__fkCensorMeta = msg.data.meta;
      setStatus({ bridge: true, tracks: Object.keys(msg.data.replacements).length });
      refreshBadges();
      refreshNotFound();
      break;
    case 'state':
      window.__fkCensorEnabled = msg.enabled;
      window.__fkCensorActive = msg.active;
      setStatus({ bridge: true, enabled: msg.enabled, active: msg.active });
      markStarted();
      refreshBadges();
      refreshNotFound();
      break;
    case 'likes':
      setLikes(msg.likes);
      refreshBadges();
      break;
    case 'fetch-result': {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      window.clearTimeout(p.timer);
      if (msg.ok) p.resolve({ status: msg.status, contentType: msg.contentType, body: msg.body });
      else p.reject(new Error(msg.error));
      break;
    }
  }
});

// ---------- звук: адрес замены → blob: ----------

/** remote → blob: (LRU; вытесненные освобождаются). */
const mediaCache = new Map<string, string>();
const mediaInflight = new Map<string, Promise<string>>();
/** blob: → remote — чтобы события «замена играет» несли настоящий адрес (храним дольше кэша). */
const blobToRemote = new Map<string, string>();

function remember(remote: string, blobUrl: string): void {
  mediaCache.set(remote, blobUrl);
  blobToRemote.set(blobUrl, remote);
  while (mediaCache.size > MEDIA_CACHE_MAX) {
    const [oldRemote, oldBlob] = mediaCache.entries().next().value as [string, string];
    mediaCache.delete(oldRemote);
    URL.revokeObjectURL(oldBlob);
  }
  while (blobToRemote.size > 200) blobToRemote.delete(blobToRemote.keys().next().value as string);
}

async function resolveMedia(url: string): Promise<string> {
  // свои файлы пользователя (blob:) и всё, что не с GitHub, — как есть
  if (!isAllowedFetchUrl(url)) return url;
  const hit = mediaCache.get(url);
  if (hit) {
    mediaCache.delete(url); // освежаем позицию в LRU
    mediaCache.set(url, hit);
    return hit;
  }
  let p = mediaInflight.get(url);
  if (!p) {
    p = (async () => {
      const f = await bridgeFetch(url, 'media');
      if (f.status >= 400) throw new Error('HTTP ' + f.status);
      const type = f.contentType.startsWith('audio/') ? f.contentType : 'audio/mpeg';
      const blobUrl = URL.createObjectURL(new Blob([f.body], { type }));
      remember(url, blobUrl);
      return blobUrl;
    })().finally(() => mediaInflight.delete(url));
    mediaInflight.set(url, p);
  }
  return p;
}

Object.defineProperty(window, '__fkcResolveMedia', { value: resolveMedia, writable: false, configurable: false });

// ---------- диагностика: самый внутренний слой fetch/XHR/Response ----------

installDiag();

// ---------- обложки с GitHub (ADR-015) и подсказка «не найдено» (ADR-016) ----------

installCovers((url) => bridgeFetch(url, 'data'));

// Сообщения моста приходят асинхронно, уже после выполнения этого скрипта, поэтому
// обращение к refreshNotFound из обработчика выше безопасно.
const refreshNotFound = installNotFoundBanner(() => ({
  meta: window.__fkCensorMeta as Meta | undefined,
  enabled: window.__fkCensorEnabled === true,
}));

// ---------- fetch для GitHub-ресурсов ----------

/** Очереди жалоб апстрима: ни один запрос туда не уходит (ADR-008). */
function isBlockedUrl(url: string): boolean {
  try {
    const host = new URL(url, location.href).hostname;
    return BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s));
  } catch {
    return false;
  }
}

const origFetch = window.fetch;
window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (isBlockedUrl(url)) {
      return Promise.reject(new TypeError('Failed to fetch: жалобы выключены (ADR-008)'));
    }
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (method === 'GET' && isAllowedFetchUrl(url)) {
      return bridgeFetch(url, 'data').then(
        (f) =>
          new Response(f.status === 204 || f.status === 304 ? null : f.body, {
            status: f.status >= 200 && f.status <= 599 ? f.status : 502,
            headers: f.contentType ? { 'content-type': f.contentType } : {},
          }),
        (e: unknown) => Promise.reject(new TypeError('Failed to fetch: ' + (e instanceof Error ? e.message : ''))),
      );
    }
  } catch {
    /* не наш случай — отдаём оригиналу */
  }
  return origFetch.call(this, input, init);
};

// ---------- события renderer → расширение ----------

function toTakeEvent(e: unknown): TakeEvent | null {
  if (!isRecord(e) || typeof e.url !== 'string') return null;
  const trackId = typeof e.trackId === 'number' || typeof e.trackId === 'string' ? String(e.trackId) : '';
  if (!trackId) return null;
  const remote = blobToRemote.get(e.url);
  const url = remote ?? (e.url.startsWith('blob:') ? 'local' : isAllowedFetchUrl(e.url) ? e.url : null);
  if (!url) return null;
  return { trackId, url, title: String(e.title ?? ''), artist: String(e.artist ?? '') };
}

window.setInterval(() => {
  const take = window.__fkcTake;
  if (typeof take !== 'function') return;
  let r: unknown;
  try {
    r = take();
  } catch (e) {
    console.error(TAG, '__fkcTake:', e instanceof Error ? e.message : e);
    return;
  }
  if (!isRecord(r)) return;
  // reports (жалобы) сознательно отбрасываются: отправка выключена (ADR-008); nowPlaying — этап 5
  const events = (Array.isArray(r.events) ? r.events : []).map(toTakeEvent).filter((x) => x !== null);
  const likeOps = (Array.isArray(r.likeOps) ? (r.likeOps as unknown[]) : [])
    .slice(0, LIMITS.likeOps)
    .map(toLikeOp)
    .filter((x) => x !== null);
  const now = Date.now();
  for (const op of likeOps) sentLikeOps.push({ op, at: now });
  if (events.length || likeOps.length) post({ type: 'take', events: events.slice(0, LIMITS.takeEvents), likeOps });
}, TAKE_INTERVAL_MS);

post({ type: 'hello' });
