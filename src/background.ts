// Background service worker — порт main-части апстрима (ADR-001):
// загрузка базы замен (loadList / startSyncLoop), reachable (checkUrl / перепроверка),
// приём событий из страницы (takeFromRenderers): история замен и лайки треков вне каталога
// (store/likes.go, ADR-018). Данные в страницу уходят через chrome.storage:
// мост читает их сам (src/content/bridge.ts).

import { ext } from './shared/browser';
import { PAGE_ORIGIN, RECHECK_MINUTES, SYNC_MINUTES } from './shared/config';
import {
  parseSwRequest,
  type SwHelloResponse,
  type SwReloadResponse,
  type SwRequest,
  type TakeEvent,
} from './shared/protocol';
import { ICON_SIZES, iconPath } from './shared/icon';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATUS,
  KEYS,
  stateInfo,
  type HistoryEvent,
  type Settings,
  type Status,
  type StoredList,
} from './shared/state';
import { applyLikeOps, parseLikes, toLikeOp, type LikeOp } from './shared/likes';
import { mergeHistory } from './sw/history';
import { loadList, type ListHead, type LoaderDeps } from './sw/loader';

/** true только в тестовой сборке (npm run build:test); в продакшене esbuild вырезает ветку. */
declare const __TEST__: boolean;

const ALARM_SYNC = 'sync';
const ALARM_RECHECK = 'recheck';

const log = (...a: unknown[]) => console.log('[F_ckCensor Web]', ...a);

// ---------- хранилище ----------

async function get<T>(key: string, fallback: T): Promise<T> {
  const r = await ext.storage.local.get(key);
  return (r[key] as T | undefined) ?? fallback;
}
const set = (key: string, value: unknown) => ext.storage.local.set({ [key]: value });

async function patchStatus(p: Partial<Status>): Promise<Status> {
  const st = { ...(await get(KEYS.status, DEFAULT_STATUS)), ...p };
  await set(KEYS.status, st);
  return st;
}

const deps: LoaderDeps = {
  fetch: (input, init) => fetch(input, init),
  getHead: () => get<ListHead | null>(KEYS.listHead, null),
  setHead: (h) => set(KEYS.listHead, h),
  now: () => Date.now(),
};

// ---------- база замен ----------

let loading: Promise<SwReloadResponse> | null = null;

/** Загрузить базу; параллельные вызовы ждут одну загрузку. */
function reload(fresh: boolean): Promise<SwReloadResponse> {
  loading ??= (async (): Promise<SwReloadResponse> => {
    try {
      const prev = await get<StoredList | null>(KEYS.list, null);
      const r = await loadList(fresh, prev, deps);
      const now = Date.now();
      if (!r.ok) {
        log('база не обновлена:', r.error);
        await patchStatus({ lastLoadAt: now, lastLoadOk: false, lastError: r.error });
        return { type: 'reload', ok: false, error: r.error };
      }
      if (r.changed) {
        await set(KEYS.list, r.list);
        log(
          'база загружена: треков',
          r.list.count,
          r.list.sha ? '· коммит ' + r.list.sha.slice(0, 7) : '· по адресу ветки',
        );
      }
      await patchStatus({
        lastLoadAt: now,
        lastLoadOk: true,
        lastError: null,
        ...(r.changed ? { listUpdatedAt: now } : {}),
      });
      // база пришла с того же raw.githubusercontent.com — повод сразу перепроверить и файлы замен
      await ensureRecheck();
      return { type: 'reload', ok: true, error: null };
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// ---------- доступность хранилища (checkUrl апстрима) ----------

async function headOk(url: string): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { method: 'HEAD', credentials: 'omit', cache: 'no-store', signal: ctrl.signal });
    return r.status < 400;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function markUnreachable(): Promise<void> {
  const st = await get(KEYS.status, DEFAULT_STATUS);
  if (!st.reachable) return;
  await patchStatus({ reachable: false });
  await ext.alarms.create(ALARM_RECHECK, { periodInMinutes: RECHECK_MINUTES });
  log('хранилище замен недоступно — подмена приостановлена до перепроверки');
}

/** После ошибки периодически проверяем, не ожило ли хранилище. */
async function recheck(): Promise<void> {
  const list = await get<StoredList | null>(KEYS.list, null);
  const sample = list && Object.values(list.replacements)[0];
  if (!sample || !(await headOk(sample.url))) return;
  await patchStatus({ reachable: true });
  await ext.alarms.clear(ALARM_RECHECK);
  log('хранилище замен снова доступно');
}

/**
 * Если хранилище помечено недоступным — проверить сейчас и убедиться, что перепроверка запланирована.
 * Будильник ставится только в момент перехода в «недоступно», а Chrome теряет будильники при ↻ и обновлении
 * расширения (иногда и при перезапуске браузера): без этого флаг оставался навсегда (smoke 5.14).
 */
async function ensureRecheck(): Promise<void> {
  if ((await get(KEYS.status, DEFAULT_STATUS)).reachable) return;
  if (!(await ext.alarms.get(ALARM_RECHECK))) {
    await ext.alarms.create(ALARM_RECHECK, { periodInMinutes: RECHECK_MINUTES });
  }
  await recheck();
}

// ---------- иконка: цвет по состоянию (ADR-017) ----------

/** Есть ли база: саму базу (мегабайты) читаем один раз за жизнь SW, дальше — по storage.onChanged. */
let hasList: boolean | null = null;

async function applyIcon(): Promise<void> {
  const r = await ext.storage.local.get([KEYS.settings, KEYS.status, ...(hasList === null ? [KEYS.list] : [])]);
  if (hasList === null) hasList = !!r[KEYS.list];
  const settings: Settings = { ...DEFAULT_SETTINGS, ...(r[KEYS.settings] as Partial<Settings> | undefined) };
  const status: Status = { ...DEFAULT_STATUS, ...(r[KEYS.status] as Partial<Status> | undefined) };
  const info = stateInfo(settings, status, hasList);
  await ext.action.setIcon({ path: Object.fromEntries(ICON_SIZES.map((sz) => [sz, iconPath(info.state, sz)])) });
  await ext.action.setTitle({ title: 'F_ckCensor Web — ' + info.title.toLowerCase() });
}

/**
 * Обновления иконки идут строго по очереди, и каждое читает хранилище заново. Иначе запоздавшее обновление
 * со старым снимком (например, с запуска SW, пока база ещё не записана) перетирает свежее.
 */
let iconQueue: Promise<void> = Promise.resolve();
function updateIcon(): Promise<void> {
  iconQueue = iconQueue.then(applyIcon).catch((e: unknown) => log('иконка:', e instanceof Error ? e.message : e));
  return iconQueue;
}

ext.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (KEYS.list in changes) hasList = !!changes[KEYS.list]?.newValue;
  if (KEYS.list in changes || KEYS.settings in changes || KEYS.status in changes) void updateIcon();
});

// ---------- события из страницы ----------

/**
 * Изменения истории и лайков — строго по очереди: «прочитать → изменить → записать» из двух вкладок
 * одновременно иначе теряет одно из изменений.
 */
let takeQueue: Promise<void> = Promise.resolve();
function serial(job: () => Promise<void>): Promise<void> {
  const run = takeQueue.then(job);
  takeQueue = run.catch((e: unknown) => log('ошибка записи:', e instanceof Error ? e.message : e));
  return run;
}

/** Лайки и снятия лайков треков вне каталога (ADR-018); мост сам отдаст новый список страницам. */
async function applyLikes(ops: LikeOp[]): Promise<void> {
  if (!ops.length) return;
  const prev = parseLikes(await get<unknown>(KEYS.likes, {}));
  const { likes, changed } = applyLikeOps(prev, ops, Date.now());
  if (changed) await set(KEYS.likes, likes);
}

function onTake(events: TakeEvent[], likeOps: LikeOp[]): Promise<void> {
  return serial(async () => {
    if (events.length) {
      const hist = await get<HistoryEvent[]>(KEYS.history, []);
      await set(KEYS.history, mergeHistory(hist, events, Date.now()));
    }
    await applyLikes(likeOps);
  });
}

/** До ADR-018 операции лайков только копились — применяем их один раз и убираем старый ключ. */
function migrateLikeOps(): Promise<void> {
  return serial(async () => {
    const legacy = await get<unknown>(KEYS.likeOpsLegacy, null);
    if (legacy === null) return;
    const ops = (Array.isArray(legacy) ? legacy : []).map(toLikeOp).filter((x) => x !== null);
    await applyLikes(ops);
    await ext.storage.local.remove(KEYS.likeOpsLegacy);
    if (ops.length) log('перенесены лайки треков вне каталога:', ops.length);
  });
}

// ---------- отправители ----------

type SenderKind = 'page' | 'extension' | null;

function senderKind(sender: chrome.runtime.MessageSender): SenderKind {
  if (sender.id !== ext.runtime.id) return null;
  const url = sender.url ?? sender.tab?.url;
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.origin === new URL(ext.runtime.getURL('/')).origin && !sender.tab) return 'extension';
    if (u.origin === PAGE_ORIGIN) return 'page';
    if (__TEST__ && u.protocol === 'http:' && u.hostname === '127.0.0.1') return 'page';
  } catch {
    /* некорректный адрес — отказ ниже */
  }
  return null;
}

/** Какие запросы разрешены какому отправителю. */
const ALLOWED: Record<Exclude<SenderKind, null>, ReadonlySet<SwRequest['type']>> = {
  page: new Set(['hello', 'media-result', 'take']),
  extension: new Set(['hello', 'reload']),
};

async function handle(req: SwRequest): Promise<unknown> {
  switch (req.type) {
    case 'hello':
      return { type: 'hello', version: ext.runtime.getManifest().version } satisfies SwHelloResponse;
    case 'reload':
      return reload(true);
    case 'media-result':
      if (!req.ok) await markUnreachable();
      return null;
    case 'take':
      await onTake(req.events, req.likeOps);
      return null;
  }
}

ext.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  const kind = senderKind(sender);
  const req = kind ? parseSwRequest(raw) : null;
  if (!kind || !req || !ALLOWED[kind].has(req.type)) return false;
  handle(req).then(sendResponse, (e: unknown) => {
    log('ошибка обработки', req.type, e instanceof Error ? e.message : e);
    sendResponse(null);
  });
  return true; // ответ асинхронный
});

// ---------- расписание ----------

ext.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM_SYNC) void reload(false);
  else if (a.name === ALARM_RECHECK) void recheck();
});

async function boot(fresh: boolean): Promise<void> {
  await updateIcon();
  await migrateLikeOps().catch(() => undefined); // ошибка уже в логе (serial)
  if (!(await ext.alarms.get(ALARM_SYNC))) {
    await ext.alarms.create(ALARM_SYNC, { periodInMinutes: SYNC_MINUTES });
  }
  // В тестовой сборке база в хранилище кладётся тестом: настоящий GitHub не трогаем.
  if (__TEST__) return;
  // При запуске — в обход кэша CDN: иначе до 5 минут после публикации приходит прежний список.
  if (fresh || !(await get<StoredList | null>(KEYS.list, null))) await reload(true);
  else await ensureRecheck(); // при успешной загрузке reload уже проверил
}

ext.runtime.onInstalled.addListener(() => void boot(true));
ext.runtime.onStartup.addListener(() => void boot(true));
// SW просыпается и без этих событий (сообщение, будильник): убеждаемся, что расписание и база на месте.
void boot(false);
