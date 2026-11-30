// Диагностика перехвата (IDEA.md 12: «понятные ошибки в консоли»). Запускается в MAIN до renderer,
// поэтому видит все fetch/XHR основного потока и вызовы Response.json/text у ответов API.
// Пишет только метод, хост и путь — без query, заголовков, тел и cookie (ADR-008).
// Посмотреть: в консоли вкладки window.__fkcWebDiag().

import { YANDEX_API_PREFIX } from '../shared/config';

interface DiagEntry {
  at: number;
  kind: 'fetch' | 'xhr' | 'json' | 'text';
  method: string;
  target: string;
}

const MAX = 300;
const entries: DiagEntry[] = [];
const API_HOST = new URL(YANDEX_API_PREFIX).host;

/** host + path без query; длинные токеноподобные сегменты маскируются. */
function shorten(url: string): string | null {
  try {
    const u = new URL(url, location.href);
    const rsc = u.searchParams.has('_rsc') ? ' [rsc]' : '';
    const path = u.pathname.replace(/[A-Za-z0-9_-]{32,}/g, '<x>');
    return u.host + path + rsc;
  } catch {
    return null;
  }
}

/** Пишем только интересное: API Яндекс Музыки, RSC-запросы Next.js и GitHub. */
function interesting(url: string): boolean {
  try {
    const u = new URL(url, location.href);
    return (
      u.host === API_HOST ||
      u.host.endsWith('.music.yandex.ru') ||
      u.searchParams.has('_rsc') ||
      u.host === 'raw.githubusercontent.com'
    );
  } catch {
    return false;
  }
}

function push(kind: DiagEntry['kind'], method: string, url: string): void {
  if (!interesting(url)) return;
  const target = shorten(url);
  if (!target) return;
  entries.push({ at: Math.round(performance.now()), kind, method: method.toUpperCase(), target });
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
}

export function installDiag(): void {
  const origFetch = window.fetch;
  window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    try {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      push('fetch', method, url);
    } catch {
      /* диагностика не должна ломать запрос */
    }
    return origFetch.call(this, input, init);
  };

  const origOpen = XMLHttpRequest.prototype.open as (this: XMLHttpRequest, ...a: unknown[]) => void;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
    try {
      push('xhr', String(args[0]), String(args[1]));
    } catch {
      /* см. выше */
    }
    return origOpen.apply(this, args);
  } as typeof XMLHttpRequest.prototype.open;

  for (const name of ['json', 'text'] as const) {
    const orig = Response.prototype[name] as (this: Response) => Promise<unknown>;
    Response.prototype[name] = function (this: Response) {
      try {
        if (this.url && new URL(this.url).host === API_HOST) push(name, 'GET', this.url);
      } catch {
        /* см. выше */
      }
      return orig.call(this);
    } as never;
  }

  Object.defineProperty(window, '__fkcWebDiag', {
    value: () =>
      entries.map((e) => `${String(e.at).padStart(7)}ms ${e.kind.padEnd(5)} ${e.method.padEnd(6)} ${e.target}`),
    configurable: false,
    writable: false,
  });
}
