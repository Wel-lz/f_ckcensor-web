// Content script в ISOLATED world — мост между страницей и расширением.
//
// • Данные: читает базу, лайки треков вне каталога и состояние из chrome.storage.local и передаёт в MAIN
//   (page-shim), при изменении — повторно (аналог buildDataScript / pushLikes / pushActive апстрима).
// • Файлы с GitHub (ADR-006): CSP страницы не пускает raw.githubusercontent.com, а мост — может.
//   Скачивает по запросу page-shim только https://raw.githubusercontent.com/… и отдаёт байты.
// • События: пересылает в SW то, что page-shim забрал у renderer (__fkcTake).
//
// Страница видит канал postMessage: принимаем только сообщения из своего окна и origin,
// прошедшие валидацию по схеме (IDEA.md 5.3).

import { ext } from '../shared/browser';
import { FETCH_MAX_BYTES, FETCH_TIMEOUT_MS } from '../shared/config';
import { parseLikes } from '../shared/likes';
import {
  CHANNEL,
  PROTOCOL_VERSION,
  isAllowedFetchUrl,
  parsePageMessage,
  parseSwHelloResponse,
  type BridgeMessage,
  type FetchKind,
} from '../shared/protocol';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATUS,
  KEYS,
  isActive,
  type Settings,
  type Status,
  type StoredList,
} from '../shared/state';

/** Сколько скачиваний через мост одновременно (предзагрузка очереди не должна заваливать сеть). */
const MAX_INFLIGHT = 6;

let extVersion: string | null = null;
let inflight = 0;

type Distribute<T> = T extends unknown ? Omit<T, 'channel' | 'v' | 'from'> : never;

function post(msg: Distribute<BridgeMessage>, transfer: Transferable[] = []): void {
  const full = { channel: CHANNEL, v: PROTOCOL_VERSION, from: 'bridge', ...msg } as BridgeMessage;
  window.postMessage(full, { targetOrigin: location.origin, transfer });
}

// ---------- данные и состояние ----------

async function readState(): Promise<{ list: StoredList | null; settings: Settings; status: Status }> {
  const r = await ext.storage.local.get([KEYS.list, KEYS.settings, KEYS.status]);
  return {
    list: (r[KEYS.list] as StoredList | undefined) ?? null,
    settings: { ...DEFAULT_SETTINGS, ...(r[KEYS.settings] as Partial<Settings> | undefined) },
    status: { ...DEFAULT_STATUS, ...(r[KEYS.status] as Partial<Status> | undefined) },
  };
}

async function sendData(): Promise<void> {
  const { list } = await readState();
  if (list) post({ type: 'data', data: { replacements: list.replacements, meta: list.meta } });
}

async function sendState(): Promise<void> {
  const { settings, status } = await readState();
  post({ type: 'state', enabled: settings.enabled, active: isActive(settings, status) });
}

/** Лайки треков вне каталога (ADR-018) — renderer подмешивает их в «Мне нравится». */
function postLikes(raw: unknown): void {
  post({ type: 'likes', likes: parseLikes(raw) });
}

async function sendLikes(): Promise<void> {
  postLikes((await ext.storage.local.get(KEYS.likes))[KEYS.likes]);
}

/**
 * Всё, что нужно странице: база, лайки, состояние и (если SW уже ответил) версия. Состояние — последним:
 * по нему page-gate отпускает первые запросы приложения к API (ADR-014), а им уже нужны база и лайки.
 */
async function announce(): Promise<void> {
  if (extVersion) post({ type: 'ready', extVersion });
  await sendData();
  await sendLikes();
  await sendState();
}

ext.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (KEYS.likes in changes) postLikes(changes[KEYS.likes]?.newValue);
  if (KEYS.list in changes) void sendData();
  if (KEYS.settings in changes || KEYS.status in changes) void sendState();
});

// ---------- скачивание для страницы ----------

async function readLimited(res: Response): Promise<ArrayBuffer> {
  const declared = Number(res.headers.get('content-length') || '0');
  if (declared > FETCH_MAX_BYTES) throw new Error('файл слишком большой');
  if (!res.body) return new ArrayBuffer(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > FETCH_MAX_BYTES) {
      await reader.cancel();
      throw new Error('файл слишком большой');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out.buffer;
}

async function proxyFetch(id: number, url: string, kind: FetchKind): Promise<void> {
  if (inflight >= MAX_INFLIGHT) {
    post({ type: 'fetch-result', id, ok: false, error: 'занято, повторите' });
    return;
  }
  inflight++;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    // Без cookie и реферера: GitHub ничего не нужно знать о сессии Яндекса (ADR-008).
    const res = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'follow',
      signal: ctrl.signal,
    });
    if (!isAllowedFetchUrl(res.url)) throw new Error('редирект на чужой адрес');
    const body = await readLimited(res);
    if (kind === 'media') void ext.runtime.sendMessage({ type: 'media-result', ok: res.ok }).catch(() => {});
    post(
      {
        type: 'fetch-result',
        id,
        ok: true,
        status: res.status,
        contentType: res.headers.get('content-type') ?? '',
        body,
      },
      [body],
    );
  } catch (e) {
    if (kind === 'media') void ext.runtime.sendMessage({ type: 'media-result', ok: false }).catch(() => {});
    post({ type: 'fetch-result', id, ok: false, error: e instanceof Error ? e.message : String(e) });
  } finally {
    clearTimeout(timer);
    inflight--;
  }
}

// ---------- сообщения страницы ----------

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = parsePageMessage(event.data);
  if (!msg) return;
  switch (msg.type) {
    case 'hello':
      void announce();
      break;
    case 'fetch':
      void proxyFetch(msg.id, msg.url, msg.kind);
      break;
    case 'take':
      if (msg.events.length || msg.likeOps.length) {
        void ext.runtime.sendMessage({ type: 'take', events: msg.events, likeOps: msg.likeOps }).catch(() => {});
      }
      break;
  }
});

// База из кэша — сразу, не дожидаясь SW: чем раньше данные в странице, тем меньше первых
// запросов приложения проходит без подмены (ADR-014).
void announce();

void (async () => {
  try {
    const res = parseSwHelloResponse(await ext.runtime.sendMessage({ type: 'hello' }));
    if (!res) throw new Error('некорректный ответ SW');
    extVersion = res.version;
    post({ type: 'ready', extVersion });
  } catch (e) {
    console.error('[F_ckCensor Web] мост: SW не отвечает:', e instanceof Error ? e.message : e);
  }
})();
